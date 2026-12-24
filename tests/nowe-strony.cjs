// Test stron jednym kliknięciem: prawdziwy proces Rust, a karty Firefoksa i OpenCode to atrapy. Nic nie wychodzi do sieci.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), net = require('node:net'), path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { fixture } = require('./fixture.cjs')
const root = path.join(__dirname, '..'), bin = process.env.OCTOCODE_BIN || path.join(root, 'target/debug/octocode')
const sleep = ms => new Promise(r => setTimeout(r, ms)), freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
const word = text => text.match(/OK\d{4}KONIEC/)[0]

/** Karty atrapy: `sites[strona](zadanie, post)` zwraca odpowiedź, null = cisza. Wartość 'bez pola' to karta, która prosi o logowanie. */
async function start(t, f, sites, secs = 6) {
  const port = await freePort(), jobs = [], tabs = new Set(), closed = [], b = { jobs, closed, last: null, most: 0 }
  const child = spawn(bin, ['--bridge'], { cwd: root, env: { ...f.env, NODE_TEST_CONTEXT: undefined, OCTO_OPEN: '', OCTOCODE_PORT: String(port), OCTOCODE_PROBE_SECS: String(secs) }, stdio: ['pipe', 'pipe', 'inherit'] })
  let live = true
  createInterface({ input: child.stdout }).on('line', l => { b.last = JSON.parse(l); b.most = Math.max(b.most, b.last.probe.rows.filter(r => r.now === 'running').length) })
  const post = (url, body) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { Origin: 'moz-extension://test' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({}))
  const tab = async chan => {
    const site = chan.split(':')[0], act = sites[site]
    if (tabs.has(chan) || !act) return
    tabs.add(chan)
    while (live && act === 'bez pola') { await post('/ping', { chan, wait: 'input', note: '/sign_in, stan=complete; okno: Zaloguj się, aby kontynuować; pola=0 (widoczne 0), tekst=90 zn.' }); await sleep(300) }
    while (live) {
      const { job, spawn: more = [], close } = await post('/poll', { chan })
      for (const c of more) void tab(c)
      if (close) { closed.push(chan); return void tabs.delete(chan) }
      if (!job) { await sleep(40); continue }
      jobs.push({ site, chan, ...job })
      const r = await act(job, (url, body) => post(url, { chan, ...body }))
      if (r) await post('/reply', { chan, id: job.id, done: true, ...r }); else await sleep(200)
    }
  }
  b.stop = () => new Promise(r => { live = false; if (child.exitCode !== null) return r(); child.once('exit', r); child.stdin.end() })
  t.after(b.stop)
  b.until = async (ok, what, ms = 25000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (b.last && ok(b.last)) return b.last; assert.fail('Nie doczekano się: ' + what + '\n' + JSON.stringify(b.last?.probe)) }
  b.send = (text, action = 'send') => child.stdin.write(JSON.stringify({ action, text }) + '\n')
  b.row = key => b.last.probe.rows.find(r => r.key === key)
  await b.until(s => s.engine, 'start'); for (const s of Object.keys(sites)) void tab(s + ':main')
  return b
}
/** OpenCode, który powtarza słowo z pytania. */
function world(t, state) {
  const f = fixture(); t.after(f.dispose)
  f.write(f.env.OCTOCODE_OPENCODE, `#!/bin/bash
case "$1" in
 models) echo test/small ;;
 session) echo '[]' ;;
 run) echo '{"sessionID":"ses_1","type":"text","part":{"id":"a","text":"'"$(printf '%s' "$*" | grep -o 'OK[0-9]*KONIEC' | head -1)"'"}}' ;;
esac
`)
  f.write(f.data + '/state.json', { engine: 'opencode', model: 'test/small', agent: 'plan', cwd: f.cwd, approve: true, memory_on: false, fallback_on: false, ...state })
  return f
}

