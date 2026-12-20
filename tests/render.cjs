// Render statyczny w Node. Bez przeglądarki, kont, danych użytkownika ani skryptów w HTML.
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { inspect } = require('../desktop/git.cjs')
const { fixture } = require('./fixture.cjs')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const root = path.join(__dirname, '..')
// Zachowaj uchwyty zdarzeń do testów bez przeglądarki. Używamy elementów
// tworzonych przez React w bieżącym renderze, bez uruchamiania efektów DOM.
let controls = []
function record(type, props, ...children) {
  if (typeof type === 'string' && props) controls.push({ type, ...props })
  return React.createElement(type, props, ...children)
}
require.extensions['.tsx'] = (mod, file) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, compilerOptions: {
      module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "record", jsxFragmentFactory: "React.Fragment", target: ts.ScriptTarget.ES2022, esModuleInterop: true
    }
  })
  mod._compile('const record = globalThis.record, React = require("react");\n' + outputText, file)
}
require.extensions['.svg'] = (mod, file) => { mod.exports = 'data:image/svg+xml;base64,' + fs.readFileSync(file).toString('base64') }
require.extensions['.css'] = () => { }
global.record = record
global.requestAnimationFrame = fn => fn()
const actions = []
global.window = { innerWidth: 1340, octo: {
  send: v => actions.push(v),
  path: f => f.path,
  pick: async () => ['/tmp/wybrany.txt']
} }
global.localStorage = { getItem: () => null }
const { App } = require('../desktop/index.tsx')
async function load(f) {
  const child = spawn(path.join(root, 'target/debug/octocode'), ['--bridge'], { env: f.env, stdio: ['pipe', 'pipe', 'inherit'] })
  const frames = createInterface({ input: child.stdout })
  child.stdin.end()
  for await (const line of frames) return JSON.parse(line)
  throw Error('Brak pierwszej ramki')
}
test('React: pełny widok i wąskie okno, komendy, zgoda, SVG i bezpieczny Markdown', async t => {
  const f = fixture()
  t.after(f.dispose)
  const s = await load(f), d = await inspect(f.cwd)
  s.cwd = '/projekty/Atlas'
  for (const item of s.items) item.cwd = s.cwd
  // Port zerowy jest celowo odizolowany od profilu Firefoksa.
  s.bridgeError = ''; s.connected = false
  const render = (draft = '') => renderToStaticMarkup(React.createElement(App, { s, d, draft, notes: '', saveNotes() { }, write() { } }))
  const wide = render()
  assert.match(wide, /class="left"/)
  assert.match(wide, /class="right"/)
  assert.match(wide, /cache.test.ts/)
  assert.match(wide, /DeepThink/)
  assert.match(wide, /ds · /)
  assert.ok(!wide.includes('INTERNAL_SENTINEL_NYX'))
  for (const [, attrs, body] of wide.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
    assert.match(attrs, /title=/)
    assert.match(body, /<svg/)
  }
  window.innerWidth = 500
  const small = render('/lo')
  assert.ok(!small.includes('class="left"') && !small.includes('class="right"'))
  assert.match(small, /\/loop stop/)
  s.waiting = [1, 'echo hello']
  s.messages[1].content = '<script>example()</script>'
  const gate = render()
  assert.match(gate, /Uruchom/); assert.match(gate, /Odrzuć/)
  assert.ok(!gate.includes('<script>'))
  if (process.argv.includes('--preview')) {
    const css = fs.readFileSync(path.join(root, 'desktop/style.css'), 'utf8')
    const html = (body, width) => '<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>OctoCode – podgląd statyczny</title><style>' + css + 'body{max-width:' + width + 'px;margin:auto}.layout{pointer-events:none}</style><body>' + body + '</body></html>'
    fs.writeFileSync(path.join(root, 'docs/podglad.html'), html(wide, 1440))
    fs.writeFileSync(path.join(root, 'docs/podglad-waski.html'), html(small, 500))
  }
})

test('React: Enter, Shift+Enter, historia, załączniki oraz decyzje dla konkretnego polecenia', async t => {
  const f = fixture()
  t.after(f.dispose)
  const s = await load(f)
  s.waiting = [77, 'echo próba']
  s.running = [[40, 'sleep 10']]
  window.innerWidth = 1340
  let value
  const screen = draft => {
    controls = []
    actions.length = 0
    value = draft
    renderToStaticMarkup(React.createElement(App, { s, draft, notes: '', saveNotes() {}, write(v) { value = v } }))
    return controls.find(c => c.type === 'textarea')
  }
  const key = (editor, key, shiftKey = false, isComposing = false) => {
    let prevented = false
    editor.onKeyDown({ key, shiftKey, nativeEvent: { isComposing }, preventDefault() { prevented = true } })
    return prevented
  }
  let editor = screen('próba')
  assert.equal(key(editor, 'Enter', true), false)
  assert.equal(key(editor, 'Enter', false, true), false)
  assert.equal(actions.length, 0)
  assert.equal(key(editor, 'Enter'), true)
  assert.equal(actions[0].text, 'próba')
  assert.equal(value, '')
  editor = screen('')
  assert.equal(key(editor, 'ArrowUp'), true)
  assert.equal(value, 'wcześniej')
  editor = screen('/lo')
  key(editor, 'Tab')
  assert.equal(value, '/loop ')
  assert.equal(actions.length, 0)
  key(screen('/attach'), 'Enter')
  await Promise.resolve()
  assert.equal(actions[0].action, 'attach')
  assert.equal(actions[0].text, '/tmp/wybrany.txt')
  controls.find(c => c.onDrop).onDrop({ preventDefault() {}, dataTransfer: { files: [{ path: '/tmp/test 2' }, {}] } })
  assert.equal(actions[1].text, '/tmp/test 2')
  assert.equal(actions.length, 2)
  for (const [title, action, id] of [
    ['Zatwierdź tę komendę', 'allow', 77], ['Odrzuć tę komendę', 'deny', 77],
    ['Pomiń tylko tę komendę', 'skip', 40], ['Nowe zadanie (Ctrl+N)', 'new', undefined]
  ]) {
    controls.find(c => c.title === title).onClick()
    const v = actions.at(-1)
    assert.deepEqual([v.action, v.key, v.uid], [action, id, s.uid])
  }
  for (const e of s.engines) {
    s.engine = e.key
    screen('')
    const modes = controls.filter(c => c.type === 'select').map(c => c['aria-label'])
    assert.equal(modes.includes('Model OpenCode'), e.key === 'opencode')
    assert.equal(modes.includes('DeepThink'), e.key === 'deepseek')
    assert.equal(modes.includes('Myślenie na stronie'), ['qwen','zai','kimi','chatgpt'].includes(e.key))
  }
})
