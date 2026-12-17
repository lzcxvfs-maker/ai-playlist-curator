"""Local help for TuneSeek. Only static product instructions live in this index."""
from functools import lru_cache
from pathlib import Path
import re
import unicodedata


_GUIDE = Path(__file__).with_name("agent_knowledge") / "PRODUCT.md"


def _normalize(text: str) -> str:
    return unicodedata.normalize("NFKC", text).casefold().strip()


def _compact(text: str) -> str:
    return re.sub(r"[\s「」『』《》“”/]+", "", _normalize(text))


@lru_cache(maxsize=1)
def _sections() -> tuple[tuple[str, tuple[str, ...], str], ...]:
    sections = []
    for chunk in _GUIDE.read_text(encoding="utf-8").split("\n## ")[1:]:
        title, tags, body = chunk.strip().split("\n", 2)
        terms = (title, *tags.removeprefix("检索词：").split())
        sections.append((title, tuple(dict.fromkeys(map(_compact, terms))), body.strip()))
    return tuple(sections)


# These labels often describe where the user already is or a page they explicitly
# do not want opened. Prefer the requested control over the surrounding page.
_GENERAL = frozenset("设置 怎么设置 首页 帮助 教程 怎么用 这个网站 这个网页".split())
_CONTEXT = _GENERAL.union("工作台 主题 歌单 网易云歌单 云歌单 云端歌单 筛选条件 筛选结果 已选 桌面与引导".split())


def _matches(text: str, *, multiple: bool = False) -> list[tuple[str, str]]:
    query = _compact(text)
    ranked = []
    for title, terms, body in _sections():
        hits = [term for term in terms if term in query]
        if hits:
            best = max(hits, key=lambda term: (term not in _CONTEXT, len(term)))
            score = len(best) + 0.25 * min(len(hits), 3) if best not in _CONTEXT else 0
            if best in _GENERAL:
                score = -1
            ranked.append((score, query.index(best), best, title, body))
    ranked.sort(key=lambda entry: (-entry[0], entry[1]))
    # A mention of “网易云歌单” by itself doesn't also ask about “歌单”.
    results = []
    for entry in ranked:
        _, _, best, _, _ = entry
        if results and best in _GENERAL:
            continue
        if any(best in longer and longer != best and query.count(best) == 1
               for _, _, longer, _, _ in results):
            continue
        results.append(entry)
        if len(results) == 4:
            break
    if multiple and len(results) > 1:
        # Keep the order of the questions, omitting a generic page introduction.
        specific = [entry for entry in results if entry[3] not in {"设置入口", "首页与对话", "产品概览"}]
        results = sorted(specific or results, key=lambda entry: entry[1])
    return [(title, body) for _, _, _, title, body in results]


def knowledge_for(text: str) -> str:
    """Return the relevant guide sections, without forwarding the query or the index."""
    matches = _matches(text)
    if not matches:
        title, _, body = _sections()[0]
        matches = [(title, body)]
    return "\n\n".join(f"【{title}】\n{body}" for title, body in matches)


_QUESTION = re.compile(
    r"怎么|怎样|如何|咋|为什么|为啥|在哪|到哪|哪里|哪儿|哪个(?:位置|页面|按钮|菜单)|从哪|去哪|"
    r"什么地方|找不到|没找到|没看到|入口呢|入口[?]|点哪|选哪一项|是哪首|是干什么|"
    r"是什么|什么是|什么意思|是啥|什么用|有什么|有啥|区别|有何|干嘛|能做什么|能干什么|"
    r"你会什么|能帮我什么|有哪些|什么功能|多少[张兆首]|几张图|(?:有|了)几[首张]|多大|支持.{0,6}格式|"
    r"教我|讲解|介绍|讲讲|解释|说明一下|告诉我|想知道|想了解|说说|用法|教程|入门|操作步骤|使用说明|使用指南|"
    r"会不会|能不能|可不可以|是否|是不是|有没有|了没有|[吗呢][?。]?$|^帮助[?。]?$"
)
_ACTION = (
    r"打开|点开|展开|收起|跳到|进入|带我去|带我到|切到|切换|回到|返回|播放|放一首|放一下|试听|暂停|继续播放|"
    r"调到|调成|改成|改名|换成|设为|设置为|关闭|关掉|开启|启用|禁用|保存|存为|创建|新建|发布|"
    r"导出|删除|导入|上传|添加|加入|移出|移除|去掉|抽取|随机(?:抽|挑)|(?:抽|选|挑)[一二三四五六七八九十几\d]|"
    r"开始|重筛|重新筛选|筛出|停止|撤销|重做|应用|套用|同步|刷新|清空|重置|"
    r"(?:来|挑|筛|选|找|安排|推荐)(?:几首|点|些|一组|一批|一份|一版|一首)|挑挑|挑一挑|挑歌|看着挑"
)
_DIRECT_ACTION = re.compile(
    rf"(?:^|[,。!?;]|并且|然后|顺便|同时|接着|并|再)\s*"
    rf"(?P<prefix>(?:请问|请|麻烦|能不能|可不可以|能否|能|可以|也|先|直接|帮我|帮忙|替我|给我|你|现在|一下|就|我要)*)"
    rf"(?:(?:把|从)[^,。!?;]{{1,36}}?)?(?:{_ACTION})"
)
_EXPLAIN = re.compile(
    r"只(?:要|需|需要|想|想要)?(?:你)?(?:给我|跟我)?(?:讲|解释|说|回答|告诉|说明|了解|问|知道|看说明|介绍|教我)|"
    r"(?:别|不要|不用|不需要|无需|禁止|不必)(?:你|帮我|替我|实际|自动|直接|做任何|进行任何|执行任何)*"
    r"(?:操作|执行|动手|动页面|切页|跳转)|只读(?:模式|[,。;]|$)|我自己(?:操作|来点|动手)"
)
_FOLLOW_UP = re.compile(r"[,。!?;]\s*(?:分别|具体|到底)?(?:怎么|怎样|如何|在哪|哪里|有何|有什么|会不会)")
_NEXT = re.compile(r"[,。;?!]|然后|接着|并(?:且)?|再(?:讲|说|告诉|解释)")


