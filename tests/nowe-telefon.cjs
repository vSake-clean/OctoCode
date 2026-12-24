// Powiadomienia na telefon. ntfy i Telegram to lokalny serwer, a całość idzie przez prawdziwy proces pluginu i prawdziwy proces Rust.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const dns = require('node:dns'), fs = require('node:fs'), http = require('node:http'), net = require('node:net'), os = require('node:os'), path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
require('../desktop/plugin-lib.cjs')
const { Plugins } = require('../desktop/plugins.cjs')
const { fixture } = require('./fixture.cjs')
const { english } = require('../desktop/lang.cjs')
const { activate } = require('../plugins/telefon/main.cjs'), send = require('../plugins/telefon/send.cjs')
const root = path.join(__dirname, '..'), source = path.join(root, 'plugins/telefon'), bin = process.env.OCTOCODE_BIN || path.join(root, 'target/debug/octocode')
const TOKEN = '123456789:AAtajnyTokenKtorego_NiktNieZobaczy-01', until = async (fn, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 10)) } assert.fail('Nie doczekano się: ' + what) }
const wait = ms => new Promise(r => setTimeout(r, ms))

/** Atrapa ntfy i Telegrama. `answer(req)` może zwrócić { status, headers, body } albo 'cisza'. */
async function phone(t) {
  const got = [], p = { got, answer: () => null }
  const s = http.createServer((req, res) => {
    let text = ''
    req.on('data', x => { text += x }).on('end', () => {
      const r = { url: req.url, headers: req.headers, body: text && JSON.parse(text) }, a = p.answer(r, got.push(r))
      if (a === 'cisza') return
      const bot = req.url.startsWith('/bot')
      res.writeHead(a?.status || 200, a?.headers).end(JSON.stringify(a?.body || (bot ? { ok: !a } : { event: a ? 'x' : 'message' })))
    })
  })
  await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close() })
  p.url = 'http://127.0.0.1:' + s.address().port
  return p
}
/** Plugin bez osobnego procesu: czas i odstępy ustawia test. */
function load(t, deps, data = {}) {
  const ctx = { data, saved: 0, save() { ctx.saved++ }, view(v) { ctx.shown = v }, project: { items: [] }, onProject() { } }
  const p = activate(ctx, { gap: 0, waits: [5, 5], second: 1, ...deps })
  t.after(() => p.look({ items: [] }))
  return { d: ctx.data, look: (...items) => p.look({ items }), act: async (n, v) => p.action(n, v), text: () => JSON.stringify(ctx.shown), card: () => ctx.shown.blocks[0], field: (id, key) => ctx.shown.blocks.find(b => b.id === id).fields.find(f => f.key === key) }
}
const mission = (status, created = 5, ended = null) => ({ uid: 1, title: 'Sklep dla ACME', status: status === 'running' ? 'running' : 'ready', mission: { status, created, ended } })

test('Milczy do udanej próby, a treść jest ogólna', async t => {
  const s = await phone(t), p = load(t, {})
  assert.match(p.field('ntfy', 'topic').value, /^octo-[a-z2-9]{24}$/); assert.notEqual(p.d.ntfy.topic, load(t, {}).d.ntfy.topic)
  assert.match(p.text(), /temat jest publiczny/); assert.match(p.text(), /tylko, gdy OctoCode jest włączony/)
  await p.act('set:ntfy', { server: s.url, topic: 'moj-temat' })
  p.look(mission('running')); p.look(mission('done', 5, 9)); await wait(40)
  assert.equal(s.got.length, 0); assert.equal(p.card().badge.text, 'Wyłączone')
  s.answer = () => ({ status: 403 }); await assert.rejects(p.act('test:ntfy', { server: s.url, topic: 'moj-temat' }), /wymaga logowania/)
  assert.equal(p.d.ntfy.on, false); s.answer = () => ({}); await assert.rejects(p.act('test:ntfy', { server: s.url, topic: 'moj-temat' }), /nie ma serwera ntfy/)
  s.answer = () => null; await p.act('test:ntfy', { server: s.url, topic: 'moj-temat' }); assert.equal(p.card().badge.text, 'Działają')
  assert.equal(s.got.at(-1).url, '/'); assert.deepEqual(s.got.at(-1).body, { topic: 'moj-temat', title: 'OctoCode', message: 'To jest próbne powiadomienie' })
  s.got.length = 0; p.look(mission('running', 6)); p.look(mission('done', 6, 9)); await until(() => s.got.length === 1, 'koniec misji')
  assert.equal(s.got[0].body.message, 'Misja skończona')
  await p.act('when', { end: true, stuck: true, title: true, wait: 60, min: 5 })
  p.look(mission('running', 7)); p.look(mission('blocked', 7, 9)); await until(() => s.got.length === 2, 'misja utknęła')
  assert.equal(s.got[1].body.message, 'Misja utknęła i czeka na Ciebie: Sklep dla ACME')
  await p.act('set:ntfy', { server: s.url, topic: 'inny' }); assert.equal(p.d.ntfy.on, false, 'zmiana tematu wymaga nowej próby')
})

