# OctoCode

**English** · [Polski](README.pl.md) · [Test report in Polish](docs/TESTY.md)

OctoCode connects local OpenCode with seven chats in Firefox. The default interface uses Electron, React and TypeScript. A Rust process handles conversations, files, shell commands and subagents.

![OctoCode with the session history on the left, npm test output in the chat and Git changes to two files on the right](docs/screenshots/chat.png)

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/vSake-clean/OctoCode/main/install.sh | bash
```

**Without compiling:** download the `.deb` or the portable `.tar.gz` from [Releases](https://github.com/vSake-clean/OctoCode/releases/latest). They include Electron and need Debian 13, Ubuntu 24.04 or newer on a 64-bit PC (glibc 2.39). On Ubuntu take the `.deb`: the system blocks the sandbox of unpacked Electron apps, so the portable version asks for one extra command there.

```bash
sudo apt install ./octocode_4.0.0_amd64.deb
```

The `install.sh` command above builds from source instead. The script checks requirements, downloads the source to `~/OctoCode`, builds it and adds a shortcut to the menu and desktop. It does not use sudo. Run it again to update. Set `OCTOCODE_DIR` to choose another folder.

You need Linux with X11 or Wayland, Git, a C compiler, Rust with Cargo and Node.js 20.19+ or 22.12+.

The interface is in English or Polish. It follows your system, and you can change it in **Settings → Appearance → Language**. Some command words, such as `/pamiec`, are still Polish.

Or build and launch it by hand:

```bash
git clone https://github.com/vSake-clean/OctoCode.git && cd OctoCode && ./run.sh
```

## Mission in action

![A mission plans, builds, repairs a failed check and finishes](docs/screenshots/mission.gif)

_A real mission run with mock models in place of real accounts._

## Screenshots

| New task | Settings |
| --- | --- |
| ![New task](docs/screenshots/start.png) | ![Settings](docs/screenshots/settings.png) |
| Mission | Plugins |
| ![Mission](docs/screenshots/mission.png) | ![Plugins](docs/screenshots/plugins.png) |
| Light theme | Octo scenes |
| ![Light theme](docs/screenshots/light.png) | ![Octo scenes](docs/screenshots/octo.png) |

<img src="docs/screenshots/narrow.png" width="370" alt="Narrow window">

_The screenshots show the Polish React interface with the sample project Atlas._

## Getting started

Run `./run.sh` from the project directory. The first run installs npm packages, compiles Rust, checks TypeScript and bundles the renderer with Vite. It reuses existing build outputs on subsequent runs. Use Linux with X11 or Wayland, stable Rust and Cargo, Node.js 20.19+ or 22.12+, npm, Git and system libraries for Electron and egui. A clean install requires access to the registries and Electron downloads.

| Command | Purpose |
| --- | --- |
| `./run.sh` | Build and launch Electron |
| `./run.sh --legacy` | Launch the existing egui interface |
| `./build.sh` | Build both parts without opening a window |
| `./install-desktop.sh` | Add the OctoCode shortcut to the menu and desktop |
| `./paczka.sh` | Build the `.deb` and the portable archive in `dist-paczki/` |
| `./test.sh` | Build, check the extension package and run Rust, Node and React tests |
| `npm run screenshots` | Use a graphical session to capture the sample project as PNGs in `docs/screenshots/` |

Close one version before opening the other. They share conversation files and a bridge port. New profiles start in plan mode with web command approval enabled. Existing profiles keep their saved settings.

## Window

The sidebar lists open tasks and history. The `ds` tag means DeepSeek. Choose a light, dark or system theme in settings. Expand tool rows in the conversation to inspect input and logs. The collapsible right panel compares the working tree with HEAD and includes untracked files. Previews are limited to 60 files and long diffs are truncated. Changes appear in a drawer below 1040 px. The sidebar becomes a drawer below 740 px. Hover over SVG buttons for a description.

## Octo

The octopus has 80 scenes: work, commands, sea, weather, play, space, holidays and moods. Octo stands below the last message and plays scenes back to back while the agent works, starting with one that matches the running command. `git merge` joins branches, `git push` sends packages to the cloud, `npm install` opens a box, and a `commit && push` chain plays in order. Merge conflicts and failed tests have their own scenes. A command waiting for approval triggers nothing. Between tasks it takes longer breaks and follows the calendar. Scenes blend smoothly into each other. Click Octo for a random one. Adjust frequency and all animations in **Ustawienia → Wygląd**.

![Octo scene gallery](docs/screenshots/octo.png)

## Plugins

Use **Pluginy** to install, disable and remove add-ons, either bundled or from your own folder. The first one is **Nadzorca Codex** (Codex Supervisor). DeepSeek reads a chosen Codex session from the ChatGPT app and writes to it until your instructions are met. It steers the session back on topic, resumes after a usage limit resets and can write on a schedule, for example every 300 minutes. After a refusal it sends at most two factual clarifications, then asks you.

The catalogue has 23 plugins for AI, code, work and system tasks, including a change reviewer, model council, task queue, test guard, secret scanner and statistics.

![Plugin list with search and categories](docs/screenshots/plugins.png)

**Kronikarz Obsidian** (Obsidian Chronicler) asks DeepSeek to summarize each finished session, saves the note in your vault and links it from the daily note.

### Phone notifications

The **Powiadomienia na telefon** plugin sends a short message through [ntfy](https://ntfy.sh) or your own Telegram bot when a mission ends or gets stuck, or when a command waits too long for approval. A notification at the end of a longer reply is optional. Nothing is sent until you set up a channel and press **Wyślij próbne** (send test). Messages are generic, such as "Misja skończona" (mission finished), and adding the chat title is a separate switch. A topic on ntfy.sh is public to anyone who knows its name, so keep the long random one. It works only while OctoCode is running. To approve commands from the phone, use the phone app below.

Plugin guides and API: [plugins/README.md](plugins/README.md).

## Phone app

The Android app shows the same OctoCode window on your phone. Everything you do there goes to the computer first and runs there: chats, engines, missions, plugins, command approvals and anything added to the window later. On top of that the phone has a microphone button that turns your speech into text in the message box, and a voice chat where you talk and the reply is read aloud.

**Connect once:**

1. Build the app with `android/build.sh` (Android SDK build-tools and JDK 17 or 21, no Gradle, works offline) and install it with `adb install -r android/build/octocode-telefon.apk`. `./paczka.sh` also puts `octocode-telefon-<version>.apk` in `dist-paczki/` when the SDK is present.
2. On the computer open **Settings → Phone** and turn on **Let phones on this network connect**. It is off by default.
3. Open the app on the phone. It finds the computer on the network, or you type the address shown in settings. Both screens show the same six digit code: click **Allow** on the computer.

After that the app connects on its own, also when the computer gets a new address in the network. The phone and the computer must share a Wi-Fi network or a Tailscale network. Port 8768 must be open for TCP and UDP. `OCTOCODE_PHONE_PORT` changes the port, but then the phone needs the address typed by hand. With ufw, allow your network, for example `sudo ufw allow from 192.168.1.0/24 to any port 8768`. Over USB without Wi-Fi, run `adb reverse tcp:8768 tcp:8768` and type `127.0.0.1:8768` in the app. After pairing it finds the computer on Wi-Fi by itself.

**Voice:**

- **Dictation**: the microphone button next to Send. It keeps listening through pauses until you tap it again.
- **Voice chat**: the sound wave button at the top. Start a new voice chat, where the engine is told its reply will be read aloud and to ask one question when something is unclear, or talk in the current conversation, where the agent can also work on the computer. Replies are read sentence by sentence, code is skipped. **Hands-free** starts listening again after each reply. Tapping the microphone while it speaks interrupts it. A command that needs approval is announced, but you approve it with a tap, never by voice.
- Speech recognition and reading use the phone's own services, usually Google, so your speech goes to that service. Without a microphone or permission, everything else still works.

**Security:** the connection is HTTPS with a certificate the computer creates for itself. The app remembers its SHA-256 fingerprint when pairing and refuses any other, and the code on both screens is derived from that fingerprint, so a device posing as your computer shows a different code. The phone keeps a random key, and the computer stores only its hash. A paired phone can do everything the window can, including running commands, so remove lost phones in **Settings → Phone**. There is no relay over the internet.

**Browser instead of the app** (iPhone or any phone): open `https://<address>:8768` from settings, accept the certificate warning and ask for access. A browser cannot see the certificate, so there is no code to compare: check that the fingerprint shown by the browser starts like the one in settings. Voice works only where the browser supports it.

