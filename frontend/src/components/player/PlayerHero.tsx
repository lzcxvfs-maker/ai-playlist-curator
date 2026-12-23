import {tr} from '../../core/i18n';
import {useEffect, useRef, type JSX} from 'react';
import {Ban, ChevronDown, Disc3, ThumbsUp, Pause, Pin, Play, SkipBack, SkipForward, ThumbsDown} from 'lucide-react';
import {FavoriteButton} from '../Favorites';
import {duration, type Track} from '../../core/api';
import {coverUrl, getAudioSpectrum, togglePlayback, useAudioPlayer} from '../../core/audioPlayer';
import {getResolvedScheme} from '../../core/theme';
import {PlayerVolume, PlayerWaveform} from './PlayerControls';
import {Button} from '../primitives/Button';

const rgbTripletPattern = /^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/;

function readTriplet(styles: CSSStyleDeclaration, name: string, fallback: string) {
  const raw = styles.getPropertyValue(name).trim();
  return rgbTripletPattern.test(raw) ? raw : fallback;
}

function isDarkScheme() {
  const root = document.documentElement;
  if (root.dataset.theme === 'dark' || root.dataset.theme === 'light') return root.dataset.theme === 'dark';
  return getResolvedScheme() === 'dark';
}

function PlayerSpectrumRing({playing}: {playing: boolean}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', {alpha: true});
    if (!ctx) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let raf: number | null = null;
    let disposed = false;
    let phase = 0;
    let last = 0;
    let initialized = false;
    let w = 0;
    let h = 0;
    let dpr = 1;
    const bars = 72;
    const smoothBars = new Float32Array(bars);
    let smoothBass = 0;

    function readColors() {
      const dark = isDarkScheme();
      const styles = getComputedStyle(document.documentElement);
      const suffix = dark ? '-dark' : '-light';
      return {
        dark,
        base: readTriplet(styles, `--note-ink-base${suffix}`, dark ? '156 172 224' : '72 95 168'),
        accent: readTriplet(styles, `--note-ink-accent${suffix}`, dark ? '168 202 255' : '64 92 232'),
      };
    }

    let palette = readColors();

    function syncSize() {
      const rect = canvas!.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      canvas!.width = Math.round(w * dpr);
      canvas!.height = Math.round(h * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function draw(now: number) {
      raf = null;
      const baseRadius = Math.min(w, h) * 0.295;
      const guideInset = 3;
      // ResizeObserver restarts the ring once its inner guide fits again.
      if (disposed || baseRadius <= guideInset) return;
      ctx!.clearRect(0, 0, w, h);

      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0.016;
      const isFirstFrame = !initialized;
      initialized = true;
      last = now;
      if (!motion.matches) phase += dt * (playing ? 0.55 : 0.14);

      const spectrum = getAudioSpectrum();
      const targetBass = spectrum.active && !motion.matches ? spectrum.bass : 0;
      smoothBass += (targetBass - smoothBass) * (1 - Math.exp(-dt * 12));

      const {dark, base, accent} = palette;
      const cx = w / 2;
      const cy = h / 2;
      const innerR = baseRadius + smoothBass * 6.5;
      const maxLen = Math.min(w, h) * 0.16;

      // Subtle inner & outer acoustic guide tracks.
      ctx!.beginPath();
      ctx!.arc(cx, cy, innerR - guideInset, 0, Math.PI * 2);
      ctx!.strokeStyle = `rgb(${base} / ${(dark ? 0.32 : 0.28) + smoothBass * 0.22})`;
      ctx!.lineWidth = 1;
      ctx!.stroke();

      ctx!.beginPath();
      ctx!.arc(cx, cy, innerR + maxLen * 0.54 + smoothBass * 10, 0, Math.PI * 2);
      ctx!.strokeStyle = `rgb(${base} / ${(dark ? 0.16 : 0.14) + smoothBass * 0.12})`;
      ctx!.lineWidth = 1;
      ctx!.stroke();

      ctx!.lineCap = 'round';
      // 72-bar stationary radial spectrum ring driven by 72 independent logarithmic musical frequency bands (45 Hz - 10 kHz).
      const smoothing = 1 - Math.exp(-dt * 15);
      for (let i = 0; i < bars; i++) {
        const binIdx = Math.min(spectrum.bins.length - 1, i);
        const isMajorTick = i % 6 === 0;
        const restLevel = (isMajorTick ? 0.24 : 0.12) + 0.03 * Math.sin(i * 0.45 + phase * 1.4);
        const raw = spectrum.active && !motion.matches
          ? Math.max(restLevel * 0.55, spectrum.bins[binIdx])
          : restLevel;
        if (isFirstFrame) {
          smoothBars[i] = raw;
        } else {
          smoothBars[i] += (raw - smoothBars[i]) * smoothing;
        }
        const val = smoothBars[i];
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);

        const len = (isMajorTick ? 9 : 6) + Math.pow(val, 1.05) * maxLen * (0.94 + smoothBass * 0.36);
        const r0 = innerR + 4;
        const r1 = r0 + len;

        ctx!.beginPath();
        ctx!.moveTo(cx + cosA * r0, cy + sinA * r0);
        ctx!.lineTo(cx + cosA * r1, cy + sinA * r1);
        ctx!.strokeStyle = val > 0.36 || isMajorTick
          ? `rgb(${accent} / ${(dark ? 0.56 : 0.52) + val * 0.34})`
          : `rgb(${base} / ${(dark ? 0.38 : 0.34) + val * 0.32})`;
        ctx!.lineWidth = val > 0.48 ? 2.2 : isMajorTick ? 1.85 : 1.4;
        ctx!.stroke();

        if (val > 0.22 || isMajorTick) {
          const dotR = r1 + 6 + val * 8;
          ctx!.beginPath();
          ctx!.arc(cx + cosA * dotR, cy + sinA * dotR, isMajorTick ? 1.5 : 1.1 + val * 1.1, 0, Math.PI * 2);
          ctx!.fillStyle = `rgb(${accent} / ${(0.32 + val * 0.52).toFixed(3)})`;
          ctx!.fill();
        }
      }

      if (!motion.matches) raf = requestAnimationFrame(draw);
    }

    function syncTheme() {
      palette = readColors();
      if (raf === null) draw(performance.now());
    }

    function handleResize() {
      syncSize();
      if (raf === null) draw(performance.now());
    }

    function changeMotion() {
      if (raf !== null) cancelAnimationFrame(raf);
      draw(performance.now());
    }

    handleResize();
    motion.addEventListener('change', changeMotion);
    const ro = new ResizeObserver(handleResize);
    ro.observe(canvas);
    const mo = new MutationObserver(syncTheme);
    mo.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-band', 'class']});
    window.addEventListener('shiyin-theme-change', syncTheme);
    window.addEventListener('tuneseek-band-change', syncTheme);
    return () => {
      disposed = true;
      if (raf !== null) cancelAnimationFrame(raf);
      motion.removeEventListener('change', changeMotion);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('shiyin-theme-change', syncTheme);
      window.removeEventListener('tuneseek-band-change', syncTheme);
    };
  }, [playing]);

  return <canvas ref={canvasRef} className="player-hero-ring" aria-hidden="true"/>;
}

