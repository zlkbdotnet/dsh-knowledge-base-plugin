# 知识库插件：代码结构图

> 用途：改代码前先看这里，知道东西在哪。
> 两个文件都是**单文件**（`index.js` 约 4200 行、`client.js` 约 3000 行），靠区域横幅划分。

## index.js（宿主端 / 后端）区域

| 区域 | 大致职责 | 关键函数 |
| --- | --- | --- |
| 顶部常量 | 路径、默认值、任务定义 | `DEFAULT_PATHS`、`DEFAULT_DIRS`、`TASK_DEFS`、`DATA_DIR` |
| 扫描与聚合 | 走目录、读文件、算统计、收待办（root 未初始化时返回 `root-not-set`） | `walk`、`describe`、`compute`、`collectTodos`、`rankTopics` |
| 文本处理 | YAML、Markdown 抽取、JSON 清洗 | `parseFrontmatter`、`extractExcerpt`、`extractPoints`、`parseJsonArray` |
| 报告渲染 | Markdown → HTML | `renderMarkdownHtml` |
| 分析流水线 | 全文分窗 → 多轮归纳 → 判断/证据/反证 → 自检修订（见 `docs/analysis-pipeline.md`） | `runKbAnalysisV2Job`、`splitIntoWindows`、`synthesize`、`judgeEvidence`、`searchCounterEvidence`、`extractClaimsFromFacts` |
| 日志写入 | 追加日志、待办状态机（含取消 `[-]`）、新增待办 | `appendLog`、`mutateTodo`、`createTodo`、`enqueue` |
| 转换任务管理 | 生成脚本、注册计划任务 | `renderConverterScripts`、`taskStatus`、`handleTasksPost` |
| 设置 | 读写 `.data/settings.json`；首次使用选根目录、可立即生效 | `handleSettingsGet/Save`、`loadSettingsSync`、`ensureRootLayout` |
| HTTP 路由 | `/kb-api/*` 分发 | `handleHttp` |

## client.js（前端）区域

| 区域 | 职责 |
| --- | --- |
| 语言包 | `zh` / `en` 两份字典 |
| CSS | 飞书风格样式表（末尾是覆盖层，越靠后优先级越高） |
| 各页签渲染 | 概览 / 文件 / 日志汇总 / 知识库分析 / 写日志 / 待办 |
| 设置弹窗 | `renderSettingsModal`（分类：使用说明/前置准备/基础设置/转换任务） |

## 为什么没拆成多文件

`index.js` 里约 **95% 的代码在 `apply(ctx, config)` 闭包内**，共享 30 多个闭包变量（`root`、`paths`、`config`、各缓存…）。拆文件意味着每个函数都要改动签名接收上下文，**改动面覆盖全文件，收益只是"文件小一点"**。

对一个单人维护的插件，**回归风险 > 可维护性收益**。所以采用区域横幅 + 本文档。

## 如果以后真要拆，先动这几个（低风险）

这几个是**纯函数，不依赖闭包**，可以安全抽到 `lib/text.js`：

- `parseFrontmatter`
- `parseJsonArray`
- `stripFence`
- `renderMarkdownHtml`（自带模板字符串，无外部依赖）
- `hashString`

抽完后 `index.js` 能少约 400 行，且不用改动任何调用点之外的逻辑。
