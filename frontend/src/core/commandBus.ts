import {tr} from './i18n';
export type CommandActor = 'user' | 'ai';
export type RiskTier = 'T0' | 'T1' | 'T2' | 'T3';
export interface Command<TResult=void> {
  id?:string; type:string; actor:CommandActor; tier:RiskTier; batchId?:string; targetKey?:string; summary:string;
  do:()=>TResult|Promise<TResult>; undo?:()=>void|Promise<void>;
}
export interface CommandHistoryEntry {
  id:string;batchId:string;actor:CommandActor;tier:RiskTier;type:string;summary:string;timestamp:number;undone:boolean;
}
type Stored = {command:Command<unknown>;entry:CommandHistoryEntry};
type Batch = {id:string;targets:Set<string>;pausedByUserTakeover:boolean};
export class CommandBus {
  private past:Stored[]=[];
  private future:Stored[][]=[];
  private tail:Promise<unknown>=Promise.resolve();
  private listeners=new Set<(types:ReadonlySet<string>)=>void>();
  activeAiBatch:Batch|null=null;
  onTakeover?:(batchId:string,command:Command<unknown>)=>void;
  onExecuted?:(command:Command<unknown>)=>void;
  get history(){return [...this.past.map(s=>s.entry),...this.future.flat().map(s=>s.entry)];}
  get canUndo(){return this.past.length>0;}
  get canRedo(){return this.future.length>0;}
  subscribe(fn:(types:ReadonlySet<string>)=>void){this.listeners.add(fn);return ()=>{this.listeners.delete(fn);};}
  private changed(commands:Command<unknown>[]){
    const types=new Set(commands.map(command=>command.type));
    this.listeners.forEach(fn=>fn(types));
  }
  // A paused command has not run. The plan must resume at this exact step.
  async executeStep<T>(command:Command<T>){
    const outcome=await this.execute(command);
    if('paused' in outcome)throw new Error('AI_PAUSED');
    return outcome;
  }
  private queue<T>(fn:()=>Promise<T>):Promise<T>{const next=this.tail.then(fn);this.tail=next.catch(()=>{});return next;}
  beginAiBatch(batchId:string,targetKeys:string[]){this.activeAiBatch={id:batchId,targets:new Set(targetKeys),pausedByUserTakeover:false};}
  endAiBatch(batchId:string){if(this.activeAiBatch?.id===batchId)this.activeAiBatch=null;}
  resumeAiBatch(batchId:string){if(this.activeAiBatch?.id===batchId)this.activeAiBatch.pausedByUserTakeover=false;}
  execute<T>(command:Command<T>) {
    const batch=this.activeAiBatch;
    if(command.actor==='user' && command.targetKey && batch?.targets.has(command.targetKey)) {
      batch.pausedByUserTakeover=true;this.onTakeover?.(batch.id,command);
    }
    return this.queue(async()=>{
      if(command.actor==='ai' && command.tier==='T3')return {blocked:true as const,reason:'CONFIRMATION_REQUIRED' as const};
      const active=this.activeAiBatch;
      if(command.actor==='ai' && active && command.batchId===active.id && active.pausedByUserTakeover)return {paused:true as const};
      if(command.tier==='T1' && !command.undo)throw new Error(tr('可撤销操作需要提供恢复方法。', "An undoable action needs a restore function."));
      const result=await command.do();
      if(command.tier==='T1') {
        const id=command.id||crypto.randomUUID();
        this.past.push({command,entry:{id,batchId:command.batchId||id,actor:command.actor,tier:command.tier,type:command.type,summary:command.summary,timestamp:Date.now(),undone:false}});
        this.past=this.past.slice(-50);this.future=[];
      }
      this.onExecuted?.(command);this.changed([command]);return {result};
    });
  }
  private async revert(items:Stored[]) {
    // Rebase later commands when undoing an older AI batch. A user's takeover
    // must survive undoLastAiBatch, even when it changed the same field.
    const selected=new Set(items.map(s=>s.entry.id));
    const first=this.past.findIndex(s=>selected.has(s.entry.id));
    const suffix=this.past.slice(first);
    const done:Stored[]=[];
    try {for(const s of [...suffix].reverse()){await s.command.undo!();done.push(s);}}
    catch(error){for(const s of done.reverse())await s.command.do();throw error;}
    const survivors=suffix.filter(s=>!selected.has(s.entry.id));
    const replayed:Stored[]=[];
    try {for(const s of survivors){await s.command.do();replayed.push(s);}}
    catch(error){for(const s of replayed.reverse())await s.command.undo!();for(const s of suffix)await s.command.do();throw error;}
    this.past=this.past.filter(s=>!selected.has(s.entry.id));
    // Replayed saves in the suffix can also acquire a new record ID.
    items.forEach(s=>s.entry.undone=true);this.future.push(items);this.changed(suffix.map(s=>s.command));
    return items.at(-1)?.entry.summary;
  }
  undo(){return this.queue(async()=>{const last=this.past.at(-1);if(!last)return;
    return this.revert(last.entry.actor==='ai'?this.past.filter(s=>s.entry.batchId===last.entry.batchId):[last]);});}
  undoBatch(batchId:string){return this.queue(async()=>{const items=this.past.filter(s=>s.entry.batchId===batchId);if(items.length)return this.revert(items);});}
  undoLastAiBatch(){const last=[...this.past].reverse().find(s=>s.entry.actor==='ai');return last?this.undoBatch(last.entry.batchId):Promise.resolve(undefined);}
  redo(){return this.queue(async()=>{
    const items=this.future.at(-1);if(!items)return;
    const done:Stored[]=[];
    try {for(const s of items){await s.command.do();done.push(s);}}
    catch(error){for(const s of done.reverse())await s.command.undo!();throw error;}
    this.future.pop();items.forEach(s=>s.entry.undone=false);this.past.push(...items);this.changed(items.map(s=>s.command));return items.at(-1)?.entry.summary;
  });}
}
export function bindUndoKeys(bus:CommandBus, notify:(text:string)=>void) {
  const handler=(e:KeyboardEvent)=>{
    if(!(e.ctrlKey||e.metaKey)||!['z','y'].includes(e.key.toLowerCase())||(e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable="true"]')))return;
    const redo=e.key.toLowerCase()==='y'||e.shiftKey;e.preventDefault();void (redo?bus.redo():bus.undo()).then(summary=>{if(summary)notify(`${redo?tr('已恢复', "Redone"):tr('已撤销', "Undone")}${tr('：',' · ')}${summary}`);}).catch(()=>notify(tr('暂时没能恢复，请重试。', "Couldn’t restore your changes. Try again.")));
  };
  window.addEventListener('keydown',handler);return ()=>window.removeEventListener('keydown',handler);
}