## Engines

Use the engine chip or `/silnik <name>`. Shortcuts include `/opencode`, `/deepseek`, `/claude`, `/gemini`, `/chatgpt`, `/qwen`, `/zai` and `/kimi`.

### OpenCode

Install the CLI at `~/.opencode/bin/opencode`, add it to PATH or set `OCTOCODE_OPENCODE`. OctoCode uses `opencode run --format json --auto`, selects a model with `-m` and resumes a session with `-s`. OpenCode manages its own permissions and tool timeouts. The `/approve` command applies to shell commands from web chats.

### Firefox

Download `octocode-firefox-1.16.xpi`, signed by Mozilla, from [Releases](https://github.com/vSake-clean/OctoCode/releases/latest). In Firefox open `about:addons`, click the gear, choose Install Add-on From File and select it. Sign in to your chosen services in that profile. For development, load `extension/manifest.json` as a temporary add-on at `about:debugging#/runtime/this-firefox`. See the [extension notes](extension/README.md).

Claude and Gemini use browser tabs. Select the model on the site. Thinking controls are available for DeepSeek, Qwen, Z.ai, ChatGPT and Kimi. DeepSeek, Claude and Gemini support the Continue button near the latest response, up to eight times. Selectors need verification when sites change.

The selected provider receives your messages, files, project instructions and tool results. The nyx agent reads `~/.config/opencode/agents/nyx.md` and includes it in the browser chat. OctoCode omits these instructions from its user message display. Keep secrets out of the file. Use trusted projects and check each service's rules.

Plan displays proposed commands. In build and nyx, use `/approve on` to review each command. Choose Uruchom to run it or Odrzuć to reject it. Pomiń komendę stops the selected process. The 60-second timeout preserves partial output.

If a command still appears incomplete after eight rereads, OctoCode stops the step and skips every command in that reply.

### Site test

Open **Settings → Silniki** or type `/test-stron` to see which sites and OpenCode are ready. **Sprawdź karty** (check tabs) sends nothing: it only shows what the Firefox extension already reports. **Wyślij próbne pytanie** (send a test question) asks each selected engine for one word in a new chat and checks that the whole reply came back. It uses one message from your account limit per engine, so it asks you to confirm first. They run one at a time, each for up to a minute, sites with work in progress are skipped, and you can stop it. The last result, its time and a specific tip, such as where to sign in, stay in the list after a restart.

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

## Mission (`/mission`)

`/mission <what to build>` takes the work from a goal to a checked app. An engine writes the plan, while OctoCode enforces order, file ownership and limits, and runs the check commands itself.

![Mission panel with progress, stages, active agents and a failed attempt passed to a stronger model](docs/screenshots/mission.png)

- **Engine choice**: the weakest engines lay the groundwork, stronger ones take later stages, and the strongest available one reviews and finishes. A task that fails its check moves to an engine one level up. An engine that hits its limit is dropped for that run.
- **Levels** are set in the „Misja” tab. The default split is the authors' choice. Paid models are billed to your account, so list the ones to avoid under „Nie używaj w misji”.
- **Parallel work**: tasks on different files run together, up to the agent limit in settings.
- **Help from other models**: the agent on a task, such as DeepSeek, can ask another model or hand it part of the work on that task's files. Called models appear under the task. Up to 4 rounds of 4 requests, only engines from the mission's list.
- **Match a picture**: attach an image to `/mission`, or use `/mission wzór <file or address> <goal>`. After the build OctoCode captures the application, shows both images to a model that can see and sends the differences to repair, up to 3 rounds.
- **Finish**: a mission is done only when every check command passes. If one was not run, the panel says „Bez pełnego sprawdzenia” (not fully checked).
- **Controls**: Pauza, Raport and Zatrzymaj buttons, or `/mission pauza`, `wznow`, `stop`, `raport`. After you close the app, the mission waits to be resumed. The report is saved in `.octocode/raport-misji.md`.
- **Results**: the same tab shows how your engines really do in missions, per level: passed at once, passed after fixes, failed, crashed, average time and a careful score (the lower bound of the 95% Wilson interval, so a few lucky tries do not give a high one). Only attempts checked by a command count, plus plans, which the program validates. Reviews, tasks without a check and commands you refused do not. The switch „Układaj kolejność według wyników” is off by default. When on, results reorder engines within a level from 5 attempts, and move an engine by one level at most, only on clear evidence (for example 12 of 12, or 1 of 8). Engines you typed in by full name and the skip list always win. The tab says which engine was moved and why. Results stay on your computer in `wyniki.json`.
- **Undo**: before every task that may change files, OctoCode saves a restore point. The arrow button on a task („Wróć do stanu sprzed tego zadania”) or `/mission cofnij <task>` brings back changed and deleted files, removes files created later, and puts that task and everything unfinished at that moment back in the queue. Your own later changes go too, but every undo can be reversed with „Odwróć cofnięcie” or `/mission przywroc`. Restore points live next to the mission state, outside the project: your Git history, index, branches and stash stay untouched, and the folder does not need Git at all. Files ignored by Git, `node_modules`, `target`, `dist`, `.venv`, `.octocode` and separate repositories in subfolders are never touched. Above 200 MB or 20,000 files there is no restore point and the mission goes on with a note. Deleting the chat deletes its restore points.
- **Release**: a mission ends with a finished app on disk and, on request, a `tar.gz` package. Known publishing commands such as `git push` and `npm publish` are blocked. This guards against model mistakes; it is not a sandbox.

Missions do not run in the home directory. In plan mode only the plan is written.

### Screenshots taken by agents

An agent can capture what it builds or a page you point it to: `bin/octo-zdjecie <address | file>`, with `--telefon` (phone size), `--cala` (full page), `--szer`, `--wys` (width, height) and `--czekaj` (wait in ms). Images are saved in `.octocode/zdjecia`, outside Git, and appear in the chat. ChatGPT, Claude, Gemini, Qwen and Kimi receive the image. DeepSeek and Z.ai get a description with dimensions, overflow, console errors and visible text, and can show the image to another model. The tool runs without a window or your cookies, so it cannot see pages behind a login or your desktop. For the desktop, see below.

### Desktop control

Agents can look at your real screen and, if you allow it, click, type, scroll, drag and hold keys, much like OpenAI's Skydive. Turn it on in **Settings → Desktop**: *Nothing* (the default), *Look only* (screenshots and the window list) or *Look and control*.

- **Screenshots** appear in the chat like page shots, and models that see images get them with the next message. `octo-pulpit screenshot` captures the whole screen, `--region X,Y,W,H` zooms into an area at full resolution and `--grid` draws a grid labelled with coordinates. All actions take pixels of the full screenshot, which is scaled to at most 1440 px wide.
- **Mouse**: `click X Y` (`--right`, `--middle`, `--double`, `--triple`, `--with ctrl+shift`), `move`, `drag X1 Y1 X2 Y2`, `down` and `up` to hold a button, `scroll [X Y] up|down|left|right N`.
- **Keyboard**: `type "text"`, Polish letters included (`--paste` goes through the clipboard), `key ctrl+s` or several in a row (`"ctrl+a delete"`), `hold shift --ms 500`, `key-down` and `key-up`.
- **Other**: `windows`, `focus ID`, `clipboard [text]`, `wait MS`, `cursor`, `info`, and `steps '[…]'` for up to 50 actions with one screenshot at the end. `--shot` adds a screenshot after any action.
- **Who is in control**: the agent has its own coloured arrow that glides smoothly to each target. Your pointer jumps there only for the click and returns to where you left it. Claude Code is orange, Codex graphite, Antigravity blue, OpenCode amber, OctoCode agents violet and their subagents light violet. Hover over the arrow to see the name, such as `octocode-agent-deepseek` or `octocode-subagent-deepseek-1`. With the arrow turned off the agent moves your pointer, smoothly. The bar above the conversation shows which agent used the desktop a moment ago. Its Stop button stops the agent and turns control off. KDE and X11 have one real pointer, so a click still needs it for a split second.
- **Safety**: when you move the mouse, the agent's action stops; hovering over its arrow does not count. While OctoCode waits for you to approve a command, no agent can click or type, so none can press Run for itself. Held keys and buttons are released after a minute at the latest. Only a person at a terminal can change the mode with `octo-pulpit on|look|off`. This guards against model mistakes; it is not a sandbox.
- **Privacy**: a screenshot shows everything on the screen, other windows included, and goes to the model's provider.

On X11 the mouse and keyboard use XTest, with no extra programs. On Wayland they go through the RemoteDesktop portal: the system asks once and remembers the answer. KDE takes screenshots with Spectacle and lists windows through KWin. GNOME uses the Screenshot portal. Sway and Hyprland need `grim`, and their portal does not offer control.

**Other agents.** Claude Code, Codex, OpenCode and Antigravity get the same tools from the `octo-pulpit` MCP server and follow the same switch. OctoCode does not need to be running:

```bash
octo-pulpit setup claude
```

Use `codex`, `opencode` or `antigravity` in place of `claude`. Each runs that program's own `mcp add` command, and `--print` only shows it. The `.deb` puts `octo-pulpit` in PATH. From source it lives in `bin/` of the OctoCode folder. **Settings → Desktop** shows the commands with full paths.

The phone app shows the same bar, so you can see from the couch which agent is clicking and stop it with one tap.

_Tested on X11 in Xvfb, in a hidden virtual KWin (the arrow, its flight, focus and the pointer coming back) and against a mock portal. A real KDE consent dialog and GNOME have not been checked yet._

### Task list in the chat

For work with three or more steps the model keeps a task list, shown above the message box. It works with every engine, including in plan mode.

## Project memory

Every project has its own memory in `<working directory>/.octocode/`, so a new conversation on any engine knows where the work stopped.

| file | what it holds |
|---|---|
| `progress.md` | what is left to do |
| `preferences.md` | how you like to work |
| `memory.md` | how the project works, how to run the app and tests |
| `decisions.md` | your decisions and the reasons |
| `known-errors.md` | errors, fixes and failed attempts |
| `architecture.md` | the main parts of the project |

- The agent saves on its own, without asking. The chat then shows a `memory` row with the file name. The folder appears on the first save.
- You can edit the files. The agent only appends to them. In `progress.md` it replaces its own list between the `octo` markers and keeps your lines, at most ticking them off.
- Plan mode saves nothing and subagents only read. The home directory and `/` have no memory.
- Common keys and passwords are cut before saving and before anything goes to the model. An unusual secret can slip through.
- At most about 12 KB of notes goes into the prompt, and one file can hold 64 KB. The notes are read by the model you talk to, including one on a website.
- OctoCode does not change `.gitignore`. To keep the notes out of the repository, add `.octocode/*.md` and `.octocode/kopia-*/`.

`/pamiec` shows the state, `/pamiec wl` and `/pamiec wyl` turn memory on and off, and `/pamiec wyczysc` moves the notes to a backup once you confirm. The same controls are in ⚙ → Pamięć.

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
| `/test-stron`, `/test-stron [wyslij\|stop]` | site test |
| `/plan` `/build` `/nyx` | switch agent (also Tab / Shift+Tab) |
| `/tryb [solo\|plan\|orkiestra]` | work mode |
| `/swarm <goal>`, `/agents [1-50]` | subagent swarm, parallel limit |
| `/fallback [on\|off]` | automatic engine switching |
| `/instrukcje`, `/init` | instruction files, new OCTO.md |
| `/mission <goal>`, `/mission [pauza\|wznow\|stop\|raport]`, `/mission cofnij <task>`, `/mission przywroc` | mission from a goal to a checked app |
| `/pamiec [wl\|wyl\|wyczysc]` | project memory |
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
| Ctrl+P | command palette: sessions, plugins, engines, commands |
| Ctrl+, | settings |
| Ctrl++, Ctrl+-, Ctrl+0 | interface size |

## Files and environment variables

- State (settings, prompt history): `~/.local/share/octocode/state.json`.
- Conversations: `~/.local/share/octocode/chats/` (`OCTOCODE_CHATS_DIR`), older DeepSeek ones: `deepseek/` (`OCTOCODE_DS_DIR`).
- Last site test: `~/.local/share/octocode/site-test.json`.
- Paired phones and the phone certificate: `~/.config/octocode/telefon.json` and `telefon-cert.json`. Files sent from a phone: `~/.local/share/octocode/telefon/`, removed after 7 days.
- Instructions and commands: `~/.config/octocode/` (`OCTOCODE_CONFIG_DIR`).
- `OCTOCODE_PORT` changes the bridge port (default 8767; the extension only knows 8767).
- `OCTOCODE_PHONE_PORT` changes the phone port (default 8768).
- `OCTO_OPEN=<conversation or session id>` opens a conversation at startup, and `OCTO_INPUT='/lo'` fills the input.
