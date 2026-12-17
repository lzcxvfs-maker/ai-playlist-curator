import {useEffect, useId, useMemo, useRef, useState} from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  FileAudio,
  Library,
  Music2,
  Search,
  Shuffle,
} from 'lucide-react';
import {
  friendly,
  musicApi,
  type NeteasePlaylist,
  type SearchSong,
  type Track,
} from '../../core/api';
import {coverUrl} from '../../core/audioPlayer';
import {Button} from '../primitives/Button';
import {
  PlaylistRows,
  PreviewSongRow,
  fetchPlaylistTop5,
  partitionPlaylists,
  usePreviewPlayback,
  resolvePreviewTrack,
  type PreviewSong,
} from './playlistShared';

export type SopScopeConfirmInput = {
  playlistIds: string[];
  playlists: NeteasePlaylist[];
  includeLocal: boolean;
  extraTrackIds: string[];
  sampleCount: number | null;
};

type Props = {
  tracks: Track[];
  scopeIds: string[];
  connected: boolean | null | 'error';
  busy?: boolean;
  onConfirmScope: (input: SopScopeConfirmInput) => Promise<void>;
  onAddSingleTrack: (track: Track, mode: 'scope' | 'reference') => Promise<void>;
  onRefreshTracks: () => Promise<Track[]>;
  onOpenSettings: () => void;
  onImportLocal: () => void;
};

const SAMPLE_PRESETS = [20, 50, 100] as const;

