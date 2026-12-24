// Wysyłka na telefon: ntfy i bot Telegram. Adres Telegrama zawiera token, więc na zewnątrz wychodzą
// wyłącznie własne opisy błędów, nigdy treść wyjątku ani odpowiedzi serwera.
const dns = require('node:dns'), http = require('node:http'), https = require('node:https'), net = require('node:net')

const near = new net.BlockList()
for (const [ip, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]]) near.addSubnet(ip, bits, 'ipv4')
near.addAddress('::1', 'ipv6'); near.addSubnet('fc00::', 7, 'ipv6'); near.addSubnet('fe80::', 10, 'ipv6')
const local = ip => near.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4')
const PLAIN = 'Zwykłe http działa tylko w tym komputerze i sieci lokalnej. Wpisz adres https://'

/** Adres serwera ntfy. Przy http adres IP musi być lokalny; nazwę sprawdza `lookup` w chwili łączenia. */
function server(text) {
  let u
  try { u = new URL(String(text || '').trim()) } catch { }
  if (!u || !['https:', 'http:'].includes(u.protocol)) throw Error('Adres serwera musi zaczynać się od https://')
  if (u.username || u.password || u.search || u.hash) throw Error('Adres serwera nie może zawierać hasła ani parametrów')
  const ip = u.hostname.replace(/^\[|\]$/g, '')
  if (u.protocol === 'http:' && net.isIP(ip) && !local(ip)) throw Error(PLAIN)
  return u.origin + u.pathname.replace(/\/+$/, '')
}
const lookup = (host, o, done) => dns.lookup(host, o, (e, a, family) =>
  e ? done(e) : [].concat(a).every(x => local(x.address || x)) ? done(null, a, family) : done(Object.assign(Error(), { code: 'PUBLIC' })))

/** Jedno żądanie bez przekierowań. Zwraca { status, json, wait } albo { code }. */
const post = (url, body, ms) => new Promise(resolve => {
  const plain = url.startsWith('http:'), data = JSON.stringify(body)
  const end = r => { clearTimeout(timer); resolve(r); req.destroy() }
  const req = (plain ? http : https).request(url, {
    method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, ...(plain ? { lookup } : { rejectUnauthorized: true })
  }, res => {
    let text = ''
    const done = () => {
      let json
      try { json = JSON.parse(text) } catch { }
      end({ status: res.statusCode, json, wait: Number(json?.parameters?.retry_after || res.headers['retry-after']) || 0 })
    }
    res.setEncoding('utf8').on('data', s => { text += s; if (text.length > 50000) done() }).on('end', done).on('error', () => end({ code: 'TIMEOUT' }))
  })
  const timer = setTimeout(() => end({ code: 'TIMEOUT' }), ms)
  req.on('error', e => end({ code: String(e.code || '') }))
  req.end(data)
})

const CODES = {
  PUBLIC: PLAIN, TIMEOUT: 'Serwer nie odpowiedział na czas, więc nie wiadomo, czy powiadomienie doszło', ENOTFOUND: 'Nie znaleziono serwera. Sprawdź adres i internet', EAI_AGAIN: 'Nie znaleziono serwera. Sprawdź adres i internet',
  ECONNREFUSED: 'Serwer nie przyjmuje połączeń', ENETUNREACH: 'Brak połączenia z siecią', EHOSTUNREACH: 'Brak połączenia z serwerem'
}
/** Ponawiamy tylko to, co na pewno nie doszło, żeby telefon nie dostał tego samego dwa razy. */
const AGAIN = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 429, 500, 502, 503]
async function deliver(url, body, good, names, { waits = [5000, 20000], ms = 10000 } = {}) {
  for (let i = 0; ; i++) {
    const r = await post(url, body, ms), s = r.status
    if (s === 200 && good(r.json)) return ''
    if (!AGAIN.includes(r.code || s) || i >= waits.length) {
      if (r.code != null) return CODES[r.code] || (/CERT|SIGN/.test(r.code) ? 'Certyfikat serwera jest nieprawidłowy' : /SSL|EPROTO/.test(r.code) ? 'To nie jest serwer https' : 'Połączenie zostało przerwane')
      return s >= 300 && s < 400 ? 'Serwer przekierowuje na inny adres. Wpisz adres docelowy' : s === 429 ? 'Serwer odrzuca kolejne powiadomienia, bo było ich za dużo'
        : names[s] || (s === 200 ? names.other : `Serwer odrzucił powiadomienie (kod ${s})`)
    }
    await new Promise(r2 => setTimeout(r2, Math.max(waits[i], Math.min(r.wait, 60) * 1000)))
  }
}
module.exports = {
  server, deliver,
  /** Obie funkcje zwracają pusty tekst albo opis błędu. Temat idzie w treści, nie w adresie. */
  ntfy: (c, text, o) => deliver(c.server + '/', { topic: c.topic, title: 'OctoCode', message: text }, j => j?.event === 'message',
    { 401: 'Ten temat wymaga logowania na serwerze ntfy', 403: 'Ten temat wymaga logowania na serwerze ntfy', 404: 'Pod tym adresem nie ma serwera ntfy', other: 'Pod tym adresem nie ma serwera ntfy' }, o),
  telegram: (c, text, o) => deliver(`${o?.api || 'https://api.telegram.org'}/bot${c.token}/sendMessage`, { chat_id: c.chat, text: 'OctoCode: ' + text, disable_web_page_preview: true }, j => j?.ok === true,
    { 400: 'Telegram nie zna tego czatu. Napisz coś do bota i sprawdź id czatu', 401: 'Telegram nie zna tego tokena', 403: 'Bot nie może pisać do tego czatu. Otwórz go w Telegramie i naciśnij Start', 404: 'Telegram nie zna tego tokena', other: 'Telegram odpowiedział w nieznany sposób' }, o)
}
