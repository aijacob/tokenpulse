# TokenPulse for Codex

Ask Codex "Show my TokenPulse usage" to see your 5-hour and weekly limits, your pace, when they reset, and the tokens Codex and your other coding agents used today and this week.

Ask "Hand this chat off to another AI" for a message to paste into ChatGPT, Claude, Gemini or another AI, with a task if you name one. Codex writes it, so it uses a little of your limit.

## Install

It needs [Node.js](https://nodejs.org) 18 or newer.

```
codex plugin marketplace add aijacob/tokenpulse
codex plugin add tokenpulse@tokenpulse
```

Then start a new Codex session.

## The panel

The plugin also carries a panel with bars and a refresh button, built on the MCP Apps standard. Tested with Codex CLI 0.179.0: the plugin installs, answers, and hands over its panel, but the terminal shows the answer as text. Showing panels depends on the app, and this one has not been checked in the ChatGPT desktop app yet.

## What it can see

It is a small program Codex starts on your computer. It reads the coding agents' usage logs, numbers only, and asks Codex for your plan limits. It opens no network connections. The figures it returns become part of your Codex conversation.
