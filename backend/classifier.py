"""Transparent intent-driven two-layer ranking over real learned embeddings and acoustic data."""
import re
import numpy as np
from .engine import AudioEngine, engine
from .schemas import cutoff_from_strictness

ATTRIBUTE_PHRASES = {
    'style': {
        '流行': '流行音乐', '古典': '古典音乐', '爵士': '爵士乐', '摇滚': '摇滚乐',
        '电子': '电子音乐', '民谣': '民谣', '嘻哈': '嘻哈说唱',
    },
    'vocals': {
        '女声': '女声演唱', '男声': '男声演唱', '纯器乐，没有人声': '纯器乐，没有人声',
        '合唱': '合唱人声', '轻柔气声': '轻柔气声演唱',
    },
    'melody': {
        '旋律舒缓': '旋律舒缓', '旋律明快': '旋律明快',
        '旋律丰富': '旋律丰富', '旋律重复简约': '旋律简约重复',
    },
    'rhythm': {
        '慢速舒缓': '慢速舒缓节奏', '中速律动': '中速稳定律动',
        '快速强烈': '快速强烈节奏', '自由节拍': '自由舒展节拍',
    },
    'mood': {
        '安静夜晚': '安静夜晚氛围', '空灵有空间感': '空灵有空间感',
        '温暖治愈': '温暖治愈氛围', '忧郁感伤': '忧郁感伤氛围', '明亮愉快': '明亮愉快氛围',
    },
    'energy': {
        '低能量、轻柔': '低能量轻柔', '中等能量': '中等能量', '高能量、强烈': '高能量强烈',
    },
}

STYLE_HINT_RE = re.compile(
    r'流行|古典|爵士|摇滚|电子|民谣|嘻哈|说唱|英文|英语|中文|华语|欧美|日系|日语|韩语|粤语|国风|古风|电音|金属|乡村|布鲁斯|'
    r'\b(?:pop|rock|jazz|classical|hip[- ]?hop|rap|electronic|edm|electropop|synth[- ]?pop|folk|r&b|metal|indie|country|blues|'
    r'english|chinese|mandarin|cantonese|japanese|korean|western|piano|guitar|orchestral|acoustic)\b',
    re.I,
)


def _natural_attribute_phrases(criteria):
    phrases = []
    for key in ('style', 'vocals', 'melody', 'rhythm', 'mood', 'energy'):
        raw = (getattr(criteria, key, '') or '').strip()
        if not raw:
            continue
        phrases.append(ATTRIBUTE_PHRASES.get(key, {}).get(raw, raw))
    return phrases


def interpret(criteria):
    positive, negative = [], []
    for clause in re.split(r'[，。；,;\n]+', criteria.description):
        clause = clause.strip()
        if not clause:
            continue
        # Preserve a positive prefix in phrases such as "女声优先但不要太吵".
        split = re.split(r'(?:但)?(?:不要|避免|排除|不喜欢|不想要|不需要)|\b(?:but )?(?:avoid|exclude|without|no)\s+',
                         clause, maxsplit=1, flags=re.I)
        if len(split) == 2:
            if split[0].strip():
                positive.append(split[0].strip())
            if split[1].strip():
                negative.append(split[1].strip())
        else:
            positive.append(clause)
    attributes = [f'{label}：{getattr(criteria, key)}' for key, label in [('style','风格'),('vocals','人声'),('melody','旋律'),('rhythm','节奏'),('mood','氛围'),('energy','能量')] if getattr(criteria, key).strip()]
    positive_text = '，'.join(positive)
    model_prompt = (getattr(criteria, 'model_prompt', '') or '').strip()
    if model_prompt:
        # Use clean natural-language model_prompt directly without rigid colon-form labels.
        text_query = model_prompt
    else:
        parts = [s for s in [positive_text, *_natural_attribute_phrases(criteria)] if s]
        text_query = '，'.join(dict.fromkeys(parts))
    return {'positive_text': positive_text, 'negative_text': '，'.join(negative), 'attributes': attributes,
            'text_query': text_query,
            'threshold': cutoff_from_strictness(criteria.strictness),
            'explanation': '语义与参考层评估风格、语种和参考相似度，实测听感层只评估已启用的维度。范围内的参考曲也参与排名，会跳过与自身的比较。匹配分用于排序，不代表概率。'}

def reference_similarity(vector, references, weights=None):
    """Symmetric robust set similarity; normalized centroid + nearest three."""
    matrix = np.stack(references)
    pairwise = matrix @ vector
    centroid = matrix.mean(axis=0) if weights is None else np.average(matrix, axis=0, weights=weights)
    centroid_cos = float(centroid @ vector / max(np.linalg.norm(centroid), 1e-8))
    indices = np.argsort(pairwise)[-min(3, len(pairwise)):]
    top = float(pairwise[indices].mean() if weights is None else np.average(pairwise[indices], weights=np.asarray(weights)[indices]))
    return (centroid_cos + top) / 2, float(pairwise.max()), centroid_cos, top


def vocal_preference(value):
    """Only explicit, non-negated requests add a factual vocal constraint."""
    instrumental = r'纯器乐|纯音乐|没有人声|无人声|器乐'
    vocal = r'女声|男声|人声|合唱|气声|演唱'
    preferences = set()
    for clause in re.split(r'[，。；,;\n]+|但是|不过|而是|但', value.strip()):
        # Negation can contain modifiers ("不要有任何人声") or follow the
        # attribute ("人声不限"). Ambiguous/indifferent clauses stay semantic
        # text evidence, rather than becoming a false factual requirement.
        if re.search(r'不(?:要|想|需|喜欢|要求|强求|限|是|带|含|包括|希望|接受|用|能|重要|介意)|别|避免|排除|拒绝|禁止|无需|无所谓|随意|都行|都可以|均可|可有可无', clause):
            continue
        for match in re.finditer(rf'(?:{instrumental}|{vocal})', clause):
            if re.search(r'(?:非|不)\s*$', clause[:match.start()]):
                continue
            preferences.add(not bool(re.fullmatch(instrumental, match[0])))
    return next(iter(preferences)) if len(preferences) == 1 else None


def _normalize_axes(raw_axes):
    if not raw_axes:
        return {}
    normalized = {}
    for key, value in raw_axes.items():
        if key in AXIS_ALIASES and isinstance(value, (int, float)) and np.isfinite(value):
            normalized[AXIS_ALIASES[key]] = float(np.clip(value, -1.0, 1.0))
    for key, value in raw_axes.items():
        if key in AXIS_KEYS and isinstance(value, (int, float)) and np.isfinite(value):
            normalized[key] = float(np.clip(value, -1.0, 1.0))
    return normalized


