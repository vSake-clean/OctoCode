// Katalog na zdjęcia agentów: <projekt>/.octocode/zdjecia, bez dowiązań i poza Gitem. OctoCode pokazuje stąd zdjęcia w rozmowie.
const fs = require('node:fs'), path = require('node:path')
const KEEP = 60

function folder() {
  let dir = process.env.PWD && fs.existsSync(process.env.PWD) ? fs.realpathSync(process.env.PWD) : process.cwd()
  for (const part of ['.octocode', 'zdjecia']) {
    dir = path.join(dir, part)
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.lstatSync(dir).isDirectory()) throw Error(dir + ' nie jest zwykłym katalogiem')
  }
  if (!fs.existsSync(dir + '/.gitignore')) fs.writeFileSync(dir + '/.gitignore', '*\n')
  // wzory mają o cyfrę dłuższą nazwę i zostają: misja wraca do nich po wielu zdjęciach
  const old = fs.readdirSync(dir).filter(n => /^zdjecie-\d{1,13}-\d+\.png$/.test(n)).sort((a, b) => a.split('-')[1] - b.split('-')[1])
  for (const n of old.slice(0, Math.max(0, old.length - KEEP + 1))) fs.unlinkSync(path.join(dir, n))
  return dir
}
/** Zapisuje PNG pod nową nazwą i zwraca ścieżkę. */
function save(png, pattern = false) {
  const file = path.join(folder(), `zdjecie-${pattern ? '9' : ''}${Date.now()}-${process.pid}.png`)
  fs.writeFileSync(file, png, { flag: 'wx' })
  return file
}
module.exports = { folder, save, KEEP }
