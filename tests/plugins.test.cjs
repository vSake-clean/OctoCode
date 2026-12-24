const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const { Plugins } = require('../desktop/plugins.cjs')
const { activate } = require('../plugins/nadzorca/main.cjs')
const judge = require('../plugins/nadzorca/judge.cjs')
const { Session } = require('../plugins/nadzorca/codex.cjs')
const catalog = path.join(__dirname, '../plugins')
const temp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'octocode-plugin-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d }
const until = async (fn, what) => { for (const end = Date.now() + 5000; Date.now() < end;) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 15)) } assert.fail('Nie doczekano się: ' + what) }

function make(dir, id, code, extra = {}) {
  const d = path.join(dir, id)
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(d + '/plugin.json', JSON.stringify({ api: 1, id, name: id, version: '1.0', description: 'opis', main: 'main.cjs', permissions: ['ask'], ...extra }))
  fs.writeFileSync(d + '/main.cjs', code)
  return d
}
function manager(t, config, over = {}) {
  const m = new Plugins({ config, catalog, ask() { }, cancel() { }, notify() { }, changed() { }, ...over })
  t.after(() => m.stopAll())
  return m
}

test('Pluginy: instalacja, widok, pytanie do silnika, dane po restarcie, wyłączenie i usunięcie', async t => {
  const dir = temp(t), config = dir + '/config', cancelled = []
  const src = make(dir, 'echo-test', `exports.activate = ctx => { ctx.data.n = (ctx.data.n || 0) + 1; ctx.save(); const show = text => ctx.view({ blocks: [{ type: 'note', text }] }); show('start ' + ctx.data.n)
    return { async action(name, v) { if (name === 'blad') throw Error('celowy'); if (name === 'koniec') process.exit(3); show(await ctx.ask('deepseek', v)) } } }`)
  const m = manager(t, config, { ask: (id, engine, text) => text === 'wisi' ? 0 : m.answer(id, true, engine + ':' + text), cancel: id => cancelled.push(id) })
  assert.deepEqual(m.list().available.map(p => p.id), fs.readdirSync(catalog).filter(n => fs.existsSync(path.join(catalog, n, 'plugin.json'))).sort())
  await m.install(src)
  const p = () => m.list().installed[0], text = () => p().view?.blocks[0].text
  await until(() => text() === 'start 1', 'widok')
  m.action('echo-test', 'pytaj', 'x')
  await until(() => text() === 'deepseek:x', 'odpowiedź silnika')
  m.action('echo-test', 'blad')
  await until(() => p().error === 'celowy', 'błąd akcji')
  assert.equal(p().running, true)
  m.action('echo-test', 'pytaj', 'wisi')
  await until(() => m.asks.size === 1, 'pytanie w toku')
  await m.enable('echo-test', false)
  assert.equal(p().running, false); assert.equal(p().error, ''); assert.equal(cancelled.length, 1)
  const again = manager(t, config)
  again.startAll()
  assert.equal(again.list().installed[0].running, false)
  await again.enable('echo-test', true)
  await until(() => again.list().installed[0].view?.blocks[0].text === 'start 2', 'dane po restarcie')
  again.action('echo-test', 'koniec')
  await until(() => /kod 3/.test(again.list().installed[0].error), 'awaria pluginu')
  await again.remove('echo-test')
  assert.deepEqual(again.list().installed, [])
  assert.deepEqual(fs.readdirSync(config + '/plugin-data'), [])
})

