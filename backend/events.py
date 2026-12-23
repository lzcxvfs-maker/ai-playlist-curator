"""Bounded, thread-safe fanout from analysis workers to async SSE consumers."""
import asyncio
import json
import threading
from . import i18n
from contextlib import asynccontextmanager

_lock = threading.Lock()
_subscribers = set()
TERMINAL_STATUSES = frozenset(('completed', 'failed', 'cancelled', 'interrupted', 'outdated'))
TERMINAL_EVENTS = frozenset('job_' + status for status in TERMINAL_STATUSES)

@asynccontextmanager
async def subscribe(job_id=None):
    item = (asyncio.get_running_loop(), asyncio.Queue(maxsize=256), job_id)
    with _lock:
        _subscribers.add(item)
    try:
        yield item[1]
    finally:
        with _lock:
            _subscribers.discard(item)

def subscriber_count():
    with _lock:
        return len(_subscribers)

def _deliver(queue, event):
    if queue.full():
        queue.get_nowait()  # A slow client keeps the newest progress and terminal state.
    queue.put_nowait(event)

def publish(name, payload):
    with _lock:
        targets = tuple(_subscribers)
    for loop, queue, job_id in targets:
        if job_id is None or payload.get('job_id') == job_id:
            try:
                loop.call_soon_threadsafe(_deliver, queue, (name, payload))
            except RuntimeError:
                pass  # Disconnect raced with loop shutdown.

def encode(name, payload):
    if i18n.english.get():
        payload = i18n.display_data(payload)
    return f'event: {name}\ndata: {json.dumps(payload, ensure_ascii=False, allow_nan=False)}\n\n'
