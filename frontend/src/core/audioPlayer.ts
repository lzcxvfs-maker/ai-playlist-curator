import {tr} from './i18n';
import {useSyncExternalStore} from 'react';
import {api, type Track} from './api';
import {getAtmosphereState} from './themes';

export type QueueSource = 'daily'|'default'|'selection';
type Options = {startSeconds?:number;plainReason?:string;queueSource?:QueueSource};
type PlayerState = {track:Track|null;candidate:Track|null;startSeconds:number;plainReason:string;queueSource:QueueSource;currentTime:number;duration:number;playing:boolean;loading:boolean;error:string;volume:number;muted:boolean};
export type AudioSpectrum = {bass:number;mid:number;treble:number;overall:number;bins:Float32Array;active:boolean};
function readPreference(key:string) {try{return localStorage.getItem(key);}catch{return null;}}
const savedVolume=readPreference('player-volume');
const initialVolume=savedVolume?.trim()&&Number.isFinite(Number(savedVolume))?Math.max(0,Math.min(1,Number(savedVolume))):0.85;
const empty:PlayerState={track:null,candidate:null,startSeconds:0,plainReason:'',queueSource:'default',currentTime:0,duration:0,playing:false,loading:false,error:'',volume:initialVolume,muted:readPreference('player-muted')==='true'};
let state=empty, audio:HTMLAudioElement|null=null, generation=0, cleanupLoad:(()=>void)|undefined,loadController:AbortController|undefined;
let lastVolume=initialVolume>0?initialVolume:0.85;
let dailyQueue:Track[]=[],dailySkippedAny=false,dailyTriedIds=new Set<string>(),dailyQueueLocked=false;
let dailyLockMayContinuePlayback=false,mediaActivelyPlaying=false;
let audioCtx:AudioContext|null=null, analyser:AnalyserNode|null=null, rawFreqData:Uint8Array<ArrayBuffer>|null=null;
const SPECTRUM_BARS=72;
const spectrumBins=new Float32Array(SPECTRUM_BARS);
const listeners=new Set<()=>void>();
const update=(patch:Partial<PlayerState>)=>{state={...state,...patch};listeners.forEach(fn=>fn());};
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};};
export const getPlayerState=()=>state;
export const useAudioPlayer=()=>useSyncExternalStore(subscribe,()=>state);
export const coverUrl=(track:Pick<Track,'id'|'cover'>)=>track.cover?(track.cover.startsWith('http')||track.cover.startsWith('/')?track.cover:`/api/covers/${track.id}`):'';

function applyVolume(volume:number,muted:boolean) {
  if(volume>0)lastVolume=volume;
  if(audio){audio.volume=volume;audio.muted=muted;}
  try{localStorage.setItem('player-volume',String(volume));localStorage.setItem('player-muted',String(muted));}catch{/* Playback remains usable when storage is unavailable. */}
  update({volume,muted});
}
export function setVolume(next:number) {
  if(Number.isNaN(next))return;
  const volume=Math.max(0,Math.min(1,next));
  applyVolume(volume,volume===0);
}
export function setMuted(muted:boolean) {
  if(muted)applyVolume(state.volume,true);
  else applyVolume(state.volume>0?state.volume:lastVolume||0.85,false);
}
export function toggleMute() {
  if(state.muted||state.volume===0)applyVolume(state.volume>0?state.volume:lastVolume||0.85,false);
  else applyVolume(state.volume,true);
}