test('Karty bez wysyłania, próbne pytanie i rada przy każdym błędzie', { timeout: 90000 }, async t => {
  const f = world(t), file = f.data + '/site-test.json'
  const sites = {
    qwen: job => ({ text: '**' + word(job.text) + '**' }), kimi: 'bez pola', zai: () => null,
    chatgpt: async (_job, post) => { await post('/ratelimit', {}); return null },
    claude: job => ({ text: word(job.text).slice(0, 5) }), gemini: () => ({ text: '', error: 'Gemini: strona prosi o zalogowanie (https://gemini.google.com). [diagnostyka gemini: limit]' })
  }
  let b = await start(t, f, sites)
  assert.match(b.last.probe.note, /Rozszerzenie Firefoksa/)
  await b.until(s => s.connected && s.models.length, 'rozszerzenie'); await sleep(700)
  b.send('', 'probeCards'); await b.until(() => b.row('qwen').card?.state === 'ok' && b.row('kimi').card?.state === 'noinput', 'karty')
  const cards = Object.fromEntries(b.last.probe.rows.map(r => [r.key, r.card.state]))
  assert.deepEqual(cards, { opencode: 'ok', deepseek: 'notab', qwen: 'ok', zai: 'ok', chatgpt: 'ok', claude: 'ok', gemini: 'ok', kimi: 'noinput' })
  assert.match(b.row('kimi').card.tip, /Zaloguj się na https:\/\/www\.kimi\.com.*Strona pokazuje: Zaloguj się/); assert.ok(!b.row('kimi').card.tip.includes('pola=')); assert.match(b.row('deepseek').card.tip, /Otwórz https:\/\/chat\.deepseek\.com/)
  assert.equal(b.jobs.length, 0, 'sprawdzenie kart coś wysłało'); assert.ok(b.last.probe.rows.every(r => !r.ask))
  // Komendy: sam podgląd i ostrzeżenie też nic nie wysyłają.
  b.send('/test-stron'); await b.until(s => /Qwen: gotowe.*Kimi: niezalogowany/.test(s.status), 'podsumowanie'); b.send('/test-stron wyslij'); await b.until(s => /zużyje po jednej wiadomości.*qwen.*Potwierdź/.test(s.status), 'ostrzeżenie')
  b.send('/silnik'); await b.until(s => s.status === 'silniki: opencode, deepseek, qwen, zai, chatgpt, claude, gemini, kimi', '/silnik bez zmian'); assert.equal(b.jobs.length, 0)

  b.send('opencode,qwen,kimi,zai,chatgpt,claude,gemini', 'probeAsk'); await b.until(s => s.probe.running, 'start testu'); await b.until(s => !s.probe.running, 'koniec testu', 45000)
  const got = Object.fromEntries(b.last.probe.rows.map(r => [r.key, r.ask?.state]))
  assert.deepEqual(got, { opencode: 'ok', deepseek: undefined, qwen: 'ok', zai: 'silent', chatgpt: 'limit', claude: 'partial', gemini: 'noinput', kimi: 'noinput' })
  assert.ok(b.row('qwen').ask.ms > 0 && Math.abs(b.row('qwen').ask.at - Date.now() / 1000) < 60); assert.equal(b.row('qwen').ask.tip, '')
  assert.match(b.row('zai').ask.tip, /Przeładuj kartę https:\/\/chat\.z\.ai.*rozszerzenie/); assert.match(b.row('chatgpt').ask.tip, /limit/); assert.match(b.row('claude').ask.tip, /ucięta/); assert.match(b.row('gemini').ask.tip, /Zaloguj się na https:\/\/gemini/)
  assert.equal(b.most, 1, 'naraz pytano ' + b.most)
  assert.ok(!b.jobs.some(j => ['kimi', 'deepseek'].includes(j.site))); assert.ok(b.jobs.every(j => /:sub\d+$/.test(j.chan) && j.new_chat && /^To test połączenia/.test(j.text)), 'pytanie poza osobnym czatem')
  for (const s of ['qwen', 'zai', 'chatgpt', 'claude', 'gemini']) assert.equal(b.jobs.filter(j => j.site === s).length, 1, s + ': jedna wiadomość')
  await b.until(() => b.closed.includes('qwen:sub1'), 'zamknięcie karty testowej')
  // Limit widać też w stanie karty, a wyniki przeżywają restart.
  b.send('', 'probeCards'); await b.until(() => b.row('chatgpt').card.state === 'limit', 'limit na karcie')
  await b.stop(); assert.equal(JSON.parse(fs.readFileSync(file)).zai.ask.state, 'silent')
  b = await start(t, f, {}); assert.equal(b.row('qwen').ask.state, 'ok'); assert.equal(b.row('claude').ask.state, 'partial')
  // Bez rozszerzenia nic nie rusza i nic nie otwiera przeglądarki.
  b.send('qwen', 'probeAsk'); await b.until(() => b.row('qwen').ask.state === 'notab', 'brak rozszerzenia', 5000)
})

test('Zajęta strona zostaje w spokoju, a test da się przerwać', { timeout: 60000 }, async t => {
  const f = world(t, { engine: 'deepseek' })
  let finish
  const b = await start(t, f, { deepseek: job => job.text.includes('długie zadanie') ? new Promise(r => { finish = () => r({ text: 'Skończone.' }) }) : { text: word(job.text) }, qwen: () => null, zai: () => null, claude: () => null }, 30)
  await b.until(s => s.connected, 'rozszerzenie'); b.send('długie zadanie'); await b.until(s => s.busy && finish, 'rozmowa')
  b.send('deepseek', 'probeAsk'); await b.until(() => b.row('deepseek').ask?.state === 'busy', 'pominięcie'); assert.match(b.row('deepseek').ask.tip, /inna praca/)
  assert.equal(b.jobs.length, 1); assert.equal(b.last.busy, true)
  b.send('qwen,zai,claude', 'probeAsk'); await b.until(() => b.jobs.length === 2 && b.row('zai').now === 'queued' && b.row('claude').now === 'queued', 'jedna strona naraz')
  b.send('opencode', 'probeAsk'); await b.until(s => /już trwa/.test(s.error || ''), 'drugi test')
  const at = Date.now(); b.send('', 'probeStop'); await b.until(s => !s.probe.running, 'przerwanie', 8000); assert.ok(Date.now() - at < 6000)
  assert.ok(['qwen', 'zai', 'claude'].every(k => !b.row(k).ask), 'przerwany test zostawił wynik'); assert.ok(!b.jobs.some(j => ['zai', 'claude'].includes(j.site)))
  assert.equal(b.last.busy, true, 'test przerwał rozmowę'); finish(); await b.until(s => !s.busy && s.messages.at(-1).content.includes('Skończone'), 'koniec rozmowy')
  b.send('deepseek', 'probeAsk'); await b.until(() => b.row('deepseek').ask?.state === 'ok', 'po rozmowie'); assert.equal(b.last.messages.length, 2)
  b.send('nic,evil', 'probeAsk'); await b.until(s => /Zaznacz/.test(s.error || ''), 'zły klucz')
})