export function SopScopeCard({
  tracks,
  scopeIds,
  connected,
  busy = false,
  onConfirmScope,
  onAddSingleTrack,
  onRefreshTracks,
  onOpenSettings,
  onImportLocal,
}: Props) {
  const sampleInputId = useId();
  const searchInputId = useId();

  const [playlists, setPlaylists] = useState<NeteasePlaylist[]>([]);
  const [accountUid, setAccountUid] = useState<string>('');
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [playlistError, setPlaylistError] = useState('');

  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<string[]>([]);
  const [includeLocal, setIncludeLocal] = useState(false);
  const [extraTrackIds, setExtraTrackIds] = useState<string[]>([]);

  const [subscribedOpen, setSubscribedOpen] = useState(false);

  const [expandedRows, setExpandedRows] = useState<string[]>([]);
  const [previews, setPreviews] = useState<Record<string, PreviewSong[]>>({});
  const [loadingPreview, setLoadingPreview] = useState<string[]>([]);

  const [sampleMode, setSampleMode] = useState<'all' | 'sample'>('all');
  const [sampleCount, setSampleCount] = useState<number>(50);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<PreviewSong[] | null>(null);
  const [searchNote, setSearchNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const {player, playingKey, handlePlaySong} = usePreviewPlayback(tracks, setError, onRefreshTracks);
  const searchAbort = useRef<AbortController | null>(null);

  const localTracks = useMemo(
    () => tracks.filter(t => !t.error && (t.source === 'local' || !!t.analysis || t.playable)),
    [tracks],
  );

  // Fetch NetEase playlists when connected
  useEffect(() => {
    if (connected !== true) {
      setPlaylists([]);
      setPlaylistError('');
      return;
    }
    const controller = new AbortController();
    setLoadingPlaylists(true);
    setPlaylistError('');
    void Promise.all([
      musicApi.playlists(controller.signal),
      musicApi.account(controller.signal).catch(() => null),
    ])
      .then(([res, acct]) => {
        if (controller.signal.aborted) return;
        setPlaylists(res.playlists || []);
        const rawUid = (acct as {uid?: string | number} | null)?.uid;
        if (rawUid !== undefined && rawUid !== null) setAccountUid(String(rawUid));
      })
      .catch(() => {
        if (!controller.signal.aborted) setPlaylistError('读取网易云歌单失败，可以先用本机曲库或稍后重试。');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingPlaylists(false);
      });
    return () => controller.abort();
  }, [connected]);

  const {created: createdPlaylists, subscribed: subscribedPlaylists} = useMemo(
    () => partitionPlaylists(playlists, accountUid),
    [playlists, accountUid],
  );


  const selectedTrackEstimate = useMemo(() => {
    const plMap = new Map(playlists.map(p => [String(p.id), p]));
    let total = 0;
    for (const id of selectedPlaylistIds) {
      total += plMap.get(id)?.trackCount || 0;
    }
    if (includeLocal) total += localTracks.length;
    total += extraTrackIds.length;
    if (total === 0 && scopeIds.length > 0) total = scopeIds.length;
    if (sampleMode === 'sample' && total > sampleCount) return sampleCount;
    return total;
  }, [playlists, selectedPlaylistIds, includeLocal, localTracks.length, extraTrackIds.length, scopeIds.length, sampleMode, sampleCount]);

  const hasSelection =
    selectedPlaylistIds.length > 0 || includeLocal || extraTrackIds.length > 0 || scopeIds.length > 0;

  function togglePlaylist(id: string) {
    setSelectedPlaylistIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }

  async function toggleExpandPlaylist(playlist: NeteasePlaylist) {
    const key = `pl:${playlist.id}`;
    if (expandedRows.includes(key)) {
      setExpandedRows(prev => prev.filter(x => x !== key));
      return;
    }
    setExpandedRows(prev => [...prev, key]);
    if (previews[key]) return;
    setLoadingPreview(prev => [...prev, key]);
    try {
      const mapped = await fetchPlaylistTop5(playlist.id);
      setPreviews(prev => ({...prev, [key]: mapped}));
    } catch {
      setPreviews(prev => ({...prev, [key]: []}));
    } finally {
      setLoadingPreview(prev => prev.filter(x => x !== key));
    }
  }

  function toggleExpandLocal() {
    const key = 'local:library';
    setExpandedRows(prev => (prev.includes(key) ? prev.filter(x => x !== key) : [...prev, key]));
  }

  async function handleSearch(event: React.FormEvent) {
    event.preventDefault();
    const q = searchQuery.trim();
    if (!q || searching) return;
    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;
    setSearching(true);
    setSearchNote('');
    setError('');
    try {
      const res = await musicApi.search(q, controller.signal, 6);
      if (controller.signal.aborted) return;
      const mapped: PreviewSong[] = (res.songs || []).slice(0, 6).map((song: SearchSong) => ({
        key: `ne:${song.platform_id}`,
        platform_id: song.platform_id,
        title: song.title,
        artist: song.artist,
        cover: song.cover,
        playable: song.playable,
        fee: song.fee,
        playability_hint: song.playability_hint,
      }));
      setSearchResults(mapped);
      if (!mapped.length) setSearchNote('没有找到匹配的在线单曲');
    } catch {
      if (controller.signal.aborted) return;
      // Offline / network fallback: search local library
      const lower = q.toLowerCase();
      const localMatches: PreviewSong[] = tracks
        .filter(t => (t.title + ' ' + t.artist).toLowerCase().includes(lower))
        .slice(0, 6)
        .map(t => ({
          key: `local:${t.id}`,
          localTrack: t,
          title: t.title,
          artist: t.artist || '本地音乐',
          cover: coverUrl(t),
          playable: !t.error,
        }));
      setSearchResults(localMatches);
      setSearchNote(localMatches.length ? '已从本机已缓存曲库匹配' : '暂未找到匹配歌曲');
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  async function handleSongAction(song: PreviewSong, mode: 'scope' | 'reference') {
    setError('');
    try {
      const resolved = await resolvePreviewTrack(song, tracks, onRefreshTracks);
      if (!resolved) return;
      if (mode === 'scope') {
        setExtraTrackIds(prev => (prev.includes(resolved.id) ? prev : [...prev, resolved.id]));
      }
      await onAddSingleTrack(resolved, mode);
    } catch (e) {
      setError(friendly((e as Error).message) || '暂时没能添加这首歌');
    }
  }

  async function handleConfirm() {
    if (!hasSelection || submitting || busy) return;
    setSubmitting(true);
    setError('');
    const chosenPlaylists = playlists.filter(p => selectedPlaylistIds.includes(String(p.id)));
    const validSample =
      sampleMode === 'sample' ? Math.max(1, Math.min(500, Math.round(sampleCount || 50))) : null;
    try {
      await onConfirmScope({
        playlistIds: selectedPlaylistIds,
        playlists: chosenPlaylists,
        includeLocal,
        extraTrackIds,
        sampleCount: validSample,
      });
    } catch (e) {
      setError(friendly((e as Error).message) || '确认范围失败，请重试');
    } finally {
      setSubmitting(false);
    }
  }

  function renderSongRow(song: PreviewSong, showActions = false) {
    return (
      <PreviewSongRow
        key={song.key}
        song={song}
        tracks={tracks}
        playerTrackId={player.track?.id}
        playerPlaying={player.playing}
        loadingPlay={playingKey === song.key}
        busy={busy || submitting}
        onPlay={s => void handlePlaySong(s)}
        onAction={showActions ? (s, mode) => void handleSongAction(s, mode) : undefined}
      />
    );
  }

  function renderPlaylistRow(playlist: NeteasePlaylist) {
    const id = String(playlist.id);
    const key = `pl:${id}`;
    const checked = selectedPlaylistIds.includes(id);
    const expanded = expandedRows.includes(key);
    const isLoading = loadingPreview.includes(key);
    const songs = previews[key] || [];
    return (
      <div className="sop-playlist-item" key={id} data-sop-playlist-id={id}>
        <div className="sop-playlist-row">
          <input
            type="checkbox"
            aria-label={`选择歌单《${playlist.name}》`}
            checked={checked}
            disabled={submitting || busy}
            onChange={() => togglePlaylist(id)}
          />
          {playlist.coverImgUrl ? (
            <img className="sop-playlist-cover" src={playlist.coverImgUrl} alt="" width={36} height={36} loading="lazy"/>
          ) : (
            <span className="sop-playlist-cover is-placeholder" aria-hidden="true"><Music2 size={16}/></span>
          )}
          <div className="sop-playlist-info" onClick={() => togglePlaylist(id)}>
            <strong>{playlist.name}</strong>
            <small>{playlist.trackCount ?? 0} 首</small>
          </div>
          <button
            type="button"
            className="sop-expand-btn"
            aria-expanded={expanded}
            onClick={() => void toggleExpandPlaylist(playlist)}
          >
            <span>前 5 首</span>
            {expanded ? <ChevronDown size={14} aria-hidden="true"/> : <ChevronRight size={14} aria-hidden="true"/>}
          </button>
        </div>
        {expanded && (
          <div className="sop-preview-list" aria-label={`《${playlist.name}》前 5 首`}>
            {isLoading ? (
              <p className="sop-muted" role="status">读取前 5 首…</p>
            ) : songs.length ? (
              songs.map(song => renderSongRow(song))
            ) : (
              <p className="sop-muted">暂无预览曲目</p>
            )}
          </div>
        )}
      </div>
    );
  }

  const localExpanded = expandedRows.includes('local:library');
  const localPreviewSongs: PreviewSong[] = localTracks.slice(0, 5).map(t => ({
    key: `local:${t.id}`,
    localTrack: t,
    title: t.title,
    artist: t.artist || '本地音乐',
    cover: coverUrl(t),
    playable: true,
  }));

  return (
    <section className="sop-scope-card" data-sop-step="1" aria-label="步骤 1 / 4 · 选择筛选范围">
      <header className="sop-card-head">
        <div className="sop-card-title">
          <span className="sop-step-pill">步骤 1 / 4</span>
          <h2>选择筛选范围</h2>
        </div>
        <span className={`sop-count-badge${selectedTrackEstimate > 0 ? ' is-ready' : ''}`} data-sop-scope-count={selectedTrackEstimate}>
          {selectedTrackEstimate > 0 ? `已选 ${selectedTrackEstimate} 首` : '待确认'}
        </span>
      </header>

      <div className="sop-source-list">
        {/* Local Cached Library Entry */}
        <div className="sop-playlist-item sop-local-entry" data-sop-local-library="true">
          <div className="sop-playlist-row">
            <input
              type="checkbox"
              aria-label={`选择本机已缓存曲库 (${localTracks.length} 首)`}
              checked={includeLocal}
              disabled={submitting || busy || !localTracks.length}
              onChange={e => setIncludeLocal(e.target.checked)}
            />
            <span className="sop-playlist-cover is-placeholder" aria-hidden="true">
              <Library size={17}/>
            </span>
            <div
              className="sop-playlist-info"
              onClick={() => { if (localTracks.length && !submitting && !busy) setIncludeLocal(v => !v); }}
            >
              <strong>本机已缓存曲库 ({localTracks.length} 首)</strong>
              <small>{localTracks.length ? '已缓存本地曲目，可离线秒筛' : '暂无本地缓存曲目'}</small>
            </div>
            <div className="sop-row-tools">
              <Button variant="ghost" disabled={submitting || busy} onClick={onImportLocal}>
                <FileAudio size={13} aria-hidden="true"/>导入本地
              </Button>
              {localTracks.length > 0 && (
                <button
                  type="button"
                  className="sop-expand-btn"
                  aria-expanded={localExpanded}
                  onClick={toggleExpandLocal}
                >
                  <span>前 5 首</span>
                  {localExpanded ? <ChevronDown size={14} aria-hidden="true"/> : <ChevronRight size={14} aria-hidden="true"/>}
                </button>
              )}
            </div>
          </div>
          {localExpanded && (
            <div className="sop-preview-list" aria-label="本机已缓存曲库前 5 首">
              {localPreviewSongs.map(song => renderSongRow(song))}
            </div>
          )}
        </div>

        {/* NetEase Playlists Partition */}
        <div className="sop-netease-section">
          {connected === true ? (
            <>
              {loadingPlaylists && <p className="sop-muted" role="status">正在读取网易云歌单…</p>}
              {playlistError && <p className="sop-error" role="alert">{playlistError}</p>}

              {!loadingPlaylists && createdPlaylists.length > 0 && (
                <div className="sop-playlist-group" data-sop-group="created">
                  <div className="sop-group-head">
                    <span>我创建的歌单 ({createdPlaylists.length})</span>
                  </div>
                  <PlaylistRows items={createdPlaylists} created>{renderPlaylistRow}</PlaylistRows>
                </div>
              )}

              {!loadingPlaylists && subscribedPlaylists.length > 0 && (
                <div className="sop-playlist-group is-subscribed" data-sop-group="subscribed">
                  <button
                    type="button"
                    className="sop-group-toggle"
                    aria-expanded={subscribedOpen}
                    onClick={() => setSubscribedOpen(v => !v)}
                  >
                    {subscribedOpen ? <ChevronDown size={15} aria-hidden="true"/> : <ChevronRight size={15} aria-hidden="true"/>}
                    <span>我收藏的歌单 ({subscribedPlaylists.length})</span>
                  </button>
                  {subscribedOpen && (
                    <>
                      <PlaylistRows items={subscribedPlaylists}>{renderPlaylistRow}</PlaylistRows>
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="sop-login-row">
              <div className="sop-login-copy">
                <Cloud size={15} aria-hidden="true"/>
                <span>连接网易云后可直接勾选自建与收藏歌单</span>
              </div>
              <Button variant="secondary" onClick={onOpenSettings}>登录网易云账号</Button>
            </div>
          )}
        </div>
      </div>

      {/* Fine-grained controls: random sampling + single-song search */}
      <div className="sop-fine-controls">
        <div className="sop-sample-row">
          <span className="sop-control-label">
            <Shuffle size={13} aria-hidden="true"/>抽样数量
          </span>
          <div className="sop-sample-modes" role="group" aria-label="抽样方式">
            <button
              type="button"
              className={`sop-pill-btn${sampleMode === 'all' ? ' is-active' : ''}`}
              aria-pressed={sampleMode === 'all'}
              onClick={() => setSampleMode('all')}
            >
              全部曲目
            </button>
            <button
              type="button"
              className={`sop-pill-btn${sampleMode === 'sample' ? ' is-active' : ''}`}
              aria-pressed={sampleMode === 'sample'}
              onClick={() => setSampleMode('sample')}
            >
              随机挑 N 首
            </button>
          </div>
          {sampleMode === 'sample' && (
            <div className="sop-sample-picker">
              {SAMPLE_PRESETS.map(n => (
                <button
                  key={n}
                  type="button"
                  className={`sop-pill-btn${sampleCount === n ? ' is-active' : ''}`}
                  onClick={() => setSampleCount(n)}
                >
                  {n}
                </button>
              ))}
              <label className="sr-only" htmlFor={sampleInputId}>自定义抽样数量</label>
              <input
                id={sampleInputId}
                type="number"
                min={1}
                max={500}
                value={sampleCount}
                onChange={e => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) setSampleCount(Math.max(1, Math.min(500, Math.round(v))));
                }}
              />
            </div>
          )}
        </div>

        <div className="sop-search-wrap">
          <button
            type="button"
            className="sop-search-toggle"
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen(v => !v)}
          >
            <Search size={13} aria-hidden="true"/>
            <span>搜索单曲</span>
            {searchOpen ? <ChevronDown size={14} aria-hidden="true"/> : <ChevronRight size={14} aria-hidden="true"/>}
          </button>
          {searchOpen && (
            <div className="sop-search-panel">
              <form className="sop-search-form" onSubmit={e => void handleSearch(e)}>
                <label className="sr-only" htmlFor={searchInputId}>搜索单曲名称或歌手</label>
                <input
                  id={searchInputId}
                  value={searchQuery}
                  maxLength={100}
                  placeholder="输入歌名或歌手，试听后加入范围或设为参考"
                  onChange={e => setSearchQuery(e.target.value)}
                />
                <Button variant="secondary" type="submit" disabled={searching || !searchQuery.trim()}>
                  {searching ? '搜索中…' : '搜索'}
                </Button>
              </form>
              {searchNote && <p className="sop-muted" role="status">{searchNote}</p>}
              {searchResults && searchResults.length > 0 && (
                <div className="sop-search-results">
                  {searchResults.map(song => renderSongRow(song, true))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {error && <p className="sop-error" role="alert">{error}</p>}

      <footer className="sop-card-footer">
        <span className="sop-footer-hint">
          {scopeIds.length > 0 && !selectedPlaylistIds.length && !includeLocal
            ? `当前已就绪 ${scopeIds.length} 首曲目，也可继续勾选上方来源`
            : '也可以直接发消息让助手帮你挑歌单或抽样'}
        </span>
        <Button
          variant="primary"
          disabled={!hasSelection || submitting || busy}
          onClick={() => void handleConfirm()}
        >
          <Check size={15} aria-hidden="true"/>
          {submitting ? '正在准备范围…' : '确认范围，下一步'}
        </Button>
      </footer>
    </section>
  );
}
