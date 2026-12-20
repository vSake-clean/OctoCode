const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { fixture } = require('./fixture.cjs')
const { inspect } = require('../desktop/git.cjs')

test('Git: staged, unstaged, nowy plik, nazwa ze spacją i bez repo', async t => {
  const f = fixture(); t.after(f.dispose)
  f.write(f.cwd + '/plik z nazwą', 'treść')
  const d = await inspect(f.cwd)
  assert.equal(d.count, 3)
  assert.equal(d.branch, 'main')
  assert.match(d.files.find(x => x.file === 'cache.ts').diff, /\+export const ttl = 300/)
  assert.match(d.files.find(x => x.file === 'cache.ts').diff, /\+export const limit = 50/)
  assert.equal(d.files.find(x => x.file === 'plik z nazwą').plus, 1)
  assert.ok((await inspect(f.home)).error)
})

function start(t, env) {
  const child = spawn('target/debug/octocode', ['--bridge'], { env, stdio: ['pipe', 'pipe', 'inherit'] })
  const frames = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const close = () => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode) return resolve()
    child.once('exit', resolve); child.stdin.end()
  })
  t.after(close)
  async function wait(predicate) {
    const timeout = setTimeout(() => child.kill(), 6000)
    try {
      for (; ;) {
        const { value, done } = await frames.next()
        assert.ok(!done, 'Brak odpowiedzi dla ' + predicate)
        assert.ok(!value.includes('INTERNAL_SENTINEL_NYX'))
        const s = JSON.parse(value)
        if (predicate(s)) return s
      }
    } finally { clearTimeout(timeout) }
  }
  function send(text, pred, action = 'send', key, config, uid) {
    child.stdin.write(JSON.stringify({ action, text, key, config, uid }) + '\n')
    return wait(pred)
  }
  return { wait, send, close }
}

test('Stan, starszy format, komendy, eksport, zmiana nazwy i usuwanie', async t => {
  const f = fixture(); t.after(f.dispose)
  const { send, wait, close } = start(t, f.env)
  const s = await wait(s => s.items.some(x => x.id === 'ses_1') && s.models.length === 2)
  assert.equal(s.engine, 'deepseek')
  assert.equal(s.cwd, f.cwd)
  assert.equal(s.items[0].id, 'ds_12')
  assert.equal(s.history[0], 'wcześniej')
  for (const k of 'loop new plan build nyx deepseek opencode cwd stop compact approve rename export search clear attach agents swarm check'.split(' ')) {
    assert.ok(s.commands.some(c => c.name === '/' + k), k)
  }
  await send('/rename Test', x => x.title === 'Test')
  await send('/export test.md', x => x.status.includes('test.md'))
  assert.match(fs.readFileSync(f.cwd + '/test.md', 'utf8'), /300 sekund/)
  await send('/search pięciu', x => x.filter === 'pięciu' && x.messages.length === 1)
  await send('/search', x => !x.filter && x.messages.length === 2)
  await send('/clear', x => !x.messages.length)
  await send('/agents 7', x => x.config.max_agents === 7)
  await send('/agents 51', x => x.status.includes('1-50') && x.config.max_agents === 7)
  await send('/approve off', x => !x.config.approve)
  await send('/NEW', x => !x.items.find(item => item.uid === x.uid).id)
  for (const k of ['nyx', 'plan', 'build']) await send('/' + k, x => x.agent === k)
  for (const e of [...s.engines].reverse()) await send('/' + e.key, x => x.history.at(-1) === '/' + e.key && x.engine === e.key)
  await send('/attach cache.ts', x => x.attachments[0] === 'cache.ts')
  await send('', x => !x.attachments.length, 'detach', 0)
  await send('/cwd .octocode', x => x.cwd === f.cwd + '/.octocode')
  await send('/cwd ..', x => x.cwd === f.cwd)
  await send('test/large', x => x.model === 'test/large', 'model')
  await close()
  const b = start(t, f.env)
  await b.wait(x => x.title === 'Test' && x.config.max_agents === 7 && x.history.includes('/clear') && x.messages.length === 2)
  await b.send('ds_12', x => !x.items.some(y => y.id === 'ds_12'), 'delete')
  assert.ok(!fs.existsSync(f.home + '/legacy/ds_12.json'))
  await b.close()
})

