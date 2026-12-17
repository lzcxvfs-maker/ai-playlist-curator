import json
import sqlite3
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from .config import DATA

@contextmanager
def connection():
    db = sqlite3.connect(DATA / 'curator.sqlite3', timeout=30)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA journal_mode=WAL')
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()

_DAILY_RECOMMENDATIONS_DDL = '''
    CREATE TABLE IF NOT EXISTS daily_recommendations (
        rec_date TEXT NOT NULL,
        account_key TEXT NOT NULL DEFAULT '',
        track_ids TEXT NOT NULL,
        reasons TEXT NOT NULL DEFAULT '{}',
        restricted_reasons TEXT NOT NULL DEFAULT '{}',
        source TEXT NOT NULL DEFAULT 'netease',
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (rec_date, account_key)
    )
'''


def _copy_legacy_daily_rows(db, source_table: str) -> None:
    cols = {row['name'] for row in db.execute(f'PRAGMA table_info({source_table})').fetchall()}
    if not {'rec_date', 'track_ids', 'reasons', 'source', 'fetched_at'}.issubset(cols):
        return
    account_expr = "COALESCE(s.account_key, '')" if 'account_key' in cols else "''"
    db.execute(f'''
        INSERT INTO daily_recommendations(rec_date, account_key, track_ids, reasons, source, fetched_at)
        SELECT s.rec_date, {account_expr}, s.track_ids, s.reasons, s.source, s.fetched_at
        FROM {source_table} AS s
        WHERE NOT EXISTS (
            SELECT 1 FROM daily_recommendations AS d
            WHERE d.rec_date = s.rec_date AND d.account_key = {account_expr}
        )
    ''')


def _migrate_daily_recommendations(db) -> None:
    """Atomically migrate legacy daily_recommendations or resume an interrupted legacy table."""
    daily_cols = {row['name'] for row in db.execute('PRAGMA table_info(daily_recommendations)').fetchall()}
    has_legacy = db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='daily_recommendations_legacy'"
    ).fetchone() is not None
    needs_schema_swap = bool(daily_cols and 'account_key' not in daily_cols)
    needs_restricted_col = bool(daily_cols and 'account_key' in daily_cols and 'restricted_reasons' not in daily_cols)
    if not needs_schema_swap and not has_legacy and not needs_restricted_col:
        return
    if db.in_transaction:
        db.commit()
    db.execute('BEGIN IMMEDIATE')
    try:
        if needs_schema_swap:
            staging_name = 'daily_recommendations_legacy_mig' if has_legacy else 'daily_recommendations_legacy'
            db.execute(f'ALTER TABLE daily_recommendations RENAME TO {staging_name}')
            db.execute(_DAILY_RECOMMENDATIONS_DDL)
            _copy_legacy_daily_rows(db, staging_name)
            db.execute(f'DROP TABLE {staging_name}')
            if has_legacy:
                _copy_legacy_daily_rows(db, 'daily_recommendations_legacy')
                db.execute('DROP TABLE daily_recommendations_legacy')
        elif has_legacy:
            _copy_legacy_daily_rows(db, 'daily_recommendations_legacy')
            db.execute('DROP TABLE daily_recommendations_legacy')
        post_cols = {row['name'] for row in db.execute('PRAGMA table_info(daily_recommendations)').fetchall()}
        if post_cols and 'restricted_reasons' not in post_cols:
            db.execute("ALTER TABLE daily_recommendations ADD COLUMN restricted_reasons TEXT NOT NULL DEFAULT '{}'")
        db.commit()
    except Exception:
        if db.in_transaction:
            db.rollback()
        raise


