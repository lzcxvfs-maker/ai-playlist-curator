import {tr} from '../../core/i18n';
import {useState, type ReactNode} from 'react';
import {Music2, Pause, Play, Plus, ThumbsUp} from 'lucide-react';
import {TrackPager, useTrackPage} from '../workspace/TrackPager';
import {
  friendly,
  musicApi,
  type NeteasePlaylist,
  type Track,
} from '../../core/api';
import {playTrack, togglePlayback, useAudioPlayer} from '../../core/audioPlayer';
import {Button} from '../primitives/Button';

const PLAYLIST_FOLD_LIMIT = 4;
const PLAYLIST_PAGE_SIZE = 10;

export function PlaylistRows({items, created, children}: {
  items: NeteasePlaylist[];
  created?: boolean;
  children: (playlist: NeteasePlaylist) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const matches = items.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  const page = useTrackPage(matches, query, PLAYLIST_PAGE_SIZE);
  const label = created ? tr('自建歌单', 'my playlists') : tr('收藏歌单', 'followed playlists');
  if (items.length > PLAYLIST_PAGE_SIZE) {
    return <>
      <input type="search" aria-label={tr('搜索', 'Search ') + label} placeholder={tr('搜索', 'Search ') + label}
        value={query} onChange={event => setQuery(event.target.value)}/>
      <TrackPager label={label} page={page} unit={tr('个', 'playlists')}/>
      {page.items.map(children)}
      {!matches.length && <p role="status">{tr('没有匹配的歌单', 'No matching playlists')}</p>}
    </>;
  }
  return <>
    {(expanded ? items : items.slice(0, PLAYLIST_FOLD_LIMIT)).map(children)}
    {items.length > PLAYLIST_FOLD_LIMIT && (
      <button type="button" className="sop-fold-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
        {expanded ? tr('收起', 'Show less') : tr(`展开其余 ${items.length - PLAYLIST_FOLD_LIMIT} 个${created ? '自建歌单' : ''}`, `Show ${items.length - PLAYLIST_FOLD_LIMIT} more`)}
      </button>
    )}
  </>;
}

export type PreviewSong = {
  key: string;
  platform_id?: string;
  localTrack?: Track;
  title: string;
  artist: string;
  cover: string;
  playable?: boolean;
  fee?: number;
  playability_hint?: string;
};

export function partitionPlaylists(
  playlists: NeteasePlaylist[],
  accountUid = '',
): {created: NeteasePlaylist[]; subscribed: NeteasePlaylist[]} {
  const created: NeteasePlaylist[] = [];
  const subscribed: NeteasePlaylist[] = [];
  for (const pl of playlists) {
    const isSub =
      pl.subscribed === true ||
      (!!accountUid && pl.creator?.userId !== undefined && String(pl.creator.userId) !== accountUid);
    if (isSub) subscribed.push(pl);
    else created.push(pl);
  }
  return {created, subscribed};
}

export function playabilityBadge(song: Pick<PreviewSong, 'playable' | 'fee' | 'playability_hint'>): {
  label: string;
  tone: 'ok' | 'vip' | 'blocked';
} | null {
  if (song.playable === true) return {label: tr('可播', 'Available'), tone: 'ok'};
  if (song.playable === false) {
    if (song.fee === 1 || /VIP/i.test(song.playability_hint || '')) {
      return {label: 'VIP', tone: 'vip'};
    }
    return {label: tr('不可播', 'Unavailable'), tone: 'blocked'};
  }
  return null;
}

export async function fetchPlaylistTop5(playlistId: string | number): Promise<PreviewSong[]> {
  const data = await musicApi
    .playlistTracks(playlistId, 5)
    .catch(() => musicApi.playlistPreview(playlistId));
  return (data.songs || []).slice(0, 5).map((song, index) => ({
    key: `ne:${song.platform_id}-${index}`,
    platform_id: song.platform_id,
    title: song.title,
    artist: song.artist,
    cover: song.cover,
    playable: song.playable,
    fee: song.fee,
    playability_hint: song.playability_hint,
  }));
}

export async function resolvePreviewTrack(
  song: PreviewSong,
  tracks: Track[],
  onRefreshTracks?: () => Promise<Track[]>,
): Promise<Track | null> {
  if (song.localTrack) return song.localTrack;
  if (!song.platform_id) return null;
  const existing = tracks.find(t => t.platform_id === song.platform_id);
  if (existing) return existing;
  const res = await musicApi.importSongs([song.platform_id]);
  if (onRefreshTracks) await onRefreshTracks();
  return res.tracks[0] || null;
}

async function playOrTogglePreviewSong(
  song: PreviewSong,
  tracks: Track[],
  activeTrackId: string | undefined,
  onRefreshTracks?: () => Promise<Track[]>,
): Promise<void> {
  if (song.localTrack && activeTrackId === song.localTrack.id) {
    await togglePlayback();
    return;
  }
  const matched = song.platform_id ? tracks.find(t => t.platform_id === song.platform_id) : undefined;
  if (matched && activeTrackId === matched.id) {
    await togglePlayback();
    return;
  }
  const resolved = await resolvePreviewTrack(song, tracks, onRefreshTracks);
  if (resolved) await playTrack(resolved, {startSeconds: 0});
}

export function usePreviewPlayback(
  tracks: Track[],
  setError: (message: string) => void,
  onRefreshTracks?: () => Promise<Track[]>,
) {
  const player = useAudioPlayer();
  const [playingKey, setPlayingKey] = useState('');

  async function handlePlaySong(song: PreviewSong) {
    setPlayingKey(song.key);
    setError('');
    try {
      await playOrTogglePreviewSong(song, tracks, player.track?.id, onRefreshTracks);
    } catch (e) {
      setError(friendly((e as Error).message) || tr('这首歌暂时无法试听', 'Preview unavailable for this track'));
    } finally {
      setPlayingKey('');
    }
  }

  return {player, playingKey, handlePlaySong};
}

type SongRowProps = {
  song: PreviewSong;
  tracks: Track[];
  playerTrackId?: string;
  playerPlaying: boolean;
  loadingPlay: boolean;
  busy?: boolean;
  extraClassName?: string;
  onPlay: (song: PreviewSong) => void;
  onAction?: (song: PreviewSong, mode: 'scope' | 'reference') => void;
};

export function PreviewSongRow({
  song,
  tracks,
  playerTrackId,
  playerPlaying,
  loadingPlay,
  busy = false,
  extraClassName = '',
  onPlay,
  onAction,
}: SongRowProps) {
  const activeTrackId =
    song.localTrack?.id ||
    (song.platform_id ? tracks.find(t => t.platform_id === song.platform_id)?.id : undefined);
  const isPlaying = !!activeTrackId && playerTrackId === activeTrackId && playerPlaying;
  const badge = playabilityBadge(song);

  return (
    <div className={`sop-song-row${extraClassName ? ` ${extraClassName}` : ''}`}>
      <button
        type="button"
        className="sop-song-play"
        aria-label={tr(`${isPlaying ? '暂停' : '试听'}《${song.title}》`, `${isPlaying ? 'Pause' : 'Preview'} “${song.title}”`)}
        disabled={loadingPlay}
        onClick={() => onPlay(song)}
      >
        {song.cover ? (
          <img src={song.cover} alt="" width={32} height={32} loading="lazy" />
        ) : (
          <Music2 size={16} aria-hidden="true" />
        )}
        <span className="sop-song-play-badge" aria-hidden="true">
          {isPlaying ? <Pause size={12} /> : <Play size={12} />}
        </span>
      </button>
      <div className="sop-song-meta">
        <strong>{song.title}</strong>
        <small>{song.artist || tr('本地音乐', 'Local music')}</small>
      </div>
      {badge && (
        <span className={`sop-play-badge is-${badge.tone}`} title={song.playability_hint}>
          {badge.label}
        </span>
      )}
      {onAction && (
        <div className="sop-song-actions">
          <Button variant="secondary" disabled={busy} onClick={() => onAction(song, 'scope')}>
            <Plus size={13} aria-hidden="true" />{tr('加入范围', 'Add to selection')}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => onAction(song, 'reference')}>
            <ThumbsUp size={13} aria-hidden="true" />{tr('设为参考', 'Use as reference')}
          </Button>
        </div>
      )}
    </div>
  );
}
