// Własny certyfikat TLS dla połączenia z telefonem. Bez openssl i bez paczek: klucz EC P-256 z node:crypto i ręcznie złożony DER.
// Telefon nie sprawdza łańcucha ani nazwy hosta, tylko odcisk SHA-256 zapamiętany przy parowaniu.
const crypto = require('node:crypto')

const length = n => {
  if (n < 128) return Buffer.from([n])
  const bytes = []
  for (; n; n >>= 8) bytes.unshift(n & 255)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}
const der = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), length(body.length), body]) }
const seq = (...parts) => der(0x30, ...parts)
const integer = buf => der(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf)
function oid(text) {
  const [a, b, ...rest] = text.split('.').map(Number), out = [a * 40 + b]
  for (const n of rest) {
    const part = [n & 127]
    for (let v = Math.floor(n / 128); v; v = Math.floor(v / 128)) part.unshift((v & 127) | 128)
    out.push(...part)
  }
  return der(0x06, Buffer.from(out))
}
// Do 2049 roku RFC 5280 wymaga UTCTime: RRMMDDGGMMSSZ.
const utc = d => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'))
const name = cn => seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))))
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'))

/** Nowy certyfikat ważny 20 lat. Zwraca klucz i certyfikat w PEM oraz odcisk SHA-256 (64 znaki hex). */
function create(cn = 'OctoCode') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const now = Date.now(), from = new Date(now - 864e5), to = new Date(now + 20 * 365 * 864e5)
  // dodatni i bez zera na początku: BoringSSL w Androidzie odrzuca nieminimalny DER
  const serial = crypto.randomBytes(16); serial[0] = (serial[0] & 0x3f) | 0x40
  // rozszerzenie basicConstraints: to nie jest urząd certyfikacji
  const extensions = der(0xa3, seq(seq(oid('2.5.29.19'), der(0x01, Buffer.from([0xff])), der(0x04, seq()))))
  const tbs = seq(der(0xa0, integer(Buffer.from([2]))), integer(serial), ECDSA_SHA256, name(cn), seq(utc(from), utc(to)), name(cn),
    publicKey.export({ type: 'spki', format: 'der' }), extensions)
  const signature = crypto.sign('sha256', tbs, privateKey)
  const cert = seq(tbs, ECDSA_SHA256, der(0x03, Buffer.from([0]), signature))
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem(cert), fp: fingerprint(cert) }
}
const pem = buf => '-----BEGIN CERTIFICATE-----\n' + buf.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n'
const fingerprint = derCert => crypto.createHash('sha256').update(derCert).digest('hex')
/** Odcisk certyfikatu w PEM, ten sam, który liczy telefon z certyfikatu w połączeniu. */
const fingerprintOf = certPem => fingerprint(Buffer.from(certPem.replace(/-----[^-]+-----|\s/g, ''), 'base64'))
/** Kod do porównania przy parowaniu: zależy od odcisku, który widzi telefon, i jego losowej liczby, więc podstawiony serwer da inny. */
function code(fp, nonce) {
  const h = crypto.createHash('sha256').update(String(fp).toLowerCase() + ':' + nonce).digest()
  return String(h.readUInt32BE(0) % 1e6).padStart(6, '0')
}
module.exports = { create, fingerprintOf, code }
