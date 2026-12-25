import { useEffect, useState } from 'react'
import { Button, Icon } from './widgets'
import { Opt, Opts } from './settings'
import type { RemoteView } from './types'
import { lang, tr } from './lang'
import './phone.css'

const when = (t: number) => t ? new Date(t).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) : '–'
const spaced = (code: string) => code.slice(0, 3) + ' ' + code.slice(3)
const run = (op: string, arg?: string) => window.octo.remote?.(op, arg)

/** Prośba o parowanie. Wisi nad całym oknem, bo telefon czeka na odpowiedź najwyżej dwie minuty. */
export function PairRequests({ remote }: { remote?: RemoteView }) {
  const p = remote?.pending[0]
  if (!p) return null
  return <section className="pairing" role="alertdialog" aria-label={tr('Telefon chce się połączyć')}>
    <header><Icon name="Smartphone" size={20} /><b className="ell">{tr('Telefon chce się połączyć')}</b></header>
    <p><b>{p.device}</b></p>
    {p.code ? <><small>{tr('Zezwól tylko wtedy, gdy telefon pokazuje ten sam kod:')}</small><strong className="code">{spaced(p.code)}</strong></>
      : <small>{tr('Prośba ze zwykłej przeglądarki, bez kodu. Zezwól tylko wtedy, gdy to Ty ją wysłałeś.')}</small>}
    <small>{tr('Telefon będzie mógł robić to samo co to okno, także uruchamiać komendy na tym komputerze.')}</small>
    <div className="row"><Button icon="X" cls="edge" tip={tr('Odrzuć prośbę telefonu')} click={() => run('deny', p.id)}>{tr('Odrzuć')}</Button>
      <Button icon="Check" cls="primary" tip={tr('Zezwól temu telefonowi')} click={() => run('allow', p.id)}>{tr('Zezwól')}</Button></div>
  </section>
}

/** Zapora i kabel: dwie najczęstsze przyczyny, dla których telefon nie widzi komputera. */
function Blocked({ remote }: { remote: RemoteView }) {
  const port = remote.port, line = (cmd: string) => <span className="row"><code className="ell">{cmd}</code>
    <Button icon="Copy" cls="edge" tip={tr('Kopiuj polecenie')} click={() => void window.octo.copy(cmd)} /></span>
  return <>
    {remote.ufw && <Opt wide group name={tr('Zapora ufw jest włączona')} hint={tr('Domyślnie odrzuca telefon w sieci Wi-Fi, także wyszukiwanie. Pozwól swojej sieci na ten port, raz, w terminalu:')}>
      {(remote.nets?.length ? remote.nets : ['192.168.1.0/24']).map(n => <div key={n}>{line(`sudo ufw allow from ${n} to any port ${port}`)}</div>)}</Opt>}
    <Opt wide group name={tr('Przez kabel USB')} hint={tr('Bez Wi-Fi i bez zmian w zaporze: telefon z debugowaniem USB, potem w aplikacji Wpisz adres ręcznie i 127.0.0.1:') + port}>
      {line(`adb reverse tcp:${port} tcp:${port}`)}</Opt>
  </>
}

