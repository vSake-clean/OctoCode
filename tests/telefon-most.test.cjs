// Most do telefonu: prawdziwy serwer HTTPS na losowym porcie, a test udaje telefon i przeglądarkę.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto'), dgram = require('node:dgram'), fs = require('node:fs'), https = require('node:https'), os = require('node:os'), path = require('node:path'), vm = require('node:vm')
const cert = require('../desktop/cert.cjs')
const { Remote, Delta, encode } = require('../desktop/remote.cjs')
const shim = fs.readFileSync(path.join(__dirname, '../desktop/phone/shim.js'), 'utf8')
const until = async (fn, what, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 10)) } assert.fail('Nie doczekano się: ' + what) }

async function setup(t, extra = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-telefon-'))
  const dist = path.join(home, 'dist')
  fs.mkdirSync(dist + '/assets', { recursive: true })
  fs.writeFileSync(dist + '/index.html', `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'">\n  <script type="module" src="./assets/app.js"></script></head><body></body></html>`)
  fs.writeFileSync(dist + '/assets/app.js', 'console.log(1)')
  const got = { actions: [], plugin: [], asked: [], views: [] }
  const r = new Remote({
    dir: path.join(home, 'config'), data: path.join(home, 'data'), dist, web: path.join(__dirname, '../desktop/phone'), port: 0, host: '127.0.0.1', name: 'pracownia', version: '9.9.9',
    action: v => got.actions.push(v), plugin: async (...a) => { got.plugin.push(a); return '' }, shot: async f => 'zdjecie:' + f, instructions: () => 'NOTATKI',
    changed: v => got.views.push(v), ask: p => got.asked.push(p), ...extra
  })
  await r.enable(true)
  t.after(async () => { await r.stop(); fs.rmSync(home, { recursive: true, force: true }) })
  return { r, got, home, port: r.o.port }
}
/** Zapytanie HTTPS jak z telefonu: bez sprawdzania łańcucha, z odciskiem certyfikatu serwera. */
function call(port, route, { method = 'GET', body, headers = {}, raw } = {}) {
  return new Promise((ok, fail) => {
    // bez wznawiania sesji TLS: wznowiona sesja nie podaje certyfikatu serwera
    const req = https.request({ host: '127.0.0.1', port, path: route, method, agent: false, rejectUnauthorized: false, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }, res => {
      const fp = crypto.createHash('sha256').update(res.socket.getPeerCertificate(true).raw).digest('hex')
      const parts = []
      res.on('data', c => parts.push(c)).on('end', () => { const text = Buffer.concat(parts).toString(); let json = null; try { json = JSON.parse(text) } catch { } ok({ status: res.statusCode, headers: res.headers, text, json, fp }) })
    })
    req.on('error', fail)
    req.end(raw ?? (body ? JSON.stringify(body) : undefined))
  })
}
/** Strumień zdarzeń: zbiera ramki, dopóki test go nie zamknie. */
function events(port, headers) {
  const frames = []
  const req = https.request({ host: '127.0.0.1', port, path: '/api/events', agent: false, rejectUnauthorized: false, headers }, res => {
    frames.status = res.statusCode
    let buf = ''
    res.on('data', c => { buf += c; for (let i; (i = buf.indexOf('\n')) >= 0;) { frames.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1) } })
    res.on('end', () => { frames.ended = true }).on('close', () => { frames.ended = true })
  })
  req.on('error', () => { frames.ended = true })
  req.end()
  frames.close = () => req.destroy()
  return frames
}
async function pair(env, device = 'Pixel', web = false) {
  const nonce = crypto.randomBytes(16).toString('hex')
  const answer = call(env.port, '/api/pair', { method: 'POST', body: { device, nonce, web } })
  const p = await until(() => env.r.view().pending.find(x => x.device === device), 'prośba o parowanie')
  return { nonce, answer, p }
}

