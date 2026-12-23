import {tr} from '../../core/i18n';
import {useId, useRef, useState} from 'react';
import {Volume2, VolumeX} from 'lucide-react';
import {duration} from '../../core/api';
import {seek, setVolume, toggleMute, type useAudioPlayer} from '../../core/audioPlayer';
import {resolveWaveform} from '../../core/waveform';
import {Button} from '../primitives/Button';

type Player = ReturnType<typeof useAudioPlayer>;

export function PlayerWaveform({player, total, hero = false}: {player: Player; total: number; hero?: boolean}) {
  const progressId = useId();
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const pointerDownRef = useRef(false);

  if (!player.track) return null;
  const {bins: waveform, isPlaceholder} = resolveWaveform(player.track, 160);
  const progressRatio = total > 0 ? Math.max(0, Math.min(1, player.currentTime / total)) : 0;

  return (
    <div
      className={hero ? 'compact-waveform player-hero-waveform' : 'compact-waveform'}
      data-waveform-bins={waveform.length}
      data-waveform-source={isPlaceholder ? 'placeholder' : 'analysis'}
      data-keyboard-focus={keyboardFocus ? 'true' : undefined}
      onPointerDown={() => {
        pointerDownRef.current = true;
        setKeyboardFocus(false);
      }}
      onPointerMove={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0) {
          setHoverRatio(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)));
        }
      }}
      onPointerLeave={() => setHoverRatio(null)}
    >
      <svg viewBox="0 0 160 30" preserveAspectRatio="none" aria-hidden="true">
        {waveform.map((value, index) => {
          const amp = Math.max(0.02, Math.min(1, value)) * 13;
          const elapsed = progressRatio > 0 && index / 160 <= progressRatio;
          return (
            <line
              key={index}
              x1={index + 0.5}
              x2={index + 0.5}
              y1={15 - amp}
              y2={15 + amp}
              className={elapsed ? 'elapsed' : undefined}
            />
          );
        })}
      </svg>
      {progressRatio > 0 && (
        <span
          className="compact-waveform-playhead"
          style={{left: `${(progressRatio * 100).toFixed(2)}%`}}
          aria-hidden="true"
        />
      )}
      {hoverRatio !== null && (
        <span
          className="compact-waveform-hover"
          style={{left: `${(hoverRatio * 100).toFixed(2)}%`}}
          aria-hidden="true"
        />
      )}
      <label className="sr-only" htmlFor={progressId}>{hero ? tr('播放进度', 'Playback position') : tr('试听进度', 'Preview position')}</label>
      <input
        id={progressId}
        type="range"
        min={0}
        max={total || 1}
        step={0.1}
        value={Math.min(player.currentTime, total || 1)}
        aria-valuetext={`${duration(player.currentTime)} / ${duration(total)}`}
        disabled={player.loading || !total}
        onFocus={() => {
          if (!pointerDownRef.current) setKeyboardFocus(true);
          pointerDownRef.current = false;
        }}
        onBlur={() => {
          pointerDownRef.current = false;
          setKeyboardFocus(false);
        }}
        onKeyDown={() => setKeyboardFocus(true)}
        onChange={event => seek(Number(event.target.value))}
      />
    </div>
  );
}

export function PlayerVolume({player}: {player: Player}) {
  const volumeId = useId();
  const muted = player.muted || player.volume === 0;
  return (
    <>
      <Button aria-label={muted ? tr('取消静音', 'Unmute') : tr('静音', 'Mute')} onClick={toggleMute}>
        {muted ? <VolumeX size={18} aria-hidden="true"/> : <Volume2 size={18} aria-hidden="true"/>}
      </Button>
      <label className="sr-only" htmlFor={volumeId}>{tr('音量', 'Volume')}</label>
      <input
        id={volumeId}
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : player.volume}
        aria-valuetext={muted ? tr('已静音', 'Muted') : `${Math.round(player.volume * 100)}%`}
        onChange={event => setVolume(Number(event.target.value))}
      />
    </>
  );
}
