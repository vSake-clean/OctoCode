# 🐙 OctoCode

[Polski](README.md) | **English**

A purple octopus - a desktop front-end for **opencode**, written in **Rust** (egui/eframe).
Styled similarly to Claude Code desktop: a sidebar with history, chat with bubbles, an input field.

## Screenshots

![OctoCode](docs/screenshot.png)

## How it works

OctoCode **does not use the opencode HTTP API**. It drives it through CLI commands:

```
opencode run --format json --auto [-s <session>] [-m <model>] "<message>"
```

The NDJSON stream from `opencode` is parsed live (step start, tools,
text, stats) and rendered in the UI. Sessions are continued by
passing `-s <id>`, so the conversation history is kept on the opencode side.

## DeepSeek engine (no API, no token)

Besides opencode you can pick the **deepseek** engine (the `engine:` chip above the input field).
You type in OctoCode, and a Firefox extension types it into the chat.deepseek.com chat
and sends the answer back. OctoCode listens locally on `127.0.0.1:8767` and accepts
only requests with the extension's Origin (instead of a token).

- **nyx / build** - ```bash blocks from the answer are executed in the working directory,
  the output goes back to DeepSeek as `[WYNIK]` (no step limit - it ends when the agent sends no more commands, or on Stop).
- **plan** - nothing is executed; commands DeepSeek wants to run are shown
  as `bash` chips in OctoCode.
- The agent prompt is sent to DeepSeek in the first chat message and when the agent changes.
  The nyx prompt is read from `~/.config/opencode/agents/nyx.md` and is never
  shown in the UI.
- Extension: `~/Projekty/deepseek-agent/extension` (install with `install.sh` there).
  Requires being logged in to chat.deepseek.com; DeepThink mode is best turned off.

## Saved DeepSeek conversations

Every conversation with the DeepSeek engine is saved automatically (after sending a message and after
the answer) in `~/.local/share/octocode/deepseek/ds_<id>.json`: messages, command
chips with output, the agent and the chat URL on chat.deepseek.com.

- It appears in the sidebar with the `ds ·` prefix, together with opencode sessions, only for
  the current working directory. Right click: rename or delete (deletes only the file
  in OctoCode, the chat on the DeepSeek site stays).
- Clicking a conversation opens it and switches the engine to DeepSeek; the next message goes back to
  the same chat on the site (the extension opens the saved URL) and includes the agent prompt
  in case DeepSeek truncated the start of the conversation.
- A conversation without a remembered chat URL (e.g. a save error) continues in a new
  DeepSeek chat - the previous content is then only in OctoCode.
- Helpers: `OCTO_OPEN=ds_<id>` opens a conversation right after start,
  `OCTOCODE_DS_DIR=/path` changes the save directory.

## Prompt history

After sending a prompt, **arrow up** (in an empty field) goes back to previous prompts,
**arrow down** goes to newer ones and finally restores what you were typing. Editing
recalled text ends browsing. The history (last 200) is saved in
`~/.local/share/octocode/state.json`.

## Agent prompt memory in DeepSeek

DeepSeek in the browser truncates the start of a long conversation, so the model can forget
the agent prompt (e.g. nyx) and the command protocol. OctoCode prevents this: it adds a short
reminder to every message, and after about 40,000 characters of chat traffic (also in the middle of
a long series of steps) it sends the whole agent prompt again.

## Never-ending commands and the "skip command" button

Every agent command has a 60 s limit (then it's killed, and DeepSeek gets the partial
output with a `[TIMEOUT]` marker). Output is visible live in the `bash` chip. The
`skip command` chip (above the input field) kills only the current command, without interrupting
the whole answer. The agent is instructed to run servers and loops in the background
(`nohup ... > log 2>&1 &`).

## "/" commands and suggestions

Type `/` in the message field and a list of commands appears above it (filtered as you
type). Up/down arrows select, **Tab** or **Enter** confirm (commands with
arguments only fill in the field), clicking works too, **Esc** closes the list.

| command | action |
|---|---|
| `/loop [30s\|5m\|1h] <prompt>` | recurring loop (see below) |
| `/loop stop` | stop the loop |
| `/new` | new chat |
| `/plan` `/build` `/nyx` | switch agent |
| `/deepseek` `/opencode` | switch engine |
| `/cwd <dir>` | change working directory (`~/` works) |
| `/stop` | interrupt the current answer |

A message starting with a path (`/home/x ...`) goes to the model as normal text.

## Loops (/loop, like in Claude Code)

- `/loop 5m <prompt>` - repeats the prompt every 5 minutes (units: `s`, `m`, `h`, min. 10 s)
- `/loop <prompt>` - dynamic mode: the agent picks the interval itself by ending its answer with the line
  `[LOOP: 5m]` (clamped to 1 min - 1 h; default 20 min) or `[LOOP: stop]`
- `/loop stop` - stops, `/loop` - shows status
- Runs happen in the current conversation and don't overlap (the next one starts only after
  the previous ends). The `loop #N · in m:ss` chip above the input field stops the loop on click.
