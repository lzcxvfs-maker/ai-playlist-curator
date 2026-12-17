import {useEffect, useRef} from 'react';
import {getResolvedScheme} from '../core/theme';
import {getAudioSpectrum, getPlayerState} from '../core/audioPlayer';

type ParticleMode = 'dust' | 'bokeh' | 'halftone';

type Particle = {
  x: number;
  y: number;
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  scale: number;
  speed: number;
  phase: number;
  useB: boolean;
  anchor?: boolean;
};

type FloatingNote = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  kind: typeof NOTE_KINDS[number];
  useB: boolean;
  scale: number;
  phase: number;
  born: number;
  dur: number;
};

type InkPalette = {
  dark: boolean;
  mode: ParticleMode;
  inkA: [number, number, number];
  inkB: [number, number, number];
  speed: number;
  alphaScale: number;
};

const NOTE_KINDS = [0, 1, 2] as const;
const OUTWARD_NOTES = 7;
const RISING_NOTES = 3;
const MAX_NOTES = 3 * (OUTWARD_NOTES + RISING_NOTES);
const POINTER_RADIUS = 125;
const POINTER_RADIUS_SQ = POINTER_RADIUS * POINTER_RADIUS;
const RGB_TRIPLET = /^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/;

const CLICK_EXCLUSION_SELECTOR = [
  'h1',
  '.composer',
  'button',
  'a',
  'input',
  'textarea',
  'select',
  'dialog',
  '[role="dialog"]',
  '.hero-band-strip',
  '.hero-daily-wrap',
  '.hero-daily-popover',
  '.hero-controls',
  '.hero-entries',
  '.hero-history-popover',
  '.attachment-options',
  '.theme-switcher',
  '.theme-popover',
  '.player-hero-controls',
].join(', ');

function isDarkInk(): boolean {
  const root = document.documentElement;
  if (root.dataset.theme === 'dark' || root.dataset.theme === 'light') return root.dataset.theme === 'dark';
  if (root.classList.contains('dark')) return true;
  if (root.classList.contains('light')) return false;
  return getResolvedScheme() === 'dark';
}

function parseTriplet(styles: CSSStyleDeclaration, name: string, fallback: [number, number, number]): [number, number, number] {
  const raw = styles.getPropertyValue(name).trim();
  if (!RGB_TRIPLET.test(raw)) return fallback;
  const parts = raw.split(/\s+/).map(Number);
  return [parts[0], parts[1], parts[2]];
}

function bandToMode(band: string): ParticleMode {
  switch (band) {
    case 'rain_study': return 'dust';
    case 'night_drive': return 'bokeh';
    default: return 'halftone';
  }
}

function readPalette(): InkPalette {
  const dark = isDarkInk();
  const styles = getComputedStyle(document.documentElement);
  const band = document.documentElement.dataset.band || 'default';
  const suffix = dark ? '-dark' : '-light';
  const inkA = parseTriplet(styles, `--note-ink-accent${suffix}`, dark ? [168, 202, 255] : [64, 92, 232]);
  const inkB = parseTriplet(styles, `--note-ink-base${suffix}`, dark ? [156, 172, 224] : [72, 95, 168]);
  const parsedSpeed = Number.parseFloat(styles.getPropertyValue('--note-speed').trim());
  const parsedAlpha = Number.parseFloat(styles.getPropertyValue('--note-alpha-scale').trim());
  return {
    dark,
    mode: bandToMode(band),
    inkA,
    inkB,
    speed: Number.isFinite(parsedSpeed) && parsedSpeed > 0 ? parsedSpeed : 1,
    alphaScale: Number.isFinite(parsedAlpha) && parsedAlpha > 0 ? parsedAlpha : 1,
  };
}

function drawNoteGlyph(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  rot: number,
  kind: FloatingNote['kind'],
  rgb: [number, number, number],
  alpha: number,
) {
  if (alpha < 0.015) return;
  const color = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  ctx.globalAlpha = Math.min(0.92, alpha);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.45;
  if (kind === 0) {
    // Eighth note with gentle flag
    ctx.beginPath();
    ctx.ellipse(-2.0, 3.6, 2.8, 2.0, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0.4, 3.0);
    ctx.lineTo(0.4, -6.8);
    ctx.quadraticCurveTo(4.4, -5.8, 3.8, -1.6);
    ctx.stroke();
  } else if (kind === 1) {
    // Beamed eighth-note pair
    ctx.beginPath();
    ctx.ellipse(-4.4, 4.0, 2.4, 1.7, -0.32, 0, Math.PI * 2);
    ctx.ellipse(3.4, 2.5, 2.4, 1.7, -0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-2.2, 3.3);
    ctx.lineTo(-2.2, -5.2);
    ctx.moveTo(5.6, 1.8);
    ctx.lineTo(5.6, -6.7);
    ctx.stroke();
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(-2.2, -5.2);
    ctx.lineTo(5.6, -6.7);
    ctx.stroke();
  } else {
    // Quarter note
    ctx.beginPath();
    ctx.ellipse(-1.8, 3.5, 2.7, 1.9, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0.6, 2.9);
    ctx.lineTo(0.6, -6.5);
    ctx.stroke();
  }
  ctx.restore();
}

