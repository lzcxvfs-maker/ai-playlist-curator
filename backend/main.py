import asyncio
import inspect
import json
import mimetypes
import re
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import UploadFile as StarletteUploadFile
from starlette.formparsers import MultiPartException
from pydantic import BaseModel, StrictBool
from .config import DATA, ROOT
from . import config, db, platform, jobs, library, sessions, events, themes, daily, publish_review
from .schemas import (
    SessionCreateRequest, SessionPatchRequest, SessionRecord, RescoreRequest,
    CalibrateAxesRequest, AnalysisSettings, BackgroundAnalyzeRequest,
    ApplyThemeRequest, ApplyThemeResponse,
    ThemeMaterialRequest, LauncherPrefsRequest,
    CustomThemeCreateRequest, CustomThemePatchRequest, ThemeCriteriaUpdateRequest, ThemeSongRequest, ThemeObject,
    DailySyncRequest, DailyAnalyzeRequest,
)
from .audio import FORMATS, MAX_BYTES, probe, content_hash, embedded_cover
from .classifier import interpret
from .engine import engine
from .schemas import Criteria, AnalyzeRequest, PlaylistRequest, TrackIds, LinkRequest, TrackLinkRequest, CookieRequest, InterpretRequest
from .agent_routes import router as agent_router


class FavoriteRequest(BaseModel):
    liked: StrictBool

@asynccontextmanager
async def lifespan(app):
    db.initialize()
    library.cleanup_staging()
    yield
    jobs.shutdown_background()

app = FastAPI(title='tuneseek · 音频智能歌单', version='1.0.0', lifespan=lifespan)
app.include_router(agent_router)

@app.exception_handler(RequestValidationError)
async def safe_validation_error(request, exc):
    # Pydantic's default errors include the rejected input (including secrets).
    return JSONResponse(status_code=422, content={'detail': [
        {'loc': e['loc'], 'msg': e['msg'], 'type': e['type']} for e in exc.errors()
    ]})
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['127.0.0.1', 'localhost', 'testserver'])
import os

def _build_allowed_origins() -> list[str]:
    port_raw = (
        os.environ.get('TUNESEEK_PORT')
        or os.environ.get('CURATOR_PORT')
        or os.environ.get('PORT')
        or '8765'
    ).strip()
    active_port = port_raw if (port_raw.isdigit() and 1 <= int(port_raw) <= 65535) else '8765'
    origins = [
        f'http://127.0.0.1:{active_port}',
        f'http://localhost:{active_port}',
        'http://127.0.0.1:5173',
        'http://localhost:5173',
    ]
    if os.environ.get('CURATOR_DATA_DIR'):
        origins.append('http://127.0.0.1:8875')
    return list(dict.fromkeys(origins))

def _is_allowed_origin(origin: str, request: Request) -> bool:
    if origin in ORIGINS:
        return True
    host = (request.headers.get('host') or '').strip().lower()
    if host and origin.strip().lower() == f'http://{host}':
        hostname = host.split(':', 1)[0]
        if hostname in ('127.0.0.1', 'localhost'):
            return True
    return False

ORIGINS = _build_allowed_origins()
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=['GET','POST','PUT','PATCH','DELETE'], allow_headers=['Content-Type'])

THEME_IMAGE_UPLOAD_PATH_RE = re.compile(r'^/api/themes/[^/]+/(?:image|title-image)/?$')
THEME_IMAGE_BODY_MAX_BYTES = themes.THEME_IMAGE_MAX_BYTES + 64 * 1024
_THEME_FORM_LIMIT_KWARGS: dict[str, int] = {'max_files': 1, 'max_fields': 4}
if 'max_part_size' in inspect.signature(Request.form).parameters:
    _THEME_FORM_LIMIT_KWARGS['max_part_size'] = 4096


class _ThemeUploadBodyTooLarge(Exception):
    pass


class ThemeUploadLimitMiddleware:
    """Enforce raw HTTP body bounds before multipart parsing on theme image uploads."""

    def __init__(self, app, max_bytes: int = THEME_IMAGE_BODY_MAX_BYTES):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope.get('type') != 'http' or scope.get('method', '').upper() != 'POST':
            await self.app(scope, receive, send)
            return
        if not THEME_IMAGE_UPLOAD_PATH_RE.fullmatch(scope.get('path', '')):
            await self.app(scope, receive, send)
            return
        headers = {k.lower(): v for k, v in scope.get('headers', [])}
        raw_cl = headers.get(b'content-length')
        if raw_cl is not None:
            try:
                content_length = int(raw_cl.decode('ascii').strip())
            except (UnicodeDecodeError, ValueError):
                resp = JSONResponse(status_code=400, content={'detail': '请求长度头无效。'})
                await resp(scope, receive, send)
                return
            if content_length < 0:
                resp = JSONResponse(status_code=400, content={'detail': '请求长度头无效。'})
                await resp(scope, receive, send)
                return
            if content_length > self.max_bytes:
                resp = JSONResponse(status_code=413, content={'detail': '主题图片大小不能超过 8 MB。'})
                await resp(scope, receive, send)
                return

        received = 0
        response_started = False

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message.get('type') == 'http.request':
                received += len(message.get('body', b''))
                if received > self.max_bytes:
                    raise _ThemeUploadBodyTooLarge()
            return message

        async def guarded_send(message):
            nonlocal response_started
            if message.get('type') == 'http.response.start':
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, guarded_send)
        except _ThemeUploadBodyTooLarge:
            if not response_started:
                resp = JSONResponse(status_code=413, content={'detail': '主题图片大小不能超过 8 MB。'})
                await resp(scope, receive, send)