test('Certyfikat jest poprawny, a kod zależy od odcisku i liczby telefonu', () => {
  const c = cert.create('OctoCode test'), x = new crypto.X509Certificate(c.cert)
  assert.equal(x.fingerprint256.replace(/:/g, '').toLowerCase(), c.fp)
  assert.ok(x.verify(x.publicKey)); assert.ok(x.checkPrivateKey(crypto.createPrivateKey(c.key)))
  assert.ok(new Date(x.validTo) > new Date(Date.now() + 19 * 365 * 864e5))
  assert.match(cert.code(c.fp, 'ab'), /^\d{6}$/)
  assert.equal(cert.code(c.fp, 'ab'), cert.code(c.fp.toUpperCase(), 'ab'))
  assert.notEqual(cert.code(c.fp, 'ab'), cert.code(cert.create().fp, 'ab'))
})

test('Parowanie: kod jak na telefonie, klucz tylko po zgodzie, na komputerze zostaje skrót', async t => {
  const env = await setup(t)
  const hello = await call(env.port, '/api/hello')
  assert.equal(hello.json.name, 'pracownia'); assert.equal(hello.json.fp, hello.fp)
  // bez zgody nic nie wolno
  assert.equal((await call(env.port, '/api/events')).status, 401)
  assert.equal((await call(env.port, '/api/action', { method: 'POST', body: { action: 'send', text: 'x' } })).status, 401)
  const no = await pair(env, 'Obcy')
  assert.equal(env.got.asked.at(-1).device, 'Obcy')
  env.r.answer(no.p.id, false)
  assert.equal((await no.answer).status, 403)
  const yes = await pair(env, 'Pixel 9')
  assert.equal(yes.p.code, cert.code(hello.fp, yes.nonce), 'komputer pokazuje kod liczony z odcisku, który widzi telefon')
  env.r.answer(yes.p.id, true)
  const r = await yes.answer
  assert.equal(r.status, 200); assert.equal(r.json.fp, hello.fp); assert.match(r.json.token, /^[\w-]{40,}$/)
  assert.equal(r.headers['set-cookie'], undefined, 'aplikacja dostaje klucz w odpowiedzi, nie w ciasteczku')
  const saved = fs.readFileSync(path.join(env.home, 'config/telefon.json'), 'utf8')
  assert.ok(!saved.includes(r.json.token)); assert.ok(saved.includes(crypto.createHash('sha256').update(r.json.token).digest('hex')))
  assert.equal((fs.statSync(path.join(env.home, 'config/telefon-cert.json')).mode & 0o777), 0o600)
  assert.deepEqual(env.r.view().devices.map(d => d.name), ['Pixel 9'])
  // ten sam certyfikat po ponownym uruchomieniu, bo telefon go zapamiętał
  await env.r.stop(); env.r.id = null; await env.r.start()
  assert.equal((await call(env.port, '/api/hello')).fp, hello.fp)
})

test('Za dużo próśb o parowanie i zła prośba', async t => {
  const env = await setup(t)
  assert.equal((await call(env.port, '/api/pair', { method: 'POST', body: { device: 'x', nonce: 'krótka' } })).status, 400)
  const asks = []
  for (let i = 0; i < 3; i++) asks.push(await pair(env, 'T' + i))
  assert.equal((await call(env.port, '/api/pair', { method: 'POST', body: { device: 'T4', nonce: 'a'.repeat(32) } })).status, 429)
  for (const a of asks) env.r.answer(a.p.id, false)
  await Promise.all(asks.map(a => a.answer))
})

