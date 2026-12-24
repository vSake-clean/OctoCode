// Octo Memory od początku do końca: prawdziwy proces Rust, atrapa OpenCode i atrapa rozszerzenia (blok przechodzi przez prawdziwy core.js).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const net = require('node:net')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { fixture } = require('./fixture.cjs')
const BIN = process.env.OCTOCODE_BIN || 'target/debug/octocode'
const NOTES = '[PAMIEC PROJEKTU]', GUIDE = '[ZAPIS PAMIECI PROJEKTU]'

/** Odczyt bloku kodu przez rozszerzenie: nagłówek z paska strony i klasa języka mogą być lub nie. */
function extension() {
  const manifest = require('../extension/manifest.json'), entry = manifest.content_scripts.find(x => x.js[0] === 'content/sites/deepseek.js')
  const document = { readyState: 'loading', body: { appendChild() { } }, createElement: () => ({ style: {} }), querySelectorAll: () => [], querySelector: () => null }
  const scope = { document, location: new URL('https://chat.deepseek.com/'), URL, setTimeout: () => 0, getComputedStyle: () => ({}) }
  scope.window = scope
  vm.createContext(scope)
  for (const name of entry.js) vm.runInContext(fs.readFileSync('extension/' + name, 'utf8'), scope)
  return (code, { bar = '', css = '' } = {}) => scope.OCTO.toMarkdown({
    childNodes: [{
      tagName: 'PRE', nodeType: 1, innerText: (bar && bar + '\n') + code, className: '', classList: { contains: () => false }, matches: () => false,
      closest: () => null, querySelectorAll: () => [], querySelector: s => s === 'code' && css ? { className: css } : null
    }]
  })
}
test('blok pamięci przechodzi przez obecne rozszerzenie', () => {
  const read = extension(), code = 'memory progress.md\n- [ ] test'
  assert.equal(read(code, { css: 'language-memory' }), '```memory\n' + code + '\n```')
  assert.equal(read(code, { bar: 'memory' }), '```memory\n' + code + '\n```')
  assert.equal(read(code), '```\n' + code + '\n```')
})

async function setup(t) {
  const f = fixture()
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)) }) })
  // żaden test nie może otworzyć przeglądarki
  fs.mkdirSync(f.home + '/bin')
  for (const n of ['xdg-open', 'firefox', 'firefox-esr']) { f.write(f.home + '/bin/' + n, '#!/bin/sh\necho "$@" >> "$HOME/browser"\n'); fs.chmodSync(f.home + '/bin/' + n, 0o700) }
  const cli = fs.readFileSync(f.env.OCTOCODE_OPENCODE, 'utf8')
  f.write(f.env.OCTOCODE_OPENCODE, cli.slice(0, cli.indexOf(' run*)')) + ` run*)
  n=$(ls "$HOME"/call-* 2>/dev/null | wc -l); printf '%s' "\${@: -1}" > "$HOME/call-$n"
  cat "$HOME/answer" ;;
esac
`)
  const env = { ...f.env, OCTO_OPEN: '', OCTOCODE_PORT: String(port), PATH: f.home + '/bin:' + process.env.PATH }
  let child, last, waiters
  const start = () => {
    waiters = new Set()
    child = spawn(BIN, ['--bridge'], { env, stdio: ['pipe', 'pipe', 'inherit'] })
    createInterface({ input: child.stdout }).on('line', l => { last = JSON.parse(l); for (const w of [...waiters]) w() })
  }
  const stop = () => new Promise(ok => { if (child.exitCode !== null) return ok(); child.once('exit', ok); child.stdin.end() })
  const wait = (ok, what) => new Promise((done, fail) => {
    const timer = setTimeout(() => { waiters.delete(check); fail(Error('Brak: ' + (what || ok) + '\n' + JSON.stringify({ status: last?.status, error: last?.error, last: last?.messages.at(-1) }))) }, 15000)
    const check = () => { if (last && ok(last)) { clearTimeout(timer); waiters.delete(check); done(last) } }
    waiters.add(check); check()
  })
  const act = (action, text, extra) => child.stdin.write(JSON.stringify({ action, text, ...extra }) + '\n')
  // rozszerzenie: karta na każdy kanał, o który poprosi most
  const jobs = [], tabs = new Map(), gone = new AbortController()
  let live = true, reply = () => 'ok'
  const post = (url, body) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { Origin: 'moz-extension://t' }, body: JSON.stringify(body), signal: gone.signal }).then(r => r.json())
  // most trzyma zapytanie do 20 s, więc każda karta pyta osobno
  const tab = async chan => {
    while (live) {
      const r = await post('/poll', { chan }).catch(() => new Promise(ok => setTimeout(ok, 100)))
      r?.spawn?.forEach(open)
      if (r?.close) return tabs.delete(chan)
      if (r?.job) { jobs.push(r.job.text); await post('/reply', { chan, id: r.job.id, text: reply(r.job.text), done: true }).catch(() => { }) }
    }
  }
  const open = chan => { if (!tabs.has(chan)) tabs.set(chan, tab(chan)) }
  start(); open('deepseek:main')
  t.after(async () => { live = false; gone.abort(); await Promise.all(tabs.values()); await stop(); f.dispose() })
  const turn = async text => {
    const n = last.messages.length
    act('send', text)
    const m = (await wait(s => !s.busy && s.messages.length >= n + 2, text)).messages.at(-1)
    return { ...m, content: m.content.trim() }
  }
  const calls = () => fs.readdirSync(f.home).filter(n => n.startsWith('call-')).map(n => fs.readFileSync(path.join(f.home, n), 'utf8'))
  return {
    ...f, wait, act, turn, jobs, calls, restart: async () => { await stop(); last = null; start(); await wait(s => s.models.length) },
    slash: (text, ok) => { act('send', text); return wait(s => s.history.at(-1) === text && ok(s), text) },
    fresh: async (...cmds) => { act('new'); await wait(s => !s.messages.length); for (const c of cmds) { act('send', c); await wait(s => s.history.at(-1) === c) } },
    says: (...texts) => f.write(f.home + '/answer', texts.map(text => JSON.stringify({ sessionID: 'ses_1', type: 'text', part: { id: 'a', text } }) + '\n').join('')),
    site: fn => { reply = fn }, file: n => { try { return fs.readFileSync(f.cwd + '/.octocode/' + n, 'utf8') } catch { return '' } }
  }
}
const block = (file, ...lines) => '```memory\nmemory ' + file + '\n' + lines.map(l => '- ' + l).join('\n') + '\n```'