app.add_middleware(ThemeUploadLimitMiddleware)

@app.middleware('http')
async def local_browser_only(request: Request, call_next):
    origin = request.headers.get('origin')
    if request.url.path.startswith('/api/') and request.method not in ('GET','HEAD','OPTIONS') and ((origin and not _is_allowed_origin(origin, request)) or request.headers.get('sec-fetch-site') == 'cross-site'):
        response = JSONResponse(status_code=403, content={'detail': '仅允许本机应用页面执行此操作。'})
    else:
        response = await call_next(request)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    if request.url.path.startswith('/api/') and request.url.path != '/api/events':
        response.headers['Cache-Control'] = 'no-store'
    return response

def get_track(track_id):
    with db.connection() as conn:
        row = conn.execute('SELECT * FROM tracks WHERE id=?', (track_id,)).fetchone()
    if not row:
        raise HTTPException(404, '歌曲不存在。')
    return row

def check_tracks(ids):
    for track_id in set(ids):
        get_track(track_id)

def decode_job(row):
    d = dict(row)
    for field in ['payload','results','errors']:
        d[field] = json.loads(d[field]) if d[field] else ([] if field != 'payload' else {})
    scope = set(d['payload'].get('track_ids', []))
    if scope:
        d['results'] = [r for r in d['results'] if r['track_id'] in scope]
    d['scoring_version'] = 2 if d['results'] and all(r.get('components', {}).get('scoring_version') == 2 for r in d['results']) else 1
    return d

def decode_playlist(row):
    d = dict(row)
    for field in ['criteria','track_ids','published_ids']:
        d[field] = json.loads(d[field])
    return d

@app.get('/api/health')
def health():
    with db.connection() as conn:
        count = conn.execute('SELECT COUNT(*) FROM tracks').fetchone()[0]
        analyzed = conn.execute('SELECT COUNT(*) FROM tracks WHERE analysis IS NOT NULL').fetchone()[0]
        playlists = conn.execute('SELECT COUNT(*) FROM playlists').fetchone()[0]
    return {'ok': True, 'application': 'TuneSeek', 'tracks': count, 'analyzed': analyzed, 'playlists': playlists, 'engine': engine.status()}

@app.get('/api/themes')
def list_themes():
    return {'themes': themes.list_themes(), 'default_theme_id': 'default'}


@app.put('/api/themes/{theme_id}/material', response_model=ThemeObject)
def put_theme_material(theme_id: str, request: ThemeMaterialRequest):
    try:
        return themes.set_theme_material(theme_id, request.atmosphere_material)
    except KeyError as exc:
        raise HTTPException(404, '主题不存在。') from exc


