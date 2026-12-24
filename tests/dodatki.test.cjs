// Pluginy z katalogu: każdy startuje w swoim procesie, a logika działa na atrapach i tymczasowych projektach.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const { execFileSync } = require('node:child_process')
const lib = require('../desktop/plugin-lib.cjs')
const { Plugins } = require('../desktop/plugins.cjs')
const catalog = path.join(__dirname, '../plugins'), icons = require('../desktop/icons.json')
const ids = fs.readdirSync(catalog).filter(n => fs.existsSync(path.join(catalog, n, 'plugin.json')))
const until = async (fn, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 15)) } assert.fail('Nie doczekano się: ' + what) }

function world(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octocode-dodatki-')), cwd = dir + '/Atlas', old = { ...process.env }, timers = []
  for (const d of [cwd, dir + '/chats', dir + '/ds', dir + '/codex/sessions/2026/12/22', dir + '/claude']) fs.mkdirSync(d, { recursive: true })
  Object.assign(process.env, { OCTOCODE_CHATS_DIR: dir + '/chats', OCTOCODE_DS_DIR: dir + '/ds', CODEX_HOME: dir + '/codex', CLAUDE_CONFIG_DIR: dir + '/claude', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' })
  t.after(async () => { timers.forEach(clearInterval); await new Promise(r => setTimeout(r, 30)); process.env = old; fs.rmSync(dir, { recursive: true, force: true }) })
  const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8' })
  const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true }); fs.writeFileSync(path.join(cwd, f), s) }
  git('init', '-qb', 'main'); write('a.js', 'const a = 1\n'); git('add', '.'); git('commit', '-qm', 'Start')
  const w = { dir, cwd, git, write, out: [], asked: [],
    load(id, reply = () => 'odpowiedź', deps) {
      const ctx = { data: {}, save() { }, view(v) { ctx.shown = v }, notify: (a, b) => w.out.push(['notify', a, b]), insert: x => w.out.push(['insert', x]), copy: x => w.out.push(['copy', x]), task: x => w.out.push(['task', x]),
        project: { cwd, title: 'x', uid: 1, items: [] }, onProject: fn => { ctx.changed = fn }, run: lib.exec,
        every: (ms, fn) => { let busy = false; const go = async () => { if (busy) return; busy = true; try { await fn() } catch (e) { w.out.push(['error', e.message]) } finally { busy = false } }; void go(); const i = setInterval(go, ms); timers.push(i); return i },
        ask: async (engine, text) => { w.asked.push([engine, text]); const r = reply(engine, text); if (r instanceof Error) throw r; return r } }
      const p = require(path.join(catalog, id, 'main.cjs')).activate(ctx, deps)
      return { ctx, p, act: (n, v) => p.action(n, v), text: () => JSON.stringify(ctx.shown), block: type => ctx.shown.blocks.find(b => b.type === type) }
    } }
  return w
}

test('Katalog: 23 pluginy startują jako osobne procesy i pokazują poprawny widok', async t => {
  const w = world(t)
  assert.equal(ids.length, 23)
  const m = new Plugins({ config: w.dir + '/config', catalog, ask() { }, cancel() { }, notify() { }, changed() { } })
  t.after(() => m.stopAll())
  m.state({ cwd: w.cwd, title: 'x', uid: 1, items: [{ uid: 1, title: 'x', status: 'ready', cwd: w.cwd }] })
  for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map(id => m.install(path.join(catalog, id))))
  await until(() => m.list().installed.every(p => p.view), 'widoki', 15000)
  for (const p of m.list().installed) {
    assert.equal(p.error, '', p.id); assert.ok(Object.hasOwn(icons, p.icon), p.id); assert.ok(p.category, p.id)
    for (const b of p.view.blocks) {
      assert.ok(['card', 'form', 'note', 'stats', 'bars', 'row', 'list', 'text'].includes(b.type), p.id)
      for (const a of [...(b.actions || []), ...(b.type === 'list' ? b.items.flatMap(i => i.actions || []) : [])]) assert.ok(a.label && a.action && Object.hasOwn(icons, a.icon), p.id + ': ' + a.icon)
    }
  }
})