def _resolve_active_axes(criteria, norm_axes):
    requested_mode = getattr(criteria, 'filter_mode', 'auto') or 'auto'
    raw_explicit = getattr(criteria, 'active_axes', None) or []
    explicit_active = list(dict.fromkeys(
        AXIS_ALIASES.get(k, k) for k in raw_explicit if AXIS_ALIASES.get(k, k) in AXIS_KEYS
    ))
    if requested_mode == 'style' and not explicit_active:
        return {}
    if explicit_active:
        return {k: norm_axes[k] for k in explicit_active if abs(norm_axes.get(k, 0.0)) >= 0.05}
    return {k: v for k, v in norm_axes.items() if abs(v) >= 0.05}


def resolve_filter_mode(criteria, active_axes_map, has_positives):
    requested = getattr(criteria, 'filter_mode', 'auto') or 'auto'
    if requested == 'style':
        return 'hybrid' if active_axes_map else 'style'
    if requested in ('acoustic', 'hybrid'):
        return requested
    if not active_axes_map:
        return 'style'
    text_blob = ' '.join(s for s in [
        getattr(criteria, 'style', '') or '',
        getattr(criteria, 'description', '') or '',
        getattr(criteria, 'model_prompt', '') or '',
    ] if s)
    if has_positives or (getattr(criteria, 'style', '') or '').strip() or STYLE_HINT_RE.search(text_blob):
        return 'hybrid'
    return 'acoustic'


def compute_layer_weights(mode, *, has_ref, has_text, has_acoustic):
    """Return normalized (acoustic, reference, text) weights for the resolved screening mode."""
    if mode == 'style' or not has_acoustic:
        if has_ref and has_text:
            return 0.0, 0.60, 0.40
        if has_ref:
            return 0.0, 1.0, 0.0
        if has_text:
            return 0.0, 0.0, 1.0
        return 0.0, 0.0, 0.0
    if mode == 'acoustic':
        if has_ref and has_text:
            return 0.48, 0.25, 0.27
        if has_ref:
            total = 0.48 + 0.25
            return 0.48 / total, 0.25 / total, 0.0
        if has_text:
            return 0.62, 0.0, 0.38
        return 1.0, 0.0, 0.0
    # hybrid
    if has_ref and has_text:
        return 0.38, 0.37, 0.25
    if has_ref:
        total = 0.38 + 0.37
        return 0.38 / total, 0.37 / total, 0.0
    if has_text:
        return 0.45, 0.0, 0.55
    return 1.0, 0.0, 0.0


CORE_RHYTHM_ENERGY_AXES = ('tempo', 'energy', 'drums')
BORDERLINE_MARGIN = 5.0


def classify_tier(score, cutoff, *, override_state='none', margin=BORDERLINE_MARGIN):
    """Map score + cutoff + manual override to one of three explicit tiers."""
    if override_state == 'pinned':
        return 'recommended'
    if override_state == 'excluded':
        return 'excluded'
    if score >= cutoff + margin:
        return 'recommended'
    if score >= cutoff - margin:
        return 'borderline'
    return 'excluded'


def _finite_float(mapping, key):
    if not isinstance(mapping, dict):
        return None
    val = mapping.get(key)
    return float(val) if isinstance(val, (int, float)) and np.isfinite(val) else None


def _centered_value(val, center, scale):
    if val is None:
        return None
    return float(np.clip((val - center) / scale, -1.0, 1.0))


def _directional_structural_axes(features, active_axes_map):
    """Compute directional structural axis values and negative-direction spike diagnostics.

    Strictly general acoustic direction mapping:
    - Positive energy/drums blends full-track mean with p90/peak climax quantiles.
    - Negative energy/drums/vocals penalizes mid-track spikes in loudness, drums, or vocals.
    - Missing structural fields fall back seamlessly to legacy mean-only values.
    """
    base = acoustic_axes(features)
    values = dict(base)
    stems = features.get('stems') or {}
    tags = {
        t['label']: t['cosine'] for t in features.get('tags', [])
        if isinstance(t, dict) and isinstance(t.get('cosine'), (int, float)) and np.isfinite(t['cosine'])
    }
    energy_tag = float(np.clip(tags.get('有力', 0.0) - tags.get('舒缓', 0.0), -1.0, 1.0))

    spikes = {'energy': 0.0, 'drums': 0.0, 'vocals': 0.0}
    highlight_deltas = {'energy': 0.0, 'drums': 0.0}
    used_structural = False

    energy_w = float(active_axes_map.get('energy', 0.0)) if active_axes_map else 0.0
    if abs(energy_w) >= 0.05:
        p90_rms = _finite_float(features, 'p90_rms_db')
        if p90_rms is not None:
            used_structural = True
            mean_rms = _finite_float(features, 'mean_rms_db')
            if mean_rms is None:
                mean_rms = _finite_float(features, 'rms_db')
            mean_ref = _centered_value(mean_rms, -11.0, 4.5) or 0.0
            if energy_w > 0:
                p90_ref = _centered_value(p90_rms, -8.5, 4.5) or 0.0
                blended = 0.6 * mean_ref + 0.4 * p90_ref
                eff = float(np.clip(0.8 * blended + 0.2 * energy_tag, -1.0, 1.0)) if energy_tag != 0.0 else float(np.clip(blended, -1.0, 1.0))
                values['energy'] = eff
                highlight_deltas['energy'] = round(max(0.0, eff - base['energy']), 4)
            else:
                p90_ref = _centered_value(p90_rms, -9.5, 4.5) or 0.0
                blended = 0.5 * mean_ref + 0.5 * p90_ref
                eff = float(np.clip(0.8 * blended + 0.2 * energy_tag, -1.0, 1.0)) if energy_tag != 0.0 else float(np.clip(blended, -1.0, 1.0))
                values['energy'] = eff
                spread_rms = _finite_float(features, 'rms_spread_db')
                max_rms = _finite_float(features, 'max_rms_db')
                p90_exc = float(np.clip((p90_rms - (-11.5)) / 5.5, 0.0, 1.0))
                spread_exc = float(np.clip((spread_rms - 6.0) / 8.0, 0.0, 1.0)) if spread_rms is not None else 0.0
                p90_gate = float(np.clip((p90_rms - (-13.0)) / 5.0, 0.0, 1.0))
                max_exc = float(np.clip((max_rms - (-8.5)) / 5.0, 0.0, 1.0)) if max_rms is not None else 0.0
                spikes['energy'] = round(float(np.clip(
                    0.55 * p90_exc + 0.45 * max(spread_exc * p90_gate, spread_exc * max_exc),
                    0.0,
                    1.0,
                )), 4)

    drums_w = float(active_axes_map.get('drums', 0.0)) if active_axes_map else 0.0
    if abs(drums_w) >= 0.05:
        drums_mean = _finite_float(features, 'drums_ratio')
        if drums_mean is None:
            drums_mean = _finite_float(stems, 'drums')
        drums_p90 = _finite_float(features, 'drums_p90_ratio')
        drums_peak = _finite_float(features, 'drums_peak_ratio')
        drums_upper = drums_p90 if drums_p90 is not None else drums_peak
        if drums_mean is not None and drums_upper is not None:
            used_structural = True
            mean_ref = _centered_value(drums_mean, 0.22, 0.14) or 0.0
            if drums_w > 0:
                upper_ref = _centered_value(drums_upper, 0.28, 0.15) or 0.0
                eff = float(np.clip(0.6 * mean_ref + 0.4 * upper_ref, -1.0, 1.0))
                values['drums'] = eff
                highlight_deltas['drums'] = round(max(0.0, eff - base['drums']), 4)
            else:
                drums_hi = max(drums_p90 or 0.0, 0.85 * (drums_peak or 0.0))
                hi_ref = _centered_value(drums_hi, 0.24, 0.14) or 0.0
                values['drums'] = float(np.clip(0.5 * mean_ref + 0.5 * hi_ref, -1.0, 1.0))
                spikes['drums'] = round(float(np.clip((drums_hi - 0.22) / 0.22, 0.0, 1.0)), 4)

    vocals_w = float(active_axes_map.get('vocals', 0.0)) if active_axes_map else 0.0
    if vocals_w <= -0.05:
        vocal_mean = _finite_float(features, 'vocal_ratio')
        if vocal_mean is None:
            vocal_mean = _finite_float(stems, 'vocals')
        vocal_p90 = _finite_float(features, 'vocal_p90_ratio')
        vocal_peak = _finite_float(features, 'vocal_peak_ratio')
        confirmed_instrumental = (
            features.get('has_vocals') is False
            and (_finite_float(features, 'vocal_text_margin') or 0.0) <= -0.10
        )
        if vocal_mean is not None and (vocal_p90 is not None or vocal_peak is not None) and not confirmed_instrumental:
            used_structural = True
            vocal_hi = max(vocal_p90 or 0.0, 0.85 * (vocal_peak or 0.0))
            mean_ref = _centered_value(vocal_mean, 0.14, 0.12) or 0.0
            hi_ref = _centered_value(vocal_hi, 0.18, 0.12) or 0.0
            values['vocals'] = float(np.clip(0.5 * mean_ref + 0.5 * hi_ref, -1.0, 1.0))
            spikes['vocals'] = round(float(np.clip((vocal_hi - 0.20) / 0.22, 0.0, 1.0)), 4)

    return values, {
        'used_structural': used_structural,
        'spikes': spikes,
        'highlight_deltas': highlight_deltas,
    }