@app.get('/api/launcher-prefs')
def get_launcher_prefs():
    try:
        prefs = json.loads((config.DATA / 'launcher-prefs.json').read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        prefs = {}
    raw = prefs.get('close_behavior') if isinstance(prefs, dict) else None
    return {'close_behavior': 'tray' if raw == 'tray' else 'exit'}


@app.put('/api/launcher-prefs')
def put_launcher_prefs(request: LauncherPrefsRequest):
    path = config.DATA / 'launcher-prefs.json'
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        temp_path = Path(tmp.name)
    try:
        temp_path.write_text(request.model_dump_json(), encoding='utf-8')
        temp_path.replace(path)
    finally:
        temp_path.unlink(missing_ok=True)
    return request.model_dump()


@app.post('/api/themes', response_model=ThemeObject)
def create_theme(request: CustomThemeCreateRequest):
    return themes.create_custom_theme(request)


@app.patch('/api/themes/{theme_id}', response_model=ThemeObject)
def patch_theme(theme_id: str, request: CustomThemePatchRequest):
    return themes.update_custom_theme(theme_id, request)


@app.delete('/api/themes/{theme_id}')
def remove_theme(theme_id: str):
    return themes.delete_custom_theme(theme_id)


@app.put('/api/themes/{theme_id}/criteria', response_model=ThemeObject)
def put_theme_criteria(theme_id: str, request: ThemeCriteriaUpdateRequest):
    return themes.update_theme_criteria(theme_id, request)


@app.put('/api/themes/{theme_id}/theme-song', response_model=ThemeObject)
def put_theme_song(theme_id: str, request: ThemeSongRequest):
    return themes.set_theme_song(theme_id, request.track_id)


def _image_upload_docs(*, background: bool = False) -> dict:
    properties = {'file': {'type': 'string', 'format': 'binary'}}
    if background:
        properties['accent_rgb'] = {'type': 'string', 'description': 'RGB sampled from the image'}
    return {
        'requestBody': {
            'required': True,
            'content': {
                'multipart/form-data': {
                    'schema': {
                        'type': 'object',
                        'required': ['file'],
                        'properties': properties,
                    },
                },
            },
        },
    }


async def _read_theme_upload(request: Request) -> tuple[bytes, str | None]:
    content_type = (request.headers.get('content-type') or '').lower()
    if 'multipart/form-data' not in content_type:
        raise HTTPException(422, '请使用 multipart/form-data 上传主题图片。')
    try:
        form = await request.form(**_THEME_FORM_LIMIT_KWARGS)
    except (MultiPartException, ValueError) as exc:
        raise HTTPException(400, '无效的多部分表单请求或上传字段超出限制。') from exc
    try:
        for _, value in form.multi_items():
            if isinstance(value, str) and len(value.encode('utf-8')) > 4096:
                raise HTTPException(400, '表单字段大小超出限制。')
        file_items = [value for value in form.getlist('file') if isinstance(value, StarletteUploadFile)]
        if len(file_items) != 1:
            raise HTTPException(422, '请提供单个有效的图片文件。')
        upload = file_items[0]
        accent_rgb = form.get('accent_rgb')
        if accent_rgb is not None:
            try:
                accent_rgb = themes.validate_accent_rgb(accent_rgb)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
        chunks = []
        total = 0
        while chunk := await upload.read(1024 * 1024):
            total += len(chunk)
            if total > themes.THEME_IMAGE_MAX_BYTES:
                raise HTTPException(413, '主题图片大小不能超过 8 MB。')
            chunks.append(chunk)
        raw = b''.join(chunks)
    finally:
        await form.close()
    return raw, accent_rgb


@app.post('/api/themes/{theme_id}/image', openapi_extra=_image_upload_docs(background=True))
async def upload_theme_image(theme_id: str, request: Request):
    themes.ensure_custom_theme_writable(theme_id)
    raw, accent_rgb = await _read_theme_upload(request)
    return await asyncio.to_thread(themes.save_theme_image, theme_id, raw, accent_rgb)


@app.get('/api/themes/{theme_id}/image')
def get_theme_image(theme_id: str):
    content, media_type = themes.read_theme_image_bytes(theme_id)
    return Response(
        content=content,
        media_type=media_type,
        headers={'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'},
    )


@app.post('/api/themes/{theme_id}/title-image', response_model=ThemeObject, openapi_extra=_image_upload_docs())
async def upload_title_image(theme_id: str, request: Request):
    raw, _ = await _read_theme_upload(request)
    return await asyncio.to_thread(themes.set_title_image, theme_id, raw)


@app.get('/api/themes/{theme_id}/title-image')
def get_title_image(theme_id: str, v: str | None = None):
    content, media_type = themes.read_title_image_bytes(theme_id, v)
    return Response(content=content, media_type=media_type)


@app.delete('/api/themes/{theme_id}/title-image', response_model=ThemeObject)
def clear_title_image(theme_id: str):
    return themes.set_title_image(theme_id, None)


@app.get('/api/daily-recommendations')
def get_daily_recommendations(theme_id: str = 'default', include_counts: bool = True, date: str | None = None):
    return daily.classify_daily_for_theme(theme_id=theme_id, date=date, include_counts=include_counts)


@app.post('/api/daily-recommendations/sync')
def sync_daily_recommendations(request: DailySyncRequest | None = None):
    req = request or DailySyncRequest()
    return daily.sync_daily_and_classify(
        theme_id=req.theme_id,
        force=req.force,
        auto_analyze=req.auto_analyze,
        passive=req.passive,
        include_counts=req.include_counts,
    )


@app.post('/api/daily-recommendations/analyze')
def analyze_daily_recommendations(request: DailyAnalyzeRequest | None = None):
    req = request or DailyAnalyzeRequest()
    return daily.start_daily_analysis(date=req.date, passive=False, theme_id=req.theme_id)


@app.get('/api/tracks')
def tracks():
    with db.connection() as conn:
        return [db.track_dict(row) for row in conn.execute('SELECT * FROM tracks ORDER BY added DESC')]


@app.get('/api/favorites')
def list_favorites():
    return {'track_ids': db.favorite_ids()}


@app.put('/api/favorites/{track_id}')
def set_favorite(track_id: str, request: FavoriteRequest):
    with db.connection() as conn:
        conn.execute('BEGIN IMMEDIATE')
        if not conn.execute('SELECT 1 FROM tracks WHERE id=?', (track_id,)).fetchone():
            raise HTTPException(404, '歌曲不存在。')
        if request.liked:
            conn.execute(
                'INSERT OR IGNORE INTO favorites(track_id,liked_at) VALUES(?,?)',
                (track_id, time.time()),
            )
        else:
            conn.execute('DELETE FROM favorites WHERE track_id=?', (track_id,))
    return {'track_id': track_id, 'liked': request.liked}

@app.post('/api/import/local')
async def import_local(files: Annotated[list[UploadFile], File()]):
    if len(files)>200:
        raise HTTPException(400, '每批最多导入 200 首歌曲。')
    imported, errors = [], []
    for upload in files:
        title = Path(upload.filename or '未命名').stem
        suffix = Path(upload.filename or '').suffix.lower()
        track_id = db.uid()
        target = DATA / 'audio' / f'{track_id}{suffix}'
        try:
            if suffix not in FORMATS:
                raise ValueError('请选择 MP3、WAV、FLAC 或 M4A 音频。')
            size = 0
            with target.open('wb') as f:
                while chunk := await upload.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise ValueError('单个文件不能超过 300 MB。')
                    f.write(chunk)
            duration, tags = await asyncio.to_thread(probe, target)
            digest = await asyncio.to_thread(content_hash, target)
            with db.connection() as conn:
                old = conn.execute("SELECT * FROM tracks WHERE sha256=? AND source='local'", (digest,)).fetchone()
                if old:
                    target.unlink()
                    imported.append(db.track_dict(old))
                    continue
                cover = await asyncio.to_thread(embedded_cover, target, track_id)
                conn.execute('INSERT INTO tracks(id,title,artist,album,source,path,sha256,duration,cover,added) VALUES(?,?,?,?,?,?,?,?,?,?)', (track_id, tags.get('title') or title, tags.get('artist','本地音乐'), tags.get('album',''), 'local', str(target), digest, duration, cover, time.time()))
                imported.append(db.track_dict(conn.execute('SELECT * FROM tracks WHERE id=?', (track_id,)).fetchone()))
        except Exception as exc:
            target.unlink(missing_ok=True)
            errors.append({'filename': upload.filename, 'message': str(exc)})
        finally:
            await upload.close()
    return {'tracks': imported, 'errors': errors}

@app.post('/api/tracks/{track_id}/prepare')
def prepare(track_id: str):
    try:
        platform.ensure_audio(dict(get_track(track_id)))
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, str(exc)) from exc
    return {'url': f'/api/tracks/{track_id}/audio'}

