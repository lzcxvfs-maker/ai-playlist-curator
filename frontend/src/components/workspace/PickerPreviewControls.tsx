import {isEnglish, tr} from '../../core/i18n';
import type {ReactNode} from 'react';
import {Music2, Pause, Play, X} from 'lucide-react';
import type {Track} from '../../core/api';
import {closePlayer, coverUrl, playTrack, togglePlayback, useAudioPlayer} from '../../core/audioPlayer';

type PickerTrackRowProps = {
  track: Track;
  checkId: string;
  checked: boolean;
  disabled?: boolean;
  rowClassName: string;
  subtitle: string;
  trailing?: ReactNode;
  onToggle: () => void;
};

export function PickerTrackRow({
  track,
  checkId,
  checked,
  disabled = false,
  rowClassName,
  subtitle,
  trailing,
  onToggle,
}: PickerTrackRowProps) {
  const player = useAudioPlayer();
  const isCurrent = player.track?.id === track.id;
  const isPlaying = isCurrent && player.playing;
  const isLoading = isCurrent && player.loading;
  const cover = coverUrl(track);
  const monogram = track.title.trim().slice(0, 1);

  async function handlePreview(event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (isCurrent) {
      if (isLoading) return;
      await togglePlayback();
      return;
    }
    await playTrack(track, {startSeconds: 0});
  }

  return (
    <div
      className={`${rowClassName}${isCurrent ? ' is-current' : ''}${isPlaying ? ' is-playing' : ''}`}
      data-picker-track-id={track.id}
    >
      <input
        id={checkId}
        type="checkbox"
        disabled={disabled}
        checked={checked}
        onChange={onToggle}
      />
      <button
        type="button"
        className="picker-cover-play"
        aria-label={isEnglish ? `${isPlaying ? 'Pause' : 'Preview'} “${track.title}”` : `${isPlaying ? '暂停' : '试听'}《${track.title}》`}
        aria-pressed={isPlaying}
        disabled={isLoading}
        onClick={event => void handlePreview(event)}
      >
        {cover ? (
          <img src={cover} width={34} height={34} alt="" loading="lazy" />
        ) : (
          <span className="picker-cover-monogram" aria-hidden="true">
            {monogram || <Music2 size={15} />}
          </span>
        )}
        <span className="picker-cover-badge" aria-hidden="true">
          {isPlaying ? <Pause size={13} /> : <Play size={13} />}
        </span>
      </button>
      <label htmlFor={checkId} className="picker-row-label">
        <strong>{track.title}</strong>
        <small>{subtitle}</small>
      </label>
      {trailing}
      <button
        type="button"
        className="picker-row-preview-btn"
        aria-label={isEnglish ? `${isPlaying ? 'Pause preview of' : 'Preview'} “${track.title}”` : `${isPlaying ? '暂停试听' : '试听'}《${track.title}》`}
        aria-pressed={isPlaying}
        disabled={isLoading}
        title={isPlaying ? tr('暂停试听', "Pause preview") : tr('点击试听', "Click to preview")}
        onClick={event => void handlePreview(event)}
      >
        {isPlaying ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
      </button>
    </div>
  );
}

export function PickerNowPlayingBar() {
  const player = useAudioPlayer();
  const activeTrack = player.track;
  if (!activeTrack) return null;

  const statusText = player.error
    ? player.error
    : player.loading
      ? (isEnglish ? `Loading preview of “${activeTrack.title}”` : `正在准备试听：《${activeTrack.title}》`)
      : player.playing
        ? (isEnglish ? `Previewing “${activeTrack.title}”` : `正在试听：《${activeTrack.title}》`)
        : (isEnglish ? `Paused “${activeTrack.title}”` : `已暂停：《${activeTrack.title}》`);

  return (
    <div
      className="picker-now-playing"
      role="status"
      aria-live="polite"
      data-playing={player.playing}
    >
      <span className="picker-now-playing-dot" aria-hidden="true" />
      <span className="picker-now-playing-text" title={statusText}>
        {statusText}
      </span>
      <div className="picker-now-playing-actions">
        {!player.error && (
          <button
            type="button"
            className="picker-now-playing-btn"
            aria-label={
              player.playing
                ? (isEnglish ? `Pause preview of “${activeTrack.title}”` : `暂停试听《${activeTrack.title}》`)
                : (isEnglish ? `Resume preview of “${activeTrack.title}”` : `继续试听《${activeTrack.title}》`)
            }
            disabled={player.loading}
            onClick={() => void togglePlayback()}
          >
            {player.playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            <span>{player.playing ? tr('暂停', "Pause") : tr('继续', "Resume")}</span>
          </button>
        )}
        <button
          type="button"
          className="picker-now-playing-stop"
          aria-label={tr("停止试听", "Stop preview")}
          title={tr("停止试听", "Stop preview")}
          onClick={() => closePlayer()}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
