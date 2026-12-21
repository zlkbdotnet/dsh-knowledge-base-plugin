/**
 * Client half of the knowledge-base bundle.
 *
 * Registers a global sidebar panel icon and its central panel. All data comes
 * from the Host half over the read-only /kb-api routes.
 */
window.__ModuleLoader__.load({
  id: '@local/knowledge-base',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef } = React

    const REFRESH_INTERVAL_MS = 30000

    // 倒计时独立成组件：只有它每秒重渲染，主面板不跟着重绘。
    const AutoRefreshHint = ({ dueAt }) => {
      const [remain, setRemain] = useState(0)
      useEffect(() => {
        const compute = () => {
          setRemain(dueAt ? Math.max(0, Math.ceil((dueAt - Date.now()) / 1000)) : 0)
        }
        compute()
        const timer = setInterval(compute, 1000)
        return () => clearInterval(timer)
      }, [dueAt])
      if (!dueAt) return null
      return h('span', { style: { marginLeft: 6, opacity: 0.85 } }, '（' + remain + ' 秒后自动刷新）')
    }

    const NS = 'knowledgeBase'
    const API = {
      overview: '/kb-api/overview',
      file: '/kb-api/file',
      report: '/kb-api/report',
      log: '/kb-api/log',
      todos: '/kb-api/todos',
      search: '/kb-api/search',
      weekly: '/kb-api/weekly',
      reportRefresh: '/kb-api/report/refresh',
      kbAnalysis: '/kb-api/kbanalysis',
      kbAnalysisOpen: '/kb-api/kbanalysis/open',
      kbAnalysisFile: '/kb-api/kbanalysis/file',
      settings: '/kb-api/settings',
      settingsPick: '/kb-api/settings/pick',
      tasks: '/kb-api/tasks',
      metaBackfill: '/kb-api/meta/backfill',
    }

    const LOG_SECTIONS = {
      progress: '进展',
      risk: '问题与风险',
      todo: '待办',
      meeting: '会议与沟通',
      other: '其他',
    }

    const LOG_FORMAT = {
      zh: [
        '# YYYY-MM-DD 工作日志',
        '',
        '## 进展',
        '- HH:mm 今天推进了什么',
        '',
        '## 问题与风险',
        '- HH:mm 卡点、风险、待确认项',
        '',
        '',
        '## 会议与沟通',
        '- HH:mm 与谁、沟通了什么、结论',
        '',
        '## 其他',
        '- HH:mm 随手记',
      ].join('\n'),
      en: [
        '# YYYY-MM-DD 工作日志',
        '',
        '## 进展 (Progress)',
        '- HH:mm what moved forward',
        '',
        '## 问题与风险 (Risks)',
        '- HH:mm blockers, risks, open questions',
        '',
        '',
        '## 会议与沟通 (Meetings)',
        '- HH:mm with whom, what was agreed',
        '',
        '## 其他 (Notes)',
        '- HH:mm anything else',
      ].join('\n'),
    }

    const ZH = {
      panelLabel: '我的知识库',
      title: '我的知识库',
      subtitleLoading: '正在读取知识库…',
      refresh: '重新扫描',
      scanning: '扫描中…',
      tabOverview: '概览',
      tabFiles: '文件',
      tabAnalysis: '日志 · 汇总分析',
      tabKbAnalysis: '知识库分析',
      tabSettings: '设置',
      back: '返回',
      settingsTitle: '路径与规则设置',
      settingsIntro: '根目录与默认分析质量保存后立即生效；业务目录、忽略前缀与主题词只能在 cordis.patch.yml 里改，改完需重启 DeepSeek Harness。',
      settingsRoot: '知识库根目录',
      settingsPaths: '特殊目录（相对根目录）',
      settingsDirs: '业务目录（相对根目录）',
      settingsDirLog: '工作日志目录',
      settingsDirReport: '汇报目录',
      settingsDirTodo: '待办目录',
      settingsDirAnalysis: '分析报告目录',
      settingsIgnoreHint: '下划线开头的文件与目录，既不扫描也不转 md（用来自放临时文件、脚本、备份）。',
      settingsAnalysisDir: '分析报告目录',
      settingsDebugDir: '调试留档目录',
      settingsCacheFile: '事实缓存文件',
      settingsConverterConfig: '转换配置文件',
      settingsTodoPool: '待办池文件',
      settingsReportPrefix: '报告文件名前缀',
      settingsIgnore: '忽略的目录前缀（用逗号分隔）',
      settingsTopics: '关注主题词（用逗号分隔）',
      settingsSave: '保存设置',
      settingsSaved: '已保存并生效。',
      settingsRejected: '以下值不合法已回退默认：',
      settingsLoading: '加载中…',
      settingsFile: '保存位置',
      settingsPick: '选择…',
      settingsReset: '恢复默认',
      settingsPickFailed: '无法打开目录选择框：',
      settingsOutside: '所选文件夹不在知识库根目录内',
      settingsResolved: '实际位置',
      settingsPicking: '请在弹出的窗口中选择文件夹…（若没看到，检查任务栏）',
      kbAnalysisTitle: '知识库整体分析',
      kbAnalysisIntro: '通读全部知识库内容（工作日志、方案、合同、调研记录），生成一份可直接在浏览器打开的 HTML 分析报告：整体脉络、关键进展、风险缺口与下一步建议。',
      kbAnalysisRun: '生成分析报告',
      kbAnalysisRunning: '正在通读知识库并撰写报告…',
      kbAnalysisOpen: '打开报告',
      kbAnalysisRecent: '最近生成的报告',
      kbAnalysisEmpty: '还没有生成过报告。',
      kbAnalysisFailed: '生成失败，请稍后重试（若反复失败，查看插件目录 \\.data\\debug\\_last-debug.json）',
      kbAnalysisSaved: '报告已保存',
      tabLog: '写日志',
      statFiles: 'MD 文件',
      statDirs: '一级目录',
      statChars: '总字数',
      statLatest: '最近更新',
      unitFiles: '篇',
      unitDirs: '个',
      unitChars: '字',
      countTimes: '次',
      byDirTitle: '一级目录分布',
      topicTitle: '关注主题',
      noteTopics: '按字面出现次数统计，不是语义分词；可在 cordis.patch.yml 的 topics 中增删。',
      logsTitle: '工作日志',
      rootDir: '根目录',
      noteMd: '仅统计 .md 文件；标题、日期与字数由文件名和正文推断。写日志只会追加到当天的日志文件，不改动其他笔记。',
      searchPlaceholder: '搜索文件名或内容…',
      listEmpty: '没有匹配的文件',
      previewEmpty: '从左侧选择一个文件查看内容',
      loading: '加载中…',
      retry: '重试',
      loadFailed: '加载失败',
      networkFailed: '无法连接本地服务',
      rootMissing: '找不到知识库目录',
      rootNotSet: '尚未初始化：还没有设置知识库根目录',
      rootNotSetHint: '请选择一个文件夹作为知识库根目录，插件会在其中自动创建 日志、汇报、待办、总结、信息源 五个目录。',
      rootSetAction: '选择知识库根目录',
      rootNotDirectory: '该路径不是目录',
      rootHint: '可在「设置 → 基础设置」里修改知识库根目录。',
      noFiles: '知识库中没有找到 .md 文件',
      fileLoadFailed: '读取文件失败',
      reportMissing: '未找到内置分析报告（docs/analysis.md）。',
      refreshReport: '更新汇总',
      reportGeneratedAt: '汇总生成于',
      reportStale: '日志在汇总后有更新，建议点「更新汇总」',
      reportSource: '正文来自 docs/analysis.md',
      reportRunning: '正在生成日志汇总分析（约 10–30 秒）…',
      reportDoneTitle: '汇总已更新',
      reportFailedTitle: '更新失败',
      reportFailed: '更新汇总失败，请稍后重试',
      reportCoverage: '覆盖 {n} 篇',
      close: '关闭',
      truncated: '文件过大，仅显示元数据',
      updatedAt: '更新于',
      logToday: '今日日志',
      logExists: '已存在',
      logWillCreate: '将新建',
      logOpen: '查看今日日志',
      logHint: '保存后追加到当天文件，不会覆盖已有内容；每条自动带 HH:mm 时间戳。',
      logWriteTitle: '写一条',
      kindProgress: '进展',
      kindRisk: '问题与风险',
      kindTodo: '待办',
      kindMeeting: '会议与沟通',
      kindOther: '其他',
      logPlaceholder: '写点什么：支持多行，每行一条；Ctrl+Enter 保存。',
      logSave: '保存',
      logSaving: '保存中…',
      logSaved: '已写入',
      logPreviewEmpty: '（输入内容后会先在这里预览要追加的片段）',
      logEmpty: '请先输入内容',
      logErrLong: '内容太长，请拆分后再保存',
      logErrKind: '未知的日志类型',
      logErrDenied: '没有写入权限，请检查目录权限',
      logErrWrite: '写入失败，请稍后重试',
      logFormatTitle: '标准日志格式',
      logFormatNote: '按类型插入同名小节；缺少的小节会补在文件末尾，标题与顺序保持统一。',
      logFormatSkeleton: LOG_FORMAT.zh,
      tabTodos: '待办',
      statTodos: '未完成待办',
      todosOpen: '未完成',
      todosDone: '已完成',
      todosCancelled: '已取消',
      todoCancelTag: '已取消',
      todoCancelAction: '取消待办',
      todoNewTitle: '新增待办',
      todoNewPlaceholder: '待办内容…',
      todoNewAdd: '添加',
      todoNewHint: '写入待办池，自动编号；优先级和截止日会随条目保存。',
      todosStale: '滞留',
      todoEmpty: '当前没有未完成待办。在下方「新增待办」添加。',
      todoFrom: '来源',
      todoDays: '天',
      todoLatest: '最近进展',
      todoNone: '暂无进展',
      todoProgress: '记录进展',
      todoDone: '完成',
      todoSave: '保存',
      todoCancel: '取消',
      todoProgressPlaceholder: '写下最新进展，回车保存…',
      todoCarriedFrom: '结转自',
      todoClosed: '已完成 / 已取消 / 已结转',
      todoCarriedTag: '已结转',
      todoDoneTag: '已完成',
      todoErrStale: '这条待办已被修改，请刷新后重试',
      todoErrEmpty: '请先输入进展内容',
      todoErrCarried: '这条待办已经结转过',
      todoErrGeneric: '操作失败，请稍后重试',
      searchFilesLabel: '文件名匹配',
      searchHitsLabel: '内容命中',
      searchNoHits: '没有内容命中，换个更短的关键词试试',
      searchFailed: '搜索失败',
      weeklyTitle: '生成汇报草稿',
      weeklyHint: '按所选范围汇总工作日志，生成 Markdown 草稿并保存到汇报目录。',
      weeklyGenerate: '生成草稿',
      weeklySaved: '已保存',
      weeklyOpen: '打开草稿',
      weeklyNoLogs: '所选范围内没有工作日志',
      weeklyFailed: '生成失败，请稍后重试',
      weeklyRunning: '正在调用模型生成汇报草稿（约 10–30 秒）…',
      weeklyDoneTitle: '汇报草稿已生成',
      weeklyFailedTitle: '生成失败',
      weeklyStats: '日志 {files} 篇 · 待办 {todos} 条',
      rangeWeek: '本周',
      rangeLast: '上周',
      range7d: '近 7 天',
      rangeMonth: '本月',
      rangeCustom: '自定义',
    }

    const EN = {
      panelLabel: 'My knowledge base',
      title: 'My knowledge base',
      subtitleLoading: 'Reading the knowledge base…',
      refresh: 'Rescan',
      scanning: 'Scanning…',
      tabOverview: 'Overview',
      tabFiles: 'Files',
      tabAnalysis: 'Logs · Summary',
      tabKbAnalysis: 'KB analysis',
      tabSettings: 'Settings',
      back: 'Back',
      settingsTitle: 'Paths and rules',
      settingsIntro: 'Root and default analysis quality apply immediately; business folders, ignored prefixes and topics can only be changed in cordis.patch.yml and need a restart.',
      settingsRoot: 'Knowledge base root',
      settingsPaths: 'Special folders (relative to root)',
      settingsDirs: 'Business folders (relative to root)',
      settingsDirLog: 'Work log folder',
      settingsDirReport: 'Report folder',
      settingsDirTodo: 'Todo folder',
      settingsDirAnalysis: 'Analysis report folder',
      settingsIgnoreHint: 'Names starting with these prefixes are skipped entirely — not scanned, not converted to md.',
      settingsAnalysisDir: 'Report output folder',
      settingsDebugDir: 'Debug folder',
      settingsCacheFile: 'Fact cache file',
      settingsConverterConfig: 'Converter config file',
      settingsTodoPool: 'Todo pool file',
      settingsReportPrefix: 'Report file prefix',
      settingsIgnore: 'Ignored folder prefixes (comma separated)',
      settingsTopics: 'Topic keywords (comma separated)',
      settingsSave: 'Save settings',
      settingsSaved: 'Saved and applied.',
      settingsRejected: 'Rejected values (fell back to defaults): ',
      settingsLoading: 'Loading…',
      settingsPick: 'Choose…',
      settingsReset: 'Reset to defaults',
      settingsPickFailed: 'Cannot open folder picker: ',
      settingsOutside: 'The chosen folder is outside the knowledge base root',
      settingsPicking: 'Waiting for the folder dialog… (check the taskbar if it is hidden)',
      settingsResolved: 'Resolves to',
      settingsFile: 'Saved to',
      kbAnalysisTitle: 'Whole knowledge base analysis',
      kbAnalysisIntro: 'Reads every note (work logs, proposals, contracts, research notes) and produces a self-contained HTML report: overall threads, key progress, risks and next steps.',
      kbAnalysisRun: 'Generate report',
      kbAnalysisRunning: 'Reading the knowledge base and writing the report…',
      kbAnalysisOpen: 'Open report',
      kbAnalysisRecent: 'Recent reports',
      kbAnalysisEmpty: 'No report generated yet.',
      kbAnalysisSaved: 'Saved to',
      tabLog: 'Write log',
      statFiles: 'Markdown files',
      statDirs: 'Top folders',
      statChars: 'Characters',
      statLatest: 'Last updated',
      unitFiles: 'files',
      unitDirs: 'folders',
      unitChars: 'chars',
      countTimes: 'times',
      byDirTitle: 'Top-level folders',
      topicTitle: 'Topics',
      noteTopics: 'Counted as literal occurrences, not semantic terms; edit topics in cordis.patch.yml.',
      logsTitle: 'Work logs',
      rootDir: 'Root',
      noteMd: 'Only .md files are counted; titles, dates and character counts are inferred from file names and text. Adding a log entry only appends to today\u2019s log file.',
      searchPlaceholder: 'Search file name or content…',
      listEmpty: 'No matching file',
      previewEmpty: 'Select a file on the left to read it',
      loading: 'Loading…',
      retry: 'Retry',
      loadFailed: 'Failed to load',
      networkFailed: 'Cannot reach the local service',
      rootMissing: 'Knowledge-base folder not found',
      rootNotSet: 'Not initialized: no knowledge-base folder set',
      rootNotSetHint: 'Pick a folder as the knowledge-base root. The plugin will create the log, report, todo, summary and sources folders inside it.',
      rootSetAction: 'Choose knowledge-base folder',
      rootNotDirectory: 'That path is not a folder',
      rootHint: 'Change the knowledge-base folder in Settings → Basics.',
      noFiles: 'No .md file was found',
      fileLoadFailed: 'Failed to read the file',
      reportMissing: 'No bundled analysis report (docs/analysis.md).',
      refreshReport: 'Refresh summary',
      reportGeneratedAt: 'Summary generated',
      reportStale: 'Logs changed after this summary; refresh it',
      reportSource: 'Body from docs/analysis.md',
      reportRunning: 'Generating the work-log summary (about 10–30s)…',
      reportDoneTitle: 'Summary updated',
      reportFailedTitle: 'Refresh failed',
      reportFailed: 'Refresh failed; please retry',
      reportCoverage: '{n} files covered',
      close: 'Close',
      truncated: 'File too large; only metadata is shown',
      updatedAt: 'updated',
      logToday: 'Today\u2019s log',
      logExists: 'exists',
      logWillCreate: 'will be created',
      logOpen: 'Open today\u2019s log',
      logHint: 'Saving appends to today\u2019s file without touching existing content; every line gets an HH:mm timestamp.',
      logWriteTitle: 'Add an entry',
      kindProgress: 'Progress',
      kindRisk: 'Risks',
      kindTodo: 'To do',
      kindMeeting: 'Meetings',
      kindOther: 'Notes',
      logPlaceholder: 'Write here: multiple lines become separate entries; Ctrl+Enter saves.',
      logSave: 'Save',
      logSaving: 'Saving…',
      logSaved: 'Saved to',
      logPreviewEmpty: '(type something to preview the exact lines that will be appended)',
      logEmpty: 'Write something first',
      logErrLong: 'Content is too long; please split it',
      logErrKind: 'Unknown log type',
      logErrDenied: 'No write permission; check the folder permissions',
      logErrWrite: 'Writing failed; please retry',
      logFormatTitle: 'Standard log format',
      logFormatNote: 'Entries go into the matching section; a missing section is added at the end of the file so the order stays stable.',
      logFormatSkeleton: LOG_FORMAT.en,
      tabTodos: 'To-dos',
      statTodos: 'Open to-dos',
      todosOpen: 'Open',
      todosDone: 'Done',
      todosCancelled: 'Cancelled',
      todoCancelTag: 'Cancelled',
      todoCancelAction: 'Cancel to-do',
      todoNewTitle: 'New to-do',
      todoNewPlaceholder: 'To-do text…',
      todoNewAdd: 'Add',
      todoNewHint: 'Saved to the to-do pool with an auto ID; priority and due date are kept.',
      todosStale: 'Stale',
      todoEmpty: 'No open to-do right now. Add one below.',
      todoFrom: 'From',
      todoDays: 'd',
      todoLatest: 'Latest',
      todoNone: 'No progress yet',
      todoProgress: 'Progress',
      todoDone: 'Done',
      todoSave: 'Save',
      todoCancel: 'Cancel',
      todoProgressPlaceholder: 'Write the latest progress, Enter to save…',
      todoCarriedFrom: 'Carried from',
      todoClosed: 'Done / cancelled / carried',
      todoCarriedTag: 'Carried',
      todoDoneTag: 'Done',
      todoErrStale: 'This to-do changed; refresh and retry',
      todoErrEmpty: 'Write the progress first',
      todoErrCarried: 'Already carried',
      todoErrGeneric: 'Action failed; please retry',
      searchFilesLabel: 'File names',
      searchHitsLabel: 'Content',
      searchNoHits: 'No content match; try a shorter keyword',
      searchFailed: 'Search failed',
      weeklyTitle: 'Generate a report draft',
      weeklyHint: 'Collect the work logs in the chosen range and save a Markdown draft into the report folder.',
      weeklyGenerate: 'Generate',
      weeklySaved: 'Saved',
      weeklyOpen: 'Open draft',
      weeklyNoLogs: 'No work log in the chosen range',
      weeklyFailed: 'Generation failed; please retry',
      weeklyRunning: 'Generating the report draft with the model (about 10–30s)…',
      weeklyDoneTitle: 'Draft generated',
      weeklyFailedTitle: 'Generation failed',
      weeklyStats: 'Logs {files} · To-dos {todos}',
      rangeWeek: 'This week',
      rangeLast: 'Last week',
      range7d: 'Last 7 days',
      rangeMonth: 'This month',
      rangeCustom: 'Custom',
    }

    const CSS = [
      '.dskb-root{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;box-sizing:border-box;position:relative;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.65;font-family:inherit}',
      '.dskb-hd{display:flex;align-items:center;gap:14px;padding:18px 22px 14px;flex:0 0 auto}',
      '.dskb-hd-main{flex:1;min-width:0}',
      '.dskb-hd-title{margin:0;font-size:17px;font-weight:650;letter-spacing:.2px}',
      '.dskb-hd-sub{margin-top:3px;font-size:12.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dskb-btn{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 14px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:13px;font-family:inherit;cursor:pointer}',
      '.dskb-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}',
      '.dskb-btn:disabled{opacity:.55;cursor:default}',
      '.dskb-btn--primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);font-weight:600;background:transparent}',
      '.dskb-btn--primary:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}',
      '.dskb-tabs{display:flex;gap:4px;padding:0 18px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:0 0 auto;overflow-x:auto}',
      '.dskb-tab{appearance:none;border:none;background:none;font-family:inherit;font-size:13.5px;color:var(--dsw-alias-label-secondary);padding:9px 12px 10px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap}',
      '.dskb-tab:hover{color:var(--dsw-alias-label-primary)}',
      '.dskb-tab--active{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600}',
      '.dskb-body{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}',
      '.dskb-scroll{flex:1;min-height:0;overflow:auto;padding:18px 22px 32px}',
      '.dskb-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}',
      '.dskb-tile{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:14px 16px}',
      '.dskb-tile-label{font-size:12.5px;color:var(--dsw-alias-label-secondary)}',
      '.dskb-tile-value{margin-top:6px;font-size:26px;font-weight:650;letter-spacing:.2px;font-variant-numeric:tabular-nums;line-height:1.2}',
      '.dskb-tile-unit{font-size:13px;font-weight:400;color:var(--dsw-alias-label-secondary);margin-left:5px}',
      '.dskb-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:16px 18px}',
      '.dskb-columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;margin-top:12px}',
      '.dskb-section{margin-top:18px}',
      '.dskb-section-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-bottom:10px;letter-spacing:.2px}',
      '.dskb-bar-row{display:grid;grid-template-columns:minmax(96px,150px) 1fr auto;gap:12px;align-items:center;padding:5px 0;font-size:13px}',
      '.dskb-bar-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dskb-bar-track{height:8px;border-radius:4px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}',
      '.dskb-bar-fill{height:100%;border-radius:4px;background:var(--dsw-alias-brand-primary);opacity:.85}',
      '.dskb-bar-meta{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;font-size:12.5px}',
      '.dskb-chips{display:flex;flex-wrap:wrap;gap:8px}',
      '.dskb-chip{display:inline-flex;align-items:baseline;gap:7px;padding:4px 11px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);font-size:13px;cursor:default}',
      '.dskb-chip-count{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;font-size:12.5px}',
      '.dskb-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 10px;border-radius:9px;border:none;background:none;color:inherit;cursor:pointer;font-family:inherit;font-size:13.5px}',
      '.dskb-row:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.dskb-row-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}',
      '.dskb-row-meta{flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;font-size:12.5px}',
      '.dskb-pill{display:inline-flex;align-items:center;padding:1px 9px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.dskb-note{margin:12px 0 0;font-size:12.5px;color:var(--dsw-alias-label-secondary);line-height:1.6}',
      '.dskb-error{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:28px 22px;color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.dskb-error-path{font-size:13px;color:var(--dsw-alias-label-secondary);word-break:break-all}',
      '.dskb-error .dskb-note{margin:0}',
      '.dskb-empty{padding:22px 14px;color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.dskb-files{display:flex;flex:1;min-height:0;overflow:hidden}',
      '.dskb-side{flex:0 1 272px;width:272px;min-width:0;border-right:1px solid var(--dsw-alias-border-l1);display:flex;flex-direction:column;min-height:0}',
      '.dskb-search{padding:12px 14px 8px;flex:0 0 auto}',
      '.dskb-input{width:100%;box-sizing:border-box;height:32px;padding:0 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:13px;font-family:inherit;outline:none}',
      '.dskb-input:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.dskb-side-list{flex:1;min-height:0;overflow:auto;padding:0 10px 18px}',
      '.dskb-tree-dir{display:flex;align-items:center;gap:4px;width:100%;box-sizing:border-box;text-align:left;border:none;background:none;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13.5px;font-weight:600;padding:6px 8px;border-radius:7px;cursor:pointer}',
      '.dskb-tree-dir:hover{background:var(--dsw-alias-bg-layer-1)}',
      '.dskb-caret{display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;flex:0 0 auto;color:var(--dsw-alias-label-secondary);transition:transform .12s ease}',
      '.dskb-caret--open{transform:rotate(90deg)}',
      '.dskb-tree-file{display:flex;align-items:center;width:100%;box-sizing:border-box;text-align:left;border:none;background:none;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13.5px;padding:5px 8px;border-radius:7px;cursor:pointer}',
      '.dskb-tree-file:hover{background:var(--dsw-alias-bg-layer-1)}',
      '.dskb-tree-file--active{background:var(--dsw-alias-bg-layer-2)}',
      '.dskb-tree-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dskb-hit-file{display:flex;align-items:baseline;gap:8px;width:100%;box-sizing:border-box;text-align:left;border:none;background:none;font-family:inherit;font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary);padding:6px 8px;border-radius:6px;cursor:pointer}',
      '.dskb-hit-file:hover{background:var(--dsw-alias-bg-layer-1)}',
      '.dskb-hit-date{margin-left:auto;font-weight:400;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.dskb-hit{display:block;width:100%;box-sizing:border-box;text-align:left;border:none;background:none;font-family:inherit;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.55;padding:4px 8px 8px 14px;border-radius:6px;cursor:pointer;word-break:break-word}',
      '.dskb-hit:hover{background:var(--dsw-alias-bg-layer-1)}',
      '.dskb-hit-text{display:block}',
      '.dskb-hit-meta{display:block;margin-top:2px;font-size:11.5px;color:var(--dsw-alias-label-secondary);opacity:.8}',
      '.dskb-mark{background:transparent;color:var(--dsw-alias-brand-primary);font-weight:600}',
      '.dskb-main{flex:1;min-width:0;min-height:0;overflow:auto;padding:20px 26px 34px}',
      '.dskb-preview-head{padding-bottom:12px;margin-bottom:14px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dskb-preview-title{font-size:18px;font-weight:600;letter-spacing:.2px}',
      '.dskb-preview-meta{margin-top:4px;font-size:12.5px;color:var(--dsw-alias-label-secondary);word-break:break-all}',
      '.dskb-md{max-width:880px;font-size:14.5px;line-height:1.8;word-break:break-word}',
      '.dskb-md-h{margin:22px 0 8px;font-weight:600;color:var(--dsw-alias-label-primary);line-height:1.45}',
      '.dskb-md-h1{font-size:22px;margin-top:2px}',
      '.dskb-md-h2{font-size:18px;border-left:3px solid var(--dsw-alias-brand-primary);padding-left:10px}',
      '.dskb-md-h3{font-size:16px}',
      '.dskb-md-h4{font-size:15px}',
      '.dskb-md-p{margin:0 0 10px;white-space:pre-wrap}',
      '.dskb-md-list{margin:0 0 12px;padding-left:22px}',
      '.dskb-md-li{margin:4px 0}',
      '.dskb-md-quote{margin:0 0 12px;padding:8px 14px;border-left:3px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-base);border-radius:0 8px 8px 0}',
      '.dskb-md-quote .dskb-md-p{margin:0}',
      '.dskb-md-code{margin:0 0 12px;padding:11px 13px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:13px;line-height:1.65;overflow:auto;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}',
      '.dskb-md-hr{border:none;border-top:1px solid var(--dsw-alias-border-l1);margin:16px 0}',
      '.dskb-md strong{font-weight:600}',
      '.dskb-md code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:13px;padding:1px 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-2)}',
      '.dskb-caption{margin:0 0 12px;font-size:12.5px;color:var(--dsw-alias-label-secondary)}',
      '.dskb-report-card{padding:22px 26px}',
      '.dskb-report-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px}',
      '.dskb-report-title{font-size:17px;font-weight:600;letter-spacing:.2px}',
      '.dskb-report-card .dskb-md{max-width:none;font-size:14.5px;line-height:1.85}',
      '.dskb-report-card .dskb-md-h2{margin:30px 0 12px;padding-left:12px;border-left:3px solid var(--dsw-alias-brand-primary);font-size:19px;line-height:1.45}',
      '.dskb-report-card .dskb-md-h2:first-child{margin-top:6px}',
      '.dskb-report-card .dskb-md-p{margin:0 0 12px}',
      '.dskb-report-card .dskb-md-list{margin:0 0 14px;padding-left:24px}',
      '.dskb-report-card .dskb-md-li{margin:7px 0}',
      '.dskb-report-card .dskb-md-list li::marker{color:var(--dsw-alias-brand-primary);font-weight:600}',
      '.dskb-report-card .dskb-md-quote{margin:0 0 10px;padding:6px 12px;font-size:12.5px;background:var(--dsw-alias-bg-base);border-left:3px solid var(--dsw-alias-border-l2);border-radius:0 8px 8px 0}',
      '.dskb-modal{position:absolute;inset:0;display:flex;align-items:flex-start;justify-content:center;padding-top:72px;pointer-events:none;z-index:30}',
      '.dskb-modal-card{pointer-events:auto;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:16px 20px;min-width:260px;max-width:380px;display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}',
      '.dskb-modal-title{font-size:14px;font-weight:600}',
      '.dskb-modal-body{font-size:12.5px;color:var(--dsw-alias-label-secondary);line-height:1.6;word-break:break-word}',
      '.dskb-spinner{width:18px;height:18px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:dskb-spin .9s linear infinite}',
      '@keyframes dskb-spin{to{transform:rotate(360deg)}}',
      '.dskb-report-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;flex-wrap:wrap}',
      '.dskb-weekly-range{display:flex;align-items:center;gap:8px;margin:0 0 10px}',
      '.dskb-input--date{width:150px;flex:0 0 auto;height:30px}',
      '.dskb-todo-summary{display:flex;gap:8px;flex-wrap:wrap}',
      '.dskb-todo{padding:12px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dskb-todo:last-child{border-bottom:none}',
      '.dskb-todo-head{display:flex;align-items:flex-start;gap:10px}',
      '.dskb-todo-check{flex:0 0 auto;width:20px;height:20px;margin-top:1px;padding:0;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-brand-primary);font-family:inherit;font-size:11px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;opacity:.55}',
      '.dskb-todo-check:hover{border-color:var(--dsw-alias-brand-primary);opacity:1}',
      '.dskb-todo-main{flex:1;min-width:0}',
      '.dskb-todo-title{font-size:14px;line-height:1.5;color:var(--dsw-alias-label-primary);word-break:break-word}',
      '.dskb-todo-meta{margin-top:3px;font-size:12.5px;color:var(--dsw-alias-label-secondary);line-height:1.55;word-break:break-word}',
      '.dskb-todo-actions{flex:0 0 auto;display:flex;gap:6px}',
      '.dskb-todo-actions .dskb-btn{height:26px;padding:0 10px;font-size:12.5px}',
      '.dskb-todo-editor{display:flex;gap:8px;margin-top:10px;padding-left:30px;flex-wrap:wrap}',
      '.dskb-todo-editor .dskb-input{flex:1;min-width:180px}',
      '.dskb-todo--closed{padding:10px 0}',
      '.dskb-todo--closed .dskb-todo-title{color:var(--dsw-alias-label-secondary)}',
      '.dskb-todo-tag{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11.5px;margin-left:6px}',
      '.dskb-note--error{color:var(--dsw-alias-state-error-primary)}',
      '.dskb-note--warn{color:var(--dsw-alias-state-warn-primary)}',
      '.dskb-log-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.dskb-log-path{font-size:14px;font-weight:600;word-break:break-all}',
      '.dskb-log-meta{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin-top:4px}',
      '.dskb-kinds{display:flex;flex-wrap:wrap;gap:8px;margin:2px 0 12px}',
      '.dskb-kind{appearance:none;font-family:inherit;font-size:13px;padding:6px 13px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.dskb-kind:hover{color:var(--dsw-alias-label-primary)}',
      '.dskb-kind--active{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);font-weight:600}',
      '.dskb-textarea{width:100%;box-sizing:border-box;min-height:120px;resize:vertical;padding:11px 13px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:1.65;outline:none}',
      '.dskb-textarea:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.dskb-preview{margin-top:12px;padding:11px 13px;border-radius:10px;border:1px dashed var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word}',
      '.dskb-log-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:12px;flex-wrap:wrap}',
      '.dskb-status{font-size:12.5px;color:var(--dsw-alias-state-success-primary);word-break:break-all}',
      '.dskb-status--error{color:var(--dsw-alias-state-error-primary)}',
      '.dskb-details{margin-top:14px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.dskb-details summary{cursor:pointer;font-size:13px;color:var(--dsw-alias-label-secondary)}',
      '.dskb-details pre{margin:10px 0 0;padding:12px;border-radius:10px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;line-height:1.6;overflow:auto;white-space:pre}',
      '@media (max-width:900px){.dskb-side{flex-basis:208px;width:208px}}',
      '@media (max-width:640px){.dskb-files{flex-direction:column}.dskb-side{flex:0 0 auto;width:auto;max-height:40%;border-right:none;border-bottom:1px solid var(--dsw-alias-border-l1)}.dskb-main{padding:14px 14px 24px}}',
        // ===== antd 观感层：只改视觉 token，不改布局属性（display/flex/grid/position 一律不动）=====
        '.dskb-root{--kb-primary:var(--dsw-alias-brand-primary,#1677ff);--kb-border:var(--dsw-alias-border-l2,#d9d9d9);--kb-split:#f0f0f0;--kb-text:var(--dsw-alias-label-primary,#1f1f1f);--kb-text-2:var(--dsw-alias-label-secondary,#8c8c8c);--kb-bg-2:var(--dsw-alias-bg-layer-1,#fafafa)}',
        '.dskb-btn{border-radius:6px;height:32px;font-size:14px;border-color:var(--kb-border);transition:border-color .2s,color .2s,background .2s}',
        '.dskb-btn:hover:not(:disabled){border-color:var(--kb-primary);color:var(--kb-primary)}',
        '.dskb-btn--primary{background:var(--kb-primary);border-color:var(--kb-primary);color:#fff}',
        '.dskb-btn--primary:hover:not(:disabled){background:#4096ff;border-color:#4096ff;color:#fff}',
        '.dskb-input,.dskb-input--date,.dskb-textarea{border-radius:6px;border-color:var(--kb-border);font-size:14px}',
        '.dskb-input:hover,.dskb-textarea:hover{border-color:var(--kb-primary)}',
        '.dskb-input:focus,.dskb-input--date:focus,.dskb-textarea:focus{border-color:var(--kb-primary);box-shadow:0 0 0 2px rgba(22,119,255,.12);outline:none}',
        '.dskb-card,.dskb-report-card{border-radius:8px;border-color:var(--kb-split);box-shadow:none}',
        '.dskb-chip,.dskb-pill,.dskb-kind{border-radius:4px}',
        '.dskb-kind:hover{border-color:var(--kb-primary);color:var(--kb-primary)}',
        '.dskb-kind--active{background:rgba(22,119,255,.1);border-color:var(--kb-primary);color:var(--kb-primary)}',
        '.dskb-tree-file--active{background:rgba(22,119,255,.1);color:var(--kb-primary)}',
        '.dskb-todo-check{border-radius:4px}',
        '.dskb-todo-check:hover{border-color:var(--kb-primary);color:var(--kb-primary)}',
        '.dskb-mark{background:rgba(255,197,61,.35);border-radius:2px}',
        '.dskb-todo-editor .dskb-textarea{flex:1;min-width:200px;min-height:84px}',
        '.dskb-modal-card{border-radius:8px;box-shadow:0 6px 16px rgba(0,0,0,.08),0 3px 6px -4px rgba(0,0,0,.12)}',
        '.dskb-md-code{border-radius:4px;font-size:12.5px}',
        '.dskb-root{--kb-bg:var(--dsw-alias-bg-base,#fff)}',
        '.dskb-seg{display:inline-flex;align-items:center;gap:3px;padding:3px;border-radius:8px;background:var(--kb-bg-2);border:1px solid var(--kb-border)}',
        '.dskb-seg-item{border:none;background:transparent;padding:4px 16px;border-radius:6px;font-size:13px;line-height:20px;font-family:inherit;color:var(--kb-text-2);cursor:pointer;transition:all .15s;white-space:nowrap}',
        '.dskb-seg-item:hover:not(:disabled):not(.dskb-seg-item--active){color:var(--kb-text);background:rgba(0,0,0,.04)}',
        '.dskb-seg-item--active,.dskb-seg-item--active:hover{background:var(--kb-primary);color:#fff;font-weight:600;box-shadow:0 2px 6px rgba(22,119,255,.35)}',
        '.dskb-seg-item:disabled{opacity:.6;cursor:not-allowed}',
        '.dskb-linkbtn{border:none;background:transparent;padding:0;margin:0;font-size:12.5px;font-family:inherit;color:var(--kb-primary);cursor:pointer;text-align:left}',
        '.dskb-linkbtn:hover{text-decoration:underline}',
        // ===== 飞书风格：F5F6F7 底 / 白卡片柔阴影 / 3370FF 强调 / 8px 圆角 / .2s 过渡 =====
        '@keyframes dskb-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}',
        '@keyframes dskb-zoom{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}',
        '.dskb-root{--kb-primary:var(--dsw-alias-brand-primary,#3370ff);--kb-primary-hover:#4e83fd;--kb-primary-soft:rgba(51,112,255,.08);--kb-text:var(--dsw-alias-label-primary,#1f2329);--kb-text-2:var(--dsw-alias-label-secondary,#646a73);--kb-text-3:#8f959e;--kb-border:#dee0e3;--kb-split:#e5e6eb;--kb-bg:var(--dsw-alias-bg-base,#fff);--kb-bg-2:#f5f6f7;--kb-ok:#00a870;--kb-warn:#ff8800;--kb-danger:#f54a45;--kb-shadow-1:0 1px 3px rgba(31,35,41,.06),0 1px 2px rgba(31,35,41,.04);--kb-shadow-2:0 4px 12px rgba(31,35,41,.09),0 2px 4px rgba(31,35,41,.05);--kb-shadow-3:0 8px 32px rgba(31,35,41,.16);background:var(--kb-bg)}',

        '.dskb-scroll{padding-top:18px}',
        '.dskb-card,.dskb-report-card{animation:dskb-in .22s ease both}',
        '.dskb-hd-title{font-size:16px;font-weight:600;letter-spacing:.1px}',
        '.dskb-hd-sub{font-size:12px;color:var(--kb-text-3)}',

        '.dskb-tabs{border-bottom-color:var(--kb-split)}',
        '.dskb-tab{font-size:14px;color:var(--kb-text-2);transition:color .2s,background .2s;border-radius:6px 6px 0 0}',
        '.dskb-tab:hover{color:var(--kb-text);background:var(--kb-bg-2)}',
        '.dskb-tab--active,.dskb-tab--active:hover{color:var(--kb-primary);font-weight:500;background:transparent}',
        '.dskb-tab--active::after{background:var(--kb-primary);height:2px;border-radius:2px}',

        '.dskb-card,.dskb-report-card{background:var(--kb-bg);border:1px solid var(--kb-split);border-radius:8px;box-shadow:var(--kb-shadow-1);transition:box-shadow .2s,border-color .2s,transform .2s}',
        '.dskb-card:hover,.dskb-report-card:hover{box-shadow:var(--kb-shadow-2);border-color:var(--kb-border);transform:translateY(-1px)}',
        '.dskb-section-title{font-size:13px;font-weight:600;color:var(--kb-text);letter-spacing:.2px;margin-bottom:10px}',

        '.dskb-tiles{gap:12px}',
        '.dskb-tile{background:var(--kb-bg-2);border-radius:8px;box-shadow:none;transition:background .2s,transform .2s}',
        '.dskb-tile:hover{background:#eef0f2;transform:translateY(-1px)}',
        '.dskb-tile-label{font-size:12px;color:var(--kb-text-3)}',
        '.dskb-tile-value{font-weight:600;letter-spacing:-.3px;color:var(--kb-text)}',

        '.dskb-btn{height:32px;padding:0 14px;border-radius:6px;border:1px solid var(--kb-border);background:var(--kb-bg);color:var(--kb-text);font-size:14px;transition:all .2s}',
        '.dskb-btn:hover:not(:disabled){background:var(--kb-bg-2);border-color:var(--kb-border);color:var(--kb-text);box-shadow:var(--kb-shadow-1);transform:translateY(-1px)}',
        '.dskb-btn:active:not(:disabled){transform:translateY(0);box-shadow:none}',
        '.dskb-btn:disabled{background:var(--kb-bg-2);color:var(--kb-text-3);border-color:var(--kb-split)}',
        '.dskb-btn--primary{background:var(--kb-primary);border-color:var(--kb-primary);color:#fff;box-shadow:0 1px 2px rgba(51,112,255,.24)}',
        '.dskb-btn--primary:hover:not(:disabled){background:var(--kb-primary-hover);border-color:var(--kb-primary-hover);color:#fff;box-shadow:0 4px 12px rgba(51,112,255,.28);transform:translateY(-1px)}',

        '.dskb-input,.dskb-input--date,.dskb-textarea{border-radius:6px;border:1px solid var(--kb-border);font-size:14px;transition:border-color .2s,box-shadow .2s}',
        '.dskb-input:hover,.dskb-input--date:hover,.dskb-textarea:hover{border-color:#c2c5ca}',
        '.dskb-input:focus,.dskb-input--date:focus,.dskb-textarea:focus{border-color:var(--kb-primary);box-shadow:0 0 0 3px rgba(51,112,255,.12)}',

        '.dskb-tree-dir,.dskb-tree-file,.dskb-row{transition:background .18s,color .18s}',
        '.dskb-tree-dir:hover,.dskb-row:hover{background:var(--kb-bg-2)}',
        '.dskb-tree-file{border-radius:6px}',
        '.dskb-tree-file:hover{background:var(--kb-bg-2);color:var(--kb-text)}',
        '.dskb-tree-file--active,.dskb-tree-file--active:hover{background:var(--kb-primary-soft);color:var(--kb-primary);font-weight:500}',

        '.dskb-hit{border:1px solid var(--kb-split);border-radius:8px;background:var(--kb-bg);transition:box-shadow .2s,border-color .2s,transform .2s}',
        '.dskb-hit:hover{border-color:var(--kb-border);box-shadow:var(--kb-shadow-1);transform:translateY(-1px)}',
        '.dskb-mark{background:rgba(255,193,7,.32);color:inherit;border-radius:2px;padding:0 1px}',

        '.dskb-chip{background:var(--kb-bg-2);border:1px solid transparent;border-radius:4px;transition:background .2s,border-color .2s,color .2s}',
        '.dskb-chip:hover{background:var(--kb-primary-soft);border-color:transparent;color:var(--kb-primary)}',
        '.dskb-chip-count{color:var(--kb-primary)}',
        '.dskb-pill{border-radius:4px;background:var(--kb-bg-2);border:1px solid var(--kb-split);color:var(--kb-text-2)}',

        '.dskb-bar-track{background:#eef0f2;border-radius:4px}',
        '.dskb-bar-fill{background:var(--kb-primary);border-radius:4px;transition:width .3s ease}',
        '.dskb-bar-row:hover .dskb-bar-name{color:var(--kb-text)}',

        '.dskb-kind{border-radius:4px;border-color:var(--kb-border);transition:all .2s}',
        '.dskb-kind:hover{border-color:var(--kb-primary);color:var(--kb-primary);background:var(--kb-primary-soft)}',
        '.dskb-kind--active,.dskb-kind--active:hover{background:var(--kb-primary-soft);border-color:var(--kb-primary);color:var(--kb-primary);font-weight:500}',

        '.dskb-seg{background:var(--kb-bg-2);border:1px solid transparent;border-radius:8px;padding:2px}',
        '.dskb-seg-item{border-radius:6px;font-size:13px;color:var(--kb-text-2);transition:all .2s}',
        '.dskb-seg-item:hover:not(:disabled):not(.dskb-seg-item--active){color:var(--kb-text);background:rgba(31,35,41,.05)}',
        '.dskb-seg-item--active,.dskb-seg-item--active:hover{background:var(--kb-bg);color:var(--kb-primary);font-weight:500;box-shadow:0 1px 3px rgba(31,35,41,.12)}',

        '.dskb-md-code{background:var(--kb-bg-2);border:1px solid var(--kb-split);border-radius:4px;color:#3461d6}',
        '.dskb-md-quote{border-left:3px solid var(--kb-primary);background:var(--kb-bg-2);border-radius:0 4px 4px 0;color:var(--kb-text-2)}',
        '.dskb-md-h1,.dskb-md-h2,.dskb-md-h3,.dskb-md-h4{letter-spacing:.1px}',
        '.dskb-group-name{font-size:12px;font-weight:600;color:var(--kb-text-3);padding:8px 0 4px;letter-spacing:.2px}',

        '.dskb-todo{border-bottom:1px solid var(--kb-split);transition:background .18s}',
        '.dskb-todo:hover{background:var(--kb-bg-2)}',
        '.dskb-todo-check{border-radius:4px;border-color:var(--kb-border);transition:all .18s}',
        '.dskb-todo-check:hover{border-color:var(--kb-primary);color:var(--kb-primary);box-shadow:0 0 0 3px rgba(51,112,255,.12)}',
        '.dskb-todo-tag{background:var(--kb-primary-soft);color:var(--kb-primary);border-radius:4px}',
        '.dskb-todo--closed .dskb-todo-title{color:var(--kb-text-3);text-decoration:line-through;text-decoration-color:var(--kb-text-3)}',

        '.dskb-modal{background:rgba(31,35,41,.45);backdrop-filter:blur(2px);animation:dskb-in .16s ease both}',
        '.dskb-modal-card{border-radius:10px;box-shadow:var(--kb-shadow-3);animation:dskb-zoom .2s cubic-bezier(.22,1,.36,1) both}',
        '.dskb-spinner{border-top-color:var(--kb-primary)}',
        '.dskb-linkbtn{color:var(--kb-primary);transition:color .18s}',
        '.dskb-linkbtn:hover{color:var(--kb-primary-hover);text-decoration:underline}',

        '.dskb-scroll,.dskb-files,.dskb-main,.dskb-preview,.dskb-side{scrollbar-width:thin}',
        '.dskb-scroll::-webkit-scrollbar-thumb,.dskb-files::-webkit-scrollbar-thumb,.dskb-main::-webkit-scrollbar-thumb,.dskb-preview::-webkit-scrollbar-thumb,.dskb-side::-webkit-scrollbar-thumb{background:#d7d9de;border-radius:4px}',
        '.dskb-scroll::-webkit-scrollbar-thumb:hover,.dskb-files::-webkit-scrollbar-thumb:hover,.dskb-main::-webkit-scrollbar-thumb:hover,.dskb-preview::-webkit-scrollbar-thumb:hover,.dskb-side::-webkit-scrollbar-thumb:hover{background:#c2c5ca}',
        // ===== 色彩校正：宿主品牌色接近黑色，这里全部改用飞书固定色值 =====
        '.dskb-root{--kb-primary:#3370ff;--kb-primary-hover:#4e83fd;--kb-primary-soft:rgba(51,112,255,.09);--kb-text:#1f2329;--kb-text-2:#646a73;--kb-text-3:#8f959e;--kb-border:#dee0e3;--kb-split:#e5e6eb;--kb-bg:#ffffff;--kb-bg-2:#f5f6f7}',

        '.dskb-btn{background:#ffffff;color:#1f2329;border-color:#dee0e3}',
        '.dskb-btn:hover:not(:disabled){background:#f5f6f7;color:#1f2329;border-color:#c9ccd1}',
        '.dskb-btn--primary,.dskb-btn--primary:hover:not(:disabled){color:#ffffff}',
        '.dskb-btn:disabled{background:#f5f6f7;color:#8f959e;border-color:#e5e6eb}',
        '.dskb-btn.dskb-btn--primary{background:#3370ff;border-color:#3370ff;color:#ffffff}',
        '.dskb-btn.dskb-btn--primary:hover:not(:disabled){background:#4e83fd;border-color:#4e83fd;color:#ffffff}',
        '.dskb-btn.dskb-btn--primary:disabled{background:#f5f6f7;border-color:#e5e6eb;color:#8f959e}',
        '.dskb-btn:disabled:hover{transform:none;box-shadow:none}',

        '.dskb-chip{background:#f2f3f5;color:#646a73;border:1px solid transparent}',
        '.dskb-chip:hover{background:rgba(51,112,255,.09);color:#3370ff;border-color:transparent}',
        '.dskb-chip-count{color:#3370ff}',
        '.dskb-pill{background:#f2f3f5;color:#646a73;border:1px solid transparent}',
        '.dskb-todo-tag{background:rgba(51,112,255,.09);color:#3370ff}',

        '.dskb-kind{background:#ffffff;color:#646a73;border-color:#dee0e3}',
        '.dskb-kind:hover{background:rgba(51,112,255,.09);color:#3370ff;border-color:#3370ff}',
        '.dskb-kind--active,.dskb-kind--active:hover{background:rgba(51,112,255,.09);color:#3370ff;border-color:#3370ff}',

        '.dskb-tree-dir,.dskb-row{color:#1f2329}',
        '.dskb-tree-file{color:#646a73}',
        '.dskb-tree-file.dskb-tree-file--active,.dskb-tree-file.dskb-tree-file--active:hover{background:rgba(51,112,255,.09);color:#3370ff;font-weight:500}',
        '.dskb-tree-file:hover{color:#1f2329}',

        '.dskb-seg{background:#f2f3f5}',
        '.dskb-seg-item{color:#646a73}',
        '.dskb-seg-item:hover:not(:disabled):not(.dskb-seg-item--active){color:#1f2329;background:rgba(31,35,41,.06)}',
        '.dskb-seg-item--active,.dskb-seg-item--active:hover{background:#ffffff;color:#3370ff;font-weight:500;box-shadow:0 1px 3px rgba(31,35,41,.14)}',

        '.dskb-card,.dskb-report-card{border-color:#e5e6eb}',
        '.dskb-preview-title,.dskb-md,.dskb-todo-title{color:#1f2329}',
        '.dskb-note,.dskb-caption,.dskb-log-meta,.dskb-todo-meta{color:#646a73}',
        '.dskb-hd-sub{color:#8f959e}',

        '.dskb-input,.dskb-input--date,.dskb-textarea{background:#ffffff;color:#1f2329;border-color:#dee0e3}',
        '.dskb-input::placeholder,.dskb-textarea::placeholder{color:#a8adb5}',
        // ===== 变量重映射：把宿主主题别名在插件范围内全部指向飞书色值 =====
        '.dskb-root{--dsw-alias-brand-primary:#3370ff;--dsw-alias-label-primary:#1f2329;--dsw-alias-label-secondary:#646a73;--dsw-alias-bg-base:#ffffff;--dsw-alias-bg-layer-1:#f5f6f7;--dsw-alias-bg-layer-2:#eef0f2;--dsw-alias-border-l1:#e5e6eb;--dsw-alias-border-l2:#dee0e3;--dsw-alias-state-error-primary:#f54a45;--dsw-alias-state-success-primary:#00a870;--dsw-alias-state-warn-primary:#ff8800}',
        // ===== 橙色主题：填充 #F5822B，文字用深橙 #D2690F 保证对比度 =====
        '.dskb-root{--kb-primary:#f5822b;--kb-primary-hover:#ff9a4d;--kb-primary-soft:rgba(245,130,43,.11);--dsw-alias-brand-primary:#f5822b}',

        '.dskb-tab--active,.dskb-tab--active:hover{color:#d2690f}',
        '.dskb-tab--active::after{background:#f5822b}',

        '.dskb-btn.dskb-btn--primary{background:#f5822b;border-color:#f5822b;color:#ffffff;box-shadow:0 1px 2px rgba(245,130,43,.28)}',
        '.dskb-btn.dskb-btn--primary:hover:not(:disabled){background:#ff9a4d;border-color:#ff9a4d;color:#ffffff;box-shadow:0 4px 12px rgba(245,130,43,.32)}',

        '.dskb-input:focus,.dskb-input--date:focus,.dskb-textarea:focus{border-color:#f5822b;box-shadow:0 0 0 3px rgba(245,130,43,.15)}',
        '.dskb-input:hover,.dskb-input--date:hover,.dskb-textarea:hover{border-color:#f0c39a}',

        '.dskb-seg-item--active,.dskb-seg-item--active:hover{background:#ffffff;color:#d2690f;font-weight:500;box-shadow:0 1px 3px rgba(31,35,41,.14)}',

        '.dskb-kind:hover{border-color:#f5822b;color:#d2690f;background:rgba(245,130,43,.10)}',
        '.dskb-kind--active,.dskb-kind--active:hover{background:rgba(245,130,43,.11);border-color:#f5822b;color:#d2690f}',

        '.dskb-tree-file.dskb-tree-file--active,.dskb-tree-file.dskb-tree-file--active:hover{background:rgba(245,130,43,.12);color:#c25e12}',

        '.dskb-chip:hover{background:rgba(245,130,43,.10);color:#c25e12;border-color:transparent}',
        '.dskb-chip-count{color:#d2690f}',
        '.dskb-todo-tag{background:rgba(245,130,43,.14);color:#c25e12}',

        '.dskb-linkbtn{color:#d2690f}',
        '.dskb-linkbtn:hover{color:#c25e12;text-decoration:underline}',

        '.dskb-bar-fill{background:#f5822b}',
        '.dskb-md-quote{border-left-color:#f5822b}',
        '.dskb-spinner{border-top-color:#f5822b}',
        '.dskb-todo:hover{background:rgba(245,130,43,.04)}',
        '.dskb-todo-check:hover{border-color:#f5822b;color:#d2690f;box-shadow:0 0 0 3px rgba(245,130,43,.14)}',
        '.dskb-scroll::-webkit-scrollbar-thumb{background:#f0d3b8}',
        '.dskb-scroll::-webkit-scrollbar-thumb:hover{background:#e8bd95}',
        '.dskb-tree-dir,.dskb-tree-dir:hover{color:#d2690f}',
        '.dskb-tree-dir .dskb-caret{color:#d2690f}',
        '.dskb-tree-dir:hover{background:rgba(245,130,43,.07)}',
    ].join('')

    function wrapTranslate(fn) {
      return (key) => {
        let value = ''
        if (typeof fn === 'function') {
          try {
            value = fn(key)
          } catch {
            value = ''
          }
        }
        if (typeof value === 'string' && value !== '' && value !== key) return value
        return ZH[key] || key
      }
    }

    function boundTranslate(ctx) {
      try {
        return ctx.locale.bind(NS)
      } catch {
        return (key) => ZH[key] || key
      }
    }

    function pad(value) {
      return String(value).padStart(2, '0')
    }

    function formatDate(iso) {
      if (!iso) return '—'
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return '—'
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    }

    function formatDateTime(iso) {
      if (!iso) return '—'
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return '—'
      return formatDate(iso) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    function formatNumber(value) {
      const number = Number(value) || 0
      return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    function basenameOf(id) {
      const text = String(id || '')
      const cut = text.lastIndexOf('/')
      return (cut === -1 ? text : text.slice(cut + 1)).replace(/\.md$/i, '')
    }

    function cleanLabel(value) {
      return String(value == null ? '' : value)
        .replace(/\s+/g, ' ')
        .replace(/^\s*\d{4}[-_.年]\d{1,2}[-_.月]\d{1,2}日?\s*[-_.]?\s*/, '')
        .trim()
    }

    function monthDayOf(date) {
      return String(date || '').slice(5)
    }

    function highlightText(text, term) {
      const source = String(text || '')
      const needle = String(term || '').trim().toLowerCase()
      if (!needle) return source
      const lower = source.toLowerCase()
      const parts = []
      let index = 0
      let key = 0
      while (index < source.length) {
        const at = lower.indexOf(needle, index)
        if (at === -1) {
          parts.push(source.slice(index))
          break
        }
        if (at > index) parts.push(source.slice(index, at))
        parts.push(h('mark', { key: 'm' + key, className: 'dskb-mark' }, source.slice(at, at + needle.length)))
        key += 1
        index = at + needle.length
      }
      return parts
    }

    function fileNameOf(id) {
      const text = String(id || '')
      const cut = text.lastIndexOf('/')
      return cut === -1 ? text : text.slice(cut + 1)
    }

    function buildFileTree(files, needle) {
      const root = { name: '', path: '', dirs: new Map(), files: [] }
      for (const file of files) {
        const id = String(file.id || '')
        if (needle) {
          const haystack = (id + ' ' + String(file.title || '') + ' ' + String(file.excerpt || '')).toLowerCase()
          if (haystack.indexOf(needle) === -1) continue
        }
        const segments = id.split('/')
        segments.pop()
        let node = root
        for (const segment of segments) {
          const path = node.path ? node.path + '/' + segment : segment
          if (!node.dirs.has(segment)) node.dirs.set(segment, { name: segment, path, dirs: new Map(), files: [] })
          node = node.dirs.get(segment)
        }
        node.files.push(file)
      }
      return root
    }

    const CARET = h(
      'svg',
      { width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': true, focusable: false },
      h('path', {
        d: 'M4.5 2.5 8 6l-3.5 3.5',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
    )

    function displayTitle(file) {
      if (!file) return ''
      const heading = (file.headings || []).find((item) => item.level === 1)
      const source = (heading && heading.text) || basenameOf(file.id) || file.title
      const label = cleanLabel(source)
      if (label) return label
      return String(file.date || '')
    }

    function localClock() {
      const now = new Date()
      return pad(now.getHours()) + ':' + pad(now.getMinutes())
    }

    function localDateString() {
      const now = new Date()
      return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate())
    }

    function isoOf(date) {
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    }

    function weekStartOf(date) {
      const value = new Date(date.getFullYear(), date.getMonth(), date.getDate())
      value.setDate(value.getDate() - ((value.getDay() + 6) % 7))
      return value
    }

    function presetRange(kind) {
      const today = new Date()
      if (kind === 'week') return { from: isoOf(weekStartOf(today)), to: isoOf(today) }
      if (kind === 'last') {
        const monday = weekStartOf(today)
        const from = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7)
        const to = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 1)
        return { from: isoOf(from), to: isoOf(to) }
      }
      if (kind === '7d') {
        const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6)
        return { from: isoOf(from), to: isoOf(today) }
      }
      if (kind === 'month') return { from: isoOf(new Date(today.getFullYear(), today.getMonth(), 1)), to: isoOf(today) }
      return null
    }

    function logErrorText(t, code) {
      switch (code) {
        case 'empty-text':
          return t('logEmpty')
        case 'too-long':
          return t('logErrLong')
        case 'unknown-kind':
          return t('logErrKind')
        case 'write-denied':
          return t('logErrDenied')
        case 'root-missing':
        case 'root-not-directory':
          return t('rootMissing')
        case 'network':
          return t('networkFailed')
        default:
          return t('logErrWrite')
      }
    }

    async function getJson(url) {
      const response = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store' })
      let body = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (!response.ok || !body) {
        const code = body && body.error && body.error.code ? body.error.code : 'http-' + response.status
        const error = new Error(code)
        error.code = code
        throw error
      }
      return body
    }

    function errorText(t, code) {
      switch (code) {
        case 'root-not-set':
          return t('rootNotSet')
        case 'root-missing':
          return t('rootMissing')
        case 'root-not-directory':
          return t('rootNotDirectory')
        case 'network':
          return t('networkFailed')
        case 'report-missing':
          return t('reportMissing')
        case 'missing':
        case 'read-failed':
          return t('fileLoadFailed')
        default:
          return t('loadFailed')
      }
    }

    /* ------------------------------- artwork -------------------------------- */

    function KnowledgeIcon(props) {
      const size = props && Number(props.size) > 0 ? Number(props.size) : 18
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          fill: 'none',
          'aria-hidden': true,
          focusable: false,
          style: { display: 'block' },
        },
        h('path', {
          d: 'M8.6 9.3c3.4-1.3 6.9-1 9.4 1v16.9c-2.5-2-6-2.3-9.4-1V9.3Z',
          fill: 'currentColor',
        }),
        h('path', {
          d: 'M27.4 9.3c-3.4-1.3-6.9-1-9.4 1v16.9c2.5-2 6-2.3 9.4-1V9.3Z',
          fill: 'currentColor',
          opacity: 0.55,
        }),
      )
    }

    /* ------------------------------ markdown -------------------------------- */

    const INLINE_RE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`)/g

    function renderInline(text, keyPrefix) {
      const source = String(text == null ? '' : text)
      const parts = []
      let last = 0
      let index = 0
      let match = null
      INLINE_RE.lastIndex = 0
      while ((match = INLINE_RE.exec(source)) !== null) {
        if (match.index > last) parts.push(source.slice(last, match.index))
        const token = match[1]
        const key = keyPrefix + '-i' + index
        index += 1
        if (token.startsWith('**') || token.startsWith('__')) {
          parts.push(h('strong', { key }, token.slice(2, -2)))
        } else {
          parts.push(h('code', { key }, token.slice(1, -1)))
        }
        last = match.index + token.length
      }
      if (last < source.length) parts.push(source.slice(last))
      return parts
    }

    function isBlockStart(line) {
      const trimmed = line.trim()
      if (trimmed === '') return true
      if (/^#{1,6}\s/.test(trimmed)) return true
      if (/^```/.test(trimmed)) return true
      if (/^>/.test(trimmed)) return true
      if (/^\s*(?:[-*•]|\d+[.、)])\s+/.test(line)) return true
      if (/^([-*_])\1{2,}$/.test(trimmed)) return true
      return false
    }

    function parseBlocks(text) {
      const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let list = null
      let index = 0
      const flush = () => {
        if (list) {
          blocks.push(list)
          list = null
        }
      }
      while (index < lines.length) {
        const line = lines[index]
        const trimmed = line.trim()
        if (trimmed === '') {
          flush()
          index += 1
          continue
        }
        if (/^```/.test(trimmed)) {
          flush()
          const buffer = []
          index += 1
          while (index < lines.length && !/^```/.test(lines[index].trim())) {
            buffer.push(lines[index])
            index += 1
          }
          index += 1
          blocks.push({ type: 'code', text: buffer.join('\n') })
          continue
        }
        const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
        if (heading) {
          flush()
          blocks.push({ type: 'h', level: heading[1].length, text: heading[2] })
          index += 1
          continue
        }
        if (/^([-*_])\1{2,}$/.test(trimmed)) {
          flush()
          blocks.push({ type: 'hr' })
          index += 1
          continue
        }
        if (/^>/.test(trimmed)) {
          flush()
          const buffer = []
          while (index < lines.length && /^\s*>/.test(lines[index])) {
            buffer.push(lines[index].replace(/^\s*>\s?/, ''))
            index += 1
          }
          blocks.push({ type: 'quote', text: buffer.join('\n') })
          continue
        }
        const ordered = /^(\s*)(\d+)[.、)]\s+(.*)$/.exec(line)
        const unordered = /^(\s*)[-*•]\s+(.*)$/.exec(line)
        if (ordered || unordered) {
          const indent = (ordered ? ordered[1] : unordered[1]).replace(/\t/g, '  ').length
          const content = ordered ? ordered[3] : unordered[2]
          const isOrdered = Boolean(ordered)
          if (!list || list.ordered !== isOrdered) {
            flush()
            list = { type: 'list', ordered: isOrdered, items: [] }
          }
          list.items.push({ depth: Math.min(3, Math.floor(indent / 2)), text: content })
          index += 1
          continue
        }
        flush()
        const buffer = [trimmed]
        index += 1
        while (index < lines.length && !isBlockStart(lines[index])) {
          buffer.push(lines[index].trim())
          index += 1
        }
        blocks.push({ type: 'p', text: buffer.join(' ') })
      }
      flush()
      return blocks
    }

    function Markdown(props) {
      const blocks = parseBlocks(props && props.text)
      const children = blocks.map((block, blockIndex) => {
        const key = 'b' + blockIndex
        if (block.type === 'h') {
          const level = Math.min(block.level, 4)
          return h('div', { key, className: 'dskb-md-h dskb-md-h' + level }, renderInline(block.text, key))
        }
        if (block.type === 'list') {
          const items = block.items.map((item, itemIndex) =>
            h(
              'li',
              {
                key: key + '-' + itemIndex,
                className: 'dskb-md-li',
                style: item.depth > 0 ? { marginLeft: item.depth * 16 } : undefined,
              },
              renderInline(item.text, key + '-' + itemIndex),
            ),
          )
          return h(block.ordered ? 'ol' : 'ul', { key, className: 'dskb-md-list' }, items)
        }
        if (block.type === 'quote') {
          const paragraphs = block.text
            .split('\n')
            .filter((line) => line.trim() !== '')
            .map((line, lineIndex) => h('p', { key: key + '-' + lineIndex, className: 'dskb-md-p' }, renderInline(line, key + '-' + lineIndex)))
          return h('blockquote', { key, className: 'dskb-md-quote' }, paragraphs)
        }
        if (block.type === 'code') return h('pre', { key, className: 'dskb-md-code' }, block.text)
        if (block.type === 'hr') return h('hr', { key, className: 'dskb-md-hr' })
        return h('p', { key, className: 'dskb-md-p' }, renderInline(block.text, key))
      })
      return h('div', { className: 'dskb-md ' + (props && props.className ? props.className : '') }, children)
    }

    /* -------------------------------- panel --------------------------------- */

    function StatTile(props) {
      return h(
        'div',
        { className: 'dskb-tile' },
        h('div', { className: 'dskb-tile-label' }, props.label),
        h('div', { className: 'dskb-tile-value' }, props.value, props.unit ? h('span', { className: 'dskb-tile-unit' }, props.unit) : null),
      )
    }

    function Panel(props) {
      const t = wrapTranslate(props && props.t)
      const [view, setView] = useState('overview')
      const [status, setStatus] = useState('loading')
      const [errorCode, setErrorCode] = useState('')
      const [data, setData] = useState(null)
      const [tick, setTick] = useState(0)
      const [refreshDueAt, setRefreshDueAt] = useState(0)
      const [query, setQuery] = useState('')
      // 目录默认全部折叠：只有被显式点开的目录才记录在此（缺省 = 折叠）。
      const [expandedDirs, setExpandedDirs] = useState({})
      const [search, setSearch] = useState({ status: 'idle', hits: [], files: [], total: 0 })
      const [weeklyRange, setWeeklyRange] = useState('week')
      const [weeklyFrom, setWeeklyFrom] = useState('')
      const [weeklyTo, setWeeklyTo] = useState('')
      const [weeklyState, setWeeklyState] = useState({ status: 'idle' })
      const [reportModal, setReportModal] = useState({ status: 'idle', title: '', message: '' })
      const [activeId, setActiveId] = useState('')
      const [fileState, setFileState] = useState({ status: 'idle' })
      const [reportState, setReportState] = useState({ status: 'idle' })
      const [kbState, setKbState] = useState({ status: 'idle', path: '', url: '', at: '', list: [] })
      const [kbQuality, setKbQuality] = useState('standard')
      const [settingsDraft, setSettingsDraft] = useState(null)
      const [settingsMsg, setSettingsMsg] = useState({ status: 'idle', text: '' })
      const [tasksInfo, setTasksInfo] = useState(null)
      const [metaBusy, setMetaBusy] = useState(false)
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [settingsTab, setSettingsTab] = useState('guide')

      // 元数据一键补齐：概览横幅与设置页都用它
      const backfillMeta = () => {
        if (metaBusy) return
        setMetaBusy(true)
        fetch(API.metaBackfill, { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: '{}' })
          .then((response) => response.json())
          .then(() => setTick((value) => value + 1))
          .catch(() => undefined)
          .then(() => setMetaBusy(false))
      }
      const [logInfo, setLogInfo] = useState({ status: 'idle' })
      const [logKind, setLogKind] = useState('progress')
      const [logText, setLogText] = useState('')
      const [logSave, setLogSave] = useState({ status: 'idle' })
      const [draftInfo, setDraftInfo] = useState({ at: '', restored: false })
      const logTextRef = useRef('')
      logTextRef.current = logText

      // 打开面板时恢复未提交的草稿
      useEffect(() => {
        try {
          const raw = window.localStorage.getItem('kb.logDraft')
          if (!raw) return undefined
          const parsed = JSON.parse(raw)
          if (parsed && typeof parsed.text === 'string' && parsed.text.trim()) {
            setLogText((current) => (current && current.trim() ? current : parsed.text))
            setDraftInfo({ at: parsed.at || '', restored: true })
          }
        } catch {
          /* 草稿损坏就当没有 */
        }
        return undefined
      }, [])

      // 输入时立即把写日志的内容存成本地草稿，并每 10 秒刷新一次时间戳：
      // 不写日志文件，避免产生半截记录或重复追加；立即保存可避免最后几秒输入丢失。
      useEffect(() => {
        const saveDraft = () => {
          const text = logTextRef.current
          if (!text || !text.trim()) return
          try {
            const at = new Date().toISOString()
            window.localStorage.setItem('kb.logDraft', JSON.stringify({ text, at }))
            setDraftInfo((current) => (current.at === at ? current : { ...current, at }))
          } catch {
            /* 存储被禁用就算了 */
          }
        }
        saveDraft()
        const timer = setInterval(saveDraft, 10000)
        return () => clearInterval(timer)
      }, [logText])
      const [todoBusy, setTodoBusy] = useState('')
      const [todoEditor, setTodoEditor] = useState('')
      const [todoText, setTodoText] = useState('')
      const [todoError, setTodoError] = useState('')
      const [newTodoText, setNewTodoText] = useState('')
      const [newTodoBusy, setNewTodoBusy] = useState(false)

      useEffect(() => {
        let cancelled = false
        setStatus((current) => (current === 'ready' ? 'refreshing' : 'loading'))
        setErrorCode('')
        getJson(API.overview + (tick > 0 ? '?refresh=1' : ''))
          .then((body) => {
            if (cancelled) return
            setData(body)
            setRefreshDueAt(Date.now() + REFRESH_INTERVAL_MS)
            if (body && body.ok) {
              setStatus('ready')
            } else {
              setErrorCode((body && body.error && body.error.code) || 'scan-failed')
              setStatus('error')
            }
          })
          .catch((error) => {
            if (cancelled) return
            setErrorCode((error && error.code) || 'network')
            setStatus('error')
          })
        return () => {
          cancelled = true
        }
      }, [tick])

      useEffect(() => {
        if (!activeId) {
          setFileState({ status: 'idle' })
          return undefined
        }
        // 切回文件页签时也重读（即使 activeId 没变）
        if (view !== 'files') return undefined
        let cancelled = false
        // 定时刷新时保留已显示的内容：不清空，避免闪烁和滚动位置丢失
        setFileState((current) =>
          current.status === 'ready' && current.body && current.body.id === activeId
            ? current
            : { status: 'loading', id: activeId },
        )
        getJson(API.file + '?id=' + encodeURIComponent(activeId))
          .then((body) => {
            if (cancelled) return
            setFileState({ status: 'ready', body })
          })
          .catch((error) => {
            if (cancelled) return
            setFileState((current) =>
              current.status === 'ready' && current.body && current.body.id === activeId
                ? current
                : { status: 'error', code: (error && error.code) || 'read-failed' },
            )
          })
        return () => {
          cancelled = true
        }
      }, [activeId, tick, view])

      useEffect(() => {
        if (view !== 'analysis') return undefined
        let cancelled = false
        // 只在首次载入时显示 loading；定时刷新保留已渲染内容，页面不跳顶
        setReportState((current) => (current.status === 'ready' ? current : { status: 'loading' }))
        getJson(API.report)
          .then((body) => {
            if (cancelled) return
            setReportState({ status: 'ready', text: (body && body.text) || '', generatedAt: (body && body.generatedAt) || '' })
          })
          .catch((error) => {
            if (cancelled) return
            setReportState((current) =>
              current.status === 'ready'
                ? current
                : { status: 'error', code: (error && error.code) || 'read-failed' },
            )
          })
        return () => {
          cancelled = true
        }
      }, [view, tick])

      useEffect(() => {
        if (view !== 'log') return undefined
        let cancelled = false
        setLogInfo((current) => (current.status === 'ready' ? current : { status: 'loading' }))
        getJson(API.log)
          .then((body) => {
            if (cancelled) return
            setLogInfo({ status: 'ready', body })
          })
          .catch((error) => {
            if (cancelled) return
            setLogInfo({ status: 'error', code: (error && error.code) || 'network' })
          })
        return () => {
          cancelled = true
        }
      }, [view, tick])

      useEffect(() => {
        if (view !== 'todos') return undefined
        setTick((value) => value + 1)
        return undefined
      }, [view])

      useEffect(() => {
        if (view !== 'kbana') return undefined
        fetch(API.kbAnalysis, { cache: 'no-store' })
          .then((response) => response.json())
          .then((body) => {
            if (!body || !body.ok) return
            const job = body.job || { status: 'idle' }
            const list = body.reports || []
            if (job.status === 'running') {
              setKbState({ status: 'running', stage: job.stage || '', path: '', url: '', at: '', list })
              return
            }
            if (job.status === 'done' && job.path) {
              setKbState({
                status: 'ready',
                stage: job.stage || '',
                path: job.path,
                url: job.url || '',
                at: job.finishedAt || '',
                list,
              })
              return
            }
            setKbState((current) => ({ ...current, list }))
          })
          .catch(() => undefined)
        return undefined
      }, [view])

      // 设置页：进入时拉一次当前生效配置
      useEffect(() => {
        if (!settingsOpen || settingsDraft) return undefined
        fetch(API.settings, { cache: 'no-store' })
          .then((response) => response.json())
          .then((body) => {
            if (!body || !body.ok) return
            const current = body.current || {}
            setSettingsDraft({
              root: current.root || '',
              quality: current.quality || 'standard',
              readonly: body.readonly || {},
              settingsFile: body.settingsFile || '',
            })
          })
          .catch(() => undefined)
        return undefined
      }, [settingsOpen, settingsDraft])

      // 自动刷新：每 30 秒重扫一次，让外部改动（转换任务、Obsidian、拷贝文件）自动反映出来。
      // 页面在后台时跳过，回到前台后下一轮自然接上。
      useEffect(() => {
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return
          if (kbState.status === 'running') return
          setTick((value) => value + 1)
        }, REFRESH_INTERVAL_MS)
        return () => clearInterval(timer)
      }, [kbState.status])

      // 设置页：进入时拉一次转换任务状态
      useEffect(() => {
        if (!settingsOpen) return undefined
        fetch(API.tasks, { cache: 'no-store' })
          .then((response) => response.json())
          .then((body) => {
            if (body && body.ok) setTasksInfo(body)
          })
          .catch(() => undefined)
        return undefined
      }, [settingsOpen])

      // 打开面板时读一次默认质量等级
      useEffect(() => {
        fetch(API.settings, { cache: 'no-store' })
          .then((response) => response.json())
          .then((body) => {
            if (body && body.ok && body.current && body.current.quality) setKbQuality(body.current.quality)
          })
          .catch(() => undefined)
        return undefined
      }, [])

      // 后台任务轮询：生成在服务端进行，切页签、最小化都不会中断；回到页面时这里把状态同步回来。
      useEffect(() => {
        if (view !== 'kbana' || kbState.status !== 'running') return undefined
        const timer = setInterval(() => {
          fetch(API.kbAnalysis, { cache: 'no-store' })
            .then((response) => response.json())
            .then((body) => {
              if (!body || !body.ok) return
              const job = body.job || { status: 'idle' }
              const list = body.reports || []
              if (job.status === 'running') {
                setKbState((current) => ({ ...current, status: 'running', stage: job.stage || '', list }))
                return
              }
              if (job.status === 'done') {
                setKbState({
                  status: 'ready',
                  stage: job.stage || '',
                  path: job.path || '',
                  url: job.url || '',
                  at: job.finishedAt || '',
                  list,
                })
                return
              }
              if (job.status === 'error') {
                setKbState({
                  status: 'error',
                  stage: job.stage || '',
                  path: '',
                  url: '',
                  at: '',
                  list,
                  error: job.error || '',
                })
                return
              }
              setKbState((current) => ({ ...current, status: 'idle', list }))
            })
            .catch(() => undefined)
        }, 2000)
        return () => clearInterval(timer)
      }, [view, kbState.status])

      useEffect(() => {
        const text = query.trim()
        if (text === '') {
          setSearch({ status: 'idle', hits: [], files: [], total: 0 })
          return undefined
        }
        let cancelled = false
        setSearch((current) => ({ ...current, status: 'loading' }))
        const timer = setTimeout(() => {
          getJson(API.search + '?q=' + encodeURIComponent(text) + '&limit=30')
            .then((body) => {
              if (cancelled) return
              setSearch({
                status: 'ready',
                hits: (body && body.hits) || [],
                files: (body && body.files) || [],
                total: (body && body.total) || 0,
              })
            })
            .catch(() => {
              if (cancelled) return
              setSearch({ status: 'error', hits: [], files: [], total: 0 })
            })
        }, 250)
        return () => {
          cancelled = true
          clearTimeout(timer)
        }
      }, [query])

      const tree = useMemo(() => buildFileTree((data && data.ok && data.files) || [], query.trim().toLowerCase()), [data, query])

      const busy = status === 'loading' || status === 'refreshing'
      const stats = (data && data.ok && data.stats) || null

      let subtitle = t('subtitleLoading')
      if (status === 'error') subtitle = errorText(t, errorCode)
      else if (data && data.ok) subtitle = data.root + ' · ' + (stats ? stats.files + ' ' + t('unitFiles') : '') + ' · ' + formatDateTime(data.scannedAt)

      const tabButton = (key, label) =>
        h(
          'button',
          {
            key,
            type: 'button',
            className: 'dskb-tab' + (view === key ? ' dskb-tab--active' : ''),
            onClick: () => setView(key),
            'aria-pressed': view === key,
          },
          label,
        )

      const refresh = () => {
        setTick((value) => value + 1)
      }

      const openFile = (id) => {
        setActiveId(id)
        setView('files')
      }

      const saveLog = () => {
        const text = logText.trim()
        if (!text || logSave.status === 'saving') return
        setLogSave({ status: 'saving' })
        fetch(API.log, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kind: logKind, text }),
          cache: 'no-store',
        })
          .then(async (response) => {
            let payload = null
            try {
              payload = await response.json()
            } catch {
              payload = null
            }
            if (!response.ok || !payload || !payload.ok) {
              const detail = payload && payload.error && payload.error.message ? String(payload.error.message) : ''
              setLogSave({
                status: 'error',
                code: (payload && payload.error && payload.error.code) || 'http-' + response.status,
                message: detail,
              })
              return
            }
            setLogSave({ status: 'saved', body: payload })
            setLogText('')
            try {
              window.localStorage.removeItem('kb.logDraft')
            } catch {
              /* 存储不可用不影响保存结果 */
            }
            setDraftInfo({ at: '', restored: false })
            setTick((value) => value + 1)
          })
          .catch((error) => {
            setLogSave({ status: 'error', code: (error && error.code) || 'network', message: String((error && error.message) || '') })
          })
      }

      const todoErrorText = (code) => {
        switch (code) {
          case 'stale':
            return t('todoErrStale')
          case 'empty-text':
            return t('todoErrEmpty')
          case 'already-carried':
            return t('todoErrCarried')
          default:
            return t('todoErrGeneric')
        }
      }

      const createTodo = () => {
        const title = newTodoText.trim()
        if (!title || newTodoBusy) return
        setNewTodoBusy(true)
        setTodoError('')
        const text = title
        fetch(API.log, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kind: 'todo', text }),
          cache: 'no-store',
        })
          .then(async (response) => {
            let payload = null
            try {
              payload = await response.json()
            } catch {
              payload = null
            }
            setNewTodoBusy(false)
            if (!response.ok || !payload || !payload.ok) {
              setTodoError(t('todoErrGeneric'))
              return
            }
            setNewTodoText('')
            setTick((value) => value + 1)
          })
          .catch(() => {
            setNewTodoBusy(false)
            setTodoError(t('todoErrGeneric'))
          })
      }

      const runTodo = (item, action, text) => {
        if (todoBusy) return
        setTodoBusy(item.id)
        setTodoError('')
        fetch(API.todos, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: item.path, line: item.line, title: item.title, action, text }),
          cache: 'no-store',
        })
          .then(async (response) => {
            let payload = null
            try {
              payload = await response.json()
            } catch {
              payload = null
            }
            setTodoBusy('')
            if (!response.ok || !payload || !payload.ok) {
              setTodoError(todoErrorText(payload && payload.error && payload.error.code))
              return
            }
            setTodoEditor('')
            setTodoText('')
            setTick((value) => value + 1)
          })
          .catch(() => {
            setTodoBusy('')
            setTodoError(t('todoErrGeneric'))
          })
      }

      const weeklyErrorText = (code) => {
        if (code === 'no-logs') return t('weeklyNoLogs')
        if (code === 'network') return t('networkFailed')
        return t('weeklyFailed')
      }

      const generateWeekly = () => {
        if (weeklyState.status === 'running' || reportModal.status === 'running') return
        const range =
          weeklyRange === 'custom'
            ? { from: weeklyFrom || localDateString(), to: weeklyTo || localDateString() }
            : presetRange(weeklyRange)
        if (!range) return
        setWeeklyState({ status: 'running' })
        setReportModal({ status: 'running', title: t('weeklyRunning'), message: '' })
        fetch(API.weekly, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(range),
          cache: 'no-store',
        })
          .then(async (response) => {
            let payload = null
            try {
              payload = await response.json()
            } catch {
              payload = null
            }
            if (!response.ok || !payload || !payload.ok) {
              const detail = payload && payload.error && payload.error.message ? String(payload.error.message) : ''
              const code = payload && payload.error && payload.error.code
              setWeeklyState({ status: 'error', code: code || 'http-' + response.status })
              setReportModal({ status: 'error', title: t('weeklyFailedTitle'), message: detail || weeklyErrorText(code) })
              return
            }
            setWeeklyState({ status: 'done', body: payload })
            setReportModal({
              status: 'done',
              title: t('weeklyDoneTitle'),
              message:
                payload.path +
                ' · ' +
                t('weeklyStats')
                  .replace('{files}', String(payload.stats.files))
                  .replace('{todos}', String(payload.stats.todos)),
            })
            setTick((value) => value + 1)
          })
          .catch(() => {
            setWeeklyState({ status: 'error', code: 'network' })
            setReportModal({ status: 'error', title: t('weeklyFailedTitle'), message: t('networkFailed') })
          })
      }

      const toggleDir = (path) => {
        setExpandedDirs((current) => ({ ...current, [path]: !current[path] }))
      }

      const reloadReport = () => {
        if (reportModal.status === 'running') return
        setReportModal({ status: 'running', title: t('reportRunning'), message: '' })
        fetch(API.reportRefresh, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
          cache: 'no-store',
        })
          .then(async (response) => {
            let body = null
            try {
              body = await response.json()
            } catch {
              body = null
            }
            if (!response.ok || !body || !body.ok) {
              const detail = body && body.error && body.error.message ? String(body.error.message) : ''
              setReportModal({ status: 'error', title: t('reportFailedTitle'), message: detail || t('reportFailed') })
              return
            }
            setReportState({ status: 'ready', text: body.text || '', generatedAt: body.generatedAt || '' })
            setReportModal({
              status: 'done',
              title: t('reportDoneTitle'),
              message:
                t('reportGeneratedAt') + ' ' + formatDateTime(body.generatedAt) + ' · ' + t('reportCoverage').replace('{n}', String(body.files || 0)),
            })
          })
          .catch(() => {
            setReportModal({ status: 'error', title: t('reportFailedTitle'), message: t('networkFailed') })
          })
      }

      const forceExpand = query.trim() !== ''

      const renderTree = (node, depth) => {
        const items = []
        const dirs = [...node.dirs.values()].sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'))
        for (const dir of dirs) {
          // 默认折叠；搜索时（forceExpand）临时全展开以便看到命中位置。
          const expanded = forceExpand || Boolean(expandedDirs[dir.path])
          items.push(
            h(
              'button',
              {
                key: 'dir-' + dir.path,
                type: 'button',
                className: 'dskb-tree-dir',
                style: { paddingLeft: 8 + depth * 14 + 'px' },
                onClick: () => toggleDir(dir.path),
                'aria-expanded': expanded,
                title: dir.path,
              },
              h('span', { className: 'dskb-caret' + (expanded ? ' dskb-caret--open' : '') }, CARET),
              h('span', { className: 'dskb-tree-name' }, dir.name),
            ),
          )
          if (expanded) items.push(...renderTree(dir, depth + 1))
        }
        const files = node.files
          .slice()
          .sort((left, right) => fileNameOf(left.id).localeCompare(fileNameOf(right.id), 'zh-Hans-CN'))
        for (const file of files) {
          items.push(
            h(
              'button',
              {
                key: 'tree-' + file.id,
                type: 'button',
                className: 'dskb-tree-file' + (file.id === activeId ? ' dskb-tree-file--active' : ''),
                style: { paddingLeft: 8 + depth * 14 + 18 + 'px' },
                onClick: () => setActiveId(file.id),
                title: file.id,
              },
              h('span', { className: 'dskb-tree-name' }, fileNameOf(file.id)),
            ),
          )
        }
        return items
      }

      let body = null
      if (status === 'error') {
        const root = data && data.root
        const code = errorCode || (data && data.error && data.error.code) || ''
        if (code === 'root-not-set') {
          body = h(
            'div',
            { className: 'dskb-error' },
            h('div', null, t('rootNotSet')),
            h('div', { className: 'dskb-note' }, t('rootNotSetHint')),
            h(
              'button',
              {
                type: 'button',
                className: 'dskb-btn dskb-btn--primary',
                onClick: () => {
                  setSettingsTab('basic')
                  setSettingsOpen(true)
                },
              },
              t('rootSetAction'),
            ),
          )
        } else {
          body = h(
            'div',
            { className: 'dskb-error' },
            h('div', null, errorText(t, errorCode)),
            root ? h('div', { className: 'dskb-error-path' }, root) : null,
            h('div', { className: 'dskb-note' }, t('rootHint')),
            h('button', { type: 'button', className: 'dskb-btn', onClick: refresh }, t('retry')),
          )
        }
      } else if (!data) {
        body = h('div', { className: 'dskb-error' }, h('div', null, t('loading')))
      } else if (!data.ok) {
        body = h(
          'div',
          { className: 'dskb-error' },
          h('div', null, errorText(t, (data.error && data.error.code) || 'root-missing')),
          h('button', { type: 'button', className: 'dskb-btn', onClick: refresh }, t('retry')),
        )
      } else if (view === 'overview') {
        const maxChars = Math.max.apply(null, (data.byDir || []).map((item) => item.chars).concat([1]))
        const columns = []
        if ((data.byDir || []).length > 0) {
          columns.push(
            h(
              'div',
              { key: 'byDir', className: 'dskb-card' },
              h('div', { className: 'dskb-section-title' }, t('byDirTitle')),
              data.byDir.map((item) =>
                h(
                  'div',
                  { key: 'dir-' + (item.name || 'root'), className: 'dskb-bar-row' },
                  h('div', { className: 'dskb-bar-name', title: item.name || t('rootDir') }, item.name || t('rootDir')),
                  h('div', { className: 'dskb-bar-track' }, h('div', { className: 'dskb-bar-fill', style: { width: Math.max(4, Math.round((item.chars / maxChars) * 100)) + '%' } })),
                  h('div', { className: 'dskb-bar-meta' }, formatNumber(item.files) + ' ' + t('unitFiles') + ' · ' + formatNumber(item.chars) + ' ' + t('unitChars')),
                ),
              ),
            ),
          )
        }
        if ((data.topics || []).length > 0) {
          columns.push(
            h(
              'div',
              { key: 'topics', className: 'dskb-card' },
              h('div', { className: 'dskb-section-title' }, t('topicTitle')),
              h(
                'div',
                { className: 'dskb-chips' },
                data.topics.map((topic) =>
                  h(
                    'span',
                    {
                      key: 'topic-' + topic.term,
                      className: 'dskb-chip',
                      title: topic.term + ' · ' + t('noteTopics'),
                    },
                    topic.term,
                    h('span', { className: 'dskb-chip-count' }, formatNumber(topic.count) + ' ' + t('countTimes') + ' · ' + formatNumber(topic.files) + ' ' + t('unitFiles')),
                  ),
                ),
              ),
              h('p', { className: 'dskb-note' }, t('noteTopics')),
            ),
          )
        }

        const children = []
        if (stats) {
          children.push(
            h(
              'div',
              { key: 'tiles', className: 'dskb-tiles' },
              h(StatTile, { label: t('statFiles'), value: formatNumber(stats.files), unit: t('unitFiles') }),
              h(StatTile, { label: t('statDirs'), value: formatNumber(stats.dirs), unit: t('unitDirs') }),
              h(StatTile, { label: t('statChars'), value: formatNumber(stats.chars), unit: t('unitChars') }),
              stats.todos ? h(StatTile, { label: t('statTodos'), value: formatNumber(stats.todos.open), unit: '' }) : null,
              h(StatTile, { label: t('statLatest'), value: formatDate(stats.latest), unit: '' }),
            ),
          )
        }
        if (columns.length > 0) children.push(h('div', { key: 'columns', className: 'dskb-columns' }, columns))
        const missingMetaCount = Number((data.stats && data.stats.metaMissing) || 0)
        if (missingMetaCount > 0) {
          children.push(
            h(
              'div',
              {
                key: 'meta-warn',
                className: 'dskb-card',
                style: { marginTop: 12, borderColor: '#f0c39a', background: 'rgba(245,130,43,.06)' },
              },
              h(
                'div',
                { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
                h(
                  'span',
                  { className: 'dskb-note', style: { color: '#c25e12', flex: 1, minWidth: 160 } },
                  '有 ' + missingMetaCount + ' 篇笔记缺少元数据，它们进不了相关方矩阵和时间线',
                ),
                h(
                  'button',
                  { type: 'button', className: 'dskb-btn', disabled: metaBusy, onClick: backfillMeta },
                  metaBusy ? '补齐中…' : '一键补齐',
                ),
              ),
              h(
                'p',
                { className: 'dskb-note', style: { marginTop: 6, fontSize: 11, opacity: 0.75 } },
                '按目录推断 type（日志/汇报/待办/资料），日期从文件名取；只补没有元数据的文件，正文不动。',
              ),
            ),
          )
        }
        if ((data.files || []).length === 0) {
          children.push(h('p', { key: 'empty', className: 'dskb-note' }, t('noFiles')))
        }
        children.push(h('p', { key: 'note', className: 'dskb-note' }, t('noteMd')))
        body = h('div', { className: 'dskb-scroll' }, children)
      } else if (view === 'files') {
        const treeItems = renderTree(tree, 0)
        const hasFiles = (data.files || []).length > 0
        const searching = query.trim() !== ''

        const renderSearch = () => {
          if (search.status === 'loading') return h('div', { className: 'dskb-empty' }, t('loading'))
          if (search.status === 'error') return h('div', { className: 'dskb-empty' }, t('searchFailed'))
          const items = []
          if ((search.files || []).length > 0) {
            items.push(h('div', { key: 'files-label', className: 'dskb-group-name' }, t('searchFilesLabel')))
            for (const file of search.files) {
              items.push(
                h(
                  'button',
                  { key: 'sf-' + file, type: 'button', className: 'dskb-hit-file', onClick: () => setActiveId(file), title: file },
                  h('span', { className: 'dskb-tree-name' }, fileNameOf(file)),
                ),
              )
            }
          }
          items.push(h('div', { key: 'hits-label', className: 'dskb-group-name' }, t('searchHitsLabel') + '（' + (search.total || 0) + '）'))
          if ((search.hits || []).length === 0) {
            items.push(h('div', { key: 'no-hits', className: 'dskb-empty' }, t('searchNoHits')))
            return items
          }
          let lastPath = ''
          for (const hit of search.hits) {
            if (hit.path !== lastPath) {
              lastPath = hit.path
              items.push(
                h(
                  'button',
                  { key: 'hp-' + hit.path, type: 'button', className: 'dskb-hit-file', onClick: () => setActiveId(hit.path), title: hit.path },
                  h('span', { className: 'dskb-tree-name' }, fileNameOf(hit.path)),
                  h('span', { className: 'dskb-hit-date' }, hit.date),
                ),
              )
            }
            items.push(
              h(
                'button',
                { key: 'h-' + hit.path + '-' + hit.line, type: 'button', className: 'dskb-hit', onClick: () => setActiveId(hit.path) },
                h('span', { className: 'dskb-hit-text' }, highlightText(hit.snippet, query.trim())),
                h('span', { className: 'dskb-hit-meta' }, (hit.heading ? hit.heading + ' · ' : '') + 'L' + hit.line),
              ),
            )
          }
          return items
        }

        let preview = null
        if (!activeId) {
          preview = h('div', { className: 'dskb-empty' }, t('previewEmpty'))
        } else if (fileState.status === 'loading') {
          preview = h('div', { className: 'dskb-empty' }, t('loading'))
        } else if (fileState.status === 'error') {
          preview = h('div', { className: 'dskb-empty' }, errorText(t, fileState.code))
        } else if (fileState.status === 'ready' && fileState.body && fileState.body.ok) {
          const payload = fileState.body
          preview = h(
            'div',
            null,
            h(
              'div',
              { className: 'dskb-preview-head' },
              h('div', { className: 'dskb-preview-title' }, fileNameOf(activeId)),
              h('div', { className: 'dskb-preview-meta' }, activeId + ' · ' + t('updatedAt') + ' ' + formatDateTime(payload.mtime)),
            ),
            payload.truncated ? h('p', { className: 'dskb-note' }, t('truncated')) : h(Markdown, { text: payload.content }),
          )
        } else {
          preview = h('div', { className: 'dskb-empty' }, t('previewEmpty'))
        }

        body = h(
          'div',
          { className: 'dskb-files' },
          h(
            'div',
            { className: 'dskb-side' },
            h('div', { className: 'dskb-search' }, h('input', { className: 'dskb-input', type: 'search', placeholder: t('searchPlaceholder'), value: query, onChange: (event) => setQuery(event.target.value) })),
            h(
              'div',
              { className: 'dskb-side-list' },
              searching
                ? renderSearch()
                : hasFiles
                  ? treeItems.length > 0
                    ? treeItems
                    : h('div', { className: 'dskb-empty' }, t('listEmpty'))
                  : h('div', { className: 'dskb-empty' }, t('noFiles')),
            ),
          ),
          h('div', { className: 'dskb-main' }, preview),
        )
      } else if (view === 'analysis') {
        const rangeChips = [
          ['week', t('rangeWeek')],
          ['last', t('rangeLast')],
          ['7d', t('range7d')],
          ['month', t('rangeMonth')],
          ['custom', t('rangeCustom')],
        ]
        const weeklyCard = h(
          'div',
          { key: 'weekly', className: 'dskb-card', style: { marginBottom: 12 } },
          h('div', { className: 'dskb-section-title' }, t('weeklyTitle')),
          h(
            'div',
            { className: 'dskb-kinds' },
            rangeChips.map(([kind, label]) =>
              h(
                'button',
                {
                  key: kind,
                  type: 'button',
                  className: 'dskb-kind' + (weeklyRange === kind ? ' dskb-kind--active' : ''),
                  onClick: () => setWeeklyRange(kind),
                  'aria-pressed': weeklyRange === kind,
                },
                label,
              ),
            ),
          ),
          weeklyRange === 'custom'
            ? h(
                'div',
                { className: 'dskb-weekly-range' },
                h('input', {
                  className: 'dskb-input dskb-input--date',
                  type: 'date',
                  value: weeklyFrom,
                  onChange: (event) => setWeeklyFrom(event.target.value),
                }),
                h('span', { className: 'dskb-log-meta' }, '—'),
                h('input', {
                  className: 'dskb-input dskb-input--date',
                  type: 'date',
                  value: weeklyTo,
                  onChange: (event) => setWeeklyTo(event.target.value),
                }),
              )
            : null,
          h(
            'div',
            { className: 'dskb-log-foot' },
            h(
              'span',
              { className: weeklyState.status === 'error' ? 'dskb-status dskb-status--error' : 'dskb-log-meta' },
              weeklyState.status === 'error'
                ? weeklyErrorText(weeklyState.code)
                : weeklyState.status === 'done'
                  ? t('weeklySaved') + ' ' + weeklyState.body.path
                  : t('weeklyHint'),
            ),
            h(
              'button',
              { type: 'button', className: 'dskb-btn dskb-btn--primary', onClick: generateWeekly, disabled: weeklyState.status === 'running' || reportModal.status === 'running' },
              weeklyState.status === 'running' ? t('loading') : t('weeklyGenerate'),
            ),
          ),
          weeklyState.status === 'done'
            ? h(
                'div',
                { className: 'dskb-log-foot' },
                h(
                  'span',
                  { className: 'dskb-log-meta' },
                  t('weeklyStats')
                    .replace('{files}', String(weeklyState.body.stats.files))
                    .replace('{todos}', String(weeklyState.body.stats.todos)),
                ),
                h('button', { type: 'button', className: 'dskb-btn', onClick: () => openFile(weeklyState.body.path) }, t('weeklyOpen')),
              )
            : null,
        )
        const latestLog = (data.logs || []).reduce((acc, log) => (!acc || log.mtime > acc ? log.mtime : acc), '')
        const generatedMs = reportState.status === 'ready' && reportState.generatedAt ? new Date(reportState.generatedAt).getTime() : 0
        const reportStale = generatedMs > 0 && latestLog !== '' && new Date(latestLog).getTime() > generatedMs

        const children = [weeklyCard]
        if (reportState.status === 'ready') {
          const text = reportState.text || ''
          const firstLine = text.split('\n')[0] || ''
          const heading = /^#\s+(.+?)\s*$/.exec(firstLine)
          const title = heading ? heading[1] : t('tabAnalysis')
          const rest = heading ? text.slice(firstLine.length).replace(/^\n+/, '') : text
          const cardChildren = [
            h(
              'div',
              { key: 'head', className: 'dskb-report-head' },
              h('div', { className: 'dskb-report-title' }, title),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dskb-btn dskb-btn--primary',
                  onClick: reloadReport,
                  disabled: reportModal.status === 'running',
                },
                reportModal.status === 'running' ? t('loading') : t('refreshReport'),
              ),
            ),
          ]
          if (reportStale) {
            cardChildren.push(h('p', { key: 'stale', className: 'dskb-note dskb-note--warn' }, t('reportStale') + '（' + formatDateTime(latestLog) + '）'))
          }
          cardChildren.push(h(Markdown, { key: 'body', text: rest }))
          children.push(h('div', { key: 'report', className: 'dskb-card dskb-report-card' }, cardChildren))
        } else if (reportState.status === 'error') {
          children.push(
            h(
              'div',
              { key: 'missing', className: 'dskb-error' },
              h('div', null, errorText(t, reportState.code)),
              h('button', { type: 'button', className: 'dskb-btn', onClick: reloadReport }, t('retry')),
            ),
          )
        } else {
          children.push(h('p', { key: 'loading', className: 'dskb-note' }, t('loading')))
        }
        children.push(h('p', { key: 'caption', className: 'dskb-caption', style: { marginTop: 12 } }, t('reportSource')))
        body = h('div', { className: 'dskb-scroll' }, children)
      } else if (view === 'kbana') {
        // 打开报告：先让宿主用系统程序打开；宿主不行就退回浏览器新标签页（绝不用 location 跳转）。
        const openInNewTab = (name) => {
          const url = API.kbAnalysisFile + '?name=' + encodeURIComponent(name)
          const win = window.open(url, '_blank', 'noopener')
          if (!win) {
            setKbState((current) => ({
              ...current,
              openError: '弹窗被拦截。请允许本站弹窗后重试，或手动打开：' + (current.path || ''),
            }))
          }
        }

        const openReport = (name) => {
          if (!name) return
          fetch(API.kbAnalysisOpen + '?name=' + encodeURIComponent(name), { method: 'POST', cache: 'no-store' })
            .then((response) => response.json())
            .then((payload) => {
              if (payload && payload.ok) {
                setKbState((current) => ({ ...current, openError: '' }))
                return
              }
              openInNewTab(name)
            })
            .catch(() => openInNewTab(name))
        }

        const runKbAnalysis = () => {
          if (kbState.status === 'running') return
          setKbState((current) => ({ ...current, status: 'running', stage: '提交中' }))
          fetch(API.kbAnalysis, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ quality: kbQuality }),
            cache: 'no-store',
          }).catch(() => setKbState((current) => ({ ...current, status: 'error' })))
        }

        const recent = kbState.list || []
        body = h('div', { className: 'dskb-scroll' }, [
          h(
            'div',
            { key: 'intro', className: 'dskb-card', style: { marginBottom: 12 } },
            h('div', { className: 'dskb-section-title' }, t('kbAnalysisTitle')),
            h('p', { className: 'dskb-note', style: { margin: '8px 0 12px' } }, t('kbAnalysisIntro')),
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' } },
              h('span', { style: { fontSize: 12, color: 'var(--kb-text-2, #8c8c8c)', flex: '0 0 auto' } }, '质量等级'),
              h(
                'div',
                { className: 'dskb-seg', role: 'group', 'aria-label': '质量等级' },
                [
                  ['fast', '快速', '低预算窗口归纳 + 单次诊断，最省 token'],
                  ['standard', '标准', '全文窗口预算 + 取证 + 反证 + 自检修订（推荐）'],
                  ['deep', '深入', '更细窗口 + 全窗判断 + 反证 + 两轮修订（最全最贵）'],
                ].map(([key, label, hint]) =>
                  h(
                    'button',
                    {
                      key,
                      type: 'button',
                      title: hint,
                      className: 'dskb-seg-item' + (kbQuality === key ? ' dskb-seg-item--active' : ''),
                      onClick: () => setKbQuality(key),
                      disabled: kbState.status === 'running',
                    },
                    label,
                  ),
                ),
              ),
            ),
            h(
              'button',
              { type: 'button', className: 'dskb-btn dskb-btn--primary', onClick: runKbAnalysis, disabled: kbState.status === 'running' },
              kbState.status === 'running' ? t('kbAnalysisRunning') : t('kbAnalysisRun'),
            ),
            kbState.status === 'running'
              ? h('p', { className: 'dskb-note', style: { marginTop: 8 } }, '进度：' + (kbState.stage || '准备中'))
              : null,
            kbState.status === 'ready'
              ? h(
                  'div',
                  { style: { marginTop: 10 } },
                  h(
                    'p',
                    { className: 'dskb-note', style: { margin: 0 } },
                    t('kbAnalysisSaved') + ' ',
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dskb-linkbtn',
                        title: '点击打开报告',
                        onClick: () => openReport(String(kbState.path || '').split('/').pop()),
                      },
                      String(kbState.path || '').split('/').pop(),
                    ),
                  ),
                  kbState.openError
                    ? h('p', { className: 'dskb-note', style: { marginTop: 6, color: '#b45309' } }, kbState.openError)
                    : null,
                )
              : null,
            kbState.status === 'error'
              ? h(
                  'p',
                  { className: 'dskb-note' },
                  t('kbAnalysisFailed') + (kbState.error ? '（' + kbState.error + '）' : ''),
                )
              : null,
          ),
          h(
            'div',
            { key: 'recent', className: 'dskb-card' },
            h('div', { className: 'dskb-section-title' }, t('kbAnalysisRecent')),
            recent.length === 0
              ? h('p', { className: 'dskb-note' }, t('kbAnalysisEmpty'))
              : h(
                  'div',
                  null,
                  recent.map((item) =>
                    h(
                      'div',
                      { key: item.name, style: { padding: '3px 0' } },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dskb-linkbtn',
                          title: '点击打开报告',
                          onClick: () => openReport(item.name),
                        },
                        item.name,
                      ),
                    ),
                  ),
                ),
          ),
        ])
      } else if (view === 'log') {
        const info = logInfo.status === 'ready' ? logInfo.body : null
        const kinds = [
          ['progress', t('kindProgress')],
          ['risk', t('kindRisk')],
          ['meeting', t('kindMeeting')],
          ['other', t('kindOther')],
        ]
        const time = (info && info.time) || localClock()
        const lines = logText
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line !== '')
        const previewItems = lines.slice(0, 40).map((line) => (logKind === 'todo' ? '- [ ] ' : '- ') + time + ' ' + line)
        const previewText = previewItems.length > 0
          ? ['## ' + LOG_SECTIONS[logKind]].concat(previewItems).join('\n') +
            (lines.length > 40 ? '\n\n…（预览只显示前 40 行，本次共 ' + lines.length + ' 行；保存时会保存全部）' : '')
          : t('logPreviewEmpty')

        let statusNode = null
        if (logSave.status === 'saving') {
          statusNode = h('span', { className: 'dskb-status' }, t('logSaving'))
        } else if (logSave.status === 'saved' && logSave.body) {
          statusNode = h('span', { className: 'dskb-status' }, t('logSaved') + ' ' + logSave.body.path + ' · ' + logSave.body.section + ' · ' + logSave.body.time)
        } else if (logSave.status === 'error') {
          statusNode = h('span', { className: 'dskb-status dskb-status--error' }, logSave.message || logErrorText(t, logSave.code))
        } else if (draftInfo.at) {
          const clock = String(draftInfo.at).slice(11, 19)
          statusNode = h(
            'span',
            { className: 'dskb-status' },
            (draftInfo.restored ? '已恢复草稿 · ' : '') + '草稿已自动保存 ' + clock,
          )
        }

        const todayCard = h(
          'div',
          { className: 'dskb-card' },
          h(
            'div',
            { className: 'dskb-log-head' },
            h('div', { className: 'dskb-log-path' }, t('logToday') + ' · ' + (info ? info.path : '—')),
            info ? h('span', { className: 'dskb-pill' }, info.exists ? t('logExists') : t('logWillCreate')) : null,
            info && info.exists ? h('button', { type: 'button', className: 'dskb-btn', onClick: () => openFile(info.path) }, t('logOpen')) : null,
          ),
          h('div', { className: 'dskb-log-meta' }, t('logHint')),
        )

        const writeCard = h(
          'div',
          { className: 'dskb-card', style: { marginTop: 12 } },
          h('div', { className: 'dskb-section-title' }, t('logWriteTitle')),
          h(
            'div',
            { className: 'dskb-kinds' },
            kinds.map(([kind, label]) =>
              h(
                'button',
                {
                  key: kind,
                  type: 'button',
                  className: 'dskb-kind' + (logKind === kind ? ' dskb-kind--active' : ''),
                  onClick: () => setLogKind(kind),
                  'aria-pressed': logKind === kind,
                },
                label,
              ),
            ),
          ),
          h('textarea', {
            className: 'dskb-textarea',
            value: logText,
            placeholder: t('logPlaceholder'),
            'aria-label': t('logWriteTitle'),
            onChange: (event) => {
              setLogText(event.target.value)
              if (logSave.status === 'saved' || logSave.status === 'error') setLogSave({ status: 'idle' })
            },
            onKeyDown: (event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault()
                saveLog()
              }
            },
          }),
          h('div', { className: 'dskb-preview' }, previewText),
          h(
            'div',
            { className: 'dskb-log-foot' },
            statusNode || h('span', { className: 'dskb-log-meta' }, ''),
            h(
              'button',
              { type: 'button', className: 'dskb-btn dskb-btn--primary', onClick: saveLog, disabled: logSave.status === 'saving' },
              logSave.status === 'saving' ? t('logSaving') : t('logSave'),
            ),
          ),
        )

        const formatCard = h(
          'details',
          { className: 'dskb-details', style: { marginTop: 4 } },
          h('summary', null, t('logFormatTitle')),
          h('p', { className: 'dskb-note' }, t('logFormatNote')),
          h('pre', null, t('logFormatSkeleton')),
        )

        body = h('div', { className: 'dskb-scroll' }, [todayCard, writeCard, formatCard])
      } else {
        const all = data.todos || []
        const priorityRank = { '高': 3, '中': 2, '低': 1 }
        const open = all
          .filter((item) => item.status === 'open')
          .sort((left, right) => {
            const overdue = (right.overdue ? 1 : 0) - (left.overdue ? 1 : 0)
            if (overdue) return overdue
            const rank = (priorityRank[right.priority] || 0) - (priorityRank[left.priority] || 0)
            if (rank) return rank
            return right.ageDays - left.ageDays || String(right.date).localeCompare(String(left.date))
          })
        const closed = all
          .filter((item) => item.status !== 'open')
          .sort((left, right) => String(right.date).localeCompare(String(left.date)))
          .slice(0, 15)
        const staleCount = open.filter((item) => item.ageDays >= 2).length
        const doneCount = all.filter((item) => item.status === 'done').length
        const cancelledCount = all.filter((item) => item.status === 'cancelled').length

        const renderOpen = (item) => {
          const busy = todoBusy === item.id
          const editing = todoEditor === item.id
          const notes = (item.progress || []).filter((entry) => !/^结转\s*→/.test(entry.text))
          const latest = notes.length > 0 ? notes[notes.length - 1] : null
          const meta = [
            item.carriedFrom ? t('todoCarriedFrom') + ' ' + item.carriedFrom : t('todoFrom') + ' ' + monthDayOf(item.date),
            item.ageDays > 0 ? item.ageDays + ' ' + t('todoDays') : '',
            item.priority ? '优先级 ' + item.priority : '',
            item.dueDate ? (item.overdue ? '已逾期 ' : '截止 ') + monthDayOf(item.dueDate) : '',
            latest ? t('todoLatest') + ' ' + (latest.stamp ? latest.stamp + ' ' : '') + latest.text : t('todoNone'),
          ]
            .filter(Boolean)
            .join(' · ')
          return h(
            'div',
            { key: item.id, className: 'dskb-todo' },
            h(
              'div',
              { className: 'dskb-todo-head' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dskb-todo-check',
                  onClick: () => runTodo(item, 'done'),
                  disabled: busy,
                  title: t('todoDone'),
                  'aria-label': t('todoDone'),
                },
                '✓',
              ),
              h(
                'div',
                { className: 'dskb-todo-main' },
                h('div', { className: 'dskb-todo-title' }, item.title),
                h('div', { className: 'dskb-todo-meta' }, meta),
              ),
              h(
                'div',
                { className: 'dskb-todo-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dskb-btn',
                    onClick: () => {
                      setTodoEditor(editing ? '' : item.id)
                      setTodoText('')
                    },
                    disabled: busy,
                  },
                  t('todoProgress'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dskb-btn',
                    onClick: () => runTodo(item, 'cancel'),
                    disabled: busy,
                  },
                  t('todoCancelAction'),
                ),
              ),
            ),
            editing
              ? h(
                  'div',
                  { className: 'dskb-todo-editor' },
                  h('textarea', {
                    className: 'dskb-textarea',
                    rows: 4,
                    style: { minHeight: 84 },
                    value: todoText,
                    placeholder: t('todoProgressPlaceholder'),
                    autoFocus: true,
                    onChange: (event) => setTodoText(event.target.value),
                    onKeyDown: (event) => {
                      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                        event.preventDefault()
                        if (todoText.trim()) runTodo(item, 'progress', todoText)
                      } else if (event.key === 'Escape') {
                        setTodoEditor('')
                      }
                    },
                  }),
                  h(
                    'button',
                    { type: 'button', className: 'dskb-btn dskb-btn--primary', onClick: () => runTodo(item, 'progress', todoText), disabled: busy || todoText.trim() === '' },
                    t('todoSave'),
                  ),
                  h('button', { type: 'button', className: 'dskb-btn', onClick: () => setTodoEditor('') }, t('todoCancel')),
                )
              : null,
          )
        }

        const renderClosed = (item) => {
          const notes = (item.progress || []).filter((entry) => !/^结转\s*→/.test(entry.text))
          const latest = notes.length > 0 ? notes[notes.length - 1] : null
          return h(
            'div',
            { key: item.id, className: 'dskb-todo dskb-todo--closed' },
            h(
              'div',
              { className: 'dskb-todo-main' },
              h(
                'div',
                { className: 'dskb-todo-title' },
                item.title,
                h('span', { className: 'dskb-todo-tag' }, item.status === 'done' ? t('todoDoneTag') : item.status === 'cancelled' ? t('todoCancelTag') : t('todoCarriedTag')),
              ),
              h(
                'div',
                { className: 'dskb-todo-meta' },
                [item.carriedFrom ? t('todoCarriedFrom') + ' ' + item.carriedFrom : t('todoFrom') + ' ' + monthDayOf(item.date), latest ? (latest.stamp ? latest.stamp + ' ' : '') + latest.text : '']
                  .filter(Boolean)
                  .join(' · '),
              ),
            ),
          )
        }

        const children = [
          h(
            'div',
            { key: 'summary', className: 'dskb-todo-summary' },
            h('span', { className: 'dskb-pill' }, t('todosOpen') + ' ' + open.length),
            h('span', { className: 'dskb-pill' }, t('todosStale') + ' ' + staleCount),
            h('span', { className: 'dskb-pill' }, t('todosDone') + ' ' + doneCount),
            h('span', { className: 'dskb-pill' }, t('todosCancelled') + ' ' + cancelledCount),
          ),
        ]
        children.push(
          h(
            'div',
            { key: 'new', className: 'dskb-card', style: { marginTop: 12 } },
            h('div', { className: 'dskb-section-title' }, t('todoNewTitle')),
            h('textarea', {
              className: 'dskb-textarea',
              style: { minHeight: 84 },
              rows: 3,
              placeholder: t('todoNewPlaceholder'),
              value: newTodoText,
              onChange: (event) => setNewTodoText(event.target.value),
              onKeyDown: (event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                  event.preventDefault()
                  createTodo()
                }
              },
            }),
            h(
              'div',
              { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dskb-btn dskb-btn--primary',
                  disabled: newTodoBusy || !newTodoText.trim(),
                  onClick: createTodo,
                },
                newTodoBusy ? t('loading') : t('todoNewAdd'),
              ),
            ),
            h('p', { className: 'dskb-note', style: { marginTop: 6, fontSize: 11, opacity: 0.75 } }, t('todoNewHint')),
          ),
        )
        if (todoError) children.push(h('p', { key: 'error', className: 'dskb-note dskb-note--error' }, todoError))
        
        if (open.length > 0) {
          children.push(h('div', { key: 'open', className: 'dskb-card', style: { marginTop: 12 } }, open.map(renderOpen)))
        } else {
          children.push(h('p', { key: 'empty', className: 'dskb-note' }, t('todoEmpty')))
        }
        if (closed.length > 0) {
          children.push(
            h(
              'details',
              { key: 'closed', className: 'dskb-details', style: { marginTop: 16 } },
              h('summary', null, t('todoClosed') + '（' + closed.length + '）'),
              h('div', { className: 'dskb-card', style: { marginTop: 10 } }, closed.map(renderClosed)),
            ),
          )
        }
        body = h('div', { className: 'dskb-scroll' }, children)
      }

      const renderSettingsModal = () => {
        const draft = settingsDraft
        const setDir = (key, value) =>
          setSettingsDraft((current) => ({ ...current, dirs: { ...(current.dirs || {}), [key]: value } }))
        const rootValue = String((draft && draft.root) || '')
        const resolved = (relative) => {
          const rel = String(relative || '').replace(/^[\\/]+/, '')
          if (!rel) return ''
          return rootValue.replace(/[\\/]+$/, '') + '\\' + rel.replace(/\//g, '\\')
        }
        const choose = (key) => {
          if (!draft) return
          if (settingsMsg.status === 'picking') return
          const start = key === 'root' ? rootValue : resolved((draft.dirs || {})[key])
          setSettingsMsg({ status: 'picking', text: t('settingsPicking') })
          fetch(API.settingsPick, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ start }),
            cache: 'no-store',
          })
            .then((response) => response.json())
            .then((body) => {
              if (!body || body.canceled) {
                setSettingsMsg({ status: 'idle', text: '' })
                return
              }
              if (!body.ok) {
                const detail = (body.error && (body.error.message || body.error.code)) || ''
                setSettingsMsg({ status: 'error', text: t('settingsPickFailed') + detail })
                return
              }
              if (key === 'root') {
                setSettingsDraft((current) => ({ ...current, root: body.absolute }))
              } else {
                if (!body.inside) {
                  setSettingsMsg({ status: 'error', text: t('settingsOutside') })
                  return
                }
                setDir(key, body.relative)
              }
              setSettingsMsg({ status: 'idle', text: '' })
            })
            .catch(() => setSettingsMsg({ status: 'error', text: t('settingsPickFailed') }))
        }
        const row = (key, label, value, onChange, options) => {
          const opts = options || {}
          return h(
            'div',
            { key, style: { marginBottom: 12 } },
            label ? h('div', { className: 'dskb-note', style: { marginBottom: 3 } }, label) : null,
            h(
              'div',
              { style: { display: 'flex', gap: 6, alignItems: 'center' } },
              h('input', {
                className: 'dskb-input',
                style: { flex: 1, minWidth: 0 },
                type: 'text',
                value: value || '',
                onChange: (event) => onChange(event.target.value),
              }),
              opts.onPick
                ? h('button', { type: 'button', className: 'dskb-btn', onClick: opts.onPick }, t('settingsPick'))
                : null,
            ),
            opts.preview
              ? h('div', { className: 'dskb-note', style: { marginTop: 2, fontSize: 11, opacity: 0.72 } },
                  t('settingsResolved') + '：' + opts.preview)
              : null,
          )
        }
        const saveSettings = () => {
          if (!draft || settingsMsg.status === 'saving') return
          setSettingsMsg({ status: 'saving', text: '' })
          fetch(API.settings, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              root: draft.root,
              quality: draft.quality,
            }),
            cache: 'no-store',
          })
            .then((response) => response.json())
            .then((body) => {
              if (!body || !body.ok) {
                setSettingsMsg({ status: 'error', text: (body && body.error && body.error.code) || 'save-failed' })
                return
              }
              const rejected =
                Array.isArray(body.rejected) && body.rejected.length
                  ? ' ' + t('settingsRejected') + body.rejected.join('、')
                  : ''
              setSettingsMsg({ status: 'done', text: t('settingsSaved') + rejected })
              setTick((value) => value + 1)
            })
            .catch(() => setSettingsMsg({ status: 'error', text: 'network' }))
        }
        const resetDefaults = () => {
          fetch(API.settings, { cache: 'no-store' })
            .then((response) => response.json())
            .then((body) => {
              if (!body || !body.ok || !body.defaults) return
              setSettingsDraft((current) => ({
                ...current,
                root: body.defaults.root || current.root,
              }))
              setSettingsMsg({ status: 'idle', text: '' })
            })
            .catch(() => undefined)
        }
        const runTaskAction = (action) => {
          setSettingsMsg({ status: 'saving', text: '处理中…' })
          fetch(API.tasks, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action }),
            cache: 'no-store',
          })
            .then((response) => response.json())
            .then((body) => {
              if (body && body.ok !== false) {
                setTasksInfo(body)
                setSettingsMsg({ status: 'done', text: '已更新' })
                return
              }
              const detail =
                (body && body.error && (body.error.message || body.error.code)) ||
                (body && body.message) ||
                'failed'
              setSettingsMsg({ status: 'error', text: detail })
            })
            .catch(() => setSettingsMsg({ status: 'error', text: 'network' }))
        }

        const missingMeta = Number((data && data.stats && data.stats.metaMissing) || 0)

        const runMetaBackfill = () => {
          setSettingsMsg({ status: 'saving', text: '正在补齐…' })
          fetch(API.metaBackfill, { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: '{}' })
            .then((response) => response.json())
            .then((body) => {
              if (!body || !body.ok) {
                setSettingsMsg({ status: 'error', text: (body && body.error && body.error.code) || 'failed' })
                return
              }
              setSettingsMsg({ status: 'done', text: '已补齐 ' + body.added + ' 篇' })
              setTick((value) => value + 1)
            })
            .catch(() => setSettingsMsg({ status: 'error', text: 'network' }))
        }

        const categories = [
          ['guide', '使用说明'],
          ['prep', '前置准备'],
          ['basic', '基础设置'],
          ['tasks', '转换任务'],
        ]

        const line = (text, key) => h('p', { key, className: 'dskb-note', style: { margin: '4px 0' } }, text)
        const bullet = (text, key) =>
          h('p', { key, className: 'dskb-note', style: { margin: '3px 0', paddingLeft: 12, textIndent: -12 } },
            '· ' + text)

        let content = null
        if (settingsTab === 'guide') {
          content = h('div', null,
            line('这个面板挂在左侧栏，读取本地知识库目录，不会把内容上传到别处。', 'g1'),
            h('div', { className: 'dskb-note', style: { fontWeight: 600, margin: '12px 0 4px' } }, '各页签分工'),
            bullet('概览：统计、目录分布、关注主题。每 30 秒自动刷新一次。', 'g2'),
            bullet('文件：按目录树浏览、搜索全文、阅读原文。', 'g3'),
            bullet('日志 · 汇总分析：手工生成周报/月报草稿到汇报目录。', 'g4'),
            bullet('知识库分析：通读全部笔记，生成判断优先的 HTML 诊断报告。', 'g5'),
            bullet('写日志：按固定结构追加到当天日志（待办会进待办池）。', 'g6'),
            bullet('待办：待办池的汇总视图，可记进展、完成。', 'g7'),
            h('div', { className: 'dskb-note', style: { fontWeight: 600, margin: '12px 0 4px' } }, '几个约定'),
            bullet('以 _ 开头的文件与目录一律不扫描、不转 Markdown。临时文件、脚本、备份都用这个前缀。', 'g8'),
            bullet('待办只有一个事实源：待办目录下的「待办池.md」。日志里只留指针。', 'g9'),
            bullet('插件自己的数据（设置、缓存、调试日志）放在插件目录的 .data 下，不写进知识库。', 'g10'),
          )
        } else if (settingsTab === 'prep') {
          content = h('div', null,
            line('转换任务需要本机有 Python 与 markitdown。下面是根据当前环境检测到的结果。', 'p1'),
            h('div', { className: 'dskb-note', style: { margin: '10px 0' } },
              h('div', null, 'Python：' + ((tasksInfo && tasksInfo.python) || '未找到')),
              h('div', { style: { marginTop: 4 } }, '转换脚本目录：' + ((tasksInfo && tasksInfo.converterDir) || '—')),
            ),
            (tasksInfo && tasksInfo.python)
              ? line('Python 已就绪，可以在「转换任务」里安装任务。', 'p2')
              : h('p', { className: 'dskb-note', style: { color: '#b42318' } },
                  '未检测到 Python，转换任务无法安装（脚本仍可生成）。'),
            h('div', { className: 'dskb-note', style: { fontWeight: 600, margin: '12px 0 4px' } }, '任务会做什么'),
            bullet('每 1 分钟扫描知识库，把新增的 docx / xlsx / pptx / pdf 等转成同名 .md。', 'p3'),
            bullet('每 5 分钟单独处理 .doc（先经 Word 转 docx 再转 md，失败会记日志）。', 'p4'),
            bullet('文件最后修改时间需超过 2 分钟，避免转换正在复制的文件。', 'p5'),
          )
        } else if (settingsTab === 'basic') {
          const ro = (draft && draft.readonly) || {}
          const roDirs = ro.dirs || {}
          const infoRow = (key, label, value) =>
            h('div', { key, style: { display: 'flex', gap: 8, padding: '3px 0', fontSize: 12.5 } },
              h('span', { className: 'dskb-note', style: { flex: '0 0 88px' } }, label),
              h('span', { className: 'dskb-note', style: { flex: 1, opacity: 0.9 } }, value || '—'))

          content = draft
            ? h('div', null,
                row('root', t('settingsRoot'), draft.root, (value) =>
                  setSettingsDraft((current) => ({ ...current, root: value })),
                { onPick: () => choose('root') }),
                h('p', { className: 'dskb-note', style: { marginTop: -4, fontSize: 11, opacity: 0.72 } },
                  '改根目录后，下面 5 个目录会在该根目录下自动生成（若不存在）。'),
                h('div', { className: 'dskb-note', style: { margin: '16px 0 6px', fontWeight: 600 } },
                  '业务目录（固定，不可在此修改）'),
                infoRow('r1', '日志', roDirs.log),
                infoRow('r2', '汇报', roDirs.report),
                infoRow('r3', '待办', roDirs.todo),
                infoRow('r4', '总结', roDirs.summary),
                infoRow('r5', '信息源', roDirs.sources),
                h('p', { className: 'dskb-note', style: { marginTop: 8, fontSize: 11, opacity: 0.72 } },
                  '这些目录名与「忽略前缀」「关注主题词」只能在 cordis.patch.yml 里修改。'),
                h('div', { className: 'dskb-note', style: { margin: '16px 0 6px', fontWeight: 600 } }, '默认分析质量'),
                h(
                  'div',
                  { style: { display: 'flex', gap: 6, marginBottom: 6, flexWrap: 'wrap' } },
                  [
                    ['fast', '快速'],
                    ['standard', '标准'],
                    ['deep', '深入'],
                  ].map(([key, label]) =>
                    h(
                      'button',
                      {
                        key,
                        type: 'button',
                        className: 'dskb-kind' + (draft.quality === key ? ' dskb-kind--active' : ''),
                        onClick: () => setSettingsDraft((current) => ({ ...current, quality: key })),
                      },
                      label,
                    ),
                  ),
                ),
                h('p', { className: 'dskb-note', style: { marginTop: 0, fontSize: 11, opacity: 0.72 } },
                  '生成报告时还可以临时改；这里只是默认值。'),
                h('div', { className: 'dskb-note', style: { margin: '16px 0 6px', fontWeight: 600 } }, '元数据'),
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 } },
                  h('span', { className: 'dskb-note' },
                    missingMeta > 0 ? '缺失 ' + missingMeta + ' 篇' : '全部已带元数据'),
                  h('button', {
                    type: 'button',
                    className: 'dskb-btn',
                    disabled: missingMeta === 0 || settingsMsg.status === 'saving',
                    onClick: runMetaBackfill,
                  }, '一键补齐'),
                ),
                h('p', { className: 'dskb-note', style: { marginTop: 0, fontSize: 11, opacity: 0.72 } },
                  '按目录推断 type（日志/汇报/待办/资料），日期从文件名取；只补没有元数据的文件，正文不动。'),
                h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 16 } },
                  h('button', { type: 'button', className: 'dskb-btn', onClick: saveSettings,
                    disabled: settingsMsg.status === 'saving' }, t('settingsSave')),
                  h('button', { type: 'button', className: 'dskb-btn', onClick: resetDefaults }, t('settingsReset')),
                ),
                settingsMsg.text
                  ? h('p', { className: 'dskb-note',
                      style: { marginTop: 10, color: settingsMsg.status === 'error' ? '#b42318' : '#d2690f' } },
                      settingsMsg.text)
                  : null,
                draft.settingsFile
                  ? h('p', { className: 'dskb-note', style: { marginTop: 8, fontSize: 11, opacity: 0.72 } },
                      t('settingsFile') + '：' + draft.settingsFile)
                  : null,
              )
            : h('p', { className: 'dskb-note' }, t('settingsLoading'))
        } else {
          content = h('div', null,
            h('p', { className: 'dskb-note', style: { margin: '4px 0 10px' } },
              '脚本按当前目录设置生成到插件目录，不写进知识库。改了目录后需要点「安装 / 更新任务」同步。'),
            tasksInfo
              ? h('div', null,
                  (tasksInfo.tasks || []).map((task) =>
                    h('div', { key: task.id, style: { marginBottom: 10 } },
                      h('div', { className: 'dskb-note', style: { fontSize: 12, fontWeight: 600 } },
                        task.title + ' · 每 ' + task.minutes + ' 分钟'),
                      h('div', { className: 'dskb-note',
                        style: { fontSize: 11, color: task.installed && task.matches ? '#d2690f' : '#b45309' } },
                        (task.installed
                          ? task.matches ? '已安装，路径正确' : '已安装，但路径不匹配（需更新）'
                          : '未安装') + (task.scriptExists ? '' : ' · 脚本未生成')),
                    ),
                  ),
                  h('div', { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
                    h('button', { type: 'button', className: 'dskb-btn', onClick: () => runTaskAction('render') }, '生成脚本'),
                    h('button', { type: 'button', className: 'dskb-btn', onClick: () => runTaskAction('install') }, '安装 / 更新任务'),
                    h('button', { type: 'button', className: 'dskb-btn', onClick: () => runTaskAction('remove') }, '删除任务'),
                  ),
                  settingsMsg.text
                    ? h('p', { className: 'dskb-note',
                        style: { marginTop: 10, color: settingsMsg.status === 'error' ? '#b42318' : '#d2690f' } },
                        settingsMsg.text)
                    : null,
                )
              : h('p', { className: 'dskb-note' }, '检测中…'),
            h('div', { className: 'dskb-note', style: { marginTop: 14, paddingTop: 12, borderTop: '1px solid #e5e7eb' } },
              h('button', { type: 'button', className: 'dskb-btn', onClick: refresh, disabled: busy },
                busy ? t('scanning') : t('refresh'))),
          )
        }

        return h('div', {
          style: {
            position: 'fixed', inset: 0, zIndex: 80,
            background: 'rgba(15,23,42,.45)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          },
        },
        h('div', {
          style: {
            width: 'min(900px, 94vw)', height: 'min(640px, 88vh)',
            background: '#fff', borderRadius: 14, overflow: 'hidden',
            display: 'flex', boxShadow: '0 24px 64px rgba(0,0,0,.32)',
          },
        },
        h('div', {
          style: { width: 168, background: '#fafafa', borderRight: '1px solid #e5e7eb', padding: '14px 8px', overflowY: 'auto' },
        },
        h('div', { style: { padding: '0 10px 10px', fontSize: 15, fontWeight: 600 } }, '设置'),
        categories.map(([key, label]) =>
          h('button', {
            key,
            type: 'button',
            onClick: () => setSettingsTab(key),
            style: {
              display: 'block', width: '100%', textAlign: 'left',
              padding: '7px 10px', marginBottom: 2, borderRadius: 8,
              border: 'none', cursor: 'pointer', fontSize: 13,
              background: settingsTab === key ? 'rgba(245,130,43,.12)' : 'transparent',
              color: settingsTab === key ? '#c25e12' : '#646a73',
              fontWeight: settingsTab === key ? 600 : 400,
            },
          }, label)),
        ),
        h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 } },
          h('div', {
            style: {
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '12px 18px', borderBottom: '1px solid #e5e7eb',
            },
          },
          h('div', { style: { fontSize: 14, fontWeight: 600 } },
            (categories.find((item) => item[0] === settingsTab) || ['', '设置'])[1]),
          h('button', {
            type: 'button',
            onClick: () => setSettingsOpen(false),
            style: { border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: '2px 6px' },
          }, '×'),
          ),
          h('div', { style: { flex: 1, overflowY: 'auto', padding: '14px 18px' } }, content),
        ),
        ),
        )
      }

      return h(
        'div',
        { className: 'dskb-root' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'dskb-hd' },
          h('div', { className: 'dskb-hd-main' }, h('div', { className: 'dskb-hd-title' }, t('title')), h('div', { className: 'dskb-hd-sub', title: subtitle }, subtitle, h(AutoRefreshHint, { dueAt: refreshDueAt }))),
          h(
            'button',
            { type: 'button', className: 'dskb-btn', onClick: () => setSettingsOpen(true) },
            t('tabSettings'),
          ),
        ),
        h('div', { className: 'dskb-tabs' }, tabButton('overview', t('tabOverview')), tabButton('files', t('tabFiles')), tabButton('analysis', t('tabAnalysis')), tabButton('kbana', t('tabKbAnalysis')), tabButton('log', t('tabLog')), tabButton('todos', t('tabTodos'))),
        h('div', { className: 'dskb-body' }, body),
        settingsOpen ? renderSettingsModal() : null,
        reportModal.status !== 'idle'
          ? h(
              'div',
              { className: 'dskb-modal' },
              h(
                'div',
                { className: 'dskb-modal-card', role: 'status', 'aria-live': 'polite' },
                h(
                  'div',
                  { className: 'dskb-modal-title' },
                  reportModal.title || (reportModal.status === 'done' ? t('reportDoneTitle') : reportModal.status === 'error' ? t('reportFailedTitle') : t('loading')),
                ),
                reportModal.status === 'running' ? h('span', { className: 'dskb-spinner' }) : null,
                reportModal.message ? h('div', { className: 'dskb-modal-body' }, reportModal.message) : null,
                reportModal.status !== 'running'
                  ? h('button', { type: 'button', className: 'dskb-btn', onClick: () => setReportModal({ status: 'idle', title: '', message: '' }) }, t('close'))
                  : null,
              ),
            )
          : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const registerDict = (id, dict) => ctx.effect(() => ctx.locale.register(NS, id, dict))

        registerDict('zh', ZH)
        registerDict('zh-CN', ZH)
        registerDict('zh-Hans', ZH)
        registerDict('en', EN)
        registerDict('en-US', EN)

        const t = wrapTranslate(boundTranslate(ctx))

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: 'knowledge-base',
              order: 20,
              label: () => t('panelLabel'),
            },
            KnowledgeIcon,
          ),
        )

        ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: 'knowledge-base', locale: NS },
            Panel,
          ),
        )
      },
    }
  },
})