@app.get('/api/tracks/{track_id}/audio')
def stream_audio(track_id: str):
    track = get_track(track_id)
    if not track['path'] or not Path(track['path']).exists():
        raise HTTPException(404, '请先准备该歌曲音频。')
    return FileResponse(track['path'], media_type=mimetypes.guess_type(track['path'])[0] or 'audio/mpeg')

@app.get('/api/covers/{track_id}')
def cover(track_id: str):
    if not re.fullmatch('[a-f0-9]{32}', track_id):
        raise HTTPException(404)
    path = DATA/'covers'/f'{track_id}.jpg'
    if not path.exists():
        raise HTTPException(404)
    return FileResponse(path, media_type='image/jpeg')

@app.get('/api/chat-images/{image_id}')
def chat_image(image_id: str):
    if not re.fullmatch(r'[a-f0-9]{32}', image_id):
        raise HTTPException(404)
    root = db.DATA.resolve()
    folder = root / 'chat_images'
    if folder.resolve() != folder:
        raise HTTPException(404)
    for suffix, media_type in (('.jpg', 'image/jpeg'), ('.png', 'image/png')):
        path = folder / (image_id + suffix)
        if path.is_file() and not path.is_symlink() and path.resolve().parent == folder:
            return FileResponse(path, media_type=media_type, headers={'X-Content-Type-Options': 'nosniff'})
    raise HTTPException(404)

@app.patch('/api/tracks/{track_id}/link')
@library.locked
def link_song(track_id: str, request: TrackLinkRequest):
    track = get_track(track_id)
    if track['source'] != 'local':
        raise HTTPException(400, '平台歌曲已有关联。')
    if request.platform_id is None:
        with db.connection() as conn:
            conn.execute('UPDATE tracks SET platform_id=NULL WHERE id=?', (track_id,))
        return {'linked': None}
    detail = platform.call('song_detail', {'ids': request.platform_id}).get('songs', [])
    if not detail:
        raise HTTPException(404, '未找到对应网易云歌曲。')
    with db.connection() as conn:
        existing = conn.execute("SELECT id FROM tracks WHERE source='local' AND platform_id=? AND id<>?", (request.platform_id, track_id)).fetchone()
        if existing:
            raise HTTPException(409, '另一首本地歌曲已关联此平台 ID。')
        conn.execute('UPDATE tracks SET platform_id=? WHERE id=?', (request.platform_id, track_id))
    return {'linked': platform.normalize_song(detail[0])}

@app.post('/api/interpret')
def interpret_conditions(criteria: InterpretRequest):
    from .interpretation import interpret_form
    return interpret_form(criteria)

@app.post('/api/jobs')
@library.locked
def create_job(request: AnalyzeRequest):
    session_record = sessions.get(request.session_id) if request.session_id else None
    if request.theme_id is not None:
        effective_criteria, effective_axes, applied_theme = themes.resolve_effective_screening(
            request.criteria, request.axes, request.theme_id
        )
        if applied_theme:
            request = request.model_copy(update={
                'criteria': effective_criteria,
                'axes': effective_axes,
                'theme_id': themes.normalize_theme_id(request.theme_id),
            })
    elif session_record is not None and not themes.has_user_screening_input(request.criteria, request.axes):
        # Inherit only explicitly persisted session screening fields; never inject skin-only theme_id presets.
        s_payload = session_record['payload']
        s_criteria = Criteria.model_validate(s_payload.get('criteria') or {})
        s_axes = dict(s_payload.get('axes') or {})
        if themes.has_user_screening_input(s_criteria, s_axes):
            if s_payload.get('positive_weights') and not s_criteria.positive_weights:
                s_criteria = s_criteria.model_copy(update={'positive_weights': dict(s_payload['positive_weights'])})
            if s_payload.get('negative_weights') and not s_criteria.negative_weights:
                s_criteria = s_criteria.model_copy(update={'negative_weights': dict(s_payload['negative_weights'])})
            request = request.model_copy(update={'criteria': s_criteria, 'axes': s_axes})
    criteria = request.criteria
    if not request.track_ids:
        raise HTTPException(422, '请先选择要筛选的歌曲。')
    if not any([criteria.positive_ids, criteria.negative_ids, criteria.model_prompt.strip(), criteria.description.strip(), criteria.style, criteria.vocals, criteria.melody, criteria.rhythm, criteria.mood, criteria.energy, any(request.axes.values()), any(criteria.axes.values())]):
        raise HTTPException(422, '请至少选择参考歌曲、填写一项听感条件，或选择一个情绪主题预设。')
    check_tracks(request.track_ids + criteria.positive_ids + criteria.negative_ids)
    jobs.ensure_foreground_slot(status_code=409, detail='已有分析任务，请等待或取消后再试。')
    return {'id': jobs.submit(request)}


