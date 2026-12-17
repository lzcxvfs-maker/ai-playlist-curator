import {useLayoutEffect, useRef} from 'react';
export function useFlip(key:string) {
  const ref=useRef<HTMLDivElement>(null);
  const previous=useRef(new Map<string,DOMRect>());
  useLayoutEffect(()=>{
    const next=new Map<string,DOMRect>();
    ref.current?.querySelectorAll<HTMLElement>('[data-row-id]').forEach(el=>{
      const id=el.dataset.rowId!, rect=el.getBoundingClientRect(), old=previous.current.get(id);
      next.set(id,rect);
      if(old && !matchMedia('(prefers-reduced-motion: reduce)').matches){
        const delta=old.top-rect.top;
        if(delta)el.animate([{transform:`translateY(${delta}px)`},{transform:'translateY(0)'}],{duration:220,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
      }
    });
    previous.current=next;
  },[key]);
  return ref;
}
