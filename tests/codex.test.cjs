// Prawdziwy Codex z aplikacji ChatGPT, ale z osobnym CODEX_HOME i lokalną atrapą modelu. Bez konta i bez sieci.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http')
const { spawn } = require('node:child_process')
const codex = require('../plugins/nadzorca/codex.cjs')

let missing = false
try { codex.binary() } catch (e) { missing = e.message }

test('Codex: wiadomość z kolejki trafia do sesji otwartej w innym procesie, limit i błąd są czytelne', { skip: missing, timeout: 50000 }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'octocode-codex-'))
  const seen = []
  let limited = false
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', d => body += d).on('end', () => {
      if (!req.url.endsWith('/responses')) return res.writeHead(404).end()
      seen.push(body)
      if (limited) {
        res.writeHead(429, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ error: { type: 'usage_limit_reached', message: 'limit', plan_type: 'plus', resets_at: Math.floor(Date.now() / 1000) + 3600 } }))
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const ev = v => res.write(`event: ${v.type}\ndata: ${JSON.stringify(v)}\n\n`)
      const item = { type: 'message', role: 'assistant', id: 'm' + seen.length, content: [{ type: 'output_text', text: 'odpowiedź ' + seen.length }] }
      ev({ type: 'response.created', response: { id: 'r' + seen.length } })
      ev({ type: 'response.output_item.done', item })
      ev({ type: 'response.completed', response: { id: 'r' + seen.length, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } })
      res.end()
    })
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  fs.writeFileSync(home + '/config.toml', `model = "atrapa"\nmodel_provider = "atrapa"\n[model_providers.atrapa]\nname = "atrapa"\nbase_url = "http://127.0.0.1:${server.address().port}/v1"\nwire_api = "responses"\nrequest_max_retries = 0\nstream_max_retries = 0\n`)
  const old = process.env.CODEX_HOME
  process.env.CODEX_HOME = home
  const app = spawn(codex.binary(), ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], cwd: home })
  t.after(async () => {
    const gone = new Promise(r => app.once('exit', r))
    app.kill(); await gone; server.closeAllConnections(); server.close()
    old == null ? delete process.env.CODEX_HOME : process.env.CODEX_HOME = old
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })
  const messages = []
  require('node:readline').createInterface({ input: app.stdout }).on('line', l => messages.push(JSON.parse(l)))
  const until = async (what, fn, ms = 12000) => {
    for (const end = Date.now() + ms; Date.now() < end;) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 60)) }
    assert.fail('Nie doczekano się: ' + what + '\n' + messages.slice(-6).map(m => JSON.stringify(m).slice(0, 300)).join('\n'))
  }
  let id = 0
  const call = async (method, params) => {
    const n = ++id
    app.stdin.write(JSON.stringify({ id: n, method, params }) + '\n')
    const m = await until(method, () => messages.find(m => m.id === n && !m.method))
    assert.ok(!m.error, JSON.stringify(m.error))
    return m.result
  }
  await call('initialize', { clientInfo: { name: 'test', title: null, version: '1' }, capabilities: { experimentalApi: true, requestAttestation: false } })
  app.stdin.write('{"method":"initialized"}\n')
  const { thread } = await call('thread/start', { cwd: home })
  await call('turn/start', { threadId: thread.id, input: [{ type: 'text', text: 'pierwsza', text_elements: [] }] })
  const s = new codex.Session(thread.path)
  const turns = n => () => fs.existsSync(thread.path) && s.read().turns.length >= n && s.last.status !== 'running'
  await until('pierwsza tura', turns(1))
  assert.deepEqual([s.last.user, s.last.agent, s.last.status], ['pierwsza', 'odpowiedź 1', 'completed'])
  assert.equal((await codex.threads())[0].id, thread.id)

  await codex.queue(thread.id, '--druga\nz nową linią')
  // Proces z otwartą sesją sam zauważa wpis dodany przez inny proces i sam zaczyna turę.
  await until('druga tura', turns(2), 20000)
  assert.deepEqual([s.last.user, s.last.agent], ['--druga\nz nową linią', 'odpowiedź 2'])

  limited = true
  await call('turn/start', { threadId: thread.id, input: [{ type: 'text', text: 'trzecia', text_elements: [] }] })
  await until('tura z limitem', turns(3))
  assert.equal(s.last.status, 'failed')
  assert.equal(s.last.limited, true)
})
