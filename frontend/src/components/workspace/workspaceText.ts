import {isEnglish} from '../../core/i18n';

export function trackCount(n: number): string {
  return isEnglish ? `${n} ${n === 1 ? 'track' : 'tracks'}` : `${n} 首`;
}

export function quotedTitle(title: string): string {
  return isEnglish ? `“${title}”` : `《${title}》`;
}
