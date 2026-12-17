import type {Track} from './api';

export type ResolvedWaveform = {
  bins: number[];
  isPlaceholder: boolean;
};

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function buildPlaceholderWaveform(trackId: string, count: number): number[] {
  const seed = hashSeed(trackId || 'tuneseek-track');
  const p1 = ((seed & 0xff) / 255) * Math.PI * 2;
  const p2 = (((seed >>> 8) & 0xff) / 255) * Math.PI * 2;
  const p3 = (((seed >>> 16) & 0xff) / 255) * Math.PI * 2;
  const f1 = 2.2 + ((seed >>> 24) & 0x0f) * 0.14;
  const f2 = 6.4 + ((seed >>> 28) & 0x0f) * 0.35;

  return Array.from({length: count}, (_, i) => {
    const t = i / Math.max(1, count - 1);
    const intro = Math.min(1, t / 0.08);
    const outro = Math.min(1, (1 - t) / 0.1);
    const envelope = 0.32 + 0.68 * Math.min(intro, outro);
    const macro = 0.52 + 0.24 * Math.sin(t * Math.PI * f1 + p1) + 0.14 * Math.sin(t * Math.PI * f2 + p2);
    const detail = 0.5 + 0.5 * Math.sin(i * 0.67 + p3 + Math.sin(i * 0.19 + p1) * 1.4);
    const value = envelope * (0.24 + 0.44 * macro + 0.18 * detail);
    return Number(Math.max(0.14, Math.min(0.84, value)).toFixed(4));
  });
}

export function resolveWaveform(
  track: Pick<Track, 'id' | 'analysis'> | null | undefined,
  binCount = 160,
): ResolvedWaveform {
  const source = track?.analysis?.waveform;
  if (Array.isArray(source) && source.length > 0) {
    const bins = Array.from({length: binCount}, (_, i) => {
      const sample = source[Math.min(source.length - 1, Math.floor((i * source.length) / binCount))];
      return Number.isFinite(sample) ? Math.max(0, sample) : 0;
    });
    return {bins, isPlaceholder: false};
  }
  return {
    bins: buildPlaceholderWaveform(track?.id || 'default', binCount),
    isPlaceholder: true,
  };
}
