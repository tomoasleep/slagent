# slagent

Use Slack's Agent Sessions UI from the command line: ask a human a question, stream output into an agent session, and run a local command for every message sent to your agent.

> Status: early development. Tested by hand against a Slack developer sandbox.

## Setup

slagent runs on Node.js 24 or later. There is no npm release yet, so run it from a clone:

```bash
pnpm install
ln -s "$PWD/src/cli.ts" ~/.local/bin/slagent   # any directory on your PATH
```

1. Create a Slack app from the manifest:

   ```bash
   slagent manifest my-agent > manifest.json
   ```

2. Install the app, then create an app-level token with the `connections:write` scope.

3. Configure tokens and the users allowed to answer. You can use environment variables or `~/.config/slagent/config.toml` (the file must be `chmod 600`):

   ```toml
   bot_token = "xoxb-..."
   app_token = "xapp-..."
   allowed_users = ["U012ABCDEF"]
   ```

   The environment variables are `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, and `SLAGENT_ALLOWED_USERS` (comma-separated).

4. That's it. `ask`, `answer`, and `events` start the daemon in the background when it is not running, and it keeps running after they exit. The daemon holds the only Socket Mode connection, because Slack delivers each payload to just one of the open connections. Its output goes to `~/.local/state/slagent/daemon.log`; run `slagent daemon` in a terminal instead to watch it. After changing the config or updating slagent, run `slagent daemon restart`; `slagent daemon stop` stops it.

## Usage

```bash
id=$(slagent ask --channel C123 --text "Deploy now?" --choice yes --choice "no=Not yet")
slagent answer get "$id"                  # returns immediately: pending / answered / expired / cancelled
slagent answer wait "$id" --timeout 30m   # blocks until answered
slagent answer cancel "$id"

slagent ask --channel C123 --text "Deploy now?" --choice yes --choice no --wait   # register and wait
slagent ask --channel C123 --text "Why did it fail?" --input "Explain"           # free text in a modal
```

`--input <label>` adds a button that opens a modal with a text field; the submitted text becomes the answer value. It can be combined with `--choice`.

To ask with your own Block Kit, pass `--blocks <file|->` (an array of blocks, or a Block Kit Builder payload with `blocks`) and the `action_id` whose button or select answers the question:

```bash
slagent ask --channel C123 --text "Pick an environment" --blocks blocks.json --answer-action env --wait
```

The answer value is the button's `value` or the selected option's `value`. Other actions in the message go to [`slagent events`](#events). Answered, expired, and cancelled questions and events older than 30 days are deleted by the daemon.

Each `answer` command prints one line of JSON:

```json
{"id":"q_...","status":"answered","answer":{"value":"yes","user":"U012ABCDEF","at":"..."},"channel":"C123"}
```

| Exit code | Meaning |
|---|---|
| 0 | answered (or, for `get`, any state) |
| 1 | error |
| 2 | `wait` timed out |
| 3 | expired or cancelled |
| 4 | the daemon is not running and could not be started |

Inside a command started by slagent, `--channel` and `--thread` default to `SLAGENT_CHANNEL` and `SLAGENT_THREAD_TS`.

### Sessions and streaming

These commands only send, so they need the bot token but not the daemon.

```bash
slagent session start --channel U012ABCDEF --title "Deploy"   # prints {"channel":"D...","thread_ts":"..."}
export SLAGENT_CHANNEL=D... SLAGENT_THREAD_TS=...
slagent session status processing        # processing / active / suspended / closed
make test 2>&1 | slagent stream --status active
slagent session rename "Deploy (done)"
slagent post --text "Build finished"     # prints {"channel":"D...","ts":"..."}; --blocks works here too
```

`session start` posts the title as the thread root and opens an agent session on it. Pass a user ID as `--channel` to start it in that user's DM with the app.

`stream` sends stdin line by line as one streaming reply, batching lines that arrive within 0.5 seconds. Slack ends a stream after 10 minutes, so a longer stream is reopened in the same thread every 9 minutes.

### Updating a message or the Home tab

These commands also need only the bot token. Both replace everything that was there with the blocks you pass, so slagent does not need to know what they show.

```bash
slagent post update --channel D123 --ts 1717.12 --blocks blocks.json   # channel and ts from the output of `post`
slagent home publish --user U012ABCDEF --blocks blocks.json            # the app's Home tab for that user
```

The Home tab must be enabled for the app. `slagent manifest` enables it for a new app; for an existing app, turn it on under **App Home > Show Tabs** in the app's settings.

### Events

`slagent events` prints messages sent to the agent (DMs and mentions from `allowed_users`), stop-button presses, and Block Kit actions as JSON lines. Each line has a `cursor`; pass the last one to `--since` to read only newer events.

```bash
slagent events --since 0      # everything recorded so far
slagent events --follow       # new events as they arrive
```

```json
{"cursor":3,"type":"message","channel":"D123","thread_ts":"1717.12","user":"U012ABCDEF","text":"hi","at":"..."}
```

`type` is `message`, `stopped`, or `action`. Events are delivered only while the daemon is running.

An `action` is a click or selection by one of `allowed_users` in blocks you sent with `post` or `home publish`. Answers to `ask` are not included.

```json
{"cursor":4,"type":"action","source":"home","user":"U012ABCDEF","action":{"type":"button","action_id":"refresh","block_id":"progress","value":"all"},"at":"..."}
```

`action` is what Slack sent, unchanged. `source` is `home` or `message`; for a message, `channel` and `message_ts` are set too, and `thread_ts` if it is in a thread. Every reader gets every event, so pick yours by `action_id` or `block_id`:

```bash
slagent events --follow | jq --unbuffered -c 'select(.action.action_id == "refresh")' |
  while read -r _; do ./render.sh | slagent home publish --user U012ABCDEF --blocks -; done
