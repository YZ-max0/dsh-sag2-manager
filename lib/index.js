/**
 * SAG2 Manager — Host half.
 *
 * Serves the browser half (a Settings section "SAG2 知识库" and a composer picker) with routes:
 *   GET  /sag2-manager/state                  -> libraries + documents from the SAG2 SQLite index
 *   POST /sag2-manager/import?library=&name=  -> ingest one uploaded file body into one library
 *   POST /sag2-manager/libraries              -> register an (empty) library name in <home>/data/libraries.json
 *   POST /sag2-manager/libraries/delete       -> delete a library: deactivate its documents and unregister it
 *   POST /sag2-manager/documents/delete       -> delete one document (source) from one library
 *   GET  /sag2-manager/session?sessionId=     -> per-conversation library selection + available libraries
 *   POST /sag2-manager/session                -> persist one conversation's library selection
 *
 * Also registers the six `sag2_*` Host tools. They are Host tools rather than MCP tools because
 * only a Host tool sees the calling Session (`exec.agent.id`), which is what makes the
 * per-conversation library selection real. SAG2 runs in a long-lived Python worker process
 * (scripts/worker.py, JSON lines over stdio) started when the plugin is applied.
 *
 * SAG2 only knows a library once a document carries its creator_id, so an empty library is
 * kept in a small registry next to sag.db and merged into the state response.
 */
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-sag2-manager'
export const inject = ['webServer', 'tools']

const API_PREFIX = '/sag2-manager'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPTS = path.join(HERE, '..', 'scripts')
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024
const HELPER_TIMEOUT_MS = 300000
const WORKER_PATH = path.join(SCRIPTS, 'worker.py')
const SESSION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/
const SESSION_CAP = 500
const SUPPORTED_SUFFIXES = new Set(['.md', '.markdown', '.txt', '.rst', '.pdf', '.docx', '.xlsx', '.xls', '.pptx', '.csv'])

class UserError extends Error {}

/** @param {unknown} error */
function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

/** @param {string} home */
function pythonPath(home) {
  return process.platform === 'win32'
    ? path.join(home, '.venv', 'Scripts', 'python.exe')
    : path.join(home, '.venv', 'bin', 'python')
}

/** @param {string} home */
function hasVenvPython(home) {
  try {
    return existsSync(pythonPath(home))
  } catch {
    return false
  }
}

/**
 * Where the local SAG2 install lives. Order: explicit config, SAG2_HOME env, the runtime
 * home bundled inside this package (<repo>/sag2), a sibling of the plugin's directory tree
 * (…/Harness-spaces/sag2 next to …/Harness-spaces/<plugins>/<pkg>), then ~/Harness-spaces/sag2.
 * The first candidate whose venv python exists wins.
 * When nothing exists the first candidate is returned so the error names a concrete path.
 * @param {unknown} config @param {string[]} [extra] @returns {{home: string, tried: string[]}}
 */
export function resolveSag2Home(config, extra) {
  const candidates = []
  const configured = config && typeof config === 'object' && typeof config.sag2Home === 'string' ? config.sag2Home.trim() : ''
  if (configured !== '') return { home: path.resolve(configured), tried: [path.resolve(configured)] }
  const fromEnv = typeof process.env.SAG2_HOME === 'string' ? process.env.SAG2_HOME.trim() : ''
  if (fromEnv !== '') candidates.push(path.resolve(fromEnv))
  candidates.push(path.resolve(HERE, '..', 'sag2'))
  candidates.push(path.resolve(HERE, '..', '..', '..', 'sag2'))
  candidates.push(path.resolve(HERE, '..', '..', '..', 'Harness-spaces', 'sag2'))
  candidates.push(path.resolve(homedir(), 'Harness-spaces', 'sag2'))
  for (const value of extra || []) {
    if (typeof value === 'string' && value.trim() !== '') candidates.push(path.resolve(value))
  }
  const tried = [...new Set(candidates)]
  const found = tried.find(hasVenvPython)
  return { home: found === undefined ? tried[0] : found, tried }
}

/** @param {string} home */
function registryPath(home) {
  return path.join(home, 'data', 'libraries.json')
}

