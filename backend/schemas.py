from pydantic import AfterValidator, BaseModel, Field, model_validator
from typing import Annotated, Literal
import time
from .themes import BuiltinThemeId, ThemeId, validate_accent_rgb

Weight = Annotated[float, Field(ge=0.2, le=2.0, allow_inf_nan=False)]
ReferenceStrength = Annotated[float, Field(ge=0.0, le=2.0, allow_inf_nan=False)]
Axis = Annotated[float, Field(ge=-1.0, le=1.0, allow_inf_nan=False)]
FilterMode = Literal['auto', 'acoustic', 'style', 'hybrid']
TrackTier = Literal['recommended', 'borderline', 'excluded']
JobPhase = Literal['analyzing', 'scoring', 'completed']
MAX_SCOPE_IDS = 2000
MAX_OVERRIDE_IDS = 1000
MAX_REFERENCE_IDS = 30


def cutoff_from_strictness(strictness: int) -> float:
    return round(35 + strictness * 0.4, 1)


def strictness_from_cutoff(score: float) -> int:
    return max(0, min(100, int((score - 35) / 0.4 + 0.5)))


def _validate_nested_criteria_dict(value: dict | None) -> dict | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError('听感筛选条件须为对象。')
    for key in ('positive_ids', 'negative_ids'):
        if key not in value or value[key] is None:
            continue
        items = value[key]
        if not isinstance(items, list):
            raise ValueError(f'criteria.{key} 须为字符串列表。')
        if len(items) > MAX_REFERENCE_IDS:
            raise ValueError(f'criteria.{key} 最多包含 {MAX_REFERENCE_IDS} 首歌曲。')
        if any(not isinstance(item, str) or not item.strip() for item in items):
            raise ValueError(f'criteria.{key} 中的每一项都须为非空歌曲 ID 字符串。')
    for key in ('positive_weights', 'negative_weights'):
        if key not in value or value[key] is None:
            continue
        weights = value[key]
        if not isinstance(weights, dict):
            raise ValueError(f'criteria.{key} 须为歌曲权重映射对象。')
        for tid, w in weights.items():
            if not isinstance(tid, str) or not tid.strip():
                raise ValueError(f'criteria.{key} 的键须为非空歌曲 ID 字符串。')
            if isinstance(w, bool) or not isinstance(w, (int, float)) or not (0.2 <= float(w) <= 2.0):
                raise ValueError(f'criteria.{key} 的权重值须在 0.2 到 2.0 之间。')
    return value


class TrackResult(BaseModel):
    track_id: str
    score: float
    accepted: bool
    tier: TrackTier
    included: bool | None = None
    override_state: Literal['none', 'pinned', 'excluded'] | None = None
    reasons: list[str] = Field(default_factory=list)
    differences: list[str] = Field(default_factory=list)
    components: dict = Field(default_factory=dict)
    effective_tempo_bpm: float | None = None
    raw_tempo_bpm: float | None = None
    tempo_doubled: bool = False
    plain_reason: str = ''
    plain_details: list[str] = Field(default_factory=list)
    best_segment_start: float = 0.0
    best_ref_track_id: str | None = None
    best_ref_segment_start: float = 0.0
    segment_fallback: bool = True
    segment_curve: list[dict] = Field(default_factory=list)
    full_refined: bool = False

class Criteria(BaseModel):
    name: str = Field(default='新的听感标准', min_length=1, max_length=100)
    positive_ids: list[str] = Field(default_factory=list, max_length=30)
    negative_ids: list[str] = Field(default_factory=list, max_length=30)
    positive_ref_strength: ReferenceStrength = 1.0
    negative_ref_strength: ReferenceStrength = 1.0
    description: str = Field(default='', max_length=1500)
    style: str = Field(default='', max_length=100)
    vocals: str = Field(default='', max_length=100)
    melody: str = Field(default='', max_length=100)
    rhythm: str = Field(default='', max_length=100)
    mood: str = Field(default='', max_length=100)
    energy: str = Field(default='', max_length=100)
    strictness: int = Field(default=50, ge=0, le=100)
    # Keep fine adjustments with saved standards and playlist snapshots. Older
    # records remain valid; live arrangements still use SessionPayload fields.
    positive_weights: dict[str, Weight] = Field(default_factory=dict)
    negative_weights: dict[str, Weight] = Field(default_factory=dict)
    axes: dict[str, Axis] = Field(default_factory=dict)
    model_prompt: str = Field(default='', max_length=600)
    filter_mode: FilterMode = 'auto'
    active_axes: list[str] = Field(default_factory=list, max_length=12)

    @model_validator(mode='after')
    def disjoint(self):
        if set(self.positive_ids) & set(self.negative_ids):
            raise ValueError('同一首歌不能同时作为正向与负向参考。')
        self.positive_ids = list(dict.fromkeys(self.positive_ids))
        self.negative_ids = list(dict.fromkeys(self.negative_ids))
        self.active_axes = list(dict.fromkeys(k.strip() for k in self.active_axes if isinstance(k, str) and k.strip()))
        return self