@app.get('/api/settings/analysis')
def get_analysis_settings():
    return jobs.analysis_settings()


@app.put('/api/settings/analysis')
def put_analysis_settings(request: AnalysisSettings):
    return jobs.save_analysis_settings(request)


@app.get('/api/analyze/background')
def get_background_analysis():
    return jobs.background_status()


@app.post('/api/analyze/background')
@library.locked
def background_analysis(request: BackgroundAnalyzeRequest):
    return jobs.enqueue_background(request.track_ids)


@app.post('/api/analyze/background/pause')
def pause_background_analysis():
    return jobs.pause_background()


@app.post('/api/analyze/background/resume')
def resume_background_analysis():
    return jobs.resume_background()

@app.get('/api/jobs')
def list_jobs():
    with db.connection() as conn:
        return [decode_job(r) for r in conn.execute('SELECT * FROM jobs ORDER BY created DESC LIMIT 30')]

@app.get('/api/jobs/{job_id}')
def job_status(job_id: str):
    with db.connection() as conn:
        row = conn.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
    if not row:
        raise HTTPException(404, '分析任务不存在。')
    return decode_job(row)

@app.post('/api/jobs/{job_id}/cancel')
def cancel_job(job_id: str):
    job_status(job_id)
    event = jobs.cancel_events.get(job_id)
    if event:
        event.set()
    return {'message': '将在当前歌曲分析结束后停止。'}

@app.get('/api/criteria')
def list_criteria():
    with db.connection() as conn:
        return [{**dict(r), 'payload': json.loads(r['payload']), 'source': json.loads(r['payload']).get('source', 'standard')}
                for r in conn.execute('SELECT * FROM criteria ORDER BY updated DESC')]

@app.post('/api/criteria')
@library.locked
def save_criteria(criteria: Criteria):
    check_tracks(criteria.positive_ids + criteria.negative_ids)
    criteria_id = db.uid()
    with db.connection() as conn:
        conn.execute('INSERT INTO criteria VALUES(?,?,?,?,?)', (criteria_id, criteria.name, db.encode(criteria.model_dump()), time.time(), time.time()))
    return {'id': criteria_id}

@app.get('/api/criteria/{criteria_id}')
def criterion(criteria_id: str):
    with db.connection() as conn:
        row = conn.execute('SELECT * FROM criteria WHERE id=?', (criteria_id,)).fetchone()
    if not row:
        raise HTTPException(404, '分类标准不存在。')
    return {**dict(row), 'payload': json.loads(row['payload'])}

@app.put('/api/criteria/{criteria_id}')
@library.locked
def update_criteria(criteria_id: str, criteria: Criteria):
    criterion(criteria_id)
    check_tracks(criteria.positive_ids + criteria.negative_ids)
    with db.connection() as conn:
        conn.execute('UPDATE criteria SET name=?,payload=?,updated=? WHERE id=?', (criteria.name, db.encode(criteria.model_dump()), time.time(), criteria_id))
    return {'id': criteria_id}

@app.get('/api/playlists')
def list_playlists():
    with db.connection() as conn:
        return [decode_playlist(r) for r in conn.execute('SELECT * FROM playlists ORDER BY created DESC')]

@app.post('/api/playlists')
@library.locked
def save_playlist(request: PlaylistRequest):
    # The submitted list is authoritative. Reference IDs are scoring parameters,
    # even when an older client still sends include_positive_references.
    if not request.track_ids:
        raise HTTPException(422, '请先选入歌曲。')
    check_tracks(request.track_ids + request.criteria.positive_ids + request.criteria.negative_ids)
    playlist_id = db.uid()
    payload = request.criteria.model_dump()
    payload['name'] = request.name
    with db.connection() as conn:
        conn.execute('INSERT INTO playlists(id,name,criteria,track_ids,status,created) VALUES(?,?,?,?,?,?)', (playlist_id, request.name, db.encode(payload), db.encode(list(dict.fromkeys(request.track_ids))), 'local', time.time()))
        conn.execute('INSERT INTO criteria VALUES(?,?,?,?,?)', (playlist_id, request.name, db.encode({**payload, 'source': 'playlist'}), time.time(), time.time()))
    return {'id': playlist_id}

@app.get('/api/playlists/{playlist_id}')
def playlist_detail(playlist_id: str):
    with db.connection() as conn:
        row = conn.execute('SELECT * FROM playlists WHERE id=?', (playlist_id,)).fetchone()
    if not row:
        raise HTTPException(404, '歌单不存在。')
    return decode_playlist(row)

