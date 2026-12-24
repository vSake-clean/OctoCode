// Wspólna biblioteka pluginów, dostępna jako require('octocode'): zapisane sesje (tylko odczyt), wycinanie sekretów, uruchamianie programów.
const { execFile } = require('node:child_process')
const Module = require('node:module')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const home = (...p) => path.join(os.homedir(), ...p)
const MAX = 80 << 20
const ls = dir => { try { return fs.readdirSync(dir) } catch { return [] } }
const files = (dir, test) => ls(dir).filter(test).flatMap(name => {
  const file = path.join(dir, name)
  try { const s = fs.statSync(file); return s.isFile() ? [{ file, updated: s.mtimeMs, size: s.size }] : [] } catch { return [] }
})
function* rows(file) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) if (line) { try { yield JSON.parse(line) } catch { } }
}
const parts = (content, type) => typeof content === 'string' ? content : (content || []).filter(c => c.type?.toLowerCase() === type).map(c => c.text || '').join('\n')
/** Kontekst dokładany przez programy, a nie wpisany przez użytkownika. */
const clean = s => s.replace(/<(system-reminder|environment_context|user_instructions|local-command-[a-z]+|command-[a-z]+)[^>]*>[\s\S]*?<\/\1>/g, '').trim()

const sources = {
  octocode: {
    label: 'OctoCode',
    list: () => [process.env.OCTOCODE_CHATS_DIR || home('.local/share/octocode/chats'), process.env.OCTOCODE_DS_DIR || home('.local/share/octocode/deepseek')]
      .flatMap(d => files(d, n => /^(oc|ds)_\d+\.json$/.test(n))),
    read(file) {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'))
      return {
        title: c.title, cwd: c.cwd, created: c.created * 1000, engine: c.engine || 'deepseek',
        messages: (c.messages || []).map(m => ({
          user: m.user, text: [...(m.tools || []).map(t => `[${t.name}: ${String(t.input?.command || t.input?.filePath || t.input?.task || '').slice(0, 160)} → ${t.status}]`), m.content].join('\n')
        }))
      }
    }
  },
  codex: {
    label: 'Codex (aplikacja ChatGPT)',
    list() {
      const root = path.join(process.env.CODEX_HOME || home('.codex'), 'sessions'), num = n => /^\d+$/.test(n)
      return ls(root).filter(num).flatMap(y => ls(path.join(root, y)).filter(num).flatMap(m => ls(path.join(root, y, m)).filter(num)
        .flatMap(d => files(path.join(root, y, m, d), n => n.endsWith('.jsonl')))))
    },
    read(file) {
      const s = { title: '', cwd: '', created: 0, engine: 'codex', messages: [] }
      for (const { type, payload: p, timestamp } of rows(file)) {
        if (type === 'session_meta') {
          if (typeof p.source === 'object') return { ...s, messages: [] } // sesja pomocnicza innego agenta
          s.cwd = p.cwd; s.created = Date.parse(p.timestamp || timestamp)
        } else if (type === 'event_msg' && p?.type === 'item_completed') {
          const i = p.item || {}
          if (i.type === 'UserMessage') s.messages.push({ user: true, text: clean(parts(i.content, 'text')) })
          else if (i.type === 'AgentMessage' && i.phase !== 'commentary') s.messages.push({ user: false, text: parts(i.content, 'text') })
          else if (i.type === 'CommandExecution') s.messages.push({ user: false, tool: true, text: `[polecenie: ${String([].concat(i.command || []).at(-1)).slice(0, 160)} → kod ${i.exit_code}]` })
        }
      }
      return s
    }
  },
  claude: {
    label: 'Claude Code',
    list() {
      const root = path.join(process.env.CLAUDE_CONFIG_DIR || home('.claude'), 'projects')
      return ls(root).flatMap(d => files(path.join(root, d), n => n.endsWith('.jsonl')))
    },
    read(file) {
      const s = { title: '', cwd: '', created: 0, engine: 'claude-code', messages: [] }
      for (const e of rows(file)) {
        if (e.type === 'custom-title') s.title = e.customTitle
        if (!['user', 'assistant'].includes(e.type) || e.isMeta || e.isSidechain) continue
        s.cwd ||= e.cwd; s.created ||= Date.parse(e.timestamp)
        const text = clean(parts(e.message?.content, 'text'))
        if (text) s.messages.push({ user: e.type === 'user', text })
      }
      return s
    }
  }
}
function read(kind, item) {
  if (item.size > MAX) throw Error('Sesja jest za duża')
  const s = sources[kind].read(item.file)
  s.messages = s.messages.filter(m => m.text?.trim())
  s.title = String(s.title || s.messages.find(m => m.user)?.text || 'Sesja').replace(/\s+/g, ' ').slice(0, 90)
  s.cwd ||= ''
  s.created ||= item.updated
  return s
}
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bgithub_pat_\w{20,}/g, /\bglpat-[\w-]{16,}/g, /\bxox[a-z]-[\w-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bAIza[\w-]{30,}/g, /\bhf_[A-Za-z0-9]{20,}/g, /\b\d{8,10}:[\w-]{35}\b/g, /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g
]
/** Usuwa typowe klucze i hasła. To filtr wzorców, więc nietypowy sekret może przejść. */
function redact(s) {
  for (const r of SECRETS) s = s.replace(r, '[UKRYTO]')
  return s.replace(/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1[UKRYTO]@')
    .replace(/(\b(?:authorization|bearer)\b["']?\s*[:=]?\s*(?:bearer\s+|basic\s+)?)[\w.~+/=-]{12,}/gi, '$1[UKRYTO]')
    .replace(/((?:pass(?:word|wd)?|has[łl]o|secret|token|api[-_ ]?key|private[-_ ]?key)["']?\s*[:=]\s*["']?)(?!\[UKRYTO)[^\s"',;]{4,}/gi, '$1[UKRYTO]')
}
/** Uruchamia program bez powłoki i nie rzuca wyjątku: { code, out, err }. */
const exec = (cmd, args, { cwd, timeout = 20000, max = 8 << 20, env } = {}) => new Promise(resolve => execFile(cmd, args, { cwd, timeout, maxBuffer: max, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...env } },
  (e, out, err) => resolve({ code: e ? typeof e.code === 'number' ? e.code : -1 : 0, out: String(out), err: String(err || (e && typeof e.code !== 'number' ? e.message : '')) })))
/** git w katalogu; błąd zamienia na czytelny wyjątek. */
async function git(cwd, ...args) {
  const r = await exec('git', args, { cwd })
  if (r.code) throw Error(/not a git repository|nie jest repozytorium/i.test(r.err) ? 'Ten katalog nie jest repozytorium Git' : r.err.trim().split('\n').pop() || 'Błąd Git')
  return r.out
}
const number = (v, min, max, def) => Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(max, Math.max(min, Math.round(Number(v)))) : def
const expand = p => String(p || '').trim().replace(/^~(?=\/|$)/, os.homedir())
const tilde = p => String(p || '').startsWith(os.homedir()) ? '~' + p.slice(os.homedir().length) : String(p || '')
const clock = t => new Date(t).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const size = b => b >= 1 << 30 ? (b / (1 << 30)).toFixed(1) + ' GB' : b >= 1 << 20 ? Math.round(b / (1 << 20)) + ' MB' : Math.round(b / 1024) + ' kB'

const resolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) { return request === 'octocode' ? __filename : resolve.call(this, request, ...rest) }
module.exports = { sources, read, redact, SECRETS, exec, git, number, expand, tilde, clock, size }