def explanation_only(text: str) -> bool:
    """Separate requests for guidance from commands, including mixed turns."""
    # A track or playlist title can itself be phrased as a question.
    query = re.sub(r"《[^》]*》", "《》", _normalize(text))
    if _EXPLAIN.search(query) or re.search(r"(?:先|只|就)(?:想)?看(?:看|一眼)(?:这批|这里|里面|歌单里)?(?:有(?:些|哪|什么)|都有哪些)(?!.*(?:再|然后|接着|并且))", query):
        return True
    if not _QUESTION.search(query):
        return False
    for action in _DIRECT_ACTION.finditer(query):
        rest = query[action.end():]
        clause = _NEXT.split(rest, maxsplit=1)[0]
        # “如何保存并切换主题” asks about both steps, including the button “保存并切换”.
        before = re.split(r"[,。;?!]", query[:action.start()])[-1]
        if not action["prefix"] and re.search(r"怎么|如何|怎样|教我", before):
            continue
        # “打开设置后，怎么换主题” describes a path. “打开设置，再讲讲主题” requests both.
        if re.search(r"(?:后|时|了|完|的话|按钮|入口|行为)\s*$", clause):
            continue
        if re.search(r"帮我|替我|给我|麻烦|直接|请(?!问)|你|先", action["prefix"]):
            return False
        if _QUESTION.search(clause) or _FOLLOW_UP.match(rest, len(clause)):
            continue
        if not re.search(r"能不能|可不可以|请问", action["prefix"]):
            return False
    return True


_LIVE = re.compile(
    r"《.+?》|第[一二三四五六七八九十\d]+(?:首|名)|这首|那首|这几首|哪首|哪几首|"
    r"进度到|分析完了吗|还剩|现在(?:是|在|有|选|用|播放)|当前(?:是|有|选|用|播放)|"
    r"有没有.{0,12}(?:歌单|歌曲|配方|入选|登录|连接|保存|发布|成功)|"
    r"(?:本次|这次|这轮|这批|刚才|刚刚|今天|我的).{0,18}(?:入选|选了|保存了|成功|几首|多少|有哪些|为什么|完成)|"
    r"(?:连接|登录|保存|发布|分析|导入|同步|播放|选中|入选)(?:好|上|完|成功)?了(?:吗|没)|"
    r"(?:我的|我有|我创建|我收藏|我保存的|我的网易云).*(?:哪些|多少|几首|几张)|"
    r"(?:有|入选了|选了|推荐了|分析了)(?:多少|几)(?:首|张(?!图)|个)"
)


def help_answer(text: str) -> str:
    """Offline answer only for static UI help. Leave live facts to the application."""
    query = _normalize(text)
    facts = re.sub(r"(?:更像|避开)这(?:几)?首", "", query)
    if not explanation_only(text) or _LIVE.search(facts):
        return ""
    multiple = bool(re.search(r"和|以及|还有|另外|、|分别|区别|[?。].+", query) or
                    len(_QUESTION.findall(query)) > 1 and re.search(r"[,;]", query))
    matches = _matches(text, multiple=multiple)
    if not matches:
        return ""
    if not multiple:
        matches = matches[:1]
    return "\n\n".join(body.split("\n\n", 1)[0] for _, body in matches)