/**
 * Sorted library rows for the page: everything SAG2 has in sag.db plus registered names
 * that have no document yet (documents: 0, chunks: 0).
 * @param {{ name?: unknown, documents?: unknown, chunks?: unknown }[]} dbLibraries
 * @param {string[]} registered
 * @returns {{ name: string, documents: number, chunks: number }[]}
 */
export function mergeLibraries(dbLibraries, registered) {
  const byName = new Map()
  for (const lib of Array.isArray(dbLibraries) ? dbLibraries : []) {
    const name = String(lib && lib.name !== undefined ? lib.name : '').trim()
    if (name === '') continue
    byName.set(name, { name, documents: Number(lib.documents) || 0, chunks: Number(lib.chunks) || 0 })
  }
  for (const raw of Array.isArray(registered) ? registered : []) {
    const name = String(raw).trim()
    if (name !== '' && !byName.has(name)) byName.set(name, { name, documents: 0, chunks: 0 })
  }
  return [...byName.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
}

/** @param {string} home @returns {Promise<string[]>} */
async function readRegistry(home) {
  const file = registryPath(home)
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return []
    throw new UserError('读取分区登记失败：' + path.basename(file) + '：' + errorText(error))
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    // shortcut: a damaged registry is treated as empty instead of failing the whole page; names of
    // libraries that already have documents are still listed from sag.db. Upgrade to a backup+repair
    // when the registry starts holding more than empty-library names.
    return []
  }
  const list = parsed && Array.isArray(parsed.libraries) ? parsed.libraries : []
  return list.filter((name) => typeof name === 'string' && name.trim() !== '').map((name) => name.trim())
}

/** @param {string} home @param {string[]} names */
async function writeRegistry(home, names) {
  const file = registryPath(home)
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid + '.tmp'
  await writeFile(tmp, JSON.stringify({ version: 1, libraries: names }, null, 2) + '\n', 'utf8')
  await rename(tmp, file)
}

/** Per-home promise chain so two concurrent creates cannot overwrite each other's list. */
const registryLocks = new Map()

/**
 * @template T
 * @param {string} home @param {() => Promise<T>} task @returns {Promise<T>}
 */
function withRegistryLock(home, task) {
  const previous = registryLocks.get(home) || Promise.resolve()
  const run = previous.then(task, task)
  const settled = run.then(() => {}, () => {})
  registryLocks.set(home, settled)
  void settled.then(() => { if (registryLocks.get(home) === settled) registryLocks.delete(home) })
  return run
}

/**
 * Register a library name so it shows up before any document exists in it.
 * Idempotent: registering an existing name returns created: false.
 * @param {string} home @param {unknown} rawName @returns {Promise<{ ok: true, name: string, created: boolean }>}
 */
async function registerLibrary(home, rawName) {
  if (typeof rawName !== 'string') throw new UserError('缺少分区名')
  const name = rawName.trim()
  if (name === '') throw new UserError('分区名不能为空')
  validateLibraryName(name)
  return withRegistryLock(home, async () => {
    const names = await readRegistry(home)
    if (names.includes(name)) return { ok: true, name, created: false }
    names.push(name)
    await writeRegistry(home, names)
    return { ok: true, name, created: true }
  })
}

/** Per-home promise chain for session-selection writes. */
const sessionLocks = new Map()

/** @template T @param {string} home @param {() => Promise<T>} task @returns {Promise<T>} */
function withSessionLock(home, task) {
  const previous = sessionLocks.get(home) || Promise.resolve()
  const run = previous.then(task, task)
  const settled = run.then(() => {}, () => {})
  sessionLocks.set(home, settled)
  void settled.then(() => { if (sessionLocks.get(home) === settled) sessionLocks.delete(home) })
  return run
}

/** @param {string} home */
function sessionPath(home) {
  return path.join(home, 'data', 'sessions.json')
}

/** @param {unknown} value */
function isValidSessionId(value) {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value)
}

