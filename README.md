# 我的知识库（My knowledge base）

在 DeepSeek Harness 左侧栏加一个「我的知识库」入口，用来浏览、汇总并追加本地知识库里的 Markdown 笔记。默认读取 `D:\信息化知识库`（包含工作日志、基础数据-收集整理、统计报表-收集分析）。

## 打开方式

左侧栏的图标列表里（在「插件」「定时任务」旁边）点击书本图标 `我的知识库`，主区域会打开面板；点其他图标即可切回。

## 四个页签

- **概览**：卡片式统计——MD 文件数、一级目录数、总字数、最近更新；一级目录字数分布条形图；关注主题（AGV、MES、ERP、单位、成本等词的字面出现次数与篇数）；工作日志列表（按日期倒序），点一条跳到原文。
- **文件**：按目录折叠的树形结构（目录可展开/收起，搜索时自动展开），直接显示真实文件名；点开右侧阅读原文（支持标题、列表、引用、代码块等基础 Markdown 渲染）。搜索框现在同时做**文件名匹配**与**全文检索**（按 `##` 小节匹配，命中词高亮，显示文件、日期、小节与行号）。
- **汇总分析**：展示 `docs/analysis.md` 的分析正文，顶部标注「汇总生成于 …」。点「更新汇总」会**调用当前默认模型**，按最新日志重新生成整篇分析（约 10–30 秒，弹窗显示进度与结果）；生成前把上一版备份到 `docs/analysis.prev.md`。如果日志在汇总之后有更新，页签里会提示。顶部还有**生成汇报草稿**：选本周 / 上周 / 近 7 天 / 本月 / 自定义范围，一键让模型把该范围的日志**归纳成汇报稿**（五段：工作进展、问题与风险、待办与跟进、会议与沟通、下一步计划，附数据概览），保存到 `2-汇报/`；生成约 10–30 秒，弹窗显示进度与结果，生成后可直接打开编辑。
- **写日志**：选择类型（进展 / 问题与风险 / 待办 / 会议与沟通 / 其他），输入内容，保存后按统一格式追加到当天的日志文件（自动识别目录名里带「工作日志」的文件夹，例如 `1-工作日志/2026-12-08.md`；也可用 `logFolder` 固定）。当天文件不存在时自动按骨架创建；已有自由格式内容时不改动原内容，只在末尾补一个分隔线和缺失的小节。面板会预览要写入的片段，可一键打开今日日志。
- **待办**：汇总所有日志里的待办。未完成按滞留天数倒序，显示来源日期与最近进展；每条可直接「记录进展 / 完成 / 结转明天」，已完成与已结转折叠展示。进展写在原行末尾（`｜ MM-DD HH:mm 内容`），结转到明天会在次日日志自动生成 `结转自 MM-DD：…` 的新条目，链路不丢。打开面板或进入「待办」页签时还会**自动结转**：今天之前没完成、没结转的待办会自动写进今天的日志（按内容去重，不会重复）。

## 日志格式

五个固定小节，每条自动带 `HH:mm` 时间戳，只追加不覆盖，缺小节自动补齐在文件末尾。完整规范与示例见 [docs/log-format.md](docs/log-format.md)。

```markdown
# 2026-12-08 工作日志

## 进展
- 12:05 确认 AGV 实施边界

## 待办
- [ ] 12:05 找汪总要 M4 接口字典
```

## 检索

- **面板**：文件页签的搜索框按小节建索引，支持中文 2-gram 与英文/编号匹配，返回文件、日期、小节、行号与片段。
- **Agent 工具 `kb_search`**：在对话里直接搜知识库，参数 `query`、`dateFrom`、`dateTo`、`dir`、`limit`，返回命中片段。适合「上次跟谁聊过什么」这类定位。
- 实现是纯关键词 + 元数据过滤，零依赖、全本地，不涉及向量或外部服务。

## 配置

在 `cordis.patch.yml` 里可以改：

```yaml
- insert:
    - id: knowledge-base
      name: '@local/knowledge-base'
      config:
        root: 'D:\信息化知识库'   # 要扫描的目录
        logFolder: ''              # 留空自动识别带「工作日志」的目录；也可写 '1-工作日志'
        topics: [AGV, MES, ERP]    # 关注主题词
        autoCarry: true            # 关闭自动结转时设为 false
```

其他可选配置：`maxFiles`（默认 800）、`maxFileBytes`（单个文件读取上限，默认 1 MiB）、`cacheTtlMs`（概览缓存，默认 1200 毫秒）。

## 限制

- **只统计 `.md`**：其他扩展名一律忽略；隐藏文件和符号链接跳过。
- **唯一的写操作**是「写日志」追加当天日志文件；其他笔记只读，不会被改动、重命名或删除。
- 标题优先取正文一级标题（`# ...`），否则取文件名；文件名里的日期单独显示，不重复。
- 「关注主题」按配置的主题词做字面计数（并给出篇数），不是语义分词；可在 `topics` 中增删。
- 汇总分析分两段：自动汇总按当前文件夹实时生成；人工分析是 2026-12-08 的快照，替换 `docs/analysis.md` 即可更新（下次生成时生效）。
- 需要 Host 的 `webServer` 与 `tools` 服务（本机 Web 界面都有）与客户端 `slots` / `locale` 服务；缺少时插件不激活。

## 数据接口

Host 注册的只读接口与日志写入接口：

| 路由 | 说明 |
| --- | --- |
| `GET /kb-api/overview` | 目录、文件元数据、统计与主题词；`?refresh=1` 跳过缓存 |
| `GET /kb-api/file?id=<相对路径>` | 读取单个 Markdown 文件内容（限制在 `root` 内） |
| `GET /kb-api/report` | 分析正文与汇总生成时间（正文来自 `docs/analysis.md`） |
| `POST /kb-api/report/refresh` | 调用当前默认模型按最新日志重写 `docs/analysis.md`（备份到 `analysis.prev.md`），返回新正文 |
| `GET /kb-api/search?q=<关键词>` | 全文检索，可选 `from` / `to` / `dir` / `limit`，返回命中片段 |
| `POST /kb-api/weekly` | 生成汇报草稿，body 为 `{ from, to }`（YYYY-MM-DD，缺省为本周一至今天），返回保存路径与统计 |
| `GET /kb-api/log` | 今日日志的日期、时间、路径、是否存在 |
| `POST /kb-api/log` | 追加一条日志，body 为 `{ kind, text }`，kind 取 `progress` / `risk` / `todo` / `meeting` / `other` |
| `POST /kb-api/todos` | 更新一条待办，body 为 `{ path, line, title, action, text }`，action 取 `progress` / `done` / `reopen` / `carry` |
| `POST /kb-api/todos/auto-carry` | 自动结转：把今天之前未完成且未结转的待办写入今天的日志，返回结转条数 |

## English

Adds a **My knowledge base** panel icon to the left sidebar. It scans a folder for `.md` files (default `D:\信息化知识库`) and shows card-based overview stats, a searchable file browser with a Markdown reader, a bundled analysis report, and a **Write log** tab that appends entries in a fixed five-section format to today's `工作日志/YYYY-MM-DD.md`. Only that log file is written; every other note is read-only. Change the folder with `root` and the log folder with `logFolder` in `cordis.patch.yml`.