test('Limity, pomodoro, statystyki i szukacz', async t => {
  const w = world(t); let time = 1e12
  const file = w.dir + '/codex/sessions/2026/12/22/rollout-a.jsonl', row = used => JSON.stringify({ timestamp: new Date(time).toISOString(), type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: used, window_minutes: 300, resets_at: time / 1000 + 3600 }, secondary: { used_percent: 10, window_minutes: 10080, resets_at: time / 1000 + 9e5 } } } }) + '\n'
  fs.writeFileSync(file, row(85))
  const l = w.load('straznik-limitow', undefined, { now: () => time })
  assert.match(l.text(), /Okno 5 h.*85%/); assert.match(w.out[0][1], /85%/); l.p.look(); assert.equal(w.out.length, 1)
  time += 3601e3; l.p.look(); assert.match(w.out[1][1], /odnowiony/); l.p.look(); assert.equal(w.out.length, 2)
  w.out.length = 0
  const p = w.load('pomodoro', undefined, { now: () => time })
  p.act('go'); time += 10 * 6e4; p.act('pause'); time += 6e6; p.act('resume'); p.p.tick(); assert.match(p.text(), /15:00/)
  time += 15 * 6e4; p.p.tick(); assert.match(p.text(), /Przerwa/); assert.equal(Object.values(p.ctx.data.days)[0], 1); time += 5 * 6e4; p.p.tick(); assert.match(p.text(), /Gotowy/); assert.equal(w.out.length, 2)
  fs.writeFileSync(w.dir + '/chats/oc_1.json', JSON.stringify({ id: 'oc_1', title: 'Cache', created: 1, updated: 1, cwd: '/p/Atlas', engine: 'qwen', messages: [{ user: true, content: 'wydłuż pamięć podręczną' }, { user: false, content: 'Gotowe, 300 sekund' }] }))
  const s = w.load('statystyki'); assert.match(s.text(), /Liczę/); await until(() => /qwen/.test(s.text()), 'statystyki'); assert.match(s.text(), /"qwen",1/); assert.match(s.text(), /"Atlas",1/)
  const f = w.load('szukacz'); await f.act('find', { q: '300 SEK', octocode: true }); assert.equal(f.block('list').items[0].title, 'Cache'); f.act('use', 0); await until(() => w.out.at(-1)?.[0] === 'insert', 'cytat'); assert.match(w.out.at(-1)[1], /300 sekund/)
  await assert.rejects(f.act('find', { q: 'a' }))
})

