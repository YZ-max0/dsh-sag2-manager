import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'

function makeServer(sag2Home) {
  const routes = new Map()
  const cleanups = []
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d) },
    webServer: { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } },
  }
  apply(ctx, { sag2Home })
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const handler = routes.get(url.pathname)
    if (!handler) { res.writeHead(404); res.end('no route'); return }
    handler(req, res)
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, routes, cleanups, port: server.address().port })))
}

test('registers the state, import and libraries routes', () => {
  const routes = []
  apply({ effect(fn) { fn() }, webServer: { register(route) { routes.push(route.path); return () => {} } } }, {})
  assert.deepEqual(routes.sort(), ['/sag2-manager/import', '/sag2-manager/libraries', '/sag2-manager/state'])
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
