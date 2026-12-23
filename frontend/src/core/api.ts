import {isEnglish, locale, tr} from './i18n';
export {initialCriteria, duration} from '../api';
export type {Track, CompactTrack, Account, Job, SegmentPoint, FilterMode, ResultComponents, TrackTier, TierCounts} from '../api';
import type {Criteria as BaseCriteria, Standard as BaseStandard, Playlist as BasePlaylist, Result, Track, CompactTrack, Account, TrackTier, TierCounts} from '../api';
import type {BuiltinThemeId, ThemeId, ThemePreset} from './themes';
export type {BuiltinThemeId, ThemeId, ThemePreset};
export type Criteria = BaseCriteria & {axes?:Record<string,number>;positive_weights?:Record<string,number>;negative_weights?:Record<string,number>};
export type Standard = Omit<BaseStandard,'payload'> & {payload:Criteria};
export type Playlist = Omit<BasePlaylist,'criteria'> & {criteria:Criteria};
export type InterpretResult={patch:Partial<Criteria>;axes:Record<string,number>;changed_axes?:Record<string,number>;explanation?:string;changes?:{field:string;label:string;before:string|number;after:string|number}[];scene_defaults?:string[]};
export type NeteasePlaylist={id:number|string;name:string;trackCount?:number;coverImgUrl?:string;subscribed?:boolean;creator?:{nickname?:string;userId?:number}};
import type {Page} from './navigation';
export type {WorkspaceTab} from './navigation';
export type AgentAction={id?:string;type:string;status:string;error?:string;arguments:Record<string,any>;data?:Record<string,any>;detail?:string;summary?:string;label?:string;jump_tab?:Page;playlists?:NeteasePlaylist[]};
export type AnalysisSettings={auto_analyze_enabled:boolean;auto_analyze_local_limit:number;auto_analyze_netease_limit:number};
export type BackgroundAnalysis={enabled:boolean;status:'idle'|'running'|'paused';queued:number;completed:number;total:number;current_title:string;local_limit:number;netease_limit:number};
export type QrState={key:string;qrimg?:string;qrurl?:string;code?:number;message?:string};
export type SearchSong={id?:string;platform_id:string;title:string;artist:string;album:string;cover:string;duration:number;fee?:number;playable?:boolean;playability_hint?:string};
export type ImportResult={tracks:Track[];total?:number;truncated?:boolean;sampled?:boolean};
export type ModelSettings={configured:boolean;has_key:boolean;base_url:string;model:string;mode:'model'|'local'};
export type AppliedPreset = {kind:'recipe'|'theme';name:string;summary?:string};
export type PlanStep = {applied_preset?:AppliedPreset;id:string;label:string;action_type:string;target_key:string;jump_tab?:Page;receipt?:string;job_id?:string;saved_id?:string;status:'pending'|'running'|'completed'|'paused'|'awaiting_confirmation'|'failed'|'cancelled'};
export type EntityLink = {label:string;entity_id:string;kind:string};
export type ConfirmationCard = {kind:'netease_login'|'publish_playlist'|'delete_confirm';title:string;summary:string;resolved?:boolean;local_saved_id?:string;retry_message?:string;playlist_name?:string;include_positive_references?:boolean;resource_type?:'track'|'playlist'|'criteria';resource_id?:string;resource_name?:string};
export type Message = {id:string;role:'user'|'assistant';content:string;created:number;suggestions:string[];images?:string[];batch_id?:string;plan_steps?:PlanStep[];confirmation_card?:ConfirmationCard|null;entities?:EntityLink[];thinking?:string;actions?:AgentAction[];playlists?:NeteasePlaylist[]};
export const formatMinutes=(seconds:number)=>seconds<=0?0:Math.max(1,Math.round(seconds/60));
export type Overrides = {pinned_ids:string[];excluded_ids:string[]};
export type LibraryFolder = {id:string;name:string;kind:'playlist'|'likes'|'local'|'custom';track_ids:string[]};
export type Payload = {result_owner?:string;opened_playlist_id?:string;library_folders?:LibraryFolder[];loose_track_ids?:string[];library_view?:'folders'|'flat';scope_ids:string[];criteria:Criteria;positive_weights:Record<string,number>;negative_weights:Record<string,number>;axes:Record<string,number>;theme_id?:ThemeId;auto_atmosphere?:boolean;cutoff_score:number;cutoff_count:number|null;overrides:Overrides;last_job_id:string;stage:'welcome'|'workspace';messages:Message[];version:number};
export type Session = {id:string;name:string;payload:Payload;created:number;updated:number};
export type Scored = Result & {tier?:TrackTier;included:boolean;override_state:'pinned'|'excluded'|'none';plain_reason:string;plain_details:string[];best_segment_start:number;best_ref_track_id:string|null;best_ref_segment_start:number;segment_fallback:boolean};
export type Restricted = {track_id:string;title:string;artist:string;message:string;reason_code:string;can_match_local:boolean};
export type Scores = {stale_ids?:string[];mixed_versions?:boolean;current_model_version?:string;results:Scored[];restricted:Restricted[];missing_ids:string[];missing_reference_ids:string[];elapsed_ms:number;cutoff_count:number|null;cutoff_score:number;borderline_margin?:number;tier_counts?:TierCounts;included_duration_seconds:number;counts:Record<string,number>};
export class ApiError extends Error {
  constructor(message:string, public status:number, public isConnectionError:boolean) {
    super(message);
    this.name='ApiError';
  }
}
export async function api<T>(path:string, body?:unknown, method?:string, signal?:AbortSignal):Promise<T> {
  let response:Response;
  try {
    response = await fetch('/api'+path, {method:method || (body===undefined?'GET':'POST'), signal,
      headers:{'Accept-Language':locale, ...(body===undefined || body instanceof FormData ? {} : {'Content-Type':'application/json'})},
      body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
  } catch(e) {
    if (e instanceof Error && e.name==='AbortError') throw e;
    throw new ApiError(tr('暂时连不上本地服务，请稍后重试。', "Couldn’t reach the local service. Try again shortly."),0,true);
  }
  if(!response.ok) {
    let detail='';
    try {const data=await response.json();if(typeof data.detail==='string')detail=data.detail.trim();else if(Array.isArray(data.detail))detail=data.detail.map((item:{msg?:string})=>item.msg||'').join(tr('；', '. '));}catch{/* Fall back to the status below. */}
    if(/Traceback|\bat .+\(.+:\d+|Bearer\s|sk-[a-z0-9]|(?:api[_ -]?key|authorization|password)\s*[:=]/i.test(detail))detail='';
    const fallback=response.status===401?tr('请先在设置中扫码连接网易云。', "Scan the QR code in Settings to connect NetEase first."):response.status===403?tr('当前账号暂时不能完成这项操作，请检查连接。', "Check your NetEase connection and account permissions."):response.status===409?tr('这项内容正在处理或已有关联，请稍后查看。', "This item is busy or already linked. Check back shortly."):response.status===404?tr('这项内容已不存在，请刷新后重试。', "This item no longer exists. Refresh and try again."):response.status===422?tr('这次内容还不能处理，请检查选择后重试。', "Check your selection and try again."):tr('暂时没能完成，请稍后重试。', "Something went wrong. Please try again.");
    throw new ApiError(detail?friendly(detail.slice(0,500)):fallback,response.status,[502,503,504].includes(response.status));
  }
  return response.json();
}

// Model prose is untrusted UI text. Keep explanations approachable even with an older server/model.
export function friendly(text:string):string {
  // The Chinese jargon filter matches parts of ordinary English words and
  // would turn actionable labels like "API key" into "audio details".
  if (isEnglish) return text;
  const titles:string[]=[];const protectedText=text.replace(/《[^》]*》|「[^」]*」|“[^”]*”|"[^"\n]*"/g,value=>{titles.push(value);return `\uE000${titles.length-1}\uE001`;});
  return protectedText.replace(/听序(?: Agent)?|拾音/g,'TuneSeek').replace(/\b[a-z]+(?:_[a-z0-9]+)+\b|Cookie|Session|Scope|Command Bus|ProfileVersion|余弦相似度|余弦|质心|Top-3|margin|dBFS|Hz|BPM(?: 区间)?|FLIP|DPAPI|xeapi|Base URL|base64|Data URL|Vision|SVG|Token|GPU|VRAM|API|ReAct|JSON|HTTP|LLM|\bKey\b|动态范围|频谱重心/gi,'听感信息').replace(/\uE000(\d+)\uE001/g,(_,index)=>titles[Number(index)]);
}

export const modelApi={
  settings:(signal?:AbortSignal)=>api<ModelSettings>('/agent/config',undefined,undefined,signal),
  save:(settings:{base_url:string;model:string;api_key:string})=>api<ModelSettings>('/agent/config',settings),
  clear:()=>api<ModelSettings>('/agent/config',undefined,'DELETE'),
  test:(signal?:AbortSignal)=>api<{ok:boolean}>('/agent/test',{},undefined,signal),
};

export const musicApi={
  interpret:(criteria:Criteria)=>api<InterpretResult>('/interpret',criteria),
  search:(q:string,signal?:AbortSignal,limit?:number)=>api<{songs:SearchSong[];total:number}>(`/netease/search?q=${encodeURIComponent(q)}${limit?`&limit=${limit}`:''}`,undefined,undefined,signal),
  qr:(signal?:AbortSignal)=>api<QrState>('/netease/qr',{},undefined,signal),
  qrCheck:(key:string,signal?:AbortSignal)=>api<Pick<QrState,'code'|'message'>>(`/netease/qr/${encodeURIComponent(key)}`,undefined,undefined,signal),
  account:(signal?:AbortSignal)=>api<Account>('/netease/account',undefined,undefined,signal),
  playlists:(signal?:AbortSignal)=>api<{playlists:NeteasePlaylist[];more:boolean}>('/netease/playlists',undefined,undefined,signal),
  playlistPreview:(id:string|number,signal?:AbortSignal)=>api<{playlist_id:string;songs:SearchSong[]}>(`/netease/playlists/${encodeURIComponent(id)}/preview?limit=5`,undefined,undefined,signal),
  playlistTracks:(id:string|number,limit=5,signal?:AbortSignal)=>api<{playlist_id:string;songs:SearchSong[]}>(`/netease/playlists/${encodeURIComponent(id)}/tracks?limit=${limit}`,undefined,undefined,signal),
  importSongs:(ids:string[])=>api<ImportResult>('/netease/import',{ids}),
  importPlaylist:(id:string|number,sampleCount?:number)=>api<ImportResult>(`/netease/playlists/${id}/import${sampleCount?`?sample_count=${encodeURIComponent(sampleCount)}`:''}`,{}),
  importLikes:(sampleCount?:number)=>api<ImportResult>(`/netease/likes/import${sampleCount?`?sample_count=${encodeURIComponent(sampleCount)}`:''}`,{}),
  link:(id:string,platform_id:string|null)=>api<{linked:SearchSong|null}>(`/tracks/${id}/link`,{platform_id},'PATCH'),
};
export const analysisApi={
  settings:()=>api<AnalysisSettings>('/settings/analysis'),
  saveSettings:(settings:Partial<AnalysisSettings>)=>api<AnalysisSettings>('/settings/analysis',settings,'PUT'),
  background:()=>api<BackgroundAnalysis>('/analyze/background'),
  enqueue:(track_ids:string[])=>api<{accepted:boolean;reason?:string;uncached_count?:number}>('/analyze/background',{track_ids}),
  pause:()=>api<BackgroundAnalysis>('/analyze/background/pause',{}),
  resume:()=>api<BackgroundAnalysis>('/analyze/background/resume',{}),
};
export const snapshotCriteria=(p:Payload):Criteria=>({...p.criteria,axes:p.axes,positive_weights:p.positive_weights,negative_weights:p.negative_weights});

export const cutoffFromStrictness = (strictness: number) => Math.round((35 + strictness * 0.4) * 10) / 10;
export const strictnessFromCutoff = (score: number) => Math.round(Math.max(0, Math.min(100, (score - 35) / 0.4)));

export function computeEffectiveCutoff(results: Scored[], count: number | null | undefined, fallback: number, margin = 5) {
  if (count == null) return fallback;
  if (count <= 0) return (results[0]?.score ?? 100) + margin + 0.1;
  if (count >= results.length) return (results.at(-1)?.score ?? 0) - margin - 0.1;
  return (results[count - 1].score + results[count].score) / 2;
}

export function countCutoffPatch(payload: Payload, count: number, scores: Scores | null): Partial<Payload> {
  if (!scores?.results.length) return {cutoff_count: count};
  const boundary = computeEffectiveCutoff(scores.results, count, payload.cutoff_score, scores.borderline_margin);
  const strictness = strictnessFromCutoff(boundary);
  return {criteria: {...payload.criteria, strictness}, cutoff_score: cutoffFromStrictness(strictness), cutoff_count: count};
}

export type AtmosphereMaterial = {
  blur: number;        // 0..48 (px, 雾面柔焦)
  brightness: number;  // 0.30..1.35 (画面明暗)
  saturate: number;    // 0.40..1.80 (色彩浓郁度)
  opacity: number;     // 0.00..1.00 (背景显露度)
  grain: number;       // 0.00..0.12 (胶片颗粒感)
};

export type CustomThemeCreateInput = {
  name: string;
  tagline?: string;
  alt_taglines?: string[];
  base_theme_id?: BuiltinThemeId;
  accent_rgb?: string;
  image?: string;
  auto_atmosphere?: boolean;
  session_id?: string;
  criteria?: Record<string, unknown>;
  axes?: Record<string, number>;
  positive_track_ids?: string[];
  negative_track_ids?: string[];
  positive_weights?: Record<string, number>;
  negative_weights?: Record<string, number>;
  cutoff_score?: number;
  theme_song_track_id?: string | null;
  atmosphere_material?: AtmosphereMaterial | null;
};

export type CustomThemePatchInput = {
  name?: string;
  tagline?: string;
  alt_taglines?: string[];
  base_theme_id?: BuiltinThemeId;
  accent_rgb?: string;
  image?: string | null;
  auto_atmosphere?: boolean;
  criteria?: Record<string, unknown>;
  axes?: Record<string, number>;
  positive_track_ids?: string[];
  negative_track_ids?: string[];
  positive_weights?: Record<string, number>;
  negative_weights?: Record<string, number>;
  cutoff_score?: number;
  theme_song_track_id?: string | null;
  atmosphere_material?: AtmosphereMaterial | null;
};

export type DailyPlaybackMode = 'daily_all' | 'daily_matched' | 'theme_song' | 'pending' | 'empty';

export type DailyAutoAnalyzeSkippedReason = 'auto_analyze_disabled' | 'limit_exceeded' | 'concurrency_limit';

export type DailyMatchedThemeBadge = {
  id: string;
  name: string;
  is_custom: boolean;
  base_theme_id: BuiltinThemeId;
};

export type DailyRecommendationItem = {
  track: CompactTrack;
  track_id: string;
  reason: string;
  score: number | null;
  tier: TrackTier | null;
  plain_reason: string;
  analyzed: boolean;
  unavailable: boolean;
  playable: boolean;
  matched_themes?: DailyMatchedThemeBadge[];
};

export type DailyRecommendationsResponse = {
  date: string;
  today?: string;
  is_stale_date?: boolean;
  synced: boolean;
  has_cached_data?: boolean;
  sync_ok?: boolean;
  refresh_succeeded?: boolean;
  auto_analyze_skipped_reason?: DailyAutoAnalyzeSkippedReason;
  fetched_at: string | null;
  netease_logged_in: boolean;
  theme_id: ThemeId;
  theme_name: string;
  is_custom: boolean;
  daily_total: number;
  analyzed_count: number;
  unanalyzed_count: number;
  unavailable_count: number;
  matched_count: number;
  analyzing_job_id: string | null;
  playback_mode: DailyPlaybackMode;
  theme_song: CompactTrack | null;
  theme_song_missing: boolean;
  theme_song_unavailable?: boolean;
  theme_song_error?: string | null;
  evidence_incomplete?: boolean;
  missing_reference_ids?: string[];
  pending_text_embedding?: boolean;
  playback_queue: CompactTrack[];
  items: DailyRecommendationItem[];
  theme_counts: Record<string, number>;
  matched_themes_by_track?: Record<string, DailyMatchedThemeBadge[]>;
  from_cache?: boolean;
  error?: string | null;
};

export type DailyAnalyzeResponse = {
  job_id: string | null;
  queued_count: number;
  reused: boolean;
  date?: string;
  today?: string;
  date_rolled_over?: boolean;
  stale_date?: boolean;
  skipped_reason?: DailyAutoAnalyzeSkippedReason;
  warmed_text_prompts?: number;
  message: string;
};

export type ApplyThemeResult = Session & {rescore?: Scores | null};

export const themeApi = {
  list: (signal?: AbortSignal) => api<{themes: ThemePreset[]; default_theme_id?: string}>('/themes', undefined, undefined, signal),
  create: (body: CustomThemeCreateInput) => api<ThemePreset>('/themes', body, 'POST'),
  patch: (themeId: string, body: CustomThemePatchInput) => api<ThemePreset>(`/themes/${encodeURIComponent(themeId)}`, body, 'PATCH'),
  remove: (themeId: string) => api<{id: string; deleted: boolean}>(`/themes/${encodeURIComponent(themeId)}`, undefined, 'DELETE'),
  setMaterial: (themeId: string, material: AtmosphereMaterial | null) =>
    api<ThemePreset>(`/themes/${encodeURIComponent(themeId)}/material`, {atmosphere_material: material}, 'PUT'),
  setThemeSong: (themeId: string, trackId: string | null) =>
    api<ThemePreset>(`/themes/${encodeURIComponent(themeId)}/theme-song`, {track_id: trackId}, 'PUT'),
  updateCriteria: (themeId: string, body: {session_id?: string; reset?: boolean}) =>
    api<ThemePreset>(`/themes/${encodeURIComponent(themeId)}/criteria`, body, 'PUT'),
  uploadTitleImage: (themeId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api<ThemePreset>(`/themes/${encodeURIComponent(themeId)}/title-image`, form, 'POST');
  },
  deleteTitleImage: (themeId: string) =>
    api<ThemePreset>(`/themes/${encodeURIComponent(themeId)}/title-image`, undefined, 'DELETE'),
  uploadImage: (themeId: string, file: File, accentRgb: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('accent_rgb', accentRgb);
    return api<ThemePreset>(`/themes/${encodeURIComponent(themeId)}/image`, form, 'POST');
  },
};

export const dailyApi = {
  get: (themeId: ThemeId = 'default', includeCounts = true, date?: string, signal?: AbortSignal) => {
    const params = new URLSearchParams({
      theme_id: themeId,
      include_counts: String(includeCounts),
    });
    if (date) params.set('date', date);
    return api<DailyRecommendationsResponse>(`/daily-recommendations?${params.toString()}`, undefined, undefined, signal);
  },
  sync: (
    body: {force?: boolean; auto_analyze?: boolean; passive?: boolean; theme_id?: ThemeId; include_counts?: boolean} = {},
    signal?: AbortSignal,
  ) => api<DailyRecommendationsResponse>('/daily-recommendations/sync', body, 'POST', signal),
  analyze: (opts?: {date?: string; theme_id?: ThemeId | null}) => {
    const payload: Record<string, unknown> = {};
    if (opts?.date) payload.date = opts.date;
    if (opts?.theme_id) payload.theme_id = opts.theme_id;
    return api<DailyAnalyzeResponse>('/daily-recommendations/analyze', payload, 'POST');
  },
};

export const sessionApi = {
  list: (signal?: AbortSignal) => api<Session[]>('/sessions', undefined, undefined, signal),
  create: (name?: string, payload?: Partial<Payload>) => api<Session>('/sessions', { ...(name ? { name } : {}), ...(payload ? { payload } : {}) }),
  get: (id: string, signal?: AbortSignal) => api<Session>(`/sessions/${encodeURIComponent(id)}`, undefined, undefined, signal),
  patch: (id: string, body: Record<string, unknown>) => api<Session>(`/sessions/${encodeURIComponent(id)}`, body, 'PATCH'),
  applyTheme: (id: string, body: {theme_id: ThemeId; auto_atmosphere?: boolean; force?: boolean}) => api<ApplyThemeResult>(`/sessions/${encodeURIComponent(id)}/apply-theme`, body),
  remove: (id: string) => api<{ id: string; deleted: boolean }>(`/sessions/${encodeURIComponent(id)}`, undefined, 'DELETE'),
};

export function localTodayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Deleting a previously removed saved item is a successful inverse operation. */
export async function deleteIfExists(path:string):Promise<void>{try{await api(path,undefined,'DELETE');}catch(error){if(!(error instanceof ApiError)||error.status!==404)throw error;}}
