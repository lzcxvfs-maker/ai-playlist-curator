import {type JSX} from 'react';
import {ChevronUp, Disc3, Pause, Play, SkipBack, SkipForward, X} from 'lucide-react';
import {duration, type Track} from '../../core/api';
import {closePlayer, coverUrl, togglePlayback, useAudioPlayer} from '../../core/audioPlayer';
import {PlayerVolume, PlayerWaveform} from './PlayerControls';
import {Button} from '../primitives/Button';

export function FloatingPlayerBar({
  queue,
  onStep,
  onOpenHero,
  disableStep = false,
}: {
  queue: Track[];
  onStep: (direction: -1 | 1) => void;
  onOpenHero?: () => void;
  disableStep?: boolean;
}): JSX.Element | null {
  const player = useAudioPlayer();

  if (!player.track) return null;

  const total = player.duration || player.track.duration || 0;
  const cover = coverUrl(player.track);

  return (
    <section
      className="floating-player v2-player"
      aria-label="正在试听"
      data-entity-id="player"
      data-track-id={player.track.id}
    >
      <button
        type="button"
        className="floating-hero-trigger"
        aria-label="打开沉浸播放页"
        title="点击展开沉浸播放页"
        onClick={onOpenHero}
      >
        {cover ? (
          <img className="player-cover" src={cover} alt=""/>
        ) : (
          <span className="player-cover">
            <Disc3 size={24} aria-hidden="true"/>
          </span>
        )}
        <div className="floating-copy">
          <strong>{player.track.title}</strong>
          <span>{player.track.artist || '本地音乐'}</span>
          {(player.error || player.loading) && (
            <span className="sr-only" role="status">
              {player.loading ? '正在准备试听' : player.error}
            </span>
          )}
        </div>
      </button>

      <div className="floating-transport">
        <Button aria-label="上一首" disabled={queue.length < 2 || disableStep} onClick={() => { if (!disableStep) onStep(-1); }}>
          <SkipBack size={17} aria-hidden="true"/>
        </Button>
        <Button
          aria-label={player.playing ? '暂停' : '播放'}
          disabled={player.loading}
          onClick={() => void togglePlayback()}
        >
          {player.playing ? <Pause size={20} aria-hidden="true"/> : <Play size={20} aria-hidden="true"/>}
        </Button>
        <Button aria-label="下一首" disabled={queue.length < 2 || disableStep} onClick={() => { if (!disableStep) onStep(1); }}>
          <SkipForward size={17} aria-hidden="true"/>
        </Button>
      </div>

      <div className="floating-progress">
        <PlayerWaveform player={player} total={total}/>
        <span className="floating-time">
          {duration(player.currentTime)} / {duration(total)}
        </span>
      </div>

      <div className="floating-volume">
        <PlayerVolume player={player}/>
      </div>

      {onOpenHero && (
        <Button className="floating-expand" aria-label="展开沉浸播放页" title="展开沉浸播放页" onClick={onOpenHero}>
          <ChevronUp size={17} aria-hidden="true"/>
        </Button>
      )}
      <Button className="floating-close" aria-label="停止并关闭播放器" onClick={closePlayer}>
        <X size={17} aria-hidden="true"/>
      </Button>
    </section>
  );
}
