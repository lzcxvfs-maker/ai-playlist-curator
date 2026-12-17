import {useEffect, useId, useMemo, useRef, useState} from 'react';
import {Check, Music2, Pause, Play, Search, Trash2, X} from 'lucide-react';
import {friendly, themeApi, type CompactTrack, type Track} from '../../core/api';
import {coverUrl, playTrack, togglePlayback, useAudioPlayer} from '../../core/audioPlayer';
import {refreshThemes, type ThemePreset} from '../../core/themes';
import {Button} from '../primitives/Button';
import {PickerNowPlayingBar} from '../workspace/PickerPreviewControls';
import './themes-stage2.css';

type BaseProps = {
  open: boolean;
  tracks: Track[];
  onClose: () => void;
  onNotice?: (message: string) => void;
};

type DirectThemeProps = BaseProps & {
  theme: ThemePreset;
  pickerOnly?: false;
  selectedTrackId?: undefined;
  themeLabel?: undefined;
  onUpdated?: (theme: ThemePreset) => void;
  onPick?: undefined;
};

type PickerOnlyProps = BaseProps & {
  theme?: null;
  pickerOnly: true;
  selectedTrackId: string | null;
  themeLabel: string;
  onPick: (track: Track | null) => void;
  onUpdated?: undefined;
};

export type ThemeSongDialogProps = DirectThemeProps | PickerOnlyProps;