test('Misja skończona między ramkami daje jedno powiadomienie, a historia żadnego', async t => {
  const s = await phone(t), p = load(t, { now: () => 1e12 }), x = (uid, status, created) => ({ ...mission(status, created), uid }), said = () => s.got.map(r => r.body.message)
  await p.act('test:ntfy', { server: s.url, topic: 'a' }); s.got.length = 0
  p.look(x(1, 'done', 1e9 - 60), x(2, 'blocked', 1e9 - 5)); p.look(x(3, 'planned', 1e9 + 1)); p.look(x(3, 'planned', 1e9 + 1)); await until(() => s.got.length, 'plan'); await wait(60)
  assert.deepEqual(said(), ['Plan misji gotowy'])
  // Trzy misje z jednej ramki to jedna wiadomość, nawet gdy odstęp już minął.
  p.look(x(4, 'done', 1e9 + 2), x(5, 'done', 1e9 + 3), x(6, 'blocked', 1e9 + 4)); await until(() => s.got.length > 1, 'zbiorcza'); await wait(60)
  assert.deepEqual(said().slice(1), ['Misja skończona (2)\nMisja utknęła i czeka na Ciebie'])
})

test('Misja, która stanęła sama, daje znać jak przy „utknęła”, a pauza i zatrzymanie milczą', async t => {
  const s = await phone(t), p = load(t, {}), said = () => s.got.map(r => r.body.message), x = (status, created, ended, stuck = false) => { const m = mission(status, created, ended); return { ...m, mission: { ...m.mission, stuck } } }
  await p.act('test:ntfy', { server: s.url, topic: 'a' }); s.got.length = 0
  p.look(x('running', 5)); p.look(x('paused', 5, 9)); p.look(x('running', 5)); p.look(x('stopped', 5, 10)); await wait(50); assert.deepEqual(said(), [], 'decyzja użytkownika')
  p.look(x('running', 5)); p.look(x('paused', 5, 11, true)); p.look(x('paused', 5, 11, true)); await until(() => s.got.length, 'stanęła sama'); await wait(30)
  assert.deepEqual(said(), ['Misja utknęła i czeka na Ciebie'])
  // Po wznowieniu liczy się od nowa, a wyłączone „Misja utknęła” obejmuje też ten przypadek.
  p.look(x('running', 5)); p.look(x('paused', 5, 20, true)); await until(() => s.got.length === 2, 'drugi raz')
  await p.act('when', { end: true, stuck: false }); p.look(x('running', 5)); p.look(x('paused', 5, 30, true)); await wait(50); assert.equal(s.got.length, 2)
})

