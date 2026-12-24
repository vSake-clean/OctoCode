// Jaka scenka pasuje do wykonywanej komendy. `git commit && git push` daje dwie, w kolejności wykonania.
export type Running = { name: string, input: Record<string, unknown> | null, status?: string, output?: string }

/** Treść heredoców to dane pliku, nie komendy. */
const noHeredoc = (c: string) => c.replace(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n[\s\S]*?(?:\n[ \t]*\2(?=\n|$)|$)/g, '<<$2$3')

/** Dzieli wiersz na polecenia, a polecenia na słowa, z poszanowaniem cudzysłowów. Z potoku bierze początek. */
export function split(source: string): string[][] {
  const out: string[][] = [], text = noHeredoc(source)
  let words: string[] = [], word = '', open = false, quote = '', piped = false
  const push = () => { if (open) words.push(word); word = ''; open = false }
  const end = (pipe: boolean) => { push(); if (words.length && !piped) out.push(words); words = []; piped = pipe }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) { if (c === quote) quote = ''; else if (c === '\\' && quote === '"' && i + 1 < text.length) word += text[++i]; else word += c }
    else if (c === '"' || c === "'") { quote = c; open = true }
    else if (c === '\\' && i + 1 < text.length) { if (text[++i] !== '\n') { word += text[i]; open = true } }
    else if (c === '#' && !open) { while (i + 1 < text.length && text[i + 1] !== '\n') i++ }
    else if (c === '|' && text[i + 1] !== '|') end(true)
    else if (c === '&' && (text[i - 1] === '>' || text[i + 1] === '>')) { word += c; open = true }
    else if (';\n&|(){}'.includes(c) && !(c === '{' || c === '}') ) { if (c === text[i + 1]) i++; end(false) }
    else if (/\s/.test(c)) push()
    else { word += c; open = true }
  }
  end(false)
  return out
}

const SKIP = new Set(['sudo', 'env', 'time', 'nohup', 'nice', 'exec', 'command', 'do', 'then', 'else', 'if', 'while', 'until', '!', '{', 'xvfb-run', 'npx', 'bunx', 'stdbuf', 'setsid'])
const QUIET = new Set(['cd', 'echo', 'printf', 'pwd', 'true', 'false', 'export', 'set', 'source', '.', 'for', 'fi', 'done', '}', 'exit', 'test', '[', '[[', 'unset', 'local', 'wait', 'clear', 'which', 'type'])
const script = (n: string) => /test|spec|e2e|check/.test(n) ? 'testy' : /lint|format|fmt|prettier/.test(n) ? 'miotla' : /deploy|release|publish/.test(n) ? 'rakieta' : /build|compile|bundle|dist/.test(n) ? 'zebatki' : /^(dev|start|serve|preview|watch)/.test(n) ? 'serwer' : ''

function git(a: string[]): string {
  while (a[0]?.startsWith('-')) a = a.slice(/^(-C|-c|--git-dir|--work-tree)$/.test(a[0]) ? 2 : 1)
  const [sub, ...rest] = a, has = (...f: string[]) => rest.some(x => f.includes(x)), names = rest.filter(x => !x.startsWith('-'))
  switch (sub) {
    case 'merge': case 'rebase': case 'cherry-pick': case 'am': return has('--abort', '--quit') ? 'cofa' : sub === 'merge' ? 'galaz' : 'rebase'
    case 'commit': case 'add': case 'tag': case 'stage': return 'commit'
    case 'push': return 'push'
    case 'pull': case 'fetch': return 'pull'
    case 'clone': case 'init': case 'submodule': return 'klon'
    case 'stash': return 'stash'
    case 'reset': case 'revert': case 'restore': return 'cofa'
    case 'checkout': return has('--', '.') ? 'cofa' : 'nowagalaz'
    case 'switch': return 'nowagalaz'
    case 'branch': return has('-d', '-D', '--delete') ? 'kosz' : names.length && !has('--list', '--contains', '--merged') ? 'nowagalaz' : 'diff'
    case 'worktree': return names[0] === 'add' ? 'nowagalaz' : names[0] === 'remove' ? 'kosz' : 'diff'
    case 'rm': case 'clean': return 'kosz'
    case 'mv': return 'foldery'
    case 'grep': case 'bisect': case 'blame': return 'lupa'
    default: return 'diff'
  }
}