function isPointerOutside(event: PointerEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

export function ThemeSongDialog(props: ThemeSongDialogProps) {
  const {open, tracks, onClose, onNotice} = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const searchId = useId();
  const player = useAudioPlayer();

  const currentTrackId = props.pickerOnly
    ? props.selectedTrackId
    : props.theme.theme_song_track_id;
  const currentSong: CompactTrack | Track | null = useMemo(() => {
    if (!currentTrackId) return null;
    const full = tracks.find(t => t.id === currentTrackId);
    if (full) return full;
    if (!props.pickerOnly && props.theme.theme_song) return props.theme.theme_song;
    return null;
  }, [currentTrackId, tracks, props]);

  const themeName = props.pickerOnly ? props.themeLabel : props.theme.name;

  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(currentTrackId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  busyRef.current = busy;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      setQuery('');
      setSelectedId(currentTrackId);
      setError('');
      if (!el.open) el.showModal();
      requestAnimationFrame(() => searchRef.current?.focus());
    } else if (el.open) {
      el.close();
    }
  }, [open, currentTrackId]);

  // Progressive fallback for browsers without native <dialog closedby="any">
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || 'closedBy' in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const onDown = (event: PointerEvent) => {
      if (!el.open) return;
      event.stopPropagation();
      pressedOutside = isPointerOutside(event, el);
    };
    const onUp = (event: PointerEvent) => {
      if (!el.open) return;
      event.stopPropagation();
      if (!busyRef.current && pressedOutside && isPointerOutside(event, el)) {
        el.close();
      }
      pressedOutside = false;
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  }, []);

  const filteredTracks = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    const eligible = tracks.filter(t => !t.error || t.id === currentTrackId);
    if (!term) return eligible;
    return eligible.filter(t =>
      `${t.title} ${t.artist || ''} ${t.album || ''}`.toLocaleLowerCase().includes(term),
    );
  }, [tracks, query, currentTrackId]);

  async function handlePreview(track: Track, event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (player.track?.id === track.id) {
      if (!player.loading) await togglePlayback();
      return;
    }
    await playTrack(track, {startSeconds: 0});
  }

  async function commitTrack(trackId: string | null) {
    if (busy) return;
    if (props.pickerOnly) {
      const picked = trackId ? tracks.find(t => t.id === trackId) || null : null;
      props.onPick(picked);
      dialogRef.current?.close();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const updated = await themeApi.setThemeSong(props.theme.id, trackId);
      await refreshThemes();
      props.onUpdated?.(updated);
      if (updated.theme_song) {
        onNotice?.(`已将《${updated.theme_song.title}》设为「${updated.name}」的主题曲`);
      } else {
        onNotice?.(`已清空「${updated.name}」的主题曲`);
      }
      dialogRef.current?.close();
    } catch (e) {
      setError(friendly(e instanceof Error ? e.message : '主题曲保存失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="theme-modal-dialog theme-song-dialog"
      aria-labelledby={titleId}
      data-entity-id="theme-song-dialog"
      {...({closedby: 'any'} as Record<string, string>)}
      onCancel={event => {
        if (busy) event.preventDefault();
      }}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
    >
      <header className="theme-modal-head">
        <div className="theme-modal-head-copy">
          <h1 id={titleId}>设定「{themeName}」的主题曲</h1>
          <p>今日每日推荐暂无符合该主题的曲目时，自动展示并播放这首主题曲</p>
        </div>
        <Button
          variant="icon"
          aria-label="关闭主题曲选择"
          disabled={busy}
          onClick={() => dialogRef.current?.close()}
        >
          <X size={16} aria-hidden="true"/>
        </Button>
      </header>

      <div className="theme-modal-body">
        {currentSong && (
          <div className="theme-song-slot" data-current-theme-song="true">
            <span className="theme-song-slot-cover">
              {coverUrl(currentSong) ? (
                <img src={coverUrl(currentSong)} alt="" width={38} height={38}/>
              ) : (
                <Music2 size={18} aria-hidden="true"/>
              )}
            </span>
            <div className="theme-song-slot-copy">
              <strong>当前主题曲：《{currentSong.title}》</strong>
              <small>{currentSong.artist || '本地音乐'}</small>
            </div>
            <div className="theme-song-slot-actions">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void commitTrack(null)}
              >
                <Trash2 size={13} aria-hidden="true"/>
                清空主题曲
              </Button>
            </div>
          </div>
        )}

        <div className="theme-song-search-wrap">
          <Search size={15} aria-hidden="true"/>
          <label className="sr-only" htmlFor={searchId}>搜索曲库选择主题曲</label>
          <input
            ref={searchRef}
            id={searchId}
            type="search"
            value={query}
            disabled={busy}
            placeholder="搜索歌名、歌手或专辑"
            onChange={event => setQuery(event.target.value)}
          />
        </div>

        <div className="theme-song-list" role="radiogroup" aria-label="曲库歌曲列表">
          {filteredTracks.length ? filteredTracks.map(track => {
            const isSelected = selectedId === track.id;
            const isCurrentPlay = player.track?.id === track.id;
            const isPlaying = isCurrentPlay && player.playing;
            const cover = coverUrl(track);
            return (
              <div
                key={track.id}
                className="theme-song-row"
                data-theme-song-track-id={track.id}
                data-selected={isSelected}
              >
                <button
                  type="button"
                  className="picker-cover-play"
                  aria-label={`${isPlaying ? '暂停' : '试听'}《${track.title}》`}
                  aria-pressed={isPlaying}
                  disabled={isCurrentPlay && player.loading}
                  onClick={event => void handlePreview(track, event)}
                >
                  {cover ? (
                    <img src={cover} width={34} height={34} alt="" loading="lazy"/>
                  ) : (
                    <span className="picker-cover-monogram" aria-hidden="true">
                      {track.title.trim().slice(0, 1) || <Music2 size={15}/>}
                    </span>
                  )}
                  <span className="picker-cover-badge" aria-hidden="true">
                    {isPlaying ? <Pause size={13}/> : <Play size={13}/>}
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className="theme-song-row-select"
                  disabled={busy}
                  onClick={() => setSelectedId(track.id)}
                >
                  <span className="theme-song-row-copy">
                    <strong>{track.title}</strong>
                    <small>{track.artist || '本地音乐'}{track.album ? ` · ${track.album}` : ''}</small>
                  </span>
                  {isSelected && <Check size={16} className="theme-song-check" aria-hidden="true"/>}
                </button>
              </div>
            );
          }) : (
            <p className="picker-empty muted">
              {tracks.length ? '没有匹配的曲目，换个关键词试试' : '曲库还是空的，先导入音乐即可设定主题曲'}
            </p>
          )}
        </div>

        <PickerNowPlayingBar/>
        {error && <p className="theme-field-error" role="alert">{error}</p>}
      </div>

      <footer className="theme-modal-foot">
        <Button variant="secondary" disabled={busy} onClick={() => dialogRef.current?.close()}>
          取消
        </Button>
        <Button
          variant="primary"
          disabled={busy || !selectedId}
          onClick={() => void commitTrack(selectedId)}
        >
          {busy ? '正在保存…' : '设为主题曲'}
        </Button>
      </footer>
    </dialog>
  );
}
