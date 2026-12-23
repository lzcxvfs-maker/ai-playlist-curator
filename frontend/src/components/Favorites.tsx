import {tr} from '../core/i18n';
import {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {Heart} from 'lucide-react';
import {api, type Track} from '../core/api';
import type {CommandBus} from '../core/commandBus';
import {Button} from './primitives/Button';

// Favorites belong to the local library. Never persist them in a chat or recipe.
export function useFavoriteStore(notify:(text:string)=>void, bus:CommandBus) {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const pending = useRef(new Set<string>());
  const savedIds = useRef(new Set<string>());
  const refresh = useCallback(async (signal?:AbortSignal)=>{
    const data = await api<{track_ids:string[]}>('/favorites', undefined, undefined, signal);
    if (!signal?.aborted) {
      savedIds.current = new Set(data.track_ids);
      setIds(savedIds.current);
      setReady(true);
    }
  }, []);
  useEffect(()=>{
    const controller = new AbortController();
    void refresh(controller.signal).catch(()=>{
      if (!controller.signal.aborted) notify(tr('本机喜欢暂时无法读取，请确认已重启新版 TuneSeek。', 'Couldn’t load your local favorites. Restart the latest version of TuneSeek and try again.'));
    });
    return ()=>controller.abort();
  }, [refresh, notify]);
  async function write(id:string, liked:boolean) {
    if (pending.current.has(id)) throw new Error(tr('正在更新这首歌的喜欢状态。', 'This track’s favorite status is still updating.'));
    pending.current.add(id);
    setBusy(new Set(pending.current));
    try {
      const saved = await api<{track_id:string; liked:boolean}>(`/favorites/${encodeURIComponent(id)}`, {liked}, 'PUT');
      const next = new Set(savedIds.current);
      if (saved.liked) next.add(saved.track_id);
      else next.delete(saved.track_id);
      savedIds.current = next;
      setIds(next);
    } finally {
      pending.current.delete(id);
      setBusy(new Set(pending.current));
    }
  }
  async function setLiked(id:string, liked:boolean, batchId?:string) {
    if (!ready) throw new Error(tr('暂时无法读取本机喜欢。', 'Couldn’t load local favorites.'));
    const previous = savedIds.current.has(id);
    if (previous === liked) return;
    await bus.executeStep({type:'favorite', actor:batchId?'ai':'user', batchId, tier:'T1',
      targetKey:'favorite:'+id, summary:liked?tr('加入本机喜欢', 'Add to local favorites'):tr('取消本机喜欢', 'Remove from local favorites'),
      do:()=>write(id,liked), undo:()=>write(id,previous)});
  }
  function toggle(id:string) {
    const work = ready ? setLiked(id, !ids.has(id)) : refresh();
    void work.catch(error=>notify(error instanceof Error ? error.message : tr('本机喜欢暂时无法更新。', 'Couldn’t update local favorites.')));
  }
  return {ids, ready, busy, toggle, setLiked, refresh};
}

export const Favorites = createContext<ReturnType<typeof useFavoriteStore> | null>(null);

export function FavoriteButton({track, player=false}:{track:Track; player?:boolean}) {
  const store = useContext(Favorites);
  if (!store) return null;
  const liked = store.ids.has(track.id);
  const action = !store.ready ? tr('重新读取本机喜欢', 'Reload local favorites') : liked ? tr('取消喜欢', 'Unfavorite') : tr('喜欢', 'Favorite');
  const props = {
    'aria-pressed': liked, 'aria-label': tr(`${action}《${track.title}》`, `${action} “${track.title}”`),
    title: tr(`${action}（仅本机）`, `${action} (on this device only)`), disabled: store.busy.has(track.id),
    onClick: ()=>store.toggle(track.id),
  };
  const icon = <Heart size={16} fill={liked?'currentColor':'none'} aria-hidden="true"/>;
  return player
    ? <button type="button" className="player-hero-action is-positive" {...props}>{icon}<span>{action}</span></button>
    : <Button variant="icon" className="track-favorite" {...props}>{icon}</Button>;
}
