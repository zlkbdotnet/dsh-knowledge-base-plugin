# 我的知识库（My knowledge base）

DeepSeek Harness 插件：在左侧栏加一个「我的知识库」入口，用来浏览、检索、汇总和追加本地 Markdown 知识库（工作日志、待办池、汇报、资料等）。

> 本仓库只包含**插件代码**。笔记内容不在仓库里——知识库根目录在首次使用时选择，保存在本机。

## 安装

1. 安装并启动 DeepSeek Harness（DSH）；
2. 获取本目录：`git clone https://github.com/zlkbdotnet/dsh-knowledge-base-plugin.git`（或下载 ZIP）；
3. 在 DSH 里打开 **插件（Plugins）→ 添加插件（Add plugin）**，选择这个目录；
4. 重启 DSH（或按界面提示刷新）。

## 首次初始化（必须）

插件**没有写死知识库根目录**，安装后需要选一次：

1. 打开左侧栏的「我的知识库」；
2. 面板会提示「尚未初始化：还没有设置知识库根目录」，点击「选择知识库根目录」；
3. 选一个文件夹保存——**立即生效，无需重启**；
4. 插件会在根目录下自动创建 5 个子目录：`日志`、`汇报`、`待办`、`总结`、`信息源`（已存在则直接使用）。

之后可在 **设置 → 基础设置 → 知识库根目录** 修改。根目录与设置保存在插件目录的 `.data/settings.json`（不提交到 Git）。

## 功能（六个页签）

- **概览** — 文件数、一级目录数、总字数、最近更新、未完成待办等统计；一级目录字数分布；关注主题词频；工作日志列表；缺少元数据时可一键补齐。
- **文件** — 目录树 + 全文阅读；搜索支持文件名匹配与按小节全文检索。
- **日志 · 汇总分析** — 展示与刷新汇总报告（全部日志逐行读取；超大时按窗口多轮归纳）；按日期范围生成周报草稿（读取日志与待办池当前状态；超大时多轮压缩），保存到 `汇报/`。
- **知识库分析** — 选择质量等级（快速 / 标准 / 深入）运行 AI 分析：全文读取 → 分窗抽事实 → 多轮归纳 → 判断/证据/反证核验 → 自检修订，生成 HTML 报告到 `总结/`；可打开历史报告。详见 [docs/analysis-pipeline.md](docs/analysis-pipeline.md)。
- **写日志** — 追加当天的日志条目：进展 / 问题与风险 / 会议与沟通 / 其他。
- **待办** — 管理 `待办/待办池.md`：新增待办、记录进展、完成、取消。

## 日志格式

新日志采用四个小节，条目自动带 `HH:mm` 时间戳，只追加不覆盖，缺小节自动补齐。完整规范见 [docs/log-format.md](docs/log-format.md)。

```markdown
# 2026-12-08 工作日志

## 进展
- 12:05 确认需求边界
```

## 待办池

- 待办统一保存在 `待办/待办池.md`（唯一事实源），不再写进当天日志。
- 新建待办在「待办」页签填写，支持多行（每行一条），自动编号 `#T-0001` 并带 `[源 YYYY-MM-DD]`。
- 状态：`- [ ]` 未完成、`- [x]` 已完成、`- [-]` 已取消；进展用 `｜ MM-DD HH:mm 内容` 追加在行尾。
- 可选标记：`!高` `!中` `!低` 优先级；`@YYYY-MM-DD` 截止日。

## 检索 / Agent 工具

- 面板搜索：文件名 + 按小节全文匹配（中文 2-gram 与英文/编号）。
- `kb_search(query, dateFrom?, dateTo?, dir?, limit?)`：对话里直接搜索知识库。
- `kb_weekly(from?, to?)`：按日期范围生成汇报草稿（读取日志与待办池当前状态）。

## 配置

根目录在界面里选择（见上）。其余高级配置在 `cordis.patch.yml`：