test('Pluginy: odrzucenie złego manifestu, wyjścia poza folder, dowiązań i brak uprawnienia', async t => {
  const dir = temp(t), m = manager(t, dir + '/config')
  await assert.rejects(m.install(dir), /plugin.json/)
  await assert.rejects(m.install(make(dir, 'a1', '', { id: '../zle' })), /id/)
  await assert.rejects(m.install(make(dir, 'a2', '', { main: '../a1/main.cjs' })), /main/)
  await assert.rejects(m.install(make(dir, 'a3', '', { api: 2 })), /wersji/)
  await assert.rejects(m.install(make(dir, 'a4', '', { permissions: ['root'] })), /uprawnienie/)
  const link = make(dir, 'a5', '')
  fs.symlinkSync('/etc/hostname', link + '/plik')
  await assert.rejects(m.install(link), /dowiązanie/)
  await assert.rejects(m.remove('../config'), /Nie ma/)
  await m.install(make(dir, 'a6', `exports.activate = async ctx => { await ctx.ask('deepseek', 'x').catch(e => ctx.view({ blocks: [{ type: 'note', text: e.message }] })) }`, { permissions: [] }))
  await until(() => /uprawnienia ask/.test(m.list().installed[0].view?.blocks[0].text), 'odmowa ask')
})

// Atrapa Codexa: plik przebiegu, do którego test dopisuje tury, i lista wysłanych wiadomości.
function world(t, replies, form = {}) {
  const file = path.join(temp(t), 'sesja.jsonl'), sent = [], asked = [], notes = []
  let time = 1_800_000_000_000, n = 0
  const line = payload => fs.appendFileSync(file, JSON.stringify({ type: 'event_msg', payload }) + '\n')
  const begin = user => { line({ type: 'task_started', turn_id: 't' + ++n }); line({ type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: user }] } }) }
  const end = (agent, error) => line({ type: 'task_complete', turn_id: 't' + n, last_agent_message: agent, ...(error && { error }) })
  const turn = (user, agent, error) => { begin(user); end(agent, error) }
  const codex = { Session, threads: async () => [{ id: 'th', title: 'Sklep', cwd: '/p/sklep', path: file }], queue: async (id, text) => { sent.push(text) } }
  const ctx = {
    data: {}, save() { }, view(v) { ctx.shown = v }, notify: (a, b) => notes.push(b),
    ask: async (engine, text) => { asked.push(text); const r = replies.shift(); if (r instanceof Error) throw r; assert.ok(r, 'Nieoczekiwane pytanie'); return typeof r === 'string' ? r : JSON.stringify(r) }
  }
  const p = activate(ctx, { codex, now: () => time, every: 1e6 })
  t.after(p.stop)
  return {
    p, sent, asked, notes, line, begin, end, turn, ctx, pass: min => { time += min * 60000 }, get time() { return time }, get job() { return p.jobs[0] },
    async go() { await new Promise(r => setImmediate(r)); await p.action('create', { thread: 'th', goal: 'Zrób sklep z testami', context: 'Sklep firmy testowej', mode: 'goal', engine: 'deepseek', every: 0, max: 20, limits: true, confirm: false, ...form }) }
  }
}
const say = (decision, message = '', reason = 'powód') => ({ decision, message, reason })

test('Nadzorca: prowadzi do celu, zawraca na temat i kończy, nie wysyła podwójnie', async t => {
  const w = world(t, [say('continue', 'Dodaj testy'), 'Oto: ```json\n' + JSON.stringify(say('off_topic', 'Wróć do sklepu {"a":1}')) + '\n```', say('done')])
  w.turn('zrób sklep', 'Mam szkielet')
  await w.go()
  assert.deepEqual(w.sent, ['Dodaj testy'])
  assert.match(w.asked[0], /Zrób sklep z testami/); assert.match(w.asked[0], /Mam szkielet/)
  await w.p.tick(); await w.p.tick()
  assert.equal(w.sent.length, 1)
  w.pass(4); await w.p.tick()
  assert.match(w.notes.at(-1), /kolejce/)
  w.begin('Dodaj testy'); await w.p.tick()
  assert.equal(w.asked.length, 1)
  w.end('Napisałem wiersz'); await w.p.tick()
  assert.equal(w.sent[1], 'Wróć do sklepu {"a":1}')
  w.turn('Wróć', 'Testy przechodzą'); await w.p.tick()
  assert.equal(w.job.status, 'done')
  assert.equal(w.sent.length, 2)
})

