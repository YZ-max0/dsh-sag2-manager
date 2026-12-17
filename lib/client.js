/**
 * SAG2 Manager — browser half.
 *
 * Registers one Settings section ("SAG2 知识库") that shows the local SAG2 index by
 * library (分区) and lets the user drag files onto it, or pick them, to ingest.
 * Data comes from the Host half's /sag2-manager/state and /sag2-manager/import routes.
 *
 * Visual cues (marching dashed frame, status rows with spinner/check/tag) follow the
 * DawnUI "Drop Zone" and "Live Tasks" patterns, re-expressed with DSH theme tokens.
 */
window.__ModuleLoader__.load({
  id: 'dsh-sag2-manager',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement

    const NS = 'sag2Manager'
    const SECTION_ID = 'sag2-manager'

    const CSS = [
      '.sg2{display:flex;flex-direction:column;gap:16px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.sg2-head{display:flex;align-items:flex-start;gap:12px}',
      '.sg2-headtext{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.sg2-title{margin:0;font-size:15px;line-height:22px;font-weight:600;letter-spacing:.01em}',
      '.sg2-sub{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.sg2-iconbtn{flex:none;display:inline-flex;align-items:center;gap:6px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;height:28px;padding:0 10px;cursor:pointer}',
      '.sg2-iconbtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.sg2-iconbtn:disabled{opacity:.5;cursor:default}',
      '.sg2-iconbtn svg{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}',
      '.sg2-iconbtn[data-spin] svg{animation:sg2-spin .9s linear infinite}',
      '.sg2-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
      '.sg2-stat{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}',
      '.sg2-statnum{font-size:20px;line-height:24px;font-weight:600;font-variant-numeric:tabular-nums}',
      '.sg2-statlabel{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
      '.sg2-section{display:flex;flex-direction:column;gap:8px}',
      '.sg2-sechead{display:flex;align-items:center;gap:8px}',
      '.sg2-seclabel{margin:0;font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary);letter-spacing:.02em;text-transform:uppercase}',
      '.sg2-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.sg2-libs{display:flex;flex-wrap:wrap;gap:6px}',
      '.sg2-lib{display:inline-flex;align-items:center;gap:7px;border:.5px solid var(--dsw-alias-border-l3);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:18px;height:30px;padding:0 12px;cursor:pointer;transition:background .15s,border-color .15s,color .15s}',
      '.sg2-lib:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.sg2-lib[data-active]{border-color:transparent;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary-foreground)}',
      '.sg2-lib[data-active] .sg2-count{opacity:.8}',
      '.sg2-count{font-size:11px;font-variant-numeric:tabular-nums;opacity:.6}',
      '.sg2-newlib{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
      '.sg2-input{flex:1;min-width:150px;box-sizing:border-box;height:32px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12.5px;font-family:inherit;transition:border-color .15s}',
      '.sg2-input::placeholder{color:var(--dsw-alias-label-tertiary)}',
      '.sg2-input:focus{outline:none;border-color:var(--dsw-alias-state-business-primary)}',
      '.sg2-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;height:32px;padding:0 14px;cursor:pointer;transition:background .15s,opacity .15s}',
      '.sg2-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.sg2-btn:active:not(:disabled),.sg2-iconbtn:active:not(:disabled),.sg2-lib:active,.sg2-dangerbtn:active:not(:disabled){transform:scale(.97)}',
      '.sg2-iconbtn,.sg2-lib,.sg2-btn,.sg2-dangerbtn{transition:background .15s,opacity .15s,transform .12s}',
      '.sg2-btn:disabled{opacity:.5;cursor:default}',
      '.sg2-btn[data-primary]{background:var(--dsw-alias-state-business-primary);border-color:transparent;color:var(--dsw-alias-label-primary-foreground)}',
      '.sg2-btn[data-primary]:hover:not(:disabled){background:var(--dsw-alias-state-business-primary);opacity:.92}',
      '.sg2-drop{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:148px;padding:20px 16px;border-radius:14px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);cursor:pointer;text-align:center;transition:background .2s}',
      '.sg2-drop:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.sg2-drop[data-over]{background:var(--dsw-alias-interactive-bg-hover)}',
      '.sg2-drop:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
      '.sg2-drop-frame{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}',
      '.sg2-drop-rect{fill:none;stroke:var(--dsw-alias-border-l2,var(--dsw-alias-border-l3));stroke-width:1.5;stroke-dasharray:7 6;animation:sg2-march 1.7s linear infinite;transition:stroke .25s,stroke-width .25s}',
      '.sg2-drop[data-over] .sg2-drop-rect{stroke:var(--dsw-alias-state-business-primary);stroke-width:2;animation-duration:.45s}',
      '.sg2-drop[data-busy] .sg2-drop-rect{stroke:var(--dsw-alias-state-business-primary);animation-duration:.9s}',
      '.sg2-drop[data-done] .sg2-drop-rect{stroke:var(--dsw-alias-state-success-primary);stroke-dasharray:none;stroke-width:2;animation:none}',
      '.sg2-drop-body{display:flex;flex-direction:column;align-items:center;gap:4px;position:relative;z-index:1}',
      '.sg2-drop-ring{position:relative;display:flex;align-items:center;justify-content:center;width:44px;height:44px;margin-bottom:4px;border-radius:50%;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);transition:transform .25s cubic-bezier(.34,1.56,.64,1),color .25s,border-color .25s,background .25s}',
      '.sg2-drop[data-over] .sg2-drop-ring{transform:translateY(-3px) scale(1.06);color:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}',
      '.sg2-drop-ring svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
      '.sg2-drop-arrow,.sg2-drop-file{position:absolute;display:inline-flex;align-items:center;justify-content:center;transition:opacity .22s,transform .28s cubic-bezier(.34,1.56,.64,1)}',
      '.sg2-drop-file{opacity:0;transform:translateY(8px) scale(.86)}',
      '.sg2-drop[data-over] .sg2-drop-arrow,.sg2-drop[data-busy] .sg2-drop-arrow{opacity:0;transform:translateY(-6px)}',
      '.sg2-drop[data-over] .sg2-drop-file,.sg2-drop[data-busy] .sg2-drop-file{opacity:1;transform:none}',
      '.sg2-drop[data-done] .sg2-drop-ring{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-bg-layer-3)}',
      '.sg2-drop[data-done] .sg2-drop-ring{transform:scale(1.04)}',
      '.sg2-drop-title{font-size:13.5px;font-weight:600}',
      '.sg2-drop-target{display:inline-flex;align-items:center;gap:6px;margin-top:2px;padding:3px 10px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.sg2-drop-target b{color:var(--dsw-alias-label-primary);font-weight:600}',
      '.sg2-drop-formats{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
      '.sg2-list{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none}',
      '.sg2-row{display:flex;align-items:center;gap:10px;padding:7px 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);animation:sg2-rowin .28s ease-out}',
      '.sg2-row-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary)}',
      '.sg2-row-icon svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}',
      '.sg2-row-icon[data-state="uploading"] svg{animation:sg2-spin .9s linear infinite}',
      '.sg2-row-icon[data-state="done"]{color:var(--dsw-alias-label-primary-foreground);background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 18%,transparent)}',
      '.sg2-row-icon[data-state="done"] svg{stroke-width:2}',
      '.sg2-row-icon[data-state="error"]{color:var(--dsw-alias-state-error-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-state-error-primary)}',
      '.sg2-row-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}',
      '.sg2-row-name{overflow-wrap:anywhere;font-size:12.5px;line-height:18px}',
      '.sg2-row[data-state="done"] .sg2-row-name{color:var(--dsw-alias-label-secondary)}',
      '.sg2-bar{height:3px;border-radius:2px;background:var(--dsw-alias-border-l3);overflow:hidden}',
      '.sg2-bar-fill{height:100%;border-radius:2px;background:var(--dsw-alias-state-business-primary);transition:width .18s ease-out}',
      '.sg2-tag{flex:none;display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3);font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.sg2-tag[data-tone="done"]{color:var(--dsw-alias-state-success-primary);box-shadow:inset 0 0 0 .5px var(--dsw-alias-state-success-primary)}',
      '.sg2-tag[data-tone="error"]{color:var(--dsw-alias-state-error-primary);box-shadow:inset 0 0 0 .5px var(--dsw-alias-state-error-primary)}',
      '.sg2-tag[data-tone="muted"]{color:var(--dsw-alias-label-tertiary)}',
      '.sg2-docicon{flex:none;width:16px;height:16px;color:var(--dsw-alias-label-tertiary)}',
      '.sg2-docicon svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}',
      '.sg2-rowmeta{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11.5px;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.sg2-status{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.sg2-status[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.sg2-status[data-tone="success"]{color:var(--dsw-alias-state-success-primary)}',
      '.sg2-empty{display:flex;flex-direction:column;align-items:center;gap:4px;padding:18px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;text-align:center}',
      '.sg2-db{margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
      '.sg2-visually-hidden{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}',
      '.sg2-dangerbtn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-state-error-primary);font:inherit;font-size:12.5px;height:32px;padding:0 12px;cursor:pointer;transition:background .15s,opacity .15s,color .15s} ',
      '.sg2-dangerbtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.sg2-dangerbtn:disabled{opacity:.5;cursor:default}',
      '.sg2-dangerbtn[data-solid]{border-color:transparent;background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}',
      '.sg2-dangerbtn[data-solid]:hover:not(:disabled){opacity:.92}',
      '.sg2-dangerbtn svg{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}',
      '.sg2-iconbtn.sg2-delicon{height:24px;width:24px;padding:0;border-color:transparent;background:transparent;color:var(--dsw-alias-label-tertiary)}',
      '.sg2-iconbtn.sg2-delicon:hover:not(:disabled){color:var(--dsw-alias-state-error-primary)}',
      '.sg2-confirm{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;border:.5px solid var(--dsw-alias-state-error-primary);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);font-size:12.5px;line-height:18px}',
      '.sg2-confirm-text{flex:1;min-width:160px;overflow-wrap:anywhere}',
      '.sg2-confirm-note{display:block;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
      '.sg2-libdelrow{margin-top:2px}',
      '.sg2-session-trigger{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;height:28px;min-width:28px;padding:0 7px;cursor:pointer;white-space:nowrap}',
      '.sg2-session-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.sg2-session-trigger:disabled{opacity:.55;cursor:default}',
      '.sg2-session-trigger[data-state="none"]{color:var(--dsw-alias-state-error-primary)}',
      '.sg2-session-trigger-icon{flex:none;width:17px;height:17px;display:block}',
      '.sg2-session-badge{flex:none;min-width:16px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);padding:0 5px;font-size:11px;line-height:16px;text-align:center;font-variant-numeric:tabular-nums}',
      '.sg2-mask{position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.28)}',
      '.sg2-pop{display:flex;flex-direction:column;gap:10px;width:min(520px,calc(100vw - 32px));max-height:min(70vh,560px);margin-bottom:96px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 40px rgba(0,0,0,.28);padding:14px;overflow:auto}',
      '.sg2-pop-head{display:flex;align-items:center;justify-content:space-between;gap:12px}',
      '.sg2-pop-title{margin:0;font-size:13.5px;font-weight:600}',
      '.sg2-pop-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;border-top:.5px solid var(--dsw-alias-border-l3);padding-top:10px}',
      '.sg2-sesslist{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}',
      '.sg2-sessrow{display:flex;align-items:center;gap:10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);padding:8px 12px}',
      '.sg2-sessrow input{width:16px;height:16px;flex:none;margin:0;accent-color:var(--dsw-alias-brand-primary)}',
      '.sg2-sessname{flex:1;min-width:0;overflow-wrap:anywhere;font-size:12.5px;cursor:pointer}',
      '.sg2-sessmeta{flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '@keyframes sg2-spin{to{transform:rotate(360deg)}}',
      '@keyframes sg2-march{to{stroke-dashoffset:-26}}',
      '@keyframes sg2-rowin{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}',
      '@media (prefers-reduced-motion: reduce){.sg2-drop-rect,.sg2-row,.sg2-row-icon svg,.sg2-iconbtn svg{animation:none!important}}',
    ].join('\n')

    function injectStyle() {
      const el = document.createElement('style')
      el.setAttribute('data-plugin', 'dsh-sag2-manager')
      el.textContent = CSS
      document.head.append(el)
      return () => { el.remove() }
    }

    async function readState() {
      const response = await fetch('/sag2-manager/state', { headers: { accept: 'application/json' } })
      const data = await response.json()
      if (!response.ok || data.ok !== true) throw new Error(String((data && data.error) || '读取失败'))
      return data
    }

    async function createLibraryOnServer(name) {
      const response = await fetch('/sag2-manager/libraries', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ name }),
      })
      let data = null
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || data.ok !== true) {
        throw new Error(String((data && data.error) || ('新建分区失败（HTTP ' + response.status + '）')))
      }
      return data
    }

    async function postJson(url, payload) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      })
      let data = null
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || data.ok !== true) {
        throw new Error(String((data && data.error) || ('请求失败（HTTP ' + response.status + '）')))
      }
      return data
    }

    async function deleteDocumentOnServer(library, sourceId) {
      return await postJson('/sag2-manager/documents/delete', { library, sourceId })
    }

    async function deleteLibraryOnServer(name) {
      return await postJson('/sag2-manager/libraries/delete', { name })
    }

    async function readSessionSelection(sessionId) {
      const response = await fetch('/sag2-manager/session?sessionId=' + encodeURIComponent(sessionId), { headers: { accept: 'application/json' } })
      let data = null
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || data.ok !== true) throw new Error(String((data && data.error) || '读取会话选择失败'))
      return data
    }

    async function writeSessionSelection(sessionId, libraries) {
      return await postJson('/sag2-manager/session', { sessionId, libraries })
    }

    async function uploadFile(file, library, onProgress) {
      onProgress(0)
      const url = '/sag2-manager/import?library=' + encodeURIComponent(library) + '&name=' + encodeURIComponent(file.name)
      const xhr = new XMLHttpRequest()
      return await new Promise((resolve, reject) => {
        xhr.open('POST', url)
        xhr.setRequestHeader('content-type', 'application/octet-stream')
        xhr.upload.onprogress = (event) => { if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total) }
        xhr.onload = () => {
          let data = null
          try { data = JSON.parse(xhr.responseText) } catch { data = null }
          if (xhr.status >= 200 && xhr.status < 300 && data && data.ok === true) resolve(data)
          else reject(new Error(String((data && data.error) || ('导入失败（HTTP ' + xhr.status + '）'))))
        }
        xhr.onerror = () => reject(new Error('无法连接到 Harness'))
        xhr.send(file)
      })
    }

    function formatBytes(bytes) {
      if (!Number.isFinite(bytes) || bytes < 0) return ''
      if (bytes < 1024) return bytes + ' B'
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
      return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
    }

    const ICONS = {
      refresh: 'M13 8a5 5 0 1 1-1.5-3.5M13 3.5v3h-3',
      upload: 'M8 11V3.5m0 0L4.8 6.7M8 3.5l3.2 3.2M3 13.5h10',
      doc: 'M4.2 2.5h5l2.6 2.6v8.4H4.2zM9.2 2.5v2.6h2.6',
      check: 'm5 8.2 2 2 4-4',
      spin: 'M11.5 5.5A4.2 4.2 0 1 0 12.2 9',
      error: 'M8 4.5v4.2M8 11.2v.3',
      trash: 'M2.8 4.5h10.4M6.2 4.5V3.2h3.6v1.3M4.2 4.5l.6 8.3h6.4l.6-8.3M6.6 7v3.4M9.4 7v3.4',
      book: 'M8 4.2C7 3.3 5.6 2.8 4 2.8H2.8v9.4H4c1.6 0 3 .5 4 1.3 1-.8 2.4-1.3 4-1.3h1.2V2.8H12c-1.6 0-3 .5-4 1.4zM8 4.2v9.3',
    }
    function icon(name, extraClass) {
      return h('svg', { viewBox: '0 0 16 16', className: extraClass || undefined, 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: ICONS[name], stroke: 'currentColor', fill: 'none' }),
      )
    }

    function Sag2ManagerSection() {
      const [state, setState] = React.useState({ status: 'loading', dbPath: '', libraries: [], documents: [], error: '' })
      const [selected, setSelected] = React.useState('')
      const [createError, setCreateError] = React.useState('')
      const [creating, setCreating] = React.useState(false)
      const [uploads, setUploads] = React.useState([])
      const [dragOver, setDragOver] = React.useState(false)
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [doneFlash, setDoneFlash] = React.useState(false)
      const [frame, setFrame] = React.useState({ w: 0, h: 0 })
      const [confirm, setConfirm] = React.useState(null)
      const [deleting, setDeleting] = React.useState('')
      const [deleteError, setDeleteError] = React.useState('')
      const fileInputRef = React.useRef(null)
      const nameInputRef = React.useRef(null)
      const dropRef = React.useRef(null)
      const dragDepth = React.useRef(0)
      const doneFlashTimer = React.useRef(null)

      React.useEffect(() => {
        const el = dropRef.current
        if (!el) return undefined
        const measure = () => setFrame({ w: el.clientWidth, h: el.clientHeight })
        measure()
        if (typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => { observer.disconnect() }
      }, [])

      React.useEffect(() => () => { if (doneFlashTimer.current) clearTimeout(doneFlashTimer.current) }, [])

      const load = React.useCallback(async () => {
        setState((previous) => ({ ...previous, status: previous.status === 'ready' ? 'refreshing' : 'loading', error: '' }))
        try {
          const data = await readState()
          setState({
            status: 'ready',
            dbPath: String(data.dbPath || ''),
            libraries: Array.isArray(data.libraries) ? data.libraries : [],
            documents: Array.isArray(data.documents) ? data.documents : [],
            error: '',
          })
        } catch (error) {
          setState({ status: 'error', dbPath: '', libraries: [], documents: [], error: String((error && error.message) || error) })
        }
      }, [])

      React.useEffect(() => { void load() }, [load])

      const targetLibrary = selected || 'default'

      const updateUpload = (id, patch) => {
        setUploads((previous) => previous.map((item) => (item.id === id ? { ...item, ...patch } : item)))
      }

      const flashDone = () => {
        setDoneFlash(true)
        if (doneFlashTimer.current) clearTimeout(doneFlashTimer.current)
        doneFlashTimer.current = setTimeout(() => setDoneFlash(false), 900)
      }

      const uploadMany = React.useCallback(async (fileList, library) => {
        const files = Array.from(fileList || [])
        if (files.length === 0) return
        const entries = files.map((file, index) => ({
          id: Date.now() + '-' + index + '-' + file.name,
          name: file.name,
          size: file.size,
          status: 'uploading',
          message: '',
          loaded: 0,
          percent: 0,
        }))
        setUploads((previous) => [...entries, ...previous].slice(0, 30))
        setNotice('')
        setBusy(true)
        let okCount = 0
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i]
          const entry = entries[i]
          try {
            const result = await uploadFile(file, library, (ratio) => {
              updateUpload(entry.id, { loaded: ratio, percent: Math.min(100, Math.round(ratio * 100)) })
            })
            okCount += 1
            updateUpload(entry.id, {
              status: 'done',
              percent: 100,
              message: String(result.chunks || 0) + ' 块' + (result.converter ? ' · ' + result.converter : ''),
            })
          } catch (error) {
            updateUpload(entry.id, { status: 'error', message: String((error && error.message) || error) })
          }
        }
        setBusy(false)
        if (okCount > 0) flashDone()
        setNotice('已导入 ' + okCount + ' / ' + files.length + ' 个文件到「' + library + '」')
        await load()
      }, [load])

      const pickFiles = () => { if (fileInputRef.current) fileInputRef.current.click() }

      const onFileChange = (event) => {
        const files = event.target.files
        void uploadMany(files, targetLibrary)
        event.target.value = ''
      }

      const onDragEnter = (event) => {
        event.preventDefault()
        dragDepth.current += 1
        setDragOver(true)
      }
      const onDragLeave = (event) => {
        event.preventDefault()
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragOver(false)
      }
      const onDragOver = (event) => { event.preventDefault() }
      const onDrop = (event) => {
        event.preventDefault()
        dragDepth.current = 0
        setDragOver(false)
        const files = event.dataTransfer && event.dataTransfer.files
        if (files && files.length > 0) void uploadMany(files, targetLibrary)
      }

      const readDraft = () => {
        const input = nameInputRef.current
        return input ? String(input.value || '') : ''
      }

      const clearDraft = () => {
        const input = nameInputRef.current
        if (input) input.value = ''
      }

      const createLibrary = async () => {
        if (creating) return
        const name = readDraft().trim()
        if (name === '') {
          setCreateError('请输入分区名')
          return
        }
        if (/[\\/]/.test(name)) {
          setNotice('')
          setCreateError('分区名不能包含 / 或 \\')
          return
        }
        if (name.length > 80) {
          setNotice('')
          setCreateError('分区名不能超过 80 个字符')
          return
        }
        setCreateError('')
        setCreating(true)
        try {
          const result = await createLibraryOnServer(name)
          clearDraft()
          setSelected(name)
          setNotice((result && result.created === false ? '已选中分区「' : '已新建分区「') + name + '」，拖入文件即可导入')
          await load()
        } catch (error) {
          setNotice('')
          setCreateError(String((error && error.message) || error))
        } finally {
          setCreating(false)
        }
      }

      const askDeleteDocument = (doc) => {
        setDeleteError('')
        setConfirm({ kind: 'document', library: String(doc.library), sourceId: String(doc.sourceId || ''), title: String(doc.title || '（无标题）') })
      }

      const askDeleteLibrary = () => {
        if (selected === '') return
        const row = state.libraries.find((lib) => lib.name === selected)
        const count = row ? Number(row.documents || 0) : 0
        setDeleteError('')
        setConfirm({ kind: 'library', library: selected, documents: count })
      }

      const cancelConfirm = () => {
        if (deleting !== '') return
        setConfirm(null)
        setDeleteError('')
      }

      const runConfirm = async () => {
        if (confirm === null || deleting !== '') return
        const key = confirm.kind + ':' + confirm.library + ':' + String(confirm.sourceId || '')
        setDeleting(key)
        setDeleteError('')
        setNotice('')
        try {
          if (confirm.kind === 'document') {
            await deleteDocumentOnServer(confirm.library, confirm.sourceId)
            setNotice('已删除文档《' + confirm.title + '》')
          } else {
            const result = await deleteLibraryOnServer(confirm.library)
            setNotice('已删除分区「' + confirm.library + '」' + (Number(result.deleted) > 0 ? '（' + String(result.deleted) + ' 篇文档）' : ''))
            if (selected === confirm.library) setSelected('')
          }
          setConfirm(null)
          await load()
        } catch (error) {
          setDeleteError(String((error && error.message) || error))
        } finally {
          setDeleting('')
        }
      }

      const totalDocs = state.libraries.reduce((sum, lib) => sum + Number(lib.documents || 0), 0)
      const totalChunks = state.libraries.reduce((sum, lib) => sum + Number(lib.chunks || 0), 0)

      const libraryChip = (name, documents, chunks, active) => h(
        'button',
        {
          key: name === '' ? '__all__' : name,
          type: 'button',
          className: 'sg2-lib',
          'data-active': active ? 'true' : undefined,
          'data-library': name === '' ? '*' : name,
          'aria-pressed': active ? 'true' : 'false',
          onClick: () => setSelected(name),
        },
        h('span', null, name === '' ? '全部' : name),
        h('span', { className: 'sg2-count' }, String(documents) + ' · ' + String(chunks) + ' 块'),
      )

      const docs = selected === '' ? state.documents : state.documents.filter((doc) => doc.library === selected)

      const libraryList = [
        libraryChip('', totalDocs, totalChunks, selected === ''),
        ...state.libraries.map((lib) => libraryChip(String(lib.name), Number(lib.documents || 0), Number(lib.chunks || 0), selected === lib.name)),
      ]

      const uploadRows = uploads.map((item) => {
        const stateName = item.status === 'uploading' ? 'uploading' : item.status === 'done' ? 'done' : 'error'
        const tagText = item.status === 'uploading'
          ? '上传中 ' + item.percent + '%'
          : item.status === 'done' ? item.message : '失败'
        return h('li', { className: 'sg2-row', key: item.id, 'data-state': stateName },
          h('span', { className: 'sg2-row-icon', 'data-state': stateName, 'aria-hidden': 'true' },
            icon(item.status === 'uploading' ? 'spin' : item.status === 'done' ? 'check' : 'error'),
          ),
          h('div', { className: 'sg2-row-main' },
            h('span', { className: 'sg2-row-name' }, item.name),
            item.status === 'uploading'
              ? h('div', { className: 'sg2-bar', role: 'progressbar', 'aria-valuenow': item.percent, 'aria-valuemin': 0, 'aria-valuemax': 100 },
                  h('div', { className: 'sg2-bar-fill', style: { width: item.percent + '%' } }))
              : item.status === 'error' ? h('span', { className: 'sg2-hint' }, item.message) : null,
          ),
          h('span', { className: 'sg2-tag', 'data-tone': item.status === 'done' ? 'done' : item.status === 'error' ? 'error' : 'muted' }, tagText),
        )
      })

      const confirmBox = confirm === null ? null : h('div', { className: 'sg2-confirm', role: 'alertdialog', 'aria-label': confirm.kind === 'library' ? '确认删除分区' : '确认删除文档' },
        h('span', { className: 'sg2-confirm-text' },
          confirm.kind === 'library'
            ? '删除分区「' + confirm.library + '」' + (confirm.documents > 0 ? '及其中 ' + String(confirm.documents) + ' 篇文档' : '') + '？'
            : '删除文档《' + confirm.title + '》？',
          h('span', { className: 'sg2-confirm-note' }, '删除后无法恢复。'),
        ),
        h('button', {
          type: 'button',
          className: 'sg2-dangerbtn',
          'data-solid': 'true',
          disabled: deleting !== '',
          onClick: () => { void runConfirm() },
        }, deleting !== '' ? '删除中…' : '删除'),
        h('button', { type: 'button', className: 'sg2-btn', disabled: deleting !== '', onClick: cancelConfirm }, '取消'),
      )

      const docRows = docs.map((doc) => h('li', { className: 'sg2-row', key: doc.sourceId || doc.library + '/' + doc.title },
        h('span', { className: 'sg2-docicon', 'aria-hidden': 'true' }, icon('doc')),
        h('span', { className: 'sg2-row-name', style: { flex: 1, minWidth: 0 } }, doc.title || '（无标题）'),
        h('span', { className: 'sg2-tag', 'data-tone': 'muted' }, doc.library),
        h('span', { className: 'sg2-rowmeta' }, String(doc.chunks) + ' 块'),
        h('button', {
          type: 'button',
          className: 'sg2-iconbtn sg2-delicon',
          'aria-label': '删除文档 ' + String(doc.title || '（无标题）'),
          title: '删除文档',
          disabled: deleting !== '',
          onClick: () => askDeleteDocument(doc),
        }, icon('trash')),
      ))

      const frameW = frame.w || 0
      const frameH = frame.h || 0

      return h(
        'div',
        { className: 'sg2', 'data-sag2-manager': true },
        h('div', { className: 'sg2-head' },
          h('div', { className: 'sg2-headtext' },
            h('h3', { className: 'sg2-title' }, 'SAG2 知识库'),
            h('p', { className: 'sg2-sub' }, '本地索引 · SQLite FTS5 + BM25 · Qwen3 重排'),
          ),
          h('button', {
            type: 'button',
            className: 'sg2-iconbtn',
            'data-spin': state.status === 'refreshing' ? 'true' : undefined,
            disabled: state.status === 'loading' || state.status === 'refreshing',
            onClick: () => { void load() },
          }, icon('refresh'), state.status === 'refreshing' ? '刷新中' : '刷新'),
        ),
        h('div', { className: 'sg2-stats' },
          h('div', { className: 'sg2-stat' }, h('span', { className: 'sg2-statnum' }, String(state.libraries.length)), h('span', { className: 'sg2-statlabel' }, '分区')),
          h('div', { className: 'sg2-stat' }, h('span', { className: 'sg2-statnum' }, String(totalDocs)), h('span', { className: 'sg2-statlabel' }, '文档')),
          h('div', { className: 'sg2-stat' }, h('span', { className: 'sg2-statnum' }, String(totalChunks)), h('span', { className: 'sg2-statlabel' }, '分块')),
        ),
        state.status === 'error' ? h('p', { className: 'sg2-status', 'data-tone': 'error', role: 'alert' }, '读取失败：' + state.error) : null,
        state.status === 'loading' ? h('p', { className: 'sg2-status' }, '正在读取索引…') : null,
        h('div', { className: 'sg2-section' },
          h('p', { className: 'sg2-seclabel' }, '分区'),
          h('div', { className: 'sg2-libs' }, libraryList),
          h('div', { className: 'sg2-newlib' },
            h('input', {
              ref: nameInputRef,
              className: 'sg2-input',
              type: 'text',
              name: 'sag2-new-library',
              placeholder: '新分区名称（回车确定）',
              'aria-label': '新分区名称',
              autoComplete: 'off',
              spellCheck: false,
              defaultValue: '',
              onInput: () => {
                if (createError !== '') setCreateError('')
              },
              onKeyDown: (event) => {
                if (event.key !== 'Enter') return
                // Enter that confirms an IME candidate (Chinese input) must not submit the field.
                const composing = event.isComposing || event.keyCode === 229 || (event.nativeEvent && event.nativeEvent.isComposing)
                if (composing) return
                event.preventDefault()
                void createLibrary()
              },
            }),
            h('button', { type: 'button', className: 'sg2-btn', disabled: creating, onClick: () => { void createLibrary() } }, creating ? '新建中…' : '新建分区'),
          ),
          createError !== '' ? h('p', { className: 'sg2-status', 'data-tone': 'error', role: 'alert' }, createError) : null,
          h('p', { className: 'sg2-hint' }, '在输入框里打字后按回车或点「新建分区」即可；名字会保存到 data/libraries.json，刷新/重启后仍在。'),
          selected !== ''
            ? h('div', { className: 'sg2-newlib sg2-libdelrow' },
                h('button', { type: 'button', className: 'sg2-dangerbtn', disabled: deleting !== '' || confirm !== null, onClick: askDeleteLibrary },
                  icon('trash'), '删除分区「' + selected + '」'),
                h('span', { className: 'sg2-hint' }, '只删这一个分区；其他分区不受影响。'),
              )
            : null,
        ),
        h('div',
          {
            ref: dropRef,
            className: 'sg2-drop',
            'data-over': dragOver ? 'true' : undefined,
            'data-busy': busy ? 'true' : undefined,
            'data-done': doneFlash ? 'true' : undefined,
            role: 'button',
            tabIndex: 0,
            'aria-label': '拖拽文件到这里，或点击选择文件',
            onClick: pickFiles,
            onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pickFiles() } },
            onDragEnter, onDragOver, onDragLeave, onDrop,
          },
          frameW > 0 && frameH > 0
            ? h('svg', { className: 'sg2-drop-frame', viewBox: '0 0 ' + frameW + ' ' + frameH, 'aria-hidden': 'true' },
                h('rect', { className: 'sg2-drop-rect', x: 1, y: 1, width: Math.max(0, frameW - 2), height: Math.max(0, frameH - 2), rx: 13 }))
            : null,
          h('div', { className: 'sg2-drop-body' },
            h('span', { className: 'sg2-drop-ring' },
              h('span', { className: 'sg2-drop-arrow' }, icon('upload')),
              h('span', { className: 'sg2-drop-file' }, icon('doc')),
            ),
            h('span', { className: 'sg2-drop-title' }, dragOver ? '松手即可导入' : '把文件拖到这里，或点击选择文件'),
            h('span', { className: 'sg2-drop-target' }, '导入到：', h('b', null, targetLibrary)),
            h('span', { className: 'sg2-drop-formats' }, '.md .txt .pdf .docx .xlsx .pptx .csv'),
          ),
        ),
        h('input', {
          ref: fileInputRef,
          className: 'sg2-visually-hidden',
          type: 'file',
          multiple: true,
          accept: '.md,.markdown,.txt,.rst,.pdf,.docx,.xlsx,.xls,.pptx,.csv',
          onChange: onFileChange,
        }),
        confirmBox !== null && confirm.kind === 'library' ? confirmBox : null,
        deleteError !== '' ? h('p', { className: 'sg2-status', 'data-tone': 'error', role: 'alert' }, '删除失败：' + deleteError) : null,
        notice !== '' ? h('p', { className: 'sg2-status', 'data-tone': 'success' }, notice) : null,
        uploads.length > 0 ? h('ul', { className: 'sg2-list' }, uploadRows) : null,
        h('div', { className: 'sg2-section' },
          h('p', { className: 'sg2-seclabel' }, '文档 · ' + (selected === '' ? '全部' : selected) + '（' + String(docs.length) + '）'),
          confirmBox !== null && confirm.kind === 'document' ? confirmBox : null,
          docs.length === 0
            ? h('div', { className: 'sg2-empty' },
                h('span', null, selected === '' ? '还没有文档' : '这个分区还没有文档'),
                h('span', null, '把文件拖到上面的框里，或先点选另一个分区'),
              )
            : h('ul', { className: 'sg2-list' }, docRows),
        ),
        h('p', { className: 'sg2-db' }, '索引：' + (state.dbPath || '（尚未创建）')),
      )
    }

    /**
     * Composer chip + panel: which SAG2 libraries this conversation searches.
     * Modelled on the RAGFlow session knowledge picker: the chip sits in the
     * composer tool row ('conversation.input.left'), the panel portals to <body>
     * (the docked composer would clip a fixed child), and every tick is saved at once.
     */
    function SessionKnowledgePicker(props) {
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const locked = !!(props && props.locked === true)
      const [open, setOpen] = React.useState(false)
      const [state, setState] = React.useState({ status: 'idle', libraries: [], selected: [], inherited: true, error: '' })
      const [draft, setDraft] = React.useState([])
      const [saveState, setSaveState] = React.useState('idle')
      const [saveError, setSaveError] = React.useState('')
      const selectedRef = React.useRef([])
      selectedRef.current = state.selected

      const load = React.useCallback(async () => {
        if (!sessionId) return
        setState((previous) => ({ ...previous, status: 'loading', error: '' }))
        try {
          const data = await readSessionSelection(sessionId)
          const libraries = Array.isArray(data.libraries) ? data.libraries : []
          const selected = Array.isArray(data.selected) ? data.selected : []
          setState({ status: 'ready', libraries, selected, inherited: data.inherited !== false, error: '' })
          setDraft(selected)
        } catch (error) {
          setState({ status: 'error', libraries: [], selected: [], inherited: true, error: String((error && error.message) || error) })
        }
      }, [sessionId])

      React.useEffect(() => { void load() }, [load])

      React.useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => { if (event && event.key === 'Escape') setOpen(false) }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [open])

      const commit = async (next) => {
        setSaveState('saving')
        setSaveError('')
        setDraft(next)
        try {
          const result = await writeSessionSelection(sessionId, next)
          const selected = Array.isArray(result.selected) ? result.selected : next
          setState((previous) => ({ ...previous, selected, inherited: false }))
          setDraft(selected)
          setSaveState('saved')
        } catch (error) {
          setDraft(selectedRef.current)
          setSaveState('error')
          setSaveError(String((error && error.message) || error))
        }
      }

      const toggle = (name) => {
        const next = draft.includes(name) ? draft.filter((value) => value !== name) : draft.concat([name])
        void commit(next)
      }

      const count = state.selected.length
      const none = state.status === 'ready' && count === 0

      const trigger = h('button', {
        type: 'button',
        className: 'sg2-session-trigger',
        'data-state': none ? 'none' : 'some',
        'data-sag2-session-trigger': sessionId,
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        title: '本会话检索哪些 SAG2 分区',
        disabled: !sessionId || locked,
        onClick: () => {
          setOpen(!open)
          if (!open) void load()
        },
      },
        icon('book', 'sg2-session-trigger-icon'),
        h('span', { className: 'sg2-visually-hidden' }, '知识库'),
        state.status === 'ready' && count > 0 ? h('span', { className: 'sg2-session-badge' }, String(count)) : null,
      )

      if (!open) return trigger

      const rows = state.libraries.map((lib) => {
        const name = String(lib.name)
        const id = 'sag2-session-lib-' + name
        return h('li', { className: 'sg2-sessrow', key: name },
          h('input', {
            type: 'checkbox',
            id,
            checked: draft.includes(name),
            disabled: saveState === 'saving',
            onChange: () => { toggle(name) },
          }),
          h('label', { className: 'sg2-sessname', htmlFor: id }, name),
          h('span', { className: 'sg2-sessmeta' }, String(Number(lib.documents || 0)) + ' 篇'),
        )
      })

      let statusLine
      if (state.status === 'loading' || state.status === 'idle') statusLine = h('p', { className: 'sg2-status' }, '正在读取分区…')
      else if (state.status === 'error') statusLine = h('p', { className: 'sg2-status', 'data-tone': 'error' }, '读取失败：' + state.error)
      else if (saveState === 'error') statusLine = h('p', { className: 'sg2-status', 'data-tone': 'error' }, '保存失败：' + saveError)
      else if (state.inherited) statusLine = h('p', { className: 'sg2-status' }, '未单独设置，正在使用默认（全部分区）')
      else if (none) statusLine = h('p', { className: 'sg2-status', 'data-tone': 'error' }, '本会话不检索任何分区')
      else statusLine = h('p', { className: 'sg2-status', 'data-tone': 'success' }, '本会话已单独设置，改动立即生效')

      const panel = h('div', { className: 'sg2-mask', onClick: () => setOpen(false) },
        h('div', {
          className: 'sg2-pop',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '本会话检索的分区',
          onClick: (event) => event.stopPropagation(),
        },
          h('div', { className: 'sg2-pop-head' }, h('p', { className: 'sg2-pop-title' }, '本会话检索的分区')),
          h('p', { className: 'sg2-hint' }, '只对本会话生效，覆盖默认；改动立即保存，无需重启。全部取消勾选时，本会话不检索任何分区。'),
          statusLine,
          state.libraries.length === 0 && state.status === 'ready'
            ? h('p', { className: 'sg2-status' }, '还没有分区')
            : h('ul', { className: 'sg2-sesslist' }, rows),
          h('div', { className: 'sg2-pop-foot' },
            h('button', { type: 'button', className: 'sg2-btn', disabled: saveState === 'saving', onClick: () => { void commit(state.libraries.map((lib) => String(lib.name))) } }, '全选'),
            h('button', { type: 'button', className: 'sg2-btn', disabled: saveState === 'saving', onClick: () => { void commit([]) } }, '全不选'),
            h('button', { type: 'button', className: 'sg2-btn', 'data-primary': 'true', disabled: saveState === 'saving', onClick: () => setOpen(false) }, '关闭'),
          ),
        ),
      )

      let mounted = null
      try { mounted = require('react-dom').createPortal(panel, document.body) } catch { mounted = null }
      return h(React.Fragment, null, trigger, mounted)
    }

    const inject = ['slots']

    function apply(ctx) {
      ctx.effect(injectStyle, 'sag2-manager: styles')
      ctx.effect(
        () => ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: SECTION_ID, order: 60, label: () => 'SAG2 知识库' },
          Sag2ManagerSection,
        )),
        'sag2-manager: settings section',
      )
      // 'conversation.input.permission' is a single-slot owned by the permission chip, so the
      // session picker goes in 'conversation.input.left' (a list slot on the same tool row).
      ctx.effect(
        () => ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
          { name: 'conversation.input.left', id: 'sag2-session-knowledge', order: 40 },
          SessionKnowledgePicker,
        )),
        'sag2-manager: composer session knowledge picker',
      )
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  }
})
