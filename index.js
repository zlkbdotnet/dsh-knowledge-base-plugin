/**
 * Host half of the knowledge-base bundle.
 *
 * Reads one folder of Markdown notes (metadata, aggregates and file bodies)
 * and appends structured entries to today's work log. The only write is the
 * append into the configured log folder; every other note stays untouched.
 */
import { promises as fs, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// 插件自己的运行数据（设置、缓存、日志、调试留档）放在插件目录下，
// 不写进知识库，避免把「工具产物」混进业务内容。
const DATA_DIR = path.join(HERE, '.data')
const TODO_POOL_NAME = '待办池.md'
const MD_RE = /\.md$/i
const DEFAULT_ROOT = ''
const DEFAULT_LOG_FOLDER = '工作日志'
const DEFAULT_REPORT_FOLDER = '汇报'
const LOG_SECTIONS = {
  progress: '进展',
  risk: '问题与风险',
  todo: '待办',
  meeting: '会议与沟通',
  other: '其他',
}
const SECTION_ORDER = ['进展', '问题与风险', '会议与沟通', '其他']
// 写日志的安全上限。超限必须明确报错（不截断、不丢失用户输入）；
// 放宽到能容纳正常的长段落/长清单。
const MAX_LOG_LINES = 100
const MAX_LOG_LINE = 5000
const MAX_LOG_CHARS = 20000
const DEFAULT_TOPICS = [
  'MES', 'ERP', 'WMS', 'PLM', '供应商', '客户', 'OA',
  '单位', '成本', '配方', '损耗', '库位', '物料', '库存', 'BOM',
  '生产', '报表', '接口', '数据', '财务', '采购', '仓库', '品质',
  '调研', '流程', '预算', '合同', '权限', '上线',
]
// 可移植性：所有「特殊目录」与「排除规则」都从这里取默认值，实际值由 cordis.patch.yml 的
// config.paths / config.rules 覆盖。换机器、换目录结构时只改配置，不改代码。
const DEFAULT_PATHS = {
  analysisDir: '6-分析报告',
  debugDir: '_工具/报告',
  cacheFile: '_工具/分析缓存.json',
  converterConfig: '_工具/转换配置.json',
  todoPool: '0-待办/待办池.md',
  reportPrefix: '知识库诊断',
}
const DEFAULT_IGNORE_PREFIXES = ['_', '.']

// 只接受目录内的相对路径；绝对路径、越界路径一律回退到默认值。
function safeRelative(value, fallback) {
  const text =
    typeof value === 'string' ? value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : ''
  if (!text) return fallback
  if (text === '..' || text.startsWith('../') || path.isAbsolute(text)) return fallback
  return text
}

function pickPaths(input) {
  const cfg = input && typeof input === 'object' ? input : {}
  const out = {}
  for (const key of Object.keys(DEFAULT_PATHS)) {
    if (key === 'reportPrefix') {
      out[key] = typeof cfg[key] === 'string' && cfg[key].trim() ? cfg[key].trim() : DEFAULT_PATHS[key]
    } else {
      out[key] = safeRelative(cfg[key], DEFAULT_PATHS[key])
    }
  }
  return out
}

function pickIgnorePrefixes(input) {
  if (!Array.isArray(input)) return DEFAULT_IGNORE_PREFIXES.slice()
  const list = input
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => item.trim())
  return list.length ? list : DEFAULT_IGNORE_PREFIXES.slice()
}

// 知识库根目录固定的 5 个业务目录。界面上不开放修改，只能在 cordis.patch.yml 里改。
const DEFAULT_DIRS = {
  log: '日志',
  report: '汇报',
  todo: '待办',
  summary: '总结',
  sources: '信息源',
}

function pickDirs(input) {
  const cfg = input && typeof input === 'object' ? input : {}
  return {
    log: safeRelative(cfg.log, DEFAULT_DIRS.log),
    report: safeRelative(cfg.report, DEFAULT_DIRS.report),
    todo: safeRelative(cfg.todo, DEFAULT_DIRS.todo),
    summary: safeRelative(cfg.summary, DEFAULT_DIRS.summary),
    sources: safeRelative(cfg.sources, DEFAULT_DIRS.sources),
  }
}

const MAX_DEPTH = 8
// 单个文件最多读多少字节进内存。超过就只读开头（报表类动辄 1MB+）。
const PARTIAL_READ_BYTES = 128 * 1024
// 这些目录名一律不进（内容不是知识库正文）
const IGNORE_NAMES = new Set(['assets', 'attachments', 'images', 'files', 'node_modules', '__pycache__'])
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json')