def _has_acoustic_contradiction(features, active_axes_map):
    """Return True if an active core rhythm/energy axis actively contradicts the desired direction."""
    if not active_axes_map:
        return False
    values, _ = _directional_structural_axes(features, active_axes_map)
    for key in CORE_RHYTHM_ENERGY_AXES:
        weight = active_axes_map.get(key)
        if weight is None or abs(float(weight)) < 0.05:
            continue
        sign = 1.0 if weight > 0 else -1.0
        if sign * values.get(key, 0.0) < -0.05:
            return True
    return False


def _compute_acoustic_score_with_meta(features, active_axes_map):
    """Compute a high-contrast 0..1 directional acoustic alignment score with structural diagnostics."""
    if not active_axes_map:
        return None, None
    values, diag = _directional_structural_axes(features, active_axes_map)
    weighted_sum = 0.0
    total_weight = 0.0
    neg_deficit = 0.0
    weighted_spike = 0.0
    for key, weight in active_axes_map.items():
        w = abs(float(weight))
        if w < 0.05:
            continue
        sign = 1.0 if weight > 0 else -1.0
        align = sign * values.get(key, 0.0)
        if align >= 0.0:
            match = float(np.clip(0.38 + 0.62 * align, 0.0, 1.0))
        else:
            match = float(np.clip(0.38 + 0.90 * align, 0.0, 1.0))
            if align < -0.10:
                neg_deficit += w * (-align - 0.10)
        if sign < 0 and key in diag['spikes']:
            weighted_spike += w * diag['spikes'][key]
        weighted_sum += w * match
        total_weight += w
    if total_weight <= 0.0:
        return None, None
    base = weighted_sum / total_weight
    penalty = 0.38 * (neg_deficit / total_weight)
    spike_penalty = 0.28 * (weighted_spike / total_weight)
    diag['spike_penalty'] = round(spike_penalty, 4)
    return float(np.clip(base - penalty - spike_penalty, 0.0, 1.0)), diag


def compute_acoustic_score(features, active_axes_map):
    """Compute a high-contrast 0..1 acoustic alignment score strictly over active axes."""
    score, _ = _compute_acoustic_score_with_meta(features, active_axes_map)
    return score


def _highlight_reference_similarity(cand_segments, pos_matrix, weights=None, top_fraction=0.30):
    """Compute similarity of the unit-normalized mean of top-30% highlight segments."""
    if cand_segments is None or len(cand_segments) < 3 or pos_matrix is None or len(pos_matrix) == 0:
        return None, None
    seg_pairwise = cand_segments @ pos_matrix.T  # (M, P)
    centroid = pos_matrix.mean(axis=0) if weights is None else np.average(pos_matrix, axis=0, weights=weights)
    centroid = centroid / max(float(np.linalg.norm(centroid)), 1e-8)
    seg_centroid = cand_segments @ centroid
    k = min(3, pos_matrix.shape[0])
    if weights is None:
        if k == pos_matrix.shape[0]:
            seg_top = seg_pairwise.mean(axis=1)
        else:
            part = np.partition(seg_pairwise, pos_matrix.shape[0] - k, axis=1)[:, -k:]
            seg_top = part.mean(axis=1)
    else:
        w_arr = np.asarray(weights, dtype=np.float64)
        top_idx = np.argsort(seg_pairwise, axis=1)[:, -k:]
        rows = np.arange(seg_pairwise.shape[0])[:, None]
        top_vals = seg_pairwise[rows, top_idx]
        top_w = w_arr[top_idx]
        seg_top = (top_vals * top_w).sum(axis=1) / np.maximum(top_w.sum(axis=1), 1e-8)
    seg_sim = 0.5 * (seg_centroid + seg_top)
    top_m = max(1, int(np.ceil(len(seg_sim) * top_fraction)))
    top_indices = np.argsort(seg_sim)[-top_m:]
    hl_vec = cand_segments[top_indices].mean(axis=0)
    hl_norm = float(np.linalg.norm(hl_vec))
    if not np.isfinite(hl_norm) or hl_norm < 1e-8:
        return None, None
    hl_vec = (hl_vec / hl_norm).astype(np.float32)
    hl_cos, hl_max, _, _ = reference_similarity(hl_vec, list(pos_matrix), weights)
    return float(hl_cos), float(hl_max)


