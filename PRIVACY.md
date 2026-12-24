# Privacy policy for TokenPulse: AI Token Monitoring & Analytics

Last updated: 24 December 2026

## What TokenPulse stores

Only in your browser, in TokenPulse's own IndexedDB storage:

- Usage figures the AI sites report about your account: Claude's limits and reset times, extra usage spend and prepaid balance, Grok's queries left per model, and any limit ChatGPT says you've reached
- Token counts per hour and per AI, and per chat: the chat's id and title, tokens sent and received, and the size of the conversation
- For Claude, how much of each limit each reply used
- If you connect coding agents: token counts per hour, model, session and project folder name from Claude Code, Codex and Gemini CLI, and Codex's plan limits
- Keyed hashes of counted messages, so nothing is counted twice
- Your settings

History is kept for 60 days by default. You can change that from 2 weeks to a year. The same limit covers every record that holds a chat id or title.

## What TokenPulse never stores

The text of your messages or the AI's replies, your code, files, passwords, cookies or sign-in tokens.

## What TokenPulse reads to count tokens

To count tokens, TokenPulse reads the text of the open chat and of the message you are typing, counts it in memory and drops it. On claude.ai it can also read claude.ai's own copy of the open chat (including tool results, pasted text, image sizes and the chat's project instructions and knowledge), using your existing sign-in, so it can show everything Claude reads each turn. That text is also counted and dropped; only the totals are kept in memory while the chat is open. You can turn this off in settings under "On the page". The Copy and Download buttons put the chat's text on your clipboard or in a file only when you click them. When you move a chat to another AI, TokenPulse reads it from its page (opening it in a background tab if you start from the dashboard), holds the text in memory only until the new chat's message box on the other site is filled, and never stores it. When you bring an answer back, its text goes into the original chat's message box the same way. Nothing is sent to an AI's chat until you press send yourself.

Cursor is different, because it only accepts text through a web link. When you send a chat to Cursor, up to 10,000 characters of it are put in a cursor.com link, which TokenPulse opens in a new tab. cursor.com receives that text as soon as the tab opens, and the link stays in your browser history until you clear it. TokenPulse tells you this and asks you to choose Cursor a second time before it does so.

## What TokenPulse sends

Nothing to the developer or any third party. TokenPulse has no server, analytics, telemetry or crash reporting. It talks only to the AI sites you turn on, using your existing sign-in, to read the usage figures above (on cursor.com, the plan usage its own dashboard shows), and to its own companion program on your computer if you install it. The companion opens no network connections. If you turn on service status, TokenPulse also reads the public summary at status.claude.com and status.openai.com every few minutes, without cookies or any information about you.

## The plugins for Claude Code and Codex

The Claude Code plugin reads the figures Claude Code already has: your limits, how full the context is, an estimated cost and each turn's token counts. It reads the conversation only when you press one of its copy buttons (Switch AI, Copy last reply, Copy as Markdown), and puts it on your clipboard and nowhere else; you decide where to paste it. It opens none of your files and makes no network requests. It keeps your last limits, 30 days of daily token totals and which alerts it has shown, in Claude Code's own storage on your computer.

The edition for Anthropic's plugin directory does the same but never reads the conversation. Its Switch AI puts a request in your message box, and Claude writes the hand-off as a normal reply that you copy yourself.

The Codex plugin runs on your computer and reads the same usage logs as the companion, numbers only, and the limits Codex reports. It opens no network connections. When Codex uses it, the figures become part of that Codex conversation, so OpenAI receives them as it does anything else in the chat.

## Your control

Every AI TokenPulse supports is on from install, and you can turn any of them off at any time in settings or in Chrome's site-access menu. Turning one off also stops TokenPulse in that site's open tabs at once. From settings you can export everything as JSON, export tokens as CSV, or delete all history. Removing the extension deletes all of its data.

## Contact

aijacob@oldport.ae
