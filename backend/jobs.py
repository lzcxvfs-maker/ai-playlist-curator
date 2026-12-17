import json
import os
import threading
import time
import tempfile
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
import numpy as np
from . import db, events, themes
from .config import DATA
from .engine import AudioEngine, engine, MODEL_VERSION
from .schemas import AnalyzeRequest, AnalysisSettings
from .classifier import rank
from .platform import ensure_audio

PREFETCH_WORKERS = 4
PREFETCH_QUEUE_DEPTH = 4
MAX_FOREGROUND_JOBS = 3

pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='audio-analysis')
cancel_events = {}
_priority = threading.Condition(threading.RLock())
_compute_lock = threading.Lock()
_foreground_jobs = set()
foreground_active = 0
_background = None
_background_paused = False


def analysis_settings():
    return AnalysisSettings(**(db.setting('analysis_settings', {}) or {})).model_dump()


def save_analysis_settings(request):
    global _background_paused
    settings = analysis_settings()
    was_enabled = bool(settings['auto_analyze_enabled'])
    changes = request.model_dump(exclude_unset=True)
    settings.update(changes)
    db.set_setting('analysis_settings', settings)
    if not settings['auto_analyze_enabled']:
        pause_background()
    elif not was_enabled and changes.get('auto_analyze_enabled') is True:
        with _priority:
            _background_paused = False
            if _background is not None:
                _background.paused = False
                _priority.notify_all()
    return settings


def _foreground(job_id, active):
    global foreground_active
    with _priority:
        if active:
            _foreground_jobs.add(job_id)
        else:
            _foreground_jobs.discard(job_id)
        foreground_active = len(_foreground_jobs)
        _priority.notify_all()


class BackgroundWorker:
    """One low-priority consumer. Never overlaps foreground model execution."""
    def __init__(self):
        self.root = DATA.resolve()
        self.queue = []
        self.completed = 0
        self.total = 0
        self.current_title = ''
        self.current_id = None
        self.paused = _background_paused
        self.stopping = False
        self.thread = threading.Thread(target=self.run, name='background-analysis', daemon=True)
        self.thread.start()

    def snapshot(self):
        settings = analysis_settings()
        with _priority:
            return {'enabled': settings['auto_analyze_enabled'],
                    'status': 'paused' if self.paused or (foreground_active and (self.queue or self.current_id)) else 'running' if self.queue or self.current_id else 'idle',
                    'queued': len(self.queue), 'completed': self.completed, 'total': self.total,
                    'current_title': self.current_title, 'local_limit': settings['auto_analyze_local_limit'],
                    'netease_limit': settings['auto_analyze_netease_limit']}

    def progress(self):
        events.publish('bg_progress', self.snapshot())

    def run(self):
        while True:
            with _priority:
                _priority.wait_for(lambda: self.stopping or (self.queue and not self.paused and not foreground_active))
                if self.stopping:
                    return
            # Recheck after obtaining the lock: a foreground request can arrive
            # between the wakeup and lock acquisition. An in-flight native call
            # completes safely; no next background track starts ahead of it.
            with _compute_lock:
                from .library import mutation_lock
                with mutation_lock, _priority:
                    if self.stopping:
                        return
                    if foreground_active or self.paused or not self.queue:
                        continue
                    track_id = self.queue.pop(0)
                    self.current_id = track_id
                try:
                    entry = _cached_entry(track_id)
                    self.current_title = entry['track']['title']
                    self.progress()
                    if entry['vector'] is None and 'error' not in entry:
                        path = ensure_audio(entry['track'])
                        with _priority:
                            if self.stopping or self.paused:
                                continue
                            if foreground_active:
                                self.queue.insert(0, track_id)
                                continue
                        vector, segment_vectors, saved = engine.analyze_with_segments(path)
                        atomic_save(entry['cache'], vector)
                        atomic_save(DATA / 'features' / f'{track_id}.seg.npy', segment_vectors)
                        with db.connection() as conn:
                            conn.execute('UPDATE tracks SET analysis=?,error=NULL WHERE id=?', (db.encode(saved), track_id))
                        events.publish('track_analyzed', {'track_id': track_id, 'background': True})
                    with _priority:
                        self.completed += 1
                except Exception as exc:
                    # An unavailable song must not stop the remaining queue.
                    with db.connection() as conn:
                        conn.execute('UPDATE tracks SET error=? WHERE id=?', (str(getattr(exc, 'detail', exc)), track_id))
                    with _priority:
                        self.completed += 1
                finally:
                    with _priority:
                        self.current_id = None
                        self.current_title = ''
                    self.progress()