- The loop is uninterruptible: an error in a single run doesn't end it (retry after
  a pause), and the agent's step series has no limit. Only a deliberate action ends it:
  Stop/Esc, `/loop stop`, clicking the loop chip, a new chat, `[LOOP: stop]` from the agent or
  closing the app.

## Desktop shortcut and icon

`./install-desktop.sh` installs the icon (mascot, `assets/`), an app menu entry
and an `OctoCode.desktop` shortcut on the desktop. The shortcut runs `run.sh`.

## Requirements

- Rust (cargo)
- installed `opencode` (detected in `~/.opencode/bin/opencode` or in PATH)
- Linux + GTK/X11 or Wayland (egui)

## Running

```bash
./build.sh          # build (release)
./run.sh            # run (builds if needed)
```

## Settings (⚙)

- **Model** - `provider/model`, e.g. `opencode/big-pickle`. Empty = default model.
- **Working directory** - where opencode sees files and runs tools.

State (sessions, model, directory) is saved in `~/.local/share/octocode/state.json`.

## Shortcuts

- **Enter** - send, **Shift+Enter** - new line
- **Ctrl+N** - new chat

## Extras

- `OCTO_OPEN=ses_...` opens a specific session right after start (useful for previews).
- `OCTO_INPUT='/lo'` fills the input field and forces focus (for screenshots, e.g. under Xvfb with `WINIT_UNIX_BACKEND=x11`).

## More commands

- `/compact` - DeepSeek summarizes the conversation (without running commands), and the next message opens a new chat with that summary.
- `/approve [on|off]` - build/nyx show the command and wait for the "run" / "reject" buttons (DeepSeek).
- `/rename <name>`, `/export [file.md]`, `/search <text>`, `/clear`.
- Changing the engine (menu or `/deepseek`, `/opencode`) always starts a new chat.

## Attachments and subagents

- Drag a file onto the window or `/attach <file>`: text files (up to 200 KB) go into the prompt, images/PDF/Office (up to 8 MB) are uploaded by the extension to the DeepSeek chat. The chip above the input field removes the attachment.
- Subagents (DeepSeek): the main agent writes a ```subagent block with a self-contained task. Each subagent gets a new DeepSeek tab (opened in the background, max. 3 in parallel), works like the agent of the current mode, and its summary returns to the main agent as [WYNIK SUBAGENTA]. Progress is a "subagent" chip (click = command log). There can be up to 50 subagents at once (`/agents <1-50>`, default 5): tasks over the limit wait in a queue, and tabs over 3 are closed when finished. `/swarm <goal>` tells the agent to split the project into roles (research, code, tests) and delegate them in parallel. With `/approve`, subagent commands wait for the same "run / reject" buttons. A subagent doesn't delegate further. The plan agent only shows the tasks.