export async function extractAmbientColor(url:string):Promise<string> {
  const fallback='color-mix(in srgb, var(--accent-positive) 5%, transparent)';
  if(!url)return fallback;
  return new Promise(resolve=>{
    const img=new Image();img.crossOrigin='anonymous';
    const timer=setTimeout(()=>resolve(fallback),3000);
    img.onerror=()=>{clearTimeout(timer);resolve(fallback);};
    img.onload=()=>{clearTimeout(timer);try{
      const canvas=document.createElement('canvas');canvas.width=8;canvas.height=8;
      const context=canvas.getContext('2d');if(!context){resolve(fallback);return;}
      context.drawImage(img,0,0,8,8);const pixels=context.getImageData(0,0,8,8).data;
      let r=0,g=0,b=0;for(let i=0;i<pixels.length;i+=4){r+=pixels[i];g+=pixels[i+1];b+=pixels[i+2];}
      resolve(`rgba(${Math.round(r/64)}, ${Math.round(g/64)}, ${Math.round(b/64)}, 0.05)`);
    }catch{resolve(fallback);}};
    img.src=url;
  });
}
function ensureAnalyser(element:HTMLAudioElement) {
  if(analyser){
    if(audioCtx&&audioCtx.state==='suspended')void audioCtx.resume().catch(()=>{});
    return;
  }
  const Ctor=window.AudioContext||(window as unknown as {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
  if(!Ctor)return;
  try{
    const ctx=new Ctor();
    const src=ctx.createMediaElementSource(element);
    const node=ctx.createAnalyser();
    node.fftSize=1024;
    node.smoothingTimeConstant=0.72;
    src.connect(node);
    node.connect(ctx.destination);
    audioCtx=ctx;
    analyser=node;
    rawFreqData=new Uint8Array(new ArrayBuffer(node.frequencyBinCount));
    if(ctx.state==='suspended')void ctx.resume().catch(()=>{});
  }catch{
    // Headless or restricted audio contexts still play cleanly via waveform fallback.
  }
}

export function getAudioSpectrum():AudioSpectrum {
  if(!state.playing||!state.track){
    for(let i=0;i<spectrumBins.length;i++)spectrumBins[i]*=0.84;
    return {bass:0,mid:0,treble:0,overall:0,bins:spectrumBins,active:false};
  }
  if(analyser&&rawFreqData){
    analyser.getByteFrequencyData(rawFreqData);
    let maxVal=0;
    for(let i=0;i<rawFreqData.length;i++)if(rawFreqData[i]>maxVal)maxVal=rawFreqData[i];
    if(maxVal>2){
      const count=spectrumBins.length;
      const sampleRate=audioCtx?.sampleRate||44100;
      const binHz=sampleRate/analyser.fftSize;
      const minHz=45;
      const maxHz=Math.min(10000,sampleRate*0.45);
      const logRatio=maxHz/minHz;
      const maxBin=rawFreqData.length-1;
      let bass=0,mid=0,treble=0;
      for(let i=0;i<count;i++){
        const fLow=minHz*Math.pow(logRatio,i/count);
        const fHigh=minHz*Math.pow(logRatio,(i+1)/count);
        const b0=Math.max(1,Math.min(maxBin,Math.floor(fLow/binHz)));
        const b1=Math.max(b0,Math.min(maxBin,Math.ceil(fHigh/binHz)));
        let sum=0;
        let peak=0;
        for(let b=b0;b<=b1;b++){
          const v=rawFreqData[b]/255;
          sum+=v;
          if(v>peak)peak=v;
        }
        const avg=sum/(b1-b0+1);
        // Gentle perceptual tilt for vocals/highs without drowning bass dynamics
        const tilt=0.92+0.34*(i/(count-1));
        const norm=Math.min(1,(avg*0.58+peak*0.42)*tilt);
        spectrumBins[i]=spectrumBins[i]*0.30+norm*0.70;
        if(i<18)bass+=spectrumBins[i];
        else if(i<48)mid+=spectrumBins[i];
        else treble+=spectrumBins[i];
      }
      bass/=18;mid/=30;treble/=24;
      return {bass,mid,treble,overall:bass*0.45+mid*0.37+treble*0.18,bins:spectrumBins,active:true};
    }
  }
  // Honest fallback using the track's real 160-bin waveform slice + measured BPM when Web Audio yields silence.
  const wf=state.track.analysis?.waveform;
  const total=state.duration||state.track.duration||1;
  const t=audio&&Number.isFinite(audio.currentTime)?audio.currentTime:state.currentTime;
  const bpm=state.track.analysis?.tempo_bpm||104;
  const beatPhase=(t*bpm/60)*Math.PI*2;
  const beatPulse=0.5+0.5*Math.pow(Math.max(0,Math.cos(beatPhase)),3);
  const centerIdx=wf?.length?Math.min(wf.length-1,Math.max(0,Math.floor((t/total)*wf.length))):0;
  const localAmp=wf?.length?Math.max(0.12,Math.min(1,wf[centerIdx])):0.45;
  let bass=0,mid=0,treble=0;
  for(let i=0;i<spectrumBins.length;i++){
    const frac=i/spectrumBins.length;
    const neighbor=wf?.length?wf[Math.min(wf.length-1,Math.max(0,centerIdx+Math.round((frac-0.5)*16)))]:localAmp;
    const shape=Math.max(0.06,Math.min(1,neighbor*(0.45+0.55*(1-frac*0.5))*(0.70+0.30*Math.sin(beatPhase*(1+frac*2.2)+i*0.42))));
    spectrumBins[i]=spectrumBins[i]*0.42+shape*0.58;
    if(i<18)bass+=spectrumBins[i];
    else if(i<48)mid+=spectrumBins[i];
    else treble+=spectrumBins[i];
  }
  bass=(bass/18)*(0.75+0.25*beatPulse);mid/=30;treble/=24;
  return {bass,mid,treble,overall:bass*0.45+mid*0.37+treble*0.18,bins:spectrumBins,active:true};
}

function enforceDailyLockOnElement(element:HTMLAudioElement):boolean {
  if(dailyQueueLocked&&state.queueSource==='daily'&&!dailyLockMayContinuePlayback){
    mediaActivelyPlaying=false;
    if(!element.paused)element.pause();
    update({playing:false,loading:false});
    return true;
  }
  return false;
}
function getAudio() {
  if(audio)return audio;
  const element=document.createElement('audio');audio=element;element.crossOrigin='anonymous';element.volume=state.volume;element.muted=state.muted;element.preload='metadata';element.dataset.testid='audio-player';element.hidden=true;document.body.appendChild(element);
  element.addEventListener('timeupdate',()=>update({currentTime:element.currentTime}));
  element.addEventListener('durationchange',()=>{if(Number.isFinite(element.duration))update({duration:element.duration});});
  element.addEventListener('play',()=>{if(enforceDailyLockOnElement(element))return;ensureAnalyser(element);if(audioCtx&&audioCtx.state==='suspended')void audioCtx.resume().catch(()=>{});});
  element.addEventListener('playing',()=>{if(enforceDailyLockOnElement(element))return;mediaActivelyPlaying=true;update({playing:true,loading:false,error:''});});
  element.addEventListener('pause',()=>{mediaActivelyPlaying=false;dailyLockMayContinuePlayback=false;if(enforceDailyLockOnElement(element))return;update({playing:false});});
  element.addEventListener('waiting',()=>{mediaActivelyPlaying=false;dailyLockMayContinuePlayback=false;enforceDailyLockOnElement(element);});
  element.addEventListener('stalled',()=>{if(element.readyState<3){mediaActivelyPlaying=false;dailyLockMayContinuePlayback=false;enforceDailyLockOnElement(element);}});
  element.addEventListener('emptied',()=>{mediaActivelyPlaying=false;dailyLockMayContinuePlayback=false;enforceDailyLockOnElement(element);});
  element.addEventListener('ended',()=>{mediaActivelyPlaying=false;dailyLockMayContinuePlayback=false;const endedId=state.track?.id;update({playing:false});if(endedId)window.dispatchEvent(new CustomEvent('player-track-ended',{detail:{trackId:endedId}}));});
  element.addEventListener('error',()=>{mediaActivelyPlaying=false;dailyLockMayContinuePlayback=false;if(state.track&&element.getAttribute('src'))update({loading:false,playing:false,error:tr('这首歌暂时无法播放，可以试试下一首。', "This track is unavailable. Try the next one.")});});
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.code!=='Space'||event.repeat||event.ctrlKey||event.metaKey||event.altKey||!state.track)return;
    const target=event.target as HTMLElement|null;
    if(target?.closest('input,textarea,button,select,a,summary,[contenteditable="true"],[role="button"],[role="slider"]')||document.querySelector('dialog[open]'))return;
    event.preventDefault();void togglePlayback();
  });
  return element;
}
function isDailyTrackEligible(track:Track):boolean {
  return !track.error&&(track.source!=='local'||track.playable);
}
export function setDailyPlaybackQueue(tracks:Track[],options?:{bindIfCurrentInQueue?:boolean}) {
  dailyQueue=tracks.filter(isDailyTrackEligible);
  if(!dailyQueue.length){
    dailySkippedAny=false;
    dailyTriedIds.clear();
    return;
  }
  if(options?.bindIfCurrentInQueue&&state.track&&dailyQueue.some(item=>item.id===state.track!.id)){
    if(state.queueSource!=='daily'){
      dailySkippedAny=false;
      dailyTriedIds=new Set([state.track.id]);
      update({queueSource:'daily'});
    }
  }
}
export function setDailyQueueLocked(locked:boolean) {
  dailyQueueLocked=locked;
  if(!locked){
    dailyLockMayContinuePlayback=false;
    return;
  }
  const canContinue=Boolean(mediaActivelyPlaying&&audio&&!audio.paused&&!audio.ended&&audio.readyState>=3&&!audio.seeking);
  dailyLockMayContinuePlayback=canContinue;
  if(state.queueSource==='daily'&&!canContinue&&audio){
    mediaActivelyPlaying=false;
    if(!audio.paused)audio.pause();
    update({playing:false,loading:false});
  }
}
export function clearDailyPlaybackQueue() {
  dailyQueue=[];
  dailySkippedAny=false;
  dailyTriedIds.clear();
}
export function removeTrackFromDailyQueue(trackId:string) {
  if(!dailyQueue.length)return;
  const next=dailyQueue.filter(item=>item.id!==trackId);
  if(next.length===dailyQueue.length)return;
  dailyQueue=next;
  if(!dailyQueue.length){
    dailySkippedAny=false;
    dailyTriedIds.clear();
  }
}
async function loadTrack(track:Track,start:number) {
  mediaActivelyPlaying=false;dailyLockMayContinuePlayback=false;
  const version=++generation,element=getAudio();loadController?.abort();cleanupLoad?.();element.pause();element.removeAttribute('src');
  const controller=new AbortController();loadController=controller;
  let timedOut=false;
  const deadline=setTimeout(()=>{if(version===generation){timedOut=true;controller.abort();cleanupLoad?.();element.pause();}},20000);
  update({track,startSeconds:Math.max(0,start),currentTime:Math.max(0,start),duration:track.duration||0,playing:false,loading:true,error:''});
  void extractAmbientColor(coverUrl(track)).then(color=>{
    const atmo=getAtmosphereState();
    if(version===generation&&atmo.autoAtmosphere&&!atmo.customImage)document.documentElement.style.setProperty('--ambient-tint',color);
  });
  try{
    if(!track.playable&&track.source!=='local'){await api(`/tracks/${track.id}/prepare`,{},'POST',controller.signal);if(version!==generation||(controller.signal.aborted&&!timedOut))return;if(timedOut)throw new Error('timeout');track={...track,playable:true,error:null};update({track,candidate:track});window.dispatchEvent(new CustomEvent('track-prepared',{detail:track}));}
    if(version!==generation||(controller.signal.aborted&&!timedOut))return;
    if(timedOut)throw new Error('timeout');
    await new Promise<void>((resolve,reject)=>{
      const clean=()=>{clearTimeout(timeout);element.removeEventListener('loadedmetadata',ready);element.removeEventListener('error',failed);cleanupLoad=undefined;};
      const ready=()=>{clean();if(start>0&&Number.isFinite(element.duration)&&Number.isFinite(start))element.currentTime=Math.max(0,Math.min(start,Math.max(0,element.duration-.1)));resolve();};
      const failed=()=>{clean();reject(new Error('audio'));};
      const timeout=setTimeout(failed,20000);
      cleanupLoad=()=>{clean();resolve();};
      element.addEventListener('loadedmetadata',ready,{once:true});element.addEventListener('error',failed,{once:true});
      element.src=`/api/tracks/${encodeURIComponent(track.id)}/audio`;element.load();
    });
    if(version!==generation||(controller.signal.aborted&&!timedOut))return;
    if(timedOut)throw new Error('timeout');
    if(dailyQueueLocked&&state.queueSource==='daily'){update({loading:false,playing:false});return;}
    ensureAnalyser(element);
    await Promise.race([element.play(),new Promise<void>((_,reject)=>controller.signal.addEventListener('abort',()=>reject(new Error(timedOut?'timeout':'cancelled')),{once:true}))]);
    if(version!==generation||(controller.signal.aborted&&!timedOut))return;
    if(dailyQueueLocked&&state.queueSource==='daily'&&!dailyLockMayContinuePlayback){if(!element.paused)element.pause();update({playing:false,loading:false});return;}
    if(!controller.signal.aborted){
      dailySkippedAny=false;
      dailyTriedIds=new Set([track.id]);
    }
  }catch(err){
    const userAborted=controller.signal.aborted&&!timedOut;
    if(version===generation&&!userAborted){
      if(dailyQueueLocked&&state.queueSource==='daily'&&!dailyLockMayContinuePlayback){if(!element.paused)element.pause();update({playing:false,loading:false});return;}
      const isAutoplayBlocked=err instanceof DOMException&&err.name==='NotAllowedError';
      if(!isAutoplayBlocked&&!dailyQueueLocked&&state.queueSource==='daily'&&dailyQueue.length>0){
        dailyTriedIds.add(track.id);
        const curIdx=dailyQueue.findIndex(item=>item.id===track.id);
        const searchPool=curIdx>=0?dailyQueue.slice(curIdx+1):dailyQueue;
        const nextTrack=searchPool.find(item=>!dailyTriedIds.has(item.id)&&isDailyTrackEligible(item));
        if(nextTrack){
          dailySkippedAny=true;
          dailyTriedIds.add(nextTrack.id);
          window.dispatchEvent(new CustomEvent('player-daily-skipped',{detail:{skipped:track,next:nextTrack}}));
          update({candidate:nextTrack,plainReason:'',queueSource:'daily'});
          void loadTrack(nextTrack,0);
          return;
        }
        if(dailySkippedAny){
          const exhaustedMsg=tr('当前日推队列中其余曲目均暂不可播，已停止连播。', "No other tracks in Daily Picks are playable. Playback stopped.");
          update({loading:false,playing:false,error:exhaustedMsg});
          window.dispatchEvent(new CustomEvent('player-daily-exhausted',{detail:{lastTrack:track,message:exhaustedMsg}}));
          return;
        }
      }
      const errMsg=timedOut?tr('试听准备时间有些长，请重试或换一首歌。', "The preview is taking too long. Retry or choose another track."):!track.playable&&track.source!=='local'?tr('这首歌受平台权限限制，无法完整播放。', "NetEase restricts full playback of this track."):tr('这首歌暂时无法播放，可以试试下一首。', "This track is unavailable. Try the next one.");
      update({loading:false,playing:false,error:errMsg});
    }
  }
  finally{clearTimeout(deadline);}
}
export async function playTrack(track:Track,next:Options={}) {
  if(dailyQueueLocked&&next.queueSource==='daily')return;
  // Synchronously initialize & unlock AudioContext during the user gesture before any await.
  ensureAnalyser(getAudio());
  dailySkippedAny=false;
  dailyTriedIds=new Set([track.id]);
  update({
    candidate:track,
    plainReason:next.plainReason||'',
    queueSource:next.queueSource||'default',
  });
  await loadTrack(track,next.startSeconds?Math.max(0,next.startSeconds):0);
}
export async function playTrackAt(track:Track,startSeconds:number,next:Options={}) {
  if(dailyQueueLocked&&next.queueSource==='daily')return;
  if(dailyQueueLocked&&state.queueSource==='daily'&&state.track?.id===track.id&&audio?.paused)return;
  // Synchronously initialize & unlock AudioContext during the user gesture before any await.
  ensureAnalyser(getAudio());
  const start=Math.max(0,startSeconds);
  if(state.track?.id===track.id&&audio&&audio.readyState>=1){
    const patch:Partial<PlayerState>={};
    if(track.analysis?.waveform?.length&&!state.track.analysis?.waveform?.length){
      patch.track=track;
      patch.candidate=track;
    }
    if(next.queueSource&&next.queueSource!==state.queueSource){
      patch.queueSource=next.queueSource;
    }
    if(Object.keys(patch).length)update(patch);
    seek(start);
    if(audio.paused)await togglePlayback();
    return;
  }
  dailySkippedAny=false;
  dailyTriedIds=new Set([track.id]);
  update({
    candidate:track,
    plainReason:next.plainReason||'',
    queueSource:next.queueSource||'default',
  });
  await loadTrack(track,start);
}
export function syncPlayerTracks(tracks:Track[]) {
  const byId=new Map(tracks.map(item=>[item.id,item]));
  if(dailyQueue.length){
    dailyQueue=dailyQueue.map(item=>byId.get(item.id)).filter((item):item is Track=>!!item&&isDailyTrackEligible(item));
    if(!dailyQueue.length){
      dailySkippedAny=false;
      dailyTriedIds.clear();
    }
  }
  if(!state.track&&!state.candidate)return;
  const patch:Partial<PlayerState>={};
  const nextTrack=state.track?byId.get(state.track.id):undefined;
  if(nextTrack&&state.track&&(
    nextTrack.analysis?.waveform?.length!==state.track.analysis?.waveform?.length||
    nextTrack.analysis?.model!==state.track.analysis?.model||
    nextTrack.cover!==state.track.cover||
    nextTrack.playable!==state.track.playable||
    (!state.track.analysis&&nextTrack.analysis)
  )){
    patch.track=nextTrack;
    if(!state.duration&&nextTrack.duration>0)patch.duration=nextTrack.duration;
  }
  const nextCandidate=state.candidate?byId.get(state.candidate.id):undefined;
  if(nextCandidate&&state.candidate&&patch.track&&nextCandidate.id===patch.track.id){
    patch.candidate=nextCandidate;
  }
  if(Object.keys(patch).length)update(patch);
}
export function pausePlayback() {
  mediaActivelyPlaying=false;
  dailyLockMayContinuePlayback=false;
  if(!state.track)return;
  if(audio&&!audio.paused)audio.pause();
  // HTMLMediaElement.paused changes immediately, before the queued pause event.
  if(!audio||audio.paused)update({playing:false});
}
export function canResumeCurrentTrack():boolean {
  return Boolean(state.track&&!state.error&&audio&&audio.readyState>=1&&audio.getAttribute('src'));
}
async function startPlayback(element:HTMLAudioElement) {
  mediaActivelyPlaying=false;
  dailyLockMayContinuePlayback=false;
  if(enforceDailyLockOnElement(element))return;
  ensureAnalyser(element);
  try{
    await element.play();
    if(dailyQueueLocked&&state.queueSource==='daily'&&!dailyLockMayContinuePlayback){
      mediaActivelyPlaying=false;
      if(!element.paused)element.pause();
      update({playing:false,loading:false});
    }
  }catch{
    if(dailyQueueLocked&&state.queueSource==='daily'){update({playing:false,loading:false});return;}
    update({loading:false,error:tr('暂时无法继续播放，请重试。', "Couldn’t resume playback. Please try again.")});
  }
}
export async function resumePlayback() {
  const element=getAudio();if(!state.track||!element.paused)return;
  if(dailyQueueLocked&&state.queueSource==='daily')return;
  if(state.error||!element.getAttribute('src')){await retryPlayback();return;}
  await startPlayback(element);
}
export async function togglePlayback() {
  const element=getAudio();if(!state.track)return;
  if(!element.paused){pausePlayback();return;}
  if(dailyQueueLocked&&state.queueSource==='daily')return;
  if(state.error||!element.getAttribute('src')){await retryPlayback();return;}
  await startPlayback(element);
}
export function seek(seconds:number) {if(audio&&audio.readyState>=1){audio.currentTime=Math.max(0,Math.min(seconds,state.duration));update({currentTime:audio.currentTime});}}
export async function retryPlayback(){if(!state.track||(dailyQueueLocked&&state.queueSource==='daily'))return;await loadTrack(state.track,state.startSeconds);}
export function stopPlayerForTrack(id:string){removeTrackFromDailyQueue(id);if([state.track,state.candidate].some(track=>track?.id===id))closePlayer();}
export function closePlayer(){mediaActivelyPlaying=false;dailyLockMayContinuePlayback=false;generation++;loadController?.abort();cleanupLoad?.();dailyQueue=[];dailySkippedAny=false;dailyTriedIds.clear();audio?.pause();audio?.removeAttribute('src');update({...empty,volume:state.volume,muted:state.muted});audio?.load();if(!getAtmosphereState().customImage)document.documentElement.style.removeProperty('--ambient-tint');}
