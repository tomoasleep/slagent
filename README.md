# slagent

Use Slack's Agent Sessions UI from the command line: ask a human a question with buttons, then wait for the answer or poll it later.

> Status: early development. Implemented: `ask` / `answer` with choice buttons, `session`, and `stream`.

## Setup

slagent runs on Node.js 24 or later. There is no npm release yet, so run it from a clone:

```bash
pnpm install
alias slagent="node $PWD/src/cli.ts"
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

4. Start the daemon. It holds the only Socket Mode connection, because Slack delivers each payload to just one of the open connections.

   ```bash
   slagent daemon
   ```

## Usage

```bash
id=$(slagent ask --channel C123 --text "Deploy now?" --choice yes --choice "no=Not yet")
slagent answer get "$id"                  # returns immediately: pending / answered / expired / cancelled
slagent answer wait "$id" --timeout 30m   # blocks until answered
slagent answer cancel "$id"

slagent ask --channel C123 --text "Deploy now?" --choice yes --choice no --wait   # register and wait
```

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
| 4 | daemon not running |

Inside a command started by slagent, `--channel` and `--thread` default to `SLAGENT_CHANNEL` and `SLAGENT_THREAD_TS`.

### Sessions and streaming

These commands only send, so they need the bot token but not the daemon.

```bash
slagent session start --channel U012ABCDEF --title "Deploy"   # prints {"channel":"D...","thread_ts":"..."}
export SLAGENT_CHANNEL=D... SLAGENT_THREAD_TS=...
slagent session status processing        # processing / active / suspended / closed
make test 2>&1 | slagent stream --status active
slagent session rename "Deploy (done)"
```

`session start` posts the title as the thread root and opens an agent session on it. Pass a user ID as `--channel` to start it in that user's DM with the app.

`stream` sends stdin line by line as one streaming reply, batching lines that arrive within 0.5 seconds. Slack ends a stream after 10 minutes, so a longer stream is reopened in the same thread every 9 minutes.

## License

MIT
