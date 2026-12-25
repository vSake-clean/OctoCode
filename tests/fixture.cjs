const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { execFileSync } = require('node:child_process')
function fixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'octocode-'))
  // bez pamięci czcionek pierwszy Electron w pustym domu budowałby ją od nowa, kilka sekund na każdy test
  const fonts = path.join(os.homedir(), '.cache/fontconfig')
  if (fs.existsSync(fonts)) fs.cpSync(fonts, home + '/.cache/fontconfig', { recursive: true })
  const cwd = path.join(home, 'Atlas'), data = path.join(home, '.local/share/octocode')
  for (const d of [cwd, data + '/chats', home + '/legacy', home + '/.config/opencode/agents', cwd + '/.octocode/commands']) fs.mkdirSync(d, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...process.env, HOME: home } })
  const write = (file, value) => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  git('init', '-q', '-b', 'main')
  write(cwd + '/cache.ts', 'export const ttl = 60\nexport const limit = 20\n')
  write(cwd + '/.octocode/commands/check.md', 'Sprawdź $ARGUMENTS')
  git('add', '.')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Utwórz projekt testowy')
  write(cwd + '/cache.ts', 'export const ttl = 300\nexport const limit = 20\n')
  git('add', 'cache.ts')
  write(cwd + '/cache.ts', 'export const ttl = 300\nexport const limit = 50\n')
  write(cwd + '/cache.test.ts', "import { ttl } from './cache'\nassert.equal(ttl, 300)\n")
  write(home + '/.config/opencode/agents/nyx.md', 'INTERNAL_SENTINEL_NYX')
  write(data + '/state.json', { model: 'test/small', agent: 'build', cwd, approve: true, history: ['wcześniej'], fallback_on: false })
  const chat = {
    id: 'ds_12', title: 'Pamięć podręczna', created: 1, updated: 2, cwd, agent: 'build', messages: [
      { user: true, content: 'Wydłuż czas przechowywania danych do pięciu minut.' },
      {
        user: false, content: 'Zmieniłem **czas przechowywania** na 300 sekund i dodałem test dla nowego ustawienia.', tools: [
          { id: '1', name: 'read', status: 'completed', input: { filePath: 'cache.ts' }, output: 'export const ttl = 60' },
          { id: '2', name: 'bash', status: 'completed', input: { command: 'npm test' }, output: '2 testy zakończone poprawnie' }]
      }]
  }
  write(home + '/legacy/ds_12.json', chat)
  for (const [i, title] of ['Testy integracyjne', 'Konfiguracja projektu', 'Obsługa błędów API'].entries()) {
    write(data + '/chats/oc_' + i + '.json', { ...chat, id: 'oc_' + i, engine: ['claude', 'opencode', 'gemini'][i], title, messages: [{ user: true, content: title }] })
  }
  const cli = home + '/opencode'
  write(cli, `#!/bin/bash
case "$1 $2" in
 "session list") echo '[{"id":"ses_1","title":"Historia CLI"}]' ;;
 "session export") echo '{"messages":[{"info":{"role":"user"},"parts":[{"type":"text","text":"Archiwum CLI"}]}]}' ;;
 "models ") echo test/small; echo test/large ;;
 run*)
  printf '%s\\n' "$@" >> "$HOME/args"
  case "$*" in *test/limit*) echo '{"type":"retry","timestamp":1000,"nextRetryAt":1800000,"error":{"type":"provider.free-limit","message":"Free usage limit reached"}}'; sleep 5; exit ;; esac
  echo '{"sessionID":"ses_1","type":"text","part":{"id":"a","text":"start"}}'
  echo '{"type":"tool_use","part":{"callID":"call","tool":"read","state":{"status":"running","input":{"filePath":"cache.ts"}}}}'
  sleep 0.4
  echo '{"type":"tool_use","part":{"callID":"call","tool":"read","state":{"status":"completed","output":"plik"}}}'
  echo '{"sessionID":"ses_1","type":"text","part":{"id":"a","text":"gotowe\\n[LOOP: 1m]"}}' ;;
esac
`)
  fs.chmodSync(cli, 0o700)
  const env = {
    ...process.env, HOME: home, OCTO_OPEN: 'ds_12', OCTO_INPUT: '', OCTOCODE_DS_DIR: home + '/legacy',
    OCTOCODE_CHATS_DIR: data + '/chats', OCTOCODE_CONFIG_DIR: home + '/.config/octocode', XDG_DATA_HOME: home + '/.local/share',
    OCTOCODE_OPENCODE: cli, OCTOCODE_PORT: '0', OCTOCODE_NO_BROWSER: '1',
    OCTO_PULPIT_SOCKET: home + '/pulpit.sock', OCTO_PULPIT_HOLD: home + '/pulpit-wstrzymaj'
  }
  return { env, home, cwd, data, write, git, dispose: () => fs.rmSync(home, { recursive: true, force: true }) }
}
module.exports = { fixture }