def rank(tracks, embeddings, criteria, reference_tracks=None, *, segment_embeddings=None,
         full_segment_embeddings=None, positive_weights=None, negative_weights=None, axes=None, cutoff_score=None,
         exclude_references=False, allow_model_load=True):
    # `tracks` is the candidate scope. Keep exclude_references for compatibility
    # with existing callers; reference membership no longer changes that scope.
    plan = interpret(criteria)
    configured_pos_ids = list(criteria.positive_ids or [])
    configured_neg_ids = list(criteria.negative_ids or [])
    pos_strength = criteria.positive_ref_strength
    neg_strength = criteria.negative_ref_strength
    valid_pos_ids = [t for t in configured_pos_ids if t in embeddings] if pos_strength else []
    valid_neg_ids = [t for t in configured_neg_ids if t in embeddings] if neg_strength else []
    positives = [embeddings[t] for t in valid_pos_ids]
    negatives = [embeddings[t] for t in valid_neg_ids]
    prompt = plan['text_query']
    prompts = [s for s in [prompt, plan['negative_text']] if s]
    texts = []
    text_skipped = False
    if prompts:
        is_mocked = getattr(engine.texts, '__func__', None) is not AudioEngine.texts
        if allow_model_load or is_mocked or engine.model is not None or engine.has_cached_texts(prompts):
            texts = engine.texts(prompts)
        else:
            text_skipped = True
    pw = [np.clip(positive_weights.get(t, 1), .2, 2) for t in valid_pos_ids] if positive_weights else None
    nw = [np.clip(negative_weights.get(t, 1), .2, 2) for t in valid_neg_ids] if negative_weights else None
    text_positive = texts[0] if (prompt and len(texts) > 0) else None
    text_negative = texts[-1] if (plan['negative_text'] and len(texts) > 0) else None
    raw_axes = axes if (axes is not None and len(axes) > 0) else (getattr(criteria, 'axes', None) or {})
    is_legacy_3axis = (
        bool(raw_axes)
        and not any(k in AXIS_KEYS for k in raw_axes)
        and all(k in AXIS_ALIASES for k in raw_axes)
        and not (getattr(criteria, 'active_axes', None) or [])
        and (getattr(criteria, 'filter_mode', 'auto') or 'auto') == 'auto'
        and bool(positives)
        and text_positive is None
    )
    norm_axes = _normalize_axes(raw_axes)
    active_axes_map = {} if is_legacy_3axis else _resolve_active_axes(criteria, norm_axes)
    style_tag_fallback = (criteria.style or '').strip() if text_skipped and text_positive is None else ''
    has_text = text_positive is not None or bool(style_tag_fallback)
    has_configured_evidence = bool((pos_strength and configured_pos_ids) or (neg_strength and configured_neg_ids) or prompts)
    has_available_evidence = bool(positives or negatives or has_text or text_negative is not None or active_axes_map)
    if has_configured_evidence and not has_available_evidence:
        return []
    if pos_strength and configured_pos_ids and not positives and not has_text and not active_axes_map:
        return []
    mode = resolve_filter_mode(criteria, active_axes_map, bool(positives))
    w_ac, w_ref, w_txt = compute_layer_weights(
        mode,
        has_ref=bool(positives),
        has_text=has_text,
        has_acoustic=bool(active_axes_map),
    )
    unrestricted_weight = 0.0
    if positives and pos_strength < 1:
        # Fade from the same text/acoustic blend used when this group is off.
        no_ref_mode = resolve_filter_mode(criteria, active_axes_map, False)
        ac_only, _, txt_only = compute_layer_weights(no_ref_mode, has_ref=False,
            has_text=has_text, has_acoustic=bool(active_axes_map))
        w_ac = pos_strength * w_ac + (1 - pos_strength) * ac_only
        w_txt = pos_strength * w_txt + (1 - pos_strength) * txt_only
        w_ref *= pos_strength
        if not (ac_only or txt_only):
            unrestricted_weight = 1 - pos_strength
    elif positives and pos_strength > 1 and (w_ac or w_txt):
        total = w_ref * pos_strength + w_ac + w_txt
        w_ac, w_ref, w_txt = w_ac / total, w_ref * pos_strength / total, w_txt / total
    refs = reference_tracks or tracks
    ref_lookup = {t['id']: t for t in refs}
    pos_matrix = np.stack(positives) if positives else None
    neg_matrix = np.stack(negatives) if negatives else None
    want_highlight = (active_axes_map.get('energy', 0.0) > 0.05) or (active_axes_map.get('drums', 0.0) > 0.05)
    effective_cutoff = plan['threshold'] if cutoff_score is None else cutoff_score
    results = []
    for track in tracks:
        if track['id'] not in embeddings:
            continue
        if track['id'] in configured_pos_ids or track['id'] in configured_neg_ids:
            # Candidates are determined by the supplied scope. A reference can
            # be a candidate too, but cannot supply evidence about itself.
            candidate_criteria = criteria.model_copy(update={
                'positive_ids': [i for i in configured_pos_ids if i != track['id']],
                'negative_ids': [i for i in configured_neg_ids if i != track['id']],
            })
            candidate_results = rank(
                [track], embeddings, candidate_criteria, reference_tracks=refs,
                segment_embeddings=segment_embeddings,
                full_segment_embeddings=full_segment_embeddings,
                positive_weights=positive_weights, negative_weights=negative_weights,
                axes=axes, cutoff_score=cutoff_score, allow_model_load=allow_model_load,
            )
            for item in candidate_results:
                evidence = item['components']
                if (not any(evidence['layer_weights'].values())
                        and 'negative_cosine' not in evidence
                        and 'negative_text_cosine' not in evidence
                        and 'vocal_adjustment' not in evidence
                        and not evidence.get('axes_adjustment')):
                    item['score'] = 50.0
                    item['accepted'] = 50.0 >= effective_cutoff
                    item['tier'] = classify_tier(50.0, effective_cutoff)
                    item['plain_reason'] = '已跳过与自身参考的比较，暂无其他有效依据，暂按中性分评价'
                    item['differences'].append(item['plain_reason'])
            results.extend(candidate_results)
            continue
        vector = embeddings[track['id']]
        cand_segs, _, _ = _pick_segments(track, segment_embeddings or {}, full_segment_embeddings or {})
        reasons, differences = [], []
        components = {
            'scoring_version': 2,
            'filter_mode': mode,
            'active_axes': list(active_axes_map.keys()),
            'layer_weights': {'acoustic': round(w_ac, 4), 'reference': round(w_ref, 4), 'text': round(w_txt, 4)},
        }
        ref_score_val = 0.0
        text_score_val = 0.0
        if negatives:
            neg_pairwise = neg_matrix @ vector
            nearest_neg_idx = int(np.argmax(neg_pairwise))
            nearest_neg_id = valid_neg_ids[nearest_neg_idx]
            nearest_neg_cos = float(neg_pairwise[nearest_neg_idx])
            if positives or nw:
                neg, neg_max, _, _ = reference_similarity(vector, negatives, nw)
            else:
                neg = neg_max = nearest_neg_cos
            components.update(
                nearest_negative_id=nearest_neg_id,
                nearest_negative_title=(ref_lookup.get(nearest_neg_id) or {}).get('title', '参考歌曲'),
                nearest_negative_cosine=round(nearest_neg_cos, 5),
                negative_cosine=round(neg, 5),
            )
        if positives:
            pos_pairwise = pos_matrix @ vector
            nearest_pos_idx = int(np.argmax(pos_pairwise))
            nearest_pos_id = valid_pos_ids[nearest_pos_idx]
            nearest_pos_cos = float(pos_pairwise[nearest_pos_idx])
            nearest_pos_title = (ref_lookup.get(nearest_pos_id) or {}).get('title', '参考歌曲')
            components.update(
                nearest_positive_id=nearest_pos_id,
                nearest_positive_title=nearest_pos_title,
                nearest_positive_cosine=round(nearest_pos_cos, 5),
            )
            cos, pos_max, centroid, top = reference_similarity(vector, positives, pw)
            if want_highlight and cand_segs is not None and len(cand_segs) >= 3:
                hl_cos, hl_max = _highlight_reference_similarity(cand_segs, pos_matrix, pw)
                if hl_cos is not None:
                    components['highlight_positive_cosine'] = round(hl_cos, 5)
                    cos = 0.65 * cos + 0.35 * hl_cos
                    pos_max = 0.65 * pos_max + 0.35 * hl_max
            components['positive_cosine'] = round(cos, 5)
            components.update(positive_centroid_cosine=round(centroid, 5), positive_topk_cosine=round(top, 5))
            positive_score = float(np.clip((cos - .35) / .5, 0, 1))
            reference_score = positive_score
            if pos_strength > 1 and not (w_ac or w_txt):
                # With no competing layer, normalized weights alone have no effect.
                # Sharpen the calibrated positive match around its midpoint while
                # preserving ordering, endpoints and the separate contrast penalty.
                match = positive_score ** pos_strength
                mismatch = (1 - positive_score) ** pos_strength
                reference_score = match / (match + mismatch)
            if negatives:
                margin = cos - neg
                extra = .12 * float(np.clip((neg_max - pos_max - .08) / .25, 0, 1))
                contrast_score = float(np.clip(.50 + .45 * np.tanh(margin / .20) - extra, 0, 1))
                # Scale the entire contrast against the positive-only baseline,
                # including the near-negative penalty, before final score clipping.
                if neg_strength == 1 and reference_score == positive_score:
                    reference_score = contrast_score
                else:
                    reference_score += neg_strength * (contrast_score - positive_score)
                extra *= neg_strength
                components.update(margin=round(margin, 5),
                                  negative_max_cosine=round(neg_max, 5), negative_extra_penalty=round(extra*100, 3))
                differences.append(f'负向标准稳健余弦 {neg:.3f}；正负相对边界 {margin:+.3f}；负向极近额外扣 {extra*100:.1f} 分（参考分内）')
            ref_score_val = reference_score
            components['reference_score'] = round(reference_score*100, 3)
            reasons.append(f'与 {len(positives)} 首正向标准稳健音频余弦 {cos:.3f}（质心 {centroid:.3f} / Top-{min(3,len(positives))} {top:.3f} 各占一半）')
        features = track['analysis']
        text_cosine = None
        if text_positive is not None:
            text_cosine = float(vector @ text_positive)
            if want_highlight and cand_segs is not None and len(cand_segs) >= 3:
                seg_text = cand_segs @ text_positive
                top_m = max(1, int(np.ceil(len(seg_text) * 0.30)))
                top_idx = np.argsort(seg_text)[-top_m:]
                hl_vec = cand_segs[top_idx].mean(axis=0)
                hl_norm = float(np.linalg.norm(hl_vec))
                if np.isfinite(hl_norm) and hl_norm >= 1e-8:
                    hl_text = float((hl_vec / hl_norm) @ text_positive)
                    components['highlight_text_cosine'] = round(hl_text, 5)
                    text_cosine = 0.65 * text_cosine + 0.35 * hl_text
            reasons.append(f'音频与听感描述的文本余弦相似度 {text_cosine:.3f}')
        elif style_tag_fallback:
            for tag in features.get('tags') or []:
                if isinstance(tag, dict) and tag.get('label') == style_tag_fallback:
                    text_cosine = _finite_float(tag, 'cosine')
                    if text_cosine is not None:
                        reasons.append(f'音频与预计算风格标签「{style_tag_fallback}」的余弦相似度 {text_cosine:.3f}')
                        break
        if text_cosine is not None:
            components['text_cosine'] = round(text_cosine, 5)
            # Calibrated across the full empirical MuQ-MuLan cosine range [-0.25, +0.60] without saturation.
            text_score_val = float(np.clip((text_cosine + 0.25) / 0.85, 0, 1))
            components['text_score'] = round(text_score_val * 100, 3)
        tempo_meta = tempo_metadata(features)
        components.update(tempo_meta)
        ac_score_val, ac_diag = _compute_acoustic_score_with_meta(features, active_axes_map) if w_ac > 0 else (None, None)
        if ac_score_val is not None:
            components['acoustic_score'] = round(ac_score_val * 100, 3)
            if ac_diag:
                if ac_diag.get('used_structural'):
                    components['structural_features_used'] = True
                if ac_diag.get('spike_penalty', 0.0) > 0:
                    components['spike_penalty'] = round(ac_diag['spike_penalty'] * 100, 3)
                    top_spike_key = max(ac_diag['spikes'], key=lambda k: ac_diag['spikes'][k])
                    if ac_diag['spikes'][top_spike_key] > 0:
                        components['dominant_spike'] = top_spike_key
                        components['dominant_spike_strength'] = ac_diag['spikes'][top_spike_key]
                hd = ac_diag.get('highlight_deltas') or {}
                top_hl_key = max(hd, key=lambda k: hd[k]) if hd else None
                if top_hl_key and hd[top_hl_key] > 0:
                    components['highlight_lift_axis'] = top_hl_key
                    components['highlight_lift_delta'] = hd[top_hl_key]
            if _has_acoustic_contradiction(features, active_axes_map):
                components['acoustic_contradiction'] = True
        legacy_axis_adj = axis_adjustment(features, raw_axes) if is_legacy_3axis else 0.0
        if is_legacy_3axis and any(abs(float(v)) >= 0.05 for v in raw_axes.values()):
            components['axes_adjustment'] = round(legacy_axis_adj, 3)
        total_w = w_ac + w_ref + w_txt + unrestricted_weight
        if total_w > 0:
            score = (w_ref * ref_score_val + w_txt * text_score_val + w_ac * (ac_score_val or 0.0) + unrestricted_weight) / total_w
        else:
            score = 1.0
        if negatives and (not positives or pos_strength < 1):
            cos = neg if nw else nearest_neg_cos
            penalty = 0.3 * max(0, cos) * neg_strength
            if positives:
                # The remaining fraction uses the negative-only scoring rule.
                penalty *= 1 - pos_strength
            score -= penalty
            differences.append(f'最接近负向参考的相似度 {cos:.3f}，扣 {penalty*100:.1f} 分')
        if text_negative is not None:
            cos = float(vector @ text_negative)
            penalty = 0.2 * float(np.clip((cos + 0.25) / 0.85, 0, 1))
            score -= penalty
            components['negative_text_cosine'] = round(cos, 5)
            differences.append(f'与排除条件「{plan["negative_text"]}」的相似度 {cos:.3f}，扣 {penalty*100:.1f} 分')
        vocal_adjustment = 0.0
        desired_vocals = vocal_preference(criteria.vocals)
        if 'has_vocals' in features:
            has_vocals = bool(features['has_vocals'])
            reasons.append('实测以人声演唱为主' if has_vocals else '实测以纯器乐演奏为主')
            if desired_vocals is not None:
                confidence = float(np.clip(features.get('vocal_confidence', 0), 0, 1))
                vocal_adjustment = (4 if has_vocals == desired_vocals else -25) * confidence
                components.update(vocal_adjustment=round(vocal_adjustment, 3),
                                  has_vocals=has_vocals, vocal_ratio=features.get('vocal_ratio', 0))
                differences.append(f'人声与器乐实测条件{"一致" if has_vocals == desired_vocals else "不符"}，调整 {vocal_adjustment:+.1f} 分')
        display_bpm = tempo_meta['effective_tempo_bpm'] if tempo_meta['effective_tempo_bpm'] is not None else features['tempo_bpm']
        reasons.append(f'实测节奏约 {display_bpm:g} BPM，平均电平 {features["rms_db"]:.1f} dBFS')
        if 'spectral_centroid_hz' in features:
            reasons.append(f'实测频谱重心 {features["spectral_centroid_hz"]:.1f} Hz')
        if 'dynamic_range_db' in features:
            reasons.append(f'实测动态范围 {features["dynamic_range_db"]:.1f} dB')
        # Broad vocal prompts mislabel instruments in the real recording audit.
        # Preserve their raw values in analysis, but never present them as facts.
        tags = [t for t in features['tags'] if t['label'] not in ('男声','女声','器乐') and t['cosine'] >= 0.25]
        if tags:
            reasons.append('可供试听核对的模型线索：' + '、'.join(t['label'] for t in tags[:3]) + '（相对匹配，不是确定标签）')
        else:
            differences.append('通用听感标签不够突出；人声类型不作确定判断，请结合参考相似度和试听。')
        ref_bpms = [t['analysis']['tempo_bpm'] for t in refs if t['id'] in valid_pos_ids]
        if ref_bpms:
            caveat = '' if features.get('bpm_source') == 'beat_this' else '；节拍估计可能存在倍速/半速误差'
            differences.append(f'节奏相对正向参考均值差 {features["tempo_bpm"] - float(np.mean(ref_bpms)):+.1f} BPM{caveat}')
        differences.append(f'依据 {features["sampled_seconds"]:.0f} 秒音频采样；曲内变化请结合试听判断')
        score = round(float(np.clip(score * 100 + vocal_adjustment + legacy_axis_adj, 0, 100)), 1)
        segment = best_segment(
            track,
            refs,
            valid_pos_ids,
            segment_embeddings or {},
            full_segments=full_segment_embeddings or {},
            text_positive=text_positive,
        )
        sampled_sec = features.get('full_sampled_seconds') if (segment.get('full_refined') and features.get('full_sampled_seconds')) else features['sampled_seconds']
        for idx, msg in enumerate(differences):
            if msg.startswith('依据 ') and msg.endswith('请结合试听判断'):
                differences[idx] = f'依据 {sampled_sec:.0f} 秒音频采样；曲内变化请结合试听判断'
                break
        tier = classify_tier(score, effective_cutoff)
        results.append({'track_id': track['id'], 'score': score,
                        'accepted': score >= effective_cutoff,
                        'tier': tier,
                        'reasons': reasons, 'differences': differences, 'components': components,
                        'effective_tempo_bpm': tempo_meta['effective_tempo_bpm'],
                        'raw_tempo_bpm': tempo_meta['raw_tempo_bpm'],
                        'tempo_doubled': tempo_meta['tempo_doubled'],
                        'plain_reason': plain_reason(track, refs, criteria, components, score),
                        'plain_details': plain_details(track, refs, criteria, components, score, segment), **segment})
    return sorted(results, key=lambda r: r['score'], reverse=True)