publish_lock = threading.Lock()

@app.patch('/api/playlists/{playlist_id}')
@library.locked
def update_playlist_draft(playlist_id: str, request: PlaylistRequest):
    # A failed account preflight leaves a local draft editable. Once a remote
    # create has started, the snapshot must stay fixed for safe retry/recovery.
    if not publish_lock.acquire(blocking=False):
        raise HTTPException(409, '歌单正在确认写入，请等待完成后再调整。')
    try:
        saved = playlist_detail(playlist_id)
        if saved['status'] != 'local' or saved['platform_id']:
            raise HTTPException(409, '这份歌单已开始同步，不能修改名称或曲目；请另存一份歌单。')
        ids = list(dict.fromkeys(request.track_ids))
        if not ids:
            raise HTTPException(422, '请先选入歌曲。')
        check_tracks(ids + request.criteria.positive_ids + request.criteria.negative_ids)
        payload = {**request.criteria.model_dump(), 'name': request.name}
        with db.connection() as conn:
            conn.execute('UPDATE playlists SET name=?,criteria=?,track_ids=?,error=NULL WHERE id=?',
                         (request.name, db.encode(payload), db.encode(ids), playlist_id))
            conn.execute('UPDATE criteria SET name=?,payload=?,updated=? WHERE id=?',
                         (request.name, db.encode({**payload, 'source': 'playlist'}), time.time(), playlist_id))
        return playlist_detail(playlist_id)
    finally:
        publish_lock.release()

def _publish_tracks(saved):
    return publish_review.selected_tracks(saved['track_ids'], saved['criteria'].get('positive_ids', []))


@app.post('/api/playlists/publish-review')
def review_publish(request: publish_review.ReviewRequest):
    if request.playlist_id:
        saved = playlist_detail(request.playlist_id)
        name, target = saved['name'], saved['platform_id']
        if saved['status'] == 'published' or (not target and saved['status'] != 'local'):
            raise HTTPException(409, '请先核实上次创建结果，再继续同步。')
        tracks = _publish_tracks(saved)
    else:
        name, target = request.name.strip(), None
        if (not name or len(set(request.track_ids)) != len(request.track_ids)
                or not set(request.reference_ids).issubset(request.track_ids)):
            raise HTTPException(422, '请核对歌单名称和所选曲目。')
        tracks = publish_review.selected_tracks(request.track_ids, request.reference_ids)
        if len(tracks) != len(request.track_ids):
            raise HTTPException(409, '部分曲目的播放权限已变更，请重新选择。')
    user, epoch, cookie = publish_review.publishing_account()
    review = publish_review.snapshot(user, epoch, cookie, name, tracks, request.private, target)
    return publish_review.issue(review, request.playlist_id, cookie)


@app.post('/api/playlists/{playlist_id}/publish')
def publish(playlist_id: str, request: publish_review.ConfirmedPublish):
    if not request.confirm:
        raise HTTPException(400, '请在确认页确认最终曲目和歌单名称。')
    if not publish_lock.acquire(blocking=False):
        raise HTTPException(409, '已有歌单正在写入，请稍后查看结果。')
    try:
        saved = playlist_detail(playlist_id)
        ticket = publish_review.consume(request.review_token, playlist_id) if request.review_token else None
        if saved['status'] == 'published':
            if ticket:
                raise HTTPException(409, '这份歌单已同步，请查看已保存的歌单。')
            return saved
        selected = _publish_tracks(saved)
        user, epoch, cookie = publish_review.publishing_account()
        platform_id = saved['platform_id']
        if saved['status'] in ('creating', 'uncertain') and not platform_id:
            raise HTTPException(409, '上次创建的响应中断。请在网易云检查是否已创建，使用“关联已有歌单”后重试添加，避免重复创建。')
        if not ticket:
            raise HTTPException(409, '请先在确认页核对本次发布内容。')
        review = publish_review.snapshot(user, epoch, cookie, saved['name'], selected, request.private, platform_id)
        publish_review.verify(ticket, review, request.private, cookie)

        def check_local_target():
            publish_review.check_account(epoch, cookie)
            current = playlist_detail(playlist_id)
            if (current['name'] != saved['name'] or current['platform_id'] != platform_id
                    or _publish_tracks(current) != selected):
                raise HTTPException(409, publish_review.CHANGED)

        wanted = list(dict.fromkeys(t['platform_id'] for t in selected))
        present = {t['platform_id'] for t in review['tracks'] if t['present']}
        remote_name = review['remote_name'] or saved['name']

        def read_members():
            publish_review.check_account(epoch, cookie)
            current_name, private, members = publish_review.remote_playlist(platform_id, user['uid'], cookie)
            if current_name != remote_name or private != request.private:
                raise HTTPException(409, publish_review.CHANGED)
            return members

        creating = not platform_id
        if creating:
            with library.mutation_lock, db.connection() as conn:
                check_local_target()
                conn.execute("UPDATE playlists SET status='creating',error=NULL WHERE id=?", (playlist_id,))
            try:
                created = platform.call('playlist_create', {'name': saved['name'], 'privacy': 10 if request.private else 0},
                                        authenticated=True, cookie_override=cookie)
                target = created.get('playlist')
                if not isinstance(target, dict) or not publish_review.valid_id(target.get('id')):
                    raise HTTPException(502, '未收到有效的歌单编号，请先核实网易云上的创建结果。')
                platform_id = str(target['id'])
            except Exception as exc:
                with library.mutation_lock, db.connection() as conn:
                    conn.execute("UPDATE playlists SET status='uncertain',error=? WHERE id=?", (str(getattr(exc,'detail',exc)), playlist_id))
                raise
            with library.mutation_lock, db.connection() as conn:
                conn.execute("UPDATE playlists SET platform_id=?,url=?,status='partial' WHERE id=?", (platform_id, f'https://music.163.com/#/playlist?id={platform_id}', playlist_id))
        try:
            if creating:
                present = read_members()
            pending = [t for t in wanted if t not in present]
            for start in range(0, len(pending), 100):
                # Another client may have added songs between batches. Never
                # re-add tracks that the user reviewed as already present.
                batch = [t for t in pending[start:start + 100] if t not in present]
                if not batch:
                    continue
                check_local_target()
                platform.call('playlist_tracks', {'op': 'add', 'pid': platform_id, 'tracks': ','.join(batch)},
                              authenticated=True, cookie_override=cookie)
                present = read_members()
            missing = set(wanted) - present
            status = 'partial' if missing else 'published'
            error = f'{len(missing)} 首歌曲未能确认写入，请检查平台权限后重试。' if missing else None
            with library.mutation_lock, db.connection() as conn:
                check_local_target()
                conn.execute('UPDATE playlists SET status=?,error=?,published_ids=? WHERE id=?', (status, error, db.encode(sorted(present.intersection(wanted))), playlist_id))
        except Exception as exc:
            with library.mutation_lock, db.connection() as conn:
                conn.execute("UPDATE playlists SET status='partial',error=?,published_ids=? WHERE id=?",
                             (str(getattr(exc,'detail',exc)), db.encode(sorted(present.intersection(wanted))), playlist_id))
            raise
        return playlist_detail(playlist_id)
    finally:
        publish_lock.release()