test('OpenCode: historia, częściowa odpowiedź, narzędzie, wznowienie, pętle i stop', async t => {
  const f = fixture(); t.after(f.dispose)
  const { send, wait, close } = start(t, { ...f.env, OCTO_OPEN: 'ses_1' })
  await wait(s => s.messages[0]?.content === 'Archiwum CLI' && !s.loading)
  await send('test/large', s => s.model === 'test/large', 'model')
  await send('/loop 30s próba', s => s.busy && s.messages.at(-1)?.content === 'start')
  const result = await wait(s => !s.busy && s.loop?.seconds > 25)
  assert.equal(result.messages.at(-1).tools[0].output, 'plik')
  assert.equal(result.messages.at(-1).content, 'gotowe')
  assert.match(fs.readFileSync(f.home + '/args', 'utf8'), /-m\ntest\/large[\s\S]+-s\nses_1/)
  await send('/stop', s => !s.loop)
  await send('/loop dynamiczna', s => s.loop?.dynamic && s.loop.seconds > 55)
  await send('/loop stop', s => !s.loop)
  await send('/check cache.ts', s => s.busy)
  await wait(s => !s.busy)
  assert.ok(fs.readFileSync(f.home + '/args', 'utf8').includes('Sprawdź cache.ts'))
  await close()
})

test('OpenCode: /swarm, anulowanie, błędna pętla i /tryb', async t => {
  const f = fixture(); t.after(f.dispose)
  const { send, wait, close } = start(t, { ...f.env, OCTO_OPEN: '' })
  await wait(s => s.models.length > 0)
  await send('/loop 5m', s => s.status.includes('odstęp') && !s.busy && !s.loop)
  await send('/loop 18446744073709551615h test', s => s.history.at(-1)?.includes('1844674') && !s.busy)
  await send('/tryb orkiestra', s => s.mode === 'orkiestra')
  await send('/tryb solo', s => s.mode === 'solo')
  await send('/swarm przygotuj testy', s => s.busy && s.messages[0].content === '[rój] przygotuj testy')
  await wait(s => !s.busy)
  assert.match(fs.readFileSync(f.home + '/args', 'utf8'), /Cel: przygotuj testy/)
  await send('druga', s => s.busy)
  await send('następna', s => s.queue.length === 1)
  await send('/stop', s => !s.busy && s.paused)
  await send('', s => !s.paused && s.busy, 'resume')
  await wait(s => !s.busy)
  await close()
})

test('Zapis ustawień, odrzucenie akcji ze starego okna rozmowy i zachowanie modelu po restarcie', async t => {
  const f = fixture()
  t.after(f.dispose)
  const env = { ...f.env, OCTO_OPEN: '' }
  const first = start(t, env)
  const s = await first.wait(x => x.models.length === 2)
  await first.send('', x => x.config.web_thinking === true && x.config.max_agents === 9, 'configure', undefined,
    { ...s.config, max_agents: 9, web_thinking: true, planner: 'claude', sub_engine: 'gemini' })
  await first.send('test/large', x => x.model === 'test/large', 'model')
  await first.send('/cwd .octocode', x => x.cwd === f.cwd + '/.octocode')
  const stale = await first.send('/agents 4', x => x.error?.includes('Zmieniono aktywną rozmowę'), 'send', undefined, undefined, s.uid + 100)
  assert.equal(stale.config.max_agents, 9)
  await first.close()
  const second = start(t, env)
  const restored = await second.wait(x => x.models.length === 2)
  assert.equal(restored.model, 'test/large')
  assert.equal(restored.cwd, f.cwd + '/.octocode')
  assert.equal(restored.config.planner, 'claude')
  assert.equal(restored.config.sub_engine, 'gemini')
  assert.equal(restored.config.web_thinking, true)
  assert.equal(restored.config.max_agents, 9)
})
