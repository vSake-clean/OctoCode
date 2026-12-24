# OctoCode plugins

**English** · [Polski](README.pl.md)

A plugin is a folder with a `plugin.json` file and a CommonJS module. Install it in OctoCode through **Plugins → Pick a folder**. The copy goes to `~/.config/octocode/plugins/<id>/` and its data to `~/.config/octocode/plugin-data/<id>.json`.

A plugin runs in a separate Node process with your permissions. This is not a sandbox: the `permissions` list tells the user what the plugin declares, and without a declaration OctoCode blocks only `ask`, `notify`, `project` and `chat`. Install code you trust.

## Catalog

| Plugin | Section | What it does |
| --- | --- | --- |
| **Task queue** | AI | Drop in a list of tasks. OctoCode does them one by one in separate chats and tells you when it is done. |
| **Obsidian chronicler** | AI | DeepSeek reads finished sessions and writes Obsidian notes: what was built, what was decided and what is left to do. |
| **Codex supervisor** | AI | DeepSeek watches a chosen Codex session in the ChatGPT app: it steers it to the goal, brings it back on topic and resumes after the limit resets. |
| **Prompt library** | AI | Templates with fields to fill in, inserted into the message box with one click. |
| **Model council** | AI | One question to several models at once. A judge compares the answers, shows the differences and gives a verdict. |
| **Limit guard** | AI | Shows Codex limit usage and reset time, and tells you when you can work again. |
| **Changelog** | Code | Turns the Git history since the last release into a readable changelog. |
| **TODO hunter** | Code | Collects every TODO, FIXME and HACK in the project. Send any of them to the chat with one click. |
| **Commit writer** | Code | Writes a commit message from staged changes. Edit it and commit without leaving OctoCode. |
| **Change reviewer** | Code | A second model reads the project's changes and lists bugs, worst first. On demand or after each commit. |
| **Secret scanner** | Code | Looks for API keys, tokens and passwords before they reach a commit. Never shows the value it found. |
| **Test guard** | Code | Watches the project, runs tests after each change and speaks up only when something breaks or gets fixed. |
| **Dependencies** | Code | Checks which npm and Cargo packages in the project have newer versions. |
| **Project notepad** | Work | A separate note page for each project. It changes with the folder. |
| **Pomodoro** | Work | A work and break timer that counts finished rounds. |
| **Phone notifications** | Work | Tells you through ntfy or a Telegram bot when a mission ends or gets stuck, or a command waits for approval. |
| **Statistics** | Work | How much you talk to AI: sessions by day, tool, engine and project. |
| **Session search** | Work | Searches the text of all saved OctoCode, Codex and Claude Code chats at once. |
| **Translator and proofreader** | Work | Translates, corrects, shortens and simplifies text with the model you pick. |
| **Chat backup** | System | A daily backup of OctoCode chats and settings in one archive, with a limit on old copies. |
| **System monitor** | System | Live CPU, memory, disk and temperature. Warns when disk space or RAM runs low. |
| **Disk cleanup** | System | Finds node_modules, target and other heavy build folders. Shows size and age, deletes nothing. |
| **Local servers** | System | Shows what is listening on this computer's ports and whether the network can see it. |

Plugins that use a model send it text only after you press a button. You turn on the exceptions yourself: the chronicler once started, the supervisor once started, and the change reviewer when set to check every commit. Disk cleanup deletes nothing, and Chat backup removes only its own old archives.

## plugin.json

```json
{ "api": 1, "id": "my-plugin", "name": "My plugin", "version": "1.0.0", "description": "What it does",
  "icon": "Plug", "main": "main.cjs", "permissions": ["ask"] }
```

`id` uses lowercase letters, digits and hyphens. Available permissions: `ask`, `project`, `chat`, `sessions`, `system`, `codex`, `notify`, `files`, `network`. The `category` field sets the section in the list. Icon names are in [icons.json](../desktop/icons.json).

## Module

```js
exports.activate = ctx => {
  const show = text => ctx.view({ blocks: [
    { type: 'form', id: 'f', title: 'Question', open: true,
      fields: [{ key: 'q', type: 'area', label: 'Text' }, { key: 'engine', type: 'engine', label: 'Engine', value: 'deepseek' }],
      actions: [{ label: 'Ask', icon: 'Send', action: 'ask', primary: true }] },
    { type: 'note', text }
  ] })
  show('')
  return { async action(name, value) { if (name === 'ask') show(await ctx.ask(value.engine, value.q)) } }
}
```

