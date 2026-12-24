// Lista TODO i misja od celu do raportu. Modele to atrapy: skrypt udający OpenCode i symulowana karta przeglądarki.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), http = require('node:http'), net = require('node:net'), path = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { createInterface } = require('node:readline')
const { fixture } = require('./fixture.cjs')
const root = path.join(__dirname, '..'), bin = process.env.OCTOCODE_BIN || path.join(root, 'target/debug/octocode')

/** Trzy modele o różnej sile. Średni zostawia błąd w programie, mocny go naprawia. Każde wywołanie trafia do dziennika. */
const CLI = `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), log = process.env.HOME + '/wywolania'
if (a[0] === 'models') { console.log('atrapa/slaby-free\\natrapa/sredni\\natrapa/mocny-pro'); process.exit() }
if (a[0] === 'session') { console.log('[]'); process.exit() }
const text = a.at(-1), model = a[a.indexOf('-m') + 1], out = v => console.log(JSON.stringify({ sessionID: 'ses_9', ...v }))
const say = t => out({ type: 'text', part: { id: 'a', text: t } })
const task = text.includes('ANALIZA WYMAGAŃ') ? 'PLAN' : (text.match(/^ZADANIE: (.*)$/m) || [])[1] || 'rozmowa'
fs.appendFileSync(log, model + ' ' + task + '\\n')
// misja daje zakazy publikacji i własny serwer, zwykła rozmowa nie
const bans = a.includes('--standalone') && JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || '{}').permission?.bash['git push*'] === 'deny'
if (bans === (task === 'rozmowa')) { console.error('Zła blokada publikacji: ' + task); process.exit(3) }
process.on('SIGINT', () => { fs.appendFileSync(log, 'SIGINT\\n'); process.exit(130) })
const plan = { summary: 'Sumowanie liczb w wierszu poleceń.', run: 'node suma.js 1 2', tasks: [
  { id: 'rdzen', title: 'Rdzeń', stage: 'Backend', desc: 'suma.js', deps: [], files: ['suma.js'], check: ['node --check suma.js'] },
  { id: 'testy', title: 'Testy', stage: 'Testy', desc: 'suma.test.js', deps: ['rdzen'], files: ['suma.test.js'] }],
  criteria: [{ text: 'Testy przechodzą', cmd: 'node --test suma.test.js' }, { text: 'Komunikaty są zrozumiałe', cmd: '' }] }
const app = op => 'const suma = l => l.reduce((a, b) => a ' + op + ' b, 0)\\nmodule.exports = suma\\nif (require.main === module) console.log(suma(process.argv.slice(2).map(Number)))\\n'
async function main() {
  if (task === 'PLAN') return say('\`\`\`json\\n' + JSON.stringify(plan) + '\\n\`\`\`')
  if (task === 'Rdzeń') {
    if (fs.existsSync(process.env.HOME + '/wolno')) await new Promise(r => setTimeout(r, 60000))
    out({ type: 'tool_use', part: { callID: 'c', tool: 'write', state: { status: 'running', input: { filePath: 'suma.js' } } } })
    await new Promise(r => setTimeout(r, 300))
    fs.writeFileSync('suma.js', app('-'))
  }
  if (task === 'Testy') fs.writeFileSync('suma.test.js', "require('node:test')('suma', () => require('node:assert').equal(require('./suma')([1, 2]), 3))\\n")
  // zadanie rusza też pliki użytkownika: kasuje notatki i zmienia ignorowany .env
  if (task === 'Testy' && fs.existsSync('.env')) { fs.writeFileSync('.env', 'KLUCZ=2'); fs.rmSync('moje notatki ą.txt', { force: true }) }
  if (task.startsWith('Naprawa') && model.endsWith('-pro')) fs.writeFileSync('suma.js', app('+'))
  if (task.startsWith('README')) fs.writeFileSync('README.md', '# Suma\\n\\nUruchom: node suma.js 1 2\\n')
  if (task === 'rozmowa') {
    const todos = s => out({ type: 'tool_use', part: { callID: 'todo' + s, tool: 'todowrite', state: { status: 'completed', input: { todos: [{ content: 'Odczyt', status: 'completed' }, { content: 'Zmiana', status: s }] }, output: 'ok' } } })
    todos('pending'); todos('in_progress')
  }
  say('GOTOWE. Wszystko działa i jest przetestowane.' + (task.startsWith('RECENZJA') ? '\\n\`\`\`json\\n{"problems":[],"criteria":[]}\\n\`\`\`' : ''))
}
main()
`
function start(t, f, extra = {}) {
  const child = spawn(bin, ['--bridge'], { cwd: root,
    // NODE_TEST_CONTEXT zmienia zachowanie node --test w sprawdzeniach misji
    env: { ...f.env, NODE_TEST_CONTEXT: undefined, OCTO_OPEN: '', ...extra }, stdio: ['pipe', 'pipe', 'inherit'] })
  const seen = [], waits = []
  createInterface({ input: child.stdout }).on('line', l => { const s = JSON.parse(l); seen.push(s); for (const w of [...waits]) if (w.ok(s)) { waits.splice(waits.indexOf(w), 1); w.done(s) } })
  const close = () => new Promise(r => { if (child.exitCode !== null || child.signalCode) return r(); child.once('exit', r); child.stdin.end() })
  t.after(close)
  return {
    seen, close,
    wait: ok => new Promise((done, fail) => { const w = { ok, done }; waits.push(w); setTimeout(() => fail(Error('Brak ramki: ' + ok + '\n' + JSON.stringify(seen.at(-1)?.mission || seen.at(-1)?.status))), 90000).unref() }),
    send: (text, action = 'send', config) => child.stdin.write(JSON.stringify({ action, text, config }) + '\n')
  }
}
function project(state = {}) {
  const f = fixture()
  f.write(f.env.OCTOCODE_OPENCODE, CLI)
  f.app = path.join(f.home, 'aplikacja'); fs.mkdirSync(f.app)
  f.write(f.data + '/state.json', { agent: 'build', engine: 'opencode', cwd: f.app, approve: false, memory_on: false, fallback_on: false, max_agents: 3, ...state })
  f.log = () => fs.existsSync(f.home + '/wywolania') ? fs.readFileSync(f.home + '/wywolania', 'utf8').trim().split('\n') : []
  return f
}