/** @param {string} home @returns {Promise<Record<string, string[]>>} */
async function readSessionMap(home) {
  let text
  try {
    text = await readFile(sessionPath(home), 'utf8')
  } catch {
    return {}
  }
  let parsed
  try { parsed = JSON.parse(text) } catch { return {} }
  const sessions = parsed && parsed.sessions
  if (sessions === null || typeof sessions !== 'object' || Array.isArray(sessions)) return {}
  const clean = {}
  for (const [sessionId, names] of Object.entries(sessions)) {
    if (!isValidSessionId(sessionId)) continue
    if (!Array.isArray(names)) continue
    clean[sessionId] = [...new Set(names.filter((name) => typeof name === 'string' && name !== ''))]
  }
  return clean
}

/** @param {string} home @param {Record<string, string[]>} sessions */
async function writeSessionMap(home, sessions) {
  const file = sessionPath(home)
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid + '.tmp'
  await writeFile(tmp, JSON.stringify({ version: 1, sessions }, null, 2) + '\n', 'utf8')
  await rename(tmp, file)
}

/** @param {string} home @param {string} sessionId */
export async function readSessionSelection(home, sessionId) {
  const sessions = await readSessionMap(home)
  return Object.hasOwn(sessions, sessionId) ? sessions[sessionId] : undefined
}

/** @param {string} home @param {string} sessionId @param {string[]} names */
export async function writeSessionSelection(home, sessionId, names) {
  return await withSessionLock(home, async () => {
    const sessions = await readSessionMap(home)
    delete sessions[sessionId]
    sessions[sessionId] = names
    const keys = Object.keys(sessions)
    for (const stale of keys.slice(0, Math.max(0, keys.length - SESSION_CAP))) delete sessions[stale]
    await writeSessionMap(home, sessions)
    return names
  })
}

/** The library names the current index actually has (registry + documents). @param {string} home */
async function knownLibraries(home) {
  const value = parseHelperJson(await runHelper('state.py', [home], home))
  if (value.ok !== true) throw new UserError(typeof value.error === 'string' ? value.error : '读取 SAG2 索引失败')
  const registered = await readRegistry(home)
  return mergeLibraries(Array.isArray(value.libraries) ? value.libraries : [], registered)
}

/** @param {import('node:http').IncomingMessage} req @param {number} [limit] @returns {Promise<any>} */
function readJsonBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let failed = false
    req.on('data', (chunk) => {
      if (failed) return
      size += chunk.length
      if (size > limit) {
        failed = true
        reject(new UserError('请求体过大'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (failed) return
      if (size === 0) { resolve(null); return }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { reject(new UserError('请求体不是合法 JSON')) }
    })
    req.on('error', (error) => { if (!failed) { failed = true; reject(new UserError('读取请求体失败：' + errorText(error))) } })
  })
}

/** @param {string} text */
function lastLine(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const last = lines.length > 0 ? lines[lines.length - 1] : ''
  return last.length > 300 ? last.slice(0, 300) : last
}

/** @param {string} script @param {string[]} args @param {string} home @param {string} [input] @returns {Promise<string>} */
function runHelper(script, args, home, input) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(pythonPath(home), ['-X', 'utf8', path.join(SCRIPTS, script), ...args], {
        cwd: home,
        env: {
          ...process.env,
          SAG2_HOME: home,
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          HF_HUB_OFFLINE: '1',
          HF_HUB_DISABLE_TELEMETRY: '1',
        },
        windowsHide: true,
      })
    } catch (error) {
      reject(new UserError('无法启动 SAG2 的 Python：' + errorText(error)))
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      child.kill()
      finish(new UserError('SAG2 处理超时（' + Math.round(HELPER_TIMEOUT_MS / 1000) + ' 秒）'))
    }, HELPER_TIMEOUT_MS)
    function finish(error, value) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(value === undefined ? '' : value)
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-2000000) })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8000) })
    child.on('error', error => finish(new UserError('无法启动 SAG2 的 Python：' + errorText(error))))
    child.on('close', code => {
      if (code !== 0) {
        const detail = lastLine(stderr) || lastLine(stdout)
        finish(new UserError(detail === '' ? 'SAG2 处理失败（退出码 ' + code + '）' : detail))
        return
      }
      finish(null, stdout)
    })
    if (input === undefined) child.stdin.end()
    else child.stdin.end(input, 'utf8')
  })
}

