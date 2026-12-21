# 词芽 3500 — 数据来源与署名

本项目的界面、交互、角色和文案为原创；词表、释义、音标、例句和词频数据来自以下公开项目。使用、复制或再分发本项目时，请保留本文件中的署名与许可说明。

## 1. 词表与中文释义

### Qwerty Learner

- 项目：<https://github.com/RealKai42/qwerty-learner>
- 许可：GPL-3.0
- 用途：以其中的 `GaoKao_3500.json` 作为高考 3500 词的候选底本，提取词条、词性和中文释义候选。
- 说明：Qwerty Learner 是一个开源的单词学习工具；本项目的词表经过去重、去短语、按词频筛选和人工规则清洗，并非直接复制其完整数据文件。

### word-forest

- 项目：<https://github.com/Zay1337-max/word-forest>
- 许可：MIT
- 用途：使用 `wordforest.json` 中的词条释义、音标和词性信息，对 Qwerty Learner 的候选释义进行补充与校正。

### 词表清洗

- 去重、去短语、提取不规则动词 / 名词变体、拆分词性、合并多义项、按词频保留 3500 个核心词、修正少量释义，均由 `tools/build_words.py` 完成。
- 当前词表为“公开高考 3500 词资料清洗后的高频优选版”，不是任何官方机构发布的逐字词表。若需严格对照某一版教材或考试大纲，请以学校下发词表为准。

## 2. 例句

### Tatoeba

- 项目：<https://tatoeba.org/>
- 许可：CC-BY 2.0 FR（Creative Commons Attribution 2.0 France）
- 用途：使用 Tatoeba 的中英句对作为例句来源。
- 署名：例句版权归 Tatoeba 及其贡献者所有；本项目对例句进行了自动筛选、清洗和简体转换。

### manythings.org

- 项目：<https://www.manythings.org/anki/>
- 用途：使用其整理的中英例句包（`cmn-eng.zip`）作为 Tatoeba 句对的下载入口。
- 说明：manythings.org 的 Anki 例句包同样来自 Tatoeba，遵循 Tatoeba 的 CC-BY 2.0 FR 许可。

### OpenCC

- 项目：<https://github.com/BYVoid/OpenCC>
- 许可：Apache-2.0
- 用途：将 Tatoeba 例句中的繁体中文转换为简体中文。

### 例句筛选

- 例句由程序按词形匹配、语义重叠、长度和可读性筛选；当前约 2700+ 个词有例句。
- 例句和翻译可能存在语境不贴切、标点或大小写不统一等问题；正式备考请以词典和老师讲解为准。

## 3. 词频排序

### FrequencyWords（OpenSubtitles 频率表）

- 项目：<https://github.com/hermitdave/FrequencyWords>
- 许可：MIT
- 用途：使用 OpenSubtitles 频率表中的词频排名，对候选词进行优先级排序，保留更常用的 3500 个核心词。

## 4. 图标、字体与代码

- 图标：`assets/icon.svg` 为本项目原创绘制。
- 字体：使用系统自带字体（Nunito、PingFang SC、Microsoft YaHei、Noto Sans SC、Trebuchet MS 等），不随项目分发字体文件。
- 代码：`index.html`、`assets/styles.css`、`assets/app.js`、`manifest.json`、`sw.js`、`tools/build_words.py` 为本项目原创，代码采用 MIT License（见 `LICENSE`）。
- 云同步服务：可选的邮箱登录与进度同步使用 [Supabase](https://supabase.com/) 的 Auth 和 Postgres。该功能为可选，未登录时应用仍可纯本地离线使用。

## 5. 许可说明与再分发

- 本项目**代码**采用 MIT License。
- `assets/words.js` 是衍生数据文件，其中词表与释义来自 Qwerty Learner（GPL-3.0）和 word-forest（MIT），例句来自 Tatoeba（CC-BY 2.0 FR），词频参考 FrequencyWords（MIT）。
- 因此，再分发 `assets/words.js` 或包含它的整体时，请同时遵守上游许可：保留 Qwerty Learner 的 GPL-3.0 许可与署名、保留 word-forest 和 FrequencyWords 的 MIT 许可与署名、保留 Tatoeba 的 CC-BY 2.0 FR 署名。
- 如果你计划商业发行或公开大规模分发，请先自行核对上述上游项目的当前许可和署名要求；本文件不构成法律意见。
- 本项目与 Duolingo、百词斩、Qwerty Learner、word-forest、Tatoeba、manythings.org、OpenCC 均无关联，也不代表其认可。

## 6. 主要参考链接

- Qwerty Learner：<https://github.com/RealKai42/qwerty-learner>
- word-forest：<https://github.com/Zay1337-max/word-forest>
- Tatoeba：<https://tatoeba.org/>
- manythings.org Anki 例句包：<https://www.manythings.org/anki/>
- FrequencyWords：<https://github.com/hermitdave/FrequencyWords>
- OpenCC：<https://github.com/BYVoid/OpenCC>
- Tatoeba CC-BY 2.0 FR：<https://creativecommons.org/licenses/by/2.0/fr/>

---

如果你发现某个词条或例句有误，欢迎在 `tools/build_words.py` 中修正后重新生成，或在词库详情里手动标记。感谢所有开源数据贡献者。🌱