```yaml
- insert:
    - id: knowledge-base
      name: '@local/knowledge-base'
      config:
        dirs:
          log: '日志'
          report: '汇报'
          todo: '待办'
          summary: '总结'
          sources: '信息源'
        rules:
          ignorePrefixes: ['_', '.']
        topics: [MES, ERP, 需求, 接口, 报表]
```

可选配置：`maxFiles`（默认 800）、`maxFileBytes`（单个文件读取上限，默认 8 MiB；超过才只读开头并标 `truncated`）、`cacheTtlMs`（概览缓存，默认 1200 毫秒）。

## 数据与隐私

- 所有数据都在本机；插件不会主动向外部发送知识库内容。AI 生成功能仅在调用当前配置的模型时，把所需片段发给模型。
- `.data/`（缓存、设置、转换脚本、调试）、`_backup_*/`、`docs/analysis*.md` 不提交 Git。
- 自动转换任务依赖本机计划任务；换机器后在 **设置 → 转换任务** 重新安装。

## 限制

- 只统计 `.md` 文件；隐藏文件与符号链接跳过。
- 标题取正文一级标题或文件名；关注主题按主题词做字面计数，不是语义分词。
- 汇总报告 `docs/analysis.md` 是运行时生成的文件，仓库不包含；首次使用需在「日志 · 汇总分析」里点更新生成。
- 需要 DSH 的 `webServer`、`tools` 等宿主能力；缺少时插件不激活。

## 数据接口

| 路由 | 说明 |
| --- | --- |
| `GET /kb-api/overview` | 目录、文件元数据、统计与主题词；`?refresh=1` 跳过缓存 |
| `GET /kb-api/file?id=<相对路径>` | 读取单个 Markdown 文件内容（限制在 `root` 内） |
| `GET /kb-api/report` | 分析正文与汇总生成时间（正文来自 `docs/analysis.md`） |
| `POST /kb-api/report/refresh` | 调用当前默认模型按最新日志重写 `docs/analysis.md`（备份到 `analysis.prev.md`） |
| `GET /kb-api/search?q=<关键词>` | 全文检索，可选 `from` / `to` / `dir` / `limit` |
| `POST /kb-api/weekly` | 生成汇报草稿，body 为 `{ from, to }` |
| `GET /kb-api/log` | 今日日志的日期、时间、路径、是否存在 |
| `POST /kb-api/log` | 追加日志；body 为 `{ kind, text }`，kind 取 `progress` / `risk` / `meeting` / `other`（`todo` 会写入待办池） |
| `POST /kb-api/todos` | 更新待办，body 为 `{ path, line, title, action, text }`，action 取 `progress` / `done` / `cancel` / `reopen` |
| `POST /kb-api/settings` | 保存根目录与默认分析质量（立即生效） |
| `POST /kb-api/settings/pick` | 打开系统目录选择框 |
| `POST /kb-api/meta/backfill` | 给没有元数据的 md 补 YAML 头 |

## 开发与许可

- 代码结构见 [docs/architecture.md](docs/architecture.md)；待办与路线见 [docs/ROADMAP.md](docs/ROADMAP.md)。
- 许可证：[MIT](LICENSE)。

## English

A DeepSeek Harness plugin that adds a **My knowledge base** panel to the left sidebar: browse, search, summarize and append a local Markdown knowledge base (work logs, to-do pool, reports, references). The knowledge-base root is **not hard-coded**: after installing, open the panel and choose a folder on first run; the plugin creates the five folders (`日志`, `汇报`, `待办`, `总结`, `信息源`) and applies the setting immediately. Logs use four sections (进展 / 问题与风险 / 会议与沟通 / 其他); to-dos live in `待办/待办池.md` with `[ ]` / `[x]` / `[-]` checkboxes. Includes `kb_search` and `kb_weekly` agent tools. Licensed under MIT.