test('Telefon dostaje stan różnicami i wysyła akcje, a język i pluginy z zewnątrz są zablokowane', async t => {
  const env = await setup(t)
  const { answer, p } = await pair(env)
  env.r.answer(p.id, true)
  const auth = { Authorization: 'Bearer ' + (await answer).json.token }
  const big = 'x'.repeat(5000)
  env.r.state({ uid: 1, title: 'Start', initial: 'TEKST STARTOWY', busy: false, messages: [{ user: true, content: big }, { user: false, content: 'a' }] })
  env.r.emit('diff', { cwd: '/p', files: [] })
  const f = events(env.port, auth)
  await until(() => f.some(x => x.t === 's'), 'pierwszy stan')
  assert.equal(f[0].t, 'hello'); assert.equal(f[0].name, 'pracownia'); assert.equal(f[0].device, 'Pixel')
  assert.ok(f.some(x => x.t === 'diff'))
  const first = f.find(x => x.t === 's')
  assert.equal(first.p.initial, undefined, 'tekst startowy okna nie idzie na telefon'); assert.equal(first.p.instructions, 'NOTATKI')
  assert.equal(first.m.length, 2)
  // tylko zmiana ostatniej wiadomości i jednego klucza: bez 5000 znaków pierwszej wiadomości
  for (let i = 0; i < 10; i++) env.r.state({ uid: 1, title: 'Start', busy: true, messages: [{ user: true, content: big }, { user: false, content: 'a' + 'b'.repeat(i) }] })
  await until(() => f.filter(x => x.t === 's').at(-1).m?.[0].content === 'abbbbbbbbb', 'ostatni stan')
  const later = f.filter(x => x.t === 's').slice(1)
  assert.ok(later.length <= 3, 'ramki są łączone, a nie wysyłane po każdej zmianie: ' + later.length)
  for (const x of later) { assert.equal(x.f, 1); assert.ok(!JSON.stringify(x).includes(big)) }
  assert.deepEqual(later[0].p, { busy: true })
  env.r.state({ uid: 1, busy: true, messages: [] })
  await until(() => f.filter(x => x.t === 's').at(-1).d?.includes('title'), 'usunięty klucz')
  // akcje
  assert.equal((await call(env.port, '/api/action', { method: 'POST', body: { action: 'send', text: 'hej', uid: 1 }, headers: auth })).status, 200)
  assert.deepEqual(env.got.actions, [{ action: 'send', text: 'hej', uid: 1 }])
  for (const action of ['lang', 'pluginAsk', 'pluginCancel']) assert.equal((await call(env.port, '/api/action', { method: 'POST', body: { action }, headers: auth })).status, 400)
  assert.equal(env.got.actions.length, 1)
  assert.equal((await call(env.port, '/api/plugin', { method: 'POST', body: { op: 'folder' }, headers: auth })).json.error, 'Plugin z folderu instaluje się na komputerze')
  assert.equal((await call(env.port, '/api/plugin', { method: 'POST', body: { op: 'enable', id: 'notatnik' }, headers: auth })).json.error, '')
  assert.deepEqual(env.got.plugin, [['enable', 'notatnik', undefined, undefined]])
  assert.equal((await call(env.port, '/api/shot', { method: 'POST', body: { file: '/a.png' }, headers: auth })).json.data, 'zdjecie:/a.png')
  env.r.emit('toast', 'Skopiowano do schowka')
  await until(() => f.some(x => x.t === 'toast'), 'komunikat')
  assert.equal(env.r.view().devices[0].online, true)
  // usunięcie telefonu zamyka strumień i unieważnia klucz
  env.r.forget(env.r.view().devices[0].id)
  await until(() => f.ended, 'zamknięty strumień')
  assert.equal((await call(env.port, '/api/action', { method: 'POST', body: { action: 'send' }, headers: auth })).status, 401)
})