def score_tracks(tracks, embeddings, criteria, reference_tracks=None, *, segment_embeddings=None,
                 full_segment_embeddings=None, positive_weights=None, negative_weights=None,
                 axes=None, cutoff_score=None, exclude_references=False, allow_model_load=True):
    """Score candidate tracks against criteria, references, and active acoustic axes."""
    return rank(
        tracks,
        embeddings,
        criteria,
        reference_tracks=reference_tracks,
        segment_embeddings=segment_embeddings,
        full_segment_embeddings=full_segment_embeddings,
        positive_weights=positive_weights,
        negative_weights=negative_weights,
        axes=axes,
        cutoff_score=cutoff_score,
        exclude_references=exclude_references,
        allow_model_load=allow_model_load,
    )

AXIS_KEYS = ('tempo', 'energy', 'brightness', 'richness', 'vocals', 'drums', 'bass', 'mood', 'space')
AXIS_ALIASES = {'calm_energetic': 'energy', 'bright_dark': 'brightness', 'minimal_rich': 'richness'}


def effective_tempo_bpm(features):
    """Use the measured tempo as-is, independent of stem levels or other estimates."""
    bpm = features.get('tempo_bpm') if isinstance(features, dict) else None
    if isinstance(bpm, bool) or not isinstance(bpm, (int, float)) or not np.isfinite(bpm) or bpm <= 0:
        return None
    return float(bpm)


