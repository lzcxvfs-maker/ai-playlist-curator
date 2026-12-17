import {useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react';
import {api,deleteIfExists,friendly,snapshotCriteria,type Payload,type Playlist,type Scores,type Track} from '../../core/api';
import {selectedTrackIds} from '../../core/openedPlaylist';
import type {CommandBus} from '../../core/commandBus';
import {Button} from '../primitives/Button';
import '../../styles/playlist-review.css';

const TRACKS_PER_PAGE = 25;

export function usePlaylistTracks(open: boolean, tracks: Track[], blocked?: Scores['restricted']) {
  return useMemo(() => {
    const available = new Map<string, Track>();
    const restricted = new Set(blocked?.map(t => t.track_id));
    if (open) {
      for (const track of tracks) {
        if (/试听片段|仅试听|无播放权|VIP|版权|地区限制|未授权/.test(track.error || '')) restricted.add(track.id);
        if (!restricted.has(track.id)) available.set(track.id, track);
      }
    }
    return {available, restricted};
  }, [open, tracks, blocked]);
}

// Keep browsing independent from the full list being saved or authorized.
export function PlaylistTrackList<T extends Pick<Track, 'id' | 'title' | 'artist'>>({
  tracks, label, collapsed = false, renderTrack,
}: {
  tracks: readonly T[];
  label: string;
  collapsed?: boolean;
  renderTrack: (track: T) => ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = !terms.length ? tracks : tracks.filter(track => {
    const text = `${track.title} ${track.artist || ''}`.toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const count = matches.length;
  const pages = Math.ceil(count / TRACKS_PER_PAGE);
  const current = Math.min(page, Math.max(0, pages - 1));
  const start = current * TRACKS_PER_PAGE;
  const setFilter = (value: string) => {
    setQuery(value);
    setPage(0);
  };
  const content = <div className="playlist-review">
    {(tracks.length > 10 || query) && (
      <div className="playlist-review-filter">
        <input
          type="search"
          placeholder="搜索歌名或歌手"
          aria-label={`在${label}中搜索歌名或歌手`}
          value={query}
          onChange={e => setFilter(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') e.preventDefault();
            if (e.key === 'Escape' && query) {
              e.preventDefault();
              setFilter('');
            }
          }}
        />
        <span role="status">{terms.length ? `找到 ${count} / ${tracks.length} 首` : `共 ${tracks.length} 首`}</span>
      </div>
    )}
    {count === 0 ? (
      <div className="playlist-review-empty">没有匹配的曲目。<Button onClick={() => setFilter('')}>查看全部</Button></div>
    ) : (
      <ol key={`${current}:${query}`} className="playlist-review-list" aria-label={label} start={start + 1} tabIndex={0}>
        {matches.slice(start, start + TRACKS_PER_PAGE).map(track => (
          <li key={track.id}>{renderTrack(track)}</li>
        ))}
      </ol>
    )}
    {pages > 1 && (
      <div className="playlist-review-pages">
        <Button disabled={current === 0} onClick={() => setPage(current - 1)}>上一页</Button>
        <select aria-label={`${label}页码`} value={current} onChange={e => setPage(Number(e.target.value))}>
          {Array.from({length: pages}, (_, i) => (
            <option value={i} key={i}>{i * TRACKS_PER_PAGE + 1}–{Math.min(count, (i + 1) * TRACKS_PER_PAGE)} 首</option>
          ))}
        </select>
        <Button disabled={current === pages - 1} onClick={() => setPage(current + 1)}>下一页</Button>
      </div>
    )}
  </div>;
  if (!collapsed) return content;
  return <details className="playlist-review-disclosure">
    <summary>查看曲目（{tracks.length} 首）</summary>
    {content}
  </details>;
}

function monthDayStamp(): string {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${m}-${d}`;
}

const PLACEHOLDER_CRITERIA_NAMES = new Set(['未命名', '新的听感标准', '新听感标准', '默认标准', '默认听感']);

function defaultPlaylistName(payload: Payload): string {
  const c = payload.criteria;
  const customName = c.name?.trim() || '';
  const raw =
    (customName && !PLACEHOLDER_CRITERIA_NAMES.has(customName) ? customName : '') ||
    c.mood?.trim() ||
    c.style?.trim() ||
    c.description?.trim().replace(/[，。；,;\s]+/g, ' ').slice(0, 10).trim() ||
    '精选歌单';
  return `${raw} · ${monthDayStamp()}`;
}

export function QuickSaveDialog({
  open,
  payload,
  tracks,
  scores,
  bus,
  onClose,
  onSaved,
}: {
  open: boolean;
  payload: Payload;
  tracks: Track[];
  scores: Scores | null;
  bus: CommandBus;
  onClose: () => void;
  onSaved: (playlist: Playlist) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const nameId = useId();

  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const {available} = usePlaylistTracks(open, tracks, scores?.restricted);
  const finalIds = open ? selectedTrackIds(payload, scores).filter(id => available.has(id)) : [];
  const suggestedName = defaultPlaylistName(payload);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      setName(suggestedName);
      setError('');
      if (!el.open) el.showModal();
      inputRef.current?.focus();
      inputRef.current?.select();
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    } else if (el.open) {
      el.close();
    }
  }, [open, suggestedName]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const cleanName = name.trim();
    if (busy || !cleanName || !finalIds.length) return;
    setBusy(true);
    setError('');
    try {
      const criteria = snapshotCriteria(payload);
      let record: Playlist | null = null;
      let createdId = '';
      await bus.execute({
        type: 'playlist.save',
        actor: 'user',
        tier: 'T1',
        summary: `保存本地歌单《${cleanName}》`,
        targetKey: 'playlist-actions',
        do: async () => {
          const {id} = await api<{id: string}>('/playlists', {
            name: cleanName,
            criteria,
            track_ids: finalIds,
          });
          createdId = id;
          record = await api<Playlist>(`/playlists/${id}`);
        },
        undo: async () => {
          if (createdId) {
            await deleteIfExists(`/playlists/${createdId}`);
            await deleteIfExists(`/criteria/${createdId}`);
          }
        },
      });
      if (!record) throw new Error('歌单暂时没能保存，请重试。');
      onSaved(record);
      onClose();
    } catch (e) {
      setError(friendly((e as Error).message) || '歌单暂时没能保存，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="quick-save-dialog"
      aria-labelledby={titleId}
      data-entity-id="quick-save"
      onCancel={event => {
        if (busy) event.preventDefault();
      }}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
    >
      <form onSubmit={event => void handleSubmit(event)}>
        <h1 className="dialog-title" id={titleId}>保存为本地歌单</h1>
        <div className="field">
          <label htmlFor={nameId}>歌单名称</label>
          <input
            ref={inputRef}
            id={nameId}
            maxLength={100}
            value={name}
            disabled={busy}
            onChange={event => setName(event.target.value)}
          />
        </div>
        <p>将收入 {finalIds.length} 首入选歌曲</p>
        <p className="muted">保存到本机「已存歌单」，不会发布到网易云。</p>
        {open && finalIds.length > 0 && (
          <PlaylistTrackList collapsed tracks={finalIds.map(id => available.get(id)!)} label="本地歌单曲目"
            renderTrack={track => <>{track.title} · {track.artist || '未知歌手'}</>}
          />
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <Button variant="secondary" disabled={busy} onClick={() => dialogRef.current?.close()}>取消</Button>
          <Button variant="primary" type="submit" disabled={busy || !name.trim() || !finalIds.length}>
            {busy ? '正在保存…' : '确认保存'}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}