/** Zakładka Telefon. Na komputerze włącza most i pokazuje sparowane telefony, na telefonie pokazuje połączenie. */
export function PhonePane({ remote }: { remote?: RemoteView }) {
  const phone = window.octo.phone, [link, setLink] = useState(phone?.link() || ''), [sure, ask] = useState('')
  useEffect(() => phone?.watch(setLink), [])
  if (phone) return <Opts title={tr('To urządzenie')}>
    <p className="phone-state"><span className={'dot ' + (link === 'online' ? 'running' : 'error')} />{link === 'online' ? tr(`Połączono z komputerem ${phone.name()}`) : tr('Brak połączenia z komputerem. Łączę ponownie…')}</p>
    <p>{tr('Wszystko, co tu robisz, wykonuje komputer. Mikrofon i głos działają na telefonie.')}</p>
    <Button icon="LogOut" cls={'edge' + (sure ? ' error' : '')} tip={tr('Zapomnij ten komputer na telefonie')} click={() => { if (sure) void phone.unpair(); else ask('me') }}>{sure ? tr('Na pewno? Trzeba będzie sparować od nowa') : tr('Rozłącz ten telefon')}</Button>
  </Opts>
  if (!remote) return <p>{tr('Wczytuję…')}</p>
  return <>
    <Opts title={tr('Dostęp z telefonu')} now>
      <Opt cls="check" name={tr('Pozwól łączyć się telefonom w tej sieci')} hint={tr('Telefon dostaje to samo okno co tutaj, a każdą akcję wykonuje ten komputer. Nowy telefon trzeba raz zatwierdzić tutaj.')}>
        <span className="switch"><input type="checkbox" role="switch" checked={remote.on} onChange={e => void run(e.target.checked ? 'on' : 'off')} /><span /></span></Opt>
      {remote.error && <p className="problem"><Icon name="CircleAlert" />{tr(remote.error)}</p>}
      {remote.running && <div className="phone-where">
        <Opt group name={tr('Adres komputera')} hint={tr('Telefon zwykle znajdzie go sam. Wpisz go ręcznie, gdy sieć blokuje wyszukiwanie.')}><span className="addresses">{remote.addresses.length ? remote.addresses.map(a => <code key={a}>{a}:{remote.port}</code>) : <small>{tr('Brak sieci')}</small>}</span></Opt>
        <Opt group name={tr('Odcisk certyfikatu')} hint={tr('Połączenie jest szyfrowane. Telefon zapamiętuje ten odcisk przy parowaniu.')}><code className="fp">{remote.fp.slice(0, 32).match(/.{4}/g)?.join(' ')}</code></Opt>
        {remote.discovery && <p className="problem"><Icon name="CircleAlert" />{tr('Wyszukiwanie w sieci nie działa: ') + remote.discovery}</p>}
      </div>}
      {remote.running && <Blocked remote={remote} />}
    </Opts>
    <Opts title={tr('Sparowane telefony')} hint={remote.devices.length ? '' : tr('Jeszcze żadnego. Prośba z telefonu pojawi się tutaj i na środku okna.')}>
      {remote.devices.map(d => <div key={d.id} className="device">
        <Icon name={d.web ? 'Globe' : 'Smartphone'} size={18} />
        <span className="label"><b className="ell">{d.name}</b><small>{d.online ? tr('połączony teraz') : tr('ostatnio: ') + when(d.seen)} · {tr('dodany: ') + when(d.added)}</small></span>
        {d.online && <span className="dot running" title={tr('połączony teraz')} />}
        <Button icon="Trash2" cls={'edge' + (sure === d.id ? ' error' : '')} tip={tr('Usuń dostęp tego telefonu')} click={() => { if (sure === d.id) { void run('forget', d.id); ask('') } else ask(d.id) }}>{sure === d.id ? tr('Na pewno?') : tr('Usuń')}</Button>
      </div>)}
    </Opts>
    <Opts title={tr('Jak połączyć telefon')}>
      <ol className="phone-steps">
        <li>{tr('Zainstaluj aplikację OctoCode na Androidzie: plik octocode-telefon.apk z wydania na GitHubie albo zbudowany przez android/build.sh.')}</li>
        <li>{tr('Włącz dostęp powyżej. Telefon musi być w tej samej sieci Wi-Fi albo w tej samej sieci Tailscale.')}</li>
        <li>{tr('Otwórz aplikację, wybierz ten komputer i kliknij tutaj Zezwól, gdy oba ekrany pokazują ten sam kod.')}</li>
      </ol>
      <p>{tr('iPhone albo inny telefon: otwórz w przeglądarce adres z https:// i portem, zaakceptuj ostrzeżenie o certyfikacie i poproś o dostęp. Głos działa wtedy tylko tam, gdzie przeglądarka go obsługuje.')}</p>
      <p>{tr('Gdy telefon nie widzi komputera, sprawdź zaporę: potrzebny jest port TCP i UDP ') + remote.port + '.'}</p>
    </Opts>
  </>
}
