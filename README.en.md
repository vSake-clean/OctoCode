# OctoCode 3 for Linux

[Polski](README.md) · **English** · [Test report in Polish](docs/TESTY.md)

OctoCode connects local OpenCode with seven chats in Firefox. The default interface uses Electron, React and TypeScript. A Rust process handles conversations, files, shell commands and subagents.

![OctoCode with the session history on the left, npm test output in the chat and Git changes to two files on the right](docs/screenshots/chat.png)

<details>
<summary><strong>More screenshots</strong> · New task, settings and narrow window</summary>

### New task

Start with a plan, switch to coding or attach files to the conversation.

![New task screen with Octo and shortcuts for planning, coding and adding files](docs/screenshots/start.png)

### Settings

Choose the project directory and OpenCode model. You can also require confirmation before running commands from browser chats.

![Settings for the working directory, model, command approval and agents](docs/screenshots/settings.png)

### Narrow window

The side panels collapse to give the conversation the full window width. Type `/lo` to see commands for starting and stopping a loop.

<img src="docs/screenshots/narrow.png" width="370" alt="Narrow chat view with /loop and /loop stop suggestions">

</details>

_The screenshots show the Polish React interface with the sample project Atlas._

## Getting started

Run `./run.sh` from the project directory. The first run installs npm packages, compiles Rust, checks TypeScript and bundles the renderer with Vite. It reuses existing build outputs on subsequent runs. Use Linux with X11 or Wayland, stable Rust and Cargo, Node.js 20.19+ or 22.12+, npm, Git and system libraries for Electron and egui. A clean install requires access to the registries and Electron downloads.

| Command | Purpose |
| --- | --- |
| `./run.sh` | Build and launch Electron |
| `./run.sh --legacy` | Launch the existing egui interface |
| `./build.sh` | Build both parts without opening a window |
| `./install-desktop.sh` | Add a separate OctoCode Electron menu and desktop shortcut |
| `./test.sh` | Build, check the extension package and run Rust, Node and React tests |
| `npm run screenshots` | Use a graphical session to capture the sample project as PNGs in `docs/` |

Close one version before opening the other. They share conversation files and a bridge port. New profiles start in plan mode with web command approval enabled. Existing profiles keep their saved settings.

## Window

The sidebar lists open tasks and history. The `ds ·` prefix means DeepSeek. Sessions in the active directory share its Git change count. Expand tool rows in the conversation to inspect input and logs. The collapsible right panel compares the working tree with HEAD and includes untracked files. Previews are limited to 60 files and long diffs are truncated. Changes appear in a drawer below 1040 px. The sidebar becomes a drawer below 740 px. Hover over SVG buttons for a description.

## Engines

Use the engine chip or `/silnik <name>`. Shortcuts include `/opencode`, `/deepseek`, `/claude`, `/gemini`, `/chatgpt`, `/qwen`, `/zai` and `/kimi`.

### OpenCode

Install the CLI at `~/.opencode/bin/opencode`, add it to PATH or set `OCTOCODE_OPENCODE`. OctoCode uses `opencode run --format json --auto`, selects a model with `-m` and resumes a session with `-s`. OpenCode manages its own permissions and tool timeouts. The `/approve` command applies to shell commands from web chats.

### Firefox

Open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on and select `extension/manifest.json`. Sign in to your chosen services in that profile. Reload temporary extensions after restarting Firefox. Run `extension/build.sh` to package the unsigned XPI. See the [extension notes](extension/README.md).

Claude and Gemini use browser tabs. Select the model on the site. Thinking controls are available for DeepSeek, Qwen, Z.ai, ChatGPT and Kimi. DeepSeek, Claude and Gemini support the Continue button near the latest response, up to eight times. Selectors need verification when sites change.

The selected provider receives your messages, files, project instructions and tool results. The nyx agent reads `~/.config/opencode/agents/nyx.md` and includes it in the browser chat. OctoCode omits these instructions from its user message display. Keep secrets out of the file. Use trusted projects and check each service's rules.

