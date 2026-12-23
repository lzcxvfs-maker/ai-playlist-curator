import {criterionLabel} from '../../core/criteriaLabels';
import {isEnglish, tr} from '../../core/i18n';
import {trackCount} from './workspaceText';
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
        if (/试听片段|仅试听|无播放权|版权|地区限制|未授权|preview only|preview clip|copyright|regional restriction|VIP|not licensed|playback rights|not authorized/i.test(track.error || '')) restricted.add(track.id);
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
          placeholder={tr("搜索歌名或歌手", "Search titles or artists")}
          aria-label={(isEnglish ? `Search titles or artists in ${label}` : `在${label}中搜索歌名或歌手`)}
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
        <span role="status">{terms.length ? (isEnglish ? `Found ${count} of ${trackCount(tracks.length)}` : `找到 ${count} / ${tracks.length} 首`) : (isEnglish ? trackCount(tracks.length) : `共 ${tracks.length} 首`)}</span>
      </div>
    )}
    {count === 0 ? (
      <div className="playlist-review-empty">{tr("没有匹配的曲目。", "No matching tracks.")}<Button onClick={() => setFilter('')}>{tr("查看全部", "View all")}</Button></div>
    ) : (
      <ol key={`${current}:${query}`} className="playlist-review-list" aria-label={label} start={start + 1} tabIndex={0}>
        {matches.slice(start, start + TRACKS_PER_PAGE).map(track => (
          <li key={track.id}>{renderTrack(track)}</li>
        ))}
      </ol>
    )}
    {pages > 1 && (
      <div className="playlist-review-pages">
        <Button disabled={current === 0} onClick={() => setPage(current - 1)}>{tr("上一页", "Previous")}</Button>
        <select aria-label={(isEnglish ? `${label} page` : `${label}页码`)} value={current} onChange={e => setPage(Number(e.target.value))}>
          {Array.from({length: pages}, (_, i) => (
            <option value={i} key={i}>{i * TRACKS_PER_PAGE + 1}–{Math.min(count, (i + 1) * TRACKS_PER_PAGE)} {tr("首", "tracks")}</option>
          ))}
        </select>
        <Button disabled={current === pages - 1} onClick={() => setPage(current + 1)}>{tr("下一页", "Next")}</Button>
      </div>
    )}
  </div>;
  if (!collapsed) return content;
  return <details className="playlist-review-disclosure">
    <summary>{isEnglish ? `View tracks (${trackCount(tracks.length)})` : `查看曲目（${tracks.length} 首）`}</summary>
    {content}
  </details>;
}

function monthDayStamp(): string {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${m}-${d}`;
}

// A saved session may have been created in either language.
const PLACEHOLDER_CRITERIA_NAMES = new Set([
  '未命名', '新的听感标准', '新听感标准', '默认标准', '默认听感',
  'Untitled', 'New filters', 'New sound filters', 'Default filters', 'Default sound',
]);

function defaultPlaylistName(payload: Payload): string {
  const c = payload.criteria;
  const rawName = c.name?.trim() || '';
  const themeName = isEnglish && ({
    '晚风自习室 · 纯音专注': 'Evening Study · Focus', '晚风自习室 · 静心专注': 'Evening Study · Focus',
    '公路兜风 · 提神防犯困': 'Road Trip · Upbeat',
  } as Record<string, string>)[rawName];
  const customName = rawName === '我的听感标准' || rawName === 'My filters'
    ? tr('我的听感标准', 'My filters') : themeName || rawName;
  const raw =
    (customName && !PLACEHOLDER_CRITERIA_NAMES.has(customName) ? customName : '') ||
    criterionLabel(c.mood?.trim() || '') ||
    criterionLabel(c.style?.trim() || '') ||
    c.description?.trim().replace(/[，。；,;\s]+/g, ' ').slice(0, isEnglish ? 36 : 10).trim() ||
    tr('精选歌单', "My picks");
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
        summary: (isEnglish ? `Save local playlist “${cleanName}”` : `保存本地歌单《${cleanName}》`),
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
      if (!record) throw new Error(tr('歌单暂时没能保存，请重试。', "Couldn’t save playlist. Try again."));
      onSaved(record);
      onClose();
    } catch (e) {
      setError(friendly((e as Error).message) || tr('歌单暂时没能保存，请重试。', "Couldn’t save playlist. Try again."));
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
        <h1 className="dialog-title" id={titleId}>{tr("保存为本地歌单", "Save as local playlist")}</h1>
        <div className="field">
          <label htmlFor={nameId}>{tr("歌单名称", "Playlist name")}</label>
          <input
            ref={inputRef}
            id={nameId}
            maxLength={100}
            value={name}
            disabled={busy}
            onChange={event => setName(event.target.value)}
          />
        </div>
        <p>{isEnglish ? `${trackCount(finalIds.length)} selected` : `将收入 ${finalIds.length} 首入选歌曲`}</p>
        <p className="muted">{tr("保存到本机「已存歌单」，不会发布到网易云。", "You’ll find this playlist in Saved playlists on this computer. It won’t be published to NetEase.")}</p>
        {open && finalIds.length > 0 && (
          <PlaylistTrackList collapsed tracks={finalIds.map(id => available.get(id)!)} label={tr("本地歌单曲目", "Local playlist tracks")}
            renderTrack={track => <>{track.title} · {track.artist || tr('未知歌手', "Unknown artist")}</>}
          />
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <Button variant="secondary" disabled={busy} onClick={() => dialogRef.current?.close()}>{tr("取消", "Cancel")}</Button>
          <Button variant="primary" type="submit" disabled={busy || !name.trim() || !finalIds.length}>
            {busy ? tr('正在保存…', "Saving…") : tr('确认保存', "Save")}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}
