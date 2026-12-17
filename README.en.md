# 🐙 OctoCode

[Polski](README.md) | **English**

A purple octopus: a desktop front-end for **opencode** and browser AI chats
(**DeepSeek, Qwen, Z.ai, ChatGPT, Kimi**), written in **Rust** (egui/eframe).
Laid out like Claude Code desktop: a collapsible sidebar, a top bar, a chat without bubbles,
compact tool rows and a large input box with chips.

![OctoCode](docs/screenshot.png)

## Features

- **6 engines**: `opencode` (CLI, any model) plus DeepSeek, Qwen, Z.ai, ChatGPT and Kimi through a Firefox extension.
- **Several conversations at once**: each one keeps working in the background, shown by a pulsing dot in the sidebar.
- **Message queue**: pressing Enter while the agent works adds the message to a queue.
- **Work modes**: solo, planner → executor (→ reviewer), and an orchestrator with subagents on any engine.
- **Task tree**: who called whom, with status and duration.
- **Automatic model or engine switching** after errors or when the AI gets stuck in a loop.
- **Model knobs**: effort, thinking on/off and budget, shown only when the model supports them.
- **Custom instructions** (`OCTO.md`) and **custom `/` commands** from Markdown files.
- **Obsidian vault**: agents search it for knowledge and create and edit notes.
- `/loop`, attachments, `/compact`, command approval, prompt history.

## Requirements and running

- Rust (cargo), Linux with X11 or Wayland.
- `opencode` (found in `~/.opencode/bin/opencode` or on PATH; override with `OCTOCODE_OPENCODE`).
- For web engines: Firefox with the OctoCode Web Agent extension (see below) and logged-in accounts on the sites.

```bash
./build.sh          # build (release)
./run.sh            # run (builds if needed)
```

`./install-desktop.sh` installs the icon (the mascot from `assets/`), a menu entry and a desktop shortcut.

## Engines

Pick the engine with the `silnik:` chip under the input box or with `/silnik <name>`.

### opencode (CLI)

OctoCode does not use the opencode HTTP API. It drives the CLI:

```
opencode run --format json --auto [-s <session>] [-m <provider/model#variant>] "<message>"
```

The NDJSON stream is rendered live: steps, tools, text, thinking and tokens.
Conversations continue with `-s <id>`, so opencode keeps the history.
The project directory is passed to opencode through `PWD` (opencode reads it from there, not from the process directory).

### Browser chats (DeepSeek, Qwen, Z.ai, ChatGPT, Kimi)

You type in OctoCode; the extension types the message into the site's chat and sends the reply back.
OctoCode listens on `127.0.0.1:8767` and only accepts requests carrying the extension's Origin (instead of a token).

- **build / nyx**: ```bash blocks from the reply run in the working directory and the output goes back to the chat as `[WYNIK]`.
  The loop continues while the agent keeps sending commands, or until Stop.
- **plan**: nothing runs; commands only show up as tool rows.
- A command cut off halfway (unclosed quote, bracket or heredoc, because the page was still writing) is not run: OctoCode asks the tab to read the reply again (up to 8 times). If the command is still incomplete, OctoCode skips all commands in that reply and reports an error. A reply ending with a code block must stay unchanged for 8 s before it counts as finished.
- When the page shows a login dialog after sending (e.g. Kimi under another domain), OctoCode stops right away with an error naming the domain.
- Each command has a 60 s limit; after that it is killed and the chat gets `[TIMEOUT]` with partial output. The `pomin komende` chip kills only the current command.
- The agent prompt goes in the first message and is re-sent after about 40,000 characters (sites trim the start of long chats).
- The first conversation on a site uses the main tab; further ones get their own tabs.
- The extension opens tabs itself, even when no chat tab is open in Firefox. A conversation tab becomes active; subagent tabs open in the background.
- New tabs open on the domain you are logged in on (e.g. `www.kimi.ai` instead of `www.kimi.com`). OctoCode learns it from your open tab or from a successful reply and stores it in `~/.local/share/octocode/sites.json`.
- When a tab cannot find the input box (not logged in, a consent popup), OctoCode says so in the status bar and stops with an error after 2 minutes.
- The `myslenie` chip turns on the site's reasoning mode (e.g. DeepThink) where the site has one.

**Installing the extension** (sources in `extension/`):

```bash
extension/build.sh
firefox-esr extension/octocode-web-agent.xpi
```

Firefox asks whether to install it; confirm. The new version replaces the old "DeepSeek Agent" because it keeps the same ID.
The extension is unsigned, so Firefox needs `xpinstall.signatures.required=false` (ESR/Developer Edition).
Each site's selectors live in their own file, `extension/content/sites/<site>.js`; when a site changes its markup, only that file needs fixing.

> Automating web chats may violate these services' terms. Use at your own risk.

## Conversations, queue, sidebar

- **New chat**: Ctrl+N. Conversations opened in this session are listed under "Otwarte". A pulsing dot means background work; a green dot means a finished reply you have not seen yet.
  The top bar shows "● N w tle" (click it to jump to that conversation).
- Switch by clicking in the sidebar or with Ctrl+PageUp/PageDown. Ctrl+W closes a conversation.
- **Queue**: Enter while the agent works adds the message to the queue. Chips above the input send it right away (interrupting the current reply), edit it or remove it.
  Stop/Esc pauses the queue and the "wznów kolejkę" chip resumes it. `/` commands run immediately and never go to the queue.
- Conversations save themselves to `~/.local/share/octocode/chats/<id>.json`: engine, model, effort, opencode session, web chat URL and task tree.
  Older `deepseek/ds_*.json` files still load. Right-click in the sidebar to rename or delete (the chat on the site stays).
- **Ctrl+B** or the icon in the top bar collapses the sidebar. **Ctrl+K** jumps to session search.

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

The **task tree** ("Zadania" in the sidebar) shows turns, planner, executor, reviewer, subagents and engine switches, with status, engine and time.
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

`/sejf [on|off|path]` toggles the vault or changes its path. The sidebar footer shows "sejf: name".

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
- `OCTO_OPEN=<conversation or session id>` opens a conversation at startup, and `OCTO_INPUT='/lo'` fills the input (screenshots under Xvfb with `WINIT_UNIX_BACKEND=x11`).