test('Angielska aplikacja wysyła na telefon angielskie teksty, a widok zostaje bez zmian', async t => {
  const s = await phone(t), old = process.env.OCTOCODE_LANG, said = () => s.got.splice(0).map(r => r.body.message); let time = 1e12
  t.after(() => { if (old === undefined) delete process.env.OCTOCODE_LANG; else process.env.OCTOCODE_LANG = old })
  /** Te same zdarzenia w podanym języku; zwraca wszystko, co doszło na telefon. */
  const all = async lang => {
    process.env.OCTOCODE_LANG = lang
    const p = load(t, { now: () => time }), out = [], got = async what => { await until(() => s.got.length, what); await wait(20); out.push(...said()) }, x = (status, uid, ended) => ({ ...mission(status, uid, ended), uid })
    await p.act('test:ntfy', { server: s.url, topic: 'a' }); assert.equal(p.card().title, 'Powiadomienia'); await got('próbne')
    await p.act('when', { end: true, stuck: true, ask: true, long: true, wait: 5, min: 1 })
    for (const [i, end] of ['done', 'unverified', 'planned', 'blocked'].entries()) { p.look(x('running', i + 1)); p.look(x(end, i + 1, 9)); await got(end) }
    p.look({ uid: 9, title: 'x', status: 'approval', ask: '1-1' }); await got('zgoda')
    for (const end of ['ready', 'error']) { p.look({ uid: 10, title: 'x', status: 'running' }); time += 6e4; p.look({ uid: 10, title: 'x', status: end }); await got(end) }
    // Tytuły rozmów dają sześć różnych wierszy, więc ostatni to „i jeszcze 1”.
    await p.act('when', { end: true, title: true }); const six = [1, 2, 3, 4, 5, 6].map(n => 20 + n)
    p.look(...six.map(n => ({ ...x('running', n), title: 'T' + n }))); p.look(...six.map(n => ({ ...x('done', n, 9), title: 'T' + n }))); await got('zbiorcza')
    return out
  }
  const pl = await all('pl'), en = await all('en')
  assert.deepEqual(pl.slice(0, -1), ['To jest próbne powiadomienie', 'Misja skończona', 'Misja skończona bez pełnego sprawdzenia', 'Plan misji gotowy', 'Misja utknęła i czeka na Ciebie', 'Komenda czeka na zgodę', 'Odpowiedź gotowa', 'Odpowiedź przerwana błędem'])
  assert.deepEqual(en.slice(0, -1), pl.slice(0, -1).map(english), 'te same słowa co w oknie')
  assert.match(pl.at(-1), /^Misja skończona: T21\n[\s\S]+\ni jeszcze 1$/); assert.match(en.at(-1), /^Mission finished: T21\n[\s\S]+\nand 1 more$/)
})

test('Zdarzenia: bez powtórek, także po restarcie, zgoda po czasie i dłuższa odpowiedź', async t => {
  const s = await phone(t); let time = 1e12
  const p = load(t, { now: () => time }), said = () => s.got.map(r => r.body.message)
  await p.act('test:ntfy', { server: s.url, topic: 'a' }); s.got.length = 0
  await p.act('when', { end: true, stuck: true, ask: true, long: true, wait: 30, min: 1 }) // jednostka czasu w teście to 1 ms
  p.look(mission('done', 1, 2), { ...mission('stopped', 2, 3), uid: 2 }); await wait(30); assert.deepEqual(said(), [], 'skończona misja z historii')
  p.look(mission('running')); p.look(mission('paused', 5, 6)); p.look(mission('running')); time += 1e6; p.look(mission('done', 5, 9)); p.look(mission('done', 5, 9)); await until(() => s.got.length, 'misja'); await wait(30)
  assert.deepEqual(said(), ['Misja skończona'], 'misja nie jest liczona drugi raz jako odpowiedź')
  // Restart w trakcie misji i po niej: te same dane, nowy proces.
  p.look(mission('running', 20)); const q = load(t, { now: () => time }, JSON.parse(JSON.stringify(p.d)))
  q.look(mission('done', 20, 30)); await until(() => s.got.length === 2, 'koniec po restarcie')
  const again = JSON.parse(JSON.stringify(q.d)); again.live = [20]; load(t, { now: () => time }, again).look(mission('done', 20, 30)); await wait(40); assert.equal(s.got.length, 2)
  s.got.length = 0
  const ask = key => ({ uid: 3, title: 'x', status: 'approval', ask: key })
  q.look(ask('1-7')); await wait(5); q.look({ uid: 3, title: 'x', status: 'running' }); await wait(50); assert.deepEqual(said(), [], 'zgoda udzielona od razu')
  q.look(ask('1-8')); q.look(ask('1-8')); await until(() => s.got.length, 'zgoda'); await wait(50); assert.deepEqual(said(), ['Komenda czeka na zgodę']); assert.ok(!JSON.stringify(s.got).includes('rm '))
  q.look({ uid: 3, title: 'x', status: 'ready' }); await wait(20); assert.equal(s.got.length, 1, 'krótka odpowiedź')
  q.look({ uid: 3, title: 'x', status: 'running' }); time += 6e4; q.look({ uid: 3, title: 'x', status: 'error' }); await until(() => s.got.length === 2, 'długa odpowiedź'); assert.equal(said()[1], 'Odpowiedź przerwana błędem')
})

