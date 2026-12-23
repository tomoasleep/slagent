export const HELP = `slagent - use Slack's agent UI (questions, sessions, streaming) from the command line

USAGE
  slagent [--profile NAME] <command> [options]

ASK A HUMAN (starts the daemon if it is not running)
  slagent ask --text TEXT --choice VALUE[=LABEL]... [--input LABEL] [options]
  slagent ask --blocks FILE|- --answer-action ACTION_ID [--text FALLBACK] [options]
      Posts a question and prints its id. With --wait, waits and prints the answer
      like "answer wait".
      --choice VALUE[=LABEL]  add a button (repeatable)
      --input LABEL           add a button that opens a free-text modal
      --blocks FILE|-         post your own Block Kit (array, or {"blocks": [...]});
                              --answer-action names the button/select that answers
      --channel C|U           where to post (a user ID posts to the app's DM)
      --thread TS             reply in this thread
      --from U                only this user may answer (repeatable)
      --expires DURATION      expire the question (e.g. 30m, 2h)
      --wait, --timeout DUR   wait for the answer (default timeout 24h)
  slagent answer get ID           print the current state without waiting
  slagent answer wait ID [--timeout DUR]
  slagent answer cancel ID

  Output is one JSON line:
    {"id":"q_...","status":"answered","answer":{"value":"yes","user":"U...","at":"..."},"channel":"D...","thread_ts":"..."}
  status is pending, answered, expired or cancelled. answer.value is the button
  value, the selected option value, or the text typed into the modal.

READ WHAT PEOPLE SEND (starts the daemon if it is not running)
  slagent events [--since CURSOR] [--follow]
      Prints DMs and mentions from allowed users, stop-button presses, and Block Kit
      actions, as JSON lines: {"cursor":3,"type":"message"|"stopped","channel":"D...",
      "thread_ts":"...","user":"U...","text":"...","at":"..."}. Pass the last cursor
      to --since to get only newer events. --follow keeps printing new events.

      An action is a click or selection in blocks you posted or published, except one
      that answers an "ask":
        {"cursor":4,"type":"action","source":"home"|"message","user":"U...",
         "action":{"type":"button","action_id":"...","block_id":"...","value":"..."},"at":"..."}
      "action" is what Slack sent, unchanged. With source "message", channel and
      message_ts are set too, and thread_ts if the message is in a thread. Every reader
      gets every event, so pick yours by action_id or block_id.

SEND TO AN AGENT SESSION (bot token only, no daemon)
  slagent session start --title TITLE [--channel C|U] [--user U]
      Starts a session thread and prints {"channel":"D...","thread_ts":"..."}.
  slagent session status processing|active|suspended|closed
  slagent session rename TITLE
  COMMAND | slagent stream [--status active]
      Streams stdin into the thread as one live-updating reply.
  slagent post (--text TEXT | --blocks FILE|-)
      Posts a message and prints {"channel":"...","ts":"..."}.
  These take --channel and --thread, defaulting to SLAGENT_CHANNEL and
  SLAGENT_THREAD_TS.

UPDATE WHAT IS SHOWN (bot token only, no daemon)
  slagent post update --ts TS [--channel C|D] (--text TEXT | --blocks FILE|-)
      Replaces a message slagent posted. Take the channel and ts from the output of
      "post": a user ID does not work as the channel here.
  slagent home publish --user U --blocks FILE|-
      Replaces the whole Home tab of the app for that user. The Home tab must be
      enabled in the app's settings ("slagent manifest" enables it for a new app).

DAEMON
  slagent daemon [--exec COMMAND]
      Holds the Socket Mode connection; ask, answer and events talk to it, and
      start it in the background (logging to daemon.log in the state directory)
      when it is not running. Run it yourself to see its output, or for --exec. With
      --exec, runs COMMAND (via sh -c) for every message sent to the agent: the
      message text is on stdin, stdout is streamed back into the thread, and the
      session shows processing until the command exits. The stop button sends
      SIGINT. Inside COMMAND, SLAGENT_CHANNEL, SLAGENT_THREAD_TS, SLAGENT_USER,
      SLAGENT_SESSION_KEY and SLAGENT_PROFILE are set, so "slagent ask" and
      "slagent stream" there talk to the same thread.
  slagent daemon stop             stop the daemon for this profile
  slagent daemon restart          stop it and start it again in the background
                                  (use after changing the config or updating slagent)
  slagent manifest [APP_NAME]     print a Slack app manifest for slagent

PROFILES
  --profile NAME (anywhere on the command line) or SLAGENT_PROFILE selects
  [profiles.NAME] in the config file; without it the top-level keys are used.
  Each profile has its own daemon, socket and database.

CONFIGURATION
  $XDG_CONFIG_HOME/slagent/config.toml (default ~/.config/slagent/config.toml, mode 0600):
    bot_token = "xoxb-..."         # all commands
    app_token = "xapp-..."         # daemon only
    allowed_users = ["U..."]       # who may answer and send messages; daemon only
    [profiles.work]
    bot_token = "..."              # same keys per profile
  For the default profile, SLACK_BOT_TOKEN, SLACK_APP_TOKEN and
  SLAGENT_ALLOWED_USERS (comma-separated) override the file.
  SLAGENT_DEBUG=1 logs every envelope the daemon receives.

EXIT CODES
  0  ok (answered, or any state for "answer get")
  1  error
  2  "wait" timed out
  3  the question expired or was cancelled
  4  the daemon for this profile is not running and could not be started

EXAMPLE
  id=$(slagent ask --channel "$ME" --text "Deploy to production?" --choice yes --choice no)
  slagent answer wait "$id" --timeout 30m | jq -r .answer.value
`;