test('Przeglądarka: strona parowania, ciasteczko, okno z warstwą telefonu i ochrona przed obcymi stronami', async t => {
  const env = await setup(t)
  const page = await call(env.port, '/')
  assert.equal(page.status, 200); assert.match(page.text, /pair\.js/); assert.match(page.headers['content-security-policy'], /default-src 'self'/)
  assert.equal((await call(env.port, '/assets/app.js')).status, 401)
  const { answer, p } = await pair(env, 'Chrome', true)
  assert.equal(p.code, '', 'przeglądarka nie widzi certyfikatu, więc nie ma kodu do porównania')
  env.r.answer(p.id, true)
  const r = await answer
  const cookie = r.headers['set-cookie'][0].split(';')[0]
  assert.match(r.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/); assert.match(r.headers['set-cookie'][0], /Secure/)
  const app = await call(env.port, '/', { headers: { Cookie: cookie } })
  assert.match(app.text, /<script src="\.\/phone\.js"><\/script>\n {2}<script type="module"/)
  assert.match(app.text, /default-src 'none'; connect-src 'self'; script-src 'self'/)
  assert.equal((await call(env.port, '/phone.js', { headers: { Cookie: cookie } })).text, shim)
  assert.equal((await call(env.port, '/assets/app.js', { headers: { Cookie: cookie } })).headers['cache-control'], 'max-age=31536000, immutable')
  for (const bad of ['/assets/../../remote.cjs', '/assets/%2e%2e/%2e%2e/remote.cjs', '/assets/..%2f..%2fremote.cjs', '/assets/%00'])
    assert.equal((await call(env.port, bad, { headers: { Cookie: cookie } })).status, 404, bad)
  // ciasteczko bez nagłówka X-Octo nie wystarczy, więc obca strona nie wyśle akcji
  assert.equal((await call(env.port, '/api/action', { method: 'POST', body: { action: 'send' }, headers: { Cookie: cookie } })).status, 403)
  assert.equal((await call(env.port, '/api/action', { method: 'POST', body: { action: 'send' }, headers: { Cookie: cookie, 'X-Octo': '1' } })).status, 200)
  // plik z telefonu ląduje w katalogu danych pod bezpieczną nazwą
  const up = await call(env.port, '/api/upload?name=' + encodeURIComponent('../../zdjęcie z wakacji.png'), { method: 'POST', raw: Buffer.from('PNGDATA'), headers: { Cookie: cookie, 'X-Octo': '1' } })
  assert.equal(path.dirname(up.json.path), path.join(env.home, 'data/telefon')); assert.match(path.basename(up.json.path), /^\d+-zdjęcie_z_wakacji\.png$/)
  assert.equal(fs.readFileSync(up.json.path, 'utf8'), 'PNGDATA')
  const dirs = await call(env.port, '/api/dirs', { method: 'POST', body: { path: env.home }, headers: { Cookie: cookie, 'X-Octo': '1' } })
  assert.deepEqual(dirs.json.dirs, ['config', 'data', 'dist'])
  const out = await call(env.port, '/api/unpair', { method: 'POST', headers: { Cookie: cookie, 'X-Octo': '1' } })
  assert.match(out.headers['set-cookie'][0], /Max-Age=0/)
  assert.equal((await call(env.port, '/', { headers: { Cookie: cookie } })).text, page.text)
})

test('Telefon znajduje komputer rozgłoszeniem UDP', async t => {
  const env = await setup(t)
  const udp = dgram.createSocket('udp4')
  t.after(() => udp.close())
  const reply = new Promise(ok => udp.on('message', m => ok(JSON.parse(m))))
  udp.bind(0, () => { udp.send('nie json', env.port, '127.0.0.1'); udp.send(JSON.stringify({ octo: 'szukam' }), env.port, '127.0.0.1') })
  const r = await reply
  assert.equal(r.octo, 'jestem'); assert.equal(r.port, env.port); assert.equal(r.fp, env.r.identity().fp); assert.equal(r.name, 'pracownia')
})

test('Wyłączony most nie słucha, a zajęty port daje zrozumiały błąd', async t => {
  const env = await setup(t)
  const other = await setup(t, { port: env.port })
  assert.ok(!other.r.server); assert.match(other.r.view().error, new RegExp(`Port ${env.port} jest zajęty`))
  await env.r.enable(false)
  await assert.rejects(call(env.port, '/api/hello'), /ECONNREFUSED/)
  assert.equal(env.r.view().on, false)
})

test('Pasek sterowania pulpitem na telefonie: stan przy połączeniu, zmiany i Zatrzymaj', async t => {
  const ops = []
  const env = await setup(t, { pulpit: async op => { ops.push(op); return op === 'stop' ? true : { claude: 'claude mcp add' } } })
  const { answer, p } = await pair(env)
  env.r.answer(p.id, true)
  const auth = { Authorization: 'Bearer ' + (await answer).json.token }
  const live = { client: 'claude-code', act: 'click', color: ['#D85A30', '#fff'] }
  env.r.emit('pulpit', live)
  const f = events(env.port, auth)
  t.after(() => f.close())
  // telefon połączony w trakcie sterowania od razu widzi pasek
  await until(() => f.some(x => x.t === 'pulpit'), 'stan paska przy połączeniu')
  assert.deepEqual(f.find(x => x.t === 'pulpit').v, live)
  env.r.emit('pulpit', null)
  await until(() => f.filter(x => x.t === 'pulpit').length === 2, 'koniec sterowania')
  assert.equal(f.filter(x => x.t === 'pulpit')[1].v, null)
  assert.deepEqual((await call(env.port, '/api/pulpit', { method: 'POST', body: { op: 'stop' }, headers: auth })).json, { v: true })
  assert.deepEqual((await call(env.port, '/api/pulpit', { method: 'POST', body: { op: 'setup' }, headers: auth })).json, { v: { claude: 'claude mcp add' } })
  assert.equal((await call(env.port, '/api/pulpit', { method: 'POST', body: { op: 'on' }, headers: auth })).status, 400, 'telefon nie włącza sterowania tą drogą')
  assert.equal((await call(env.port, '/api/pulpit', { method: 'POST', body: { op: 'stop' } })).status, 401, 'bez sparowania nic')
  assert.deepEqual(ops, ['stop', 'setup'])
  // po ponownym połączeniu pasek znika, gdy sterowanie skończyło się w międzyczasie
  const g = events(env.port, auth)
  t.after(() => g.close())
  await until(() => g.some(x => x.t === 'pulpit'), 'stan paska po ponownym połączeniu')
  assert.equal(g.find(x => x.t === 'pulpit').v, null)
})