/** @param {string} stdout */
function parseHelperJson(stdout) {
  const lines = stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const value = JSON.parse(lines[i])
      if (value !== null && typeof value === 'object') return value
    } catch { /* not the payload line; keep looking */ }
  }
  throw new UserError('SAG2 返回了无法解析的结果')
}

/**
 * One long-lived SAG2 worker per runtime home. Started when the plugin is applied (or on the
 * first call if that failed), so the slow Python/SAG2 imports happen at startup, not on the
 * first search. Requests are multiplexed by id; a crash rejects only the in-flight calls.
 */
class WorkerClient {
  /** @param {string} home @param {string} python */
  constructor(home, python) {
    this.home = home
    this.python = python
    this.child = null
    this.nextId = 1
    this.pending = new Map()
    this.stderr = ''
    this.closed = false
  }

  /** @param {string} op @param {object} args @param {number} [timeoutMs] @returns {Promise<any>} */
  call(op, args, timeoutMs = HELPER_TIMEOUT_MS) {
    if (this.closed) return Promise.reject(new UserError('SAG2 worker 已关闭'))
    this.ensureStarted()
    const id = this.nextId
    this.nextId += 1
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        reject(new UserError('SAG2 处理超时（' + Math.round(timeoutMs / 1000) + ' 秒）'))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.child.stdin.write(JSON.stringify({ id, op, args: args || {} }) + '\n')
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new UserError('无法写入 SAG2 worker：' + errorText(error)))
      }
    })
  }

  ensureStarted() {
    if (this.child !== null && this.child.exitCode === null && !this.child.killed) return
    let child
    try {
      child = spawn(this.python, ['-X', 'utf8', WORKER_PATH], {
        cwd: this.home,
        env: {
          ...process.env,
          SAG2_HOME: this.home,
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          HF_HUB_OFFLINE: '1',
          HF_HUB_DISABLE_TELEMETRY: '1',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      this.failAll('无法启动 SAG2 worker：' + errorText(error))
      return
    }
    this.child = child
    this.stderr = ''
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf('\n')
        if (line === '') continue
        let frame
        try { frame = JSON.parse(line) } catch { continue }
        const entry = this.pending.get(frame.id)
        if (entry === undefined) continue
        this.pending.delete(frame.id)
        clearTimeout(entry.timer)
        if (frame.ok === true) entry.resolve(frame.result)
        else entry.reject(new UserError(typeof frame.error === 'string' ? frame.error : 'SAG2 处理失败'))
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk).slice(-8000) })
    const dropChild = () => {
      if (this.child === child) this.child = null
      try { child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy() } catch { /* already closed */ }
    }
    child.on('error', (error) => {
      dropChild()
      this.failAll('无法启动 SAG2 worker：' + errorText(error))
    })
    child.on('exit', (code) => {
      dropChild()
      this.failAll('SAG2 worker 已退出（退出码 ' + code + '）' + (lastLine(this.stderr) === '' ? '' : '：' + lastLine(this.stderr)))
    })
  }

  /** @param {string} message */
  failAll(message) {
    if (this.pending.size === 0) return
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new UserError(message))
      this.pending.delete(id)
    }
  }

  close() {
    this.closed = true
    const child = this.child
    this.child = null
    this.failAll('SAG2 worker 已关闭')
    if (child !== null && child.exitCode === null) {
      try { child.stdin.end(); child.kill() } catch { /* already gone */ }
    }
  }
}

const workerClients = new Map()

/** @param {string} home @param {string} python */
function workerFor(home, python) {
  let client = workerClients.get(home)
  if (client === undefined || client.python !== python) {
    client = new WorkerClient(home, python)
    workerClients.set(home, client)
  }
  return client
}

/** @param {string} home */
async function readState(home) {
  const stdout = await runHelper('state.py', [home], home)
  const value = parseHelperJson(stdout)
  if (value.ok !== true) throw new UserError(typeof value.error === 'string' ? value.error : '读取 SAG2 索引失败')
  const registered = await readRegistry(home)
  return {
    ok: true,
    dbPath: typeof value.dbPath === 'string' ? value.dbPath : '',
    libraries: mergeLibraries(Array.isArray(value.libraries) ? value.libraries : [], registered),
    documents: Array.isArray(value.documents) ? value.documents : [],
  }
}

