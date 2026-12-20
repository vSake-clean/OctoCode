export type Config = {
  approve: boolean, show_thinking: boolean, web_thinking: boolean | null,
  max_agents: number, sub_engine: string, planner: string, reviewer: string, review_rounds: number,
  engines: string[], fallback_on: boolean, fallback: string[], fb_retries: number, fb_streak: number,
  vault_on: boolean, vault_path: string
}
export type Item = { uid?: number, id?: string, title: string, status: string, engine: string, cwd: string, unseen?: boolean }
export type Tool = { id: string, name: string, status: string, input: Record<string, string> | null, output: string }
export type Message = { user: boolean, content: string, reasoning: string, tools: Tool[] }
export type Command = { name: string, desc: string, args: string, takes_args: boolean }
export type State = {
  uid: number, items: Item[], title: string, cwd: string, recent: string[], model: string, models: string[],
  variants: string[], effort: string, mode: string, agent: string, engine: string,
  engines: { key: string, name: string, tag: string, online?: boolean }[], config: Config, history: string[],
  commands: Command[], messages: Message[], tasks: { id: string, parent: string | null, title: string, status: string, engine: string, started: number, ended?: number }[],
  waiting: [number, string] | null, running: [number, string][], loop: { runs: number, seconds: number | null, dynamic: boolean } | null,
  attachments: string[], queue: string[], paused: boolean, busy: boolean, loading: boolean, connected: boolean,
  bridgeError?: string, error?: string, usage?: string, status: string, filter?: string, initial?: string, instructions?: string
}
export type Changes = { cwd: string, branch: string, count: number, error?: string, files: { file: string, state: string, plus: number, minus: number, diff: string }[] }
export type Action = (action: string, text?: string, key?: number, config?: Config) => void
declare global {
  interface Window {
    octo: {
      send: (value: unknown) => void, path: (file: File) => string, pick: (directory: boolean) => Promise<string[]>, copy: (text: string) => Promise<boolean>,
      listen: (state: (v: State) => void, diff: (v: Changes) => void, error: (v: string) => void) => void
    }
  }
}
