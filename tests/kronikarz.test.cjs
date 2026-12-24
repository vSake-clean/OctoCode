const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const { activate } = (require('../desktop/plugin-lib.cjs'), require('../plugins/kronikarz/main.cjs'))
const note = require('../plugins/kronikarz/note.cjs')
const settle = async (fn, what) => { for (const end = Date.now() + 4000; Date.now() < end;) { if (fn()) return; await new Promise(r => setTimeout(r, 5)) } assert.fail('Nie doczekano się: ' + what) }

function world(t, reply, form = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octocode-kronika-')), vault = dir + '/sejf', chats = dir + '/chats', codexDir = dir + '/codex/sessions/2026/12/22', claudeDir = dir + '/claude/projects/p'
  for (const d of [vault + '/.obsidian', chats, dir + '/ds', codexDir, claudeDir]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(vault + '/.obsidian/daily-notes.json', '{"folder":"Dziennik","format":"YYYY-MM-DD"}')
  fs.writeFileSync(vault + '/Drukowanie.md', 'moje')
  const old = { ...process.env }
  Object.assign(process.env, { OCTOCODE_CHATS_DIR: chats, OCTOCODE_DS_DIR: dir + '/ds', CODEX_HOME: dir + '/codex', CLAUDE_CONFIG_DIR: dir + '/claude' })
  let time = new Date(2026, 11, 22, 12).getTime()
  const asked = [], put = (file, text, at = time) => { fs.writeFileSync(file, text); fs.utimesSync(file, at / 1000, at / 1000) }
  const ctx = { data: {}, save() { }, notify() { }, view(v) { ctx.shown = v }, ask: async (engine, text, signal) => { asked.push(text); const r = await Promise.race([reply(asked.length, text), new Promise((_, no) => signal.addEventListener('abort', () => no(Error('Przerwano'))))]); if (r instanceof Error) throw r; return typeof r === 'string' ? r : JSON.stringify(r) } }
  const p = activate(ctx, { now: () => time, every: 1e6 })
  t.after(async () => { p.stop(); await p.action('pause'); process.env = old; fs.rmSync(dir, { recursive: true, force: true }) })
  const w = {
    p, ctx, vault, dir, asked, put, codexDir, claudeDir, data: p.data, pass: min => { time += min * 60000 }, get time() { return time },
    chat: (n, messages, over = {}) => put(`${chats}/oc_${n}.json`, JSON.stringify({ id: 'oc_' + n, title: 'Rozmowa ' + n, created: time / 1000, updated: time / 1000, cwd: '/p/Atlas', engine: 'qwen', messages, ...over })),
    start: () => p.action('start', { vault, folder: 'Sesje AI', engine: 'deepseek', idle: 15, days: 0, daily: true, exclude: '/p/tajne', octocode: true, codex: true, claude: false, ...form }),
    async run() { await new Promise(r => setTimeout(r, 20)); await p.tick() },
    notes: () => { try { return fs.readdirSync(vault + '/Sesje AI').sort() } catch { return [] } }
  }
  return w
}
const talk = (a, b) => [{ user: true, content: a }, { user: false, content: b, tools: [{ name: 'bash', status: 'completed', input: { command: 'npm test' } }] }]
const good = (over = {}) => ({ skip: false, title: 'Cache: 300 s', summary: 'Wydłużono cache. Testy przechodzą.', done: ['Zmiana `cache.ts`'], decisions: ['300 s, bo API jest wolne'], problems: [], todo: ['README'], tags: ['#Cache API', '123'], related: ['Drukowanie', 'Nie ma takiej'], ...over })

test('Kronikarz: nic nie wysyła przed startem, czeka na koniec sesji, tworzy notatkę i wpis w dzienniku', async t => {
  const w = world(t, () => good())
  w.chat(1, talk('stara', 'stara')); w.pass(60)
  await w.run(); assert.equal(w.asked.length, 0)
  await w.start(); await w.run(); assert.equal(w.asked.length, 0)
  w.pass(1); w.chat(2, talk('wydłuż cache, hasło: tajneHaslo99', 'ok')); await w.run()
  assert.equal(w.asked.length, 0); assert.match(w.ctx.shown.blocks[0].text, /w toku: 1/)
  w.pass(16); await w.run()
  assert.equal(w.asked.length, 1)
  assert.match(w.asked[0], /npm test → completed/); assert.ok(!w.asked[0].includes('tajneHaslo99'))
  assert.deepEqual(w.notes(), ['2026-12-22 Cache 300 s.md'])
  const text = fs.readFileSync(w.vault + '/Sesje AI/2026-12-22 Cache 300 s.md', 'utf8')
  assert.match(text, /^---\ntags: \["sesja-ai","cache-api"\]\ncreated: 2026-12-22\nprojekt: "Atlas"/)
  assert.match(text, /## Do zrobienia\n\n- README/); assert.match(text, /\[\[Drukowanie\]\]/); assert.ok(!text.includes('Nie ma takiej') && !text.includes('## Problemy'))
  assert.match(fs.readFileSync(w.vault + '/Dziennik/2026-12-22.md', 'utf8'), /## Sesje AI\n\n- \[\[2026-12-22 Cache 300 s\]\]: Wydłużono cache\.\n/)
  await w.run(); assert.equal(w.asked.length, 1)
})

test('Kronikarz: dalsza rozmowa uzupełnia tę samą notatkę, a dopiski, brak znaczników i usunięcie są szanowane', async t => {
  const w = world(t, n => good({ summary: 'Wersja ' + n + '.' }))
  await w.start(); w.pass(1); w.chat(1, talk('a', 'b')); w.pass(16); await w.run()
  const file = w.vault + '/Sesje AI/' + w.notes()[0]
  fs.appendFileSync(file, '\nMój dopisek\n')
  w.chat(1, talk('a', 'b')); w.pass(16); await w.run(); assert.equal(w.asked.length, 1, 'ta sama treść')
  w.chat(1, talk('a', 'b i dalej')); w.pass(16); await w.run()
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.includes('Wersja 2.') && !text.includes('Wersja 1.') && text.includes('Mój dopisek'))
  assert.equal(w.notes().length, 1)
  assert.equal(fs.readFileSync(w.vault + '/Dziennik/2026-12-22.md', 'utf8').match(/\[\[/g).length, 1)
  fs.writeFileSync(file, 'przepisane po swojemu')
  w.chat(1, talk('a', 'jeszcze dalej')); w.pass(16); await w.run()
  assert.equal(fs.readFileSync(file, 'utf8'), 'przepisane po swojemu')
  fs.rmSync(file); w.chat(1, talk('a', 'i jeszcze trochę')); w.pass(16); await w.run()
  assert.deepEqual(w.notes(), [])
})

test('Kronikarz: Codex i Claude Code, wykluczony folder, puste sesje, pominięcie i nazwy bez nadpisania', async t => {
  const w = world(t, (n, text) => text.includes('tylko test') ? { skip: true } : good(), { claude: true })
  await w.start(); w.pass(1)
  const line = (type, payload) => JSON.stringify({ type, payload, timestamp: '2026-12-22T10:00:00Z' }) + '\n'
  const item = (type, text, phase) => line('event_msg', { type: 'item_completed', item: { type, phase, content: [{ type: 'Text', text }] } })
  w.put(w.codexDir + '/rollout-a.jsonl', line('session_meta', { cwd: '/p/Sklep', source: 'vscode' }) + item('UserMessage', 'zrób koszyk') + item('AgentMessage', 'myślę', 'commentary') + item('AgentMessage', 'koszyk gotowy'))
  w.put(w.codexDir + '/rollout-b.jsonl', line('session_meta', { cwd: '/p/Sklep', source: { subagent: 1 } }) + item('UserMessage', 'x') + item('AgentMessage', 'y'))
  const cl = (type, content, o) => JSON.stringify({ type, cwd: '/p/Mod', timestamp: '2026-12-22T10:00:00Z', message: { content }, ...o }) + '\n'
  w.put(w.claudeDir + '/c.jsonl', cl('user', '<system-reminder>ukryte</system-reminder>napraw mod') + cl('user', 'meta-wpis', { isMeta: true }) + cl('assistant', [{ type: 'thinking', thinking: 'tajne' }, { type: 'text', text: 'naprawione' }]))
  w.chat(3, talk('sekret', 'x'), { cwd: '/p/tajne/a' }); w.chat(4, [{ user: true, content: 'bez odpowiedzi' }]); w.chat(5, talk('tylko test', 'ok'))
  w.pass(16); await w.run()
  assert.equal(w.asked.length, 3)
  const all = w.asked.join('\n')
  assert.ok(all.includes('koszyk gotowy') && all.includes('naprawione'))
  for (const x of ['myślę', 'ukryte', 'meta-wpis', 'UŻYTKOWNIK: sekret']) assert.ok(!all.includes(x), x)
  assert.deepEqual(w.notes(), ['2026-12-22 Cache 300 s (2).md', '2026-12-22 Cache 300 s.md'])
})

test('Kronikarz: awaria silnika, złe odpowiedzi, pauza w trakcie i historia nowego źródła', async t => {
  let release
  const w = world(t, n => n === 1 ? Error('brak rozszerzenia') : n < 5 ? 'nie json' : new Promise(r => release = r))
  await w.start(); w.pass(1); w.chat(1, talk('a', 'b')); w.pass(16); await w.run()
  assert.match(w.ctx.shown.blocks[0].text, /brak rozszerzenia\. Ponowię/)
  await w.run(); assert.equal(w.asked.length, 1)
  for (let i = 0; i < 3; i++) { w.pass(61); await w.run() }
  assert.equal(w.asked.length, 4); assert.match(w.data.log.at(-1).text, /trzy złe/)
  w.chat(2, talk('c', 'd')); w.pass(16); void w.run()
  await settle(() => release, 'pytanie'); await w.p.action('pause'); release(good()); await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(w.notes(), [])
  w.put(w.claudeDir + '/stara.jsonl', '{}\n')
  await w.p.action('start', { ...w.data.set, claude: true })
  assert.ok(w.data.done['claude:stara.jsonl'])
  await assert.rejects(w.p.action('start', { ...w.data.set, vault: w.dir }), /sejf/)
  await assert.rejects(w.p.action('start', { ...w.data.set, folder: '../poza' }), /w sejfie/)
  fs.symlinkSync(w.dir, w.vault + '/link')
  await assert.rejects(w.p.action('start', { ...w.data.set, folder: 'link/x' }), /w sejfie/)
})

test('Kronikarz: wycinanie sekretów, długi zapis i nieszkodliwy tekst modelu', () => {
  const hidden = ['sk-proj-abcdefghij1234567890', 'ghp_' + 'a'.repeat(36), 'AKIA' + 'A1'.repeat(8), 'mojeHaslo123', 'abc.def-ghi_123456']
  const text = note.redact(`${hidden[0]} ${hidden[1]} ${hidden[2]} https://jan:${hidden[3]}@x.pl Authorization: Bearer ${hidden[4]} API_KEY="${hidden[3]}"\n-----BEGIN RSA PRIVATE KEY-----\nzzz\n-----END RSA PRIVATE KEY-----`)
  for (const h of [...hidden, 'zzz']) assert.ok(!text.includes(h), h)
  assert.equal(note.redact('Dodano tokeny kolorów i testy'), 'Dodano tokeny kolorów i testy')
  const long = note.transcript(Array.from({ length: 100 }, (_, i) => ({ user: i % 2 === 0, text: 'wpis' + i + ' ' + 'x'.repeat(2000) })))
  assert.ok(long.length < 47000 && long.includes('wpis0 ') && long.includes('wpis99 ') && long.includes('pominięto'))
  const n = note.parse('Oto:\n```json\n' + JSON.stringify(good({ summary: 'a ![x](http://zly/p.png) <!-- kronikarz:koniec --> `$= dv.x` [[link]]' })) + '\n```', [])
  assert.ok(!/!\[|<!--|`\$=|\[\[/.test(n.summary), n.summary)
})
