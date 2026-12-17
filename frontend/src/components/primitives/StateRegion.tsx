import type {ReactNode} from 'react';
import {Button} from './Button';
export type RegionState='default'|'empty'|'loading'|'partial'|'error'|'disabled'|'restricted';
export function StateRegion({state,message,children,onRetry,onDismiss,details}:{state:RegionState;message?:string;children?:ReactNode;onRetry?:()=>void;onDismiss?:()=>void;details?:ReactNode}) {
  return <section className={`state-region state-${state}`} data-state={state} aria-busy={state==='loading'}>
    {message && <div className="state-message" role={state==='error'?'alert':'status'}>{state==='loading'&&<span className="spinner" aria-hidden="true"/>}<p>{message}</p>{state==='error'&&onRetry&&<Button onClick={onRetry}>重试</Button>}{onDismiss&&<Button variant="ghost" aria-label="关闭提示" onClick={onDismiss}>关闭</Button>}</div>}
    {details&&<details><summary>查看未完成的内容</summary>{details}</details>}{children}
  </section>;
}
