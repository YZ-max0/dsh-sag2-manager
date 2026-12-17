import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

describe('package metadata', () => {
  it('declares an unscoped npm package name and the client bundle exports', () => {
    assert.equal(manifest.name, 'dsh-sag2-manager')
    assert.equal(manifest.exports['.'], './lib/index.js')
    assert.equal(manifest.exports['./client'], './lib/client.js')
    assert.equal(manifest.type, 'module')
  })

  it('lists every runtime file in files[]', () => {
    for (const file of ['lib/index.js', 'lib/client.js', 'cordis.patch.yml', 'README.md', 'LICENSE', 'scripts/state.py', 'scripts/ingest.py', 'scripts/sag2_ops.py', 'scripts/worker.py', 'sag2/server.py', 'sag2/bootstrap.py', 'sag2/requirements.txt']) {
      assert.ok(manifest.files.includes(file) || manifest.files.includes(file.split('/')[0]), file + ' missing from files[]')
      assert.ok(existsSync(path.join(root, file)), file + ' missing on disk')
    }
  })

  it('keeps the bundle patch pointing at the package name', () => {
    const patch = readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
    assert.match(patch, /name: 'dsh-sag2-manager'/)
    assert.match(patch, /id: sag2-manager/)
    assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  })

  it('names the same package in the client module registration', () => {
    const client = readFileSync(path.join(root, 'lib/client.js'), 'utf8')
    assert.match(client, /id: 'dsh-sag2-manager'/)
    assert.doesNotMatch(client, /@local\//)
  })

  it('injects only the settings UI package the client relies on', () => {
    assert.deepEqual(manifest.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings'])
  })
})