"""Request-local UI language. Persist original data and translate display fields on output."""
from contextvars import ContextVar
import re

from .messages_en import MESSAGES

english = ContextVar('tuneseek_english', default=False)


def prefers_english(request):
    # EventSource cannot send a custom Accept-Language header.
    if request.url.path == '/api/events' and 'lang' in request.query_params:
        return request.query_params['lang'].lower().split('-', 1)[0] == 'en'
    best, selected = 0.0, 'zh'
    for part in request.headers.get('accept-language', '').lower().split(','):
        tag, _, weight = part.strip().partition(';')
        lang = tag.strip().split('-', 1)[0]
        if lang not in ('en', 'zh'):
            continue
        try:
            q = float(weight.strip().removeprefix('q=')) if weight else 1.0
        except ValueError:
            continue
        if best < q <= 1.0:
            best, selected = q, lang
    return selected == 'en'


# Full matches are deliberate. Captures such as quoted song titles are opaque.
_TEMPLATES = (
    (r'全曲逐段分析中：正在聆听 (.+)', 'Analyzing “{}”'),
    (r'已完成 (\d+) 项主题语义缓存，分类结果已更新。?', 'Theme descriptions cached: {}. Categories updated.'),
    (r'已将 (\d+) 首每日推荐曲目加入后台预分析队列，不影响前台筛选。', 'Daily Picks queued for background analysis: {}. You can keep filtering.'),
    (r'已提交本批 (\d+) 首待分析曲目，剩余 (\d+) 首可在本批完成后再次点击分析。', 'Queued: {}. Remaining: {}. Start another batch when this one finishes.'),
    (r'已启动 (\d+) 首每日推荐曲目的全曲音频分析。', 'Daily Picks analysis started. Tracks: {}.'),
    (r'已同步今日每日推荐共 (\d+) 首（原声主题保留全部推荐）', 'Daily Picks synced: {} tracks. Original keeps all tracks.'),
    (r'已同步今日每日推荐共 (\d+) 首，其中 (\d+) 首符合「(.+)」', 'Daily Picks synced: {} tracks. {} match “{}”.'),
    (r'已同步今日每日推荐共 (\d+) 首，「(.+)」尚待完成参考或语义分析后再分类', 'Daily Picks synced: {} tracks. Waiting for analysis to match “{}”.'),
    (r'今日每日推荐共 (\d+) 首，暂无符合「(.+)」的曲目，将回退播放主题曲《(.+)》', 'None of today’s {} picks match “{}”. Playing the theme song “{}”.'),
    (r'今日每日推荐共 (\d+) 首，暂无符合「(.+)」的曲目，且回退主题曲《(.+)》当前不可播放', 'None of today’s {} picks match “{}”. The theme song “{}” is unavailable.'),
    (r'今日每日推荐共 (\d+) 首，暂无符合「(.+)」的曲目，且该主题尚未设置主题曲', 'None of today’s {} picks match “{}”. No theme song is set.'),
    (r'(\d+) 首歌曲未能确认写入，请检查平台权限后重试。', 'Unconfirmed tracks: {}. Check permissions and try again.'),
    (r'平台响应 (\d+)', 'NetEase returned {}'),
    (r'有多首同名的《(.+)》，请告诉我歌手或在列表中选择具体版本。', 'Several tracks are named “{}”. Specify the artist or choose a version.'),
    (r'模型接口返回 HTTP (\d+)，请检查 Key 和模型访问权限。', 'The model returned HTTP {}. Check the key and access permissions.'),
    (r'模型接口返回 HTTP (\d+)，请检查 Base URL、模型名称、余额或服务状态。', 'The model returned HTTP {}. Check the base URL, model, balance and service status.'),
    (r'网易云：.+（(-?\d+)）。请检查登录、账号权限或稍后重试。', 'NetEase error {}. Check sign-in and permissions or try again later.'),
    (r'不支持的听感维度：(.+)', 'Unsupported sound dimension: {}'),
    (r'听感维度 (.+) 须(?:为 -1 到 1 之间的有效数值|在 -1.0 到 1.0 之间)。', '{} must be between -1 and 1.'),
    (r'参考歌曲 (.+) 的权重须(?:为 0.2 到 2.0 之间的有效数值|在 0.2 到 2.0 之间)。', 'Reference weight for {} must be between 0.2 and 2.0.'),
    (r'criteria\.(\w+) 的权重值须在 0.2 到 2.0 之间。', 'Weights in {} must be between 0.2 and 2.0.'),
    (r'criteria\.(\w+) 须为歌曲权重映射对象。', '{} must map track IDs to weights.'),
    (r'criteria\.(\w+) 的键须为非空歌曲 ID 字符串。', '{} must use nonempty track IDs.'),
    (r'(?:criteria\.\w+ |[正负]向参考歌曲)须为字符串列表。', 'Expected a list of reference track IDs.'),
    (r'(?:criteria\.\w+ |[正负]向参考歌曲)最多包含 (\d+) 首歌曲。', 'Maximum number of reference tracks: {}.'),
    (r'(?:criteria\.\w+ |[正负]向参考歌曲)中的每一项都须为非空歌曲 ID 字符串。', 'Each reference must have a nonempty track ID.'),
    (r'听感筛选条件无效：.+', 'Invalid filter settings. Check values and reference tracks.'),
    (r'(?:图片文件无法安全读取，请上传正常|请上传有效)的 PNG 或 WebP 图片。', 'Upload a valid PNG or WebP image.'),
    (r'(?:图片文件无法安全读取，请上传正常|请上传有效)的 PNG、JPG 或 WebP 图片。', 'Upload a valid PNG, JPG or WebP image.'),
    (r'节奏和能量对味，但略像避开的《(.+)》', 'Good rhythm and energy, with some similarity to “{}” on your avoid list.'),
    (r'和你想避开的《(.+)》有点像，建议先听听', 'Some resemblance to “{}” on your avoid list. Listen before deciding.'),
    (r'和你喜欢的《(.+)》风格差别较大，可以按需跳过', 'The style differs from your reference “{}”. You may want to skip it.'),
    (r'副歌鼓点有力，也贴近你喜欢的《(.+)》', 'Strong drums in the chorus and a sound close to “{}”.'),
    (r'高潮能量充沛，也贴近你喜欢的《(.+)》', 'An energetic peak and a sound close to “{}”.'),
    (r'听感很契合，也贴近你喜欢的《(.+)》', 'A close match to your preferences and to “{}”.'),
    (r'听感比较对味，和《(.+)》有几分相似', 'A good match with some similarities to “{}”.'),
    (r'和《(.+)》有几分相似，整体节奏偏舒缓', 'Some similarities to “{}”, with a relaxed tempo.'),
    (r'和《(.+)》有几分相似，整体律动较明快', 'Some similarities to “{}”, with a brisk groove.'),
    (r'听感很贴近你喜欢的《(.+)》，节奏偏舒缓', 'Close to your reference “{}”, with a relaxed tempo.'),
    (r'听感很贴近你喜欢的《(.+)》，律动较明快', 'Close to your reference “{}”, with a brisk groove.'),
    (r'副歌鼓点有力，整体听感很贴合你的要求', 'Strong drums in the chorus. The track closely matches your preferences.'),
    (r'高潮能量充沛，整体听感很贴合你的要求', 'A strong burst of energy. The track closely matches your preferences.'),
    (r'可与《(.+)》第 (\d+:\d+) 附近对比试听', 'Compare with “{}” around {}.'),
    (r'最贴合描述的片段在第 (\d+:\d+) 附近，可直接落针试听', 'Listen around {} for the closest match.'),
    (r'已完成全曲约 (\d+) 秒逐段聆听，可直接落针试听', 'Analyzed the full track (about {} seconds). Click the waveform to listen.'),
    (r'已聆听约 (\d+) 秒音频片段，整首歌的变化请结合试听判断', 'Sampled about {} seconds. Listen for changes elsewhere in the track.'),
    (r'依据 (\d+) 秒音频采样；曲内变化请结合试听判断', 'Based on {} seconds of audio. Listen to check changes across the track.'),
    (r'实测节奏约 (\S+) BPM，平均电平 (\S+) dBFS', 'Estimated tempo: {} BPM. Average level: {} dBFS.'),
    (r'实测频谱重心 (\S+) Hz', 'Spectral centroid: {} Hz'),
    (r'实测动态范围 (\S+) dB', 'Dynamic range: {} dB'),
    (r'音频与听感描述的文本余弦相似度 (\S+)', 'Audio–text cosine similarity: {}'),
    (r'音频与预计算风格标签「(.+)」的余弦相似度 (\S+)', 'Cosine similarity to style tag “{}”: {}'),
    (r'与 (\d+) 首正向标准稳健音频余弦 (\S+)（质心 (\S+) / Top-(\d+) (\S+) 各占一半）', 'Positive references: {}. Cosine similarity: {} (equal weights for centroid {} and top {} average {}).'),
    (r'负向标准稳健余弦 (\S+)；正负相对边界 (\S+)；负向极近额外扣 (\S+) 分（参考分内）', 'Negative reference similarity: {}. Margin: {}. Extra reference penalty: {} points.'),
    (r'最接近负向参考的相似度 (\S+)，扣 (\S+) 分', 'Similarity to nearest negative reference: {}. Penalty: {} points.'),
    (r'与排除条件「(.+)」的相似度 (\S+)，扣 (\S+) 分', 'Similarity to excluded “{}”: {}. Penalty: {} points.'),
    (r'人声与器乐实测条件一致，调整 (\S+) 分', 'Vocals match the request. Adjustment: {} points.'),
    (r'人声与器乐实测条件不符，调整 (\S+) 分', 'Vocals differ from the request. Adjustment: {} points.'),
    (r'节奏相对正向参考均值差 (\S+) BPM', 'Tempo difference from positive reference average: {} BPM.'),
    (r'节奏相对正向参考均值差 (\S+) BPM；节拍估计可能存在倍速/半速误差', 'Tempo difference from positive reference average: {} BPM. Estimated tempo may be doubled or halved.'),
    (r'调到保留 (\d+) 首', 'Keep top {}'),
    (r'将入选分数线调到 (\S+) 分', 'Set cutoff to {}'),
    (r'已读取 (\d+) 张歌单', 'Playlists loaded: {}'),
    (r'曲库检索匹配 (\d+) 首（返回 (\d+) 首）', 'Library matches: {}. Showing {}.'),
    (r'曲库共匹配 (\d+) 首（展示前 (\d+) 首，曲库总计 (\d+) 首）', 'Matches: {}. Showing the first {}. Library size: {}.'),
    (r'已将「(.+)」(\d+) 首入库', 'Imported from “{}”: {} tracks'),
    (r'新增 (\d+) 首，当前范围 (\d+) 首', 'Added: {}. Selected: {}.'),
    (r'已为你新增 (\d+) 首歌曲，当前范围共 (\d+) 首。', 'Added: {}. Selected: {}.'),
    (r'移出 (\d+) 首，当前范围 (\d+) 首', 'Removed: {}. Selected: {}.'),
    (r'范围：(\d+) 首', 'Selected: {}'),
    (r'更像 (\d+) 首，避开 (\d+) 首', 'Positive references: {}. Negative references: {}.'),
    (r'试听「(.+)」（从 (\d+) 秒起）', 'Preview “{}” from {} seconds'),
    (r'试听「(.+)」', 'Preview “{}”'),
    (r'为「(.+)」匹配本地同名文件', 'Find a local recording of “{}”'),
    (r'保存本地歌单「(.+)」', 'Save local playlist “{}”'),
    (r'已为你保存本地歌单「(.+)」。', 'Prepared the local playlist “{}”.'),
    (r'已将当前听感保存为自定义主题「(.+)」', 'Saved your preferences as “{}”.'),
    (r'已(?:为你)?保存自定义主题「(.+)」。?', 'Saved custom theme “{}”.'),
    (r'已将《(.+)》设为「(.+)」的主题曲', 'Set “{}” as the theme song for “{}”.'),
    (r'已清空「(.+)」的主题曲', 'Cleared the theme song for “{}”.'),
    (r'新建对话「(.+)」', 'New chat “{}”'),
    (r'重命名对话为「(.+)」', 'Rename chat to “{}”'),
    (r'切换到历史对话「(.+)」', 'Switch to chat “{}”'),
    (r'新建文件夹「(.+)」', 'New folder “{}”'),
    (r'重命名文件夹为「(.+)」', 'Rename folder to “{}”'),
    (r'将 (\d+) 首歌移入文件夹', 'Tracks to move: {}'),
    (r'已导入 (\d+) 首', 'Tracks imported: {}'),
    (r'已从 (\d+) 首中随机抽取并导入 (\d+) 首', 'Tracks available: {}. Randomly imported: {}.'),
    (r'跳转播放进度至 (\d+) 秒', 'Seek to {} seconds'),
    (r'调节音量至 (\d+)%', 'Set volume to {}%'),
    (r'筛选松紧 (\S+)（入选线 (\S+) 分）', 'Strictness {} (cutoff {})'),
)
_PATTERNS = [(re.compile(pattern), result) for pattern, result in _TEMPLATES]
_TAGS = {'钢琴': 'piano', '吉他': 'guitar', '电子': 'electronic', '摇滚': 'rock',
         '古典': 'classical', '爵士': 'jazz', '舒缓': 'relaxed', '有力': 'powerful',
         '空灵': 'airy', '明亮': 'bright', '忧郁': 'melancholy'}