Plan displays proposed commands. In build and nyx, use `/approve on` to review each command. Choose Uruchom to run it or Odrzuć to reject it. Pomiń komendę stops the selected process. The 60-second timeout preserves partial output.

If a command still appears incomplete after eight rereads, OctoCode stops the step and skips every command in that reply.

## Conversations

Ctrl+N starts a task. Enter queues messages during a response. Edit, remove or send a queued item immediately. Esc stops the current run and pauses the queue. Use the pencil or `/rename <name>` to rename a conversation. The trash button asks for confirmation before removing the local record. For CLI-only sessions it deletes the session in OpenCode. The chat on the website remains available.

## Work modes and subagents

Pick a mode with the `tryb:` chip or `/tryb [solo|plan|orkiestra]`. Engines for each role are set in ⚙ → Orkiestracja.

- **solo**: one engine, as usual. The agent can still hand work to subagents.
- **planner → executor (→ reviewer)**: the planner (plan agent) writes a plan, the executor (build agent) carries it out, and an optional reviewer checks the result and sends fixes back (up to N rounds).
- **orchestrator**: gets the list of enabled engines and what each is good at, splits the goal into tasks and delegates them.

Any engine can delegate to any other:

````
```subagent qwen
Research topic A and give 2 facts.
```
```subagent opencode/big-pickle#high
Write tests for src/web.rs.
```
```ask chatgpt
Is this function name readable?
```
````

- ```subagent [engine]: a self-contained task with tools. Without an engine the default subagent engine is used. The result comes back as `[WYNIK SUBAGENTA]`.
- ```ask <engine>: a quick second opinion, without running commands. The answer comes back as `[ODPOWIEDZ <engine>]`.
- Web subagents get their own tabs (opened in the background). Up to `/agents <1-50>` subagents run at once (default 5); the rest wait.
- For opencode, OctoCode checks the final text of the turn, runs the blocks and sends the report as the next message in the same session.
- `/swarm <goal>` tells the agent to split the project into roles and delegate them in parallel.

The **task tree** ("Zadania" above the composer) shows turns, planner, executor, reviewer, subagents and engine switches, with status, engine and time.
Clicking a node scrolls the chat to the matching row and expands it. The tree is saved with the conversation.

## Automatic model or engine switching

In ⚙ → Zmiana silnika po błędach you set a fallback chain (e.g. `opencode/big-pickle` → `opencode/deepseek-v4.1-flash-free` → `qwen`) and thresholds:

- **engine error** (free-model limit, 429, no access, unknown model, missing extension): switch to the next engine right away.
  Transient errors (timeout, dropped connection) are first retried R times (default 2).
- **AI stuck in a loop**: X failed tools in a row (default 5), or the same command with the same error 3 times.
  The current reply is stopped and the next engine gets `[PRZEKAZANIE OD OCTOCODE]` with the task and the latest errors.

An opencode → opencode switch stays in the same session (`-s`) with a new `-m`. Switching to a different kind of engine carries over a summary of the conversation.
The chat shows a `fallback -> engine` row (expand it to see the reason) and the tree gets a switch node. Turn it off with `/fallback off` or in settings.

## Custom instructions and commands

**Instructions** (like CLAUDE.md):

- global: `~/.config/octocode/OCTO.md` (editor in ⚙ → Instrukcje),
- project: `<working directory>/OCTO.md`,
- for web engines also `AGENTS.md` and `CLAUDE.md` from the working directory (opencode reads those itself).

They go into every agent's prompt, subagents included. `/instrukcje` lists the active files and `/init` asks the agent to write an `OCTO.md` for the project.

**Custom commands**: `*.md` files in `<dir>/.octocode/commands/`, `~/.config/octocode/commands/` and (read-only) `~/.config/opencode/commands/`.
The file name is the command name; commands show up in the `/` list next to the built-in ones.

```markdown
---
description: note in the vault
engine: qwen        # optional: engine for this command
agent: build        # optional
mode: solo          # optional
---
Create a note about: $ARGUMENTS
```

The body supports `$ARGUMENTS` and `$1`…`$9`. If it has none of them, the arguments are appended at the end. `/komendy` shows the directories and the list.