// 界面保存的运行时设置：启动时同步读一次，覆盖 cordis.patch.yml。
// 设置文件放在插件目录下，所以换知识库根目录不会丢配置。
function loadSettingsSync() {
  try {
    const raw = readFileSync(SETTINGS_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}
const OVERVIEW_CACHE_MS = 1200

export const inject = ['webServer', 'tools']

export function apply(ctx, config) {
  const cfg = config && typeof config === 'object' ? config : {}
  // 合并顺序：代码默认值 < cordis.patch.yml < 界面保存的 设置.json
  const overlay = loadSettingsSync()
  const merge = (base, extra) => ({ ...(base || {}), ...(extra || {}) })

  const dirs = pickDirs(cfg.dirs)
  const basePaths = pickPaths(merge(cfg.paths, overlay.paths))
  const paths = {
    ...basePaths,
    analysisDir: dirs.summary,
    todoPool: dirs.todo + '/' + TODO_POOL_NAME,
  }
  let root = pickRoot(overlay.root || cfg.root)
  const topics = pickTopics(cfg.topics)
  const logFolder = dirs.log
  const reportFolder = dirs.report
  const maxFiles = positive(cfg.maxFiles, 800, 5000)
  const maxFileBytes = positive(cfg.maxFileBytes, 8 * 1024 * 1024, 8 * 1024 * 1024)
  const cacheTtl = positive(cfg.cacheTtlMs, OVERVIEW_CACHE_MS, 60000)
  const ignorePrefixes = pickIgnorePrefixes(
    (overlay.ignorePrefixes) || (cfg.rules && cfg.rules.ignorePrefixes),
  )

  // 首次运行时 root 可能是空的（还没初始化）；选好根目录后由设置接口再调一次。
  async function ensureRootLayout() {
    if (!root) return
    const names = [dirs.log, dirs.report, dirs.todo, dirs.summary, dirs.sources]
    for (const name of names) {
      try {
        await fs.mkdir(path.resolve(root, name), { recursive: true })
      } catch {
        /* 建目录失败不影响主流程 */
      }
    }
    // 待办池：新目录里没有、旧目录里有时复制一份过来（不删除旧文件）
    const target = path.resolve(root, paths.todoPool)
    try {
      await fs.access(target)
      return
    } catch {
      /* 继续尝试迁移 */
    }
    try {
      const entries = await fs.readdir(root, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === dirs.todo) continue
        const candidate = path.join(root, entry.name, TODO_POOL_NAME)
        try {
          await fs.access(candidate)
        } catch {
          continue
        }
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.copyFile(candidate, target)
        break
      }
    } catch {
      /* 迁移失败不影响主流程 */
    }
  }

  // 激活时确保 5 个业务目录存在（只创建，不改名、不删除）。未初始化时跳过。
  ctx.effect(() => {
    ensureRootLayout().catch(() => undefined)
    return () => undefined
  })

  // 转换脚本的配置不再散落在知识库里：由「设置 → 安装/更新任务」按当前设置
  // 生成到 插件目录/.data/converter/，脚本与配置始终成对更新。

  let cache = { at: 0, value: null }
  // 文件内容缓存：键为绝对路径，值带 mtime+size 指纹。
  // 命中时完全跳过 readFile 与文本解析——刷新面板只需 stat。
  const fileCache = new Map()
  let scanSeen = new Set()
  let indexCache = { at: 0, sections: [] }
  let writeQueue = Promise.resolve()

  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })

  const failure = (code, status, extra) => json({ ok: false, error: { code, ...extra } }, status)

  async function walk(dir, prefix, depth, out) {
    if (depth > MAX_DEPTH || out.length >= maxFiles) return
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
    for (const entry of entries) {
      if (out.length >= maxFiles) return
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      // 统一规则：以下划线开头的「文件」与「目录」都不扫描。
      // 临时文件、脚本、备份统一用 _ 前缀，就能自动避开扫描与转换。
      if (ignorePrefixes.some((prefix) => prefix && entry.name.startsWith(prefix))) continue
      // 常见附件目录：不进去，避免无谓的 readdir（图片本就不会被读，但遍历也是成本）
      if (IGNORE_NAMES.has(entry.name.toLowerCase())) continue
      const abs = path.join(dir, entry.name)
      const rel = prefix ? prefix + '/' + entry.name : entry.name
      if (entry.isDirectory()) {
        await walk(abs, rel, depth + 1, out)
      } else if (entry.isFile() && MD_RE.test(entry.name)) {
        out.push({ abs, rel })
      }
    }
  }

  function stripInline(value) {
    return String(value)
      .replace(/^\s*(?:>\s*)+/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|`|~~)/g, '')
      .replace(/^[\s*_>\-]+/, '')
      .replace(/\u00a0/g, ' ')
      .trim()
  }

  function isNoise(line) {
    const text = line.trim()
    if (text === '') return true
    if (/^[=\-_*#~+]{2,}$/.test(text)) return true
    return text.length < 2
  }

  function pickTitle(lines, rel) {
    const basename = path.posix.basename(rel).replace(MD_RE, '')
    for (const line of lines.slice(0, 15)) {
      const heading = /^\s{0,3}#{1,6}\s+(.+)$/.exec(line)
      if (!heading) continue
      const title = stripInline(heading[1])
      if (title.length >= 2) return title.slice(0, 70)
    }
    if (dateOf(rel)) return basename
    for (const line of lines.slice(0, 8)) {
      if (isNoise(line)) continue
      if (/^\s*(?:>|[-*•]|\d+[.、)]|[一二三四五六七八九十]+[、.）])\s*/.test(line)) continue
      const title = stripInline(line)
      if (title.length >= 2) return title.length > 40 ? basename : title.slice(0, 70)
    }
    return basename
  }

  function extractPoints(lines) {
    const points = []
    let inCode = false
    for (const line of lines) {
      if (points.length >= 8) break
      if (/^\s*```/.test(line)) {
        inCode = !inCode
        continue
      }
      if (inCode) continue
      const match = /^\s*(?:>\s*)?(?:[-*•]|\d+[.、)]|[一二三四五六七八九十]+[、.）])\s*(.+)$/.exec(line)
      if (!match) continue
      const text = stripInline(match[1])
      if (text.length < 4) continue
      points.push(text.slice(0, 90))
    }
    return points
  }

  function extractExcerpt(lines, title) {
    const picked = []
    for (const line of lines) {
      if (isNoise(line)) continue
      if (/^\s{0,3}#{1,6}\s/.test(line)) continue
      const text = stripInline(line)
      if (!text || text === title) continue
      picked.push(text)
      if (picked.length >= 2) break
    }
    const joined = picked.join(' ').replace(/\s+/g, ' ')
    return joined.length > 160 ? joined.slice(0, 160) + '…' : joined
  }

  function dateOf(rel) {
    const match = /(20\d{2})[-_.年\s]?(\d{1,2})[-_.月\s]?(\d{1,2})/.exec(path.posix.basename(rel))
    if (!match) return ''
    const month = Number(match[2])
    const day = Number(match[3])
    if (month < 1 || month > 12 || day < 1 || day > 31) return ''
    return match[1] + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')
  }

  async function describe(item) {
    let stat = null
    try {
      stat = await fs.stat(item.abs)
    } catch {
      stat = null
    }
    const sizeBytes = stat ? stat.size : 0
    const mtime = stat ? stat.mtime.toISOString() : new Date(0).toISOString()
    const truncated = sizeBytes > maxFileBytes

    // 命中缓存：mtime 与 size 都没变，说明内容一定没变，直接复用，跳过 readFile
    const cached = fileCache.get(item.abs)
    if (cached && cached.mtime === mtime && cached.sizeBytes === sizeBytes && cached.truncated === truncated) {
      scanSeen.add(item.abs)
      return cached.entry
    }

    // 默认 8MB 以内整篇读取，避免概览统计、词频与摘要基于「只读开头 128KB」而误判。
    // 只有明确超过 maxFileBytes 的异常大文件才只读开头一段，并会在文件元数据里标 truncated。
    const partial = truncated
    let text = ''
    if (partial) {
      try {
        const handle = await fs.open(item.abs, 'r')
        try {
          const buffer = Buffer.alloc(PARTIAL_READ_BYTES)
          const readResult = await handle.read(buffer, 0, PARTIAL_READ_BYTES, 0)
          text = buffer.subarray(0, readResult.bytesRead).toString('utf8').replace(/\r\n?/g, '\n')
        } finally {
          await handle.close()
        }
      } catch {
        text = ''
      }
    } else {
      try {
        text = (await fs.readFile(item.abs, 'utf8')).replace(/\r\n?/g, '\n')
      } catch {
        text = ''
      }
    }
    // 摘要与要点必须基于正文：frontmatter 是给代码用的，不能出现在文件列表里
    const front = parseFrontmatter(text)
    const body = front.body
    const lines = body.split('\n')
    const headings = []
    for (const line of lines) {
      if (headings.length >= 40) break
      const match = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
      if (match) headings.push({ level: match[1].length, text: stripInline(match[2]).slice(0, 80) })
    }
    const id = item.rel
    const folder = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : ''
    const dir = folder ? folder.split('/')[0] : ''
    const title = pickTitle(lines, id)
    // 元数据在扫描阶段就解析：type 决定"是不是待办来源"，date 决定时间线
    const frontDate = String(front.data.date || '')
    const meta = {
      id,
      dir,
      folder,
      title,
      type: typeof front.data.type === 'string' ? front.data.type : '',
      party: Array.isArray(front.data.party) ? front.data.party : [],
      // date 优先取 frontmatter，其次文件名；都没有就留空。
      // 绝不能用文件修改时间兜底：那会让"刚改过的老文件"在时间线上显示成今天。
      date: /^\d{4}-\d{2}-\d{2}$/.test(frontDate) ? frontDate : dateOf(id),
      mtime,
      sizeBytes,
      // 超过 maxFileBytes 的异常大文件只读了开头一段，字数按文件大小等比折算
      hash: hashString(text),
      chars: partial
        ? Math.round((text.replace(/\s+/g, '').length * sizeBytes) / Math.max(1, PARTIAL_READ_BYTES))
        : text.replace(/\s+/g, '').length,
      charsEstimated: partial,
      headings: headings.slice(0, 12),
      excerpt: extractExcerpt(lines, title),
      points: extractPoints(lines),
      truncated,
      partial,
    }
    const entry = { meta, text }
    scanSeen.add(item.abs)
    fileCache.set(item.abs, { mtime, sizeBytes, truncated, entry })
    return entry
  }

  function rankTopics(entries) {
    const records = topics.map((term) => ({ term, count: 0, files: 0 }))
    for (const entry of entries) {
      if (!entry.text) continue
      const haystack = entry.text.toLowerCase()
      for (const record of records) {
        const needle = record.term.toLowerCase()
        let index = 0
        let hits = 0
        while (index !== -1 && hits < 500) {
          index = haystack.indexOf(needle, index)
          if (index === -1) break
          hits += 1
          index += needle.length
        }
        if (hits > 0) {
          record.count += hits
          record.files += 1
        }
      }
    }
    return records
      .filter((record) => record.count > 0)
      .sort((a, b) => b.count - a.count || b.files - a.files || a.term.localeCompare(b.term, 'zh-Hans-CN'))
      .slice(0, 16)
  }

  const TODO_RE = /^(\s*)([-*])\s+\[([ xX~-])\]\s*(.*)$/

  function dayDiff(from, to) {
    const start = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(from || ''))
    const end = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(to || ''))
    if (!start || !end) return 0
    const first = Date.UTC(Number(start[1]), Number(start[2]) - 1, Number(start[3]))
    const second = Date.UTC(Number(end[1]), Number(end[2]) - 1, Number(end[3]))
    return Math.round((second - first) / 86400000)
  }

  function stampNow() {
    const now = new Date()
    return pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) + ' ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes())
  }

  function monthDay(date) {
    return String(date || '').slice(5)
  }

  function addDays(date, days) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''))
    if (!match) return todayDate()
    const value = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days))
    return value.getUTCFullYear() + '-' + pad2(value.getUTCMonth() + 1) + '-' + pad2(value.getUTCDate())
  }

  function parseTaskContent(content) {
    const segments = String(content || '')
      .split('｜')
      .map((part) => part.trim())
      .filter((part) => part !== '')
    const first = segments.shift() || ''
    const timeMatch = /^(\d{1,2}:\d{2})\s+(.*)$/.exec(first)
    const time = timeMatch ? timeMatch[1] : ''
    const rawTitle = (timeMatch ? timeMatch[2] : first).trim()
    let carriedFrom = ''
    let title = rawTitle
    const origin = /^结转自\s*(\d{2}-\d{2})\s*[:：]\s*(.*)$/.exec(rawTitle)
    if (origin) {
      carriedFrom = origin[1]
      title = origin[2].trim()
    }
    const progress = segments.map((segment) => {
      const stamped = /^(\d{2})-(\d{2})\s+(\d{1,2}:\d{2})\s*(.*)$/.exec(segment)
      if (stamped) return { stamp: stamped[1] + '-' + stamped[2] + ' ' + stamped[3], text: stamped[4].trim() }
      return { stamp: '', text: segment }
    })
    let carriedTo = ''
    for (const item of progress) {
      const carried = /^结转\s*→?\s*(\d{2}-\d{2})\s*$/.exec(item.text)
      if (carried) carriedTo = carried[1]
    }
    // 优先级 / 截止日：从标题里就地解析，标题文本不改（标记仍然可见）
    let priority = ''
    const priorityMatch = /!(高|中|低)/.exec(title)
    if (priorityMatch) priority = priorityMatch[1]
    let dueDate = ''
    const dueMatch = /@(?:(\d{4})-)?(\d{2})-(\d{2})/.exec(title)
    if (dueMatch) dueDate = (dueMatch[1] || todayDate().slice(0, 4)) + '-' + dueMatch[2] + '-' + dueMatch[3]
    return { time, title, carriedFrom, progress, carriedTo, priority, dueDate }
  }

  function collectTodos(entries) {
    const items = []
    const today = todayDate()
    // 只从「待办类」文件收集勾选框，否则任何文档里的 - [ ] 都会被当成待办。
    // 没有任何文件标注 type: 待办 时，退回旧行为（全量扫描），保持兼容。
    const typed = entries.filter((entry) => entry.meta && entry.meta.type === '待办')
    const sources = typed.length > 0 ? typed : entries
    for (const entry of sources) {
      if (!entry.text) continue
      const meta = entry.meta
      const lines = entry.text.split('\n')
      let section = ''
      for (let index = 0; index < lines.length; index += 1) {
        const raw = lines[index]
        const heading = /^##\s+(.+?)\s*$/.exec(raw.trim())
        if (heading) {
          section = heading[1]
          continue
        }
        const match = TODO_RE.exec(raw)
        if (!match) continue
        const parsed = parseTaskContent(match[4])
        if (!parsed.title) continue
        const done = match[3] === 'x' || match[3] === 'X'
        const cancelled = match[3] === '-' || match[3] === '~'
        const status = done ? 'done' : cancelled ? 'cancelled' : parsed.carriedTo ? 'carried' : 'open'
        // 待办池条目：文件名不含日期，从标题里的 [源 YYYY-MM-DD] 或「结转自 MM-DD」回退推算，
        // 否则 ageDays 会因空日期而失真（滞留天数归零）。
        const poolSource = /\[源\s*(\d{4})-(\d{2})-(\d{2})\]/.exec(parsed.title)
        let dateFromTitle = poolSource ? poolSource[1] + '-' + poolSource[2] + '-' + poolSource[3] : ''
        if (!dateFromTitle && parsed.carriedFrom) {
          dateFromTitle = today.slice(0, 4) + '-' + parsed.carriedFrom
        }
        const effectiveDate = meta.date || dateFromTitle
        items.push({
          id: meta.id + '#' + index,
          path: meta.id,
          line: index,
          date: effectiveDate,
          section,
          title: parsed.title,
          time: parsed.time,
          status,
          carriedFrom: parsed.carriedFrom,
          carriedTo: parsed.carriedTo,
          progress: parsed.progress,
          priority: parsed.priority || '',
          dueDate: parsed.dueDate || '',
          overdue: Boolean(parsed.dueDate && parsed.dueDate < today),
          ageDays: status === 'open' ? Math.max(0, dayDiff(effectiveDate, today)) : 0,
        })
        if (items.length >= 400) return items
      }
    }
    return items
  }

  function buildSections(entries) {
    const sections = []
    for (const entry of entries) {
      if (!entry.text) continue
      const meta = entry.meta
      const lines = entry.text.split('\n')
      let heading = ''
      let start = 0
      let buffer = []
      const flush = () => {
        let text = buffer.join('\n').trim()
        if (heading === '' && text.startsWith('#')) {
          text = text.replace(/^#\s+[^\n]*\n?/, '').trim()
        }
        if (text) sections.push({ path: meta.id, date: meta.date, dir: meta.dir, heading, line: start, text })
      }
      for (let index = 0; index < lines.length; index += 1) {
        const match = /^##\s+(.+?)\s*$/.exec(lines[index].trim())
        if (match) {
          flush()
          heading = match[1]
          start = index
          buffer = []
          continue
        }
        buffer.push(lines[index])
      }
      flush()
    }
    return sections
  }

  function tokenizeQuery(query) {
    const text = String(query || '').toLowerCase()
    const tokens = []
    const latin = text.match(/[a-z0-9][a-z0-9._-]*/g) || []
    for (const token of latin) tokens.push(token)
    const cjkRuns = text.replace(/[^\u4e00-\u9fff]+/g, ' ').split(' ').filter(Boolean)
    for (const run of cjkRuns) {
      if (run.length === 1) {
        tokens.push(run)
        continue
      }
      for (let index = 0; index + 2 <= run.length; index += 1) tokens.push(run.slice(index, index + 2))
    }
    return [...new Set(tokens)].slice(0, 16)
  }

  function countOccurrences(haystack, needle) {
    if (!needle) return 0
    let count = 0
    let index = 0
    while (count < 50) {
      const found = haystack.indexOf(needle, index)
      if (found === -1) break
      count += 1
      index = found + needle.length
    }
    return count
  }

  function makeSnippet(section, tokens, needle) {
    const source = (section.heading ? section.heading + '：' : '') + section.text
    const text = source.replace(/\s+/g, ' ').trim()
    const lower = text.toLowerCase()
    let index = lower.indexOf(needle)
    if (index === -1) {
      for (const token of tokens) {
        const at = lower.indexOf(token)
        if (at !== -1 && (index === -1 || at < index)) index = at
      }
    }
    if (index === -1) index = 0
    const start = Math.max(0, index - 40)
    const end = Math.min(text.length, index + 90)
    return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
  }

  function searchSections(sections, query, filters) {
    const needle = String(query || '').toLowerCase().trim()
    if (!needle) return []
    const tokens = tokenizeQuery(needle)
    if (tokens.length === 0) return []
    const from = filters && filters.from ? String(filters.from) : ''
    const to = filters && filters.to ? String(filters.to) : ''
    const dir = filters && filters.dir ? String(filters.dir) : ''
    const hits = []
    for (const section of sections) {
      if (from && section.date < from) continue
      if (to && section.date > to) continue
      if (dir && section.dir !== dir) continue
      const haystack = (section.heading + '\n' + section.text + '\n' + section.path).toLowerCase()
      let score = 0
      let matched = 0
      for (const token of tokens) {
        const count = countOccurrences(haystack, token)
        if (count > 0) {
          matched += 1
          score += Math.min(count, 6)
        }
      }
      const phrase = haystack.indexOf(needle) !== -1
      if (matched === 0 || (matched / tokens.length < 0.5 && !phrase)) continue
      if (phrase) score += 12
      if (section.path.toLowerCase().indexOf(needle) !== -1) score += 10
      hits.push({
        path: section.path,
        date: section.date,
        dir: section.dir,
        heading: section.heading,
        line: section.line + 1,
        snippet: makeSnippet(section, tokens, needle),
        score: score + Math.round((matched / tokens.length) * 10),
      })
    }
    hits.sort((left, right) => right.score - left.score || String(right.date).localeCompare(String(left.date)))
    return hits
  }

  async function sectionsNow() {
    const snapshot = await overview(false)
    if (!snapshot || !snapshot.ok) return []
    return indexCache.sections
  }

  // ============================================================
  // 区域：扫描与聚合
  // ============================================================
  async function compute() {
    const scannedAt = new Date().toISOString()
    // 还没选根目录：明确告诉界面「未初始化」，不要去 stat 空路径
    if (!root) return { ok: false, root: '', scannedAt, error: { code: 'root-not-set' } }
    let stat
    try {
      stat = await fs.stat(root)
    } catch {
      return { ok: false, root, scannedAt, error: { code: 'root-missing' } }
    }
    if (!stat.isDirectory()) return { ok: false, root, scannedAt, error: { code: 'root-not-directory' } }

    const found = []
    await walk(root, '', 0, found)

    // 有界并发：最多 8 个同时读，既提速又不会把文件句柄打爆
    scanSeen = new Set()
    const entries = new Array(found.length)
    const READ_CONCURRENCY = 8
    let cursor = 0
    const workers = new Array(Math.min(READ_CONCURRENCY, found.length || 1)).fill(0).map(async () => {
      for (;;) {
        const index = cursor
        cursor += 1
        if (index >= found.length) return
        entries[index] = await describe(found[index])
      }
    })
    await Promise.all(workers)
    // 清理已删除文件的缓存，避免无限增长
    for (const key of Array.from(fileCache.keys())) {
      if (!scanSeen.has(key)) fileCache.delete(key)
    }

    const docs = entries.map((entry) => entry.meta)
    const dirTotals = new Map()
    for (const doc of docs) {
      const key = doc.dir
      const current = dirTotals.get(key) || { name: key, files: 0, chars: 0 }
      current.files += 1
      current.chars += doc.chars
      dirTotals.set(key, current)
    }

    const latest = docs.reduce((acc, doc) => (!acc || doc.mtime > acc ? doc.mtime : acc), '')
    const earliest = docs.reduce((acc, doc) => (!acc || doc.mtime < acc ? doc.mtime : acc), '')
    const logs = docs
      .filter((doc) => /日志/.test(doc.dir))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 40)

    const todos = collectTodos(entries)
    const openTodos = todos.filter((item) => item.status === 'open')
    indexCache = { at: Date.now(), sections: buildSections(entries) }

    return {
      ok: true,
      root,
      scannedAt,
      limits: { maxFiles, maxFileBytes },
      stats: {
        files: docs.length,
        metaMissing: docs.filter((doc) => !doc.type).length,
        dirs: dirTotals.size,
        chars: docs.reduce((sum, doc) => sum + doc.chars, 0),
        bytes: docs.reduce((sum, doc) => sum + doc.sizeBytes, 0),
        latest,
        earliest,
        logs: logs.length,
        todos: {
          open: openTodos.length,
          done: todos.filter((item) => item.status === 'done').length,
          cancelled: todos.filter((item) => item.status === 'cancelled').length,
          carried: todos.filter((item) => item.status === 'carried').length,
          stale: openTodos.filter((item) => item.ageDays >= 2).length,
        },
        trimmed: found.length >= maxFiles,
      },
      // 一级目录按名称升序（尊重用户设置的数字前缀），不按字数排。
      byDir: [...dirTotals.values()].sort((a, b) =>
        String(a.name).localeCompare(String(b.name), 'zh-Hans-CN', { numeric: true }),
      ),
      topics: rankTopics(entries),
      logs,
      todos: todos.slice(0, 300),
      files: docs,
    }
  }

  async function overview(force) {
    const now = Date.now()
    if (!force && cache.value && now - cache.at < cacheTtl) return cache.value
    const value = await compute()
    cache = { at: now, value }
    return value
  }

  function normalizeId(raw) {
    let id = String(raw || '').trim()
    if (!id) return ''
    id = id.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
    if (id.includes('\u0000') || id.split('/').includes('..')) return ''
    id = id.replace(/\/{2,}/g, '/')
    return MD_RE.test(id) ? id : ''
  }

  async function handleOverview(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return failure('method-not-allowed', 405)
    try {
      const url = new URL(request.url)
      const force = url.searchParams.get('refresh') === '1'
      return json(await overview(force))
    } catch (error) {
      return failure('scan-failed', 500, { message: String((error && error.message) || error) })
    }
  }
  async function handleFile(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return failure('method-not-allowed', 405)
    let id = ''
    try {
      const url = new URL(request.url)
      id = normalizeId(url.searchParams.get('id'))
    } catch {
      id = ''
    }
    if (!id) return failure('invalid-path', 400)
    const absolute = path.resolve(root, id)
    const relative = path.relative(root, absolute)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return failure('outside-root', 400)
    try {
      const stat = await fs.stat(absolute)
      if (!stat.isFile()) return failure('not-a-file', 400)
      const truncated = stat.size > maxFileBytes
      const text = truncated ? '' : (await fs.readFile(absolute, 'utf8')).replace(/\r\n?/g, '\n')
      return json({
        ok: true,
        id,
        content: text,
        mtime: stat.mtime.toISOString(),
        sizeBytes: stat.size,
        chars: text.replace(/\s+/g, '').length,
        truncated,
      })
    } catch (error) {
      if (error && error.code === 'ENOENT') return failure('missing', 404)
      return failure('read-failed', 500, { message: String((error && error.message) || error) })
    }
  }

  function localStamp(iso) {
    const date = iso ? new Date(iso) : new Date()
    if (Number.isNaN(date.getTime())) return ''
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes())
  }

  function readReportStamp(text) {
    const match = /^>\s*汇总生成于\s*(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})/m.exec(String(text || ''))
    if (!match) return ''
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]))
    return Number.isNaN(date.getTime()) ? '' : date.toISOString()
  }

  async function buildReport() {
    const curatedPath = path.join(HERE, 'docs', 'analysis.md')
    let text = ''
    let mtime = ''
    try {
      const stat = await fs.stat(curatedPath)
      mtime = stat.mtime.toISOString()
      text = (await fs.readFile(curatedPath, 'utf8')).replace(/\r\n?/g, '\n').trim()
    } catch (error) {
      if (error && error.code === 'ENOENT') return { ok: false, error: { code: 'report-missing' } }
      throw error
    }
    return { ok: true, text, generatedAt: readReportStamp(text) || mtime }
  }

  async function handleReport(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return failure('method-not-allowed', 405)
    try {
      const report = await buildReport()
      if (report.ok === false) return failure(report.error.code, 404)
      return json(report)
    } catch (error) {
      return failure('read-failed', 500, { message: String((error && error.message) || error) })
    }
  }

  function normalizeMarkdown(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/^(#{2,3}\s+.+)$\n(?!\n)/gm, '$1\n\n')
      .trim()
  }

  const SUMMARY_SECTION_HEADS = ['## 一、知识库现状', '## 二、工作推进脉络', '## 三、高频主题', '## 四、主要风险', '## 五、下一步建议']

  // 把全部日志按日期连成素材（逐行保留，不截每节 600 字、也不限定只看最近 21 天）。
  function buildReportLogText(snapshot) {
    const sections = indexCache.sections
      .filter((section) => /日志/.test(section.dir))
      .sort((left, right) => String(left.date).localeCompare(String(right.date)) || left.line - right.line)
    const dates = new Set(sections.map((section) => section.date).filter(Boolean))
    const lines = []
    let currentDate = null
    for (const section of sections) {
      const date = section.date || '未标日期'
      if (date !== currentDate) {
        currentDate = date
        if (lines.length > 0) lines.push('')
        lines.push('### ' + date)
      }
      const heading = section.heading ? '（' + section.heading + '）' : ''
      const bodyLines = String(section.text || '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean)
      for (const rawLine of bodyLines) {
        const body = rawLine.replace(/^[-*•]\s+/, '').replace(/\s+/g, ' ').trim()
        if (body) lines.push('- ' + heading + body)
      }
    }
    return { text: lines.join('\n'), logCount: dates.size }
  }

  // 日志太大时才多轮压缩：每个窗口都读，然后写「可读的全局简报」。小而完整的日志直接一次带进去，最省。
  async function prepareReportLogDigest(snapshot) {
    const source = buildReportLogText(snapshot)
    const originalChars = source.text.length
    let text = source.text
    let rounds = 0
    let windows = 0
    const budget = 20000
    while (text.length > budget && rounds < 3) {
      const parts = splitIntoWindows(text, 8000)
      if (parts.length <= 1) break
      const notes = []
      for (let index = 0; index < parts.length; index += 1) {
        const note = await askModel(
          [
            '你在压缩工作日志的汇总素材。下面是按日期排列的日志窗口，第 ' + (index + 1) + '/' + parts.length + ' 段。',
            '任务：只做压缩，不评价、不建议、不新增事实。保留后面写汇总报告需要的事实：',
            '· 日期、人名、系统名、金额、数量、公司/供应商名；',
            '· 做了什么、得到了什么结论/结果、还有什么未决或风险；',
            '· 同一事项旧说法被新记录更新时，只写最新状态。',
            '用 300–600 字简洁 Markdown 要点输出。',
            '',
            parts[index],
          ].join('\n'),
          1100,
          'off',
        )
        if (note) notes.push(note)
      }
      if (notes.length === 0) break
      text = notes.join('\n\n')
      windows += parts.length
      rounds += 1
    }
    return {
      text,
      logCount: source.logCount,
      originalChars,
      compressed: rounds > 0,
      rounds,
      windows,
    }
  }

  function buildAnalysisPrompt(snapshot, logDigest, logInfo) {
    const lines = []
    lines.push('你是信息化项目实施（ERP / MES）的项目管理助手。下面是一个本地知识库的完整统计、当前待办、项目主轴的已定口径，以及按日期整理的日志素材。请据此写一份中文汇总分析。')
    lines.push('')
    lines.push('写作要求：')
    lines.push('- 输出 Markdown 正文，不要代码块包裹，不要重复输出 H1 标题。')
    lines.push('- 结构固定为五个二级小节，标题依次是：## 一、知识库现状；## 二、工作推进脉络；## 三、高频主题；## 四、主要风险；## 五、下一步建议。')
    lines.push('- 尽量具体到日期、人名、系统名、数字；不要编造；信息不足的地方写「待确认」。')
    lines.push('- 全文 900–1300 字，语气客观，像项目复盘，不要逐条罗列原始日志。')
    lines.push('- 必须通读全部日志素材：后面的日期与前面的日期同样重要，不要因为某项出现在后面就漏掉。')
    lines.push('')
    lines.push('## 时间与状态规则（必须遵守）')
    lines.push('- 较新的记录覆盖较早的说法。早期日志里的疑问/待确认项，凡后续已明确、已确认、已完成，必须按最新状态写。')
    lines.push('- 日志写明「已经/已/完成/已确认/已让…」的事项，**不得**再列为待办、待闭环或未完成风险；只能写进「待跟进/持续关注」。')
    lines.push('- **主要风险**只写当前仍未解决、且日志里有依据的问题；不要复制已经过时的历史问题。')
    lines.push('- **下一步建议**不得要求别人去做日志里已经写明完成的事。')
    lines.push('- 待办池是待办状态的唯一事实源；本报告只能采用下方「待办池现状」的未完成/已结状态。')
    lines.push('- 金额/数量照素材原文；素材只写「188」就不要自行补单位，除非下方材料明确给出单位。')
    lines.push('- 每条风险/建议尽量附上来源日期，便于核对。')
    lines.push('')
    lines.push('## 数据口径')
    lines.push('- 当前日期：' + localStamp(new Date().toISOString()))
    lines.push('- 文件：' + snapshot.stats.files + ' 篇；一级目录：' + snapshot.stats.dirs + ' 个；总字数：' + snapshot.stats.chars)
    lines.push('- 工作日志：' + (logInfo.logCount || snapshot.logs.length) + ' 篇；未完成待办：' + snapshot.stats.todos.open + ' 条')
    lines.push('- 最近更新：' + localStamp(snapshot.stats.latest))
    lines.push('- 日志素材：原文 ' + logInfo.originalChars + ' 字符；本 prompt 使用 ' + logDigest.length + ' 字符' + (logInfo.compressed ? '（逐窗多轮压缩 ' + logInfo.rounds + ' 轮，共 ' + logInfo.windows + ' 个窗口，已覆盖全部日志）' : '（完整原文，未截断）'))
    lines.push('')
    lines.push('## 目录分布')
    for (const dir of snapshot.byDir) {
      lines.push('- ' + (dir.name || '根目录') + '：' + dir.files + ' 篇，' + dir.chars + ' 字')
    }
    lines.push('')
    if (snapshot.topics.length > 0) {
      lines.push('## 高频主题（来自全部文件正文的字面词频，非模型推断）')
      lines.push(snapshot.topics.slice(0, 20).map((topic) => topic.term + '(' + topic.count + ')').join('、'))
      lines.push('')
    }
    const todos = (snapshot.todos || []).filter((item) => item.status === 'open')
    if (todos.length > 0) {
      lines.push('## 待办池现状（唯一事实源；只列未完成）')
      for (const item of todos) {
        const latest = item.progress && item.progress.length > 0 ? item.progress[item.progress.length - 1] : null
        lines.push('- ' + item.date + ' ' + item.title + (item.ageDays > 0 ? '（滞留 ' + item.ageDays + ' 天）' : '') + (latest ? '｜最近：' + (latest.stamp ? latest.stamp + ' ' : '') + latest.text : ''))
      }
      lines.push('')
    }

    // 项目主轴里的已定结论 = 当前权威口径，优先于日志里的历史疑问
    const spineSections = indexCache.sections.filter(
      (section) => /(^|\/)项目主轴\.md$/.test(section.path || '') && /已定结论|技术架构/.test(section.heading || ''),
    )
    if (spineSections.length > 0) {
      lines.push('## 项目主轴（已定口径，优先级高于日志里的历史疑问）')
      for (const section of spineSections) {
        lines.push('### ' + (section.heading || ''))
        lines.push(String(section.text || '').replace(/\s+/g, ' ').trim())
      }
      lines.push('')
    }

    if (logDigest.trim()) {
      lines.push('## 日志素材（按日期；' + (logInfo.compressed ? '多轮压缩稿，覆盖全部原始日志' : '完整原文') + '）')
      lines.push(logDigest.trim())
    }
    return lines.join('\n')
  }

  function isCompleteReportSummary(text) {
    const normalized = String(text || '').replace(/\r\n?/g, '\n').trim()
    if (normalized.replace(/\s+/g, '').length < 500) return false
    const positions = SUMMARY_SECTION_HEADS.map((head) => normalized.indexOf(head))
    if (positions.some((position, index) => position < 0 || (index > 0 && position <= positions[index - 1]))) return false
    for (let index = 0; index < SUMMARY_SECTION_HEADS.length; index += 1) {
      const start = positions[index] + SUMMARY_SECTION_HEADS[index].length
      const end = index + 1 < positions.length ? positions[index + 1] : normalized.length
      if (normalized.slice(start, end).replace(/\s+/g, '').length < 20) return false
    }
    return true
  }

  let modelDebug = {}
  let modelCallCount = 0

  async function generateWithModel(prompt, maxTokens, reasoningEffort) {
    modelCallCount += 1
    const llm = ctx.get('llm')
    const defaults = ctx.get('agentDefaultModel')
    let selection = null
    try {
      selection = defaults && typeof defaults.currentSelection === 'function' ? defaults.currentSelection() : null
    } catch {
      selection = null
    }
    modelDebug = { selection: selection ? { provider: selection.provider, model: selection.model } : null, chunks: {}, finish: null, failure: null, error: null }
    if (!llm || !selection || !selection.provider || !selection.model) {
      const error = new Error('no-model')
      error.code = 'no-model'
      throw error
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 150000)
    let text = ''
    let failure = null
    try {
      const stream = llm.stream({
        provider: selection.provider,
        model: selection.model,
        // 显式指定推理档位：默认档位是 high，长报告会被推理吃光 token 预算，
        // 导致正文为零（finish = max-tokens）。
        reasoningEffort: reasoningEffort || selection.reasoningEffort,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        maxTokens: maxTokens,
        signal: controller.signal,
      })
      for await (const chunk of stream) {
        modelDebug.chunks[chunk.type] = (modelDebug.chunks[chunk.type] || 0) + 1
        if (chunk.type === 'text-delta') text += chunk.text
        else if (chunk.type === 'finish') {
          modelDebug.finish = chunk.reason && chunk.reason.kind
          if (chunk.reason && chunk.reason.kind === 'error') {
            failure = chunk.reason.failure
            modelDebug.failure = failure && failure.message
          }
        }
      }
    } catch (error) {
      modelDebug.error = String((error && error.message) || error)
      throw error
    } finally {
      clearTimeout(timer)
    }
    if (failure) {
      const error = new Error(failure.message || 'model-failed')
      error.code = 'model-failed'
      throw error
    }
    return text.trim()
  }

  const ANALYSIS_RELATIVE_DIR = paths.analysisDir
  const DEBUG_RELATIVE_DIR = paths.debugDir

  function analysisDir() {
    return path.resolve(root, ANALYSIS_RELATIVE_DIR)
  }

  function debugDir() {
    return path.join(DATA_DIR, 'debug')
  }

  // 报告目录本身不参与分析（否则会把上一份报告当成素材）
  function inAnalysisDir(id) {
    return String(id || '').startsWith(ANALYSIS_RELATIVE_DIR + '/')
  }

  async function listKbReports() {
    const dir = analysisDir()
    let names = []
    try {
      names = await fs.readdir(dir)
    } catch {
      return []
    }
    const items = []
    for (const name of names) {
      if (!/\.html$/i.test(name)) continue
      try {
        const stat = await fs.stat(path.join(dir, name))
        items.push({ name, at: stat.mtime.toISOString(), bytes: stat.size })
      } catch {
        /* 单个文件读不到就跳过 */
      }
    }
    items.sort((a, b) => String(b.name).localeCompare(String(a.name)))
    return items.slice(0, 20)
  }

  // 把模型返回的 Markdown 渲染成一份自带样式的完整 HTML 页面。
  // 用固定模板、不让模型直接写 HTML：样式可控，也不会因为模型发挥而崩掉。
  // ============================================================
  // 区域：报告渲染
  // ============================================================
  function renderMarkdownHtml(text, title, subtitle) {
    const escape = (value) =>
      String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')

    const inline = (value) =>
      escape(value)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')

    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
    const out = []
    let paragraph = []
    let list = null
    let table = null

    const flushParagraph = () => {
      if (paragraph.length) {
        out.push('<p>' + inline(paragraph.join(' ')) + '</p>')
        paragraph = []
      }
    }
    const flushList = () => {
      if (list) {
        out.push(
          '<' + list.tag + '>' + list.items.map((item) => '<li>' + inline(item) + '</li>').join('') + '</' + list.tag + '>',
        )
        list = null
      }
    }
    const flushTable = () => {
      if (table) {
        const head = table.head.length
          ? '<thead><tr>' + table.head.map((cell) => '<th>' + inline(cell) + '</th>').join('') + '</tr></thead>'
          : ''
        const rows = table.rows.length
          ? '<tbody>' +
            table.rows
              .map((row) => '<tr>' + row.map((cell) => '<td>' + inline(cell) + '</td>').join('') + '</tr>')
              .join('') +
            '</tbody>'
          : ''
        out.push('<table>' + head + rows + '</table>')
        table = null
      }
    }
    const flushAll = () => {
      flushParagraph()
      flushList()
      flushTable()
    }

    for (const raw of lines) {
      const trimmed = raw.trim()
      if (!trimmed) {
        flushAll()
        continue
      }

      if (/^\|/.test(trimmed)) {
        flushParagraph()
        flushList()
        const cells = trimmed
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim())
        if (cells.every((cell) => cell === '' || /^:?-{2,}:?$/.test(cell))) continue
        if (!table) table = { head: cells, rows: [] }
        else table.rows.push(cells)
        continue
      }
      flushTable()

      const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
      if (heading) {
        flushParagraph()
        flushList()
        const level = Math.min(6, heading[1].length + 1)
        out.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>')
        continue
      }

      const bullet = /^[-*+]\s+(.*)$/.exec(trimmed)
      if (bullet) {
        flushParagraph()
        if (!list || list.tag !== 'ul') {
          flushList()
          list = { tag: 'ul', items: [] }
        }
        list.items.push(bullet[1])
        continue
      }
      const ordered = /^\d+[.)]\s+(.*)$/.exec(trimmed)
      if (ordered) {
        flushParagraph()
        if (!list || list.tag !== 'ol') {
          flushList()
          list = { tag: 'ol', items: [] }
        }
        list.items.push(ordered[1])
        continue
      }

      flushList()
      paragraph.push(trimmed)
    }
    flushAll()

    return [
      '<!DOCTYPE html>',
      '<html lang="zh-CN"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>' + escape(title) + '</title>',
      '<style>',
      ':root{--ink:#1f2328;--muted:#6b7280;--line:#e5e7eb;--accent:#2563eb;--bg:#fbfbfa}',
      '*{box-sizing:border-box}',
      'body{max-width:920px;margin:0 auto;padding:48px 28px 80px;background:var(--bg);color:var(--ink);',
      'font:15px/1.8 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}',
      'h1{font-size:26px;line-height:1.4;margin:0 0 8px;letter-spacing:.5px}',
      'h2{font-size:19px;margin:36px 0 12px;padding-left:12px;border-left:4px solid var(--accent);line-height:1.5}',
      'h3{font-size:16px;margin:24px 0 8px;color:#111827}',
      'p{margin:10px 0}',
      'ul,ol{padding-left:24px;margin:10px 0}li{margin:5px 0}',
      'strong{color:#0f172a}',
      'code{background:#f1f3f5;padding:1px 5px;border-radius:4px;font-size:13px}',
      'table{width:100%;border-collapse:collapse;margin:16px 0;font-size:13.5px;background:#fff;',
      'box-shadow:0 1px 2px rgba(15,23,42,.06);border-radius:8px;overflow:hidden}',
      'th,td{border-bottom:1px solid var(--line);padding:9px 12px;text-align:left;vertical-align:top}',
      'th{background:#f3f4f6;font-weight:600;white-space:nowrap}',
      'tbody tr:nth-child(even){background:#fafafa}',
      'tbody tr:last-child td{border-bottom:none}',
      '.meta{color:var(--muted);font-size:13px;margin:0 0 32px;padding-bottom:20px;border-bottom:1px solid var(--line)}',
      '@media print{body{max-width:none;padding:0;background:#fff}h2{page-break-after:avoid}table{box-shadow:none}}',
      '</style></head><body>',
      '<h1>' + escape(title) + '</h1>',
      '<p class="meta">' + escape(subtitle || '') + '</p>',
      out.join('\n'),
      '</body></html>',
    ].join('\n')
  }

  async function handleKbAnalysis() {
    try {
      const snapshot = await compute()
      if (!snapshot || !snapshot.ok) return failure('not-ready', 503)
      const files = Array.isArray(snapshot.files) ? snapshot.files : []
      if (files.length === 0) return failure('empty', 400)

      const lines = []
      for (const file of files.slice(0, 60)) {
        const heads = (file.headings || [])
          .map((item) => String(item.text || '').trim())
          .filter(Boolean)
          .slice(0, 6)
        const excerpt = String(file.excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 240)
        lines.push(
          '- ' +
            String(file.id || '') +
            (file.date ? ' | ' + String(file.date) : '') +
            (file.title ? ' | ' + String(file.title) : '') +
            (heads.length ? ' | 小节: ' + heads.join(' / ') : '') +
            (excerpt ? ' | 摘要: ' + excerpt : ''),
        )
      }

      const buildPrompt = (fileLimit, excerptLimit, brief) => {
        const digest = lines
          .slice(0, fileLimit)
          .map((line) => line.slice(0, excerptLimit))
          .join('\n')
        return [
          '你在为一位刚入职的制造企业 IT / ERP 工程师做知识库整体复盘。',
          '下面是他的知识库文件清单（路径 | 日期 | 标题 | 小节 | 摘要），共 ' + files.length + ' 个文件。',
          '',
          '请写一份中文分析报告，用 Markdown 输出。不要 HTML，不要三反引号代码围栏，不要任何解释性文字。',
          '章节固定为：',
          '## 一、概览',
          '## 二、主题脉络',
          '## 三、关键进展与结论',
          '## 四、风险与缺口',
          '## 五、下一步建议',
          '## 六、附录：文件清单',
          '',
          '要求：',
          '1. 只使用清单中的事实；凡属推断，用「推测」标注。',
          '2. 风险与缺口要具体到事，不要空话套话。',
          '3. 下一步建议给 3 到 5 条，可执行、有先后顺序。',
          '4. 附录用 Markdown 表格列出文件（列：文件 / 日期 / 主题）。',
          brief ? '5. 全文控制在 1200 字以内，宁可精简。' : '5. 全文控制在 2500 字以内。',
          '',
          '文件清单：',
          digest,
        ].join('\n')
      }

      // 有的模型会把输出预算耗在推理上、正文返回空，所以给一次更精简的兜底重试。
      let raw = ''
      for (const attempt of [
        { fileLimit: 60, excerptLimit: 240, maxTokens: 6000, brief: false, effort: 'low' },
        { fileLimit: 24, excerptLimit: 140, maxTokens: 4000, brief: true, effort: 'off' },
      ]) {
        const text = await generateWithModel(
          buildPrompt(attempt.fileLimit, attempt.excerptLimit, attempt.brief),
          attempt.maxTokens,
          attempt.effort,
        )
        raw = String(text || '').trim()
        if (raw.length >= 120) break
      }
      raw = raw.replace(/^```(?:markdown|md|html)?\s*/i, '').replace(/```\s*$/, '').trim()

      if (raw.length < 120) {
        try {
          await fs.mkdir(debugDir(), { recursive: true })
          await fs.writeFile(
            path.join(debugDir(), '_last-debug.json'),
            JSON.stringify(
              { at: new Date().toISOString(), chars: raw.length, model: modelDebug, digestChars: lines.join('\n').length },
              null,
              2,
            ),
            'utf8',
          )
        } catch {
          /* 留档失败不影响主流程 */
        }
        return failure('empty-model-output', 502)
      }

      let html
      if (/<\s*html/i.test(raw)) {
        html = raw
      } else {
        html = renderMarkdownHtml(raw, '知识库分析报告', '由当前模型根据知识库内容生成 · ' + files.length + ' 篇')
        try {
          await fs.mkdir(debugDir(), { recursive: true })
          await fs.writeFile(path.join(debugDir(), '_last-raw.md'), raw, 'utf8')
        } catch {
          /* 留档失败不影响主流程 */
        }
      }

      const dir = analysisDir()
      await fs.mkdir(dir, { recursive: true })
      const now = new Date()
      const name =
        '知识库分析-' +
        now.getFullYear() +
        pad2(now.getMonth() + 1) +
        pad2(now.getDate()) +
        '-' +
        pad2(now.getHours()) +
        pad2(now.getMinutes()) +
        '.html'
      await fs.writeFile(path.join(dir, name), html, 'utf8')

      return json({
        ok: true,
        path: ANALYSIS_RELATIVE_DIR + '/' + name,
        name,
        url: '/kb-api/kbanalysis/file?name=' + encodeURIComponent(name),
        generatedAt: now.toISOString(),
        bytes: Buffer.byteLength(html, 'utf8'),
        reports: await listKbReports(),
      })
    } catch (error) {
      const code = error && error.code
      if (code === 'no-model') return failure('no-model', 409)
      if (code === 'model-failed') return failure('model-failed', 502)
      return failure('analysis-failed', 500, { message: String((error && error.message) || error) })
    }
  }

  let kbJob = {
    status: 'idle',
    stage: '',
    startedAt: '',
    finishedAt: '',
    error: '',
    path: '',
    url: '',
    steps: [],
  }

  function kbJobView() {
    return {
      status: kbJob.status,
      quality: kbJob.quality || '',
      stage: kbJob.stage,
      startedAt: kbJob.startedAt,
      finishedAt: kbJob.finishedAt,
      error: kbJob.error,
      path: kbJob.path,
      url: kbJob.url,
      steps: (kbJob.steps || []).slice(-12),
    }
  }

  function topDirOf(id) {
    const parts = String(id || '').split('/')
    return parts.length > 1 ? parts[0] : '(根目录)'
  }

  function chunkList(list, size) {
    const out = []
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
    return out
  }

  // 把长文本按「整行优先」切成互不重叠的窗口，保证每个窗口都会被处理。
  // 只有单行本身超过上限时才按字符切，尽量在句子边界断开，避免 Markdown 长表格行撑爆。
  function splitIntoWindows(text, maxChars) {
    const normalized = String(text || '').replace(/\r\n?/g, '\n').trim()
    if (!normalized) return []
    let limit = Number(maxChars)
    if (!Number.isFinite(limit) || limit < 500) limit = 500
    if (normalized.length <= limit) return [normalized]
    const windows = []
    let buffer = ''
    const flush = () => {
      const value = buffer.trim()
      if (value) windows.push(value)
      buffer = ''
    }
    for (const line of normalized.split('\n')) {
      const room = buffer ? limit - buffer.length - 1 : limit
      if (line.length <= room) {
        buffer += (buffer ? '\n' : '') + line
        continue
      }
      if (buffer) flush()
      if (line.length <= limit) {
        buffer = line
        continue
      }
      let start = 0
      while (start < line.length) {
        let end = Math.min(line.length, start + limit)
        if (end < line.length) {
          const boundary = Math.max(
            line.lastIndexOf('。', end - 1),
            line.lastIndexOf('；', end - 1),
            line.lastIndexOf('！', end - 1),
            line.lastIndexOf('？', end - 1),
          )
          if (boundary >= start + Math.floor(limit / 2)) end = boundary + 1
        }
        const piece = line.slice(start, end).trim()
        if (piece) windows.push(piece)
        start = end
      }
    }
    flush()
    return windows
  }

  function fileDigestLine(file, excerptLimit) {
    const heads = (file.headings || [])
      .map((item) => String(item.text || '').trim())
      .filter(Boolean)
      .slice(0, 5)
    const excerpt = String(file.excerpt || '').replace(/\s+/g, ' ').trim().slice(0, excerptLimit)
    return (
      '- ' +
      String(file.id || '') +
      (file.date ? ' | ' + String(file.date) : '') +
      (heads.length ? ' | ' + heads.join(' / ') : '') +
      (excerpt ? ' | ' + excerpt : '')
    )
  }

  function stripFence(text) {
    return String(text || '')
      .trim()
      .replace(/^```(?:markdown|md)?\s*/i, '')
      .replace(/```\s*$/, '')
      .trim()
  }

  function buildOverviewBlock(snapshot, groups) {
    const files = snapshot.files || []
    const dates = files.map((file) => String(file.date || '')).filter(Boolean).sort()
    const span = dates.length ? dates[0] + ' 至 ' + dates[dates.length - 1] : '未知'
    const openTodos = (snapshot.stats && snapshot.stats.todos && snapshot.stats.todos.open) || 0
    const head = [
      '| 项目 | 数值 |',
      '| --- | --- |',
      '| 文件总数 | ' + files.length + ' |',
      '| 时间跨度 | ' + span + ' |',
      '| 目录数 | ' + groups.length + ' |',
      '| 未完成待办 | ' + openTodos + ' |',
      '',
      '| 目录 | 文件数 | 字数 |',
      '| --- | --- | --- |',
    ]
    const rows = groups.map((group) => '| ' + group.name + ' | ' + group.files.length + ' | ' + group.chars + ' |')
    return head.concat(rows).join('\n')
  }

  async function runKbAnalysisJob() {
    const steps = []
    const mark = (stage) => {
      kbJob.stage = stage
      steps.push(stage)
      kbJob.steps = steps.slice()
    }
    kbJob = {
      status: 'running',
      quality,
      stage: '准备中',
      startedAt: new Date().toISOString(),
      finishedAt: '',
      error: '',
      path: '',
      url: '',
      steps: [],
    }

    try {
      const snapshot = await compute()
      if (!snapshot || !snapshot.ok) throw new Error('snapshot-not-ready')
      const files = (snapshot.files || []).filter((file) => !inAnalysisDir(file.id))
      if (files.length === 0) throw new Error('no-files')

      const map = new Map()
      for (const file of files) {
        const name = topDirOf(file.id)
        if (!map.has(name)) map.set(name, { name, files: [], chars: 0 })
        const group = map.get(name)
        group.files.push(file)
        group.chars += Number(file.chars || 0)
      }
      const groups = [...map.values()].sort((a, b) =>
        String(a.name).localeCompare(String(b.name), 'zh-Hans-CN', { numeric: true }),
      )

      const parts = []
      for (const group of groups) {
        mark('分析 ' + group.name + '（' + group.files.length + ' 篇）')
        const batches = chunkList(group.files, 12)
        const pieces = []
        for (const batch of batches) {
          const prompt = [
            '你在为一位制造企业 IT / ERP 工程师整理知识库。下面是「' + group.name + '」目录下的文件清单。',
            '请用 Markdown 写这个目录的要点小结：不要 HTML，不要代码围栏，不要出现 # 标题。',
            '内容：先 3 到 6 条项目符号写「做了什么、形成了什么结论」；再 1 到 3 条写「暴露的问题或缺口」。',
            '只使用清单中的事实；推断请标注「推测」。全文不超过 350 字。',
            '',
            batch.map((file) => fileDigestLine(file, 160)).join('\n'),
          ].join('\n')
          const text = stripFence(await generateWithModel(prompt, 1200, 'low'))
          if (text) pieces.push(text)
        }
        parts.push('### ' + group.name + '\n\n' + (pieces.join('\n\n') || '（本目录暂无可用内容）'))
      }

      mark('汇总风险与建议')
      const digest = parts.join('\n\n').slice(0, 9000)
      const advice = stripFence(
        await generateWithModel(
          [
            '下面是某个知识库各目录的要点小结。请用 Markdown 输出两节，不要 # 标题，不要代码围栏。',
            '第一节「风险与缺口」：3 到 5 条，具体到事，不要空话。',
            '第二节「下一步建议」：3 到 5 条，可执行、有先后顺序。',
            '只基于给定内容；推断标注「推测」。全文不超过 500 字。',
            '',
            digest,
          ].join('\n'),
          1400,
          'low',
        ),
      )

      mark('组装报告')
      const body = [
        '## 一、概览',
        '',
        buildOverviewBlock(snapshot, groups),
        '',
        '## 二、各目录要点',
        '',
        parts.join('\n\n'),
        '',
        '## 三、风险与建议',
        '',
        advice || '（模型未返回建议内容）',
        '',
        '## 四、附录：文件清单',
        '',
        '| 文件 | 日期 |',
        '| --- | --- |',
      ]
        .concat(files.slice(0, 80).map((file) => '| ' + String(file.id || '') + ' | ' + String(file.date || '') + ' |'))
        .join('\n')

      const html = renderMarkdownHtml(
        body,
        '知识库分析报告',
        '由当前模型分步生成 · ' + files.length + ' 篇 · ' + groups.length + ' 个目录',
      )

      const dir = analysisDir()
      await fs.mkdir(dir, { recursive: true })
      const now = new Date()
      const name =
        '知识库分析-' +
        now.getFullYear() +
        pad2(now.getMonth() + 1) +
        pad2(now.getDate()) +
        '-' +
        pad2(now.getHours()) +
        pad2(now.getMinutes()) +
        '.html'
      await fs.writeFile(path.join(dir, name), html, 'utf8')

      kbJob.status = 'done'
      kbJob.stage = '完成'
      kbJob.path = ANALYSIS_RELATIVE_DIR + '/' + name
      kbJob.url = '/kb-api/kbanalysis/file?name=' + encodeURIComponent(name)
    } catch (error) {
      kbJob.status = 'error'
      kbJob.stage = '失败'
      kbJob.error = String((error && error.message) || error)
      try {
        await fs.mkdir(debugDir(), { recursive: true })
        await fs.writeFile(
          path.join(debugDir(), '_last-debug.json'),
          JSON.stringify({ at: new Date().toISOString(), error: kbJob.error, steps, model: modelDebug }, null, 2),
          'utf8',
        )
      } catch {
        /* 留档失败不影响主流程 */
      }
    } finally {
      kbJob.finishedAt = new Date().toISOString()
    }
  }

  // ========== 分析 V2：判断优先 + 增量缓存 ==========

  const KEY_HINTS = [
    '决定', '结论', '确认', '风险', '问题', '卡', '合同', '报价', '验收', '标准',
    '单位', 'BOM', '接口', '供应商', '进度', '上线', '评审', '拒绝', '要求', '口径',
    '成本', '分摊', '测试', '延期', '汇报', '预算', '权限', '迁移', '不同意', '隐患',
  ]

  function hashString(value) {
    let hash = 5381
    const text = String(value || '')
    for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0
    return hash.toString(16)
  }

  function splitSentences(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/^\s*>.*$/gm, ' ')
      .split(/(?<=[。！？；\n])/)
      .map((item) => item.replace(/\s+/g, ' ').trim())
      .filter((item) => item.length >= 10 && !/^[-=*_#|]{3,}$/.test(item))
  }

  // 本地抽取「关键句」：含关键词、带日期、长度适中的句子优先，完全不消耗 token。
  function keySentences(text, limit) {
    const list = splitSentences(text)
    if (list.length === 0) return ''
    const scored = list.map((sentence, index) => {
      let score = 0
      for (const hint of KEY_HINTS) if (sentence.indexOf(hint) !== -1) score += 2
      if (/\d{4}-\d{2}-\d{2}|\d+月\d+日/.test(sentence)) score += 1
      if (sentence.length >= 30 && sentence.length <= 140) score += 1
      return { sentence, index, score }
    })
    const picked = scored
      .slice()
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, 20)
      .sort((a, b) => a.index - b.index)
    let out = ''
    for (const item of picked) {
      const room = limit - out.length
      if (room <= 0) break
      // 关键句过长时不要直接 break：在预算内保留可读片段，剩余部分交给其他关键句。
      if (item.sentence.length <= room) out += item.sentence + ' '
      else out += item.sentence.slice(0, Math.max(0, room - 1)) + '…'
    }
    return out.trim()
  }

  async function readDocBody(id) {
    try {
      const absolute = path.resolve(root, String(id))
      const relative = path.relative(root, absolute)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return ''
      // 分析必须读全文：旧实现只读前 128KB，后续页面被静默丢掉，越是长文档越容易误判。
      // 后续由 chunk + map-reduce 逐段处理，而不是在读取阶段截断。
      const text = await fs.readFile(absolute, 'utf8')
      // 元数据只给代码用，别让模型把它当正文
      return parseFrontmatter(String(text).replace(/\r\n?/g, '\n')).body
    } catch {
      return ''
    }
  }

  function analysisCachePath() {
    return path.join(DATA_DIR, 'cache', 'facts.json')
  }

  async function readAnalysisCache() {
    try {
      const parsed = JSON.parse(await fs.readFile(analysisCachePath(), 'utf8'))
      return { batches: (parsed && parsed.batches) || {} }
    } catch {
      return { batches: {} }
    }
  }

  async function writeAnalysisCache(cache) {
    try {
      await fs.mkdir(path.dirname(analysisCachePath()), { recursive: true })
      await fs.writeFile(analysisCachePath(), JSON.stringify(cache), 'utf8')
    } catch {
      /* 缓存写失败不影响主流程 */
    }
  }

  function buildFactsPrompt(groupName, batch) {
    return [
      '你在为一位 ERP / MES 落地负责人整理项目事实。下面是「' + groupName + '」目录中若干文件的原文摘句。',
      '只做一件事：抽取事实。不要评价，不要建议，不要改写原句。',
      '',
      '用 Markdown 输出五节，每节最多 5 条，每条不超过 60 字：',
      '**事件**：什么时候发生了什么事、得出什么结论',
      '**决策**：谁定了什么（没定的不要写）',
      '**未决**：什么事悬着、卡在谁那里',
      '**对象**：涉及的供应商、人名、系统',
      '**引证**：3 到 5 句最关键的原文原话，加引号，一字不改',
      '',
      '只写摘句里有的内容；某一节没有信息就写「无」。',
      '规则：按日期先后理解；同一事项后续已明确/已确认/已完成，就不再算「未决」，应写进事件或决策。',
      '每条尽量带上日期（如 12-16）。',
      '',
      batch.map((item) => '### ' + item.id + '\n' + item.snippet).join('\n\n'),
    ].join('\n')
  }

  // ===== 质量等级：成本/深度开关 =====
  // maxWindows 是每组（每个知识库一级目录）的窗口预算目标：知识库变大时窗口自动变宽，调用数有界（每篇文件至少 1 窗，故实际窗口数约等于预算 + 文件数级取整）。
  // 这样保证「快速」真便宜、「标准」平衡、「深入」才做全窗判断/反证/两轮修订。
  const QUALITY_PRESETS = {
    fast: { label: '快速', claimsPerWindow: 0, reviewRounds: 0, windowChars: 12000, maxWindows: 24 },
    standard: { label: '标准', claimsPerWindow: 4, reviewRounds: 1, windowChars: 12000, maxWindows: 240 },
    deep: { label: '深入', claimsPerWindow: 5, reviewRounds: 2, windowChars: 8000, maxWindows: 600 },
  }

  function pickQuality(value) {
    const key = String(value || '')
    return QUALITY_PRESETS[key] ? key : 'standard'
  }

  // 统一封装模型调用：空返回时自动降级重试一次（关闭思考 + 放大预算），
  // 避免"思考吃满 token、正文为 0"再次导致整条流水线失败。
  async function askModel(prompt, budget, effort) {
    const attempts = [
      { budget, effort },
      { budget: Math.round(budget * 1.4), effort: 'off' },
    ]
    for (const attempt of attempts) {
      const text = stripFence(await generateWithModel(prompt, attempt.budget, attempt.effort))
      if (text && text.trim()) return text.trim()
    }
    return ''
  }

  function buildQuestionPrompt(facts) {
    return [
      '你在做知识库尽职调查。下面是从笔记里抽出的关键事实（可能不全）。',
      '任务：只提出问题，不要回答。列出 6 个「这份材料本应能回答、但可能答不上来」的问题。',
      '要求：问题要具体到可以去找证据（出现专有名词、数字、人名、系统名），不要写"整体情况如何"这种空问题。',
      '每个问题再给 2-4 个用于检索的关键词（取自问题本身的实词）。',
      '',
      '只输出 JSON 数组，形如：',
      '[{"question":"...","keywords":["...","..."]}]',
      '',
      '事实：',
      facts.slice(0, 9000),
    ].join('\n')
  }

  function parseQuestions(text) {
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start < 0 || end <= start) return []
    try {
      const parsed = JSON.parse(text.slice(start, end + 1))
      if (!Array.isArray(parsed)) return []
      return parsed
        .filter((item) => item && typeof item.question === 'string')
        .map((item) => ({
          question: item.question.trim(),
          keywords: Array.isArray(item.keywords)
            ? item.keywords.map((k) => String(k).trim()).filter((k) => k.length >= 2).slice(0, 6)
            : [],
        }))
        .filter((item) => item.question && item.keywords.length > 0)
        .slice(0, 8)
    } catch {
      return []
    }
  }

  // 本地取证：纯字符串匹配，不消耗 token。这是"有没有依据"的唯一裁判。
  function gatherEvidence(facts, questions) {
    const sentences = facts
      .split(/[\n。；]/)
      .map((item) => item.trim())
      .filter((item) => item.length >= 6)
    return questions.map((item) => {
      const hits = []
      const matchedWords = new Set()
      for (const sentence of sentences) {
        const matched = item.keywords.filter((keyword) => sentence.indexOf(keyword) !== -1)
        if (matched.length === 0) continue
        matched.forEach((word) => matchedWords.add(word))
        if (hits.length < 4) hits.push({ sentence: sentence.slice(0, 140), matched })
        if (hits.length >= 4 && matchedWords.size >= 3) break
      }
      const strength = matchedWords.size >= 3 && hits.length >= 2 ? '有据' : matchedWords.size >= 2 ? '薄弱' : '无据'
      return { question: item.question, keywords: item.keywords, hits, strength }
    })
  }

  function evidenceTable(evidence) {
    if (!evidence.length) return '（无取证结果）'
    return evidence
      .map((item, index) => {
        const lines = [index + 1 + '. [' + item.strength + '] ' + item.question]
        if (item.hits.length === 0) {
          lines.push('   证据：无')
        } else {
          item.hits.forEach((hit) => lines.push('   证据：' + hit.sentence))
        }
        return lines.join('\n')
      })
      .join('\n')
  }

  function buildCritiquePrompt(draft, table) {
    return [
      '下面是一份知识库分析报告的初稿，以及本地的取证结果（有据/薄弱/无据是代码判定的，不是猜的）。',
      '任务：只做批判，不要重写报告。',
      '1) 指出最站不住的 3 条结论，说明它为什么站不住（证据薄弱？无证据？逻辑跳跃？）',
      '2) 指出初稿里有没有把「推测」写成「事实」的地方，逐条列出原句。',
      '3) 指出初稿漏掉的、取证结果已暴露的关键缺口。',
      '不要客套，不要总结，直接列。',
      '',
      '取证结果：',
      table,
      '',
      '初稿：',
      draft.slice(0, 6000),
    ].join('\n')
  }

  function buildRevisePrompt(draft, table, critique) {
    return [
      '你在修订一份知识库分析报告。必须回应每一条批判意见。',
      '硬性要求：',
      '· 每条判断后面标注证据等级：【有据】【薄弱】【无据】',
      '· 只保留能被证据支撑的判断；无据的内容要么删除，要么明确写成「推测」',
      '· 不复述材料内容，只写判断、依据、建议',
      '· 结构固定：一句话判断 / 三个关键判断 / 最大风险 / 下一步 / 信息缺口',
      '· 全文不超过 1400 字，用 Markdown',
      '',
      '取证结果：',
      table,
      '',
      '批判意见：',
      critique.slice(0, 4000),
      '',
      '初稿：',
      draft.slice(0, 6000),
    ].join('\n')
  }

  function normSentence(text) {
    return String(text || '').replace(/\s+/g, ' ').trim()
  }

  // 用二元字串做重叠度，避免中文分词依赖，够用来挑候选句
  function shingles(text, size) {
    const clean = String(text || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
    const out = new Set()
    for (let i = 0; i + size <= clean.length; i += 1) out.add(clean.slice(i, i + size))
    return out
  }

  function pickCandidates(claim, sentences, limit) {
    const target = shingles(claim, 2)
    const scored = []
    for (const sentence of sentences) {
      const bag = shingles(sentence, 2)
      let hit = 0
      for (const item of target) if (bag.has(item)) hit += 1
      if (hit >= 3) scored.push({ sentence, hit })
    }
    scored.sort((a, b) => b.hit - a.hit)
    return scored.slice(0, limit || 3).map((item) => item.sentence)
  }

  function buildSentences(facts) {
    return facts
      .split(/[\n。；]/)
      .map((item) => item.trim())
      .filter((item) => item.length >= 8)
  }

  // 把初稿拆成「原子判断」：一条只讲一件事，才谈得上逐条核验
  async function extractClaims(draft) {
    const text = await askModel(
      [
        '把下面的分析拆成「原子判断」，每条只表达一个可被证伪的结论。',
        '要求：',
        '· 每条不超过 35 字',
        '· 只留实质判断，删掉建议、过渡句、客套话',
        '· 最多 8 条',
        '· 只输出 JSON 数组：["判断1","判断2"]',
        '',
        draft.slice(0, 4000),
      ].join('\n'),
      1200,
      'off',
    )
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start < 0 || end <= start) return []
    try {
      const parsed = JSON.parse(text.slice(start, end + 1))
      if (!Array.isArray(parsed)) return []
      return parsed
        .map((item) => String(item).trim())
        .filter((item) => item.length >= 6)
        .slice(0, 8)
    } catch {
      return []
    }
  }

  // 逐条判定：支持 / 反驳 / 无关。宁可判无关，也不凑成有据。
  // v3：判断可能来自多个窗口，数量不再固定 8 条，因此按 6 条一批分批核验，不再截 JSON 字符串。
  async function judgeEvidence(claims, sentences) {
    const items = claims.map((claim, index) => ({
      id: index + 1,
      claim,
      candidates: pickCandidates(claim, sentences, 4),
    }))
    const verdicts = new Map()
    for (const batch of chunkList(items, 6)) {
      const payload = batch.map((item) => ({ id: item.id, claim: item.claim, candidates: item.candidates }))
      const text = await askModel(
        [
          '你在核验判断是否有原文依据。对每条判断，只根据给出的候选原文句判定：',
          '· 支持：候选句能直接支撑该判断',
          '· 反驳：候选句与判断矛盾',
          '· 无关：只是出现了相同的词，不能支撑',
          '宁可判「无关」，也不要凑成「支持」。不要用你自己的知识补全。',
          '',
          '只输出 JSON 数组：',
          '[{"id":1,"verdict":"支持|反驳|无关","quote":"支撑或反驳它的原句；无关则留空"}]',
          '',
          JSON.stringify(payload, null, 1),
        ].join('\n'),
        2200,
        'off',
      )
      const parsed = parseJsonArray(text)
      for (const entry of parsed) {
        const id = Number(entry && entry.id)
        const verdict = String((entry && entry.verdict) || '')
        if (!id || !['支持', '反驳', '无关'].includes(verdict)) continue
        verdicts.set(id, { verdict, quote: normSentence(entry.quote || '') })
      }
    }

    return items.map((item) => {
      const hit = verdicts.get(item.id) || { verdict: '无关', quote: '' }
      // 没有候选句 = 材料里根本没提；有候选却不支持 = 词面重复的无关。
      // 这两种对读者意义完全不同，必须分开。
      const verdict = hit.verdict === '无关' && item.candidates.length === 0 ? '未提及' : hit.verdict
      const quote = verdict === '无关' || verdict === '未提及' ? '' : (hit.quote || item.candidates[0] || '')
      return {
        id: 'E' + item.id,
        claim: item.claim,
        verdict,
        quote: String(quote).slice(0, 160),
      }
    })
  }

  function evidenceBrief(evidence) {
    if (!evidence.length) return '（本轮没有取得证据，所有判断都必须标注【无据】）'
    return evidence
      .map((item) => item.id + '｜' + item.claim + '｜' + item.verdict + (item.quote ? '｜' + item.quote : ''))
      .join('\n')
  }

  function evidenceAppendix(evidence) {
    if (!evidence.length) return ''
    const lines = [
      '',
      '## 取证清单',
      '',
      '> 等级由「判断 ↔ 原文句」逐条核对得出，可回溯；「无关」表示只是词面重复。',
      '',
      '| 编号 | 判断 | 等级 | 原文依据 |',
      '| --- | --- | --- | --- |',
    ]
    for (const item of evidence) {
      const quote = item.quote ? item.quote.replace(/\|/g, '｜') : '—'
      lines.push(
        '| ' + item.id + ' | ' + item.claim.replace(/\|/g, '｜') + ' | ' + item.verdict + ' | ' + quote + ' |',
      )
    }
    return lines.join('\n')
  }

  // 正文引用了「未提及/无关」的编号，等于拿废证据支撑判断。
  // 生成后统一清洗：可用编号保留，其余替换成【无据】。
  // 解析文件头部的 YAML 元数据（只支持 key: value 与 [a, b] 这种简单形式）
  // 手写 YAML 解析：覆盖我们在笔记里实际会写的用法——
  // key: value / 行内数组 [a, b] / 块列表(- item) / 块标量(| 与 >) / 嵌套一层 / 引号与行内注释
  function parseFrontmatter(text) {
    const source = String(text || '').replace(/\r\n?/g, '\n')
    if (!source.startsWith('---')) return { data: {}, body: source, has: false }
    const end = source.indexOf('\n---', 3)
    if (end < 0) return { data: {}, body: source, has: false }
    const raw = source.slice(3, end)
    const body = source.slice(end + 4).replace(/^\n+/, '')

    const lines = raw.split('\n')
    const data = {}

    const unquote = (value) => {
      let v = String(value == null ? '' : value).trim()
      if (v.length >= 2) {
        const first = v[0]
        const last = v[v.length - 1]
        if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
          v = v.slice(1, -1)
          v = v.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
        }
      }
      return v
    }

    // 只在引号之外把 “ #注释” 去掉
    const stripComment = (value) => {
      const s = String(value == null ? '' : value)
      let quote = ''
      for (let k = 0; k < s.length; k += 1) {
        const ch = s[k]
        if (quote) {
          if (ch === quote) quote = ''
          continue
        }
        if (ch === '"' || ch === "'") {
          quote = ch
          continue
        }
        if (ch === '#' && (k === 0 || /\s/.test(s[k - 1]))) return s.slice(0, k).trim()
      }
      return s.trim()
    }

    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim() || /^\s*#/.test(line)) {
        i += 1
        continue
      }
      const kv = /^([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5-]*)\s*:\s*(.*)$/.exec(line)
      if (!kv) {
        i += 1
        continue
      }
      const key = kv[1]
      const rest = stripComment(kv[2])
      i += 1

      // 块标量：| 保留换行，> 折叠成空格
      if (/^[|>][+-]?$/.test(rest)) {
        const fold = rest.startsWith('>')
        const collected = []
        while (i < lines.length && (lines[i].trim() === '' || /^\s{2,}/.test(lines[i]))) {
          collected.push(lines[i].replace(/^ {1,4}/, ''))
          i += 1
        }
        data[key] = collected.join(fold ? ' ' : '\n').trim()
        continue
      }

      // 空值：可能是块列表，也可能是一层嵌套
      if (rest === '') {
        const items = []
        while (i < lines.length && /^\s*-\s+/.test(lines[i])) {
          items.push(unquote(stripComment(lines[i].replace(/^\s*-\s+/, ''))))
          i += 1
        }
        if (items.length > 0) {
          data[key] = items
          continue
        }
        const nested = {}
        let hasNested = false
        while (i < lines.length && /^\s{2,}\S/.test(lines[i])) {
          const sub = /^\s+([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5-]*)\s*:\s*(.*)$/.exec(lines[i])
          if (sub) {
            nested[sub[1]] = unquote(stripComment(sub[2]))
            hasNested = true
          }
          i += 1
        }
        data[key] = hasNested ? nested : ''
        continue
      }

      // 行内数组
      if (rest.startsWith('[') && rest.endsWith(']')) {
        data[key] = rest
          .slice(1, -1)
          .split(',')
          .map((item) => unquote(item))
          .filter((item) => item.length > 0)
        continue
      }

      data[key] = unquote(rest)
    }
    return { data, body, has: true }
  }

  async function readRawHead(id, limit) {
    try {
      const absolute = path.resolve(root, String(id))
      const relative = path.relative(root, absolute)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return ''
      const text = await fs.readFile(absolute, 'utf8')
      return String(text).replace(/\r\n?/g, '\n').slice(0, limit || 800)
    } catch {
      return ''
    }
  }

  // 本地 JSON 抢救：模型输出常见的三类问题——中文引号、尾逗号、前后夹解释文字。
  // 先本地修，修不好再考虑重试，省一次模型调用。
  function parseJsonArray(raw) {
    let text = stripFence(String(raw || ''))
    if (!text) return []
    text = text
      .replace(/[\u201c\u201d\u2018\u2019]/g, '"')
      .replace(/,\s*([}\]])/g, '$1')
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start >= 0 && end > start) {
      const slice = text.slice(start, end + 1)
      try {
        const parsed = JSON.parse(slice)
        if (Array.isArray(parsed)) return parsed
      } catch {
        /* 落到逐个对象抢救 */
      }
      // 逐个对象抢救：{...} 里不含嵌套时足够用
      const rescued = []
      const objectRe = /\{[^{}]*\}/g
      let match = objectRe.exec(slice)
      while (match) {
        try {
          rescued.push(JSON.parse(match[0]))
        } catch {
          /* 这个对象坏了就跳过 */
        }
        match = objectRe.exec(slice)
      }
      if (rescued.length > 0) return rescued
    }
    return []
  }

  function sanitizeCitations(text, usableIds) {
    return String(text || '').replace(/\[(E\d+)\]/g, (match, id) => (usableIds.has(id) ? match : '【无据】'))
  }

  function sectionPrompt(title, rules, facts, brief) {
    return [
      '你在写知识库诊断报告的一个小节：「' + title + '」。',
      '只输出这一节正文（Markdown），不要写小节标题，不要写其他小节。',
      '证据引用写成 [E1]；没有证据支撑的内容必须紧跟【无据】。',
      '禁止：复述材料原文、写"不应归因为…""不作排除性判断"这类答辩语、写空泛套话。',
      rules,
      '',
      '可用证据：',
      brief,
      '',
      '材料要点：',
      facts.slice(0, 7000),
    ].join('\n')
  }

  function buildTodoBlock(todos) {
    const list = Array.isArray(todos) ? todos : []
    if (list.length === 0) return ''
    const open = list.filter((item) => item.status === 'open')
    const done = list.filter((item) => item.status === 'done')
    const cancelled = list.filter((item) => item.status === 'cancelled')
    const cleanTitle = (item) =>
      String(item.title || '')
        .replace(/^#T-\d+\s*/, '')
        .replace(/\[源\s*\d{4}-\d{2}-\d{2}\]\s*/g, '')
        .replace(/^\[源[^\]]*\]\s*/, '')
        .trim()

    const ageOf = (item) => {
      let from = ''
      // 待办池条目的真实起始日写在 [源 YYYY-MM-DD] 里，它比文件日期权威
      const source = /\[源\s*(\d{4})-(\d{2})-(\d{2})\]/.exec(String(item.title || ''))
      if (source) from = source[1] + '-' + source[2] + '-' + source[3]
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) from = String(item.date || '')
      let byDate = 0
      if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
        const diff = Math.round((new Date(todayDate()) - new Date(from)) / 86400000)
        byDate = Number.isFinite(diff) && diff > 0 ? diff : 0
      }
      return Math.max(item.ageDays || 0, byDate)
    }

    const sorted = open
      .map((item) => ({ ...item, displayTitle: cleanTitle(item), age: ageOf(item) }))
      .sort((left, right) => right.age - left.age)
    const high = open.filter((item) => String(item.priority || '').indexOf('高') !== -1)
    const overdue = open.filter((item) => item.overdue)

    const lines = ['', '## 待办现状', '', '> 由代码从待办池统计，未经模型推断。', '']
    lines.push('- 未完成 **' + open.length + '** 条，已完成 ' + done.length + ' 条，已取消 ' + cancelled.length + ' 条')
    if (sorted.length > 0) {
      const oldest = sorted[0]
      lines.push('- 最久滞留 **' + oldest.age + ' 天**：' + oldest.displayTitle.slice(0, 40))
    }
    if (high.length > 0) lines.push('- 高优先级 **' + high.length + '** 条')
    if (overdue.length > 0) lines.push('- 已逾期 **' + overdue.length + '** 条')

    if (sorted.length > 0) {
      lines.push('', '| 待办 | 滞留 | 优先级 | 截止 |', '| --- | --- | --- | --- |')
      for (const item of sorted.slice(0, 8)) {
        const title = String(item.displayTitle || '').slice(0, 30).replace(/\|/g, '｜')
        lines.push(
          '| ' +
            title +
            ' | ' +
            item.age +
            ' 天 | ' +
            (item.priority || '—') +
            ' | ' +
            (item.dueDate || '—') +
            ' |',
        )
      }
    }
    return lines.join('\n')
  }

  function buildStructureBlock(metaList) {
    if (!metaList || metaList.length === 0) return ''
    const lines = ['', '## 结构视图', '', '> 以下表格由代码从文件元数据直接生成，未经模型推断。', '']

    const parties = new Map()
    for (const item of metaList) {
      for (const party of item.party || []) {
        if (!parties.has(party)) parties.set(party, new Map())
        const row = parties.get(party)
        const key = item.type || '未分类'
        row.set(key, (row.get(key) || 0) + 1)
      }
    }
    if (parties.size > 0) {
      lines.push('**相关方覆盖**（材料类型分布）', '', '| 相关方 | 类型分布 | 合计 |', '| --- | --- | --- |')
      for (const [party, row] of parties) {
        const total = Array.from(row.values()).reduce((sum, value) => sum + value, 0)
        const detail = Array.from(row.entries())
          .map(([type, count]) => type + ' ' + count)
          .join('，')
        lines.push('| ' + party + ' | ' + detail + ' | ' + total + ' |')
      }
      lines.push('')
    }

    const dated = metaList
      .filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(String(item.date || '')))
      .sort((left, right) => String(left.date).localeCompare(String(right.date)))
    if (dated.length > 0) {
      lines.push('**时间线**（按元数据日期排序，取最近 14 条）', '', '| 日期 | 类型 | 文件 | 相关方 |', '| --- | --- | --- | --- |')
      for (const item of dated.slice(-14)) {
        lines.push(
          '| ' + item.date + ' | ' + (item.type || '') + ' | ' + item.id + ' | ' + (item.party || []).join('、') + ' |',
        )
      }
      lines.push('')
    }
    return lines.join('\n')
  }

  // 直接从事实抽原子判断（不再先写整篇初稿，省一次 4000 token 调用）
  async function extractClaimsFromFacts(enriched, maxClaims) {
    const cap = Math.max(1, Math.min(8, Number(maxClaims) || 8))
    const text = await askModel(
      [
        '下面是知识库的一段结构化清单与事实摘要（这是全文的其中一个窗口，不是全部）。',
        '任务：只基于本窗口，提炼最多 ' + cap + ' 条「原子判断」，每条只表达一个可被证伪的结论。',
        '要求：',
        '· 每条不超过 35 字',
        '· 必须是判断（有方向、有后果），不是事实复述；优先保留会影响决策的结论',
        '· 覆盖不同方面，不要多条说同一件事',
        '· 只输出 JSON 数组：[{"claim":"判断","counter":"最可能推翻它的材料方向，若无写空串"}]',
        '· 以最新记录为准：同一事项前后矛盾时按日期较新的写；早期疑问若后续已明确/已完成，不得再当作未决问题',
        '',
        enriched,
      ].join('\n'),
      1800,
      'off',
    )
    const normalize = (parsed) =>
      (Array.isArray(parsed) ? parsed : [])
        .map((item) => ({
          claim: String((item && item.claim) || '').trim(),
          counter: String((item && item.counter) || '').trim(),
        }))
        .filter((item) => item.claim.length >= 6)
        .slice(0, cap)

    // 先做本地清洗：引号、尾逗号、夹带解释文字都能救回来
    const first = normalize(parseJsonArray(text))
    if (first.length > 0) return first

    // 仍然解析不出：用最严格的指令重试一次（比重放 token 预算更有意义）
    const retry = await askModel(
      [
        '只输出一个 JSON 数组，不要解释、不要代码围栏。',
        '格式严格为：[{"claim":"判断","counter":"可能推翻它的方向"}]',
        '无法生成时输出 []。',
        '',
        enriched,
      ].join('\n'),
      1600,
      'off',
    )
    return normalize(parseJsonArray(retry)).slice(0, cap)
  }

  function normalizeBlockText(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\*\*/g, '')
      .replace(/[*`]/g, '')
      .replace(/^[ \t]*#{1,6}[ \t]*/gm, '')
      .replace(/^[ \t]*>[ \t]?/gm, '')
  }

  function parseJudgmentBlock(text) {
    const source = normalizeBlockText(text)
    const oneRaw = /(?:一句话(?:判断)?|结论)[:：][ \t]*(.+)/.exec(source)
    const one = oneRaw ? oneRaw[1].trim() : ''

    const items = []
    for (const rawLine of source.split('\n')) {
      const line = rawLine
        .trim()
        .replace(/^[-*][ \t]*/, '')
        .replace(/^\d+[.、)）][ \t]*/, '')
      if (!line) continue
      const hit = /^判断\s*\d?[ \t]*[:：][ \t]*(.+)$/.exec(line)
      if (hit) {
        const value = hit[1].trim()
        if (value.length >= 4) items.push(value)
        continue
      }
      // 兜底：带证据标记的短行也算一条判断（但排除「一句话」那一行）
      if (
        /\[E\d+\]|【待核】/.test(line) &&
        !/^(一句话|结论|总判断)/.test(line) &&
        line.length >= 8 &&
        line.length <= 120
      ) {
        items.push(line)
      }
    }

    // 一句话兜底：取第一条带证据或最短的完整句
    let oneValue = one
    if (!oneValue) {
      const firstSentence = source
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.length >= 10 && !/^判断|^下一步|^风险/.test(line))
      oneValue = firstSentence ? firstSentence.slice(0, 120) : ''
    }
    return { one: oneValue, items: items.slice(0, 4) }
  }

  function parseRiskBlock(text) {
    const source = normalizeBlockText(text)
    const lines = source.split('\n')

    const next = []
    let riskLines = []
    let inNext = false
    for (const rawLine of lines) {
      const line = rawLine.trim().replace(/^[-*][ \t]*/, '')
      if (!line) continue
      const nextHit = /^下一步\s*\d?[ \t]*[:：][ \t]*(.+)$/.exec(line)
      if (nextHit) {
        inNext = true
        if (nextHit[1].trim().length >= 4) next.push(nextHit[1].trim())
        continue
      }
      if (/^\[P\d\]/.test(line)) {
        inNext = true
        next.push(line)
        continue
      }
      const riskHit = /^(?:最大)?风险[:：][ \t]*(.*)$/.exec(line)
      if (riskHit) {
        inNext = false
        if (riskHit[1].trim()) riskLines.push(riskHit[1].trim())
        continue
      }
      if (inNext) continue
      if (riskLines.length > 0) riskLines.push(line)
    }

    if (riskLines.length === 0) {
      // 兜底：没有任何 下一步 之前的正文当风险
      const beforeNext = source.split(/下一步|\[P\d\]/)[0]
      const cleaned = beforeNext
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !/^(?:最大)?风险[:：]?$/.test(line))
        .join(' ')
        .trim()
      if (cleaned) riskLines = [cleaned.slice(0, 500)]
    }

    return {
      risk: riskLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600),
      next: next.slice(0, 6),
    }
  }

  function parseGaps(text) {
    const source = normalizeBlockText(text)
    const start = source.indexOf('[')
    const end = source.lastIndexOf(']')
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(source.slice(start, end + 1))
        if (Array.isArray(parsed)) {
          return parsed
            .map((item) => ({
              gap: String((item && item.gap) || '').trim(),
              impact: String((item && item.impact) || '').trim(),
            }))
            .filter((item) => item.gap)
            .slice(0, 6)
        }
      } catch {
        /* 落到兜底 */
      }
    }
    // 兜底：把"每行一条"的纯文本按 ｜ 或 ：切开
    const lines = source
      .split('\n')
      .map((line) => line.trim().replace(/^[-*][ \t]*/, '').replace(/^\d+[.、)）][ \t]*/, ''))
      .filter((line) => line.length >= 4)
    return lines
      .slice(0, 6)
      .map((line) => {
        const parts = line.split(/[｜|:：]/)
        return { gap: (parts[0] || '').trim(), impact: (parts[1] || '').trim() }
      })
      .filter((item) => item.gap)
  }

  // 专门找反证：现有判定只会给「支持/无关」，反驳需要单独检索。
  // v3：把全部事实按窗口逐个查反证（旧版只看 factsText.slice(0,8000)），避免只看到开头材料。
  async function searchCounterEvidence(claims, factsText) {
    if (!claims || claims.length === 0) return []
    const windows = splitIntoWindows(factsText, 9000)
    const found = []
    for (const windowText of windows) {
      const text = await askModel(
        [
          '下面是若干判断，以及知识库一个窗口的关键句摘录。',
          '任务：只找「反证」——摘录里与判断矛盾、或明显削弱它的原句。',
          '要求：必须逐字引用摘录中的原句（可截断），不要改写，不要推断；找不到就返回空数组。',
          '只有「判断说 A、原句说非 A」才算反证。只是补充细节、时间、条件、后果的，一律不算。',
          '每条必须写出 why（为什么构成矛盾，≤20 字）。写不出明确矛盾理由的，不要输出这一条。',
          '只输出 JSON：[{"claim":"判断原文","quote":"摘录中的原句","why":"矛盾理由"}]',
          '',
          '判断：',
          claims.map((item, index) => index + 1 + '. ' + item.claim).join('\n'),
          '',
          '摘录：',
          windowText,
        ].join('\n'),
        1800,
        'off',
      )
      const parsed = parseJsonArray(text)
      for (const item of parsed) {
        const claim = String((item && item.claim) || '').trim()
        const quote = String((item && item.quote) || '').trim()
        const why = String((item && item.why) || '').trim()
        if (claim.length < 4 || quote.length < 8) continue
        if (!/矛盾|相反|冲突|否定|推翻|不成立|不符|不一致|并非|而不是/.test(why)) continue
        found.push({ claim, quote: quote.slice(0, 160), why })
      }
    }
    const seen = new Set()
    const unique = []
    for (const item of found) {
      const key = item.claim + '|' + item.quote
      if (seen.has(key)) continue
      seen.add(key)
      unique.push(item)
    }
    return unique.slice(0, 30)
  }

  async function synthesize(joined, info) {
    const quality = info.quality
    const progress = typeof info.onProgress === 'function' ? info.onProgress : () => {}
    const spineBlock = info.spine ? '## 项目主轴（已定口径，优先于日志里的历史疑问）\n' + info.spine : ''
    const enriched = [spineBlock, info.digest || '', joined].filter(Boolean).join('\n\n')

    // 0) 多轮归纳：先把全文事实压缩成「全局简报」，保证后续综合看到的是全部材料，而不是头部 slice。
    let briefing = enriched
    let reduceRound = 0
    while (briefing.length > 16000 && reduceRound < 3) {
      const parts = splitIntoWindows(briefing, 9000)
      if (parts.length <= 1) break
      reduceRound += 1
      progress('多轮归纳 ' + reduceRound + '：' + parts.length + ' 段')
      const notes = []
      for (let index = 0; index < parts.length; index += 1) {
        const note = await askModel(
          [
            '你在做知识库分析的多轮归纳。下面是长篇事实摘录的第 ' + (index + 1) + '/' + parts.length + ' 段。',
            '任务：把这一个窗口压缩成可进入下一轮的要点。',
            '要求：',
            '· 只保留对判断有用的事实：日期、数字、金额、人名、系统名、合同名、已确认/未确认状态、未决事项。',
            '· 保留原始措辞中的关键限定（例如「大概率」「待确认」不要硬写成已确定）。',
            '· 同一事项前后矛盾时，以日期较新的为准；旧疑问若新记录已确认/已完成，写最终状态并注明。',
            '· 不要评价、不要建议、不要新增事实；每条尽量带上日期。',
            '· 用 300–600 字（最多 20 条）的简洁 Markdown 要点输出。',
            '',
            parts[index],
          ].join('\n'),
          1400,
          'off',
        )
        if (note) notes.push(note)
      }
      if (notes.length === 0) break
      briefing = notes.join('\n\n')
    }

    if (quality === 'fast') {
      const quick = await askModel(
        buildDiagnosisPrompt(briefing, {
          fileCount: info.fileCount,
          groupCount: info.groupCount,
        }),
        4000,
        'low',
      )
      if (!quick || quick.length < 200) throw new Error('empty-analysis')
      return { analysis: quick, evidence: [], listed: [], citedCount: 0, critiques: [], rounds: 1, quality }
    }

    // 1) 原子判断：对 enriched 的每一个窗口都提炼，而不是只看前 9000/10000 字。
    progress('拆解全局判断')
    // 标准模式在「覆盖全部材料的简报」上判断，节省调用；深入模式才逐个 enriched 窗口上判断。
    const claimSource = quality === 'deep' ? enriched : briefing
    const claimWindows = splitIntoWindows(claimSource, 9000)
    const allClaims = []
    const perWindow = QUALITY_PRESETS[quality].claimsPerWindow || 4
    for (let index = 0; index < claimWindows.length; index += 1) {
      progress('提炼判断 ' + (index + 1) + '/' + claimWindows.length)
      const claims = await extractClaimsFromFacts(claimWindows[index], perWindow)
      for (const item of claims) allClaims.push(item)
    }
    const normalizeClaim = (text) =>
      String(text || '').replace(/\s+/g, '').replace(/[，。、；：！？,.!?;:「」“”"'（）()\-—]/g, '').toLowerCase()
    const seenClaims = new Set()
    const claims = []
    for (const item of allClaims) {
      const key = normalizeClaim(item.claim)
      if (!key || seenClaims.has(key)) continue
      seenClaims.add(key)
      claims.push(item)
    }

    // 2) 证据核验：本地从全部事实中为每条判断挑候选，再分批让模型判「支持/反驳/无关」。
    const sentences = buildSentences(enriched)
    const evidence = claims.length ? await judgeEvidence(claims.map((item) => item.claim), sentences) : []

    // 3) 反证专查：遍历全部事实窗口；命中后并入证据表。
    if (claims.length > 0) progress('逐窗寻找反证')
    const counterFound = claims.length ? await searchCounterEvidence(claims, joined) : []
    for (const item of counterFound) {
      if (evidence.some((entry) => entry.verdict === '反驳' && entry.claim === item.claim)) continue
      evidence.push({
        id: 'E' + (evidence.length + 1),
        claim: item.claim,
        verdict: '反驳',
        quote: item.quote.slice(0, 160),
      })
    }
    const usable = evidence.filter((item) => item.verdict === '支持' || item.verdict === '反驳')
    const usableIds = new Set(usable.map((item) => item.id))
    const bannedIds = evidence.filter((item) => !usableIds.has(item.id)).map((item) => item.id)
    const brief =
      evidenceBrief(usable) +
      (bannedIds.length ? '\n禁止引用（材料未提及或无关）：' + bannedIds.join('、') : '')
    const counters = claims.filter((item) => item.counter).map((item) => '· ' + item.claim + ' → 可能被 ' + item.counter + ' 推翻')

    // 4) 分节成稿：使用经过多轮归纳的全量简报和全部可用证据，不截 enriched。
    const judgmentRaw = await askModel(
      [
        '写报告的前两节，严格按下面的行格式输出，不要写标题、不要额外解释：',
        '一句话：<≤60 字的陈述句结论，给出方向性判断>｜[E#]（必须有证据编号；确实无证据则标【无据】）',
        '判断1：<≤45 字>｜[E#]',
        '判断2：<≤45 字>｜[E#]',
        '判断3：<≤45 字>｜[E#] 或【待核】',
        '硬性要求：至少 2 条必须带 [E#]；每条必须含"意味着/将导致/因此"这类后果表述；不许与"一句话"重复。',
        '时间规则：最新记录优先；早期疑问若后续已明确/已完成，按最新结论写，不得再写成「是否」或列为风险。',
        '只能使用下面给出的证据编号；不要编造新证据。',
        '',
        '可用证据：',
        brief,
        '',
        '全局简报（已覆盖全部材料）：',
        briefing,
      ].join('\n'),
      1600,
      'low',
    )

    const riskRaw = await askModel(
      [
        '写报告的后两节，严格按下面的行格式输出，不要写标题：',
        '风险：<2-3 句：最可能翻车的单点 + 触发条件 + 后果>',
        '下一步1：[P0] <动作>｜<谁>｜<何时>｜[E#]',
        '下一步2：[P0] ...',
        '下一步3：[P1] ...',
        '硬性要求：下一步最多 5 条，必须有人和时间；只有证据等级为「反驳」的条目才允许写【反驳】二字。',
        '时间规则：日志写明已完成/已确认的事项，不得写进「下一步」或列为风险，只能写「待跟进」。',
        '只能使用下面给出的证据编号；不要编造新证据。',
        '',
        '可能的反证方向（如成立则风险更高）：',
        counters.length ? counters.join('\n') : '（无）',
        '',
        '可用证据：',
        brief,
        '',
        '全局简报（已覆盖全部材料）：',
        briefing,
      ].join('\n'),
      1600,
      'low',
    )

    const gapRaw = await askModel(
      [
        '列出材料里没有、但会影响决策的关键事实。',
        '只输出 JSON 数组，每项两个字段：gap（≤18 字的名词短语）、impact（≤14 字，说明影响哪个判断）。',
        '禁止写"如果…则…"的推论；缺口必须是"缺一份材料/缺一个数字/缺一次确认"这种可补的东西。',
        '3 到 6 条。',
        '不要列出日志里已明确或已完成的事项。',
        '',
        '可用证据：',
        brief,
        '',
        '全局简报（已覆盖全部材料）：',
        briefing,
      ].join('\n'),
      1200,
      'off',
    )

    const judgment = parseJudgmentBlock(judgmentRaw)
    const risk = parseRiskBlock(riskRaw)
    const gaps = parseGaps(gapRaw)

    const bodyParts = []
    bodyParts.push('## 一句话判断', '', judgment.one || judgmentRaw.trim().slice(0, 200) || '（未能生成）')
    bodyParts.push('')
    bodyParts.push('## 关键判断', '')
    if (judgment.items.length > 0) {
      for (const item of judgment.items) bodyParts.push('- ' + item)
    } else {
      bodyParts.push(judgmentRaw.trim().slice(0, 800) || '（未能生成）')
    }
    bodyParts.push('')
    bodyParts.push('## 最大风险', '', risk.risk || '（未能生成）')
    bodyParts.push('')
    bodyParts.push('## 下一步', '')
    if (risk.next.length > 0) {
      for (const item of risk.next) bodyParts.push('- ' + item)
    } else {
      bodyParts.push('（未能生成）')
    }
    bodyParts.push('')
    bodyParts.push('## 信息缺口', '')
    if (gaps.length > 0) {
      for (const item of gaps) bodyParts.push('- ' + item.gap + '｜影响：' + (item.impact || '未说明'))
    } else {
      bodyParts.push('（未能生成）')
    }

    let finalAssembled = sanitizeCitations(bodyParts.join('\n'), usableIds)
    const critiques = []
    // 5) 自检与修订：UI 说的「质询 + 取证 + 批判 + 修订」真的执行；深入模式多一轮。
    const reviewRounds = QUALITY_PRESETS[quality].reviewRounds || 1
    for (let round = 0; round < reviewRounds; round += 1) {
      progress('自检与修订 ' + (round + 1) + '/' + reviewRounds)
      const critique = await askModel(
        [
          '你是独立审稿人。请审阅一份知识库分析报告的草稿。只做批判性检查，不改写，不新增事实。',
          '逐项检查：',
          '1) 是否有结论超出了可用证据能支持的范围；',
          '2) 是否引用了不存在的证据编号；',
          '3) 是否与较新的记录矛盾，或把已完成/已确认事项写成未完成/待确认；',
          '4) 是否遗漏了全局简报里的重大事项；',
          '5) 是否有应该降级为「推测/待核」的断言。',
          '只列真正需要修改的问题，用 Markdown 编号列表，每条给原句或位置 + 修改建议。没有实质问题时只写「无实质问题」。',
          '',
          '可用证据（只允许这些编号）：',
          brief,
          '',
          '全局简报（用于核对覆盖）：',
          briefing,
          '',
          '报告草稿：',
          finalAssembled,
        ].join('\n'),
        1800,
        'low',
      )
      if (!critique || /^无实质问题[。.]?$/m.test(critique.trim())) continue
      const revised = stripFence(
        await askModel(
          [
            '你在修订一份知识库分析报告。必须回应每一条审稿意见，但不要新增没有出处的结论。',
            '硬性要求：',
            '· 保留五个二级小节，标题不变：## 一句话判断 / ## 关键判断 / ## 最大风险 / ## 下一步 / ## 信息缺口',
            '· 保留 [E#] 引用，只能引用「可用证据」中的编号；无证据的内容标【无据】或【待核】',
            '· 不要输出其他小节、解释或前言；用 Markdown 输出修订后的完整报告正文（不要 H1）',
            '· 不要因为修订而把已完成/已确认的事项写成未完成；以最新记录为准',
            '',
            '可用证据：',
            brief,
            '',
            '审稿意见：',
            critique,
            '',
            '报告草稿：',
            finalAssembled,
          ].join('\n'),
          3500,
          'low',
        ),
      )
      if (!revised) continue
      const cleaned = sanitizeCitations(revised, usableIds)
      const heads = ['## 一句话判断', '## 关键判断', '## 最大风险', '## 下一步', '## 信息缺口']
      if (heads.every((head) => cleaned.includes(head))) {
        finalAssembled = cleaned
        critiques.push(critique)
      }
    }

    // 6) 只把正文真正引用到的证据放进清单。
    const usedIds = new Set()
    const tags = finalAssembled.match(/\[E\d+\]/g) || []
    for (const tag of tags) usedIds.add(tag.slice(1, -1))
    const listed = evidence.filter((item) => usedIds.has(item.id))
    return {
      analysis: finalAssembled + '\n' + evidenceAppendix(listed.length > 0 ? listed : usable),
      evidence,
      listed,
      citedCount: listed.length,
      claimsCount: claims.length,
      critiques,
      rounds: 1,
      quality,
    }
  }

  function buildDiagnosisPrompt(facts, meta) {
    return [
      '你是这位负责人的参谋。他的处境：新入职的制造企业 ERP / MES 落地负责人，向老板娘汇报，',
      '公司没有 IT 团队，供应商尚未签合同，旧 MES 数据混乱。',
      '',
      '任务：基于下面的事实清单做判断。不是写报告，是帮他在周一早会上说清三件事。',
      '',
      '硬性要求：',
      '1. 禁止复述事实。「完成了 X 调研」「推进了 Y」这类句子一律不要出现。',
      '2. 禁止空话。「加强 / 重视 / 推进 / 持续跟进 / 提升效率 / 统筹协调」一律不要出现。',
      '3. 每条结论必须有依据：引用事实清单里的具体事，或明确标注「推测」。',
      '4. 只写判断，不写过程。全文不超过 1200 字。',
      '5. 时间与状态：先按日期通读；较新的记录覆盖较早的说法。早期疑问若后续已明确/已确认/已完成，必须按最新状态写，不得再写成「是否」或列入风险。日志写明「已经/完成/已确认」的事项，不得再列为待办或建议。',
      '',
      '输出结构，严格按此（Markdown，不要一级标题）：',
      '## 一句话判断',
      '（一句话指出现在真正的瓶颈是什么。要具体，不要「需要统筹」这种）',
      '',
      '## 三个关键判断',
      '每个判断写三行：**结论** / **依据**（引具体事实）/ **不改会怎样**',
      '',
      '## 最大风险',
      '只写一个。要说清：什么时候会爆、爆的时候是什么状态。',
      '',
      '## 下一步',
      '3 条，按执行顺序。每条写：做什么 / 为什么先做这个 / 什么时候能看到结果。',
      '要具体到「要哪份文件、找谁、谈什么条款」，不要写「与供应商沟通」。',
      '',
      '## 信息缺口',
      '3 条以内：你现在不知道、但会影响判断的事。写清问谁、查什么。',
      '',
      '事实清单（共 ' + meta.fileCount + ' 篇，' + meta.groupCount + ' 个目录）：',
      facts,
    ].join('\n')
  }

  // ============================================================
  // 区域：分析流水线
  // ============================================================
  async function runKbAnalysisV2Job(qualityInput) {
    const quality = pickQuality(qualityInput || overlay.quality || cfg.quality)
    const callStartCount = modelCallCount
    const steps = []
    const mark = (stage) => {
      kbJob.stage = stage
      steps.push(stage)
      kbJob.steps = steps.slice()
    }
    kbJob = {
      status: 'running',
      quality,
      stage: '准备中',
      startedAt: new Date().toISOString(),
      finishedAt: '',
      error: '',
      path: '',
      url: '',
      steps: [],
    }

    try {
      const snapshot = await compute()
      if (!snapshot || !snapshot.ok) throw new Error('snapshot-not-ready')
      const files = (snapshot.files || []).filter((file) => !inAnalysisDir(file.id))
      if (files.length === 0) throw new Error('no-files')

      const map = new Map()
      for (const file of files) {
        const name = topDirOf(file.id)
        if (!map.has(name)) map.set(name, { name, files: [] })
        map.get(name).files.push(file)
      }
      const groups = [...map.values()].sort((a, b) =>
        String(a.name).localeCompare(String(b.name), 'zh-Hans-CN', { numeric: true }),
      )

      const cache = await readAnalysisCache()
      const nextBatches = {}
      let cacheHits = 0
      let batchCount = 0
      let snippetTotal = 0
      let emptyBatches = 0

      mark('抽取关键句')

      // v3：全文读取 → 按行分窗（每窗约 12,000 字）→ 每窗保留关键句 → 打包抽取事实。
      // 旧版只从每篇文件（甚至只从文件开头）取 900 字，后面的事实根本没机会进入模型。
      // 现在不做「只取前 N 篇/前 N 字」的截断；每个窗口都会进入模型，按目录做整组缓存。
      const groupPlans = groups.map((group) => {
        const signature = group.files
          .map((file) => String(file.id) + ':' + String(file.hash || file.sizeBytes || 0) + ':' + String(file.sizeBytes || 0))
          .sort()
          .join('|')
        return { group, key: hashString('v3#' + group.name + '#' + signature) }
      })

      for (const plan of groupPlans) {
        const group = plan.group
        const key = plan.key
        batchCount += 1
        mark('逐段阅读 ' + group.name + '（' + group.files.length + ' 篇）')
        if (cache.batches[key] && typeof cache.batches[key].facts === 'string' && cache.batches[key].facts) {
          nextBatches[key] = cache.batches[key]
          cacheHits += 1
          continue
        }

        const units = []
        const groupPreset = QUALITY_PRESETS[quality]
        const totalGroupChars = group.files.reduce((sum, file) => sum + Number(file.chars || 0), 0)
        const windowChars = Math.max(groupPreset.windowChars || 12000, Math.ceil(totalGroupChars / (groupPreset.maxWindows || 240)))
        for (const file of group.files) {
          const body = await readDocBody(file.id)
          const chunks = splitIntoWindows(body, windowChars)
          for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
            let snippet = keySentences(chunks[chunkIndex], 1100)
            if (!snippet) snippet = chunks[chunkIndex].replace(/\s+/g, ' ').trim().slice(0, 1100)
            if (snippet) units.push({ id: file.id + '（片段 ' + (chunkIndex + 1) + '/' + chunks.length + '）', snippet })
          }
        }
        if (units.length === 0) {
          emptyBatches += 1
          continue
        }
        snippetTotal += units.length

        const packs = []
        let pack = []
        let packChars = 0
        for (const unit of units) {
          const cost = unit.id.length + unit.snippet.length + 8
          if (pack.length > 0 && (pack.length >= 8 || packChars + cost > 12000)) {
            packs.push(pack)
            pack = []
            packChars = 0
          }
          pack.push(unit)
          packChars += cost
        }
        if (pack.length > 0) packs.push(pack)

        const factParts = []
        for (let packIndex = 0; packIndex < packs.length; packIndex += 1) {
          mark('逐段阅读 ' + group.name + ' ' + (packIndex + 1) + '/' + packs.length + ' 批')
          // 事实抽取是机械任务，不需要思考：关掉 reasoning 并把预算放大。
          let facts = ''
          for (const budget of [2600, 3600]) {
            facts = stripFence(await generateWithModel(buildFactsPrompt(group.name, packs[packIndex]), budget, 'off'))
            if (facts) break
          }
          if (facts) factParts.push(facts)
          else emptyBatches += 1
        }
        if (factParts.length === 0) continue
        nextBatches[key] = {
          facts: factParts.join('\n\n---\n\n'),
          at: new Date().toISOString(),
          group: group.name,
          units: units.length,
          packs: packs.length,
        }
      }

      mark('汇总全部事实')

      // 综合层每次都重算：它依赖「现在是哪一天」。
      const orderedFacts = []
      for (const plan of groupPlans) {
        const entry = nextBatches[plan.key]
        if (entry && entry.facts) orderedFacts.push('### ' + plan.group.name + '\n' + entry.facts)
      }

      if (orderedFacts.length === 0) {
        mark('事实为 0（分组 ' + batchCount + '，有效片段 ' + snippetTotal + '，空批次 ' + emptyBatches + '）')
        throw new Error('no-facts')
      }

      // 结构化摘要：直接从文件头部 YAML 读，不经过模型。字段齐全时能省掉大量猜测。
      const metaRows = []
      const metaList = []
      const typeCount = new Map()
      let withMeta = 0
      for (const file of files) {
        const head = await readRawHead(file.id, 900)
        const parsed = parseFrontmatter(head)
        if (!parsed.has) continue
        withMeta += 1
        const type = String(parsed.data.type || '').trim()
        if (type) typeCount.set(type, (typeCount.get(type) || 0) + 1)
        const party = Array.isArray(parsed.data.party)
          ? parsed.data.party.join('、')
          : String(parsed.data.party || '').trim()
        const bits = [
          String(parsed.data.date || '').trim(),
          type,
          party ? '相关方=' + party : '',
          String(parsed.data.status || '').trim(),
          String(parsed.data.amount || '').trim(),
        ].filter(Boolean)
        if (bits.length) metaRows.push('- ' + file.id + '｜' + bits.join('｜'))
        metaList.push({
          id: file.id,
          type,
          date: String(parsed.data.date || '').trim(),
          party: Array.isArray(parsed.data.party) ? parsed.data.party : [],
        })
      }
      const metaDigest = [
        '## 结构化清单（代码直接读取文件 YAML，未经模型推断；优先用它判断时间、主体与归属）',
        '带元数据的笔记：' + withMeta + ' / ' + files.length + ' 篇',
        typeCount.size
          ? '按类型：' + Array.from(typeCount.entries()).map(([key, count]) => key + ' ' + count + ' 篇').join('，')
          : '按类型：（无）',
        metaRows.join('\n'),
        withMeta === 0
          ? '警告：当前没有任何笔记带元数据，时间与主体只能从正文推断，结论可靠性有限，请在「信息缺口」中明确指出。'
          : '',
      ]
        .filter(Boolean)
        .join('\n')

      const joined = orderedFacts.join('\n\n')
      // 项目主轴里的已定结论 = 当前口径，优先于日志里的历史疑问
      let spine = ''
      try {
        const spineBody = await readDocBody('项目主轴.md')
        if (spineBody.trim()) {
          const wanted = []
          for (const part of spineBody.split(/^##\s+/m)) {
            const first = /^([^\n]+)/.exec(part)
            if (first && /已定结论|技术架构/.test(first[1])) {
              wanted.push('### ' + first[1].trim() + '\n' + part.slice(first[0].length).trim())
            }
          }
          spine = wanted.length ? wanted.join('\n\n') : spineBody
        }
      } catch {
        spine = ''
      }
      mark('综合判断（' + QUALITY_PRESETS[quality].label + '）')
      const synth = await synthesize(joined, {
        quality,
        digest: metaDigest,
        spine,
        fileCount: files.length,
        groupCount: groups.length,
        onProgress: mark,
      })
      synth.rounds = modelCallCount - callStartCount
      const supportedCount = synth.evidence.filter((item) => item.verdict === '支持').length
      const refutedCount = synth.evidence.filter((item) => item.verdict === '反驳').length
      const missingCount = synth.evidence.filter((item) => item.verdict === '未提及').length
      const unclearCount = synth.evidence.filter((item) => item.verdict === '无关').length
      const analysis = synth.analysis
      if (synth.rounds > 0) mark('模型核验完成（调用 ' + synth.rounds + ' 次，取证 ' + synth.evidence.length + ' 条）')

      mark('组装报告')
      const head = [
        '> 本报告为判断优先版本：只写结论、依据与建议，不复述事实。',
        '> 依据来自 ' + files.length + ' 篇笔记的全文：按行分窗（共 ' + snippetTotal + ' 个窗口）逐段抽取事实，没有按头部字数截断；核心判断再经证据核验与反证检索。',
        '> 质量等级：' + QUALITY_PRESETS[quality].label + ' · ' + synth.rounds + ' 次模型调用 · 候选判断 ' + (synth.claimsCount || 0) + ' 条 · 核验 ' + synth.evidence.length + ' 条（支持 ' + supportedCount + ' / 反驳 ' + refutedCount + ' / 未提及 ' + missingCount + ' / 无关 ' + unclearCount + '）· 自检修订 ' + (synth.critiques ? synth.critiques.length : 0) + ' 轮 · 正文引用 ' + (synth.citedCount || 0) + ' 条。',
        ...(emptyBatches > 0 ? ['> ⚠ 有 ' + emptyBatches + ' 个事实抽取批次失败或为空，相关窗口未纳入，以下结论需谨慎；可稍后重跑（成功批次会复用缓存）。'] : []),
        '',
      ].join('\n')

      const now0 = new Date()
      const titleDate = now0.getFullYear() + '-' + pad2(now0.getMonth() + 1) + '-' + pad2(now0.getDate())
      const structureBlock = buildStructureBlock(metaList)
      const todoBlock = buildTodoBlock(snapshot.todos)
      const html = renderMarkdownHtml(
        head + analysis + '\n' + structureBlock + '\n' + todoBlock,
        paths.reportPrefix + ' ' + titleDate,
        '多轮判断 · ' + files.length + ' 篇 · ' + groups.length + ' 个目录 · 逐段窗口 ' + snippetTotal + ' 个 · 目录缓存命中 ' + cacheHits + '/' + batchCount,
      )

      const dir = analysisDir()
      await fs.mkdir(dir, { recursive: true })
      const now = new Date()
      const name =
        paths.reportPrefix + '-' +
        now.getFullYear() +
        pad2(now.getMonth() + 1) +
        pad2(now.getDate()) +
        '-' +
        pad2(now.getHours()) +
        pad2(now.getMinutes()) +
        '.html'
      await fs.writeFile(path.join(dir, name), html, 'utf8')

      // 只保留当前版本（v3）的目录缓存；旧版 v2 的截断摘要不再混用。
      await writeAnalysisCache({ batches: nextBatches })

      kbJob.status = 'done'
      kbJob.stage = '完成'
      kbJob.path = ANALYSIS_RELATIVE_DIR + '/' + name
      kbJob.url = '/kb-api/kbanalysis/file?name=' + encodeURIComponent(name)
    } catch (error) {
      kbJob.status = 'error'
      kbJob.stage = '失败'
      kbJob.error = String((error && error.message) || error)
      try {
        await fs.mkdir(debugDir(), { recursive: true })
        await fs.writeFile(
          path.join(debugDir(), '_last-debug.json'),
          JSON.stringify({ at: new Date().toISOString(), error: kbJob.error, steps, model: modelDebug }, null, 2),
          'utf8',
        )
      } catch {
        /* 留档失败不影响主流程 */
      }
    } finally {
      kbJob.finishedAt = new Date().toISOString()
    }
  }

  function startKbAnalysis(qualityInput) {
    if (kbJob.status === 'running') {
      return json({ ok: true, accepted: false, job: kbJobView(), reports: [] })
    }
    // 不 await：任务在后台跑，客户端靠轮询拿进度，切页签 / 最小化都不影响。
    runKbAnalysisV2Job(qualityInput)
    return json({ ok: true, accepted: true, job: kbJobView() })
  }

  // 用系统默认程序打开报告：优先 Electron 的 shell.openPath（无编码问题），
  // 退回 node 子进程。绝不通过页面导航打开，避免把 harness 界面顶掉。
  // Electron 的 dialog 在插件宿主里不可用（no-dialog），改用 Windows 原生的文件夹选择框。
  // 脚本通过 -EncodedCommand 传入，避免中文与引号的转义问题；结果写入临时文件回读。
  function pickLog(text) {
    try {
      const line = new Date().toISOString() + '  ' + text + '\n'
      fs.appendFile(path.join(DATA_DIR, 'debug', 'pick.log'), line, 'utf8').catch(() => undefined)
    } catch {
      /* 日志失败不影响主流程 */
    }
  }

  async function pickFolderWithPowerShell(startPath) {
    const { spawn } = await import('node:child_process')
    const os = await import('node:os')
    const outFile = path.join(os.tmpdir(), 'kb-pick-' + Date.now() + '.txt')

    const script = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      '$owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
      "$dlg.Description = '选择知识库文件夹'",
      '$dlg.ShowNewFolderButton = $true',
      'if ($env:KB_PICK_START) { try { $dlg.SelectedPath = $env:KB_PICK_START } catch { } }',
      '$r = $dlg.ShowDialog($owner)',
      '$owner.Dispose()',
      'if ($r -eq [System.Windows.Forms.DialogResult]::OK) { [System.IO.File]::WriteAllText($env:KB_PICK_OUT, $dlg.SelectedPath, (New-Object System.Text.UTF8Encoding($false))) }',
    ].join('\r\n')

    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const env = { ...process.env, KB_PICK_START: startPath || '', KB_PICK_OUT: outFile }
    const args = [
      '-NoProfile',
      '-STA',
      '-WindowStyle',
      'Hidden',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encoded,
    ]

    // 优先绝对路径：宿主进程的 PATH 可能不包含 System32。
    const candidates = [
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      'powershell.exe',
      'pwsh.exe',
    ]

    let started = false
    let lastError = ''
    for (const exe of candidates) {
      try {
        const code = await new Promise((resolve, reject) => {
          // stdio 忽略：不建立管道，避免宿主环境对管道的限制。
          const child = spawn(exe, args, { env, stdio: 'ignore', windowsHide: true })
          child.on('error', reject)
          child.on('exit', (exitCode) => resolve(exitCode))
        })
        pickLog('spawn ok exe=' + exe + ' exit=' + code)
        started = true
        break
      } catch (error) {
        lastError = String((error && error.message) || error)
        pickLog('spawn failed exe=' + exe + ' err=' + lastError)
      }
    }

    if (!started) throw new Error(lastError || 'no-shell')

    let picked = ''
    try {
      picked = (await fs.readFile(outFile, 'utf8')).trim()
    } catch {
      picked = ''
    }
    pickLog('picked=' + JSON.stringify(picked))
    try {
      await fs.unlink(outFile)
    } catch {
      /* 临时文件删不掉不影响结果 */
    }
    return picked
  }

  // 打开系统「选择文件夹」对话框，并换算成相对 root 的路径。
  async function handleSettingsPick(rawBody) {
    let payload = {}
    try {
      payload = rawBody ? JSON.parse(rawBody) : {}
    } catch {
      return failure('bad-json', 400)
    }
    const start = typeof payload.start === 'string' && payload.start ? payload.start : root

    let picked = ''
    try {
      picked = await pickFolderWithPowerShell(start)
    } catch (error) {
      return failure('pick-unavailable', 501, { message: String((error && error.message) || error) })
    }
    if (!picked) return json({ ok: true, canceled: true })

    const relative = path.relative(root, picked).split(path.sep).join('/')
    const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
    return json({ ok: true, canceled: false, absolute: picked, relative, inside })
  }

  // ========== 转换任务：模板 + 生成 + 状态检测 + 安装 ==========

  const CONVERTER_DIR = path.join(DATA_DIR, 'converter')
  const TASK_DEFS = [
    { id: 'KB-ConvertNewDocs', template: 'convert-new-docs.py.tpl', script: 'convert-new-docs.py', minutes: 1, title: '文档自动转 Markdown' },
    { id: 'KB-ConvertDocFallback', template: 'convert-doc-fallback.py.tpl', script: 'convert-doc-fallback.py', minutes: 5, title: '.doc 兜底转换' },
  ]
  const TASKS_DIR = 'C:\\Windows\\System32\\Tasks'

  function findPython() {
    const candidates = []
    const local = process.env.LOCALAPPDATA
    if (local) {
      for (const version of ['Python313', 'Python312', 'Python311', 'Python310']) {
        candidates.push(path.join(local, 'Programs', 'Python', version, 'pythonw.exe'))
        candidates.push(path.join(local, 'Programs', 'Python', version, 'python.exe'))
      }
    }
    for (const entry of String(process.env.PATH || '').split(';')) {
      const dir = entry.trim()
      if (!dir) continue
      candidates.push(path.join(dir, 'pythonw.exe'))
      candidates.push(path.join(dir, 'python.exe'))
    }
    for (const candidate of candidates) {
      try {
        if (readFileSync(candidate)) return candidate
      } catch {
        /* 不存在就试下一个 */
      }
    }
    return ''
  }

  async function readTaskXml(id) {
    const file = path.join(TASKS_DIR, id)
    try {
      const xml = await fs.readFile(file, 'utf16le')
      const command = (/<Command>([\s\S]*?)<\/Command>/.exec(xml) || [])[1] || ''
      const args = (/<Arguments>([\s\S]*?)<\/Arguments>/.exec(xml) || [])[1] || ''
      return { exists: true, command: command.trim(), arguments: args.trim() }
    } catch (error) {
      return { exists: false, error: String((error && error.code) || (error && error.message) || error) }
    }
  }

  async function taskStatus() {
    const python = findPython()
    const items = []
    for (const def of TASK_DEFS) {
      const script = path.join(CONVERTER_DIR, def.script)
      const state = await readTaskXml(def.id)
      const target = python ? '"' + python + '" "' + script + '"' : ''
      const matches = Boolean(
        state.exists && target && state.arguments && state.arguments.indexOf(script) !== -1,
      )
      items.push({
        id: def.id,
        title: def.title,
        minutes: def.minutes,
        script,
        scriptExists: Boolean(
          (() => {
            try {
              return readFileSync(script)
            } catch {
              return false
            }
          })(),
        ),
        installed: state.exists,
        matches,
        arguments: state.arguments || '',
        error: state.error || '',
      })
    }
    return { python, converterDir: CONVERTER_DIR, tasks: items }
  }

  // ============================================================
  // 区域：元数据补齐（手写笔记专用）
  // ============================================================

  // 按目录与文件名推断元数据，只补齐「完全没有 frontmatter」的 md。
  // 扫描期间绝不写文件，必须由用户显式触发。
  function inferMeta(id) {
    const parts = String(id || '').split('/')
    const top = parts.length > 1 ? parts[0] : ''
    const name = parts[parts.length - 1] || ''
    const TYPE_BY_DIR = {
      日志: '日志',
      汇报: '汇报',
      待办: '待办',
      信息源: '资料',
    }
    const type = TYPE_BY_DIR[top] || '资料'
    let date = ''
    const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(name)
    const compact = /(20\d{2})(\d{2})(\d{2})/.exec(name)
    if (iso) date = iso[1] + '-' + iso[2] + '-' + iso[3]
    else if (compact) date = compact[1] + '-' + compact[2] + '-' + compact[3]
    return { type, date }
  }

  async function handleMetaBackfill() {
    const snapshot = await compute()
    if (!snapshot || !snapshot.ok) return failure('scan-failed', 409)
    const targets = (snapshot.files || []).filter((file) => !file.type)
    const added = []
    const failed = []
    for (const file of targets) {
      const absolute = path.resolve(root, file.id)
      const relative = path.relative(root, absolute)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue
      try {
        const text = await fs.readFile(absolute, 'utf8')
        if (String(text).trimStart().startsWith('---')) continue
        const meta = inferMeta(file.id)
        const lines = ['---', 'type: ' + meta.type]
        if (meta.date) lines.push('date: ' + meta.date)
        lines.push('---', '')
        await fs.writeFile(absolute, lines.join('\n') + text, 'utf8')
        added.push({ id: file.id, type: meta.type, date: meta.date })
      } catch (error) {
        failed.push({ id: file.id, error: String((error && error.message) || error) })
      }
    }
    // 让缓存失效，下次扫描读到新元数据
    cache = { at: 0, value: null }
    indexCache = { at: 0, sections: [] }
    fileCache.clear()
    return json({ ok: true, total: targets.length, added: added.length, failed, files: added })
  }

  // ============================================================
  // 区域：转换任务管理
  // ============================================================
  async function renderConverterScripts() {
    await fs.mkdir(CONVERTER_DIR, { recursive: true })
    const written = []
    for (const def of TASK_DEFS) {
      const template = await fs.readFile(path.join(HERE, 'templates', def.template), 'utf8')
      const text = template.split('{{ROOT}}').join(root).split('{{DATA}}').join(CONVERTER_DIR)
      const target = path.join(CONVERTER_DIR, def.script)
      await fs.writeFile(target, text, 'utf8')
      written.push(target)
    }
    const helper = await fs.readFile(path.join(HERE, 'templates', 'word2docx.ps1'), 'utf8')
    await fs.writeFile(path.join(CONVERTER_DIR, 'word2docx.ps1'), helper, 'utf8')
    await fs.writeFile(
      path.join(CONVERTER_DIR, '转换配置.json'),
      JSON.stringify({ ignoreDirs: [paths.analysisDir], ignorePrefixes }, null, 2),
      'utf8',
    )
    // 起始时间：文件不存在时创建为「现在」，避免首次运行把历史资料全转一遍
    const startFile = path.join(CONVERTER_DIR, 'watch-start.txt')
    try {
      await fs.access(startFile)
    } catch {
      // 起始时间必须写「本地时间、不带时区」：Python 那边用 datetime.fromisoformat 解析后
      // 与 fromtimestamp 的 naive 时间比较，写成 UTC（带 Z）会直接抛 TypeError。
      const startNow = new Date()
      const startStamp =
        startNow.getFullYear() +
        '-' + pad2(startNow.getMonth() + 1) +
        '-' + pad2(startNow.getDate()) +
        'T' + pad2(startNow.getHours()) +
        ':' + pad2(startNow.getMinutes()) +
        ':' + pad2(startNow.getSeconds())
      await fs.writeFile(startFile, startStamp, 'utf8')
    }
    return written
  }

  async function runSchtasks(args) {
    const { spawn } = await import('node:child_process')
    return await new Promise((resolve) => {
      let child = null
      try {
        child = spawn('schtasks.exe', args, { stdio: 'ignore', windowsHide: true })
      } catch (error) {
        resolve({ ok: false, code: -1, message: String((error && error.message) || error) })
        return
      }
      child.on('error', (error) => resolve({ ok: false, code: -1, message: String((error && error.message) || error) }))
      child.on('exit', (code) => resolve({ ok: code === 0, code }))
    })
  }

  async function handleTasksGet() {
    return json({ ok: true, ...(await taskStatus()) })
  }

  async function handleTasksPost(rawBody) {
    let payload = {}
    try {
      payload = rawBody ? JSON.parse(rawBody) : {}
    } catch {
      return failure('bad-json', 400)
    }
    const action = String(payload.action || '')
    if (!['render', 'install', 'remove'].includes(action)) return failure('unknown-action', 400)

    try {
      if (action === 'render') {
        const written = await renderConverterScripts()
        return json({ ok: true, action, written, ...(await taskStatus()) })
      }

      if (action === 'remove') {
        const results = []
        for (const def of TASK_DEFS) {
          results.push({ id: def.id, ...(await runSchtasks(['/Delete', '/TN', def.id, '/F'])) })
        }
        return json({ ok: true, action, results, ...(await taskStatus()) })
      }

      // install：先确保脚本是最新的，再注册任务
      await renderConverterScripts()
      const status = await taskStatus()
      if (!status.python) return failure('python-not-found', 409, { converterDir: CONVERTER_DIR })

      const results = []
      for (const def of TASK_DEFS) {
        const script = path.join(CONVERTER_DIR, def.script)
        const command = '"' + status.python + '" "' + script + '"'
        const result = await runSchtasks([
          '/Create', '/TN', def.id, '/SC', 'MINUTE', '/MO', String(def.minutes), '/TR', command, '/F',
        ])
        results.push({ id: def.id, ...result })
      }
      const after = await taskStatus()
      const failed = results.filter((item) => !item.ok)
      return json({
        ok: failed.length === 0,
        action,
        results,
        message: failed.length ? 'schtasks-failed' : '',
        ...after,
      })
    } catch (error) {
      return failure('task-failed', 500, { message: String((error && error.message) || error) })
    }
  }

  async function handleSettingsGet() {
    return json({
      ok: true,
      current: {
        root,
        quality: pickQuality(overlay.quality || cfg.quality),
      },
      // 下面这些只读：仅供界面展示，修改请改 cordis.patch.yml
      readonly: {
        dirs: {
          log: dirs.log,
          report: dirs.report,
          todo: dirs.todo,
          summary: dirs.summary,
          sources: dirs.sources,
        },
        ignorePrefixes,
        topics,
      },
      defaults: { root: DEFAULT_ROOT },
      settingsFile: SETTINGS_FILE,
      restartRequired: false,
    })
  }

  async function handleSettingsSave(rawBody) {
    let payload = null
    try {
      payload = rawBody ? JSON.parse(rawBody) : {}
    } catch {
      return failure('bad-json', 400)
    }
    if (kbJob.status === 'running') return failure('busy', 409)

    const nextRoot = pickRoot(payload.root || root)
    if (!nextRoot) return failure('bad-root', 400)
    if (nextRoot !== root) {
      try {
        const stat = await fs.stat(nextRoot)
        if (!stat.isDirectory()) return failure('bad-root', 400)
      } catch {
        return failure('bad-root', 400)
      }
    }

    const saved = {
      root: nextRoot,
      quality: pickQuality(payload.quality),
      savedAt: new Date().toISOString(),
    }

    try {
      await fs.mkdir(path.dirname(SETTINGS_FILE), { recursive: true })
      await fs.writeFile(SETTINGS_FILE, JSON.stringify(saved, null, 2), 'utf8')
    } catch (error) {
      return failure('write-failed', 500, { message: String((error && error.message) || error) })
    }

    // 立即生效：root / 质量都是运行时变量，不需要重启
    if (nextRoot !== root) {
      root = nextRoot
      cache = { at: 0, value: null }
      fileCache.clear()
      indexCache = { at: 0, sections: [] }
      await ensureRootLayout()
    }
    overlay.root = nextRoot
    overlay.quality = saved.quality

    return json({ ok: true, saved, settingsFile: SETTINGS_FILE, restartRequired: false })
  }

  async function handleKbAnalysisOpen(requestOrUrl) {
    let href = ''
    try {
      if (typeof requestOrUrl === 'string') href = requestOrUrl
      else if (requestOrUrl && typeof requestOrUrl.url === 'string') href = requestOrUrl.url
      else href = String(requestOrUrl)
    } catch {
      href = ''
    }
    let name = ''
    try {
      name = path.basename(String(new URL(href).searchParams.get('name') || ''))
    } catch {
      return failure('bad-request', 400)
    }
    if (!/\.html$/i.test(name)) return failure('bad-name', 400)
    const file = path.join(analysisDir(), name)
    try {
      await fs.access(file)
    } catch {
      return failure('missing', 404)
    }

    try {
      const electron = await import('electron')
      const shell = electron && electron.shell
      if (shell && typeof shell.openPath === 'function') {
        const message = await shell.openPath(file)
        if (!message) return json({ ok: true, via: 'electron', path: file })
      }
    } catch {
      /* 非 Electron 环境，继续走子进程 */
    }

    try {
      const { exec } = await import('node:child_process')
      const quoted = file.replace(/"/g, '')
      await new Promise((resolve, reject) => {
        exec('cmd /c start "" "' + quoted + '"', (error) => (error ? reject(error) : resolve()))
      })
      return json({ ok: true, via: 'shell', path: file })
    } catch (error) {
      return failure('open-failed', 500, { message: String((error && error.message) || error), path: file })
    }
  }

  async function handleKbAnalysisFile(request) {
    let name = ''
    try {
      name = path.basename(String(new URL(request.url).searchParams.get('name') || ''))
    } catch {
      return failure('bad-request', 400)
    }
    if (!/\.html$/i.test(name)) return failure('bad-name', 400)
    try {
      const html = await fs.readFile(path.join(analysisDir(), name), 'utf8')
      return new Response(html, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      })
    } catch {
      return failure('missing', 404)
    }
  }

  async function handleReportRefresh() {
    try {
      const snapshot = await overview(true)
      if (!snapshot || !snapshot.ok) {
        return failure((snapshot && snapshot.error && snapshot.error.code) || 'scan-failed', 409)
      }
      // 全部日志 → 数据小就直接用完整原文一次生成；只有超大日志才多轮压缩。不为「多轮」而多轮。
      const logInfo = await prepareReportLogDigest(snapshot)
      const prompt = buildAnalysisPrompt(snapshot, logInfo.text, logInfo)
      let analysis = ''
      let lastError = null
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          analysis = stripFence(await generateWithModel(prompt, attempt === 0 ? 6000 : 8000, attempt === 0 ? 'low' : 'off'))
          if (analysis && isCompleteReportSummary(analysis) && modelDebug.finish !== 'max-tokens') break
          analysis = ''
          lastError = Object.assign(new Error('incomplete'), { code: 'incomplete' })
        } catch (error) {
          lastError = error
          analysis = ''
          if (error && error.code === 'no-model') break
        }
      }
      if (!analysis) {
        const error = lastError || new Error('empty-analysis')
        if (!error.code) error.code = 'empty-analysis'
        throw error
      }
      const body = normalizeMarkdown(analysis.replace(/^#\s+.*\n?/, ''))
      const now = new Date()
      const curatedPath = path.join(HERE, 'docs', 'analysis.md')
      let previous = ''
      try {
        previous = await fs.readFile(curatedPath, 'utf8')
      } catch {
        previous = ''
      }
      if (previous.trim()) {
        await fs.writeFile(path.join(HERE, 'docs', 'analysis.prev.md'), previous, 'utf8')
      }
      const coverageNote =
        logInfo.compressed
          ? '（逐窗多轮归纳 ' + logInfo.rounds + ' 轮，' + logInfo.windows + ' 个窗口）'
          : '（完整原文）'
      const text = [
        '# 日志 · 汇总分析',
        '',
        '> 汇总生成于 ' + localStamp(now.toISOString()) + ' · 覆盖 ' + snapshot.stats.files + ' 篇 · 日志 ' + logInfo.logCount + ' 篇' + coverageNote + ' · 由当前模型生成',
        '',
        body,
        '',
      ].join('\n')
      await enqueue(() => fs.writeFile(curatedPath, text, 'utf8'))
      return json({
        ok: true,
        text,
        generatedAt: now.toISOString(),
        files: snapshot.stats.files,
        summary: {
          logs: logInfo.logCount,
          originalChars: logInfo.originalChars,
          promptChars: prompt.length,
          compressed: logInfo.compressed,
          rounds: logInfo.rounds,
          windows: logInfo.windows,
        },
      })
    } catch (error) {
      const code = (error && error.code) || 'write-failed'
      if (code === 'no-model') return failure('no-model', 409, { message: '未配置可用的模型，无法生成汇总分析' })
      return failure(code, 500, { message: String((error && error.message) || error), debug: modelDebug })
    }
  }

  function pad2(value) {
    return String(value).padStart(2, '0')
  }

  function todayDate() {
    const now = new Date()
    return now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate())
  }

  function nowTime() {
    const now = new Date()
    return pad2(now.getHours()) + ':' + pad2(now.getMinutes())
  }

  function logTarget(folder, date) {
    return { relative: folder + '/' + date + '.md', absolute: path.resolve(root, folder, date + '.md') }
  }

  async function currentLogFolder() {
    if (logFolder) return logFolder
    try {
      const entries = await fs.readdir(root, { withFileTypes: true })
      const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name)
      const match = dirs.find((name) => name.includes('工作日志')) || dirs.find((name) => name.includes('日志'))
      if (match) return match
    } catch {
      return DEFAULT_LOG_FOLDER
    }
    return DEFAULT_LOG_FOLDER
  }

  async function currentReportFolder() {
    if (reportFolder) return reportFolder
    try {
      const entries = await fs.readdir(root, { withFileTypes: true })
      const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name)
      const match = dirs.find((name) => name.includes('汇报')) || dirs.find((name) => name.includes('报告'))
      if (match) return match
    } catch {
      return DEFAULT_REPORT_FOLDER
    }
    return DEFAULT_REPORT_FOLDER
  }

  function logSkeleton(date) {
    const lines = ['---', 'type: 日志', 'date: ' + date, 'party: []', '---', '', '# ' + date + ' 工作日志', '']
    for (const section of SECTION_ORDER) lines.push('## ' + section, '')
    return lines.join('\n').replace(/\n+$/, '\n')
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  function appendToSection(text, section, itemLines) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
    if (lines.length === 1 && lines[0] === '') lines.length = 0
    const heading = new RegExp('^##\\s+' + escapeRegExp(section) + '\\s*$')
    let start = -1
    for (let i = 0; i < lines.length; i += 1) {
      if (heading.test(lines[i].trim())) {
        start = i
        break
      }
    }
    if (start === -1) {
      while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
      if (lines.length > 0) lines.push('')
      lines.push('## ' + section, '')
      for (const line of itemLines) lines.push(line)
      return lines.join('\n').replace(/\n+$/, '\n')
    }
    let lastContent = start
    for (let i = start + 1; i < lines.length; i += 1) {
      if (/^##\s/.test(lines[i].trim())) break
      if (lines[i].trim() !== '') lastContent = i
    }
    const insertAt = lastContent + 1
    return lines.slice(0, insertAt).concat(itemLines, lines.slice(insertAt)).join('\n').replace(/\n+$/, '\n')
  }

  function normalizeLogText(input) {
    const lines = []
    for (const raw of String(input == null ? '' : input).replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw
        .trim()
        .replace(/^#{1,6}\s+/, '')
        .replace(/^[-*•]\s+/, '')
        .replace(/^\d+[.、)]\s+/, '')
        .trim()
      if (!line) continue
      lines.push(line)
    }
    return lines
  }

  async function logToday() {
    const date = todayDate()
    const folder = await currentLogFolder()
    const target = logTarget(folder, date)
    let exists = false
    let sizeBytes = 0
    try {
      const stat = await fs.stat(target.absolute)
      exists = stat.isFile()
      sizeBytes = exists ? stat.size : 0
    } catch {
      exists = false
    }
    return {
      ok: true,
      date,
      time: nowTime(),
      path: target.relative,
      folder,
      exists,
      sizeBytes,
      sections: SECTION_ORDER,
    }
  }

  // ============================================================
  // 区域：日志写入
  // ============================================================
  async function appendLog(rawBody) {
    let payload = null
    try {
      payload = rawBody ? JSON.parse(rawBody) : {}
    } catch {
      return failure('bad-json', 400)
    }
    const kind = typeof payload.kind === 'string' ? payload.kind : 'progress'
    const section = LOG_SECTIONS[kind]
    if (!section) return failure('unknown-kind', 400)
    const lines = normalizeLogText(payload.text)
    if (lines.length === 0) return failure('empty-text', 400)
    if (lines.length > MAX_LOG_LINES) {
      return failure('too-long', 413, {
        message: '单次最多 ' + MAX_LOG_LINES + ' 行，本次有 ' + lines.length + ' 行；内容未保存，请拆分后重试。',
      })
    }
    const tooLongIndex = lines.findIndex((line) => line.length > MAX_LOG_LINE)
    if (tooLongIndex >= 0) {
      return failure('too-long', 413, {
        message: '第 ' + (tooLongIndex + 1) + ' 行有 ' + lines[tooLongIndex].length + ' 字，超过单行上限 ' + MAX_LOG_LINE + ' 字；内容未保存，请拆分后重试。',
      })
    }
    const totalChars = lines.join('\n').length
    if (totalChars > MAX_LOG_CHARS) {
      return failure('too-long', 413, {
        message: '本次共 ' + totalChars + ' 字，超过单次上限 ' + MAX_LOG_CHARS + ' 字；内容未保存，请拆分后重试。',
      })
    }

    const date = todayDate()
    const time = nowTime()
    const folder = await currentLogFolder()
    // 待办统一写入「待办池」（唯一事实源），不再落到当天日志，避免每日复制膨胀。
    const usePool = kind === 'todo'
    const POOL_RELATIVE = paths.todoPool
    const target = usePool
      ? { relative: POOL_RELATIVE, absolute: path.resolve(root, POOL_RELATIVE) }
      : logTarget(folder, date)
    const targetSection = usePool ? '进行中' : section

    const run = async () => {
      let rootStat = null
      try {
        rootStat = await fs.stat(root)
      } catch {
        rootStat = null
      }
      if (!rootStat) {
        const error = new Error('root-missing')
        error.code = 'root-missing'
        throw error
      }
      if (!rootStat.isDirectory()) {
        const error = new Error('root-not-directory')
        error.code = 'root-not-directory'
        throw error
      }
      let existing = ''
      let created = false
      try {
        existing = await fs.readFile(target.absolute, 'utf8')
      } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error
        created = true
      }
      const base = created ? (usePool ? '# 待办池\n\n## 进行中\n\n## 已完成\n' : logSkeleton(date)) : existing
      const hasSections = /^##\s/m.test(base)
      const prepared = !usePool && !created && !hasSections && base.trim() !== '' ? base.replace(/\s+$/, '') + '\n\n---\n' : base
      const items = usePool
        ? lines.map((line, offset) => {
            const ids = Array.from(prepared.matchAll(/#T-(\d{4})/g), (matched) => Number(matched[1]))
            const next = (ids.length ? Math.max.apply(null, ids) : 0) + 1 + offset
            return '- [ ] #T-' + String(next).padStart(4, '0') + ' [源 ' + date + '] ' + time + ' ' + line
          })
        : lines.map((line) => '- ' + time + ' ' + line)
      const text = appendToSection(prepared, targetSection, items)
      await fs.mkdir(path.dirname(target.absolute), { recursive: true })
      await fs.writeFile(target.absolute, text, 'utf8')
      return { date, time, path: target.relative, section: targetSection, created, items: lines.length }
    }

    const result = writeQueue.then(run, run)
    writeQueue = result.catch(() => {})
    try {
      const saved = await result
      cache = { at: 0, value: null }
      return json({ ok: true, ...saved })
    } catch (error) {
      if (error && error.code === 'root-missing') return failure('root-missing', 409)
      if (error && error.code === 'root-not-directory') return failure('root-not-directory', 409)
      if (error && (error.code === 'EACCES' || error.code === 'EPERM')) return failure('write-denied', 403)
      return failure('write-failed', 500, { message: String((error && error.message) || error) })
    }
  }

  function readRequestBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > limit) {
          reject(new Error('too-large'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', (error) => reject(error))
    })
  }

  async function writeRawResponse(res, response) {
    res.statusCode = response.status
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'content-length') return
      res.setHeader(key, value)
    })
    const buffer = Buffer.from(await response.arrayBuffer())
    res.setHeader('content-length', String(buffer.byteLength))
    res.end(buffer)
  }

  async function mutateTodo(rawBody) {
    let payload = null
    try {
      payload = rawBody ? JSON.parse(rawBody) : {}
    } catch {
      return failure('bad-json', 400)
    }
    const action = String(payload.action || '')
    const id = normalizeId(payload.path)
    const lineIndex = Number(payload.line)
    const expectedTitle = String(payload.title || '')
    if (!id) return failure('invalid-path', 400)
    if (!['progress', 'done', 'reopen', 'cancel'].includes(action)) return failure('unknown-action', 400)
    if (!Number.isInteger(lineIndex) || lineIndex < 0) return failure('invalid-line', 400)
    const absolute = path.resolve(root, id)
    const relative = path.relative(root, absolute)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return failure('outside-root', 400)

    const run = async () => {
      const fail = (code) => {
        const error = new Error(code)
        error.code = code
        throw error
      }
      const text = (await fs.readFile(absolute, 'utf8')).replace(/\r\n?/g, '\n')
      const lines = text.split('\n')
      if (lineIndex >= lines.length) fail('missing-line')
      const match = TODO_RE.exec(lines[lineIndex])
      if (!match) fail('not-a-todo')
      const content = match[4]
      const parsed = parseTaskContent(content)
      if (expectedTitle && parsed.title.indexOf(expectedTitle) === -1 && expectedTitle.indexOf(parsed.title) === -1) fail('stale')

      let check = match[3] === 'x' || match[3] === 'X' ? 'x' : match[3] === '-' || match[3] === '~' ? '-' : ' '
      let nextContent = content
      if (action === 'progress') {
        const note = String(payload.text || '').replace(/\s+/g, ' ').trim().slice(0, 200)
        if (!note) fail('empty-text')
        nextContent = content + ' ｜ ' + stampNow() + ' ' + note
      } else if (action === 'done') {
        nextContent = content + ' ｜ ' + stampNow() + ' 完成'
        check = 'x'
      } else if (action === 'cancel') {
        nextContent = content + ' ｜ ' + stampNow() + ' 取消'
        check = '-'
      } else if (action === 'reopen') {
        nextContent = content + ' ｜ ' + stampNow() + ' 重新打开'
        check = ' '
      }

      lines[lineIndex] = (match[1] || '') + (match[2] || '-') + ' [' + check + '] ' + nextContent
      await fs.writeFile(absolute, lines.join('\n'), 'utf8')

      const status = action === 'done' ? 'done' : action === 'cancel' ? 'cancelled' : 'open'
      return { path: id, line: lineIndex, action, status }
    }

    const result = writeQueue.then(run, run)
    writeQueue = result.catch(() => {})
    try {
      const saved = await result
      cache = { at: 0, value: null }
      return json({ ok: true, ...saved })
    } catch (error) {
      const code = error && error.code
      if (code === 'stale' || code === 'not-a-todo' || code === 'missing-line' || code === 'already-carried') {
        return failure(code, 409)
      }
      if (code === 'empty-text') return failure(code, 400)
      if (code === 'ENOENT') return failure('missing', 404)
      return failure('write-failed', 500, { message: String((error && error.message) || error) })
    }
  }

  // ============================================================
  // 区域：HTTP 路由
  // ============================================================
  async function handleHttp(req, res) {
    let url = null
    try {
      url = new URL(req.url || '/', 'http://local')
    } catch {
      await writeRawResponse(res, failure('bad-request', 400))
      return
    }
    try {
      if (req.method === 'POST') {
        const raw = await readRequestBody(req, 256 * 1024)
        if (url.pathname === '/kb-api/log') {
          await writeRawResponse(res, await appendLog(raw))
          return
        }
        if (url.pathname === '/kb-api/report/refresh') {
          await writeRawResponse(res, await handleReportRefresh())
          return
        }
        if (url.pathname === '/kb-api/meta/backfill') {
          await writeRawResponse(res, await handleMetaBackfill())
          return
        }
        if (url.pathname === '/kb-api/tasks') {
          await writeRawResponse(res, await handleTasksPost(raw))
          return
        }
        if (url.pathname === '/kb-api/settings/pick') {
          await writeRawResponse(res, await handleSettingsPick(raw))
          return
        }
        if (url.pathname === '/kb-api/settings') {
          await writeRawResponse(res, await handleSettingsSave(raw))
          return
        }
        if (url.pathname === '/kb-api/kbanalysis/open') {
          await writeRawResponse(res, await handleKbAnalysisOpen(url))
          return
        }
        if (url.pathname === '/kb-api/kbanalysis') {
          let qualityBody = {}
          try {
            qualityBody = raw ? JSON.parse(raw) : {}
          } catch {
            qualityBody = {}
          }
          await writeRawResponse(res, startKbAnalysis(qualityBody.quality))
          return
        }
        if (url.pathname === '/kb-api/weekly') {
          await writeRawResponse(res, await handleWeekly(raw))
          return
        }
        if (url.pathname === '/kb-api/todos') {
          await writeRawResponse(res, await mutateTodo(raw))
          return
        }
        await writeRawResponse(res, failure('not-found', 404))
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const response = await failure('method-not-allowed', 405)
        response.headers.set('allow', 'GET, HEAD, POST')
        await writeRawResponse(res, response)
        return
      }
      await writeRawResponse(res, await handle(new Request(url.toString(), { method: req.method })))
    } catch (error) {
      await writeRawResponse(res, failure('internal-error', 500, { message: String((error && error.message) || error) }))
    }
  }


  function isoDateOf(value) {
    return value.getFullYear() + '-' + pad2(value.getMonth() + 1) + '-' + pad2(value.getDate())
  }

  function mondayOf(value) {
    const date = new Date(value.getFullYear(), value.getMonth(), value.getDate())
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
    return date
  }

  function normalizeRange(from, to) {
    const today = todayDate()
    let start = /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? String(from) : ''
    let end = /^\d{4}-\d{2}-\d{2}$/.test(String(to || '')) ? String(to) : ''
    if (!start || !end) {
      start = isoDateOf(mondayOf(new Date()))
      end = today
    }
    if (start > end) {
      const swap = start
      start = end
      end = swap
    }
    return { from: start, to: end }
  }


  function buildWeeklyLogMaterial(sections) {
    const lines = []
    let currentDate = ''
    for (const section of sections) {
      if (section.date !== currentDate) {
        currentDate = section.date
        if (lines.length > 0) lines.push('')
        lines.push('### ' + section.date)
      }
      const heading = section.heading ? '（' + section.heading + '）' : ''
      const bodyLines = String(section.text || '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean)
      for (const rawLine of bodyLines) {
        const body = rawLine.replace(/^[-*•]\s+/, '').replace(/\s+/g, ' ').trim()
        if (body) lines.push('- ' + heading + body)
      }
    }
    return lines.join('\n')
  }

  function buildWeeklyPrompt(range, files, todoItems, backgroundSections, logMaterial, logMeta) {
    const lines = []
    lines.push('你是信息化项目经理的助手。下面是一个时间范围内的工作日志与待办池素材，请据此写一份中文工作汇报草稿。')
    lines.push('')
    lines.push('写作要求：')
    lines.push('- 只输出 Markdown 正文，不要 H1，不要代码块包裹。')
    lines.push('- 固定五个二级小节，标题依次是：## 一、工作进展；## 二、问题与风险；## 三、待办与跟进；## 四、会议与沟通；## 五、下一步计划。')
    lines.push('- 工作进展按主题归纳成 3–6 条，每条 1–3 句，带日期与关键数字（金额、系统名、人名），不要照抄原文条目。')
    lines.push('- 问题与风险 2–4 条，写清影响与待确认点。')
    lines.push('- 待办与跟进用清单，逐条标注「未完成/已完成」与最近进展；已完成的事项要写清结论。')
    lines.push('- 会议与沟通 2–4 条要点，写结论。')
    lines.push('- 下一步计划 3–5 条，编号，每条写成「动作 + 对象 + 时间」。')
    lines.push('- 全文 900–1200 字，客观、可直接发给领导；不要编造，信息不足写「待确认」。')
    lines.push('- 工作进展只写所给时间范围内的事；背景口径只用于核对已确认的名称、金额和状态，不要当作本周新增进展。')
    lines.push('')
    lines.push('## 时间与状态规则（必须遵守）')
    lines.push('- 先按日期通读全部素材：**较新的记录覆盖较早的说法**。同一事项早期写「待确认 / 未见结论 / 未闭环」，后续日志或待办池已写「已解决 / 已完成 / 已确认 / 已有结果」，必须按最新状态写。')
    lines.push('- **待办状态以「待办池当前状态」为唯一事实源**：未完成 = 仍在跟进；已完成 = 已闭环；已取消/已结转不算未完成。')
    lines.push('- **不得把已完成、已解决、已明确的事项再列为未完成、未闭环、问题、风险或下一步。** 待办池中已标为已完成（[x]）的条目，若标题或进展里出现「不用去了」「已经解决」「完成」等，要按已完成的结论写。')
    lines.push('- 判断是否同一事项，不要求标题逐字相同：同一约定、同一对象、同一问题的后续进展要合并判断。例如日志里的「与某总约定明天去了解」，如果是待办池中同一条约定且该条已标为已完成，就必须写为已闭环。')
    lines.push('- 待办标题有时比较笼统；在「待办与跟进」中引用已完成条目时，要结合同一约定/同一对象的日志原文，写清它对应的具体问题名称（例如日志里提到的「标签无法打印」这类具体问题），不要把含糊的待办标题直接当成结论，让领导看不出闭环的是哪个问题。')
    lines.push('- 工作进展中的日期、金额、人名、系统名、数量必须来自素材；不要自行补单位（素材只写「188」就保留原文，除非背景口径明确给出单位）。')
    lines.push('- 「问题与风险」只写截至生成时仍未解决、且有素材依据的问题；「下一步计划」不得要求去做已完成的事。')
    lines.push('')
    lines.push('## 范围与规模')
    const openCount = todoItems.filter((item) => item.status === 'open').length
    const doneCount = todoItems.filter((item) => item.status === 'done').length
    lines.push('- 时间：' + range.from + ' 至 ' + range.to)
    lines.push('- 日志：' + files.length + ' 篇；待办池相关待办：' + todoItems.length + ' 条（未完成 ' + openCount + '；已完成 ' + doneCount + '）')
    lines.push('- 日志素材：原文 ' + logMeta.originalChars + ' 字符；本 prompt 使用 ' + logMaterial.length + ' 字符' + (logMeta.compressed ? '（逐窗多轮压缩 ' + logMeta.rounds + ' 轮，共 ' + logMeta.windows + ' 个窗口，已覆盖全部原始日志）' : '（完整原文，未截断）'))
    lines.push('')
    if (todoItems.length > 0) {
      lines.push('## 待办池当前状态（唯一事实源，优先级高于日志里的历史说法）')
      for (const item of todoItems) {
        const statusText = item.status === 'done' ? '已完成' : item.status === 'cancelled' ? '已取消' : item.status === 'carried' ? '已结转' : '未完成'
        const extras = []
        if (item.ageDays > 0) extras.push('滞留 ' + item.ageDays + ' 天')
        if (item.priority) extras.push('优先级 ' + item.priority)
        if (item.dueDate) extras.push('截止 ' + item.dueDate)
        lines.push('- [' + statusText + '] ' + item.date + ' ' + item.title + (extras.length > 0 ? '｜' + extras.join('｜') : ''))
        for (const note of item.progress || []) {
          lines.push('  - ' + (note.stamp ? note.stamp + ' ' : '') + note.text)
        }
      }
      lines.push('')
    } else {
      lines.push('## 待办池当前状态', '- 本次范围内没有相关的待办池条目。', '')
    }
    if (backgroundSections && backgroundSections.length > 0) {
      lines.push('## 背景口径（项目主轴：已定结论 / 关键数据）')
      lines.push('> 这部分只用于校对名称、金额单位与已确认状态；不是本周新增事项，不要写进「工作进展」的日期条目。')
      for (const section of backgroundSections) {
        lines.push('### ' + (section.heading || '项目主轴'))
        lines.push(section.text)
      }
      lines.push('')
    }
    lines.push('## 日志素材（按日期；' + (logMeta.compressed ? '多轮压缩稿，覆盖全部原始日志' : '完整原文') + '）')
    lines.push(logMaterial)
    return lines.join('\n')
  }

  async function buildWeekly(range) {
    const snapshot = await overview(true)
    const allSections = snapshot && snapshot.ok ? indexCache.sections : []
    const sections = allSections
      .filter((section) => section.date >= range.from && section.date <= range.to && /日志/.test(section.dir))
      .sort((left, right) => String(left.date).localeCompare(String(right.date)) || left.line - right.line)
    const files = [...new Set(sections.map((section) => section.path))]

    // 待办池是待办状态的唯一事实源。日志里的「待办」小节早已废弃，绝不能再按日志里的旧说法判断状态。
    // 选取：所有当前未完成待办 + 本周有来源/有进展的已完成（或其他终态）待办。
    const todoInRange = (item) => {
      if (item.date >= range.from && item.date <= range.to) return true
      const year = range.from.slice(0, 4)
      for (const note of item.progress || []) {
        const match = /^(\d{2})-(\d{2})/.exec(note.stamp || '')
        if (!match) continue
        let day = year + '-' + match[1] + '-' + match[2]
        if (day < range.from && range.from.slice(5) > range.to.slice(5)) {
          day = (Number(year) + 1) + '-' + match[1] + '-' + match[2]
        }
        if (day >= range.from && day <= range.to) return true
      }
      return false
    }
    const allTodos = (snapshot && snapshot.todos) || []
    const todoItems = allTodos.filter((item) => item.status === 'open' || todoInRange(item))
    const backgroundSections = allSections.filter(
      (section) => /(^|\/)项目主轴\.md$/.test(section.path || '') && /已定结论|关键数据/.test(section.heading || ''),
    )

    const stats = {
      files: files.length,
      progress: sections.filter((section) => (section.heading || '') === '进展').length,
      risk: sections.filter((section) => (section.heading || '') === '问题与风险').length,
      todos: todoItems.length,
      openTodos: todoItems.filter((item) => item.status === 'open').length,
    }
    if (files.length === 0) return { text: '', stats }

    // 经济性：当前日志能装下就一次全文送入；只有超过约 26,000 字符时才分窗多轮压缩，
    // 不再在 30,000 字符处静默截断后面的日志。
    const rawLogMaterial = buildWeeklyLogMaterial(sections)
    let logMaterial = rawLogMaterial
    let logRounds = 0
    let logWindows = 0
    while (logMaterial.length > 26000 && logRounds < 3) {
      const parts = splitIntoWindows(logMaterial, 9000)
      if (parts.length <= 1) break
      const notes = []
      for (let index = 0; index < parts.length; index += 1) {
        const note = await askModel(
          [
            '你在压缩周报的日志素材。下面是按日期排列的日志窗口，第 ' + (index + 1) + '/' + parts.length + ' 段。',
            '只做压缩，不评价、不建议、不新增事实。保留周报需要的事实：',
            '· 日期、人名、系统名、金额、数量、公司/供应商名；',
            '· 做了什么进展、得到什么结论/结果、存在什么风险、会议结论、待办状态；',
            '· 同一事项旧说法被新记录更新时，只写最新状态（已完成/已确认/已解决不得写成未闭环）。',
            '用 300–600 字简洁 Markdown 要点输出。',
            '',
            parts[index],
          ].join('\n'),
          1100,
          'off',
        )
        if (note) notes.push(note)
      }
      if (notes.length === 0) break
      logMaterial = notes.join('\n\n')
      logWindows += parts.length
      logRounds += 1
    }
    const logMeta = { originalChars: rawLogMaterial.length, compressed: logRounds > 0, rounds: logRounds, windows: logWindows }
    const prompt = buildWeeklyPrompt(range, files, todoItems, backgroundSections, logMaterial, logMeta)
    // 不能只看「有 4 个标题」：模型可能把「四、会议与沟通」写到一半就截断。
    // 必须五个小节齐全、每节都有实质内容，且不是 max-tokens 截断，才允许保存。
    const requiredHeads = ['## 一、工作进展', '## 二、问题与风险', '## 三、待办与跟进', '## 四、会议与沟通', '## 五、下一步计划']
    const isCompleteWeeklyDraft = (text) => {
      const normalized = String(text || '').replace(/\r\n?/g, '\n').trim()
      if (normalized.replace(/\s+/g, '').length < 500) return false
      const positions = requiredHeads.map((head) => normalized.indexOf(head))
      if (positions.some((position, index) => position < 0 || (index > 0 && position <= positions[index - 1]))) return false
      for (let index = 0; index < requiredHeads.length; index += 1) {
        const start = positions[index] + requiredHeads[index].length
        const end = index + 1 < positions.length ? positions[index + 1] : normalized.length
        const sectionBody = normalized.slice(start, end).replace(/\s+/g, '')
        if (sectionBody.length < 10) return false
      }
      return true
    }
    let draft = ''
    let lastError = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        draft = await generateWithModel(prompt, attempt === 0 ? 8000 : 16000, attempt === 0 ? 'low' : 'off')
        const complete = isCompleteWeeklyDraft(draft) && modelDebug.finish !== 'max-tokens'
        if (draft && complete) break
        draft = ''
        lastError = Object.assign(new Error('incomplete'), { code: 'incomplete' })
      } catch (error) {
        lastError = error
        draft = ''
        if (error && error.code === 'no-model') break
      }
    }
    if (!draft) {
      const error = lastError || Object.assign(new Error('empty-draft'), { code: 'empty-draft' })
      if (!error.code) error.code = 'empty-draft'
      throw error
    }

    const body = normalizeMarkdown(draft.replace(/^#\s+.*\n?/, ''))
    const statusCounts = { open: 0, done: 0, cancelled: 0, carried: 0 }
    for (const item of todoItems) statusCounts[item.status] = (statusCounts[item.status] || 0) + 1
    const statusSummary = ['未完成 ' + statusCounts.open, '已完成 ' + statusCounts.done]
    if (statusCounts.cancelled > 0) statusSummary.push('已取消 ' + statusCounts.cancelled)
    if (statusCounts.carried > 0) statusSummary.push('已结转 ' + statusCounts.carried)
    const lines = []
    lines.push('# 工作汇报（' + monthDay(range.from) + ' 至 ' + monthDay(range.to) + '）')
    lines.push('')
    lines.push('> 由「我的知识库」调用模型基于 ' + files.length + ' 篇日志及待办池生成于 ' + localStamp(new Date().toISOString()) + ' · 覆盖 ' + range.from + ' 至 ' + range.to)
    lines.push('')
    lines.push(body)
    lines.push('')
    lines.push('## 附：数据概览')
    lines.push('')
    lines.push('- 日志：' + files.length + ' 篇')
    lines.push('- 进展小节：' + stats.progress + ' 段；风险小节：' + stats.risk + ' 段')
    lines.push('- 待办（待办池）：' + todoItems.length + ' 条（' + statusSummary.join('、') + '）')
    lines.push('')
    lines.push('> 素材来源：' + files.join('、') + '、' + paths.todoPool)
    lines.push('> 待办状态以生成时的待办池为准（' + paths.todoPool + '）。')
    lines.push('')

    return { text: lines.join('\n'), stats }
  }

  async function saveWeekly(rangeInput) {
    const range = normalizeRange(rangeInput && rangeInput.from, rangeInput && rangeInput.to)
    const built = await buildWeekly(range)
    if (built.stats.files === 0) {
      const error = new Error('no-logs')
      error.code = 'no-logs'
      throw error
    }
    const folder = await currentReportFolder()
    const base = range.to + '-工作汇报-' + range.from + '至' + range.to
    const rootStat = await fs.stat(root).catch(() => null)
    if (!rootStat) {
      const error = new Error('root-missing')
      error.code = 'root-missing'
      throw error
    }
    let relative = folder + '/' + base + '.md'
    let suffix = 2
    while (true) {
      const exists = await fs.stat(path.resolve(root, relative)).then(() => true, () => false)
      if (!exists) break
      relative = folder + '/' + base + '-' + suffix + '.md'
      suffix += 1
    }
    const absolute = path.resolve(root, relative)
    await fs.mkdir(path.dirname(absolute), { recursive: true })
    await fs.writeFile(absolute, built.text, 'utf8')
    return { path: relative, from: range.from, to: range.to, stats: built.stats }
  }

  async function enqueue(task) {
    const queued = writeQueue.then(task, task)
    writeQueue = queued.catch(() => {})
    return queued
  }

  async function handleWeekly(rawBody) {
    let payload = {}
    try {
      payload = rawBody ? JSON.parse(rawBody) : {}
    } catch {
      return failure('bad-json', 400)
    }
    try {
      const saved = await enqueue(() => saveWeekly(payload))
      cache = { at: 0, value: null }
      return json({ ok: true, ...saved })
    } catch (error) {
      const code = (error && error.code) || 'write-failed'
      if (code === 'root-missing') return failure('root-missing', 409)
      if (code === 'no-logs') return failure('no-logs', 409)
      if (code === 'no-model') return failure('no-model', 409, { message: '未配置可用的模型，无法生成汇报草稿' })
      return failure(code, 500, { message: String((error && error.message) || error) })
    }
  }

  async function handleSearch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return failure('method-not-allowed', 405)
    try {
      const url = new URL(request.url)
      const query = (url.searchParams.get('q') || '').trim()
      if (!query) return json({ ok: true, query: '', total: 0, files: [], hits: [] })
      const from = url.searchParams.get('from') || ''
      const to = url.searchParams.get('to') || ''
      const dir = url.searchParams.get('dir') || ''
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 12, 1), 30)
      const sections = await sectionsNow()
      const all = searchSections(sections, query, { from, to, dir })
      const needle = query.toLowerCase()
      const files = [...new Set(sections.map((section) => section.path))]
        .filter((path) => path.toLowerCase().indexOf(needle) !== -1)
        .slice(0, 12)
      return json({ ok: true, query, total: all.length, files, hits: all.slice(0, limit) })
    } catch (error) {
      return failure('search-failed', 500, { message: String((error && error.message) || error) })
    }
  }

  async function handle(request) {
    let pathname = ''
    try {
      pathname = new URL(request.url).pathname
    } catch {
      return failure('bad-request', 400)
    }
    if (pathname === '/kb-api/overview') return handleOverview(request)
    if (pathname === '/kb-api/file') return handleFile(request)
    if (pathname === '/kb-api/report') return handleReport(request)
    if (pathname === '/kb-api/kbanalysis/file') return handleKbAnalysisFile(request)
    if (pathname === '/kb-api/kbanalysis') return json({ ok: true, job: kbJobView(), reports: await listKbReports() })
    if (pathname === '/kb-api/search') return handleSearch(request)
    if (pathname === '/kb-api/settings') return handleSettingsGet()
    if (pathname === '/kb-api/tasks') return handleTasksGet()
    if (pathname === '/kb-api/log') return json(await logToday())
    return failure('not-found', 404)
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/kb-api',
    handler: (req, res) => handleHttp(req, res),
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'kb_search',
    description:
      'Search the local Markdown knowledge base (work logs, reports, reference notes) by keyword. ' +
      'Returns matching sections with file path, date, heading, line number and a snippet. ' +
      'Use it to find which daily log or note mentioned a topic, supplier, number or decision.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords; separate multiple words with spaces. Chinese and English are both fine.' },
        dateFrom: { type: 'string', description: 'Only sections dated on or after this day, YYYY-MM-DD.' },
        dateTo: { type: 'string', description: 'Only sections dated on or before this day, YYYY-MM-DD.' },
        dir: { type: 'string', description: 'Restrict to one top-level folder name, for example "1-工作日志".' },
        limit: { type: 'integer', description: 'Maximum hits to return, 1-30 (default 12).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(args, value) {
        try {
          const hits = value && Array.isArray(value.hits) ? value.hits : []
          const query = (args && args.query) || ''
          if (hits.length === 0) return [{ type: 'text', text: '未找到与「' + query + '」相关的笔记。' }]
          const body = hits
            .map((hit) => '- ' + hit.path + ' · ' + hit.date + (hit.heading ? ' · ' + hit.heading : '') + '\n  ' + hit.snippet)
            .join('\n')
          return [{ type: 'text', text: '共 ' + (value.total || hits.length) + ' 处命中「' + query + '」：\n' + body }]
        } catch {
          return [{ type: 'text', text: '搜索完成，但结果格式化失败。' }]
        }
      },
    },
    async execute(args) {
      const query = String((args && args.query) || '').trim()
      if (!query) throw new Error('query 不能为空')
      const sections = await sectionsNow()
      const all = searchSections(sections, query, {
        from: args && args.dateFrom,
        to: args && args.dateTo,
        dir: args && args.dir,
      })
      const limit = Math.min(Math.max(Number(args && args.limit) || 12, 1), 30)
      return { query, total: all.length, hits: all.slice(0, limit) }
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'kb_weekly',
    description:
      'Generate an AI-written work-report draft (Markdown) from the daily logs of a date range and the current todo pool (the source of truth for todo statuses), and save it into the report folder. ' +
      'The draft summarizes progress, risks, to-dos and meetings thematically instead of copying the logs, and appends a data appendix. ' +
      'Returns the saved path and counts.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date YYYY-MM-DD. Omit for this week (Monday).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD. Omit for today.' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(args, value) {
        try {
          if (!value || !value.path) return [{ type: 'text', text: '汇报草稿生成失败。' }]
          const stats = value.stats || {}
          return [
            {
              type: 'text',
              text:
                '已生成汇报草稿：' + value.path + '\n日志 ' + stats.files + ' 篇；进展 ' + stats.progress + ' 段；风险 ' + stats.risk +
                ' 段；待办 ' + stats.todos + ' 条（未完成 ' + stats.openTodos + '）。',
            },
          ]
        } catch {
          return [{ type: 'text', text: '汇报草稿已生成，但结果格式化失败。' }]
        }
      },
    },
    async execute(args) {
      const saved = await enqueue(() => saveWeekly({ from: args && args.from, to: args && args.to }))
      cache = { at: 0, value: null }
      return saved
    },
  }))
}

function pickRoot(value) {
  if (typeof value === 'string' && value.trim() !== '') return path.resolve(value.trim())
  return ''
}

function pickFolder(value) {
  if (typeof value !== 'string') return ''
  const folder = value
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .replace(/\/+$/, '')
  if (!folder || folder.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return ''
  }
  return folder
}

function pickTopics(value) {
  if (!Array.isArray(value)) return DEFAULT_TOPICS
  const topics = value
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
  return topics.length > 0 ? topics : DEFAULT_TOPICS
}

function positive(value, fallback, max) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return fallback
  return Math.min(Math.floor(number), max)
}