test('Warstwa telefonu przekazuje oknu pasek pulpitu i Zatrzymaj', async () => {
  const sent = [], window = {
    OctoNative: { request: (id, route, body) => { sent.push([route, JSON.parse(body)]); setTimeout(() => window.__octoReply(id, true, JSON.stringify({ v: true }))) }, ready() { }, copy: () => true },
    addEventListener() { }, dispatchEvent() { }, localStorage: { getItem: () => 'pl' }
  }
  const document = { readyState: 'complete', documentElement: { classList: { add() { } }, style: {} }, body: null, querySelector: () => null }
  vm.runInNewContext(shim, { window, document, navigator: { language: 'pl' }, localStorage: window.localStorage, setTimeout, clearTimeout, console, KeyboardEvent: class { } })
  const live = { client: 'codex', act: 'type', color: ['#444444', '#fff'] }
  window.__octoEvent(JSON.stringify({ t: 'pulpit', v: live }))
  const desk = []
  // okno otwarte w trakcie sterowania dostaje ostatni stan paska
  window.octo.listen(() => { }, () => { }, () => { }, () => { }, () => { }, () => { }, v => desk.push(v))
  window.__octoEvent(JSON.stringify({ t: 'pulpit', v: null }))
  assert.deepEqual(JSON.parse(JSON.stringify(desk)), [live, null])
  assert.equal(await window.octo.pulpit('stop'), true)
  assert.deepEqual(sent, [['/api/pulpit', { op: 'stop' }]])
})

test('Warstwa telefonu składa stan z różnic tak samo, jak był na komputerze', () => {
  const frames = [], d = new Delta(), states = [
    { uid: 1, title: 'A', busy: false, items: [{ uid: 1 }], messages: [] },
    { uid: 1, title: 'A', busy: true, items: [{ uid: 1 }], messages: [{ user: true, content: 'hej', reasoning: '', tools: [] }] },
    { uid: 1, title: 'A', busy: true, error: 'Błąd', items: [{ uid: 1 }, { uid: 2 }], messages: [{ user: true, content: 'hej', reasoning: '', tools: [] }, { user: false, content: 'Cze', reasoning: '', tools: [] }] },
    { uid: 1, title: 'B', busy: false, items: [{ uid: 1 }, { uid: 2 }], messages: [{ user: true, content: 'hej', reasoning: '', tools: [] }, { user: false, content: 'Cześć!', reasoning: '', tools: [] }] },
    { uid: 2, title: 'Nowy', busy: false, items: [{ uid: 1 }, { uid: 2 }], messages: [] }]
  const seen = [], sent = [], window = {
    OctoNative: { request: (id, route, body) => sent.push([route, JSON.parse(body)]), ready() { }, copy: () => true },
    addEventListener() { }, dispatchEvent() { }, localStorage: { getItem: () => 'pl' }
  }
  const document = { readyState: 'complete', documentElement: { classList: { add() { } }, style: {} }, body: null, querySelector: () => null }
  vm.runInNewContext(shim, { window, document, navigator: { language: 'pl' }, localStorage: window.localStorage, setTimeout, clearTimeout, console, KeyboardEvent: class { } })
  window.__octoEvent(JSON.stringify({ t: 'hello', name: 'pracownia', device: 'Pixel' }))
  for (const s of states) { const f = d.frame(s, encode(s)); if (f) { frames.push(f); window.__octoEvent(JSON.stringify(f)) } }
  window.octo.listen(v => seen.push(JSON.parse(JSON.stringify(v))), () => { }, () => { }, () => { }, () => { }, () => { })
  assert.deepEqual(seen.at(-1), states.at(-1), 'okno, które wystartowało później, dostaje najnowszy stan')
  window.octo.listen(v => seen.push(JSON.parse(JSON.stringify(v))), () => { }, () => { }, () => { }, () => { }, () => { })
  seen.length = 0
  const d2 = new Delta()
  window.__octoEvent(JSON.stringify({ t: 'hello', name: 'pracownia', device: 'Pixel' }))
  for (const s of states) { const f = d2.frame(s, encode(s)); if (f) window.__octoEvent(JSON.stringify(f)) }
  assert.deepEqual(seen, states)
  assert.equal(d.frame(states.at(-1), encode(states.at(-1))), null, 'bez zmian nie ma ramki')
  assert.equal(window.octo.phone.name(), 'pracownia')
  // język ustawia tylko okno na komputerze
  window.octo.send({ action: 'lang', text: 'en' }); window.octo.send({ action: 'send', text: 'hej' })
  assert.deepEqual(sent, [['/api/action', { action: 'send', text: 'hej' }]])
})

