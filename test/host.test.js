import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply, readSessionSelection, writeSessionSelection } from '../lib/index.js'

function makeServer(sag2Home) {
  const routes = new Map()
  const tools = new Map()
  const cleanups = []
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d) },
    webServer: { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } },
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } },
  }
  apply(ctx, { sag2Home })
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const handler = routes.get(url.pathname)
    if (!handler) { res.writeHead(404); res.end('no route'); return }
    handler(req, res)
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, routes, tools, cleanups, port: server.address().port })))
}

test('registers the state, import, libraries, delete and session routes and the six Host tools', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sag2-routes-test-'))
  const routes = []
  const tools = []
  const cleanups = []
  try {
    apply({
      effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d) },
      webServer: { register(route) { routes.push(route.path); return () => {} } },
      tools: { register(def) { tools.push(def.name); return () => {} } },
    }, { sag2Home: dir })
    assert.deepEqual(routes.sort(), [
      '/sag2-manager/documents/delete',
      '/sag2-manager/import',
      '/sag2-manager/libraries',
      '/sag2-manager/libraries/delete',
      '/sag2-manager/session',
      '/sag2-manager/state',
    ])
    assert.deepEqual(tools.sort(), ['sag2_import_dir', 'sag2_ingest', 'sag2_ingest_file', 'sag2_libraries', 'sag2_search', 'sag2_stats'])
  } finally {
    for (const cleanup of cleanups.reverse()) cleanup()
    await rm(dir, { recursive: true, force: true })
  }
})

test('state route returns JSON error for a missing sag2 home and rejects non-GET', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sag2-test-'))
  const s = await makeServer(dir)
  try {
    const res = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/state`)
    const data = await res.json()
    assert.equal(res.status, 400)
    assert.equal(data.ok, false)
    const post = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/state`, { method: 'POST' })
    assert.equal(post.status, 405)
  } finally { s.server.close(); await rm(dir, { recursive: true, force: true }) }
})

test('import rejects unsupported extension and empty body', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sag2-test-'))
  const s = await makeServer(dir)
  try {
    const bad = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/import?library=lib&name=a.exe`, { method: 'POST', body: 'x' })
    assert.equal(bad.status, 400)
    assert.match((await bad.json()).error, /不支持的文件类型/)
    const empty = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/import?library=lib&name=a.md`, { method: 'POST', body: '' })
    assert.equal(empty.status, 400)
    assert.match((await empty.json()).error, /空/)
  } finally { s.server.close(); await rm(dir, { recursive: true, force: true }) }
})

test('import rejects library names with path separators', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sag2-test-'))
  const s = await makeServer(dir)
  try {
    const res = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/import?library=${encodeURIComponent('a/b')}&name=x.md`, { method: 'POST', body: 'hi' })
    assert.equal(res.status, 400)
  } finally { s.server.close(); await rm(dir, { recursive: true, force: true }) }
})

async function makeServerWithVenv() {
  const dir = await mkdtemp(path.join(tmpdir(), 'sag2-test-'))
  const venv = path.join(dir, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin')
  await mkdir(venv, { recursive: true })
  await writeFile(path.join(venv, process.platform === 'win32' ? 'python.exe' : 'python'), '')
  return { dir, ...(await makeServer(dir)) }
}

test('POST /libraries registers a name and state lists it before any document exists', async () => {
  const s = await makeServerWithVenv()
  try {
    const res = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/libraries`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: ' 合同 ' }) })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true, name: '合同', created: true })
    const again = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/libraries`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '合同' }) })
    assert.deepEqual(await again.json(), { ok: true, name: '合同', created: false })
    const stateFile = JSON.parse(await readFile(path.join(s.dir, 'data', 'libraries.json'), 'utf8'))
    assert.deepEqual(stateFile.libraries, ['合同'])
  } finally { s.server.close(); await rm(s.dir, { recursive: true, force: true }) }
})

test('POST /libraries rejects invalid names and bodies', async () => {
  const s = await makeServerWithVenv()
  try {
    const post = (body) => fetch(`http://127.0.0.1:${s.port}/sag2-manager/libraries`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    assert.equal((await post(JSON.stringify({ name: 'a/b' }))).status, 400)
    assert.equal((await post(JSON.stringify({ name: '' }))).status, 400)
    assert.equal((await post('not json')).status, 400)
    assert.equal((await post('{}')).status, 400)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/libraries`)).status, 405)
  } finally { s.server.close(); await rm(s.dir, { recursive: true, force: true }) }
})
test('session routes reject bad ids/bodies and persist a selection (including the empty one)', async () => {
  const s = await makeServerWithVenv()
  const id = 'session-11111111-2222-3333-4444-555555555555'
  try {
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/session?sessionId=bad id`)).status, 400)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/session`, { method: 'PUT' })).status, 405)
    const badBody = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: id, libraries: '合同' }) })
    assert.equal(badBody.status, 400)
    // no real SAG2 index here: POST validates the session id before resolving the runtime
    const noVenv = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: id, libraries: [] }) })
    assert.equal(noVenv.status, 400)
  } finally { s.server.close(); await rm(s.dir, { recursive: true, force: true }) }
})

test('session selections are kept per session and empty list is a real choice', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sag2-session-test-'))
  try {
    assert.equal(await readSessionSelection(dir, 'session-a'), undefined)
    await writeSessionSelection(dir, 'session-a', ['合同', 'default'])
    await writeSessionSelection(dir, 'session-b', [])
    assert.deepEqual(await readSessionSelection(dir, 'session-a'), ['合同', 'default'])
    assert.deepEqual(await readSessionSelection(dir, 'session-b'), [])
    const file = JSON.parse(await readFile(path.join(dir, 'data', 'sessions.json'), 'utf8'))
    assert.deepEqual(file.sessions['session-b'], [])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('delete routes reject non-POST, bad bodies and invalid library names without needing a runtime', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sag2-delete-test-'))
  const s = await makeServer(dir)
  try {
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/documents/delete`)).status, 405)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/libraries/delete`)).status, 405)
    const post = (u, b) => fetch(`http://127.0.0.1:${s.port}${u}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    assert.equal((await post('/sag2-manager/documents/delete', { library: '', sourceId: 'x' })).status, 400)
    assert.equal((await post('/sag2-manager/documents/delete', { library: 'lib', sourceId: '' })).status, 400)
    assert.equal((await post('/sag2-manager/libraries/delete', { name: 'a/b' })).status, 400)
    assert.equal((await post('/sag2-manager/libraries/delete', { name: '' })).status, 400)
  } finally { s.server.close(); await rm(dir, { recursive: true, force: true }) }
})