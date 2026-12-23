---
name: slagent
description: Ask a human a question on Slack and wait for the answer, or report progress into a Slack agent session, using the slagent CLI. Use when you need a decision, approval, or free-text input from the user while working unattended, when you were started by `slagent daemon --exec` (SLAGENT_THREAD_TS is set), or when the user asks you to notify them or stream output to Slack.
---

# slagent

`slagent` is a CLI that puts Slack's agent UI on the command line. Run `slagent help` for the full reference; this page covers when and how to use it.

## Before you start

- Commands that ask or read (`ask`, `answer`, `events`) talk to a daemon, and start it in the background if it is not running. Exit code 4 means the daemon could not start; the message says why (usually missing tokens in the config). Tell the user the reason instead of retrying.
- Commands that only send (`session`, `stream`, `post`) need just the bot token.
- If the user named a profile, pass `--profile NAME` on every call, or set `SLAGENT_PROFILE`.
- Where to post: inside a command started by `slagent daemon --exec`, `SLAGENT_CHANNEL` and `SLAGENT_THREAD_TS` already point at the thread the user wrote in, so omit `--channel` and `--thread`. Otherwise ask the user for a channel ID or their Slack user ID (a user ID posts to their DM with the app).

## Ask and wait for a decision

```bash
slagent ask --text "Tests fail on main. Revert the last commit?" \
  --choice revert=Revert --choice keep="Keep it" --wait --timeout 30m
```

The output is one JSON line; read `.status` and `.answer.value`:

```json
{"id":"q_...","status":"answered","answer":{"value":"revert","user":"U...","at":"..."},"channel":"D..."}
```

Exit code 0 means answered, 2 means the timeout passed with no answer (the question stays open), and 3 means it expired or was cancelled. On 2, either keep waiting with `slagent answer wait ID` or `slagent answer cancel ID` before moving on, so the buttons do not stay live.

For free text, use `--input LABEL` (a button opens a modal; the typed text becomes `.answer.value`). `--input` and `--choice` can be combined.

Ask without blocking when you have other work to do:

```bash
id=$(slagent ask --text "Which region?" --choice us --choice eu)
# ... other work ...
slagent answer get "$id"      # returns immediately; status is pending until answered
```

## Report progress into a session

```bash
slagent session status processing
long-running-command 2>&1 | slagent stream --status active
```

`stream` turns stdin into one live-updating reply in the thread. Outside `--exec`, start a thread first with `slagent session start --channel U... --title "..."` and export the `channel` and `thread_ts` it prints as `SLAGENT_CHANNEL` and `SLAGENT_THREAD_TS`.

## Keep something on screen

To show state that changes, build Block Kit yourself and replace it in place instead of posting again. Neither command needs the daemon.

```bash
slagent post --channel U... --blocks blocks.json       # prints {"channel":"D...","ts":"..."}
slagent post update --channel D... --ts TS --blocks blocks.json
slagent home publish --user U... --blocks blocks.json   # replaces that user's whole Home tab
```

Clicks on buttons in those blocks arrive in `slagent events` as `"type":"action"`; pick yours by `.action.action_id`.

## Good manners

- Ask one clear question per message, with the choices the user would actually pick. Put the context they need to decide in `--text`.
- Do not ask for things you can decide yourself; every question interrupts a person.
- Never put secrets or tokens in a message.
