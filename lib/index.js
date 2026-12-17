/**
 * SAG2 Manager — Host half.
 *
 * Serves the browser half (a Settings section "SAG2 知识库") with three routes:
 *   GET  /sag2-manager/state                 -> libraries + documents from the SAG2 SQLite index
 *   POST /sag2-manager/import?library=&name= -> ingest one uploaded file body into one library
 *   POST /sag2-manager/libraries             -> register an (empty) library name in <home>/data/libraries.json
 *
 * SAG2 only knows a library once a document carries its creator_id, so an empty library is
 * kept in a small registry next to sag.db and merged into the state response.
 *
 * Reading and ingestion run inside the local SAG2 install (see sag2Home) with its own
 * Python venv and the scripts in ../scripts, so documents land with exactly the same
 * descriptor shape the MCP server's sag2_ingest_file produces.
 */
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-sag2-manager'
export const inject = ['webServer']

const API_PREFIX = '/sag2-manager'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPTS = path.join(HERE, '..', 'scripts')
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024
const HELPER_TIMEOUT_MS = 300000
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
    const stdout = await runHelper('ingest.py', [], home, JSON.stringify({ path: path.join(dir, fileName), library, title }))
    const value = parseHelperJson(stdout)
    if (value.ok !== true) throw new UserError(typeof value.error === 'string' ? value.error : '导入失败')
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
}
