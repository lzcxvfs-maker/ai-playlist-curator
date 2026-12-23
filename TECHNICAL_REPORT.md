# 拾音的音频分析与评分

[中文使用说明](README.md) · [English guide](README.en.md) · [v1.0.0 完整技术报告](https://github.com/lzcxvfs-maker/ai-playlist-curator/blob/v1.0.0/TECHNICAL_REPORT.md)

想筛选“适合安静阅读的器乐”时，先用这句话描述氛围，再把人声和鼓点偏好调低。文字描述负责表达场景，听感偏好可以压低含有明显演唱或强鼓点的曲目。比较入选线附近的几首歌，能更快判断应该修改哪项条件。

## 音频分析

[解码器](backend/audio.py)通过 FFmpeg 读取音频。[本机分析引擎](backend/engine.py)以 10 秒为单位计算音乐向量，保留分段位置供回听。分轨模型估计人声、鼓、贝斯和其他伴奏的相对强度。鼓点占比描述的是声部强度，不能换算成一首歌中打鼓的时长。

| 路径 | 音乐编码 | 声部分离 | 节拍估计 |
| --- | --- | --- | --- |
| GPU 全曲 | 覆盖全曲 | 覆盖全曲 | 中间最多 120 秒 |
| CPU 轻量 | 最多 8 个窗口 | 最多 3 个窗口 | 中间最多 120 秒 |

CPU 轻量模式可以节省计算时间，也可能漏掉短暂出现的人声。初次安装仍会下载相同的模型。

## 从听感到排序

[评分器](backend/classifier.py)综合文字、正负参考曲和声学偏好。参考曲同时也是候选曲时，计算它的得分会排除与自身的比较。匹配分随筛选条件变化，不代表歌曲质量。

- 整体风格不对时，修改描述或换参考曲。
- 氛围接近但人声过强时，降低人声偏好，在「匹配依据」中回听相应片段。
- 排序合适但入选数量不合适时，只移动入选线。无需重新分析已有有效缓存的音频。

## 缓存与复用

[后台任务](backend/jobs.py)会检查分析版本和本地向量文件。有效的缓存可用于重新排序，文件损坏、必要特征缺失或引擎版本不兼容时需要重算。修改描述可能触发新的文字编码。

## 本地模型与依赖

| 模型 | 用途 |
| --- | --- |
| [MuQ-MuLan](https://huggingface.co/OpenMuQ/MuQ-MuLan-large) 和 [MuQ](https://huggingface.co/OpenMuQ/MuQ-large-msd-iter) | 比较音乐、文字和参考曲 |
| [XLM-RoBERTa](https://huggingface.co/FacebookAI/xlm-roberta-base) | 编码多语言文本 |
| [HDemucs](https://github.com/facebookresearch/demucs) | 分离人声和不同伴奏声部 |
| [Beat This!](https://github.com/CPJKU/beat_this) | 估计节拍，必要时回退到 [librosa](https://github.com/librosa/librosa) |

五份默认权重合计约 5.14 GiB。完整版本和校验值见[下载清单](scripts/download_models.py)，可按[验收指南](AGENTS.md)核对文件。两个 MuQ 模型卡均标注 CC BY-NC 4.0。拾音的 [MIT 许可](LICENSE)只适用于原创代码，模型权重和第三方组件各自保留原许可。

## 平台连接层

导入本地音乐后即可手动筛选。启动器同时会启动[本地网关](bridge/server.cjs)，初始化[网易云音乐社区 SDK](bridge/sdk.cjs) 时可能联网。扫码登录、搜索、每日推荐和云歌单写入依赖平台及账号权限。发布之前请核对[可以写入的曲目](backend/publish_review.py)。

对话服务与音乐模型分开配置。使用远端对话服务时，消息、主动提交的图片及任务相关的曲目上下文可能发送给相应服务商。

## 实测与局限

分轨可能混入其他声部，节拍也可能出现半速或倍速判断。比较结果时，应保持候选曲目、参考曲、运行设备和模型版本一致，每次只改一个条件。遇到偏差时请记录片段时间点，方便复查。

[查看 v1.0.0 的评分对照与回归记录](https://github.com/lzcxvfs-maker/ai-playlist-curator/blob/v1.0.0/TECHNICAL_REPORT.md#实测与局限)