test('Nadzorca: po odmowie najwyżej dwa rzeczowe wyjaśnienia, potem decyzja użytkownika', async t => {
  const w = world(t, [say('refused', 'To sklep testowy. Co jest problemem?'), say('refused', 'Zrób część bez płatności.'), say('refused', 'Zrób to')])
  w.turn('a', 'Nie mogę pomóc'); await w.go()
  w.turn('b', 'Nadal nie'); await w.p.tick()
  w.turn('c', 'Nie'); await w.p.tick()
  assert.equal(w.sent.length, 2)
  assert.equal(w.job.status, 'paused')
  assert.match(w.job.note, /podtrzymuje odmowę/)
  assert.match(w.asked[0], /Nie wymyślaj uprawnień/)
})

test('Nadzorca: limit użycia, wznowienie po odnowieniu i cykl co 300 minut', async t => {
  const w = world(t, [say('continue', 'Dokończ po limicie'), say('done'), say('done', 'Następne zadanie z listy')], { every: 300 })
  w.line({ type: 'token_count', rate_limits: { primary: { used_percent: 100, resets_at: w.time / 1000 + 3600 }, secondary: null } })
  w.begin('praca')
  w.line({ type: 'token_count', rate_limits: { primary: { used_percent: 100, resets_at: w.time / 1000 + 3600 }, secondary: null } })
  w.end(null, { message: 'limit', codex_error_info: 'usage_limit_exceeded' })
  await w.go()
  assert.match(w.job.note, /Wznowię/)
  w.pass(59); await w.p.tick(); assert.equal(w.asked.length, 0)
  w.pass(3); await w.p.tick()
  assert.deepEqual(w.sent, ['Dokończ po limicie'])
  assert.match(w.asked[0], /WŁAŚNIE SIĘ ODNOWIŁ/)
  w.turn('Dokończ', 'Gotowe z dowodem'); await w.p.tick()
  assert.equal(w.job.status, 'active')
  w.pass(299); await w.p.tick(); assert.equal(w.sent.length, 1)
  w.pass(2); await w.p.tick()
  assert.equal(w.sent[1], 'Następne zadanie z listy')
})

test('Nadzorca: zgoda przed wysłaniem, tryb pilnowania, przerwana tura, limit wiadomości i błędy oceny', async t => {
  const a = world(t, [say('continue', 'Treść'), say('needs_user', '', 'Podaj hasło')], { confirm: true })
  a.turn('x', 'y'); await a.go()
  assert.equal(a.sent.length, 0)
  assert.equal(a.ctx.shown.blocks[0].quote, 'Treść')
  await a.p.action('approve', { id: a.job.id })
  assert.deepEqual(a.sent, ['Treść'])
  a.turn('Treść', 'Jakie hasło?'); await a.p.tick()
  assert.deepEqual([a.job.status, a.job.note], ['paused', 'Podaj hasło'])

  const b = world(t, [say('continue', 'zbędne'), say('continue', 'zbędne')], { mode: 'watch' })
  b.turn('x', 'y'); await b.go(); b.turn('x', 'z'); await b.p.tick()
  assert.equal(b.sent.length, 0); assert.equal(b.job.status, 'active')
  b.begin('q'); b.line({ type: 'turn_aborted' }); await b.p.tick()
  assert.equal(b.job.status, 'paused')

  const c = world(t, [say('continue', '1'), say('continue', '2')], { max: 1 })
  c.turn('x', 'y'); await c.go(); c.turn('1', 'z'); await c.p.tick()
  assert.deepEqual(c.sent, ['1']); assert.match(c.job.note, /limit 1/)

  const d = world(t, ['bez json', Error('brak rozszerzenia'), say('continue', 'ok')])
  d.turn('x', 'y'); await d.go()
  await d.p.tick(); assert.equal(d.asked.length, 1)
  d.pass(2); await d.p.tick(); d.pass(3); await d.p.tick()
  assert.deepEqual(d.sent, ['ok'])
  await assert.rejects(d.p.action('create', { thread: 'th', goal: 'x' }), /ma już nadzór/)
  assert.throws(() => judge.parse('{"decision":"inne"}'), /decyzji/)
})
