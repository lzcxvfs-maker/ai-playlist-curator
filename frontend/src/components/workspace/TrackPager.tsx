import {isEnglish, tr} from '../../core/i18n';
import {useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import './track-pager.css';

export const TRACK_PAGE_SIZE = 20;

// Keep selection, filtering and scoring in the owner. Only rendering is paged.
export function useTrackPage<T>(items: readonly T[], resetKey: string, pageSize = TRACK_PAGE_SIZE) {
  const [requested, setRequested] = useState(0);
  const top = useRef<HTMLElement>(null);
  const pages = Math.ceil(items.length / pageSize);
  const index = Math.max(0, Math.min(requested, pages - 1));
  const start = index * pageSize;
  const end = Math.min(start + pageSize, items.length);

  const previousKey = useRef(resetKey);
  useLayoutEffect(() => {
    if (previousKey.current !== resetKey) {
      previousKey.current = resetKey;
      setRequested(0);
    } else if (requested !== index) setRequested(index);
  }, [resetKey, requested, index]);

  function change(next: number) {
    setRequested(next);
    // Only scroll the list's viewport. Scrolling the whole split view also
    // moves the conversation and can hide the app header.
    requestAnimationFrame(() => {
      const anchor = top.current;
      if (!anchor) return;
      let viewport = anchor.parentElement;
      while (viewport && !/auto|scroll/.test(getComputedStyle(viewport).overflowY)) {
        viewport = viewport.parentElement;
      }
      if (!viewport) return;
      const toolbar = anchor.closest('[data-entity-id="workspace"]')?.querySelector('.v2-results-toolbar');
      const gap = anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().top
        - (toolbar?.getBoundingClientRect().height ?? 0) - 8;
      if (gap < 0) viewport.scrollTop += gap;
    });
  }

  return {index, pages, start, end, top, change, setRequested, total: items.length, items: items.slice(start, end)};
}

type PagerProps = {
  label: string;
  unit?: string;
  page: ReturnType<typeof useTrackPage>;
  bottom?: boolean;
  children?: ReactNode;
};

export function TrackPager({label, page, unit = tr('首', "tracks"), bottom, children}: PagerProps) {
  if (page.pages <= 1) return null;
  const {index, pages, start, end, total, change} = page;
  const prefix = label + (bottom ? tr('底部', ' (bottom)') : '') + tr('', ' ');
  return (
    <nav ref={bottom ? undefined : page.top} className="track-pager" aria-label={prefix + tr('分页', "pagination")}>
      <span className="track-pager-count" aria-live={bottom ? undefined : 'polite'}>
        {start + 1}–{end} / {total} {unit}
      </span>
      {children}
      <div className="track-pager-actions">
        <button type="button" aria-label={prefix + tr('上一页', "previous page")} disabled={!index} onClick={() => change(index - 1)}>
          <ChevronLeft size={16} aria-hidden="true"/>
        </button>
        <select aria-label={prefix + tr('跳转页码', "jump to page")} value={index} onChange={event => change(Number(event.target.value))}>
          {Array.from({length: pages}, (_, n) => <option value={n} key={n}>{isEnglish ? `Page ${n + 1} of ${pages}` : `第 ${n + 1} / ${pages} 页`}</option>)}
        </select>
        <button type="button" aria-label={prefix + tr('下一页', "next page")} disabled={index + 1 >= pages} onClick={() => change(index + 1)}>
          <ChevronRight size={16} aria-hidden="true"/>
        </button>
      </div>
    </nav>
  );
}

type PagedProps<T> = {
  label: string;
  items: readonly T[];
  resetKey: string;
  compact?: boolean;
  children: (items: T[], page: number) => ReactNode;
};

export function PagedTracks<T>({label, items, resetKey, compact, children}: PagedProps<T>) {
  const page = useTrackPage(items, resetKey);
  return <>
    <TrackPager label={label} page={page}/>
    {children(page.items, page.index)}
    {!compact && <TrackPager label={label} page={page} bottom/>}
  </>;
}