test('Tekst do czytania: bez kodu i znaczników, zdanie po zdaniu, a początek się nie zmienia', () => {
  const ts = require('typescript'), src = fs.readFileSync(path.join(__dirname, '../desktop/speech.ts'), 'utf8').replace(/^import .*$/gm, '')
  const m = {}
  new Function('exports', 'tr', ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(m, s => s)
  const reply = 'Zmieniłem **plik** `cache.ts`. Oto kod:\n```ts\nexport const ttl = 300\n```\nSzczegóły: [dokumentacja](https://example.com/docs) i https://x.y/z\n- punkt pierwszy\n1. punkt drugi\n| a | b |\n# Nagłówek\nsnake_case_name działa'
  assert.equal(m.speakable(reply), 'Zmieniłem plik cache.ts. Oto kod:\n (pomijam kod) \nSzczegóły: dokumentacja i link \npunkt pierwszy\npunkt drugi\nNagłówek\nsnake case name działa')
  // rosnąca odpowiedź: każdy krótszy wynik jest początkiem dłuższego, więc przeczytany kawałek się nie zmienia
  let spoken = '', at = 0
  for (let i = 1; i <= reply.length; i++) {
    const clean = m.speakable(reply.slice(0, i)), [piece, next] = m.chunk(clean, at, i === reply.length)
    assert.ok(clean.startsWith(spoken), 'zmieniony początek przy ' + i)
    spoken += piece; at = next
  }
  assert.equal(spoken, m.speakable(reply))
  assert.deepEqual(m.chunk('Pierwsze zdanie. Drugie bez kropki', 0, false), ['Pierwsze zdanie.', 16])
  assert.deepEqual(m.chunk('Bez końca', 0, false), ['', 0])
  assert.equal(m.chunk('a, '.repeat(120), 0, false)[0], 'a, '.repeat(80).slice(0, 239))
  assert.equal(m.join('Napisz', 'testy'), 'Napisz testy'); assert.equal(m.join('', ' testy'), 'testy'); assert.equal(m.join('Lista:\n', 'jeden'), 'Lista:\njeden'); assert.equal(m.join('a ', ''), 'a ')
  assert.ok(m.quiet('no-match')); assert.ok(!m.quiet('network'))
  assert.match(m.heardError('not-allowed'), /mikrofonu/)
})

test('Okno telefonu przez most: czat, akcja wykonana na komputerze, parowanie, dyktowanie i rozmowa głosowa', t => {
  const { spawnSync } = require('node:child_process'), electron = path.join(__dirname, '../node_modules/electron/dist/electron')
  if (!fs.existsSync(path.join(__dirname, '../dist/index.html')) || spawnSync('which', ['xvfb-run']).status) return t.skip('potrzebne dist i xvfb-run')
  const r = spawnSync(path.join(__dirname, 'ukryty.sh'), [electron, path.join(__dirname, 'telefon-okno.cjs')], { encoding: 'utf8', timeout: 150000 })
  assert.match(r.stdout, /^TELEFON OK$/m, r.stdout + r.stderr.slice(-1500))
})
