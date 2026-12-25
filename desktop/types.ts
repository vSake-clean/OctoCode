export type Config = {
  approve: boolean, show_thinking: boolean, web_thinking: boolean | null,
  max_agents: number, sub_engine: string, planner: string, reviewer: string, review_rounds: number,
  engines: string[], fallback_on: boolean, fallback: string[], fb_retries: number, fb_streak: number,
  vault_on: boolean, vault_path: string, memory_on?: boolean, desktop?: string, desktop_cursor?: boolean,
  mission: { levels: string[], skip: string, tries: number, secs: number, ranked?: boolean }
}
export type Todo = { text: string, status: string }
/** Wyniki silnika na jednym poziomie misji. */
export type Rank = { engine: string, level: string, first: number, fixed: number, failed: number, crashes: number, secs: number | null, score: number | null }
export type Mission = {
  goal: string, status: string, reason: string, done: number, total: number, percent: number, agents: number, max: number, errors: number,
  stages: { name: string, status: string }[], run: string, report: string, report_md?: string, package: string, notes: string[],
  tasks: { id: string, title: string, stage: string, status: string, engine: string, level: string, tries: number, error: string, files: string[], now?: string | null, helpers?: { id: string, engine: string, title: string, status: string }[], shots?: string[], undo?: { back: string[], gone: number, repos?: string[] } | null }[],
  look?: { source: string, pattern: string, shot: string, score: number | null, judge: string, differences: string[], rounds: number, note: string } | null, undone?: string | null, undone_repos?: string[] | null,
  criteria: { text: string, cmd: string, state: string, code: number | null, output: string }[]
}
export type Item = { uid?: number, id?: string, title: string, status: string, engine: string, cwd: string, unseen?: boolean, updated?: number | string }
export type Tool = { id: string, name: string, status: string, input: Record<string, string> | null, output: string }
export type Message = { user: boolean, content: string, reasoning: string, tools: Tool[] }
/** Wynik testu stron. Stany: ok, notab, noinput, limit, silent, partial, busy, error. */
export type ProbeMark = { state: string, ms: number | null, at: number, tip: string }
export type Probe = { note: string, running: boolean, stopping: boolean, rows: { key: string, name: string, now: 'running' | 'queued' | null, card: ProbeMark | null, ask: ProbeMark | null }[] }
export type Command = { name: string, desc: string, args: string, takes_args: boolean }
export type State = {
  uid: number, items: Item[], title: string, cwd: string, recent: string[], model: string, models: string[],
  variants: string[], effort: string, mode: string, agent: string, engine: string,
  engines: { key: string, name: string, tag: string, online?: boolean }[], config: Config, history: string[],
  memory?: { project: boolean, files: { name: string, entries: number, text: string }[] },
  commands: Command[], messages: Message[], tasks: { id: string, parent: string | null, title: string, status: string, engine: string, started: number, ended?: number }[],
  probe?: Probe, todo?: Todo[], mission?: Mission | null, ladder?: [number, string[], [string, string][]?][], ranking?: Rank[],
  waiting: [number, string, string?] | null, running: [number, string][], loop: { runs: number, seconds: number | null, dynamic: boolean } | null,
  attachments: string[], queue: string[], paused: boolean, busy: boolean, loading: boolean, connected: boolean,
  bridgeError?: string, error?: string, usage?: string, status: string, filter?: string, initial?: string, instructions?: string
}
/** Agent, który przed chwilą użył pulpitu: nazwa, działanie, kolor kursora. */
export type Desk = { client: string, act: string, color: [string, string] }
export type Changes = { cwd: string, branch: string, count: number, error?: string, files: { file: string, state: string, plus: number, minus: number, diff: string }[] }
export type PluginAction = { icon?: string, label: string, action: string, value?: unknown, primary?: boolean, plain?: boolean }
export type Field = { key: string, type: 'text' | 'secret' | 'area' | 'number' | 'check' | 'select' | 'engine' | 'hidden', label: string, hint?: string, value?: string | number | boolean, options?: [string, string][], empty?: string, min?: number, max?: number, rows?: number, wide?: boolean }
export type Block =
  | { type: 'note', text: string }
  | { type: 'stats', items: [string, string | number, string?][] }
  | { type: 'bars', title: string, max?: number, columns?: boolean, items: [string, number][] }
  | { type: 'row', actions: PluginAction[] }
  | { type: 'list', id: string, title: string, empty?: string, items: { title: string, text?: string, meta?: string, badge?: { text: string, tone?: string }, actions?: PluginAction[] }[] }
  | { type: 'text', id: string, title: string, text: string, open?: boolean, code?: boolean, plain?: boolean, actions?: PluginAction[] }
  | { type: 'form', id: string, rev?: string | number, title: string, sub?: string, open?: boolean, fields: Field[], actions: PluginAction[] }
  | { type: 'card', id: string, title: string, badge?: { text: string, tone: string }, text?: string, meta?: [string, string | number][], quote?: string, details?: string, actions?: PluginAction[], log?: { time: string, who: string, text: string }[] }
export type PluginInfo = { id: string, name: string, version: string, description: string, author: string, icon: string, category?: string, permissions: string[] }
export type Installed = PluginInfo & { enabled: boolean, running: boolean, error: string, update: string, view: { blocks: Block[] } | null }
export type PluginState = { installed: Installed[], available: PluginInfo[] }
export type Action = (action: string, text?: string, key?: number, config?: Config) => void
/** Sparowany telefon albo przeglądarka. */
export type Phone = { id: string, name: string, added: number, seen: number, web: boolean, online: boolean }
/** Most do telefonu widziany z okna na komputerze. */
export type RemoteView = { on: boolean, running: boolean, port: number, name: string, error: string, discovery: string, fp: string, addresses: string[], nets?: string[], ufw?: boolean, devices: Phone[], pending: { id: string, device: string, code: string, at: number }[] }
/** Zdarzenie rozpoznawania mowy. Po partial i final albo error zawsze przychodzi end. */
export type Heard = { type: 'partial' | 'final' | 'end' | 'error' | 'level', text?: string, level?: number }
/** Mikrofon i głos telefonu. Na komputerze ich nie ma. */
export type Voice = { listen: (lang: string, on: (e: Heard) => void) => void, stop: () => void, cancel: () => void, speak: (text: string, lang: string) => void, hush: () => void, speaking: (on: (speaking: boolean) => void) => void }
declare global {
  interface Window {
    octo: {
      send: (value: unknown) => void, path: (file: File) => string, pick: (directory: boolean) => Promise<string[]>, copy: (text: string) => Promise<boolean>, shot: (file: string) => Promise<string>, open: (url: string) => void, zoom: (factor: number) => void,
      plugin: (op: string, id?: string, name?: string, value?: unknown) => Promise<string>,
      pulpit?: (op: 'setup' | 'stop') => Promise<Record<string, string> | boolean | null>,
      remote?: (op: string, arg?: string) => Promise<string>, voice?: Voice,
      phone?: { name: () => string, link: () => string, watch: (on: (link: string) => void) => () => void, unpair: () => Promise<void> },
      listen: (state: (v: State) => void, diff: (v: Changes) => void, error: (v: string) => void, plugins: (v: PluginState) => void, insert: (v: string) => void, toast: (v: string) => void, desk?: (v: Desk | null) => void, remote?: (v: RemoteView) => void) => void
    }
  }
}