class AnalyzeRequest(BaseModel):
    track_ids: list[str] = Field(default_factory=list, max_length=2000)
    criteria: Criteria
    axes: dict[str, Axis] = Field(default_factory=dict)
    session_id: str | None = Field(default=None, min_length=1, max_length=64)
    theme_id: ThemeId | None = None
    kind: Literal['screening', 'daily_analysis'] = 'screening'
    daily_date: str | None = Field(default=None, pattern=r'^\d{4}-\d{2}-\d{2}$')
    daily_account_key: str | None = Field(default=None, max_length=64)
    warm_theme_prompts: bool = False

    @model_validator(mode='after')
    def require_tracks_unless_warming_prompts(self):
        if not self.track_ids and not (self.kind == 'daily_analysis' and self.warm_theme_prompts):
            raise ValueError('请至少选择一首待分析歌曲。')
        return self

class PlaylistRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    track_ids: list[str] = Field(default_factory=list, max_length=MAX_SCOPE_IDS)
    criteria: Criteria
    include_positive_references: bool = False

class InterpretRequest(Criteria):
    refinement: str = Field(default='', max_length=500)

class TrackIds(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=2000)

class LinkRequest(BaseModel):
    platform_id: str = Field(pattern=r'^\d{1,20}$')

class TrackLinkRequest(BaseModel):
    # Explicit null restores an unlinked local recording; cloud playlist attach
    # continues to require the separate, non-null LinkRequest above.
    platform_id: Annotated[str, Field(pattern=r'^\d{1,20}$')] | None

class PublishRequest(BaseModel):
    confirm: bool = False
    private: bool = True

class CookieRequest(BaseModel):
    cookie: str = Field(min_length=10, max_length=20000)

class SessionOverrides(BaseModel):
    pinned_ids: list[str] = Field(default_factory=list, max_length=1000)
    excluded_ids: list[str] = Field(default_factory=list, max_length=1000)