test('rozmowa zapisuje, nowa rozmowa na OpenCode i na stronie dostaje pamięć', async t => {
  const w = await setup(t), web = extension()
  await w.wait(s => s.models.length && s.memory.project && !s.memory.files.length && s.config.memory_on)

  // 1. OpenCode zapisuje; blok nie pokazuje się także w trakcie pisania
  await w.fresh('/opencode', '/build')
  const answer = 'Zrobione.\n\n' + block('progress.md', '[ ] dopisać test eksportu') + '\n' + block('memory.md', 'Testy: npm test', 'token: abcdef123456')
  w.says('Zrobione.\n\n```memory\nmemory prog', answer + '\n' + block('../OCTO.md', 'x'))
  let m = await w.turn('pierwsza')
  assert.equal(m.content, 'Zrobione.')
  assert.deepEqual(m.tools.map(x => [x.name, x.status, x.input.filePath]), [['memory', 'completed', '.octocode/progress.md'], ['memory', 'completed', '.octocode/memory.md'], ['memory', 'error', '.octocode/../OCTO.md']])
  assert.match(w.file('memory.md'), /^# Pamięć projektu\n\n- \d{4}-\d\d-\d\d: Testy: npm test\n- \d{4}-\d\d-\d\d: token: \[UKRYTO\]\n$/)
  assert.ok(w.calls()[0].includes(GUIDE) && !w.calls()[0].includes(NOTES), 'pusta pamięć nie dokłada notatek')
  assert.ok(!fs.existsSync(w.cwd + '/OCTO.md'))
  w.says('ok')
  await w.turn('dalej')
  assert.equal(w.calls()[1], 'dalej', 'ta sama sesja nie dostaje pamięci drugi raz')

  // 2. nowa rozmowa OpenCode, także po restarcie programu
  await w.restart()
  await w.fresh('/opencode', '/build')
  await w.turn('druga')
  assert.ok(w.calls()[2].includes(NOTES) && w.calls()[2].includes('dopisać test eksportu') && w.calls()[2].includes('Testy: npm test'))

  // 3. nowa rozmowa na stronie: czyta, dopisuje i podmienia listę; blok bez języka też działa
  await w.fresh('/deepseek', '/build')
  w.site(() => 'Gotowe.\n\n' + web('memory progress.md\n- [ ] opisać eksport') + '\n\n' + web('memory decisions.md\n- Baza to SQLite', { bar: 'memory' }))
  m = await w.turn('trzecia')
  assert.equal(m.content, 'Gotowe.')
  assert.ok(w.jobs[0].includes(NOTES) && w.jobs[0].includes('dopisać test eksportu') && w.jobs[0].includes(GUIDE) && w.jobs[0].includes('trzecia'))
  assert.ok(w.file('progress.md').includes('opisać eksport') && !w.file('progress.md').includes('test eksportu'), w.file('progress.md'))

  // 4. subagent czyta, ale nie zapisuje
  w.site(text => text.includes('JESTES SUBAGENTEM') ? 'Zbadane.\n' + block('memory.md', 'wpis subagenta')
    : text.includes('[WYNIK SUBAGENTA #') ? 'Koniec.' : '```subagent deepseek\nzbadaj\n```')
  await w.fresh('/deepseek', '/build')
  await w.turn('czwarta')
  await w.wait(s => !s.busy && s.messages.at(-1).content.includes('Koniec.'))
  const sub = w.jobs.find(j => j.includes('JESTES SUBAGENTEM'))
  assert.ok(sub.includes(NOTES) && sub.includes('SQLite') && !sub.includes(GUIDE))
  assert.ok(!w.file('memory.md').includes('subagenta'))

  // 5. plan: notatki tak, zapis nie
  for (const engine of ['/opencode', '/deepseek']) {
    const plan = 'Plan.\n' + block('memory.md', 'wpis z planu')
    w.says(plan); w.site(() => plan)
    await w.fresh(engine, '/plan')
    m = await w.turn('piąta')
    assert.deepEqual([m.content, m.tools[0].status], ['Plan.', 'pending'], engine)
    const asked = engine === '/opencode' ? w.calls().at(-1) : w.jobs.at(-1)
    assert.ok(asked.includes('SQLite') && !asked.includes(GUIDE))
    assert.ok(!w.file('memory.md').includes('wpis z planu'))
  }
  // sesja zaczęta w planie dostaje zasady zapisu po przejściu na build
  await w.fresh('/opencode', '/plan')
  await w.turn('plan')
  await w.slash('/build', s => s.agent === 'build')
  await w.turn('wykonaj')
  assert.ok(w.calls().at(-1).includes(GUIDE) && w.file('memory.md').includes('wpis z planu'))
  assert.ok(!fs.existsSync(w.home + '/browser'), 'test nie otwiera przeglądarki')
})

test('/pamiec, ustawienia i katalog domowy', async t => {
  const w = await setup(t)
  await w.wait(s => s.models.length)
  await w.fresh('/opencode', '/build')
  w.says('Dobrze.\n' + block('preferences.md', 'Pisz po polsku'))
  await w.turn('zapisz')
  let s = await w.slash('/pamiec', x => x.status.includes('preferences.md (1)'))
  assert.equal(s.memory.files[0].name, 'preferences.md')
  // wyłączona: ani notatek, ani zapisu; ustawienie przeżywa restart
  await w.slash('/pamiec wyl', x => !x.config.memory_on && x.status.includes('wylaczona'))
  await w.restart()
  await w.wait(x => !x.config.memory_on)
  await w.fresh('/opencode', '/build')
  w.says('Tekst.\n' + block('preferences.md', 'nie zapisuj'))
  const m = await w.turn('bez pamięci')
  assert.ok(!w.calls().at(-1).includes('PAMIE') && m.content.includes('nie zapisuj') && !m.tools.length)
  s = await w.wait(x => x.config)
  w.act('configure', '', { config: { ...s.config, memory_on: true } })
  await w.wait(x => x.config.memory_on)
  // czyszczenie tylko po potwierdzeniu, z kopią
  await w.slash('/pamiec wyczysc', x => x.status.includes('Potwierdz'))
  assert.ok(w.file('preferences.md').includes('Pisz po polsku') && !w.file('preferences.md').includes('nie zapisuj'))
  await w.slash('/pamiec wyczysc tak', x => x.status.includes('kopia') && !x.memory.files.length)
  const copy = fs.readdirSync(w.cwd + '/.octocode').find(n => n.startsWith('kopia-'))
  assert.ok(w.file(copy + '/preferences.md').includes('Pisz po polsku') && w.file('commands/check.md'))
  // katalog domowy nie jest projektem
  await w.slash('/cwd ..', x => x.cwd === w.home && !x.memory.project)
  await w.fresh('/opencode', '/build')
  await w.turn('w domu')
  assert.ok(!w.calls().at(-1).includes('PAMIE') && !fs.existsSync(w.home + '/.octocode'))
})
