import type {Track,Scores} from './api';
// An uncached cloud song can be prepared; transient account/network failures can retry.
export function isRestrictedTrack(track:Track,scores:Scores|null=null):boolean {
  const permanent=/(?:仅试听|试听片段|版权|地区限制|VIP|会员专享|无播放权|未授权|preview only|preview clip|copyright|regional restriction|not licensed|playback rights|not authorized)/i.test(track.error||'');
  return permanent||(track.source==='local'&&!track.playable)||!!scores?.restricted.some(item=>item.track_id===track.id&&['trial_only','no_permission'].includes(item.reason_code));
}
export function needsAudioAnalysis(track:Track,scores:Scores|null):boolean {
  if(isRestrictedTrack(track,scores))return false;
  // Uniform legacy caches may be read-only scored. The server marks mixed or invalid caches missing.
  const missing=!!scores?.missing_ids.includes(track.id)||!!scores?.missing_reference_ids.includes(track.id);
  return !track.analysis||missing;
}
