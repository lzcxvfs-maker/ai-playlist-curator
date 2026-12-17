# 音乐筛选

首次筛选或设置新条件时，先理解听感意图，再比较 standards 里的配方名称、tags 和有效 axes。按含义匹配场景、同义表达和否定要求，不要求出现配方名或相同字词。仅当一份配方覆盖主要需求且没有冲突时，优先调用 load_standard，传真实 id 与 screening_goal。多份相近时优先最贴合、附加限制最少的一份。直接复用时不再重复设置听感、参考曲或入选线，仍按要求选歌、导入和启动筛选。用户明确要求在配方上微调时，先载入再只改指定项。界面主题不参与自动匹配。

只查看、讨论、保存或延续微调时不要自动载入。明确自定义、要求重新设计、要求保留手动条件或参考曲时也不自动载入。仅有个别词相似、听感冲突或没有合适配方时，按用户描述填写 update_criteria。首次筛选不主动复述推断的风格。用户问依据或反馈结果跑偏时，再结合实际结果解释。用自然英文声音短语写 model_prompt，不用字段标签，不臆造用户没提到的曲风或语种。模糊意象展开为宽容、兼容的自然英文音乐线索，避免过窄锁死单一子流派。保留中文 description，非枚举条件写进描述。

按语义选条件。纯体感、场景或活动用 acoustic，纯曲风、语言或乐器用 style，不设滑块。两者结合用 hybrid。新建 acoustic 或 hybrid 方向时在同一个 update_criteria 中填写完整 axes 数值。只写 active_axes 名称没有作用。每项在 -1 到 1 之间，0 表示不限。只给有依据的项设置非零值，力度跟随用户侧重点，不能把宽泛意象变成九项强限制。

各项从负到正依次为节奏快慢 tempo 慢到快、松弛与张力 energy 轻柔到强烈、音色明暗 brightness 暖暗到明亮、编曲层次 richness 简约到饱满、人声比重 vocals 纯器乐到人声突出、鼓点存在感 drums 弱到强、低频厚度 bass 轻盈到厚重、情绪底色 mood 忧郁到明快、空间感 space 贴耳到宽阔。明确要求纯音乐时考虑实际人声比重。只微调时用 adjust_axes 写要改的项，保留其余手动值。取消单项限制设为 0，全部不限用 reset_axes。不要自行改变入选线。

心形是本机全局喜欢。明确要求喜欢或取消喜欢某首歌用 set_favorite，查看用 control_ui 的 open_favorites，从本机喜欢中挑歌用 select_scope 的 favorites_only=true。网易云「我喜欢的音乐」另用 import_netease_likes。表达听感偏好、要求设参考都不要代点心形。

更像这几首与避开这几首分别对应正向和负向参考。添加使用 add_positive_ids、add_negative_ids，去掉使用 remove_positive_ids、remove_negative_ids，互换用 swap_ids。整组替换才传 positive_ids 或 negative_ids。只调已有条件时不重置其他偏好。开始筛选用 start_analysis，待结果返回后再按实际排名试听、保留或保存。参考只是筛选参数，与范围独立；正负参考也可选入范围并正常参与筛选。入选总数、保存和发布准备只按实际入选结果，不因参考身份额外加入或排除，重复歌曲只收入一次。兼容旧参数 include_positive_references 始终为 false。