/** @param {string} value */
function validateLibraryName(value) {
  if (/[\\/\0]/.test(value)) throw new UserError('分区名不能包含 / 或 \\')
  if (value.length > 80) throw new UserError('分区名不能超过 80 个字符')
  if (value === '.' || value === '..') throw new UserError('分区名不能是 . 或 ..')
  return value
}

/** @param {unknown} raw @returns {string} */
function normalizeLibrary(raw) {
  if (raw === undefined || raw === null) return 'default'
  if (typeof raw !== 'string') throw new UserError('分区名必须是文本')
  const value = raw.trim()
  if (value === '') return 'default'
  return validateLibraryName(value)
}

/** @param {unknown} raw @returns {string} */
function safeFileName(raw) {
  if (typeof raw !== 'string') throw new UserError('缺少文件名')
  const base = path.basename(raw.trim())
  if (base === '' || base === '.' || base === '..') throw new UserError('缺少文件名')
  if (/[\0]/.test(base)) throw new UserError('文件名包含非法字符')
  const suffix = path.extname(base).toLowerCase()
  if (!SUPPORTED_SUFFIXES.has(suffix)) throw new UserError('不支持的文件类型：' + (suffix === '' ? '（无扩展名）' : suffix))
  return base
}

/** @param {import('node:http').IncomingMessage} req @param {string} dest @returns {Promise<number>} */
function saveBody(req, dest) {
  return new Promise((resolve, reject) => {
    const out = createWriteStream(dest)
    let size = 0
    let settled = false
    function fail(error) {
      if (settled) return
      settled = true
      req.off('data', onData)
      out.destroy()
      reject(error)
    }
    function onData(chunk) {
      size += chunk.length
      if (size > MAX_UPLOAD_BYTES) {
        fail(new UserError('文件超过 ' + Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)) + ' MB 上限'))
        return
      }
      if (!out.write(chunk)) {
        req.pause()
        out.once('drain', () => { req.resume() })
      }
    }
    req.on('data', onData)
    req.on('end', () => {
      if (settled) return
      out.end(() => {
        if (settled) return
        settled = true
        resolve(size)
      })
    })
    req.on('error', error => fail(new UserError('上传中断：' + errorText(error))))
    out.on('error', error => fail(new UserError('写入临时文件失败：' + errorText(error))))
  })
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} value */
function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

/**
 * Validate the request shape, spool the upload, then resolve the SAG2 install and ingest.
 * Validation and the empty-file check happen before `requireHome()` so a bad request does
 * not depend on SAG2 being present.
 * @param {() => string} requireHome @param {unknown} rawLibrary @param {unknown} rawName @param {import('node:http').IncomingMessage} req
 */