## Obsidian vault

When the vault is on (default `~/Projekty/Obsidian`), every agent gets rules for working with it:

- before answering questions about the user's knowledge, search the vault (`grep -ril`, `find`);
- new notes get YAML frontmatter (`tags`, `created`), `[[wikilinks]]` and `#tags`;
- edits add to a note instead of overwriting it;
- leave `.obsidian/` alone and never delete notes without asking.

`/sejf [on|off|path]` toggles the vault or changes its path. Vault settings are under Instrukcje i Obsidian.

## Model knobs (opencode)

Chips under the input appear only when the model supports them (data from `~/.cache/opencode/models.json`):
**effort**, **thinking on/off** and **budget**. The setting is passed as a variant, `-m provider/model#variant`.
If opencode rejects the variant, OctoCode drops it and sends the message again without it.
The status bar shows tokens, session cost and context usage.

## `/` commands

Type `/` and a list appears above the input (filtered as you type). Arrows select, Tab or Enter confirm, Esc closes.

| command | action |
|---|---|
| `/new` | new chat (Ctrl+N) |
| `/silnik <name>`, `/opencode`, `/deepseek` | switch engine |
| `/plan` `/build` `/nyx` | switch agent (also Tab / Shift+Tab) |
| `/tryb [solo\|plan\|orkiestra]` | work mode |
| `/swarm <goal>`, `/agents [1-50]` | subagent swarm, parallel limit |
| `/fallback [on\|off]` | automatic engine switching |
| `/instrukcje`, `/init` | instruction files, new OCTO.md |
| `/komendy` | custom commands |
| `/sejf [on\|off\|path]` | Obsidian vault |
| `/loop [30s\|5m\|1h] <prompt>`, `/loop stop` | repeating loop |
| `/compact` | summarize and continue in a new chat (web) |
| `/approve [on\|off]` | every command waits for "run / reject" (web) |
| `/attach <file>` | attachment (or drag a file into the window) |
| `/cwd <dir>` | working directory |
| `/rename`, `/export [file.md]`, `/search <text>`, `/clear`, `/stop` | conversation |

A message that starts with a path (`/home/x ...`) goes to the model as plain text.

## Loops (`/loop`)

- `/loop 5m <prompt>` repeats the prompt every 5 minutes (units `s`, `m`, `h`, minimum 10 s).
- `/loop <prompt>` is dynamic mode: the agent picks the delay by ending its reply with `[LOOP: 5m]` (1 min to 1 h, default 20 min) or `[LOOP: stop]`.
- Runs never overlap, and one failed run does not end the loop. Stop/Esc, `/loop stop`, clicking the loop chip or `[LOOP: stop]` end it.
- The message queue goes before the next loop run.

## Attachments

Drag a file into the window or use `/attach <file>`. Text files up to 200 KB go into the prompt.
Images, PDFs and Office files up to 8 MB are uploaded to the site's chat by the extension.

## Shortcuts

| shortcut | action |
|---|---|
| Enter / Shift+Enter | send (or queue) / new line |
| Esc | stop the reply |
| Tab / Shift+Tab | next / previous agent |
| ↑ / ↓ in an empty input | prompt history (last 200) |
| Ctrl+N, Ctrl+W | new chat, close conversation |
| Ctrl+PageUp / PageDown | previous / next conversation |
| Ctrl+B | collapse / show the sidebar |
| Ctrl+K | search sessions |

## Files and environment variables

- State (settings, prompt history): `~/.local/share/octocode/state.json`.
- Conversations: `~/.local/share/octocode/chats/` (`OCTOCODE_CHATS_DIR`), older DeepSeek ones: `deepseek/` (`OCTOCODE_DS_DIR`).
- Instructions and commands: `~/.config/octocode/` (`OCTOCODE_CONFIG_DIR`).
- `OCTOCODE_PORT` changes the bridge port (default 8767; the extension only knows 8767).
- `OCTO_OPEN=<conversation or session id>` opens a conversation at startup, and `OCTO_INPUT='/lo'` fills the input.