```

`daemon --exec` does not run for actions.

### Running a command for each message

```bash
slagent daemon --exec ./my-agent.sh
```

For every message sent to the agent, the daemon:

1. marks the thread's session as `processing` (a new DM message starts a new session),
2. runs the command with `sh -c`, passing the message text on stdin and `SLAGENT_CHANNEL`, `SLAGENT_THREAD_TS`, `SLAGENT_USER`, and `SLAGENT_SESSION_KEY` (`channel:thread_ts`) in the environment,
3. streams the command's stdout into the thread, and
4. sets the session back to `active` when the command exits.

Messages that arrive while the same thread is busy are queued. The stop button sends `SIGINT` to the command's process group. Because the context variables are set, the command can call `slagent ask` to ask a question in the same thread.

Set `SLAGENT_DEBUG=1` to log every Socket Mode envelope the daemon receives.

## Profiles

Keep several Slack apps or workspaces in one config file. The top-level keys are the default profile; named profiles go under `[profiles.NAME]`:

```toml
bot_token = "xoxb-..."
app_token = "xapp-..."
allowed_users = ["U012ABCDEF"]

[profiles.work]
bot_token = "xoxb-..."
app_token = "xapp-..."
allowed_users = ["U098ZYXWVU"]
```

Select a profile with `--profile NAME` anywhere on the command line, or with `SLAGENT_PROFILE`. Each profile has its own daemon, socket, and database, and each daemon starts on first use:

```bash
slagent --profile work ask --channel U098ZYXWVU --text "Ship it?" --choice yes --choice no
```

`SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, and `SLAGENT_ALLOWED_USERS` override the file only for the default profile. Commands started by `daemon --exec` inherit the daemon's profile.

## Using slagent from AI agents

- `slagent help` prints the full reference (commands, JSON output, exit codes, environment variables) in one page, so an agent can learn the tool by running it.
- [`skills/slagent/SKILL.md`](skills/slagent/SKILL.md) is an [Agent Skill](https://agentskills.io) that tells an agent when to ask a human on Slack and how to read the answer. Copy or link it into your agent's skills directory, for example:

  ```bash
  ln -s "$PWD/skills/slagent" ~/.claude/skills/slagent
  ```

## License

MIT