test('/mission: od celu do działającej aplikacji, z porażką testów i naprawą na wyższym poziomie', async t => {
  const f = project(); t.after(f.dispose)
  const b = start(t, f)
  const first = await b.wait(s => s.models.length === 3)
  assert.deepEqual(first.ladder.map(x => x[1]), [['atrapa/slaby-free'], ['atrapa/sredni'], [], ['atrapa/mocny-pro']])
  assert.ok(first.commands.some(c => c.name === '/mission'))
  b.send('/mission'); await b.wait(s => s.status.startsWith('użycie: /mission'))
  b.send('/mission Program sumujący liczby')
  const end = await b.wait(s => s.mission && !s.busy && s.mission.status !== 'running'), m = end.mission
  assert.equal(m.status, 'done', JSON.stringify(m, null, 1)); assert.deepEqual([m.percent, m.done, m.total, m.errors], [100, 8, 8, 0])
  assert.deepEqual(f.log(), ['atrapa/slaby-free PLAN', 'atrapa/sredni Rdzeń', 'atrapa/sredni Testy', 'atrapa/mocny-pro Naprawa po sprawdzeniu', 'atrapa/mocny-pro RECENZJA I POPRAWKI', 'atrapa/mocny-pro README i wykończenie'])
  const out = spawn(process.execPath, ['suma.js', '4', '5'], { cwd: f.app }); let said = ''; for await (const x of out.stdout) said += x
  assert.equal(said.trim(), '9')
  const report = fs.readFileSync(f.app + '/.octocode/raport-misji.md', 'utf8')
  assert.match(report, /gotowa i sprawdzona/); assert.match(report, /\[x\] Testy przechodzą: przeszło, kod 0/); assert.match(report, /nie sprawdził[\s\S]+Komunikaty są zrozumiałe/)
  // Postęp rośnie z zadaniami, a porażka testów była widoczna jako błąd.
  const steps = b.seen.map(s => s.mission).filter(Boolean)
  assert.ok(steps.every(x => x.percent === Math.floor(x.done * 100 / x.total))); assert.ok(steps.some(x => x.errors > 0) && steps.some(x => x.agents === 1 && x.max === 3))
  assert.ok(steps.some(x => x.tasks.some(y => y.now === 'write: suma.js')))
  // Ranking: plan i zadania z komendą. „Testy” nie mają sprawdzenia, a recenzja i README nie mówią nic o pracy.
  const rank = s => s.ranking.map(r => [r.engine, r.level, r.first, r.fixed, r.failed, r.crashes].join(' '))
  assert.deepEqual(rank(end), ['atrapa/slaby-free Podstawa 1 0 0 0', 'atrapa/sredni Rozwój 1 0 0 0', 'atrapa/mocny-pro Wykończenie 1 0 0 0'])
  assert.match(end.messages.at(-1).content, /Misja gotowa i sprawdzona/); assert.equal(end.messages[0].content, '/mission Program sumujący liczby')
  b.send('', 'missionPack'); const packed = await b.wait(s => s.mission?.package)
  assert.ok(fs.statSync(path.join(f.app, packed.mission.package)).size > 100)
  await b.close()
  // Po ponownym otwarciu rozmowy misja nadal jest widoczna i nic nie rusza samo.
  const id = end.items.find(x => x.uid === end.uid).id, c = start(t, f, { OCTO_OPEN: id })
  const again = await c.wait(s => s.mission); assert.deepEqual([again.mission.status, again.busy], ['done', false])
  c.send('', 'missionReport'); assert.match((await c.wait(s => s.mission.report_md)).mission.report_md, /# Raport misji/)
  // Okno po angielsku: ten sam raport zmienia język na ekranie i na dysku, a słowa modelu i użytkownika zostają.
  c.send('en', 'lang'); const en = (await c.wait(s => s.mission.report_md?.startsWith('# Mission report'))).mission.report_md
  assert.match(en, /\*\*Status: finished and checked\.\*\*[\s\S]+\*\*Goal:\*\* Program sumujący liczby[\s\S]+\[x\] Testy przechodzą: passed, exit code 0[\s\S]+## Not checked by OctoCode[\s\S]+Komunikaty są zrozumiałe[\s\S]+Tests: Testy \(done\)/)
  c.send('', 'missionReport'); while (fs.readFileSync(f.app + '/.octocode/raport-misji.md', 'utf8') !== en) await new Promise(r => setTimeout(r, 50))
  c.send(id, 'delete'); await c.wait(s => !s.mission)
  assert.deepEqual(fs.readdirSync(f.data + '/missions'), [])
})

for (const own of [false, true]) test('/mission cofnij: pliki i kolejka wracają, ' + (own ? 'Git użytkownika zostaje bez zmian' : 'folder bez Gita'), async t => {
  const f = project(); t.after(f.dispose)
  const read = n => fs.existsSync(path.join(f.app, n)) ? fs.readFileSync(path.join(f.app, n), 'utf8') : null
  const git = (...a) => execFileSync('git', a, { cwd: f.app, encoding: 'utf8', env: { ...process.env, HOME: f.home, GIT_OPTIONAL_LOCKS: '0' } })
  f.write(f.app + '/.env', 'KLUCZ=1'); f.write(f.app + '/.gitignore', '.env\n'); f.write(f.app + '/moje notatki ą.txt', 'ważne\r\n')
  if (own) {
    git('init', '-q', '-b', 'main'); git('add', '.'); git('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'start')
    f.write(f.app + '/moje notatki ą.txt', 'w indeksie'); git('add', '.'); f.write(f.app + '/moje notatki ą.txt', 'ważne\r\n')
  }
  const look = () => own ? [fs.readFileSync(f.app + '/.git/index', 'hex'), git('log', '--all', '--format=%H %D'), git('stash', 'list'), git('status', '--porcelain', '-uall', '--', '.', ':!.octocode')].join('|') : ''
  const before = look(), b = start(t, f); await b.wait(s => s.models.length === 3)
  b.send('/mission Program sumujący liczby'); const end = (await b.wait(s => s.mission && !s.busy && s.mission.status !== 'running')).mission
  assert.equal(end.status, 'done', JSON.stringify(end, null, 1)); assert.deepEqual(end.tasks.filter(x => x.undo).map(x => x.id), ['rdzen', 'testy', 'naprawa-1', 'recenzja', 'dokumentacja'])
  assert.ok(b.seen.every(s => !s.mission || s.mission.status !== 'running' || s.mission.tasks.every(x => !x.undo)), 'w trakcie pracy nie ma cofania')
  assert.equal(read('moje notatki ą.txt'), null)
  // Komenda: fragment tytułu wystarcza, nieznana nazwa podaje wybór.
  b.send('/mission cofnij nieznane'); await b.wait(s => s.status.includes('Do wyboru: rdzen (Rdzeń)'))
  b.send('/mission cofnij naprawa'); const one = await b.wait(s => s.mission.undone); assert.match(one.status, /cofnięto do stanu sprzed zadania „Naprawa po sprawdzeniu”/)
  assert.match(read('suma.js'), /a - b/); assert.equal(read('README.md'), null); assert.ok(read('suma.test.js'))
  assert.deepEqual([one.mission.status, one.mission.done, one.mission.criteria.map(c => c.state).join('')], ['paused', 3, ''])
  b.send('/mission przywroc'); const back = await b.wait(s => s.mission.status === 'done'); assert.match(read('suma.js'), /a \+ b/); assert.equal(back.mission.done, 8); assert.ok(read('README.md'))
  // Przycisk przy pierwszym zadaniu: projekt jak przed misją, .env zostaje taki, jaki był.
  b.send('rdzen', 'missionUndo'); const s = await b.wait(s => s.mission.undone === 'Rdzeń')
  assert.deepEqual([read('suma.js'), read('suma.test.js'), read('README.md'), read('moje notatki ą.txt'), read('.env')], [null, null, null, 'ważne\r\n', 'KLUCZ=2'])
  assert.equal(look(), before); assert.deepEqual(s.mission.tasks.map(x => x.status), ['completed', ...Array(6).fill('pending')])
  // W trakcie pracy cofnięcie jest odrzucane, a wznowiona misja kończy się od nowa.
  const runs = () => f.log().filter(l => l.endsWith('Rdzeń')).length, was = runs()
  f.write(f.home + '/wolno', ''); b.send('', 'missionResume'); await b.wait(s => s.busy); b.send('rdzen', 'missionUndo'); await b.wait(s => s.error?.includes('trwa praca'))
  while (runs() === was) await new Promise(r => setTimeout(r, 50))
  b.send('', 'missionStop'); await b.wait(s => !s.busy && s.mission.status === 'stopped'); fs.rmSync(f.home + '/wolno')
  b.send('', 'missionResume'); await b.wait(s => s.busy); const again = await b.wait(s => !s.busy); assert.equal(again.mission.status, 'done'); assert.ok(read('README.md'))
  assert.equal(fs.readdirSync(f.data + '/missions').length, 2)
  b.send(again.items.find(x => x.uid === again.uid).id, 'delete'); await b.wait(s => !s.mission); assert.deepEqual(fs.readdirSync(f.data + '/missions'), [])
})

test('/mission: zatrzymanie przerywa OpenCode przez SIGINT, a zamknięta misja czeka na wznowienie', async t => {
  const f = project(); t.after(f.dispose)
  f.write(f.home + '/wolno', '')
  const b = start(t, f); await b.wait(s => s.models.length === 3)
  b.send('/mission Program sumujący liczby'); await b.wait(s => s.mission?.tasks.some(x => x.title === 'Rdzeń' && x.status === 'running'))
  while (!f.log().some(l => l.endsWith('Rdzeń'))) await new Promise(r => setTimeout(r, 50))
  await new Promise(r => setTimeout(r, 200))
  b.send('', 'missionStop')
  const s = await b.wait(s => !s.busy && s.mission?.status === 'stopped')
  assert.ok(f.log().includes('SIGINT')); assert.equal(s.mission.tasks.find(x => x.id === 'rdzen').status, 'pending'); assert.deepEqual([s.mission.done, s.mission.agents], [1, 0])
  b.send('/mission inny cel'); await b.wait(s => s.status.includes('niedokończoną misję'))
  // Wznowienie i zamknięcie programu w trakcie zadania.
  b.send('/mission wznow'); await b.wait(s => s.busy && s.mission.tasks.some(x => x.title === 'Rdzeń' && x.status === 'running'))
  const id = s.items.find(x => x.uid === s.uid).id; await b.close()
  fs.rmSync(f.home + '/wolno')
  const c = start(t, f, { OCTO_OPEN: id }), back = await c.wait(s => s.mission && s.models.length === 3)
  assert.ok(['paused', 'stopped'].includes(back.mission.status) && !back.busy)
  const before = f.log().length; await new Promise(r => setTimeout(r, 700)); assert.equal(f.log().length, before)
  c.send('', 'missionResume'); await c.wait(s => s.busy)
  c.send('', 'missionPause'); const p = await c.wait(s => !s.busy && s.mission.status === 'paused')
  assert.equal(p.mission.agents, 0); assert.ok(p.mission.done < p.mission.total)
  c.send('', 'missionResume'); assert.equal((await c.wait(s => !s.busy && s.mission.status !== 'paused')).mission.status, 'done')
})

test('/mission: tryb plan tylko planuje, zgoda na sprawdzenia, odmowa w katalogu domowym', async t => {
  const f = project({ agent: 'plan', approve: true }); t.after(f.dispose)
  const b = start(t, f); await b.wait(s => s.models.length === 3)
  b.send('/mission Program sumujący liczby')
  const s = await b.wait(s => !s.busy && s.mission?.status === 'planned')
  assert.deepEqual([f.log(), fs.readdirSync(f.app), s.mission.total], [['atrapa/slaby-free PLAN'], [], 7])
  b.send('', 'missionResume'); await b.wait(s => s.error?.includes('Przełącz agenta na build'))
  b.send('/build'); await b.wait(s => s.agent === 'build')
  b.send('', 'missionResume')
  const ask = await b.wait(s => s.waiting); assert.equal(ask.waiting[1], 'node --check suma.js'); assert.equal(ask.waiting[2], ask.cwd); assert.equal(ask.items.find(x => x.uid === ask.uid).status, 'approval')
  b.send('/stop'); await b.wait(s => !s.busy && s.mission.status === 'stopped')
  b.send('/new'); await b.wait(s => !s.mission)
  b.send('/cwd ' + f.home); await b.wait(s => s.cwd === f.home)
  b.send('/mission cokolwiek'); const no = await b.wait(s => s.status.includes('katalogu domowym')); assert.ok(!no.mission && !no.busy)
})

test('Ranking: wyniki układają silniki dopiero po włączeniu, a czyszczenie je usuwa', async t => {
  const f = project(); t.after(f.dispose); const file = f.data + '/wyniki.json', n = (first, failed) => ({ first, fixed: 0, failed, crashes: 1, secs: 60 * (first + failed) })
  f.write(file, { 'atrapa/slaby-free': { 1: n(14, 0) }, 'atrapa/sredni': { 2: n(1, 9) } })
  const b = start(t, f), s = await b.wait(s => s.models.length === 3), names = s => s.ladder.map(x => x[1])
  assert.deepEqual(names(s), [['atrapa/slaby-free'], ['atrapa/sredni'], [], ['atrapa/mocny-pro']]); assert.deepEqual(s.ranking[0], { engine: 'atrapa/slaby-free', level: 'Podstawa', first: 14, fixed: 0, failed: 0, crashes: 1, secs: 60, score: 78 })
  const set = mission => b.send('', 'configure', { ...s.config, mission: { ...s.config.mission, ...mission } })
  set({ ranked: true }); const on = await b.wait(s => s.config.mission.ranked)
  assert.deepEqual(names(on), [['atrapa/sredni'], ['atrapa/slaby-free'], [], ['atrapa/mocny-pro']])
  assert.deepEqual([on.ladder[0][2], on.ladder[1][2]], [[['atrapa/sredni', 'poziom niżej niż „Rozwój”, bo tam 1 z 10 prób zaliczonych']], [['atrapa/slaby-free', 'poziom wyżej niż „Podstawa”, bo tam 14 z 14 prób zaliczonych']]])
  // Pełna nazwa wpisana przez użytkownika wygrywa z wynikami.
  set({ ranked: true, levels: s.config.mission.levels.map((l, i) => i === 1 ? 'atrapa/sredni, ' + l : l) }); await b.wait(s => names(s)[1].join() === 'atrapa/sredni,atrapa/slaby-free')
  set({ ranked: true }); await b.wait(s => names(s)[0][0] === 'atrapa/sredni')
  b.send('/mission Program sumujący liczby'); await b.wait(s => !s.busy && s.mission?.status === 'done')
  assert.deepEqual(f.log().slice(0, 3), ['atrapa/sredni PLAN', 'atrapa/slaby-free Rdzeń', 'atrapa/slaby-free Testy'])
  b.send('', 'missionForget'); const off = await b.wait(s => !s.ranking.length); assert.deepEqual(names(off), names(s)); assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {})
})

/** Model buduje białą stronę zamiast granatowej i poprawia ją dopiero po porównaniu ze wzorem. Zdjęcia i serwer są prawdziwe. */
async function shop(t) {
  const f = project(); t.after(f.dispose)
  const free = net.createServer().listen(0, '127.0.0.1'); await new Promise(r => free.once('listening', r)); const port = free.address().port; await new Promise(r => free.close(r))
  const page = color => `<!doctype html><body style="margin:0;background:${color}"><h1 style="color:#fff;margin:80px">Sklep</h1>`
  fs.mkdirSync(f.home + '/.cache/opencode', { recursive: true }); f.write(f.home + '/.cache/opencode/models.json', { atrapa: { models: { 'mocny-pro': { modalities: { input: ['text', 'image'] } } } } })
  f.write(f.env.OCTOCODE_OPENCODE, `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), text = a.at(-1), model = a[a.indexOf('-m') + 1], files = a.filter((x, i) => a[i - 1] === '-f')
if (a[0] === 'models') { console.log('atrapa/slaby-free\\natrapa/sredni\\natrapa/mocny-pro'); process.exit() }
if (a[0] === 'session') { console.log('[]'); process.exit() }
const task = text.includes('ANALIZA WYMAGAŃ') ? 'PLAN' : text.includes('PORÓWNANIE ZE WZOREM') ? 'OCENA' : (text.match(/^ZADANIE: (.*)$/m) || [])[1]
fs.appendFileSync(process.env.HOME + '/wywolania', model + ' ' + task + ' ' + files.filter(x => fs.existsSync(x)).length + '\\n')
const json = v => '\`\`\`json\\n' + JSON.stringify(v) + '\\n\`\`\`', page = ${page}
let say = 'ok'
if (task === 'PLAN') say = json({ summary: 'Granatowa strona', run: 'node serwer.js', tasks: [{ id: 'ui', title: 'Strona', stage: 'Frontend', desc: 'x', deps: [], files: ['index.html', 'serwer.js'] }], criteria: [{ text: 'jest', cmd: 'test -s index.html' }], shot: { target: 'http://localhost:${port}/', start: 'node serwer.js' } })
if (task === 'Strona') { fs.writeFileSync('index.html', page('#fff')); fs.writeFileSync('serwer.js', "require('http').createServer((q, r) => r.end(require('fs').readFileSync('index.html'))).listen(${port}, '127.0.0.1')") }
if (task === 'OCENA') say = json({ sees: true, differences: fs.readFileSync('index.html', 'utf8').includes('#14285a') ? [] : ['tło: ma być granatowe'] })
if (task?.startsWith('Poprawki') && text.includes('ma być granatowe')) fs.writeFileSync('index.html', page('#14285a'))
if (task?.startsWith('README')) fs.writeFileSync('README.md', 'Uruchom: node serwer.js')
if (task?.startsWith('RECENZJA')) say = json({ problems: [], criteria: [] })
console.log(JSON.stringify({ sessionID: 'ses_9', type: 'text', part: { id: 'a', text: say } }))
`)
  const b = start(t, f); await b.wait(s => s.models.length === 3)
  return {
    f, b, want: page('#14285a'),
    /** Obraz wzoru zapisany pod podaną ścieżką. */
    picture: file => {
      f.write(f.home + '/projekt.html', page('#14285a'))
      fs.copyFileSync(execFileSync(path.join(root, 'bin/octo-zdjecie'), [f.home + '/projekt.html'], { cwd: f.home, env: { ...f.env, PWD: f.home }, encoding: 'utf8' }).match(/^\[ZDJECIE\] (.+)$/m)[1], file)
    },
    /** Misja skończona po jednej rundzie poprawek, a po serwerze aplikacji nie ma śladu. */
    finished: async () => {
      const end = await b.wait(s => !s.busy && s.mission?.look?.judge && s.mission.status !== 'running'), look = end.mission.look
      assert.equal(end.mission.status, 'done', JSON.stringify(end.mission.notes)); assert.equal(end.attachments.length, 0)
      const scores = b.seen.map(s => s.mission?.look?.score).filter(n => n != null)
      assert.ok(scores[0] < 40, 'biała strona: ' + scores[0]); assert.equal(look.score, 100); assert.deepEqual([look.rounds, look.judge, look.differences, look.note], [1, 'atrapa/mocny-pro', [], ''])
      assert.deepEqual(f.log().filter(l => /PLAN|OCENA|Poprawki/.test(l)), ['atrapa/mocny-pro PLAN 1', 'atrapa/mocny-pro OCENA 2', 'atrapa/mocny-pro Poprawki do wzoru, runda 1 2', 'atrapa/mocny-pro OCENA 2'])
      for (const p of [look.pattern, look.shot]) assert.match(p, /\/aplikacja\/\.octocode\/zdjecia\/zdjecie-\d+-\d+\.png$/)
      await assert.rejects(new Promise((ok, no) => net.connect(port, '127.0.0.1').once('connect', ok).once('error', no)), 'serwer aplikacji został po misji')
      return end
    }
  }
}
/** Strona podana jako wzór. `site.code` to kod odpowiedzi, `site.asked` liczy wejścia. */
async function website(t, body, port = 0) {
  const site = { code: 200, asked: 0 }
  const server = http.createServer((q, r) => { if (q.url === '/sklep?kolor=1') site.asked++; r.writeHead(site.code, { 'Content-Type': 'text/html; charset=utf-8' }).end(body) }).listen(port, '127.0.0.1')
  await new Promise((ok, no) => server.once('listening', ok).once('error', no))
  site.port = server.address().port; site.close = () => new Promise(r => { server.close(r); server.closeAllConnections() }); t.after(site.close)
  return site
}

test('Wzór z załączonego obrazu: prawdziwe zdjęcia, własny serwer, poprawki i ocena modelu, który widzi', async t => {
  const { f, b, picture, finished } = await shop(t)
  picture(f.home + '/mój wzór.png')
  b.send(f.home + '/mój wzór.png', 'attach'); await b.wait(s => s.attachments.length === 1)
  b.send('/mission Sklep jak na obrazku'); await finished()
})

test('Wzór z pliku ze spacją i polskimi znakami podanego w komendzie', async t => {
  const { f, b, picture, finished } = await shop(t)
  picture(f.app + '/mój wzór łódki.png')
  b.send('/mission wzór mój wzór łódki.png Sklep jak na obrazku'); const end = await finished()
  assert.deepEqual([end.mission.goal, end.mission.look.source], ['Sklep jak na obrazku', f.app + '/mój wzór łódki.png'])
})

test('Wzór z adresu strony: zdjęcie strony, runda poprawek i wolny port', async t => {
  const { f, b, want, finished } = await shop(t), site = await website(t, want), url = `http://127.0.0.1:${site.port}/sklep?kolor=1`
  b.send(`/mission wzór ${url} Sklep jak ta strona`); const { mission } = await finished()
  assert.deepEqual([mission.goal, mission.look.source, site.asked], ['Sklep jak ta strona', url, 1])
  // wzór ma nazwę, której nie rusza sprzątanie starych zdjęć
  assert.match(mission.look.pattern, /zdjecie-9\d{13}-/); assert.match(fs.readFileSync(f.app + '/.octocode/raport-misji.md', 'utf8'), /Wzór: http:\/\/127/)
})

test('Wzór z adresu, który nie odpowiada albo zwraca 404: misja czeka z powodem i rusza, gdy strona wróci', async t => {
  const { f, b, want, finished } = await shop(t), gone = await website(t, want), url = `http://127.0.0.1:${gone.port}/sklep?kolor=1`; await gone.close()
  // Zatrzymanie: powód dla człowieka, żaden model nie dostał pracy i nic nie udaje wzoru.
  const stopped = async why => {
    const s = await b.wait(s => !s.busy && s.mission && s.mission.status !== 'running' && why.test(s.mission.reason) || s.mission?.look?.pattern), m = s.mission
    assert.deepEqual([m.status, m.look.pattern, m.done, f.log()], ['paused', '', 0, []], m.reason)
    assert.ok(m.reason.includes(url) && m.reason.includes('wznów misję'), m.reason); assert.ok(s.messages.at(-1).content.includes(m.reason))
    assert.deepEqual(fs.existsSync(f.app + '/.octocode/zdjecia') ? fs.readdirSync(f.app + '/.octocode/zdjecia').filter(n => n.endsWith('.png')) : [], [])
  }
  b.send(`/mission wzór ${url} Sklep jak ta strona`); await stopped(/nie odpowiada/)
  const site = await website(t, want, gone.port); site.code = 404
  b.send('/mission wznow'); await stopped(/404/); assert.equal(site.asked, 1)
  site.code = 200; b.send('', 'missionResume'); const end = await finished(); assert.deepEqual([end.mission.look.source, site.asked], [url, 2])
})

for (const photo of [false, true]) test('Zamknięcie okna w trakcie ' + (photo ? 'zdjęcia' : 'komendy sprawdzającej') + ': nie zostaje żaden proces, a port jest wolny', async t => {
  const f = project(); t.after(f.dispose)
  const free = net.createServer().listen(0, '127.0.0.1'); await new Promise(r => free.once('listening', r)); const port = free.address().port; await new Promise(r => free.close(r))
  f.write(f.env.OCTOCODE_OPENCODE, `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), text = a.at(-1)
if (a[0] === 'models') { console.log('atrapa/mocny-pro'); process.exit() }
if (a[0] === 'session') { console.log('[]'); process.exit() }
const plan = { summary: 'Strona', run: 'node serwer.js', tasks: [{ id: 'ui', title: 'Strona', stage: 'Frontend', desc: 'x', deps: [], files: ['index.html', 'serwer.js'] }], criteria: [{ text: 'jest', cmd: 'sh sprawdz.sh' }], shot: { target: 'http://localhost:${port}/', start: 'node serwer.js' } }
if (text.includes('ZADANIE: Strona')) {
  fs.writeFileSync('index.html', '<h1>Sklep</h1>'); fs.writeFileSync('sprawdz.sh', 'if [ -f "$HOME/wolno" ]; then sleep 60 & wait; fi\\ntest -s index.html\\n')
  fs.writeFileSync('serwer.js', "require('http').createServer((q, r) => r.end(require('fs').readFileSync('index.html'))).listen(${port}, '127.0.0.1')")
}
console.log(JSON.stringify({ sessionID: 'ses_9', type: 'text', part: { id: 'a', text: text.includes('ANALIZA WYMAGAŃ') ? '\`\`\`json\\n' + JSON.stringify(plan) + '\\n\`\`\`' : 'ok' } }))
`)
  // Wolny komputer: samo zabicie grupy trwa dłużej niż reszta zamykania.
  for (const d of ['/bin', '/tmp']) fs.mkdirSync(f.home + d)
  f.write(f.home + '/bin/kill', `#!/bin/sh\nsleep 0.7\nPATH='${process.env.PATH}'\nexec kill "$@"\n`); fs.chmodSync(f.home + '/bin/kill', 0o755)
  const slow = { PATH: f.home + '/bin:' + process.env.PATH, TMPDIR: f.home + '/tmp' }
  // Potomków poznajemy po katalogu domowym testu, także tych, którzy zostali bez rodzica. Chromium nadpisuje swoje środowisko, ale ma ten katalog w argumentach.
  const read = p => { try { return fs.readFileSync(p, 'latin1').split('\0') } catch { return [] } }
  const alive = () => fs.readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(p => [p, read(`/proc/${p}/cmdline`).join(' '), read(`/proc/${p}/environ`)])
    .filter(([, cmd, env]) => cmd.includes(f.home) || env.includes('HOME=' + f.home)).map(([p, cmd]) => p + ' ' + cmd)
  const seen = async what => { for (const end = Date.now() + 30000; !alive().some(p => p.includes(what)); await new Promise(r => setTimeout(r, 20))) assert.ok(Date.now() < end, 'nie ruszyło: ' + what) }
  const taken = () => new Promise(r => { const c = net.connect(port, '127.0.0.1').once('connect', () => { c.destroy(); r(true) }).once('error', () => r(false)) })

  if (!photo) f.write(f.home + '/wolno', '')
  const b = start(t, f, slow); await b.wait(s => s.models.length === 1)
  b.send('/mission wzór ' + path.join(root, 'assets/octocode-256.png') + ' Strona')
  await b.wait(s => photo ? s.mission?.tasks.find(x => x.id === 'wzor')?.now === 'robię zdjęcie aplikacji' : s.running.some(c => c[1] === 'sh sprawdz.sh'))
  await seen(photo ? 'zdjecie.cjs' : 'sleep 60'); assert.equal(await taken(), photo)
  await b.close(); await new Promise(r => setTimeout(r, 200)); assert.deepEqual([alive(), await taken()], [[], false])
})

test('TODO z OpenCode: jedna lista z todowrite, także po ponownym otwarciu', async t => {
  const f = project(); t.after(f.dispose)
  const b = start(t, f); await b.wait(s => s.models.length === 3)
  b.send('zrób to'); const s = await b.wait(s => !s.busy && s.todo?.length)
  const want = [{ text: 'Odczyt', status: 'completed' }, { text: 'Zmiana', status: 'running' }]
  assert.deepEqual(s.todo, want); await b.close()
  const c = start(t, f, { OCTO_OPEN: s.items.find(x => x.uid === s.uid).id }); assert.deepEqual((await c.wait(s => s.todo?.length)).todo, want)
})

test('TODO z czatu WWW: blok ```todo przez most rozszerzenia, także w trybie plan', async t => {
  const f = project({ agent: 'plan', engine: 'qwen' }); t.after(f.dispose)
  const port = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
  const post = (url, body) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { Origin: 'moz-extension://test', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
  const b = start(t, f, { OCTOCODE_PORT: String(port) }); await b.wait(s => s.engine === 'qwen')
  const chan = 'qwen:main'; let job, prompt
  const poll = async () => { for (;;) { job = (await post('/poll', { chan })).job; if (job) return job.text } }
  const asked = poll(); await b.wait(s => s.connected); b.send('zaplanuj trzy kroki')
  prompt = await asked; assert.match(prompt, /blok ```todo/); assert.match(prompt, /3 lub wiecej krokow/)
  const seen = b.wait(s => s.messages.at(-1)?.content.startsWith('Plan'))
  await post('/reply', { chan, id: job.id, text: 'Plan:\n```todo\n[x] Odczyt\n[~] Zmi', done: false })
  const half = await seen; assert.equal(half.messages.at(-1).content, 'Plan:'); assert.deepEqual(half.todo, [])
  const full = b.wait(s => !s.busy && s.todo.length === 3)
  await post('/reply', { chan, id: job.id, text: 'Plan:\n```todo\n[x] Odczyt\n[~] Zmiana\n[ ] Test\n```\nCzekam na zgodę.', done: true })
  const s = await full
  assert.deepEqual(s.todo.map(x => x.status), ['completed', 'running', 'pending']); assert.equal(s.messages.at(-1).content, 'Plan:\nCzekam na zgodę.'); assert.equal(s.messages.at(-1).tools.length, 0)
})

test('React: panel misji i lista zadań, przyciski, brak surowego HTML', () => {
  const ts = require('typescript'), React = require('react'), { renderToStaticMarkup } = require('react-dom/server')
  let controls = []
  global.record = (type, props, ...kids) => { if (type === 'button') controls.push(props); return React.createElement(type, props, ...kids) }
  require.extensions['.ts'] = require.extensions['.tsx'] = (mod, file) => mod._compile('const record = globalThis.record, React = require("react");\n' + ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: 'record', jsxFragmentFactory: 'React.Fragment', target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file)
  const { Turn } = require('../desktop/widgets.tsx'), { TodoList } = require('../desktop/todo.tsx'), { MissionPanel, missionAt } = require('../desktop/mission.tsx')
  const m = { goal: '<b>cel</b>', status: 'running', reason: '', done: 18, total: 29, percent: 62, agents: 4, max: 8, errors: 2, run: '', report: '', package: '', notes: [], stages: [{ name: 'Backend', status: 'completed' }, { name: 'Frontend', status: 'running' }, { name: 'Testy', status: 'pending' }],
    tasks: [{ id: 'ui', title: 'Widok', stage: 'Frontend', status: 'running', engine: 'qwen', level: 'Rozwój', tries: 1, error: 'kod 1', files: ['a.js'], now: 'bash: ls' }], criteria: [{ text: 'Testy', cmd: 'npm test', state: 'fail', code: 1, output: 'FAIL' }] }
  const acts = [], show = x => { controls = []; return renderToStaticMarkup(React.createElement(MissionPanel, { m: { ...m, ...x }, act: a => acts.push(a), insert: v => acts.push(v), root: 't1' })) }
  const html = show({})
  for (const want of [/aria-valuenow="62"/, /62%/, /4\/8/, /18\/29/, /Błędy do rozwiązania<\/dt><dd>2/, /Rozwój · qwen · próba 2/, /id="task-t1-ui"/, /kod 1/]) assert.match(html, want)
  assert.ok(!html.includes('<b>cel'))
  for (const [, attrs, body] of html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) { assert.match(attrs, /title=/); assert.match(body, /<svg/) }
  controls.forEach(c => c.onClick()); assert.deepEqual(acts.splice(0), ['missionPause', 'missionReport', 'missionStop'])
  assert.match(show({ status: 'blocked', reason: 'Limit prób' }), /Wznów[\s\S]+Limit prób/)
  // Pierwsze kliknięcie cofania tylko pyta, więc nic jeszcze nie wysyła.
  const undone = show({ status: 'paused', undone: 'Widok', tasks: [{ ...m.tasks[0], status: 'completed', undo: { back: ['Widok'], gone: 0, repos: ['frontend'] } }] })
  assert.match(undone, /title="Wróć do stanu sprzed tego zadania"/); assert.match(undone, /Odwróć cofnięcie/)
  const ask = controls.filter(c => /Wróć do|sprzed cofnięcia/.test(c.title)); assert.equal(ask.length, 2); ask.forEach(c => c.onClick()); assert.deepEqual(acts, [])
  assert.ok(!show({}).includes('Wróć do stanu')); assert.match(show({ status: 'done' }), /wymaga Twojej zgody/)
  controls.at(-1).onClick(); assert.match(acts.pop(), /dopiero po mojej zgodzie/)
  const list = renderToStaticMarkup(React.createElement(TodoList, { items: [{ text: '<i>a', status: 'completed' }, { text: 'b', status: 'running' }] }))
  assert.match(list, /1\/2/); assert.ok(!list.includes('<i>'))
  const turn = renderToStaticMarkup(React.createElement(Turn, { engine: 'x', m: { user: false, content: 'ok', reasoning: '', tools: [{ id: '1', name: 'todowrite', status: 'completed', input: {}, output: '' }, { id: '2', name: 'bash', status: 'completed', input: null, output: '' }] } }))
  assert.ok(!turn.includes('todowrite') && turn.includes('bash'))
  assert.equal(missionAt([{ user: true, content: 'a' }, { user: false, content: '' }, { user: true, content: '/mission x' }, { user: false, content: '' }, { user: true, content: 'b' }]), 4); assert.equal(missionAt([]), 0)
})
