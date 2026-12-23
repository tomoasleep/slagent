export const manifest = (name: string) => ({
  display_information: { name },
  features: {
    bot_user: { display_name: name, always_online: true },
    app_home: { home_tab_enabled: true, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
    agent_view: { agent_description: `${name} relays your local agents and scripts to Slack.` },
  },
  oauth_config: {
    scopes: {
      bot: ["assistant:write", "chat:write", "im:history", "im:read", "im:write", "app_mentions:read"],
    },
  },
  settings: {
    socket_mode_enabled: true,
    interactivity: { is_enabled: true },
    event_subscriptions: {
      bot_events: ["agent_session_stopped", "app_mention", "message.im"],
    },
  },
});
