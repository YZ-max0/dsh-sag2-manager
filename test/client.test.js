import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, it } from 'node:test'

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

/** Load the browser bundle against a minimal ModuleLoader + React stub. */
function loadClient() {
  let loaded = null
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useCallback: (fn) => fn,
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
  }
  const styles = []
  const document = {
    createElement: () => ({ setAttribute() {}, textContent: '', remove() { styles.pop() } }),
    head: { append(el) { styles.push(el) } },
  }
  const window = { __ModuleLoader__: { load(def) { loaded = def } } }
  vm.runInNewContext(source, { window, document, console, encodeURIComponent, fetch: async () => { throw new Error('no network in tests') } })
  assert.ok(loaded, 'client bundle did not call __ModuleLoader__.load')
  return { id: loaded.id, exports: loaded.factory((name) => (name === 'react' ? React : {})), styles }
}

describe('browser half', () => {
  it('registers itself under the package name', () => {
    assert.equal(loadClient().id, 'dsh-sag2-manager')
  })

  it('creates libraries through the host route instead of local-only state', () => {
    assert.match(source, /\/sag2-manager\/libraries/)
    assert.match(source, /method: 'POST'/)
    assert.doesNotMatch(source, /pendingLibraries/)
  })

  it('keeps the new-library input uncontrolled and never disables the button on draft state', () => {
    assert.match(source, /ref: nameInputRef/)
    assert.doesNotMatch(source, /value: newLibrary/)
    assert.match(source, /disabled: creating, onClick/)
  })

  it('adds one settings section labelled SAG2 知识库', () => {
    const { exports } = loadClient()
    const registrations = []
    const context = {
      effect(fn) { return fn() },
      slots: {
        inject(_name, fn) { return fn() },
        register(options, component) { registrations.push({ options, component }); return () => {} },
      },
    }
    exports.apply(context)
    assert.equal(registrations.length, 1)
    const [{ options }] = registrations
    assert.equal(options.name, 'settings.section')
    assert.equal(options.id, 'sag2-manager')
    assert.equal(options.label(), 'SAG2 知识库')
    assert.equal(typeof registrations[0].component, 'function')
  })

  it('renders the section tree with an empty state when nothing is loaded yet', () => {
    const { exports } = loadClient()
    let section = null
    exports.apply({
      effect(fn) { return fn() },
      slots: { inject(_name, fn) { return fn() }, register(_options, component) { section = component; return () => {} } },
    })
    const tree = section({})
    assert.equal(tree.type, 'div')
    assert.equal(tree.props.className, 'sg2')
    const classNames = []
    const walk = (node) => {
      if (!node || typeof node !== 'object') return
      if (node.props && node.props.className) classNames.push(node.props.className)
      if (Array.isArray(node.children)) node.children.forEach(walk)
    }
    walk(tree)
    assert.ok(classNames.includes('sg2-stats'), 'stats tiles missing')
    assert.ok(classNames.includes('sg2-drop'), 'drop zone missing')
    assert.ok(classNames.includes('sg2-libs'), 'library chips missing')
  })
})