test('Git: recenzent, pisarz commitów, lista zmian, łowca TODO i skaner sekretów', async t => {
  const w = world(t), key = 'ghp_' + 'a1'.repeat(18)
  w.write('a.js', `const a = 2 // TODO: posprzątaj\n// FIXME(ja) wyciek\nconst todos = 1\nconst k = "${key}"\n`)
  w.write('czysty.js', '1\n'); w.git('add', 'czysty.js'); w.git('commit', '-qm', 'Start')
  const r = w.load('recenzent', () => '**krytyczna** a.js')
  await r.act('review', { what: 'work', engine: 'qwen', auto: false })
  assert.equal(w.asked[0][0], 'qwen'); assert.match(w.asked[0][1], /const a = 2/); assert.ok(!w.asked[0][1].includes(key)); assert.match(r.text(), /krytyczna/)
  r.act('use', r.ctx.data.past[0].time); assert.match(w.out.at(-1)[1], /Popraw problemy/)
  const l = w.load('lowca-todo'); await until(() => l.block('list').items.length === 2, 'todo'); assert.deepEqual(l.block('list').items.map(i => i.title), ['wyciek', 'posprzątaj']); l.act('use', 0); assert.match(w.out.at(-1)[1], /FIXME w a.js:2: wyciek/)
  const s = w.load('skaner-sekretow'); await Promise.all([s.p.scan(false), s.act('all')]); assert.equal(s.block('stats').items[1][1], 2); assert.equal(s.block('list').items.length, 1); assert.match(s.text(), /a\.js:4.*token GitHub/); assert.ok(!s.text().includes(key))
  assert.deepEqual(require('../plugins/skaner-sekretow/main.cjs').check('password = "prawdziwe123"\npassword = "example123"\nconst token = "abc"').map(x => x[0]), [1])
  w.write('a.js', 'const a = 3\n'); w.git('add', '.')
  const c = w.load('pisarz-commitow', () => '```\nPopraw a\n```'); await c.act('write', { engine: 'deepseek', lang: 'pl' }); assert.match(c.text(), /Popraw a/)
  w.write('b.js', '1\n'); w.git('add', '.'); await c.act('commit', { text: 'Popraw a' }); assert.match(c.text(), /zmieniły się/); assert.match(w.git('log', '-1', '--format=%s'), /Start/)
  await c.act('commit', { text: 'Popraw a' }); assert.equal(w.git('log', '-1', '--format=%s').trim(), 'Popraw a')
  await assert.rejects(c.act('write', { engine: 'deepseek' }), /Brak/)
  w.git('tag', 'v1'); const h = w.load('changelog', () => '## Nowe'); await assert.rejects(h.act('write', { engine: 'deepseek' }), /Brak nowych/); await assert.rejects(h.act('write', { engine: 'deepseek', from: '--output=x' }), /start/)
  await h.act('write', { engine: 'deepseek', from: 'HEAD~1' }); assert.match(w.asked.at(-1)[1], /Popraw a/); assert.match(h.text(), /## Nowe/)
})

test('Strażnik testów: jeden przebieg na zmianę i powiadomienia tylko przy zmianie wyniku', async t => {
  const w = world(t); w.write('t.sh', 'test ! -f zle || { echo PADŁO; exit 1; }')
  const s = w.load('straznik-testow', undefined, { every: 1e6 })
  await s.act('start', { cwd: w.cwd, cmd: 'bash t.sh' }); await s.p.look(); await s.p.look(); assert.equal(s.ctx.data.runs.length, 1); assert.equal(w.out.length, 0)
  w.write('zle', '1'); await s.p.look(); assert.equal(s.ctx.data.runs.length, 1); await s.p.look(); assert.equal(s.ctx.data.runs.length, 2)
  assert.match(w.out[0][1], /padły/); assert.match(s.text(), /PADŁO/); s.act('use'); await until(() => w.out.length === 2, 'wstawienie'); assert.match(w.out[1][1], /PADŁO/)
  fs.rmSync(w.cwd + '/zle'); await s.p.look(); await s.p.look(); assert.match(w.out[2][1], /znowu/)
  await assert.rejects(s.act('start', { cwd: w.dir, cmd: 'x' }), /Git/)
})

test('Kolejka: pusta rozmowa użyta ponownie, zgoda, błąd, zadanie bez startu i restart', async t => {
  const w = world(t), q = w.load('kolejka', undefined, { wait: 40 }), set = (uid, ...items) => { q.ctx.project = { cwd: '', uid, items: items.map(([uid, status]) => ({ uid, status, title: '' })) }; return q.ctx.changed(q.ctx.project) }
  const states = () => q.ctx.data.jobs.map(j => j.state).join()
  set(1, [1, 'ready']); q.act('add', { text: 'raz\n\ndwa\n\ntrzy' }); q.act('go')
  assert.deepEqual(w.out.map(o => o[1]), ['raz']); set(1, [1, 'running']); assert.equal(states(), 'run,wait,wait'); set(1, [1, 'approval']); assert.match(w.out.at(-1)[1], /zgod/)
  set(1, [1, 'running']); set(1, [1, 'ready']); assert.equal(states(), 'ok,run,wait'); set(2, [1, 'ready'], [2, 'running']); set(2, [1, 'ready'], [2, 'error']); assert.equal(states(), 'ok,error,run')
  await until(() => states() === 'ok,error,error', 'brak startu'); assert.equal(q.ctx.data.on, false); assert.match(q.text(), /nie ruszyło/)
  await assert.rejects(async () => q.act('add', { text: ' ' }))
})

test('Rada, tłumacz, prompty i notatnik', async t => {
  const w = world(t), r = w.load('rada-modeli', (e, x) => e === 'qwen' ? Error('padł') : x.startsWith('Porównaj') ? 'WERDYKT' : 'od ' + e)
  await assert.rejects(r.act('ask', { q: 'x', deepseek: true }), /dwa/); await r.act('ask', { q: 'Baza?', deepseek: true, claude: true, qwen: true, judge: 'gemini' })
  assert.equal(w.asked.length, 4); assert.equal(w.asked[3][0], 'gemini'); assert.match(w.asked[3][1], /od claude/); assert.match(r.text(), /WERDYKT.*Błąd/)
  const l = w.load('tlumacz', () => ' Hello '); await l.act('go', { text: 'Cześć', what: 'en', engine: 'deepseek' }); await l.act('copy', l.ctx.data.past[0].time); assert.deepEqual(w.out.at(-1), ['copy', 'Hello']); await assert.rejects(l.act('go', { text: 'x', what: 'constructor' }), /działanie/)
  const p = w.load('prompty'), first = p.ctx.data.all[0]; p.act('use:' + first.id, { opis: 'pada $& test' }); assert.match(w.out.at(-1)[1], /pada \$& test/)
  p.act('save', { name: 'Mój', text: '{{projekt}} {{x}}' }); p.act('use:' + p.ctx.data.all.at(-1).id, { x: '1' }); assert.equal(w.out.at(-1)[1], 'Atlas 1'); p.act('drop:' + first.id); assert.equal(p.ctx.data.all.length, 4)
  const n = w.load('notatnik'); n.act('save', { at: w.cwd, text: 'a' }); n.ctx.changed({ cwd: '/p/B' }); n.act('save', { at: w.cwd, text: 'późny zapis' }); assert.equal(n.ctx.data.notes[w.cwd].text, 'późny zapis'); assert.equal(n.ctx.data.notes['/p/B'], undefined)
})

test('System: kopia z limitem, porządki bez kasowania, porty, zależności i monitor', async t => {
  const w = world(t), home = w.dir + '/dom'; let time = 1e12
  fs.mkdirSync(home + '/.config/octocode', { recursive: true }); fs.writeFileSync(home + '/.config/octocode/x', 'dane')
  for (const f of ['.local/share/octocode/missions/a.punkty/objects/kod', '.local/share/octocode/missions/a.json', '.local/share/octocode/plugin-data/telefon.json']) { fs.mkdirSync(path.dirname(home + '/' + f), { recursive: true }); fs.writeFileSync(home + '/' + f, 'x') }
  const k = w.load('kopia-rozmow', undefined, { home, now: () => time }); await k.act('set', { dir: w.dir + '/kopie', keep: 2, auto: false }); fs.mkdirSync(w.dir + '/kopie'); fs.writeFileSync(w.dir + '/kopie/moje.tar.gz', 'x')
  for (let i = 0; i < 3; i++) { time += 5000; await k.act('now') }
  const all = fs.readdirSync(w.dir + '/kopie').sort(); assert.equal(all.length, 3); assert.ok(all.includes('moje.tar.gz')); assert.equal(fs.statSync(path.join(w.dir, 'kopie', all[1])).mode & 0o777, 0o600)
  const packed = execFileSync('tar', ['-tzf', path.join(w.dir, 'kopie', all[1])], { encoding: 'utf8' }); assert.match(packed, /octocode\/x/); assert.match(packed, /missions\/a\.json/); assert.doesNotMatch(packed, /punkty|telefon/); await assert.rejects(k.act('set', { dir: 'wzgledna' }), /ścieżkę/)
  w.write('node_modules/x/i.js', 'x'.repeat(9000)); w.write('package.json', '{}'); fs.mkdirSync(w.dir + '/inne/target', { recursive: true })
  const d = w.load('porzadki'); await d.act('scan', { root: w.dir }); assert.equal(d.block('list').items.length, 1); assert.match(d.block('list').items[0].title, /node_modules$/); assert.ok(fs.existsSync(w.cwd + '/node_modules/x/i.js'))
  const ports = require('../plugins/serwery/main.cjs').parse('LISTEN 0 4096 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=12,fd=3))\nLISTEN 0 4096 [::]:22 [::]:*\nLISTEN 0 4096 *:80 *:*')
  assert.deepEqual(ports.map(p => [p.port, p.open, p.name]), [[22, true, ''], [80, true, ''], [5173, false, 'node']])
  const z = require('../plugins/zaleznosci/main.cjs'); assert.deepEqual(z.npm('{"react":{"current":"18.1.0","latest":"19.0.0"}}')[0], { name: 'react', now: '18.1.0', next: '19.0.0', major: true, from: 'npm' })
  assert.deepEqual(z.cargo('    Updating serde v1.0.1 -> v1.0.2\n   Unchanged egui v0.29.0 (available: v0.33.0)\n   Unchanged x v1.0.0\n').map(x => [x.name, x.next, x.major]), [['serde', '1.0.2', false], ['egui', '0.33.0', true]])
  const m = w.load('monitor'); await until(() => m.ctx.shown, 'monitor'); assert.match(m.text(), /Procesor/)
})

test('Uprawnienia: bez chat i project plugin nic nie wstawi i nie zna katalogu', async t => {
  const w = world(t), got = [], make = (id, permissions) => { const d = path.join(w.dir, id); fs.mkdirSync(d); fs.writeFileSync(d + '/plugin.json', JSON.stringify({ api: 1, id, name: id, version: '1', description: 'x', main: 'm.cjs', permissions })); fs.writeFileSync(d + '/m.cjs', `exports.activate = ctx => { ctx.insert('od ${id}'); ctx.task('od ${id}'); const s = () => ctx.view({ blocks: [{ type: 'note', text: 'k:' + ctx.project.cwd }] }); s(); ctx.onProject(s) }`); return d }
  const m = new Plugins({ config: w.dir + '/config', catalog, ask() { }, cancel() { }, notify() { }, changed() { }, chat: (...a) => got.push(a) }); t.after(() => m.stopAll())
  const st = cwd => ({ cwd, title: '', uid: 1, items: [] })
  m.state(st('/a')); await m.install(make('bez-praw', [])); await m.install(make('z-prawem', ['chat', 'project']))
  const text = id => m.list().installed.find(p => p.id === id).view?.blocks[0].text
  await until(() => text('bez-praw') && text('z-prawem') === 'k:/a', 'widoki'); m.state(st('/b')); await until(() => text('z-prawem') === 'k:/b', 'zmiana katalogu'); assert.equal(text('bez-praw'), 'k:'); assert.deepEqual(got, [['insert', 'od z-prawem'], ['task', 'od z-prawem']])
})
