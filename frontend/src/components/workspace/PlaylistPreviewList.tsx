import {isEnglish, tr} from '../../core/i18n';
import {trackCount} from './workspaceText';
import {useMemo, useState} from 'react';
import {Check, ChevronDown, ChevronRight, ListMusic, Music2} from 'lucide-react';
import {friendly, type NeteasePlaylist, type Track} from '../../core/api';
import {Button} from '../primitives/Button';
import {
  PlaylistRows,
  PreviewSongRow,
  fetchPlaylistTop5,
  partitionPlaylists,
  usePreviewPlayback,
  type PreviewSong,
} from '../chat/playlistShared';

type PlaylistPreviewListProps = {
  variant?: 'chat' | 'workspace';
  collapsedSummary?: boolean;
  playlists: NeteasePlaylist[];
  onImport?: (playlist: NeteasePlaylist) => Promise<void>;
  imported?: Record<string, string[]>;
  scopeIds?: Set<string>;
  tracks?: Track[];
  onRefreshTracks?: () => Promise<Track[]>;
};

export function PlaylistPreviewList({
  playlists,
  onImport,
  imported = {},
  scopeIds,
  tracks = [],
  onRefreshTracks,
  variant = 'workspace',
  collapsedSummary = false,
}: PlaylistPreviewListProps) {
  const chat = variant === 'chat';
  const coverSize = chat ? 36 : 40;
  const chevronSize = chat ? 14 : 15;
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [subscribedOpen, setSubscribedOpen] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [previews, setPreviews] = useState<Record<string, PreviewSong[]>>({});
  const [loading, setLoading] = useState<string[]>([]);
  const [busyId, setBusyId] = useState('');
  const [localImported, setLocalImported] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const {player, playingKey, handlePlaySong} = usePreviewPlayback(tracks, setError, onRefreshTracks);

  const {created, subscribed} = useMemo(() => partitionPlaylists(playlists), [playlists]);

  async function expand(playlist: NeteasePlaylist) {
    const id = String(playlist.id);
    if (expanded.includes(id)) {
      setExpanded(items => items.filter(x => x !== id));
      return;
    }
    setExpanded(items => [...items, id]);
    if (previews[id]) return;
    setLoading(items => [...items, id]);
    setError('');
    try {
      const songs = await fetchPlaylistTop5(playlist.id);
      setPreviews(items => ({...items, [id]: songs}));
    } catch (e) {
      setError(friendly((e as Error).message) || tr('读取前 5 首失败', "Couldn’t load the first five tracks"));
    } finally {
      setLoading(items => items.filter(x => x !== id));
    }
  }

  async function add(playlist: NeteasePlaylist) {
    if (!onImport || busyId) return;
    const id = String(playlist.id);
    setBusyId(id);
    setError('');
    try {
      await onImport(playlist);
      setLocalImported(prev => ({...prev, [id]: true}));
    } catch (e) {
      setError(friendly((e as Error).message) || tr('导入歌单失败', "Couldn’t import playlist"));
    } finally {
      setBusyId('');
    }
  }

  function renderPlaylistRow(playlist: NeteasePlaylist) {
    const id = String(playlist.id);
    const open = expanded.includes(id);
    const ids = imported[id] || [];
    const alreadyImported =
      !!localImported[id] || (ids.length > 0 && (!scopeIds || ids.every(tid => scopeIds.has(tid))));
    const songs = previews[id] || [];
    return (
      <article key={id} className="playlist-preview-item" data-playlist-id={id}>
        <div className="playlist-preview-row">
          <button
            type="button"
            className="playlist-preview-toggle"
            aria-description={tr("预览前五首", "Preview first five")}
            aria-expanded={open}
            onClick={() => void expand(playlist)}
          >
            {playlist.coverImgUrl ? (
              <img src={playlist.coverImgUrl} width={coverSize} height={coverSize} alt="" loading="lazy" />
            ) : (
              <span className="playlist-cover-placeholder" aria-hidden="true">
                <Music2 size={chat ? 16 : 18} />
              </span>
            )}
            <span className={chat ? 'chat-playlist-meta' : 'workspace-playlist-meta'}>
              <strong>{playlist.name}</strong>
              <small>
                {trackCount(playlist.trackCount ?? 0)}
                {'subscribed' in playlist ? (playlist.subscribed ? tr(' · 收藏', " · Saved") : tr(' · 自建', " · Created")) : ''}
              </small>
            </span>
            <span className="chat-playlist-expand-label">
              <span>{tr("前 5 首", "First five")}</span>
              {open ? <ChevronDown size={chevronSize} aria-hidden="true" /> : <ChevronRight size={chevronSize} aria-hidden="true" />}
            </span>
          </button>
          <div className="row-actions">
            <Button
              variant={alreadyImported ? 'ghost' : 'secondary'}
              disabled={!!busyId || !onImport || alreadyImported}
              onClick={() => void add(playlist)}
            >
              {alreadyImported ? (
                <>
                  <Check size={13} aria-hidden="true" />
                  {tr("已导入", "Imported")}
                </>
              ) : busyId === id ? (
                tr('导入中…', "Importing…")
              ) : (
                tr('导入', "Import")
              )}
            </Button>
          </div>
        </div>
        {open && (
          <div className="playlist-preview-songs" aria-label={(isEnglish ? `First five tracks in ${playlist.name}` : `${playlist.name} 前五首`)}>
            {loading.includes(id) ? (
              <p className="sop-muted" role="status">{tr("读取前 5 首…", "Loading first five tracks…")}</p>
            ) : songs.length ? (
              songs.map(song => (
                <PreviewSongRow
                  key={song.key}
                  song={song}
                  tracks={tracks}
                  playerTrackId={player.track?.id}
                  playerPlaying={player.playing}
                  loadingPlay={playingKey === song.key}
                  extraClassName="preview-song"
                  onPlay={s => void handlePlaySong(s)}
                />
              ))
            ) : (
              <p className="sop-muted">{tr("暂无曲目", "No tracks yet")}</p>
            )}
          </div>
        )}
      </article>
    );
  }

  function groupProps(group: 'created' | 'subscribed') {
    return chat ? {'data-chat-playlist-group': group} : {'data-workspace-playlist-group': group};
  }

  function renderPartitionedList() {
    return (
      <div
        className={chat ? 'playlist-preview-list chat-playlist-card' : 'playlist-preview-list workspace-playlist-list'}
        data-chat-playlist-card={chat || undefined}
        data-workspace-playlist-list={!chat || undefined}
      >
        {created.length > 0 && (
          <div className="sop-playlist-group" {...groupProps('created')}>
            <div className="sop-group-head">
              <span>{tr("我创建的歌单 (", "Created by me (")}{created.length})</span>
            </div>
            <PlaylistRows items={created} created>{renderPlaylistRow}</PlaylistRows>
          </div>
        )}

        {subscribed.length > 0 && (
          <div
            className={`sop-playlist-group${created.length > 0 ? ' is-subscribed' : ' is-subscribed-solo'}`}
            {...groupProps('subscribed')}
          >
            <button
              type="button"
              className="sop-group-toggle"
              aria-expanded={subscribedOpen}
              onClick={() => setSubscribedOpen(v => !v)}
            >
              {subscribedOpen ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
              <span>{tr("我收藏的歌单 (", "Saved by me (")}{subscribed.length})</span>
            </button>
            {subscribedOpen && <PlaylistRows items={subscribed}>{renderPlaylistRow}</PlaylistRows>}
          </div>
        )}

        {error && <p className="sop-error" role="alert">{error}</p>}
      </div>
    );
  }

  if (collapsedSummary) {
    const countsText =
      created.length > 0 && subscribed.length > 0
        ? (isEnglish ? ` (${created.length} created · ${subscribed.length} saved)` : `（自建 ${created.length} · 收藏 ${subscribed.length}）`)
        : created.length > 0
          ? (isEnglish ? ` (${created.length} created)` : `（自建 ${created.length}）`)
          : (isEnglish ? ` (${subscribed.length} saved)` : `（收藏 ${subscribed.length}）`);
    return (
      <div className="chat-playlist-summary" data-playlist-summary="true">
        <button
          type="button"
          className="chat-playlist-summary-toggle"
          aria-expanded={summaryOpen}
          onClick={() => setSummaryOpen(v => !v)}
        >
          <ListMusic size={14} aria-hidden="true" />
          <span className="chat-playlist-summary-text">
            {tr("已读取", "Loaded")} {playlists.length} {tr("张歌单", playlists.length === 1 ? "playlist" : "playlists")}{countsText}{tr("，请在下方选歌范围中勾选", ". Choose from the list below.")}
          </span>
          <span className="chat-playlist-summary-action">
            <span>{summaryOpen ? tr('收起', "Collapse") : tr('展开预览', "Show preview")}</span>
            {summaryOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          </span>
        </button>
        {summaryOpen && renderPartitionedList()}
      </div>
    );
  }

  return renderPartitionedList();
}
