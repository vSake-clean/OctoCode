const { execFile } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { promisify } = require('node:util')
const run = promisify(execFile)

async function inspect(cwd) {
  const git = async (...args) => (await run('git', ['--no-optional-locks', '--literal-pathspecs', ...args], {
    cwd, timeout: 5000, maxBuffer: 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  })).stdout
  try {
    const root = (await git('rev-parse', '--show-toplevel')).trimEnd()
    if (path.resolve(root) !== path.resolve(cwd)) return inspect(root)
    const head = await git('rev-parse', '--verify', 'HEAD').then(s => s.trim(), () => null)
    const branch = await git('symbolic-ref', '-q', '--short', 'HEAD').then(s => s.trim(), () => head?.slice(0, 8) || 'HEAD')
    const rows = (await git('status', '--porcelain=v1', '-z', '--no-renames', '-uall')).split('\0').filter(Boolean)
    const files = []
    let remaining = 240000
    for (const row of rows.slice(0, 60)) {
      const file = row.slice(3), state = row.slice(0, 2).trim()
      let diff = ''
      try {
        const flags = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '-U3']
        if (state === '??' || !head) {
          const info = await fs.lstat(path.join(cwd, file))
          if (!info.isFile() || info.size > 512000) throw Error()
          diff = await git(...flags, '--no-index', '--', '/dev/null', file).catch(e => {
            if (e.code === 1) return e.stdout
            throw e
          })
        } else diff = await git(...flags, 'HEAD', '--', file)
        const start = diff.indexOf('@@ ')
        if (start >= 0) diff = diff.slice(start)
      } catch { diff = 'Podgląd niedostępny lub plik jest za duży.' }
      const plus = diff.match(/^\+/gm)?.length || 0, minus = diff.match(/^-/gm)?.length || 0
      if (diff.length > Math.min(remaining, 48000)) diff = diff.slice(0, Math.min(remaining, 48000)) + '\n… skrócono podgląd'
      files.push({ file, state, diff, plus, minus })
      remaining -= diff.length
      if (remaining <= 0) break
    }
    return { branch, root, count: rows.length, files }
  } catch (e) {
    return { branch: '', count: 0, files: [], error: e.code === 128 ? 'Poza repozytorium Git' : 'Nie udało się odczytać zmian Git' }
  }
}
module.exports = { inspect }