def background_worker():
    global _background
    with _priority:
        if _background is None:
            _background = BackgroundWorker()
        return _background


def background_status():
    if _background is not None:
        return _background.snapshot()
    settings = analysis_settings()
    return {'enabled': settings['auto_analyze_enabled'], 'status': 'paused' if _background_paused else 'idle', 'queued': 0, 'completed': 0,
            'total': 0, 'current_title': '', 'local_limit': settings['auto_analyze_local_limit'],
            'netease_limit': settings['auto_analyze_netease_limit']}


def enqueue_background(track_ids, resume_if_paused: bool = True):
    global _background_paused
    settings = analysis_settings()
    if not settings['auto_analyze_enabled']:
        return {'accepted': False, 'reason': 'disabled', 'uncached_count': 0}
    from .sessions import restriction
    entries = []
    for track_id in dict.fromkeys(track_ids):
        try:
            entry = _cached_entry(track_id)
        except ValueError:
            continue
        if entry['vector'] is None and not restriction(entry['track'], set()) and 'error' not in entry:
            entries.append(entry)
    count = len(entries)
    for source, limit in [('local', settings['auto_analyze_local_limit']), ('netease', settings['auto_analyze_netease_limit'])]:
        if sum(entry['track']['source'] == source for entry in entries) > limit:
            return {'accepted': False, 'reason': 'limit_exceeded', 'uncached_count': count}
    if not count:
        return {'accepted': False, 'reason': 'all_cached', 'uncached_count': 0}
    with _priority:
        if not resume_if_paused and (_background_paused or (_background is not None and _background.paused)):
            return {'accepted': False, 'reason': 'paused', 'uncached_count': count, 'queued': 0}
        worker = background_worker()
        if not worker.queue and worker.current_id is None:
            worker.completed = worker.total = 0
        ids = {entry['track']['id'] for entry in entries}
        added = [i for i in dict.fromkeys(track_ids) if i in ids and i not in worker.queue and i != worker.current_id]
        worker.queue.extend(added)
        worker.total += len(added)
        if resume_if_paused:
            _background_paused = False
            worker.paused = False
        _priority.notify_all()
    worker.progress()
    return {'accepted': True, 'uncached_count': count, 'queued': len(added)}


def pause_background():
    global _background_paused
    with _priority:
        _background_paused = True
        if _background is not None:
            _background.paused = True
            _background.queue.clear()
            _background.total = _background.completed + int(_background.current_id is not None)
            _priority.notify_all()
        worker = _background
    if worker is not None:
        worker.progress()
    else:
        events.publish('bg_progress', background_status())
    return background_status()


def resume_background():
    global _background_paused
    settings = analysis_settings()
    if not settings['auto_analyze_enabled']:
        settings['auto_analyze_enabled'] = True
        db.set_setting('analysis_settings', settings)
    with _priority:
        _background_paused = False
        if _background is not None:
            _background.paused = False
            _priority.notify_all()
        worker = _background
    if worker is not None:
        worker.progress()
    else:
        events.publish('bg_progress', background_status())
    return background_status()


def protect_background_track(track_id):
    """Called under the library mutation lock before destructive operations."""
    from fastapi import HTTPException
    with _priority:
        if _background is not None:
            if _background.current_id == track_id:
                raise HTTPException(409, '这首歌曲正在预分析，请等待当前歌曲结束后再删除。')
            if track_id in _background.queue:
                _background.queue.remove(track_id)
                _background.total -= 1


def shutdown_background():
    global _background, _background_paused
    worker = _background
    if worker is not None:
        with _priority:
            worker.stopping = True
            worker.queue.clear()
            _priority.notify_all()
        worker.thread.join()
        _background = None
    with _priority:
        _background_paused = False


def atomic_save(path, vector):
    descriptor, temporary = tempfile.mkstemp(prefix=path.name + '-', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'wb') as output:
            np.save(output, vector, allow_pickle=False)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)

def update(job_id, extra=None, **values):
    with db.connection() as conn:
        conn.execute(f'UPDATE jobs SET {",".join(k+"=?" for k in values)} WHERE id=?', (*values.values(), job_id))
        row = conn.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
    if row:
        payload = {k: row[k] for k in ('status', 'progress', 'total', 'message')}
        payload['job_id'] = job_id
        if extra:
            payload.update(extra)
        status = values.get('status')
        name = f'job_{status}' if status in ('completed', 'failed', 'cancelled') else 'job_progress'
        events.publish(name, payload)

