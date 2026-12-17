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
    assert.equal(registrations.length, 2)
    const section = registrations.find((entry) => entry.options.name === 'settings.section')
    const picker = registrations.find((entry) => entry.options.name === 'conversation.input.left')
    assert.ok(section, 'settings section missing')
    assert.ok(picker, 'session knowledge picker missing')
    assert.equal(picker.options.id, 'sag2-session-knowledge')
    const [{ options }] = [section]
    assert.equal(options.name, 'settings.section')
    assert.equal(options.id, 'sag2-manager')
    assert.equal(options.label(), 'SAG2 知识库')
    assert.equal(typeof section.component, 'function')
    assert.equal(typeof picker.component, 'function')
  })

  it('renders the section tree with an empty state when nothing is loaded yet', () => {
    const { exports } = loadClient()
    let section = null
    exports.apply({
      effect(fn) { return fn() },
      slots: { inject(_name, fn) { return fn() }, register(options, component) { if (options.name === 'settings.section') section = component; return () => {} } },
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

describe('session knowledge picker', () => {
  it('registers on conversation.input.left and portals its panel to document.body', () => {
    const { exports } = loadClient()
    let picker = null
    exports.apply({
      effect(fn) { return fn() },
      slots: { inject(_name, fn) { return fn() }, register(options, component) { if (options.name === 'conversation.input.left') picker = component; return () => {} } },
    })
    assert.equal(typeof picker, 'function')
    assert.match(source, /createPortal/)
    assert.match(source, /\/sag2-manager\/session/)
    assert.match(source, /'全不选'|全不选/)
  })
})