def translate(value, _depth=0):
    if _depth > 3 or not isinstance(value, str) or value.isascii():
        return value
    if value in MESSAGES:
        return MESSAGES[value]
    if value.startswith('Value error, '):
        return 'Value error, ' + translate(value[13:], _depth + 1)
    m = re.fullmatch(r'完成 (\d+) 首(真实音频分析|每日推荐音频分析)(?:（含 (\d+) 首全曲逐段特征）)?；(\d+) 首(未参与|暂不可播已跳过)', value)
    if m:
        kind = 'Daily Picks' if m[2].startswith('每日') else 'Tracks'
        full = f' Full tracks: {m[3]}.' if m[3] else ''
        return f'{kind} analyzed: {m[1]}.{full} Skipped: {m[4]}.'
    m = re.fullmatch(r'参考歌曲「(.+)」无法分析：(.+)', value)
    if m:
        return f'Could not analyze reference “{m[1]}”. {translate(m[2], _depth + 1)}'
    m = re.fullmatch(r'刷新失败（(.+)），已保留今日本地缓存的 (\d+) 首每日推荐。', value)
    if m:
        return f'Could not refresh Daily Picks. {translate(m[1], _depth + 1)} Kept {m[2]} cached tracks.'
    m = re.fullmatch(r'可供试听核对的模型线索：(.+)（相对匹配，不是确定标签）', value)
    if m:
        return 'Possible tags to check by ear: ' + ', '.join(_TAGS.get(tag, tag) for tag in m[1].split('、'))
    m = re.fullmatch(r'(?:为你)?打开「([^」]+)」(。.*)?', value)
    if m and m[1] in MESSAGES:
        return f'Opening {MESSAGES[m[1]]}' + ('.' if m[2] else '')
    m = re.fullmatch(r'已为你调整(.+)。|调整外观：(.+)|切换到(?!历史对话)(.+)|为你调整(.+)。', value)
    if m:
        return 'Adjust ' + translate(next(part for part in m.groups() if part is not None), _depth + 1)
    m = re.fullmatch(r'主题「(.+)」', value)
    if m:
        return f'Theme “{m[1]}”'
    for pattern, result in _PATTERNS:
        hit = pattern.fullmatch(value)
        if hit:
            return result.format(*hit.groups())
    if re.fullmatch(r'[\u4e00-\u9fff]+ [+-]?\d+(?:\.\d+)?%?', value):
        label, number = value.split(' ', 1)
        return f'{MESSAGES.get(label, label)} {number}'
    if not any(mark in value for mark in '《「“"'):
        for separator in ('，', '、'):
            if separator in value:
                parts = value.split(separator)
                translated = [translate(part, _depth + 1) for part in parts]
                if all(a != b for a, b in zip(parts, translated)):
                    return ', '.join(translated)
    return value