def tempo_metadata(features) -> dict:
    """Keep the original response fields for older clients."""
    bpm = effective_tempo_bpm(features)
    return {'effective_tempo_bpm': bpm, 'raw_tempo_bpm': bpm, 'tempo_doubled': False}


def acoustic_axes(features):
    """Normalized measured evidence; missing measurements remain neutral."""
    def centered(key, center, scale, source=None):
        value = (source or features).get(key)
        return float(np.clip((value - center) / scale, -1, 1)) if isinstance(value, (int, float)) and np.isfinite(value) else 0.0

    tags = {t['label']: t['cosine'] for t in features.get('tags', [])
            if isinstance(t, dict) and isinstance(t.get('cosine'), (int, float)) and np.isfinite(t['cosine'])}
    contrast = lambda positive, negative: float(np.clip(tags.get(positive, 0) - tags.get(negative, 0), -1, 1))
    stems = features.get('stems') or {}
    eff_bpm = effective_tempo_bpm(features)
    tempo_val = float(np.clip((eff_bpm - 110.0) / 45.0, -1, 1)) if eff_bpm is not None else 0.0
    rms_val = centered('rms_db', -11.0, 4.5)
    energy_tag = contrast('有力', '舒缓')
    energy_val = float(np.clip(0.8 * rms_val + 0.2 * energy_tag, -1, 1)) if energy_tag != 0.0 else rms_val
    return {
        'tempo': tempo_val,
        'energy': energy_val,
        'brightness': centered('spectral_centroid_hz', 2000.0, 1200.0),
        'richness': .7 * centered('dynamic_range_db', 10, 15) + .3 * contrast('有力', '空灵'),
        'vocals': centered('vocal_ratio', .14, .12),
        'drums': centered('drums', .22, .14, stems),
        'bass': centered('bass', .20, .12, stems),
        'mood': contrast('明亮', '忧郁'),
        'space': contrast('空灵', '有力'),
    }