@app.post('/api/playlists/{playlist_id}/attach')
def attach_playlist(playlist_id: str, request: LinkRequest):
    if not publish_lock.acquire(blocking=False):
        raise HTTPException(409, '歌单正在确认写入，请等待完成后再关联。')
    try:
        saved = playlist_detail(playlist_id)
        if saved['platform_id'] or saved['status'] not in ('creating', 'uncertain'):
            raise HTTPException(409, '只有创建结果待确认的歌单可以关联。')
        user, epoch, cookie = publish_review.publishing_account()
        publish_review.remote_playlist(request.platform_id, user['uid'], cookie)
        with library.mutation_lock, db.connection() as conn:
            publish_review.check_account(epoch, cookie)
            conn.execute("UPDATE playlists SET platform_id=?,url=?,status='partial',error=NULL WHERE id=?", (request.platform_id, f'https://music.163.com/#/playlist?id={request.platform_id}', playlist_id))
        return playlist_detail(playlist_id)
    finally:
        publish_lock.release()

@app.get('/api/playlists/{playlist_id}/export')
def export_playlist(playlist_id: str):
    saved = playlist_detail(playlist_id)
    lines = ['#EXTM3U']
    for track_id in saved['track_ids']:
        track = get_track(track_id)
        if not track['path'] and not track['platform_id']:
            continue
        lines.extend([f'#EXTINF:{int(track["duration"])},{track["artist"]} - {track["title"]}', track['path'] or f'https://music.163.com/#/song?id={track["platform_id"]}'])
    return Response('\n'.join(lines), media_type='audio/x-mpegurl', headers={'Content-Disposition': 'attachment; filename="tuneseek-playlist.m3u8"'})

@app.get('/api/netease/account')
def account():
    return platform.account()

@app.post('/api/netease/qr')
def create_qr():
    return platform.qr_create()

@app.post('/api/netease/cookie')
def cookie_login(request: CookieRequest):
    return platform.connect_cookie(request.cookie)

@app.get('/api/netease/capabilities')
def capability_probe():
    return platform.capabilities()

@app.get('/api/netease/qr/{key}')
def poll_qr(key: str):
    if not re.fullmatch(r'[a-zA-Z0-9-]{8,100}', key):
        raise HTTPException(400, '二维码标识无效。')
    return platform.qr_check(key)

@app.post('/api/netease/logout')
def logout():
    platform.clear_cookie()
    return {'connected': False}

@app.get('/api/netease/search')
def search(q: str | None = None, keyword: str | None = None, offset: int = 0, limit: int = 30):
    query = (q if q is not None else keyword) or ''
    if not 1 <= len(query.strip()) <= 100 or offset < 0:
        raise HTTPException(400, '请输入 1–100 字的搜索词。')
    limit = max(1, min(30, limit))
    return platform.search_songs(query, limit=limit, offset=offset)

@app.post('/api/netease/import')
def import_platform(request: TrackIds):
    if not all(re.fullmatch(r'\d{1,20}', s) for s in request.ids):
        raise HTTPException(400, '歌曲 ID 无效。')
    return {'tracks': platform.import_ids(request.ids)}

@app.get('/api/netease/playlists')
def user_playlists(offset: int=0):
    user = platform.account()
    if not user.get('connected'):
        raise HTTPException(401, '请先扫码登录网易云。')
    r = platform.call('user_playlist', {'uid': user['uid'], 'limit': 100, 'offset': max(0,offset)}, authenticated=True)
    return {'playlists': r.get('playlist', []), 'more': r.get('more',False)}