| `ctx` | What it does |
| --- | --- |
| `data`, `save()` | An object kept between runs |
| `view({ blocks })` | Describes the view: `form`, `card`, `note`, `stats`, `bars`, `row`, `list` and `text` blocks. Field and block types are in [types.ts](../desktop/types.ts) |
| `ask(engine, text, signal?)` | A text reply from `deepseek`, `claude`… or from an OpenCode model given as `provider/model`. Commands in the reply are not run |
| `project`, `onProject(fn)` | The folder, the current chat and the state of open chats. A chat with a mission has `mission: { status, created, ended, stuck }`, where `stuck` means it stopped by itself and needs you. A chat waiting for approval has `ask`: the key of the request, without the command itself. Needs `project` |
| `insert(text)`, `copy(text)`, `task(text)` | Inserts into the message box, copies, or assigns a task in a new chat. Needs `chat` |
| `every(ms, fn)` | Repeats without overlapping runs. Returns a handle for `clearInterval` |
| `notify(title, body)` | A notification, shown when the OctoCode window is not active |

`require('octocode')` gives you shared tools: `sources` and `read` (saved sessions), `redact` (removes secrets), `exec`, `git`, `number`, `expand`, `tilde`, `clock`, `size`.

An exception thrown in `action` appears above the view. The interface draws only the blocks it knows and treats all content as text. Take passwords and tokens from a field of type `secret`: it has no value, and `empty` is its hint, e.g. “saved”.

## Codex supervisor

The engine you pick (DeepSeek in Firefox by default) reads the latest turns of a Codex session in the ChatGPT app and decides what to write next. The message reaches the session through `codex queue`, so the plugin does not click on the screen or use the clipboard.

1. Start the ChatGPT app and open a Codex session that already has at least one turn.
2. Connect DeepSeek: Firefox with the [extension](../extension/README.md) and a signed-in account. You can also pick an OpenCode model.
3. In **Plugins → Codex supervisor** choose a session, type your instructions and press **Start supervision**.

| Situation | What happens |
| --- | --- |
| Work is going well | “Steer to the goal” mode sends the next step. “Only keep it on topic” mode stays silent |
| Off topic | A message saying what to drop and what to return to. The check happens after the turn ends |
| Usage limit | Waits until the reset time given by Codex, adds a minute and asks it to finish |
| Interval, e.g. 300 minutes | Writes the next step from your instructions after each interval |
| Refusal | At most two factual explanations based on your instructions and the facts, asking which part is the problem. Then a pause and a notification. “Resume” resets the counter |
| Turn interrupted in ChatGPT, password, payment, irreversible decision | A pause and a notification |

Supervision stops after the number of messages you set, and when the supervisor is about to send the same thing twice. OctoCode must be running. Parts of the session, including the ends of command output, go to the supervisor you picked. Codex carries out the messages with the permissions set in that session, so with full disk access consider “Ask me before sending each message”.

Set `OCTOCODE_CODEX` if the Codex program is in a non-standard place.

## Phone notifications

It sends nothing by default. A channel starts only after a successful **Send a test**, and any change to its settings needs a new test.

- **ntfy**: install the ntfy app and add the topic shown in the plugin. On ntfy.sh a topic is open to anyone who knows its name, so keep the random one. You can use your own server.
- **Telegram**: create a bot with `@BotFather`, write anything to it, then enter the token and the chat id.

| Topic | What happens |
| --- | --- |
| When | A mission ends, a mission gets stuck, a command waits for approval longer than 60 s and, optionally, a reply that took more than 5 min ends. A mission you stopped yourself sends nothing |
| Text | Generic, e.g. “Mission finished”. A separate switch adds the chat title. The plugin does not know the commands |
| Bot token | Stored in `plugin-data/telefon.json` with 600 permissions and sent only to `api.telegram.org`. The view shows “saved”. The Chat backup plugin skips this file, so the token does not end up in archives |
| Connection | Only https, with http allowed on this computer and the local network. No redirects. At most 3 attempts, and if the server goes silent after a send, the plugin does not retry, so nothing is sent twice |
| Pace | At least 15 s between messages and at most 30 an hour. Events from that time go out as one message |

OctoCode must be running. You cannot approve a command from the phone.

## Obsidian chronicler

When a session has not changed for 15 minutes, the engine you pick (DeepSeek in Firefox by default) summarizes it and the plugin saves a note in `Sesje AI/YYYY-MM-DD Title.md`: summary, work done, decisions, problems, things to do, tags and related notes from the vault. A link goes into the daily note under “Sesje AI” (Polish for “AI sessions”).

| Topic | What happens |
| --- | --- |
| Sources | OctoCode, Codex and optionally Claude Code. OpenCode sessions run outside OctoCode are not read |
| Start | Nothing is sent before you press “Start the chronicle”. Older sessions are included only if you enter a number of days |
| Continued session | Replaces the text between the `kronikarz:start` and `kronikarz:koniec` markers. Anything you add outside them stays |
| Note deleted, moved or without markers | The plugin does not recreate or change it |
| Privacy | The session text goes to the engine you pick. Common keys and passwords are removed first, but the filter does not know every format. Add sensitive projects to “Skip folders” |
| Long sessions | The engine gets the beginning and the end, about 45 thousand characters in total |