async function importUpload(requireHome, rawLibrary, rawName, req) {
  const library = normalizeLibrary(rawLibrary)
  const fileName = safeFileName(rawName)
  const title = path.basename(fileName, path.extname(fileName))
  const dir = await mkdtemp(path.join(tmpdir(), 'sag2-manager-'))
  try {
    const bytes = await saveBody(req, path.join(dir, fileName))
    if (bytes === 0) throw new UserError('文件是空的')
    const home = requireHome()
    const value = await workerFor(home, pythonPath(home)).call('ingest_file', { path: path.join(dir, fileName), library, title })
    if (value && typeof value.error === 'string') throw new UserError(value.error)
    return {
      ok: true,
      library: typeof value.library === 'string' ? value.library : library,
      title: typeof value.title === 'string' ? value.title : title,
      chunks: typeof value.chunks === 'number' ? value.chunks : 0,
      converter: typeof value.converter === 'string' ? value.converter : '',
      sourceId: typeof value.source_id === 'string' ? value.source_id : '',
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** @param {string} home @param {unknown} rawLibrary @param {unknown} rawSourceId */
async function deleteDocument(home, rawLibrary, rawSourceId) {
  const library = typeof rawLibrary === 'string' ? rawLibrary.trim() : ''
  if (library === '') throw new UserError('缺少分区名')
  validateLibraryName(library)
  const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : ''
  if (sourceId === '') throw new UserError('缺少 sourceId')
  return await workerFor(home, pythonPath(home)).call('delete_document', { library, sourceId })
}

/** @param {string} home @param {unknown} rawName */
async function deleteLibrary(home, rawName) {
  if (typeof rawName !== 'string') throw new UserError('缺少分区名')
  const name = rawName.trim()
  if (name === '') throw new UserError('分区名不能为空')
  validateLibraryName(name)
  const result = await workerFor(home, pythonPath(home)).call('delete_library', { library: name })
  if (result && result.error) throw new UserError(String(result.error))
  // Drop the name from the registry and from every session selection, after the documents are gone.
  await withRegistryLock(home, async () => {
    const names = await readRegistry(home)
    if (names.includes(name)) await writeRegistry(home, names.filter((value) => value !== name))
  })
  await withSessionLock(home, async () => {
    const sessions = await readSessionMap(home)
    let changed = false
    for (const [sessionId, chosen] of Object.entries(sessions)) {
      if (!chosen.includes(name)) continue
      sessions[sessionId] = chosen.filter((value) => value !== name)
      changed = true
    }
    if (changed) await writeSessionMap(home, sessions)
  })
  return { ok: true, library: name, deleted: Number(result && result.deleted) || 0 }
}

/**
 * Register the six SAG2 tools as Host tools.
 *
 * They are Host tools rather than MCP tools because only a Host tool is told which Session
 * called it (`exec.agent.id`), and the per-conversation library selection is keyed by that id.
 * @param {any} ctx @param {() => string} requireHome
 */
function registerTools(ctx, requireHome) {
  const call = async (home, op, args, timeoutMs) => {
    requireHome()
    return await workerFor(home, pythonPath(home)).call(op, args, timeoutMs)
  }
  const render = (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
  ctx.tools.register({
    name: 'sag2_search',
    description:
      'Search the local SAG2 knowledge base and return relevant chunks with source files and scores. '
      + 'The search scope follows the current conversation: pass library to override it, otherwise the '
      + 'libraries ticked for this conversation are searched, then every library when nothing was chosen. '
      + 'The result echoes libraries_used and scope_source so the scope actually used is visible.',
    parameters: {
      query: { type: 'string', required: true, description: 'Natural-language query.' },
      library: { type: 'string', description: 'Restrict to one library, overriding the conversation selection.' },
      top_k: { type: 'integer', description: 'Hits to return, default 8, max 50.' },
      max_hops: { type: 'integer', description: 'Multi-hop expansion rounds, default 2, max 2.' },
      candidate_k: { type: 'integer', description: 'BM25 candidates scored by the reranker, default 30, max 200.' },
    },
    output: { schema: { type: 'object' }, render },
    timeoutMs: 120000,
    async execute(args, exec) {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      if (query.length === 0) throw new Error('query is required')
      const home = requireHome()
      const explicit = typeof args.library === 'string' ? args.library.trim() : ''
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' && isValidSessionId(exec.agent.id) ? exec.agent.id : undefined
      let libraries = null
      let source = 'all'
      if (explicit !== '') {
        libraries = [explicit]
        source = 'argument'
      } else if (sessionId !== undefined) {
        const stored = await readSessionSelection(home, sessionId)
        if (stored !== undefined) {
          libraries = stored
          source = 'session'
        }
      }
      const result = await call(home, 'search', {
        query,
        libraries,
        top_k: typeof args.top_k === 'number' ? args.top_k : 8,
        max_hops: typeof args.max_hops === 'number' ? args.max_hops : 2,
        candidate_k: typeof args.candidate_k === 'number' ? args.candidate_k : 30,
      })
      return { ...result, libraries_used: libraries === null ? 'all' : libraries, scope_source: source }
    },
  })
  ctx.tools.register({
    name: 'sag2_ingest',
    description: 'Add or replace a document in the local SAG2 knowledge base. Same title in the same library replaces the old text.',
    parameters: {
      text: { type: 'string', required: true, description: 'UTF-8 text to store.' },
      title: { type: 'string', required: true, description: 'Document title.' },
      library: { type: 'string', description: 'Target library, defaults to default.' },
    },
    output: { schema: { type: 'object' }, render },
    timeoutMs: 120000,
    async execute(args) {
      return await call(requireHome(), 'ingest', { text: String(args.text || ''), title: String(args.title || ''), library: String(args.library || '') })
    },
  })
  ctx.tools.register({
    name: 'sag2_ingest_file',
    description: 'Ingest one local file into the local SAG2 knowledge base (.md/.markdown/.txt/.rst, or .pdf/.docx/.xlsx/.xls/.pptx/.csv via markitdown). library defaults to the folder name.',
    parameters: {
      path: { type: 'string', required: true, description: 'Path of the file to ingest.' },
      library: { type: 'string', description: 'Target library; defaults to the folder name.' },
      title: { type: 'string', description: 'Document title; defaults to the file name without extension.' },
    },
    output: { schema: { type: 'object' }, render },
    timeoutMs: 120000,
    async execute(args) {
      return await call(requireHome(), 'ingest_file', { path: String(args.path || ''), library: String(args.library || ''), title: String(args.title || '') })
    },
  })
  ctx.tools.register({
    name: 'sag2_import_dir',
    description: 'Ingest every supported file under a folder (recursive). Supported: .md/.markdown/.txt/.rst and .pdf/.docx/.xlsx/.xls/.pptx/.csv (markitdown).',
    parameters: {
      directory: { type: 'string', required: true, description: 'Folder to scan recursively.' },
      library: { type: 'string', description: 'Target library for every file (default: derived from the folder layout).' },
    },
    output: { schema: { type: 'object' }, render },
    timeoutMs: 300000,
    async execute(args) {
      return await call(requireHome(), 'import_dir', { directory: String(args.directory || ''), library: String(args.library || '') })
    },
  })
  ctx.tools.register({
    name: 'sag2_libraries',
    description: 'List the local SAG2 libraries with their document counts.',
    parameters: {},
    output: { schema: { type: 'object' }, render },
    timeoutMs: 30000,
    async execute() {
      return await call(requireHome(), 'libraries', {})
    },
  })
  ctx.tools.register({
    name: 'sag2_stats',
    description: 'Show local SAG2 index status: database path, chunk count, provider, reranker state.',
    parameters: {},
    output: { schema: { type: 'object' }, render },
    timeoutMs: 30000,
    async execute() {
      return await call(requireHome(), 'stats', {})
    },
  })
}

/** @param {any} ctx @param {{ sag2Home?: string }} [config] */
export function apply(ctx, config) {
  // Resolved per request so a venv installed after DSH started is picked up without a reload.
  const requireHome = () => {
    const resolved = resolveSag2Home(config)
    if (!hasVenvPython(resolved.home)) {
      const tried = resolved.tried.join('、')
      throw new UserError('找不到本地 SAG2 的 Python：' + pythonPath(resolved.home) + '（尝试过：' + tried + '）。请在插件配置里设置 sag2Home，或确认 SAG2 已安装。')
    }
    return resolved.home
  }
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: API_PREFIX + '/state',
      handler: async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: '只支持 GET 请求' })
          return
        }
        try {
          sendJson(res, 200, await readState(requireHome()))
        } catch (error) {
          sendJson(res, error instanceof UserError ? 400 : 500, { ok: false, error: errorText(error) })
        }
      },
    }),
    'sag2-manager: state route',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: API_PREFIX + '/import',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: '只支持 POST 请求' })
          return
        }
        try {
          const url = new URL(req.url || '/', 'http://localhost')
          const result = await importUpload(requireHome, url.searchParams.get('library'), url.searchParams.get('name'), req)
          sendJson(res, 200, result)
        } catch (error) {
          req.resume()
          sendJson(res, error instanceof UserError ? 400 : 500, { ok: false, error: errorText(error) })
        }
      },
    }),
    'sag2-manager: import route',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: API_PREFIX + '/libraries',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: '只支持 POST 请求' })
          return
        }
        try {
          const body = await readJsonBody(req)
          if (!body || typeof body !== 'object') throw new UserError('缺少请求体：{ "name": "分区名" }')
          const result = await registerLibrary(requireHome(), body.name)
          sendJson(res, 200, result)
        } catch (error) {
          req.resume()
          sendJson(res, error instanceof UserError ? 400 : 500, { ok: false, error: errorText(error) })
        }
      },
    }),
    'sag2-manager: libraries route',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: API_PREFIX + '/libraries/delete',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: '只支持 POST 请求' })
          return
        }
        try {
          const body = await readJsonBody(req)
          if (!body || typeof body !== 'object') throw new UserError('缺少请求体：{ "name": "分区名" }')
          sendJson(res, 200, await deleteLibrary(requireHome(), body.name))
        } catch (error) {
          req.resume()
          sendJson(res, error instanceof UserError ? 400 : 500, { ok: false, error: errorText(error) })
        }
      },
    }),
    'sag2-manager: library delete route',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: API_PREFIX + '/documents/delete',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: '只支持 POST 请求' })
          return
        }
        try {
          const body = await readJsonBody(req)
          if (!body || typeof body !== 'object') throw new UserError('缺少请求体：{ "library": "分区名", "sourceId": "…" }')
          const result = await deleteDocument(requireHome(), body.library, body.sourceId)
          sendJson(res, 200, { ok: true, ...result })
        } catch (error) {
          req.resume()
          sendJson(res, error instanceof UserError ? 400 : 500, { ok: false, error: errorText(error) })
        }
      },
    }),
    'sag2-manager: document delete route',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: API_PREFIX + '/session',
      handler: async (req, res) => {
        const url = new URL(req.url || '/', 'http://localhost')
        if (req.method === 'GET') {
          const sessionId = url.searchParams.get('sessionId')
          if (!isValidSessionId(sessionId)) {
            sendJson(res, 400, { ok: false, error: 'sessionId 缺失或格式不合法' })
            return
          }
          try {
            const home = requireHome()
            const libraries = await knownLibraries(home)
            const stored = await readSessionSelection(home, sessionId)
            const effective = stored === undefined ? libraries.map((lib) => String(lib.name)) : stored
            const known = new Set(libraries.map((lib) => String(lib.name)))
            sendJson(res, 200, {
              ok: true,
              libraries,
              selected: effective.filter((name) => known.has(name)),
              inherited: stored === undefined,
            })
          } catch (error) {
            sendJson(res, error instanceof UserError ? 400 : 500, { ok: false, error: errorText(error) })
          }
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: '只支持 GET / POST 请求' })
          return
        }
        try {
          const body = await readJsonBody(req)
          if (!body || typeof body !== 'object') throw new UserError('缺少请求体：{ "sessionId": "session-…", "libraries": ["…"] }')
          if (!isValidSessionId(body.sessionId)) throw new UserError('sessionId 缺失或格式不合法')
          if (!Array.isArray(body.libraries)) throw new UserError('libraries 必须是数组')
          const home = requireHome()
          const known = new Set((await knownLibraries(home)).map((lib) => String(lib.name)))
          const requested = [...new Set(body.libraries.filter((name) => typeof name === 'string' && known.has(name)))]
          const selected = await writeSessionSelection(home, body.sessionId, requested)
          sendJson(res, 200, { ok: true, selected, inherited: false })
        } catch (error) {
          req.resume()
          sendJson(res, error instanceof UserError ? 400 : 500, { ok: false, error: errorText(error) })
        }
      },
    }),
    'sag2-manager: session selection route',
  )
  registerTools(ctx, requireHome)
  // Warm the worker at startup (imports only; the reranker model still loads on first search).
  ctx.effect(() => {
    try {
      const resolved = resolveSag2Home(config)
      if (hasVenvPython(resolved.home)) workerFor(resolved.home, pythonPath(resolved.home)).ensureStarted()
    } catch { /* SAG2 not installed yet: the routes report that when used */ }
    return () => { for (const client of workerClients.values()) client.close(); workerClients.clear() }
  }, 'sag2-manager: worker')
}