def active_foreground_count(conn=None) -> int:
    if conn is not None:
        return int(conn.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')").fetchone()[0])
    with db.connection() as own_conn:
        return int(own_conn.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')").fetchone()[0])


def ensure_foreground_slot(*, status_code: int = 409, detail: str = '已有分析任务，请等待或取消后再试。', conn=None) -> None:
    from fastapi import HTTPException
    if active_foreground_count(conn=conn) >= MAX_FOREGROUND_JOBS:
        raise HTTPException(status_code, detail)


def submit(request: AnalyzeRequest):
    is_warm_prompts = request.kind == 'daily_analysis' and bool(getattr(request, 'warm_theme_prompts', False))
    if not request.track_ids and not is_warm_prompts:
        raise ValueError('没有待分析的歌曲。')
    job_id = db.uid()
    if request.track_ids:
        total = len(set(request.track_ids + request.criteria.positive_ids + request.criteria.negative_ids))
        initial_msg = '等待音频分析'
    else:
        uncached_count = len([p for p in themes.collect_active_theme_prompts() if not engine.has_cached_texts([p])])
        total = max(1, uncached_count)
        initial_msg = '等待主题语义缓存'
    with db.connection() as conn:
        conn.execute('BEGIN IMMEDIATE')
        ensure_foreground_slot(
            status_code=429,
            detail='当前已有 3 个分析任务正在排队或进行，请等待完成或取消后再试。',
            conn=conn,
        )
        conn.execute(
            'INSERT INTO jobs(id,status,payload,total,created,message) VALUES(?,?,?,?,?,?)',
            (job_id, 'queued', db.encode(request.model_dump()), total, time.time(), initial_msg),
        )
    cancel_events[job_id] = threading.Event()
    _foreground(job_id, True)
    try:
        pool.submit(run, job_id, request)
    except Exception:
        _foreground(job_id, False)
        cancel_events.pop(job_id, None)
        raise
    return job_id


class _JobCancelled(Exception):
    pass


class _ReferenceFailure(Exception):
    def __init__(self, track, cause):
        self.track, self.cause = track, cause
        super().__init__(str(cause))


def _cached_entry(track_id):
    """Read cache metadata on the consumer; never launch work for valid vectors."""
    with db.connection() as conn:
        row = conn.execute('SELECT * FROM tracks WHERE id=?', (track_id,)).fetchone()
    if row is None:
        raise ValueError('分析范围中包含已不存在的歌曲。')
    track = dict(row)
    entry = {'track': track, 'cache': DATA / 'features' / f'{track_id}.npy', 'vector': None, 'saved': None}
    try:
        from .sessions import restriction
        limited = restriction(track, set())
        if limited and not (track['source'] == 'netease' and not track.get('path')):
            raise ValueError(limited['message'])
        try:
            saved = json.loads(track['analysis']) if track['analysis'] else None
        except (TypeError, ValueError):
            saved = None
        if isinstance(saved, dict) and saved.get('model') == MODEL_VERSION and entry['cache'].exists():
            try:
                vector = np.load(entry['cache'], allow_pickle=False)
                if vector.shape == (512,) and np.isfinite(vector).all() and abs(float(np.linalg.norm(vector)) - 1) < .01:
                    entry.update(vector=vector, saved=saved)
            except (OSError, ValueError):
                pass
    except Exception as exc:
        entry['error'] = exc
    return entry


def run(job_id, request):
    _foreground(job_id, True)
    try:
        with _compute_lock:
            _run(job_id, request)
    finally:
        _foreground(job_id, False)


def _run(job_id, request):
    errors = []
    executor = None
    pending = {}
    stop = threading.Event()
    reference_failure = []
    failure_lock = threading.Lock()
    cancel_event = cancel_events.setdefault(job_id, threading.Event())

    def record_error(track, exc):
        message = str(getattr(exc, 'detail', exc))
        errors.append({'track_id': track['id'], 'title': track['title'], 'message': message})
        with db.connection() as conn:
            conn.execute('UPDATE tracks SET error=? WHERE id=?', (message, track['id']))
        return message

    def check_abort():
        if cancel_event.is_set():
            raise _JobCancelled()
        with failure_lock:
            failure = reference_failure[0] if reference_failure else None
        if failure:
            raise _ReferenceFailure(*failure)

    def stop_prefetch():
        nonlocal executor
        stop.set()
        for future in pending.values():
            future.cancel()
        if executor is not None:
            # A running download may still write its track row. Do not expose a
            # terminal job (and enable deletion) until those writers are gone.
            executor.shutdown(wait=True, cancel_futures=True)
            executor = None

    def wait_prepared(future):
        while True:
            check_abort()
            try:
                return future.result(timeout=.05)
            except FutureTimeout:
                if future.done():
                    # It may have completed just after the wait timed out.
                    # Re-read the result; real task TimeoutErrors still escape.
                    return future.result()
            except _JobCancelled:
                # A different reference can stop this worker between download
                # and prepare. Preserve that failure instead of calling it a
                # user cancellation.
                check_abort()
                raise

    def prepare(track):
        # Already-running CPU calls cannot be forcibly interrupted. Check again
        # between download and preparation, and never start queued work on abort.
        if cancel_event.is_set() or stop.is_set():
            raise _JobCancelled()
        try:
            path = ensure_audio(track)
            if cancel_event.is_set() or stop.is_set():
                raise _JobCancelled()
            return engine.prepare_audio(path)
        except _JobCancelled:
            raise
        except Exception as exc:
            if track['id'] in references:
                with failure_lock:
                    if not reference_failure:
                        reference_failure.append((track, exc))
                stop.set()
            raise

    try:
        check_abort()
        is_daily = getattr(request, 'kind', 'screening') == 'daily_analysis'
        if not is_daily and request.theme_id and not request.session_id:
            effective_criteria, effective_axes, _ = themes.resolve_effective_screening(
                request.criteria, request.axes, request.theme_id
            )
        else:
            effective_criteria = request.criteria
            effective_axes = dict(request.axes or {})
        references = set(effective_criteria.positive_ids + effective_criteria.negative_ids)
        ids = list(dict.fromkeys(effective_criteria.positive_ids + effective_criteria.negative_ids + request.track_ids))
        warm_prompts = is_daily and bool(getattr(request, 'warm_theme_prompts', False))
        start_msg = '主题语义缓存中：准备语义理解模型' if (warm_prompts and not ids) else '全曲逐段分析中：加载本地音频模型'
        update(job_id, status='running', message=start_msg, extra={'phase': 'analyzing'})
        vectors, segments, tracks = {}, {}, []
        synchronous = getattr(engine.analyze_with_segments, '__func__', None) is not AudioEngine.analyze_with_segments
        workers = PREFETCH_WORKERS
        queue_depth = PREFETCH_QUEUE_DEPTH
        entries = {}
        next_submit = 0
        references_done = 0

        def fill_prefetch():
            nonlocal next_submit, executor
            # Resolve all references before starting any candidate downloads.
            limit = len(references) if references_done < len(references) else len(ids)
            while next_submit < limit and len(entries) < queue_depth:
                check_abort()
                track_id = ids[next_submit]
                entry = _cached_entry(track_id)
                entries[track_id] = entry
                next_submit += 1
                if 'error' in entry and track_id in references:
                    raise _ReferenceFailure(entry['track'], entry['error'])
                if entry['vector'] is None and 'error' not in entry:
                    check_abort()
                    if executor is None:
                        executor = ThreadPoolExecutor(max_workers=workers, thread_name_prefix='audio-prefetch')
                    pending[track_id] = executor.submit(prepare, entry['track'])

        for index, track_id in enumerate(ids):
            check_abort()
            if synchronous:
                entry = _cached_entry(track_id)
            else:
                fill_prefetch()
                entry = entries[track_id]
            track = entry['track']
            update(job_id, progress=index, message=f'全曲逐段分析中：正在聆听 {track["title"]}', extra={'phase': 'analyzing'})
            try:
                if 'error' in entry:
                    raise entry['error']
                vector, saved = entry['vector'], entry['saved']
                if vector is None:
                    if synchronous:
                        check_abort()
                        path = ensure_audio(track)
                        check_abort()
                        vector, segment_vectors, saved = engine.analyze_with_segments(path)
                    else:
                        prepared = wait_prepared(pending[track_id])
                        try:
                            check_abort()
                            vector, segment_vectors, saved = engine.infer_prepared(prepared)
                        finally:
                            del prepared
                    atomic_save(entry['cache'], vector)
                    atomic_save(DATA / 'features' / f'{track_id}.seg.npy', segment_vectors)
                    with db.connection() as conn:
                        conn.execute('UPDATE tracks SET analysis=?,error=NULL WHERE id=?', (db.encode(saved), track_id))
                track['analysis'] = saved
                tracks.append(track)
                vectors[track_id] = vector
                from .sessions import load_vector
                segment_vector = load_vector(track_id, segments=True)
                if segment_vector is not None and segment_vector.shape[0] == len(saved.get('windows') or []):
                    segments[track_id] = segment_vector
                events.publish('track_analyzed', {'job_id': job_id, 'track_id': track_id, 'progress': index + 1, 'total': len(ids)})
            except _JobCancelled:
                check_abort()
                raise
            except _ReferenceFailure:
                raise
            except Exception as exc:
                if track_id in references:
                    stop.set()
                    raise _ReferenceFailure(track, exc) from exc
                record_error(track, exc)
            pending.pop(track_id, None)
            entries.pop(track_id, None)
            references_done += int(track_id in references)
            update(job_id, progress=index + 1, errors=db.encode(errors), extra={'phase': 'analyzing'})
        check_abort()
        stop_prefetch()
        if is_daily:
            warmed_prompts: list[str] = []
            texts_mocked = getattr(engine.texts, '__func__', None) is not AudioEngine.texts
            if warm_prompts or engine.model is not None or texts_mocked:
                prompts = themes.collect_active_theme_prompts()
                uncached = [p for p in prompts if not engine.has_cached_texts([p])]
                if uncached:
                    if warm_prompts and not ids:
                        update(
                            job_id,
                            progress=0,
                            total=len(uncached),
                            message='正在加载语义模型并缓存主题听感描述',
                            extra={'phase': 'analyzing', 'kind': 'daily_analysis'},
                        )
                        engine.texts(uncached)
                        warmed_prompts = uncached
                    else:
                        try:
                            engine.texts(uncached)
                            warmed_prompts = uncached
                        except Exception:
                            pass
            check_abort()
            if warm_prompts and not ids:
                done_total = max(1, len(warmed_prompts))
                update(
                    job_id,
                    status='completed',
                    progress=done_total,
                    total=done_total,
                    results=db.encode([]),
                    message=(
                        f'已完成 {len(warmed_prompts)} 项主题语义缓存，分类结果已更新'
                        if warmed_prompts else '主题语义缓存均已就绪'
                    ),
                    errors=db.encode(errors),
                    extra={'phase': 'completed', 'kind': 'daily_analysis'},
                )
                return
            full_count = sum(1 for t in tracks if (t.get('analysis') or {}).get('full_track_coverage'))
            summary_suffix = f'（含 {full_count} 首全曲逐段特征）' if full_count else ''
            update(
                job_id,
                status='completed',
                results=db.encode([]),
                message=f'完成 {len(tracks)} 首每日推荐音频分析{summary_suffix}；{len(errors)} 首暂不可播已跳过',
                errors=db.encode(errors),
                extra={'phase': 'completed', 'kind': 'daily_analysis'},
            )
            return
        track_lookup = {t['id']: t for t in tracks}
        candidates = [track_lookup[i] for i in dict.fromkeys(request.track_ids) if i in track_lookup]
        if not candidates:
            raise ValueError('没有可分析的候选音频，请查看每首歌的权限或格式错误。')
        if engine.model is not None:
            try:
                prompts = themes.collect_active_theme_prompts()
                uncached = [p for p in prompts if not engine.has_cached_texts([p])]
                if uncached:
                    engine.texts(uncached)
            except Exception:
                pass
        check_abort()
        update(job_id, message='正在综合全曲结构与参考标准计算匹配', extra={'phase': 'scoring'})
        if request.session_id:
            from . import sessions
            results = sessions.rescore(request.session_id)['results']
        else:
            results = rank(candidates, vectors, effective_criteria, reference_tracks=tracks,
                           segment_embeddings=segments,
                           axes=effective_axes or effective_criteria.axes,
                           positive_weights=effective_criteria.positive_weights,
                           negative_weights=effective_criteria.negative_weights)
        check_abort()
        full_count = sum(1 for t in candidates if (t.get('analysis') or {}).get('full_track_coverage'))
        summary_suffix = f'（含 {full_count} 首全曲逐段特征）' if full_count else ''
        update(job_id, status='completed', results=db.encode(results),
               message=f'完成 {len(results)} 首真实音频分析{summary_suffix}；{len(errors)} 首未参与',
               errors=db.encode(errors), extra={'phase': 'completed'})
    except _JobCancelled:
        stop_prefetch()
        update(job_id, status='cancelled', message='已取消；已完成的特征已保留', errors=db.encode(errors))
    except _ReferenceFailure as exc:
        stop_prefetch()
        message = record_error(exc.track, exc.cause)
        update(job_id, status='failed', message=f'参考歌曲「{exc.track["title"]}」无法分析：{message}', errors=db.encode(errors))
    except Exception as exc:
        stop_prefetch()
        update(job_id, status='failed', message=str(getattr(exc, 'detail', exc)), errors=db.encode(errors))
    finally:
        stop_prefetch()
        cancel_events.pop(job_id, None)
