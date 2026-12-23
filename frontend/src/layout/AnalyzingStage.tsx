import {tr} from '../core/i18n';
import {useEffect, useRef} from 'react';
import {Square} from 'lucide-react';
import type {Job} from '../core/api';
import {friendly} from '../core/api';
import {getResolvedScheme} from '../core/theme';
import {Button} from '../components/primitives/Button';

type Props = {
  job: Job | null;
  totalFallback: number;
  onCancel?: () => void;
};

const RGB_TRIPLET = /^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/;

function isDarkMode(): boolean {
  const root = document.documentElement;
  if (root.dataset.theme === 'dark' || root.dataset.theme === 'light') return root.dataset.theme === 'dark';
  return getResolvedScheme() === 'dark';
}

function readInkPair(): {inkA: string; inkB: string} {
  const dark = isDarkMode();
  const styles = getComputedStyle(document.documentElement);
  const suffix = dark ? '-dark' : '-light';
  const rawA = styles.getPropertyValue(`--note-ink-accent${suffix}`).trim();
  const rawB = styles.getPropertyValue(`--note-ink-base${suffix}`).trim();
  return {
    inkA: RGB_TRIPLET.test(rawA) ? rawA : dark ? '168 202 255' : '64 92 232',
    inkB: RGB_TRIPLET.test(rawB) ? rawB : dark ? '156 172 224' : '72 95 168',
  };
}

function AnalyzingRingsCanvas({progressRatio}: {progressRatio: number}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const progressRef = useRef(progressRatio);
  progressRef.current = progressRatio;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', {alpha: true});
    if (!ctx) return;

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let w = 260;
    let h = 260;
    let dpr = 1;
    let t = 0;
    let last = 0;
    let inks = readInkPair();

    function syncSize() {
      const rect = canvas!.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(180, Math.round(rect.width));
      h = Math.max(180, Math.round(rect.height));
      canvas!.width = Math.round(w * dpr);
      canvas!.height = Math.round(h * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function draw(now: number) {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      if (!motion.matches) t += dt;

      ctx!.clearRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      const maxR = Math.min(w, h) * 0.44;
      const ratio = Math.max(0, Math.min(1, progressRef.current));

      // 3 concentric Risograph halftone dot rings breathing calmly
      const ringCount = 3;
      for (let ring = 0; ring < ringCount; ring++) {
        const dots = 24 + ring * 12;
        const baseR = maxR * (0.42 + ring * 0.27);
        const breathe = motion.matches ? 0 : Math.sin(t * (1.2 - ring * 0.22) + ring * 1.1) * 4.5;
        const rot = motion.matches ? 0 : t * (ring % 2 === 0 ? 0.16 : -0.11);
        const r = baseR + breathe;
        for (let i = 0; i < dots; i++) {
          const frac = i / dots;
          const angle = frac * Math.PI * 2 - Math.PI / 2 + rot;
          const active = frac <= Math.max(0.06, ratio);
          const wave = motion.matches ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.4 + i * 0.45 + ring);
          const dotR = (active ? 2.1 : 1.25) + wave * (active ? 0.9 : 0.35);
          const alpha = active ? 0.48 + wave * 0.36 : 0.14 + wave * 0.08;
          const ink = active ? inks.inkA : inks.inkB;
          ctx!.fillStyle = `rgb(${ink} / ${alpha.toFixed(3)})`;
          ctx!.beginPath();
          ctx!.arc(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, dotR, 0, Math.PI * 2);
          ctx!.fill();
        }
      }

      // Soft central ink pulse dot
      const corePulse = motion.matches ? 1 : 0.92 + 0.16 * Math.sin(t * 2.1);
      ctx!.fillStyle = `rgb(${inks.inkA} / 0.16)`;
      ctx!.beginPath();
      ctx!.arc(cx, cy, maxR * 0.24 * corePulse, 0, Math.PI * 2);
      ctx!.fill();

      ctx!.fillStyle = `rgb(${inks.inkA} / 0.72)`;
      ctx!.beginPath();
      ctx!.arc(cx, cy, 4.5 * corePulse, 0, Math.PI * 2);
      ctx!.fill();

      if (!motion.matches) raf = requestAnimationFrame(draw);
    }

    function syncTheme() {
      inks = readInkPair();
      if (motion.matches) draw(performance.now());
    }

    syncSize();
    draw(performance.now());
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);
    const mo = new MutationObserver(syncTheme);
    mo.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-band', 'class']});
    window.addEventListener('shiyin-theme-change', syncTheme);
    window.addEventListener('tuneseek-band-change', syncTheme);
    if (!motion.matches) raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('shiyin-theme-change', syncTheme);
      window.removeEventListener('tuneseek-band-change', syncTheme);
    };
  }, []);

  return <canvas ref={canvasRef} className="analyzing-rings-canvas" aria-hidden="true"/>;
}

export function AnalyzingStage({job, totalFallback, onCancel}: Props) {
  const activeTotal = Math.max(1, job?.total || totalFallback || 1);
  const activeDone = Math.min(activeTotal, job?.progress ?? 0);
  const ratio = activeTotal > 0 ? activeDone / activeTotal : 0;
  const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  const phase = job?.phase === 'scoring' ? 'scoring' : job?.phase === 'completed' ? 'completed' : 'analyzing';

  const liveMessage = job?.message
    ? friendly(job.message)
    : phase === 'scoring'
      ? tr('正在整理契合度与三档归类…', "Calculating match scores and grouping results…")
      : tr('正在对曲库进行全曲逐段声学分析…', "Analyzing each track in your library, section by section…");

  return (
    <section
      className="analyzing-stage"
      data-sop-step="3"
      data-analyzing-phase={phase}
      aria-label={tr("步骤 3 / 4 · 正在分析音频", "Step 3 of 4 · Analyzing audio")}
      role="status"
      aria-live="polite"
    >
      <div className="analyzing-card">
        <span className="sop-step-pill">{tr("步骤 3 / 4 · 正在聆听分析", "Step 3 of 4 · Analyzing tracks")}</span>

        <div className="analyzing-visual">
          <AnalyzingRingsCanvas progressRatio={ratio}/>
          <span className="analyzing-pct">{pct}%</span>
        </div>

        <h1 className="analyzing-title">{tr("全曲逐段分析", "Full-track analysis")}</h1>
        <p className="analyzing-subtitle">{liveMessage}</p>

        <div className="analyzing-progress-wrap">
          <progress aria-label={tr("音频分析进度", "Audio analysis progress")} value={activeDone} max={activeTotal}/>
          <span className="analyzing-progress-count">{activeDone} / {activeTotal}</span>
        </div>

        {onCancel && job && (
          <div className="analyzing-actions">
            <Button variant="secondary" onClick={onCancel}>
              <Square size={13} aria-hidden="true"/>{tr("停止分析", "Stop analysis")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