// Deterministic pseudo-random generator for stable aesthetic layouts on resize
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function HeroNoteField({
  audioReactive = true,
  interactive = true,
  paused = false,
  className = 'hero-note-field',
}: {
  audioReactive?: boolean;
  interactive?: boolean;
  paused?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', {alpha: true});
    if (!ctx) return;

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const systemDark = matchMedia('(prefers-color-scheme: dark)');

    let palette = readPalette();
    let width = 0;
    let height = 0;
    let dpr = 1;
    let raf = 0;
    let lastMs = 0;
    let simTime = 0;
    let smoothEnergy = 0;

    const pointer = {x: -9999, y: -9999, active: false};
    let particles: Particle[] = [];
    const notes: FloatingNote[] = [];

    function seedParticles() {
      const mode = palette.mode;
      const rand = mulberry32(mode === 'dust' ? 303 : mode === 'bokeh' ? 404 : 505);
      const count = mode === 'bokeh' ? 34 : 42;
      const next: Particle[] = [];

      // Keep a few stable notes in the upper-left across color scheme changes.
      const anchors: Array<[number, number, number]> = [
        [44, 52, 0.76],
        [92, 118, 0.68],
        [146, 78, 0.72],
      ];
      for (let i = 0; i < anchors.length; i++) {
        const [ax, ay, scale] = anchors[i];
        const x = Math.min(width - 16, ax);
        const y = Math.min(height - 16, ay);
        next.push({
          x, y, ox: x, oy: y, vx: 0, vy: 0,
          scale,
          speed: 0.32 + i * 0.08,
          phase: i * 1.4,
          useB: i % 2 === 1,
          anchor: true,
        });
      }

      for (let i = 0; i < count; i++) {
        let x = rand() * width;
        let y = rand() * height;
        if (mode === 'dust') {
          x = width * (0.40 + rand() * 0.58);
          y = height * (0.24 + rand() * 0.72);
        }
        next.push({
          x, y, ox: x, oy: y, vx: 0, vy: 0,
          scale: (mode === 'bokeh' ? 0.72 : 0.63) + rand() * 0.22,
          speed: 0.25 + rand() * 0.55,
          phase: rand() * Math.PI * 2,
          useB: rand() < 0.45,
        });
      }
      particles = next;
    }

    function resize() {
      const rect = canvas!.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      seedParticles();
    }

    function spawnNotes(x: number, y: number) {
      const now = simTime;
      // Leave the upper arc open for the three rising notes.
      for (let i = 0; i < OUTWARD_NOTES; i++) {
        const angle = (i + 0.5) * Math.PI * 1.5 / OUTWARD_NOTES - Math.PI / 4;
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        const travel = 76 + Math.random() * 28;
        notes.push({
          x: x + dx * 22,
          y: y + dy * 22,
          vx: dx * travel,
          vy: dy * travel * 0.9 - 8,
          kind: NOTE_KINDS[i % NOTE_KINDS.length],
          useB: i % 2 === 1,
          scale: 0.83 + Math.random() * 0.25,
          phase: Math.random() * Math.PI * 2,
          born: now,
          dur: 1.08 + Math.random() * 0.14,
        });
      }

      for (let i = 0; i < RISING_NOTES; i++) {
        const a = -Math.PI * 0.5 + (i - 1) * 0.72 + (Math.random() - 0.5) * 0.24;
        notes.push({
          x: x + Math.cos(a) * (24 + Math.random() * 14),
          y: y + Math.sin(a) * (16 + Math.random() * 10),
          vx: Math.cos(a) * 14,
          vy: -(30 + Math.random() * 18),
          kind: NOTE_KINDS[i % NOTE_KINDS.length],
          useB: i === 1,
          scale: 0.82 + Math.random() * 0.22,
          phase: Math.random() * Math.PI * 2,
          born: now + i * 0.06,
          dur: 1.35 + Math.random() * 0.22,
        });
      }
      if (notes.length > MAX_NOTES) notes.splice(0, notes.length - MAX_NOTES);
    }

    function paint(dt: number) {
      const c = ctx!;
      c.clearRect(0, 0, width, height);

      const {mode, inkA, inkB, speed, alphaScale} = palette;
      const playing = audioReactive && getPlayerState().playing;
      const targetEnergy = playing && !motion.matches ? getAudioSpectrum().overall : 0;
      smoothEnergy += (targetEnergy - smoothEnergy) * (dt ? 1 - Math.exp(-dt * 10) : 1);
      const beat = smoothEnergy;

      // Ambient notes keep each theme's motion and audio response.
      const stepScale = dt * 60 * speed;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!p.anchor && dt > 0) {
          if (mode === 'dust') {
            p.x += Math.sin(simTime * 0.55 + p.phase) * 0.18 * stepScale;
            p.y -= (0.15 + p.speed * 0.18 + beat * 0.28) * stepScale;
            if (p.y < height * 0.14) p.y = height * 0.94;
          } else {
            p.x = p.ox + Math.sin(simTime * 0.52 + p.phase) * 6;
            p.y = p.oy + Math.cos(simTime * 0.46 + p.phase) * 5;
          }

          if (pointer.active) {
            const dx = p.x - pointer.x;
            const dy = p.y - pointer.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < POINTER_RADIUS_SQ && d2 > 1) {
              const d = Math.sqrt(d2);
              const f = 1 - d / POINTER_RADIUS;
              p.vx += (dx / d) * f * 0.68;
              p.vy += (dy / d) * f * 0.68;
            }
          }
          p.x += p.vx;
          p.y += p.vy;
          p.vx *= 0.88;
          p.vy *= 0.88;
          if (mode !== 'dust') {
            p.x += (p.ox - p.x) * 0.04;
            p.y += (p.oy - p.y) * 0.04;
          }
        }

        let excite = 0;
        if (pointer.active && !p.anchor) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < POINTER_RADIUS_SQ) excite = 1 - Math.sqrt(d2) / POINTER_RADIUS;
        }

        const pulse = 0.5 + 0.5 * Math.sin(simTime * (1.2 + p.speed) + p.phase);
        const rgb = p.useB ? inkB : inkA;
        const baseAlpha = p.anchor
          ? 0.28
          : (mode === 'bokeh' ? 0.15 : 0.23) + pulse * 0.16 + excite * 0.42 + beat * 0.34;
        const alpha = Math.min(0.86, baseAlpha * (p.anchor ? 1 : alphaScale));
        const scale = p.scale * (1 + excite * 0.42 + beat * 0.42);
        const tilt = Math.sin(p.phase + simTime * 0.46) * 0.16;
        drawNoteGlyph(c, p.x, p.y, scale, tilt, NOTE_KINDS[i % NOTE_KINDS.length], rgb, alpha);
      }

      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i];
        const age = simTime - n.born;
        if (age < 0) continue;
        if (age >= n.dur) {
          notes.splice(i, 1);
          continue;
        }
        const p = age / n.dur;
        const ease = 1 - Math.pow(1 - p, 2);
        const nx = n.x + n.vx * ease + Math.sin(age * 4.2 + n.phase) * 4.5;
        const ny = n.y + n.vy * ease;
        const alpha = (p < 0.18 ? p / 0.18 : Math.pow(1 - (p - 0.18) / 0.82, 1.35)) * 0.90;
        const nScale = n.scale * (0.85 + 0.25 * Math.sin(Math.min(1, p * 2.6) * Math.PI * 0.5));
        drawNoteGlyph(c, nx, ny, nScale, Math.sin(age * 2.4 + n.phase) * 0.16, n.kind, n.useB ? inkB : inkA, alpha);
      }
    }

    function step(ms: number) {
      const dt = lastMs ? Math.min(0.05, Math.max(0, (ms - lastMs) / 1000)) : 0.016;
      lastMs = ms;
      simTime += dt;
      paint(dt);
      if (!paused && !motion.matches) raf = requestAnimationFrame(step);
    }

    function startLoop() {
      cancelAnimationFrame(raf);
      lastMs = 0;
      if (paused || motion.matches) {
        paint(0);
      } else {
        raf = requestAnimationFrame(step);
      }
    }

    function syncVisuals() {
      const prevMode = palette.mode;
      palette = readPalette();
      if (palette.mode !== prevMode) seedParticles();
      if (paused || motion.matches) paint(0);
    }

    function onPointerMove(e: PointerEvent) {
      if (!interactive || paused) return;
      const rect = canvas!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      pointer.x = x;
      pointer.y = y;
      pointer.active = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
    }

    function onPointerLeave() {
      pointer.active = false;
    }

    function onPointerDown(e: PointerEvent) {
      if (!interactive || paused || motion.matches || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(CLICK_EXCLUSION_SELECTOR)) return;
      const rect = canvas!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
      spawnNotes(x, y);
    }

    resize();
    startLoop();

    const ro = new ResizeObserver(() => {
      resize();
      if (paused || motion.matches) paint(0);
    });
    ro.observe(canvas);

    const mo = new MutationObserver(syncVisuals);
    mo.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-band', 'data-custom-atmosphere', 'class']});

    const onMotionChange = () => {
      if (motion.matches) notes.length = 0;
      startLoop();
    };
    motion.addEventListener('change', onMotionChange);
    systemDark.addEventListener('change', syncVisuals);
    window.addEventListener('shiyin-theme-change', syncVisuals);
    window.addEventListener('tuneseek-band-change', syncVisuals);
    if (interactive) {
      window.addEventListener('pointermove', onPointerMove, {passive: true});
      window.addEventListener('pointerleave', onPointerLeave);
      window.addEventListener('pointerdown', onPointerDown);
    }

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      motion.removeEventListener('change', onMotionChange);
      systemDark.removeEventListener('change', syncVisuals);
      window.removeEventListener('shiyin-theme-change', syncVisuals);
      window.removeEventListener('tuneseek-band-change', syncVisuals);
      if (interactive) {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerleave', onPointerLeave);
        window.removeEventListener('pointerdown', onPointerDown);
      }
    };
  }, [audioReactive, interactive, paused]);

  return <canvas ref={ref} className={className} aria-hidden="true"/>;
}