export function PlayerHero({
  queue,
  onStep,
  onSelectTrack,
  onClose,
  disableStep = false,
  isPositive = false,
  isNegative = false,
  overrideState = 'none',
  curationBusy = false,
  onReference,
  onOverride,
}: {
  queue: Track[];
  onStep: (direction: -1 | 1) => void;
  onSelectTrack: (track: Track) => void;
  onClose: () => void;
  disableStep?: boolean;
  isPositive?: boolean;
  isNegative?: boolean;
  overrideState?: 'pinned' | 'excluded' | 'none';
  curationBusy?: boolean;
  onReference?: (id: string, kind: 'positive' | 'negative' | 'none') => void;
  onOverride?: (id: string, state: 'pinned' | 'excluded' | 'none') => void;
}): JSX.Element | null {
  const player = useAudioPlayer();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!player.track) return null;

  const track = player.track;
  const total = player.duration || track.duration || 0;
  const cover = coverUrl(track);
  const monogram = track.title.trim().slice(0, 1);

  const stems = track.analysis?.stems;
  const bpm = track.analysis?.tempo_bpm || null;
  const currentIdx = queue.findIndex(item => item.id === track.id);
  const upNext = queue.length > 1
    ? [1, 2, 3]
        .map(offset => queue[(Math.max(0, currentIdx) + offset) % queue.length])
        .filter((item, index, arr) => item && item.id !== track.id && arr.findIndex(x => x.id === item.id) === index)
    : [];

  return (
    <section
      className="player-hero-stage"
      aria-label={tr('沉浸播放页', 'Full player')}
      data-surface="player-hero"
      data-playing={player.playing ? 'true' : 'false'}
    >
      <header className="player-hero-head">
        <button type="button" className="player-hero-collapse" aria-label={tr('收起沉浸播放页', 'Collapse player')} title={tr('收起沉浸播放页 (Esc)', 'Collapse player (Esc)')} onClick={onClose}>
          <ChevronDown size={20} aria-hidden="true"/>
          <span>{tr('返回', 'Back')}</span>
        </button>
        <div className="player-hero-badge">
          {player.playing && <span className="listening-beacon" aria-hidden="true"/>}
          <span>{tr('TuneSeek · 正在聆听', 'TuneSeek · Now playing')}</span>
        </div>
      </header>

      <div className="player-hero-body">
        <div className="player-hero-visual">
          <PlayerSpectrumRing playing={player.playing}/>
          <button
            type="button"
            className={`player-hero-disc${player.playing ? ' is-spinning' : ''}`}
            aria-label={player.playing ? tr('暂停当前歌曲', 'Pause current track') : tr('继续播放当前歌曲', 'Resume current track')}
            onClick={() => void togglePlayback()}
          >
            {cover ? (
              <img src={cover} alt=""/>
            ) : (
              <span className="player-hero-disc-fallback" aria-hidden="true">
                <svg className="player-hero-disc-grooves" viewBox="0 0 200 200" aria-hidden="true">
                  <circle cx="100" cy="100" r="92"/>
                  <circle cx="100" cy="100" r="76"/>
                  <circle cx="100" cy="100" r="60"/>
                  <circle cx="100" cy="100" r="44"/>
                </svg>
                {monogram ? (
                  <span className="player-hero-disc-monogram">{monogram}</span>
                ) : (
                  <Disc3 size={44} aria-hidden="true"/>
                )}
              </span>
            )}
          </button>
        </div>

        <div className="player-hero-info">
          <div className="player-hero-title-block">
            <h1>{track.title}</h1>
            <p className="player-hero-meta">
              <span>{track.artist || tr('本地音乐', 'Local music')}</span>
              {bpm !== null && <span>{tr('实测速度', 'Tempo')} {bpm} BPM</span>}
              <span>{duration(total)}</span>
            </p>
          </div>

          {(onReference || onOverride) && (
            <div className="player-hero-curation" role="group" aria-label={tr('曲目听感操作', 'Track preferences')}>
              <FavoriteButton track={track} player/>
              {onReference && (
                <>
                  <button
                    type="button"
                    className="player-hero-action is-positive"
                    aria-pressed={isPositive}
                    disabled={curationBusy}
                    onClick={() => onReference(track.id, isPositive ? 'none' : 'positive')}
                  >
                    <ThumbsUp size={15} aria-hidden="true"/>
                    <span>{isPositive?tr('取消正向参考', 'Clear reference'):tr('更像这首', 'More like this')}</span>
                  </button>
                  <button
                    type="button"
                    className="player-hero-action is-negative"
                    aria-pressed={isNegative}
                    disabled={curationBusy}
                    onClick={() => onReference(track.id, isNegative ? 'none' : 'negative')}
                  >
                    <ThumbsDown size={15} aria-hidden="true"/>
                    <span>{isNegative?tr('取消负向参考', 'Clear avoidance'):tr('避开这首', 'Avoid this')}</span>
                  </button>
                </>
              )}
              {onOverride && (
                <>
                  <button
                    type="button"
                    className="player-hero-action is-positive"
                    aria-pressed={overrideState === 'pinned'}
                    disabled={curationBusy}
                    onClick={() => onOverride(track.id, overrideState === 'pinned' ? 'none' : 'pinned')}
                  >
                    <Pin size={15} aria-hidden="true"/>
                    <span>{tr('固定入选', 'Keep')}</span>
                  </button>
                  <button
                    type="button"
                    className="player-hero-action is-negative"
                    aria-pressed={overrideState === 'excluded'}
                    disabled={curationBusy}
                    onClick={() => onOverride(track.id, overrideState === 'excluded' ? 'none' : 'excluded')}
                  >
                    <Ban size={15} aria-hidden="true"/>
                    <span>{tr('不选此曲', 'Exclude')}</span>
                  </button>
                </>
              )}
            </div>
          )}

          {player.plainReason && (
            <p className="player-hero-reason">{player.plainReason}</p>
          )}

          {stems && (
            <div className="player-hero-stems" aria-label={tr('整曲声部占比', 'Audio mix across the track')}>
              {(
                [
                  [tr('人声', 'Vocals'), stems.vocals, 'vocals'],
                  [tr('鼓点', 'Drums'), stems.drums, 'drums'],
                  [tr('低音', 'Bass'), stems.bass, 'bass'],
                  [tr('伴奏', 'Backing'), stems.other, 'other'],
                ] as const
              ).map(([label, ratio, key]) => {
                const pct = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100)));
                return (
                  <div className="player-hero-stem-row" key={key}>
                    <span className="player-hero-stem-label">{label}</span>
                    <span className="player-hero-stem-track">
                      <span className={`player-hero-stem-fill stem-${key}`} style={{width: `${pct}%`}}/>
                    </span>
                    <span className="player-hero-stem-pct">{pct}%</span>
                  </div>
                );
              })}
            </div>
          )}

          {upNext.length > 0 && (
            <div className="player-hero-queue" aria-label={tr('接下来播放', 'Play queue')}>
              <span className="player-hero-queue-title">{tr('接下来', 'Up next')}</span>
              <div className="player-hero-queue-list">
                {upNext.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className="player-hero-queue-item"
                    disabled={disableStep}
                    onClick={() => { if (!disableStep) onSelectTrack(item); }}
                  >
                    <strong>{item.title}</strong>
                    <span>{item.artist || tr('本地音乐', 'Local music')}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="player-hero-controls">
        <div className="player-hero-progress">
          <span className="player-hero-time">{duration(player.currentTime)}</span>
          <PlayerWaveform player={player} total={total} hero/>
          <span className="player-hero-time">{duration(total)}</span>
        </div>

        <div className="player-hero-bar-row">
          <div className="player-hero-transport">
            <Button aria-label={tr('上一首', 'Previous track')} disabled={queue.length < 2 || disableStep} onClick={() => { if (!disableStep) onStep(-1); }}>
              <SkipBack size={19} aria-hidden="true"/>
            </Button>
            <button
              type="button"
              className="player-hero-play-btn"
              aria-label={player.playing ? tr('暂停', 'Pause') : tr('播放', 'Play')}
              disabled={player.loading}
              onClick={() => void togglePlayback()}
            >
              {player.playing ? <Pause size={22} aria-hidden="true"/> : <Play size={22} aria-hidden="true"/>}
            </button>
            <Button aria-label={tr('下一首', 'Next track')} disabled={queue.length < 2 || disableStep} onClick={() => { if (!disableStep) onStep(1); }}>
              <SkipForward size={19} aria-hidden="true"/>
            </Button>
          </div>

          <div className="player-hero-volume">
          <PlayerVolume player={player}/>
          </div>
        </div>
      </footer>
    </section>
  );
}