def axis_adjustment(features, axes):
    if any(key in axes for key in AXIS_KEYS):
        values = acoustic_axes(features)
        normalized = {AXIS_ALIASES.get(key, key): value for key, value in axes.items() if key in AXIS_ALIASES}
        normalized.update({key: value for key, value in axes.items() if key in AXIS_KEYS})
        # A single axis remains useful; simultaneous axes cannot dominate the
        # reference similarity. Zero is genuinely off, including all-neutral UI.
        score = sum(float(np.clip(value, -1, 1)) * values[key] * (8 / 3) for key, value in normalized.items())
        return float(np.clip(score, -12, 12))
    # Preserve scores of existing standards containing only the original axes.
    tags = {t['label']: t['cosine'] for t in features.get('tags', [])}
    energy = np.clip((features.get('tempo_bpm', 110) - 110) / 80, -1, 1) * .6 + np.clip((features.get('rms_db', -20) + 20) / 15, -1, 1) * .4
    # The visible axis runs from subdued (-1) to bright (+1).
    brightness = np.clip((features.get('spectral_centroid_hz', 2000) - 2000) / 2500, -1, 1)
    richness = np.clip((features.get('dynamic_range_db', 10) - 10) / 15, -1, 1) * .7 + np.clip(tags.get('有力', 0) - tags.get('空灵', 0), -1, 1) * .3
    values = {'calm_energetic': energy, 'bright_dark': brightness, 'minimal_rich': richness}
    return float(np.clip(sum(np.clip(axes.get(k, 0), -1, 1) * v * (8 / 3) for k, v in values.items()), -8, 8))

def _pick_segments(track, segments, full_segments):
    tid = track['id']
    analysis = track.get('analysis') or {}
    if full_segments and tid in full_segments:
        full_windows = analysis.get('full_windows') or []
        full_vec = full_segments[tid]
        if len(full_windows) == full_vec.shape[0]:
            return full_vec, full_windows, True
    if segments and tid in segments:
        windows = analysis.get('windows') or []
        coarse_vec = segments[tid]
        if len(windows) == coarse_vec.shape[0]:
            return coarse_vec, windows, bool(analysis.get('full_track_coverage'))
    return None, [], False


def best_segment(track, refs, positive_ids, segments, *, full_segments=None, text_positive=None):
    lookup = {t['id']: t for t in refs}
    def start(t, i=0):
        windows = (t.get('analysis') or {}).get('windows') or []
        return max(0.0, float(windows[i].get('start', 0))) if i < len(windows) else 0.0
    first = next((lookup[i] for i in positive_ids if i in lookup), {})
    result = {'best_segment_start': start(track), 'best_ref_track_id': first.get('id'),
              'best_ref_segment_start': start(first), 'segment_fallback': True,
              'segment_curve': [], 'full_refined': False}
    candidate, cand_windows, cand_is_full = _pick_segments(track, segments, full_segments)
    if candidate is None:
        return result

    ref_items = []
    for ref_id in positive_ids:
        if ref_id not in lookup:
            continue
        ref_vec, ref_windows, _ = _pick_segments(lookup[ref_id], segments, full_segments)
        if ref_vec is not None:
            ref_items.append((ref_id, ref_vec, ref_windows))

    if ref_items:
        best = -float('inf')
        best_info = None
        per_window_best = np.full(candidate.shape[0], -float('inf'), dtype=np.float32)
        for ref_id, reference, ref_windows in ref_items:
            matrix = candidate @ reference.T
            per_window_best = np.maximum(per_window_best, matrix.max(axis=1))
            i, j = np.unravel_index(np.argmax(matrix), matrix.shape)
            if matrix[i, j] > best:
                best = float(matrix[i, j])
                best_info = (ref_id, int(i), int(j), ref_windows)
        ref_id, best_i, best_j, best_ref_windows = best_info
        curve = [
            {'start': round(float(w.get('start', 0.0)), 3),
             'seconds': round(float(w.get('seconds', 10.0)), 3),
             'score': round(float(score_val), 5)}
            for w, score_val in zip(cand_windows, per_window_best)
        ]
        return {
            'best_segment_start': max(0.0, float(cand_windows[best_i].get('start', 0.0))),
            'best_ref_track_id': ref_id,
            'best_ref_segment_start': max(0.0, float(best_ref_windows[best_j].get('start', 0.0))),
            'segment_fallback': False,
            'segment_curve': curve,
            'full_refined': cand_is_full,
        }

    if text_positive is not None and not positive_ids:
        scores = candidate @ text_positive
        best_i = int(np.argmax(scores))
        curve = [
            {'start': round(float(w.get('start', 0.0)), 3),
             'seconds': round(float(w.get('seconds', 10.0)), 3),
             'score': round(float(score_val), 5)}
            for w, score_val in zip(cand_windows, scores)
        ]
        return {
            'best_segment_start': max(0.0, float(cand_windows[best_i].get('start', 0.0))),
            'best_ref_track_id': None,
            'best_ref_segment_start': 0.0,
            'segment_fallback': False,
            'segment_curve': curve,
            'full_refined': cand_is_full,
        }

    return result

PROSE_JARGON = re.compile(r'Session|Scope|Command Bus|ProfileVersion|余弦|margin|dBFS|Hz|BPM|质心|Top-\d+|FLIP|DPAPI|xeapi|API|Base URL|Token|VRAM|动态范围|频谱重心|HDemucs|Beat\s*This|BF16|FP32|stems?', re.I)