/** Scenka jednego polecenia, '' gdy nie ma o czym opowiadać. */
function scene(w: string[]): string {
  for (;;) {
    if (!w.length) return ''
    if (/^\w+=/.test(w[0]) || SKIP.has(w[0])) w = w.slice(1)
    else if (w[0] === 'timeout') { w = w.slice(1); while (/^(-.*|[\d.]+[smhd]?)$/.test(w[0] || '')) w = w.slice(1) }
    else if (w[0].startsWith('-')) w = w.slice(1)
    else break
  }
  const cmd = w[0].split('/').pop()!, a = w.slice(1), names = a.filter(x => !x.startsWith('-')), sub = names[0] || ''
  if (QUIET.has(cmd)) return ''
  if (/^(ba|z|da)?sh$/.test(cmd)) { const at = a.findIndex(x => /^-\w*c$/.test(x)); return at >= 0 ? scenes(a[at + 1] || '')[0] || '' : script(sub.split('/').pop()!) || 'laptop' }
  if (/\.(sh|py|js|cjs|mjs|ts)$/.test(cmd)) return script(cmd) || 'laptop'
  switch (cmd) {
    case 'git': return git(a)
    case 'gh': case 'glab': return names[1] === 'merge' ? 'galaz' : names[1] === 'checkout' ? 'nowagalaz' : names[1] === 'create' ? sub === 'release' ? 'rakieta' : 'push' : names[1] === 'clone' ? 'klon' : 'diff'
    case 'npm': case 'pnpm': case 'yarn': case 'bun':
      if (/^(i|ci|install|add|update|upgrade)$/.test(sub) || !sub) return 'paczki'
      if (/^(uninstall|remove|rm|un)$/.test(sub)) return 'kosz'
      return script(sub === 'run' ? names[1] || '' : sub) || 'laptop'
    case 'cargo': case 'go': case 'dotnet': case 'mvn': case 'gradle': case 'gradlew': case 'make': case 'just':
      if (/^(add|install|get|mod|restore)$/.test(sub)) return cmd === 'make' ? 'zebatki' : 'paczki'
      if (/^(fmt|clippy|vet)$/.test(sub)) return 'miotla'
      if (/^clean$/.test(sub)) return 'kosz'
      return script(sub) || (sub === 'run' && cmd !== 'make' ? 'laptop' : 'zebatki')
    case 'tsc': case 'cmake': case 'ninja': case 'gcc': case 'g++': case 'clang': case 'rustc': case 'webpack': case 'esbuild': case 'javac': return 'zebatki'
    case 'vite': return sub === 'build' ? 'zebatki' : 'serwer'
    case 'pytest': case 'jest': case 'vitest': case 'mocha': case 'playwright': case 'cypress': case 'phpunit': case 'rspec': case 'tox': return 'testy'
    case 'eslint': case 'prettier': case 'black': case 'ruff': case 'rustfmt': case 'shellcheck': case 'stylelint': case 'biome': return 'miotla'
    case 'node': case 'deno': return a.includes('--test') || sub === 'test' ? 'testy' : script(sub.split('/').pop()!) || 'laptop'
    case 'python': case 'python3': case 'py': { const m = a[a.indexOf('-m') + 1]; return !a.includes('-m') ? script(sub.split('/').pop()!) || 'laptop' : /pytest|unittest/.test(m) ? 'testy' : m === 'http.server' ? 'serwer' : m === 'pip' ? 'paczki' : 'laptop' }
    case 'pip': case 'pip3': case 'uv': case 'poetry': case 'apt': case 'apt-get': case 'dnf': case 'pacman': case 'brew': case 'gem': case 'composer': case 'snap': case 'flatpak': return /^(uninstall|remove|purge)$/.test(sub) ? 'kosz' : 'paczki'
    case 'docker': case 'podman': case 'docker-compose': case 'kubectl': case 'helm': return 'kontener'
    case 'curl': case 'wget': case 'aria2c': return 'pobiera'
    case 'ssh': case 'scp': case 'rsync': case 'sftp': return 'zdalnie'
    case 'psql': case 'mysql': case 'sqlite3': case 'mongosh': case 'redis-cli': case 'prisma': return 'baza'
    case 'tar': case 'zip': case 'unzip': case 'gzip': case 'gunzip': case '7z': case 'xz': case 'zstd': return 'archiwum'
    case 'rm': case 'rmdir': case 'shred': case 'trash': return 'kosz'
    case 'mkdir': case 'cp': case 'mv': case 'ln': case 'touch': case 'chmod': case 'chown': return 'foldery'
    case 'sleep': case 'watch': return 'czeka'
    case 'grep': case 'rg': case 'find': case 'fd': case 'ag': case 'ls': case 'tree': case 'locate': return 'lupa'
    case 'cat': return a.some(x => /^\d?>/.test(x)) ? 'laptop' : 'ksiazka'
    case 'less': case 'head': case 'tail': case 'man': case 'bat': case 'jq': return 'ksiazka'
    case 'diff': case 'cmp': return 'diff'
    case 'vercel': case 'netlify': case 'fly': case 'wrangler': return 'rakieta'
    case 'systemctl': case 'serve': case 'nginx': case 'uvicorn': case 'flask': case 'gunicorn': return 'serwer'
    default: return 'laptop'
  }
}

/** Scenki całej komendy po kolei, bez powtórek. Zwykłe „klepie kod” odpada, gdy jest coś ciekawszego. */
export function scenes(command: string): string[] {
  const all = [...new Set(split(command).map(scene).filter(Boolean))], good = all.filter(x => x !== 'laptop')
  return (good.length ? good : all).slice(0, 4)
}

/**
 * Scenki do narzędzia agenta. Komenda, która czeka na zgodę albo została odrzucona, nie jest wykonywana, więc nic nie gra.
 * Po zakończeniu liczy się wynik: konflikt przy łączeniu i nieudane testy mają własne scenki.
 */
export function actsFor(tool?: Running): string[] {
  if (!tool) return []
  const n = tool.name.toLowerCase(), out = tool.output || ''
  if (tool.status === 'pending' || /^odrzucone przez/.test(out)) return []
  if (/bash|shell|command|terminal/.test(n)) {
    const list = scenes(String(tool.input?.command || ''))
    if (tool.status && tool.status !== 'running') {
      if (list.some(x => ['galaz', 'rebase', 'pull', 'stash'].includes(x)) && /^CONFLICT \(|Automatic merge failed|KONFLIKT \(/m.test(out)) return ['konflikt']
      if (list.includes('testy') && /\b[1-9]\d* (failed|failing|failures?)\b|^# fail [1-9]|^FAIL(ED)?\b|test result: FAILED/m.test(out)) return ['oblane']
    }
    return list.length ? list : ['laptop']
  }
  if (/fetch|web|browser|download/.test(n)) return ['pobiera']
  if (/grep|glob|search|find|list/.test(n)) return ['lupa']
  if (/read/.test(n)) return ['ksiazka']
  if (/edit|write|patch/.test(n)) return ['laptop']
  if (/subagent|ask|task/.test(n)) return ['list']
  return []
}