test('Wysyłka: ponowienia z odstępem, brak ponowień po ciszy, przekierowanie, tempo i łączenie', async t => {
  const s = await phone(t), other = await phone(t), c = { server: s.url, topic: 'a' }, o = { waits: [5, 5], ms: 5000 }
  let n = 0; s.answer = () => ++n < 3 ? { status: 503 } : null; assert.equal(await send.ntfy(c, 'x', o), ''); assert.equal(s.got.length, 3)
  s.answer = () => ({ status: 429 }); s.got.length = 0; assert.match(await send.ntfy(c, 'x', o), /za dużo/); assert.equal(s.got.length, 3)
  s.answer = () => 'cisza'; s.got.length = 0; assert.match(await send.ntfy(c, 'x', { ...o, ms: 800 }), /nie wiadomo, czy/); assert.equal(s.got.length, 1, 'po ciszy nie wiadomo, czy doszło, więc bez ponowień')
  s.answer = () => ({ status: 307, headers: { location: other.url } }); s.got.length = 0
  assert.match(await send.telegram({ token: TOKEN, chat: '1' }, 'x', { ...o, api: s.url }), /przekierowuje/); assert.equal(s.got.length, 1); assert.equal(other.got.length, 0, 'token poszedł na obcy host')
  assert.match(await send.ntfy({ server: 'http://127.0.0.1:9', topic: 'a' }, 'x', o), /nie przyjmuje/)
  // Kilka zdarzeń naraz to jedna wiadomość, a odstęp między wysyłkami obowiązuje.
  s.answer = () => null; s.got.length = 0; const p = load(t, { gap: 150 }), at = Date.now(); await p.act('test:ntfy', c)
  p.look({ ...mission('running', 1), uid: 1 }, { ...mission('running', 2), uid: 2 }, { ...mission('running', 3), uid: 3 }); p.look({ ...mission('done', 1, 5), uid: 1 }, { ...mission('done', 2, 5), uid: 2 }, { ...mission('blocked', 3, 5), uid: 3 })
  await until(() => s.got.length === 2, 'zbiorcza'); assert.ok(Date.now() - at >= 150); assert.equal(s.got[1].body.message, 'Misja skończona (2)\nMisja utknęła i czeka na Ciebie'); await wait(200); assert.equal(s.got.length, 2)
  const still = load(t, { gap: 15000, now: () => 1e12 }); await still.act('test:ntfy', c); await assert.rejects(still.act('test:ntfy', c), /Poczekaj/)
})

test('Adresy: tylko https, a http w sieci lokalnej', async t => {
  assert.equal(send.server(' https://ntfy.example.com/ '), 'https://ntfy.example.com'); assert.equal(send.server('http://192.168.1.5:8080'), 'http://192.168.1.5:8080'); assert.equal(send.server('http://[::1]:80/'), 'http://[::1]')
  for (const bad of ['http://8.8.8.8', 'http://172.32.0.1', 'http://[2001:db8::1]', 'ftp://127.0.0.1', 'ntfy.sh', '', 'https://ja:haslo@ntfy.sh', 'https://ntfy.sh/?auth=x']) assert.throws(() => send.server(bad), /https|sieci lokalnej|hasła/, bad)
  // Nazwa z http wskazująca publiczny adres nie dostaje żadnego połączenia.
  t.mock.method(dns, 'lookup', (_h, o, done) => o.all ? done(null, [{ address: '203.0.113.7', family: 4 }]) : done(null, '203.0.113.7', 4))
  assert.match(await send.ntfy({ server: 'http://publiczny.test', topic: 'a' }, 'x', { waits: [] }), /sieci lokalnej/)
})

