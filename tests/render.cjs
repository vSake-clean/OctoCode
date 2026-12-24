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
require.extensions['.ts'] = require.extensions['.tsx'] = (mod, file) => {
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
  assert.match(wide, /<em>ds<\/em>/)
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
  s.waiting = [77, 'echo próba', '/projekt/api']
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

test('React: lista pluginów, widok nadzorcy, formularz i nieznane bloki', async t => {
  const f = fixture()
  t.after(f.dispose)
  const s = await load(f)
  window.innerWidth = 1340
  const calls = []
  window.octo.plugin = async (...a) => { calls.push(a); return '' }
  const base = { id: 'nadzorca', name: 'Nadzorca', version: '1', description: 'opis', author: '', icon: '__proto__', permissions: ['Czyta sesje'] }
  const show = (start, plugins) => {
    controls = []
    return renderToStaticMarkup(React.createElement(App, { s, start, plugins, draft: '', notes: '', saveNotes() { }, write() { } }))
  }
  const list = show('plugins', { installed: [], available: [base] })
  assert.match(list, /Czyta sesje/); assert.ok(!list.includes('class="right"'))
  controls.find(c => c.title === 'Zainstaluj Nadzorca').onClick()
  assert.deepEqual(calls.pop().slice(0, 2), ['install', 'nadzorca'])
  const blocks = [
    { type: 'html', id: 'x', html: '<b>zle</b>' },
    { type: 'card', id: 'j', title: '<img src=x>', badge: { text: 'Działa', tone: 'live' }, actions: [{ label: 'Wstrzymaj', action: 'pause', value: { id: 'j' } }], log: [{ time: '1', who: 'ocena', text: 'wpis' }] },
    { type: 'form', id: 'n', title: 'Nowy', open: true, fields: [{ key: 'thread', type: 'select', label: 'Sesja', options: [['th', 'Sklep']] }, { key: 'engine', type: 'engine', label: 'Kto', value: 'deepseek' }, { key: 'max', type: 'number', label: 'Ile', value: 20 }, { key: 'ok', type: 'check', label: 'Zgoda', value: true }], actions: [{ label: 'Uruchom', action: 'create', primary: true }] }]
  const page = show('plugin:nadzorca', { installed: [{ ...base, enabled: true, running: true, error: '', update: '', view: { blocks } }], available: [] })
  assert.ok(!page.includes('<img') && !page.includes('zle')); assert.match(page, /DeepSeek · Firefox/)
  for (const [, attrs, body] of page.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) { assert.match(attrs, /title=/); assert.match(body, /<svg/) }
  controls.find(c => c.title === 'Wstrzymaj').onClick()
  assert.deepEqual(calls.pop(), ['action', 'nadzorca', 'pause', { id: 'j' }])
  controls.find(c => c.title === 'Uruchom').onClick()
  assert.deepEqual(calls.pop()[3], { thread: 'th', engine: 'deepseek', max: 20, ok: true })
  assert.match(show('plugin:nadzorca', { installed: [], available: [] }), /Pluginy/)
})

test('React: test stron pokazuje stan, czas i radę, a pierwsze kliknięcie nic nie wysyła', () => {
  const { SiteTest } = require('../desktop/sites.tsx'), acts = [], mark = (state, tip = '', ms = null) => ({ state, tip, ms, at: 1766570000 })
  const row = (key, name, card, ask = null, now = null) => ({ key, name, now, card: card && mark(card, card === 'noinput' ? 'Zaloguj się na stronie' : ''), ask })
  const show = extra => { controls = []; return renderToStaticMarkup(React.createElement(SiteTest, { act: (...a) => acts.push(a), s: { probe: { note: '', running: false, stopping: false, rows: [
    row('opencode', 'OpenCode', 'ok'), row('qwen', 'Qwen', 'ok', mark('ok', '', 1240)), row('zai', 'Z.ai', 'ok', mark('silent', 'Przeładuj kartę')), row('kimi', 'Kimi', 'noinput')], ...extra } } })) }
  let html = show({}); const send = () => controls.find(x => x.title === 'Wyślij próbne pytanie')
  for (const text of ['CLI gotowe', 'Karta gotowa', '1,2 s', 'Nie odpowiada', 'Przeładuj kartę', 'Niezalogowany lub brak pola', 'Zaloguj się na stronie', 'zużywa po jednej wiadomości z limitu Twojego konta', 'Wyślij próbne pytanie (3)']) assert.ok(html.includes(text), text)
  send().onClick(); assert.deepEqual(acts, [], 'pytanie poszło bez potwierdzenia')
  controls.find(x => x.title?.startsWith('Sprawdź karty')).onClick(); assert.deepEqual(acts.pop(), ['probeCards'])
  html = show({ running: true, note: 'Brak rozszerzenia', rows: [row('qwen', 'Qwen', 'ok', null, 'running'), row('zai', 'Z.ai', 'ok', null, 'queued')] })
  assert.ok(html.includes('Czekam na odpowiedź') && html.includes('W kolejce') && html.includes('Brak rozszerzenia') && !send()); controls.find(x => x.title === 'Przerwij próbne pytania').onClick(); assert.deepEqual(acts.pop(), ['probeStop'])
})

test('Octo: 80 różnych scenek rysuje się w kadrze, a dobór zna narzędzia i kalendarz', () => {
  const { ACTS, stage, pickAct, actFor, seasonal } = require('../desktop/octo-acts.tsx'), { draw, VIEW } = require('../desktop/octo.tsx')
  assert.equal(ACTS.length, 80); assert.equal(new Set(ACTS.map(a => a.id)).size, 80); assert.equal(new Set(ACTS.map(a => a.name)).size, 80)
  const paint = m => { const ops = [], g = { canvas: {}, clearRect() { }, beginPath() { }, roundRect() { }, fill() { }, fillRect(...a) { assert.ok(a.every(Number.isFinite)); ops.push([this.fillStyle, ...a].join()) } }; draw(g, 4, { t: 1e6, mood: 'idle', moodT: 9, ...m }); return ops.join(';') }
  const seen = new Set()
  for (const a of ACTS) {
    const frames = new Set()
    for (let t = 0; t <= a.len; t += .1) {
      const s = stage(a.id, t)
      for (const r of [...s.back, ...s.front]) { assert.ok(r.slice(0, 4).every(Number.isFinite), a.id); assert.ok(r[2] >= 0 && r[3] >= 0, a.id + ' ujemny rozmiar'); assert.match(r[4], /^(#|rgba\(|transparent)/, a.id) }
      frames.add(paint({ anim: 'plan', act: a.id, actT: t }))
    }
    assert.ok(frames.size > 1, a.id + ' stoi'); seen.add(paint({ anim: 'build', act: a.id, actT: a.len * .5 }))
    const mid = stage(a.id, a.len * .5); assert.ok([...mid.back, ...mid.front].some(r => r[0] < VIEW.x + VIEW.w && r[0] + r[2] > VIEW.x && r[1] < VIEW.y + VIEW.h && r[1] + r[3] > VIEW.y) || mid.dx || mid.dy, a.id + ' poza kadrem')
  }
  assert.equal(seen.size, 80)
  assert.ok(seasonal(new Date(2026, 11, 22, 12)).includes('mikolaj')); assert.ok(!seasonal(new Date(2026, 6, 1, 12)).includes('mikolaj'))
  for (let i = 0; i < 1; i += .01) { const id = pickAct('sen', new Date(2026, 4, 1, 12), () => i); assert.ok(id !== 'sen' && id !== 'mikolaj') }
  assert.equal(actFor({ name: 'bash', input: { command: 'npm test' } }), 'testy'); assert.equal(actFor({ name: 'read', input: null }), 'ksiazka'); assert.equal(actFor(), '')
  const { nextAct } = require('../desktop/octo.tsx')
  assert.equal(nextAct(true, 'testy', ''), 'testy'); for (let i = 0; i < 300; i++) { const id = nextAct(true, i % 2 ? 'testy' : '', 'testy'); assert.ok(id && id !== 'testy' && id !== 'sen') }
  {
  // Płynne przejścia: pierwsza klatka jest tam, gdzie skończyła poprzednia scenka, i nic nie skacze po drodze.
  const { draw, blendTent } = require('../desktop/octo.tsx'), { ACTS } = require('../desktop/octo-acts.tsx')
  let rects = []
  const g = { canvas: { width: 380, height: 240 }, globalAlpha: 1, clearRect() { rects = [] }, fillRect(x, y, w, h) { rects.push([x, y, w, h, this.fillStyle, +this.globalAlpha.toFixed(3)]) }, beginPath() { }, roundRect() { }, fill() { } }
  const pose = (act, actT, anim = 'plan') => ({ anim, t: 1e6, mood: 'working', moodT: 1, act, actT })
  assert.deepEqual(blendTent([[0, 0], [1, 1]], [[2, 2], [3, 3], [4, 4]], 0), [[0, 0], [1, 1], [1, 1]])
  const far = (a, b) => Math.max(Math.abs(a.dx - b.dx), Math.abs(a.dy - b.dy), ...b.tent.map((p, n) => { const q = a.tent[Math.min(n, a.tent.length - 1)]; return Math.hypot(p[0] - q[0], p[1] - q[1]) }))
  for (const anim of ['plan', 'build', 'nyx']) for (const [n, a] of ACTS.entries()) {
    const b = ACTS[(n + 1) % ACTS.length], from = draw(g, 20, pose(a.id, a.len - .01, anim))
    let last = draw(g, 20, pose(b.id, 0, anim), from, 0); assert.ok(far(from, last) < .01, a.id + ' → ' + b.id)
    const end = draw(g, 20, pose(b.id, 0, anim)), plain = JSON.stringify(rects)
    for (let k = 1; k <= 27; k++) { const now = draw(g, 20, pose(b.id, 0, anim), from, k / 27); assert.ok(far(last, now) <= Math.max(far(from, end), far(end, from)) * .1 + .25, a.id + ' → ' + b.id); last = now }
    assert.equal(JSON.stringify(rects), plain, 'koniec przejścia to zwykła klatka'); assert.equal(g.globalAlpha, 1)
  }
  }
})

test('React: Markdown, kolorowanie, historia według dat, nowe bloki pluginów i galeria', async t => {
  const f = fixture(); t.after(f.dispose)
  const s = await load(f), { Markdown, paint } = require('../desktop/widgets.tsx'), { period } = require('../desktop/index.tsx')
  const html = renderToStaticMarkup(React.createElement(Markdown, { text: '# Tytuł\n\n- [x] a\n  1. b\n> cytat\n---\n[opis](https://a.pl/x) i https://b.pl. [zle](javascript:alert(1))\n```js\nconst x = "a" // <b>\n```' }))
  assert.match(html, /☑/); assert.match(html, /class="quote"/); assert.match(html, /<hr/); assert.match(html, /href="https:\/\/a.pl\/x"/); assert.match(html, /href="https:\/\/b.pl"/)
  assert.ok(!html.includes('href="javascript') && !html.includes('<b>')); assert.match(html, /x-key">const/); assert.match(html, /x-com/)
  const src = 'def f(a): # "x"\n  return \'y\' + 12\n', text = n => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : text(n.props.children)
  assert.equal(text(paint(src, 'python')), src); assert.equal(text(paint(src, 'ts')), src)
  const now = new Date(2026, 11, 22, 12), sec = d => new Date(2026, 11, 22 - d, 9).getTime() / 1000
  assert.deepEqual([sec(0), sec(1), sec(3), sec(20), sec(90), '', undefined, '2026-12-21T10:00:00'].map(v => period(v, now)), ['Dzisiaj', 'Wczoraj', 'Ostatnie 7 dni', 'Ostatnie 30 dni', 'Starsze', 'Historia', 'Historia', 'Wczoraj'])
  window.innerWidth = 1340
  const calls = []; window.octo.plugin = async (...a) => { calls.push(a); return '' }
  const show = (start, blocks) => { controls = []; return renderToStaticMarkup(React.createElement(App, { s, start, plugins: { installed: blocks ? [{ id: 'x', name: 'X', version: '1', description: '', author: '', icon: 'Eye', permissions: [], enabled: true, running: true, error: '', update: '', view: { blocks } }] : [], available: [] }, draft: '', notes: '', saveNotes() { }, write() { } })) }
  const page = show('plugin:x', [{ type: 'stats', items: [['Port', 5, 'warn']] }, { type: 'bars', title: 'B', items: [['a', 2], ['b', 0]] }, { type: 'bars', title: 'K', columns: true, items: [['a', 2]] }, { type: 'row', actions: [{ label: 'Rób', action: 'r' }] },
    { type: 'list', id: 'l', title: 'L', items: [{ title: '<i>', badge: { text: 'z' }, actions: [{ label: 'Wyślij', action: 'use', value: 7 }] }] }, { type: 'text', id: 't', title: 'T', text: '**w**', open: true },
    { type: 'form', id: 'f', title: 'F', open: true, fields: [{ key: 'h', type: 'hidden', label: '', value: 'tajne-pole' }], actions: [{ label: 'Zapisz', action: 's' }] }])
  assert.match(page, /class="card stat warn"/); assert.match(page, /width:100%/); assert.match(page, /<strong>w<\/strong>/); assert.ok(!page.includes('<i>&') && !page.includes('tajne-pole'))
  controls.find(c => c.title === 'Wyślij').onClick({ preventDefault() { } }); assert.deepEqual(calls.pop(), ['action', 'x', 'use', 7])
  controls.find(c => c.title === 'Zapisz').onClick({ preventDefault() { } }); assert.deepEqual(calls.pop()[3], { h: 'tajne-pole' })
  assert.equal((show('octo').match(/title="Pokaż: /g) || []).length, 80)
})