def initialize():
    with connection() as db:
        db.executescript(f'''
        CREATE TABLE IF NOT EXISTS tracks (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT, album TEXT,
            source TEXT NOT NULL, platform_id TEXT, path TEXT, sha256 TEXT,
            duration REAL DEFAULT 0, cover TEXT, added REAL NOT NULL,
            analysis TEXT, error TEXT, UNIQUE(source,platform_id)
        );
        CREATE TABLE IF NOT EXISTS criteria (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
            created REAL NOT NULL, updated REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY, status TEXT NOT NULL, payload TEXT NOT NULL,
            progress INTEGER DEFAULT 0, total INTEGER DEFAULT 0,
            message TEXT, results TEXT, errors TEXT, created REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS playlists (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, criteria TEXT NOT NULL,
            track_ids TEXT NOT NULL, platform_id TEXT, url TEXT, status TEXT NOT NULL,
            error TEXT, created REAL NOT NULL, published_ids TEXT DEFAULT '[]'
        );
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS favorites (
            track_id TEXT PRIMARY KEY,
            liked_at REAL NOT NULL
        );
        CREATE TRIGGER IF NOT EXISTS delete_track_favorite
        AFTER DELETE ON tracks
        BEGIN
            DELETE FROM favorites WHERE track_id=OLD.id;
        END;
        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
            updated REAL NOT NULL, created REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS custom_themes (
            atmosphere_material TEXT DEFAULT NULL,
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            tagline TEXT NOT NULL DEFAULT '',
            base_theme_id TEXT NOT NULL DEFAULT 'default',
            accent_rgb TEXT NOT NULL DEFAULT '',
            image TEXT NOT NULL DEFAULT '',
            payload TEXT NOT NULL DEFAULT '{{}}',
            theme_song_track_id TEXT,
            created TEXT NOT NULL,
            updated TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS theme_overrides (
            theme_id TEXT PRIMARY KEY,
            theme_song_track_id TEXT,
            title_image TEXT,
            title_image_file TEXT,
            atmosphere_material TEXT DEFAULT NULL,
            payload TEXT DEFAULT NULL,
            updated TEXT NOT NULL
        );
        {_DAILY_RECOMMENDATIONS_DDL};
        ''')
        _migrate_daily_recommendations(db)
        db.execute('BEGIN IMMEDIATE')
        custom_columns = {row['name'] for row in db.execute('PRAGMA table_info(custom_themes)')}
        if 'atmosphere_material' not in custom_columns:
            db.execute('ALTER TABLE custom_themes ADD COLUMN atmosphere_material TEXT DEFAULT NULL')
        override_columns = {row['name'] for row in db.execute('PRAGMA table_info(theme_overrides)')}
        if 'payload' not in override_columns:
            db.execute('ALTER TABLE theme_overrides ADD COLUMN payload TEXT DEFAULT NULL')
        if 'atmosphere_material' not in override_columns:
            db.execute('ALTER TABLE theme_overrides ADD COLUMN atmosphere_material TEXT DEFAULT NULL')
        for column in ('title_image', 'title_image_file'):
            if column not in override_columns:
                db.execute(f'ALTER TABLE theme_overrides ADD COLUMN {column} TEXT')
        db.execute("UPDATE jobs SET status='interrupted',message='服务已重启，请重新分析；已完成特征仍在缓存。' WHERE status IN ('queued','running')")

def uid():
    return uuid.uuid4().hex

def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')

def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False)

def track_dict(row):
    from .engine import needs_stem_refresh
    d = dict(row)
    d['analysis'] = json.loads(d['analysis']) if d['analysis'] else None
    if needs_stem_refresh(d['analysis']):
        d['analysis'] = None
    d['playable'] = bool(d.pop('path', None))
    d.pop('sha256', None)
    return d

def compact_track(row):
    d = dict(row)
    has_error = bool((d.get('error') or '').strip())
    raw_path = d.get('path')
    if d.get('source') == 'local':
        playable = (not has_error) and bool(raw_path) and Path(raw_path).is_file()
    else:
        playable = (not has_error) and bool(raw_path)
    return {
        'id': d['id'],
        'title': d['title'],
        'artist': d.get('artist') or '',
        'album': d.get('album') or '',
        'source': d['source'],
        'platform_id': d.get('platform_id'),
        'duration': float(d.get('duration') or 0.0),
        'cover': d.get('cover') or '',
        'playable': playable,
        'error': d.get('error'),
    }

def favorite_ids():
    with connection() as conn:
        return [row['track_id'] for row in conn.execute('SELECT track_id FROM favorites ORDER BY liked_at DESC, track_id ASC')]


def setting(key, default=None):
    with connection() as db:
        row = db.execute('SELECT value FROM settings WHERE key=?', (key,)).fetchone()
    return json.loads(row[0]) if row else default

def set_setting(key, value):
    with connection() as db:
        db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)', (key, encode(value)))