# FastAPI has already serialized models at this boundary. Skip all user-owned
# payloads and command arguments. Never translate a title, tag ID or criterion.
_TEXT_FIELDS = frozenset({
    'message', 'error', 'detail', 'msg', 'playability_hint', 'restricted_reason',
    'plain_reason', 'explanation', 'reply', 'thinking',
})
_LIST_FIELDS = frozenset({'plain_details', 'reasons', 'differences', 'warnings', 'suggestions'})
_OPAQUE = frozenset({
    'payload', 'messages', 'history', 'arguments', 'criteria', 'analysis', 'components',
    'axes', 'windows', 'features', 'track_ids', 'score_history', 'overrides',
})


def display_data(data, parent=''):
    """Make a localized copy, including when multiple SSE clients share a payload."""
    if isinstance(data, list):
        return [display_data(row, parent) for row in data]
    if not isinstance(data, dict):
        return data
    out = data.copy()
    for key, value in data.items():
        if key in _OPAQUE:
            continue
        if isinstance(value, (list, dict)):
            if key in _LIST_FIELDS and isinstance(value, list):
                out[key] = [translate(item) for item in value]
            else:
                out[key] = display_data(value, key)
        elif key in _TEXT_FIELDS or (
            (parent == 'checks' and key == 'name')
            or (parent == 'confirmation_card' and key in ('title', 'summary'))
            or (parent == 'actions' and key == 'description')
            or (parent == 'plan_steps' and key in ('label', 'receipt'))
            or (parent == 'entities' and key == 'label' and data.get('kind') != 'track')
        ):
            out[key] = translate(value)
    if 'thinking' in data and out.get('actions'):
        out['thinking'] = '\n'.join(action.get('detail', '') for action in out['actions'])
    return out
