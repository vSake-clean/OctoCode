// Tekst do czytania na głos. Odpowiedź rośnie w trakcie pisania, więc czyszczenie działa znak po znaku
// i początek wyniku się nie zmienia, gdy dochodzi dalsza część: można czytać zdanie po zdaniu.
import { tr } from './lang'

/** Pierwsza wiadomość nowej rozmowy głosowej. Mówi modelowi, że odpowiedź zostanie przeczytana. */
export const VOICE_NOTE = () => tr('[Rozmowa głosowa: Twoja odpowiedź zostanie przeczytana na głos. Mów krótko i naturalnie, bez kodu, tabel i list. Gdy czegoś nie wiesz o zadaniu, zadaj jedno konkretne pytanie.]')

/** Bez bloków kodu, tabel, adresów i znaczników Markdown. */
export function speakable(text: string): string {
  const skipped = ' ' + tr('(pomijam kod)') + ' '
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, skipped)
    .replace(/\[LOOP:[^\]\n]*\]?/g, '')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/^\s{0,3}(?:#{1,6}|>+)\s*/gm, '')
    .replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/gm, '')
    .replace(/\[([^\]\n]*)\]\([^)\s]*\)?/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ' + tr('link') + ' ')
    .replace(/(\w)_(?=\w)/g, '$1 ')
    .replace(/[`*~_[\]]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
}

/** Kolejny kawałek do przeczytania od znaku `from`: do ostatniego końca zdania, a po skończonej odpowiedzi do końca. */
export function chunk(clean: string, from: number, done: boolean): [string, number] {
  if (from >= clean.length) return ['', from]
  const rest = clean.slice(from)
  if (done) return [rest, clean.length]
  let end = -1
  for (const m of rest.matchAll(/[.!?…:;](?=\s)|\n/g)) end = m.index! + m[0].length
  // długi tekst bez kropek czytamy od przecinka, żeby nie czekać do końca odpowiedzi
  if (end < 0 && rest.length > 240) { const comma = rest.lastIndexOf(', ', 240); if (comma > 60) end = comma + 1 }
  return end < 0 ? ['', from] : [rest.slice(0, end), from + end]
}

/** Błąd rozpoznawania mowy dla człowieka. Kody jak w Web Speech API, aplikacja na Androida mapuje swoje na te same. */
export function heardError(code = ''): string {
  if (code === 'no-match' || code === 'no-speech' || code === 'speech-timeout') return tr('Nic nie usłyszałem. Spróbuj jeszcze raz.')
  if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'permission') return tr('Brak dostępu do mikrofonu. Zezwól na niego w ustawieniach telefonu.')
  if (code === 'network') return tr('Rozpoznawanie mowy potrzebuje internetu albo pobranego pakietu języka.')
  if (code === 'busy') return tr('Mikrofon jest zajęty przez inną aplikację.')
  if (code === 'unavailable') return tr('Ten telefon nie ma usługi rozpoznawania mowy. Zainstaluj aplikację Google.')
  return tr('Rozpoznawanie mowy nie zadziałało.')
}
/** Ciche zakończenia, po których dyktowanie po prostu słucha dalej. */
export const quiet = (code = '') => ['no-match', 'no-speech', 'speech-timeout', 'aborted'].includes(code)
/** Dopisuje usłyszany tekst do szkicu ze spacją między nimi. */
export const join = (base: string, heard: string) => !heard.trim() ? base : !base.trim() ? heard.trimStart() : base.replace(/\s*$/, /\n$/.test(base) ? '\n' : ' ') + heard.trim()
export const locale = (lang: string) => lang === 'pl' ? 'pl-PL' : 'en-US'