@app.post('/api/netease/playlists/{playlist_id}/import')
def import_cloud_playlist(playlist_id: str, sample_count: int | None = None):
    if not re.fullmatch(r'\d{1,20}',playlist_id):
        raise HTTPException(400, '歌单 ID 无效。')
    if sample_count is not None and not 1 <= sample_count <= 500:
        raise HTTPException(400, '抽样数量需在 1 到 500 之间。')
    detail = platform.call('playlist_detail', {'id': playlist_id}, authenticated=True).get('playlist', {})
    ids = [str(t['id']) for t in detail.get('trackIds', [])]
    return platform.import_collection(ids, sample_count)


@app.get('/api/netease/playlists/{playlist_id}/preview')
def preview_cloud_playlist(playlist_id: str, limit: int = 5):
    result = playlist_tracks_preview(playlist_id, limit)
    fields = ('platform_id', 'title', 'artist', 'album', 'cover', 'duration')
    return {**result, 'songs': [{k: song[k] for k in fields} for song in result['songs']]}


@app.get('/api/netease/playlists/{playlist_id}/tracks')
def playlist_tracks_preview(playlist_id: str, limit: int = 5):
    if not re.fullmatch(r'\d{1,20}', playlist_id):
        raise HTTPException(400, '歌单 ID 无效。')
    return platform.playlist_tracks_preview(playlist_id, limit=limit)

@app.post('/api/netease/likes/import')
def import_likes(sample_count: int | None = None):
    user = platform.account()
    if not user.get('connected'):
        raise HTTPException(401, '请先扫码登录网易云。')
    if sample_count is not None and not 1 <= sample_count <= 500:
        raise HTTPException(400, '抽样数量需在 1 到 500 之间。')
    ids = [str(x) for x in platform.call('likelist', {'uid': user['uid']}, authenticated=True).get('ids', [])]
    return platform.import_collection(ids, sample_count)

@app.delete('/api/tracks/{track_id}')
def delete_track(track_id: str):
    return library.delete_track(track_id)

@app.delete('/api/playlists/{playlist_id}')
def delete_playlist(playlist_id: str):
    if not publish_lock.acquire(blocking=False):
        raise HTTPException(409, '歌单正在确认写入，请等待完成后再删除。')
    try:
        return library.delete_playlist(playlist_id)
    finally:
        publish_lock.release()

@app.delete('/api/criteria/{criteria_id}')
def delete_criteria(criteria_id: str):
    return library.delete_criteria(criteria_id)

@app.get('/api/sessions', response_model=list[SessionRecord])
def list_sessions():
    return sessions.list_sessions()

@app.get('/api/sessions/current', response_model=SessionRecord)
@library.locked
def current_session():
    return sessions.current()

@app.post('/api/sessions', response_model=SessionRecord)
def create_session(request: SessionCreateRequest):
    return sessions.create(request)

@app.get('/api/sessions/{session_id}', response_model=SessionRecord)
def get_session(session_id: str):
    return sessions.get(session_id)

@app.patch('/api/sessions/{session_id}', response_model=SessionRecord)
@library.locked
def patch_session(session_id: str, request: SessionPatchRequest):
    return sessions.patch(session_id, request)

@app.delete('/api/sessions/{session_id}')
@library.locked
def delete_session(session_id: str):
    return sessions.delete(session_id)

@app.post('/api/sessions/{session_id}/rescore')
def rescore_session(session_id: str, request: RescoreRequest | None = None):
    return sessions.rescore(session_id, request)


@app.post('/api/sessions/{session_id}/calibrate-axes')
@library.locked
def calibrate_session_axes(session_id: str, request: CalibrateAxesRequest | None = None):
    return sessions.calibrate_axes(session_id, request or CalibrateAxesRequest())


@app.post('/api/sessions/{session_id}/apply-theme', response_model=ApplyThemeResponse)
@library.locked
def apply_session_theme(session_id: str, request: ApplyThemeRequest):
    return sessions.apply_theme(session_id, request)

@app.get('/api/events')
async def event_stream(request: Request, job_id: str | None = None):
    async def stream():
        async with events.subscribe(job_id) as queue:
            yield events.encode('connected', {'ok': True})
            if job_id:
                with db.connection() as conn:
                    row = conn.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
                if row:
                    yield events.encode('job_snapshot', {**{k: row[k] for k in ('status', 'progress', 'total', 'message')}, 'job_id': job_id})
                    if row['status'] in events.TERMINAL_STATUSES:
                        return
            else:
                yield events.encode('bg_progress', jobs.background_status())
            while not await request.is_disconnected():
                try:
                    name, payload = await asyncio.wait_for(queue.get(), timeout=15)
                    yield events.encode(name, payload)
                    if job_id and (name in events.TERMINAL_EVENTS or payload.get('status') in events.TERMINAL_STATUSES):
                        return
                except asyncio.TimeoutError:
                    yield ': keepalive\n\n'
    return StreamingResponse(stream(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})

# The production app is served from the same loopback origin as the API.
dist = ROOT / 'frontend' / 'dist'
if dist.exists():
    app.mount('/', StaticFiles(directory=dist, html=True), name='frontend')