def reference_title(refs, ids):
    lookup = {t['id']: t for t in refs}
    value = next((lookup[i].get('title', '参考歌曲') for i in ids if i in lookup), '参考歌曲')
    # Metadata is untrusted prose: sanitize before truncation to avoid leaking jargon
    # and never leave an unclosed book-title mark inside 《...》.
    sanitized = PROSE_JARGON.sub('', value).strip()
    truncated = len(sanitized) > 14
    cleaned = sanitized[:14].rstrip(' -—·,:;，。/(')
    if cleaned.count('《') > cleaned.count('》'):
        cleaned = cleaned[:cleaned.rfind('《')].rstrip(' -—·,:;，。/(')
        truncated = True
    if not cleaned:
        return '参考歌曲'
    return f'{cleaned}…' if truncated else cleaned


def plain_reason(track, refs, criteria, components, score):
    if components.get('vocal_adjustment', 0) < 0:
        return ('这首主要是器乐演奏，与你想听的人声不太相符' if not components['has_vocals'] else
                '这首有人声演唱，与你想听的纯器乐不太相符')
    mode = components.get('filter_mode', 'style')
    ac_score = components.get('acoustic_score')
    tempo = effective_tempo_bpm(track.get('analysis') or {}) or 110.0
    neg_ids = [components['nearest_negative_id']] if components.get('nearest_negative_id') else criteria.negative_ids
    pos_ids = [components['nearest_positive_id']] if components.get('nearest_positive_id') else criteria.positive_ids
    has_neg_pull = (
        components.get('negative_cosine', -1) > components.get('positive_cosine', 0)
        or components.get('negative_extra_penalty', 0) >= 8
    )
    if (
        mode in ('acoustic', 'hybrid')
        and components.get('spike_penalty', 0) >= 12
        and components.get('dominant_spike_strength', 0) >= 0.45
    ):
        spike_kind = components.get('dominant_spike')
        if spike_kind == 'drums':
            return '中段鼓点突刺偏强，和你想听的轻柔听感不太合'
        if spike_kind == 'vocals':
            return '中段包含较强人声段落，和你想听的听感不太合'
        return '中段起伏与能量突刺偏强，建议先试听确认'
    if has_neg_pull and neg_ids:
        neg_title = reference_title(refs, neg_ids)
        if (
            mode in ('acoustic', 'hybrid')
            and ac_score is not None
            and ac_score >= 72
            and score >= 45
            and not components.get('acoustic_contradiction')
        ):
            return f'节奏和能量对味，但略像避开的《{neg_title}》'
        return f'和你想避开的《{neg_title}》有点像，建议先听听'
    if criteria.positive_ref_strength and criteria.positive_ids:
        pos_title = reference_title(refs, pos_ids)
        if score < 40:
            return f'和你喜欢的《{pos_title}》风格差别较大，可以按需跳过'
        if mode in ('acoustic', 'hybrid') and ac_score is not None and ac_score >= 68 and score >= 65 and not components.get('acoustic_contradiction'):
            if components.get('highlight_lift_delta', 0) >= 0.12:
                lead = '副歌鼓点有力' if components.get('highlight_lift_axis') == 'drums' else '高潮能量充沛'
                return f'{lead}，也贴近你喜欢的《{pos_title}》'
            return f'听感很契合，也贴近你喜欢的《{pos_title}》'
        if mode in ('acoustic', 'hybrid') and ac_score is not None and ac_score >= 62 and not components.get('acoustic_contradiction'):
            return f'听感比较对味，和《{pos_title}》有几分相似'
        ending = '节奏偏舒缓' if tempo < 115 else '律动较明快'
        if score < 65:
            return f'和《{pos_title}》有几分相似，整体{ending}'
        return f'听感很贴近你喜欢的《{pos_title}》，{ending}'
    if mode in ('acoustic', 'hybrid') and ac_score is not None:
        if score >= 65 and ac_score >= 65:
            if components.get('highlight_lift_delta', 0) >= 0.12:
                lead = '副歌鼓点有力' if components.get('highlight_lift_axis') == 'drums' else '高潮能量充沛'
                return f'{lead}，整体听感很贴合你的要求'
            return '节奏与整体听感很贴合你的要求，推荐优先试听'
        if score >= 45:
            return '部分听感维度比较契合你的要求，可以听听再决定'
        return '整体听感和你设定的方向还有些距离，可以按需跳过'
    if any([getattr(criteria, 'model_prompt', ''), criteria.description, criteria.style, criteria.mood, criteria.energy, criteria.rhythm, criteria.vocals, criteria.melody]):
        if components.get('text_cosine', 0) < .2:
            return '和你描述的感觉还有些距离，可以听听再决定'
        if components.get('text_cosine', 0) < .3:
            return '整体氛围比较接近你描述的感觉，可以听听再决定'
        return '整体氛围贴合你描述的感觉，可以听听再决定'
    if 'axes_adjustment' in components:
        adj = components.get('axes_adjustment', 0)
        if adj >= 1.0:
            return '整体听感比较贴合你的滑块调节，可以听听再决定'
        if adj <= -1.0:
            return '整体听感和你的滑块调节有些距离，可以听听再决定'
        return '已按你的听感调节重新排序，可以先听听这首歌'
    return '还没有设定喜欢的感觉，可以先听听这首歌'


def plain_details(track, refs, criteria, components, score, segment):
    features = track.get('analysis') or {}
    details = []
    if components.get('vocal_adjustment', 0) < 0:
        details.append('这首主要是器乐演奏，暂不符合想听人声的要求' if not components['has_vocals'] else
                       '这首包含人声演唱，暂不符合纯器乐的要求')
    if criteria.positive_ref_strength and criteria.positive_ids and score < 40:
        details.append('整体风格与喜欢的参考歌差别较大，片段试听仅供你自己比较')
    elif segment['best_ref_track_id'] and not segment['segment_fallback']:
        seconds = int(segment['best_ref_segment_start'])
        title = reference_title(refs, [segment['best_ref_track_id']])
        details.append(f'可与《{title}》第 {seconds // 60}:{seconds % 60:02d} 附近对比试听')
    elif not segment['segment_fallback']:
        seconds = int(segment['best_segment_start'])
        details.append(f'最贴合描述的片段在第 {seconds // 60}:{seconds % 60:02d} 附近，可直接落针试听')
    elif segment['segment_fallback']:
        details.append('还没有可比较的片段记录，从开头附近试听')
    tempo = effective_tempo_bpm(features) or 0.0
    details.append('节奏估计偏舒缓，以实际听感为准' if 0 < tempo < 115 else
                   '节奏估计较明快，以实际听感为准' if tempo >= 115 else '暂时听不出稳定节拍，可以自行试听')
    sampled = max(0, float(features.get('full_sampled_seconds') if (segment.get('full_refined') and features.get('full_sampled_seconds')) else features.get('sampled_seconds', 0)))
    if features.get('full_track_coverage') or segment.get('full_refined'):
        details.append(f'已完成全曲约 {sampled:.0f} 秒逐段聆听，可直接落针试听')
    else:
        details.append(f'已聆听约 {sampled:.0f} 秒音频片段，整首歌的变化请结合试听判断')
    return details[:3]