test('Token Telegrama: nie ma go w widoku, błędach ani wyjściu procesu, plik ma prawa 600', async t => {
  const s = await phone(t), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octocode-telefon-')), src = dir + '/telefon'
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  // Ten sam kod co w katalogu, tylko adres API wskazuje atrapę.
  fs.cpSync(source, src, { recursive: true }); fs.renameSync(src + '/main.cjs', src + '/plugin.cjs')
  fs.writeFileSync(src + '/main.cjs', `const p = require('./plugin.cjs'); exports.activate = ctx => p.activate(ctx, { api: ${JSON.stringify(s.url)}, gap: 0, waits: [5, 5], second: 1 })`)
  const seen = [], make = () => { const m = new Plugins({ config: dir + '/config', catalog: dir, ask() { }, cancel() { }, notify: (...a) => seen.push(a), changed: () => seen.push(m.list()) }); t.after(() => m.stopAll()); return m }
  let m = make(); await m.install(src)
  const p = () => m.list().installed[0], card = () => p().view?.blocks[0], file = dir + '/config/plugin-data/telefon.json'
  await until(card, 'widok')
  m.action('telefon', 'test:telegram', { token: TOKEN + ' zle', chat: '42' }); await until(() => /nie wygląda na token/.test(p().error), 'zły token')
  s.answer = () => ({ status: 401, body: { ok: false, description: 'Unauthorized ' + TOKEN } }); m.action('telefon', 'test:telegram', { token: TOKEN, chat: '42' }); await until(() => /nie zna tego tokena/.test(p().error), 'odmowa')
  await until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(TOKEN), 'zapis'); assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const field = () => p().view.blocks.find(b => b.id === 'telegram').fields[0]; assert.equal(field().type, 'secret'); assert.equal(field().empty, 'zapisany'); assert.equal(field().value, undefined)
  s.answer = () => null; await wait(20); m.action('telefon', 'test:telegram', { token: '', chat: '42' }); await until(() => card().badge.text === 'Działają', 'próba z zapisanym tokenem')
  assert.equal(s.got.at(-1).url, `/bot${TOKEN}/sendMessage`); assert.deepEqual([s.got.at(-1).body.chat_id, s.got.at(-1).body.text], ['42', 'OctoCode: To jest próbne powiadomienie'])
  const items = (status, x) => ({ cwd: '/p', title: 't', uid: 1, items: [{ ...mission(status, 5, status === 'done' ? 9 : null), cwd: '/p', engine: 'qwen', ...x }] })
  s.got.length = 0; m.state(items('running')); m.state(items('done')); await until(() => s.got.length === 1, 'misja'); await wait(30)
  await m.stopAll(); m = make(); m.state(items('done')); m.startAll(); await until(card, 'po restarcie'); await wait(100); assert.equal(s.got.length, 1, 'powtórka po restarcie')
  m.action('telefon', 'forget'); await until(() => field().empty === '', 'usunięty token'); await until(() => !fs.readFileSync(file, 'utf8').includes(TOKEN), 'plik bez tokena')
  m.running.get('telefon').child.kill('SIGKILL'); await until(() => /zakończył/.test(p().error), 'awaria')
  assert.ok(!JSON.stringify(seen).includes(TOKEN.slice(12)), 'token trafił do okna')
})

