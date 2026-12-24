// Dostęp do sesji Codex z aplikacji ChatGPT. Odczyt: indeks sesji i plik przebiegu. Zapis: wyłącznie `codex queue`,
// czyli oficjalna kolejka wiadomości. Aplikacja sama wstawia je do otwartej rozmowy.
const { spawn, execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const PLACES = ['/usr/lib/chatgpt/resources/codex', '/opt/ChatGPT/resources/codex', '/Applications/ChatGPT.app/Contents/Resources/codex']
function binary() {
  const inPath = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map(d => path.join(d, 'codex'))
  for (const file of [process.env.OCTOCODE_CODEX, ...PLACES, ...inPath]) {
    if (!file) continue
    try { fs.accessSync(file, fs.constants.X_OK); return file } catch { }
  }
  throw Error('Nie znaleziono Codexa. Zainstaluj aplikację ChatGPT albo ustaw OCTOCODE_CODEX.')
}

/** Krótkie połączenie z `codex app-server`: uruchom, zapytaj, zamknij. */
function rpc(method, params, ms = 20000) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary(), ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] })
    let buffer = ''
    const finish = (error, value) => { clearTimeout(timer); child.kill(); error ? reject(error) : resolve(value) }
    const timer = setTimeout(() => finish(Error('Codex nie odpowiedział w porę')), ms)
    const send = v => child.stdin.write(JSON.stringify(v) + '\n')
    child.on('error', finish)
    child.stdin.on('error', () => { })
    child.on('exit', () => finish(Error('Codex zakończył pracę bez odpowiedzi')))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      buffer += chunk
      for (let end; (end = buffer.indexOf('\n')) >= 0;) {
        let m
        try { m = JSON.parse(buffer.slice(0, end)) } catch { }
        buffer = buffer.slice(end + 1)
        if (!m || m.method) continue
        if (m.error) return finish(Error(m.error.message || 'Błąd Codexa'))
        if (m.id === 1) { send({ method: 'initialized' }); send({ id: 2, method, params }) }
        else if (m.id === 2) return finish(null, m.result)
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'octocode', title: 'OctoCode', version: '3' }, capabilities: null } })
  })
}

async function threads(limit = 40) {
  const { data } = await rpc('thread/list', { limit, sortKey: 'updated_at', useStateDbOnly: true })
  return data.filter(t => t.path && !t.parentThreadId && !t.ephemeral)
    .map(t => ({ id: t.id, title: (t.name || t.preview || 'Bez tytułu').replace(/\s+/g, ' ').slice(0, 90), cwd: t.cwd, path: t.path, updated: t.updatedAt }))
}

function queue(thread, message) {
  return new Promise((resolve, reject) => execFile(binary(), ['queue', '--thread', thread, '--message=' + message], { timeout: 30000 }, (error, out, err) => {
    if (!error) return resolve(out.trim())
    const line = String(err).split('\n').filter(l => /^error/i.test(l)).pop()
    reject(Error(line || error.message.split('\n')[0]))
  }))
}

const text = content => (content || []).map(c => c.text || '').join('')
/** Czyta plik przebiegu przyrostowo. Zdarzenia dopisują się na bieżąco, także podczas pracy aplikacji. */
class Session {
  constructor(file) { this.file = file; this.offset = 0; this.rest = Buffer.alloc(0); this.turns = []; this.limits = null }
  read() {
    const fd = fs.openSync(this.file, 'r')
    try {
      const { size } = fs.fstatSync(fd)
      if (size < this.offset) Object.assign(this, new Session(this.file))
      while (this.offset < size) {
        const chunk = Buffer.alloc(Math.min(4 << 20, size - this.offset))
        const n = fs.readSync(fd, chunk, 0, chunk.length, this.offset)
        if (!n) break
        this.offset += n
        let data = Buffer.concat([this.rest, chunk.subarray(0, n)]), at
        while ((at = data.indexOf(10)) >= 0) { this.line(data.subarray(0, at)); data = data.subarray(at + 1) }
        this.rest = Buffer.from(data)
      }
    } finally { fs.closeSync(fd) }
    return this
  }
  line(raw) {
    let e
    try { e = JSON.parse(raw) } catch { return }
    if (e.type !== 'event_msg' || !e.payload) return
    const p = e.payload, turn = this.turns.at(-1)
    if (p.type === 'task_started') {
      this.turns.push({ id: p.turn_id, status: 'running', user: '', agent: '', commands: [], error: '', limited: false })
      if (this.turns.length > 12) this.turns.shift()
    } else if (p.type === 'token_count' && p.rate_limits) this.limits = p.rate_limits
    else if (!turn) return
    else if (p.type === 'item_completed') {
      const i = p.item || {}
      if (i.type === 'UserMessage') turn.user += (turn.user ? '\n' : '') + text(i.content)
      else if (i.type === 'AgentMessage') turn.agent = text(i.content)
      else if (i.type === 'CommandExecution') turn.commands.push([[].concat(i.command || []).at(-1), i.exit_code])
    } else if (p.type === 'user_message' && !turn.user) turn.user = p.message || ''
    else if (p.type === 'agent_message') turn.agent = p.message || turn.agent
    else if (p.type === 'task_complete') {
      if (p.last_agent_message) turn.agent = p.last_agent_message
      if (p.error) {
        turn.error = p.error.message || 'Błąd tury'
        turn.limited = /usage_?limit|rate_?limit/i.test(JSON.stringify(p.error.codex_error_info || ''))
      }
      turn.status = p.error ? 'failed' : 'completed'
    } else if (p.type === 'turn_aborted') turn.status = 'interrupted'
  }
  get last() { return this.turns.at(-1) }
  /** Kiedy (ms) odnowi się wyczerpany limit; 0 = limit nie blokuje. */
  resetAt(now = Date.now()) {
    const full = [this.limits?.primary, this.limits?.secondary].filter(w => w && w.used_percent >= 100 && w.resets_at * 1000 > now)
    return Math.max(0, ...full.map(w => w.resets_at * 1000))
  }
}
module.exports = { binary, threads, queue, rpc, Session }