class SessionMessage(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    role: Literal['user', 'assistant']
    content: str = Field(max_length=4000)
    images: list[Annotated[str, Field(pattern=r'^/api/chat-images/[a-f0-9]{32}$')]] = Field(default_factory=list, max_length=4)
    created: float = Field(default_factory=time.time, allow_inf_nan=False)
    suggestions: list[str] = Field(default_factory=list, max_length=6)
    batch_id: str | None = Field(default=None, max_length=64)
    plan_steps: list[dict] = Field(default_factory=list, max_length=20)
    confirmation_card: dict | None = None
    entities: list[dict] = Field(default_factory=list, max_length=20)
    thinking: str = Field(default='', max_length=12000)
    playlists: list[dict] = Field(default_factory=list, max_length=100)
    actions: list[dict] = Field(default_factory=list, max_length=20)

class LibraryFolder(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=100)
    kind: Literal['playlist', 'likes', 'local', 'custom'] = 'custom'
    track_ids: list[str] = Field(default_factory=list, max_length=2000)

class SessionPayload(BaseModel):
    result_owner: str = Field(default='', max_length=64)
    opened_playlist_id: str = Field(default='', max_length=64)
    scope_ids: list[str] = Field(default_factory=list, max_length=2000)
    library_folders: list[LibraryFolder] = Field(default_factory=list, max_length=100)
    loose_track_ids: list[str] = Field(default_factory=list, max_length=2000)
    library_view: Literal['folders', 'flat'] = 'folders'
    criteria: Criteria = Field(default_factory=Criteria)
    positive_weights: dict[str, Weight] = Field(default_factory=dict)
    negative_weights: dict[str, Weight] = Field(default_factory=dict)
    axes: dict[str, Axis] = Field(default_factory=dict)
    cutoff_score: float = Field(default=55.0, ge=0, le=100, allow_inf_nan=False)
    cutoff_count: int | None = Field(default=None, ge=0, le=2000)
    overrides: SessionOverrides = Field(default_factory=SessionOverrides)
    last_job_id: str = Field(default='', max_length=64)
    stage: Literal['welcome', 'workspace'] = 'welcome'
    theme_id: ThemeId = 'default'
    auto_atmosphere: bool = False
    messages: list[SessionMessage] = Field(default_factory=list, max_length=200)
    version: int = Field(default=1, ge=1)

    @model_validator(mode='after')
    def sync_cutoff(self):
        if 'cutoff_score' in self.model_fields_set:
            self.criteria.strictness = strictness_from_cutoff(self.cutoff_score)
        else:
            self.cutoff_score = cutoff_from_strictness(self.criteria.strictness)
        return self

class SessionCreateRequest(BaseModel):
    name: str = Field(default='当前歌单整理', min_length=1, max_length=100)
    payload: SessionPayload = Field(default_factory=SessionPayload)

class RescoreRequest(BaseModel):
    model_config = {'extra': 'forbid'}
    scope_ids: list[str] | None = Field(default=None, max_length=2000)
    criteria: Criteria | None = None
    positive_weights: dict[str, Weight] | None = None
    negative_weights: dict[str, Weight] | None = None
    axes: dict[str, Axis] | None = None
    cutoff_score: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    cutoff_count: int | None = Field(default=None, ge=0, le=2000)
    overrides: SessionOverrides | None = None
    theme_id: ThemeId | None = None
    auto_atmosphere: bool | None = None

    @model_validator(mode='after')
    def no_null_fields(self):
        for key in self.model_fields_set - {'cutoff_count'}:
            if getattr(self, key) is None:
                raise ValueError('此项不能留空。')
        return self

class SessionPatchRequest(RescoreRequest):
    result_owner: str | None = Field(default=None, max_length=64)
    opened_playlist_id: str | None = Field(default=None, max_length=64)
    expected_version: int | None = Field(default=None, ge=1)
    library_folders: list[LibraryFolder] | None = Field(default=None, max_length=100)
    loose_track_ids: list[str] | None = Field(default=None, max_length=2000)
    library_view: Literal['folders', 'flat'] | None = None
    name: str | None = Field(default=None, min_length=1, max_length=100)
    last_job_id: str | None = Field(default=None, max_length=64)
    stage: Literal['welcome', 'workspace'] | None = None
    messages: list[SessionMessage] | None = Field(default=None, max_length=200)

class SessionRecord(BaseModel):
    id: str
    name: str
    payload: SessionPayload
    updated: float
    created: float


class CalibrateAxesRequest(BaseModel):
    overwrite_touched: bool = False
    touched_keys: list[str] = Field(default_factory=list, max_length=12)


class AnalysisSettings(BaseModel):
    auto_analyze_enabled: bool = True
    auto_analyze_local_limit: int = Field(default=100, ge=0, le=2000)
    auto_analyze_netease_limit: int = Field(default=30, ge=0, le=2000)


class BackgroundAnalyzeRequest(BaseModel):
    track_ids: list[str] = Field(default_factory=list, max_length=2000)


class ApplyThemeRequest(BaseModel):
    theme_id: ThemeId
    auto_atmosphere: bool | None = None
    force: bool = True


class ApplyThemeResponse(SessionRecord):
    rescore: dict | None = None


class AtmosphereMaterial(BaseModel):
    model_config = {'extra': 'forbid'}
    blur: float = Field(ge=0.0, le=48.0, allow_inf_nan=False)
    brightness: float = Field(ge=0.30, le=1.35, allow_inf_nan=False)
    saturate: float = Field(ge=0.40, le=1.80, allow_inf_nan=False)
    opacity: float = Field(ge=0.0, le=1.0, allow_inf_nan=False)
    grain: float = Field(ge=0.0, le=0.12, allow_inf_nan=False)


class ThemeMaterialRequest(BaseModel):
    model_config = {'extra': 'forbid'}
    atmosphere_material: AtmosphereMaterial | None = None


class LauncherPrefsRequest(BaseModel):
    model_config = {'extra': 'forbid'}
    close_behavior: Literal['exit', 'tray']


def _clean_theme_name(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        raise ValueError('主题名称不能为空。')
    if len(trimmed) > 40:
        raise ValueError('主题名称不能超过 40 个字。')
    return trimmed


def _clean_reference_ids(value: list[str]) -> list[str]:
    if any(not item.strip() for item in value):
        raise ValueError('参考歌曲 ID 列表中的每一项都须为非空字符串。')
    return [item.strip() for item in value]


ThemeName = Annotated[str, Field(min_length=1, max_length=80), AfterValidator(_clean_theme_name)]
ThemeTagline = Annotated[str, Field(max_length=120), AfterValidator(str.strip)]
ThemeAccent = Annotated[str, Field(max_length=40), AfterValidator(validate_accent_rgb)]
ThemeCriteria = Annotated[dict, AfterValidator(_validate_nested_criteria_dict)]
ThemeReferenceIds = Annotated[list[str], Field(max_length=MAX_REFERENCE_IDS), AfterValidator(_clean_reference_ids)]


class CustomThemeCreateRequest(BaseModel):
    atmosphere_material: AtmosphereMaterial | None = None
    model_config = {'extra': 'forbid'}
    name: ThemeName
    tagline: ThemeTagline = ''
    alt_taglines: list[Annotated[str, Field(max_length=120)]] = Field(default_factory=list, max_length=10)
    base_theme_id: BuiltinThemeId = 'default'
    accent_rgb: ThemeAccent = ''
    image: str = Field(default='', max_length=200)
    auto_atmosphere: bool | None = None
    session_id: str | None = Field(default=None, min_length=1, max_length=64)
    criteria: ThemeCriteria | None = None
    axes: dict[str, Axis] | None = None
    positive_track_ids: ThemeReferenceIds | None = None
    negative_track_ids: ThemeReferenceIds | None = None
    positive_weights: dict[str, Weight] | None = None
    negative_weights: dict[str, Weight] | None = None
    cutoff_score: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    theme_song_track_id: str | None = Field(default=None, max_length=64)


class _ThemeCriteriaFields(BaseModel):
    model_config = {'extra': 'forbid'}
    criteria: ThemeCriteria | None = None
    axes: dict[str, Axis] | None = None
    positive_track_ids: ThemeReferenceIds | None = None
    negative_track_ids: ThemeReferenceIds | None = None
    positive_weights: dict[str, Weight] | None = None
    negative_weights: dict[str, Weight] | None = None
    cutoff_score: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)


class ThemeCriteriaUpdateRequest(_ThemeCriteriaFields):
    session_id: str | None = Field(default=None, min_length=1, max_length=64)
    reset: bool = False


class CustomThemePatchRequest(_ThemeCriteriaFields):
    atmosphere_material: AtmosphereMaterial | None = None
    name: ThemeName | None = None
    tagline: ThemeTagline | None = None
    alt_taglines: list[Annotated[str, Field(max_length=120)]] | None = Field(default=None, max_length=10)
    base_theme_id: BuiltinThemeId | None = None
    accent_rgb: ThemeAccent | None = None
    image: str | None = Field(default=None, max_length=200)
    auto_atmosphere: bool | None = None
    theme_song_track_id: str | None = Field(default=None, max_length=64)

    @model_validator(mode='after')
    def reject_null_required_fields(self):
        nullable = {'theme_song_track_id', 'image', 'atmosphere_material'}
        for key in self.model_fields_set - nullable:
            if getattr(self, key) is None:
                raise ValueError('此项不能留空。')
        return self


class ThemeObject(BaseModel):
    atmosphere_material: AtmosphereMaterial | None = None
    id: ThemeId
    name: str
    tagline: str
    alt_taglines: list[str]
    image: str | None
    title_image: str | None = None
    base_theme_id: BuiltinThemeId
    accent_rgb: str
    auto_atmosphere: bool
    has_preset: bool
    has_custom_criteria: bool = False
    is_custom: bool
    axes: dict[str, float]
    criteria: dict
    positive_track_ids: list[str]
    negative_track_ids: list[str]
    positive_weights: dict[str, float]
    negative_weights: dict[str, float]
    cutoff_score: float
    theme_song_track_id: str | None
    theme_song: dict | None
    created: str | None
    updated: str | None


class ThemeSongRequest(BaseModel):
    model_config = {'extra': 'forbid'}
    track_id: str | None = Field(default=None, max_length=64)


class DailySyncRequest(BaseModel):
    model_config = {'extra': 'forbid'}
    force: bool = False
    auto_analyze: bool = True
    passive: bool = False
    theme_id: str = Field(default='default', max_length=64)
    include_counts: bool = True


class DailyAnalyzeRequest(BaseModel):
    model_config = {'extra': 'forbid'}
    date: str | None = Field(default=None, pattern=r'^\d{4}-\d{2}-\d{2}$')
    theme_id: str | None = Field(default=None, max_length=64)