test('Od prawdziwego procesu Rust do telefonu: zgoda i plan misji', { timeout: 60000 }, async t => {
  const f = fixture(), s = await phone(t), dir = path.join(f.home, 'apka'); t.after(f.dispose); fs.mkdirSync(dir)
  f.write(f.data + '/state.json', { agent: 'build', engine: 'deepseek', cwd: dir, approve: true, memory_on: false, fallback_on: false, mission: { levels: ['deepseek', '', '', ''], skip: 'test/small, test/large', tries: 1, secs: 30 } })
  const port = await new Promise(r => { const x = net.createServer().listen(0, '127.0.0.1', () => { const { port } = x.address(); x.close(() => r(port)) }) })
  const p = load(t, {}), child = spawn(bin, ['--bridge'], { cwd: root, env: { ...f.env, NODE_TEST_CONTEXT: undefined, OCTO_OPEN: '', OCTOCODE_PORT: String(port) }, stdio: ['pipe', 'pipe', 'inherit'] })
  let live = true, last; const tabs = new Set(), frames = []
  t.after(() => new Promise(r => { live = false; if (child.exitCode !== null) return r(); child.once('exit', r); child.stdin.end() }))
  const m = new Plugins({ config: f.home + '/config', catalog: f.home, ask() { }, cancel() { }, notify() { }, changed() { } })
  createInterface({ input: child.stdout }).on('line', l => { last = JSON.parse(l); m.state(last); frames.push(m.project); p.look(...m.project.items) })
  const post = (url, body) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { Origin: 'moz-extension://test' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({}))
  const plan = { summary: 'x', run: 'node a.js', tasks: [{ id: 'a', title: 'Rdzeń', stage: 'Backend', desc: 'a.js', deps: [], files: ['a.js'], check: ['node --check a.js'] }], criteria: [{ text: 'Działa', cmd: 'node a.js' }] }
  const tab = async chan => { if (tabs.has(chan)) return; tabs.add(chan); while (live) { const { job, spawn: more = [] } = await post('/poll', { chan }); more.forEach(c => void tab(c)); if (!job) { await wait(40); continue }
    await post('/reply', { chan, id: job.id, done: true, text: job.text.includes('ANALIZA WYMAGAŃ') ? '```json\n' + JSON.stringify(plan) + '\n```' : job.text.startsWith('[WYNIK]') ? 'Koniec.' : '```bash\necho sekretna-komenda\n```' }) } }
  await p.act('test:ntfy', { server: s.url, topic: 'a' }); await p.act('when', { end: true, stuck: true, ask: true, wait: 50, min: 1 }); s.got.length = 0
  await until(() => last, 'ramka'); void tab('deepseek:main'); const go = (text, action = 'send', key) => child.stdin.write(JSON.stringify({ action, text, key }) + '\n')
  go('zrób coś'); await until(() => s.got.length === 1, 'zgoda', 20000); assert.equal(s.got[0].body.message, 'Komenda czeka na zgodę')
  assert.ok(!JSON.stringify(frames).includes('sekretna'), 'plugin zobaczył treść komendy')
  go('', 'allow', last.waiting[0]); await until(() => !last.busy, 'koniec odpowiedzi', 20000)
  go('/plan'); go('/new'); go('/plan'); go('/mission Licznik')
  await until(() => s.got.length >= 2, 'plan misji', 30000).catch(e => { e.message += '\n' + JSON.stringify({ got: s.got.map(x => x.body), status: last.status, error: last.error, busy: last.busy, mission: last.mission }); throw e })
  assert.equal(last.mission.status, 'planned'); assert.equal(s.got[1].body.message, 'Plan misji gotowy')
})

test('Od prawdziwego procesu Rust do telefonu: limit wszystkich silników zatrzymuje misję i daje znać', { timeout: 60000 }, async t => {
  const f = fixture(), s = await phone(t), dir = path.join(f.home, 'apka'); t.after(f.dispose); fs.mkdirSync(dir)
  f.write(f.data + '/state.json', { agent: 'build', engine: 'opencode', cwd: dir, approve: false, memory_on: false, fallback_on: false })
  f.write(f.env.OCTOCODE_OPENCODE, `#!/bin/sh
case "$1" in models) echo test/small ;; session) echo '[]' ;; *) echo '{"type":"error","error":{"message":"Free usage limit reached"}}' ;; esac
`)
  const p = load(t, {}), child = spawn(bin, ['--bridge'], { cwd: root, env: { ...f.env, NODE_TEST_CONTEXT: undefined, OCTO_OPEN: '' }, stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(() => new Promise(r => { if (child.exitCode !== null) return r(); child.once('exit', r); child.stdin.end() }))
  const m = new Plugins({ config: f.home + '/config', catalog: f.home, ask() { }, cancel() { }, notify() { }, changed() { } }); let last
  createInterface({ input: child.stdout }).on('line', l => { last = JSON.parse(l); m.state(last); p.look(...m.project.items) })
  await p.act('test:ntfy', { server: s.url, topic: 'a' }); s.got.length = 0
  await until(() => last?.models.length, 'modele', 20000); child.stdin.write(JSON.stringify({ action: 'send', text: '/mission Licznik' }) + '\n')
  await until(() => last.mission && !last.busy && last.mission.status !== 'running', 'koniec przebiegu', 30000)
  assert.equal(last.mission.status, 'paused'); assert.match(last.mission.reason, /wyczerpany limit/)
  await until(() => s.got.length, 'powiadomienie'); assert.equal(s.got[0].body.message, 'Misja utknęła i czeka na Ciebie')
})
