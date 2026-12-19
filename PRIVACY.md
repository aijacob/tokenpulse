# Privacy policy for TokenPulse: AI Token Monitoring & Analytics

Last updated: 19 December 2026

## What TokenPulse stores

Only in your browser, in TokenPulse's own IndexedDB storage:

- Usage figures the AI sites report about your account: Claude's limits and reset times, extra usage spend and prepaid balance, Grok's queries left per model, and any limit ChatGPT says you've reached
- Token counts per hour and per AI, and per chat: the chat's id and title, tokens sent and received, and the size of the conversation
- For Claude, how much of each limit each reply used
- If you connect coding agents: token counts per hour, model, session and project folder name from Claude Code, Codex and Gemini CLI, and Codex's plan limits
- Keyed hashes of counted messages, so nothing is counted twice
- Your settings

History is kept for 60 days by default. You can change that from 2 weeks to a year.

## What TokenPulse never stores

The text of your messages or the AI's replies, your code, files, passwords, cookies or sign-in tokens.

## What TokenPulse reads to count tokens

To count tokens, TokenPulse reads the text of the open chat and of the message you are typing, counts it in memory and drops it. On claude.ai it can also read claude.ai's own copy of the open chat (including tool results, pasted text, image sizes and the chat's project instructions and knowledge), using your existing sign-in, so it can show everything Claude reads each turn. That text is also counted and dropped; only the totals are kept in memory while the chat is open. You can turn this off in settings under "On the page". The Copy and Download buttons put the chat's text on your clipboard or in a file only when you click them. When you move a chat to another AI, TokenPulse reads it from its page (opening it in a background tab if you start from the dashboard), holds the text in memory only until the new chat's message box on the other site is filled, and never stores it. When you bring an answer back, its text goes into the original chat's message box the same way. Nothing is sent until you press send yourself.

## What TokenPulse sends

Nothing to the developer or any third party. TokenPulse has no server, analytics, telemetry or crash reporting. It talks only to the AI sites you turn on, using your existing sign-in, to read the usage figures above (on cursor.com, the plan usage its own dashboard shows), and to its own companion program on your computer if you install it. The companion opens no network connections. If you turn on service status, TokenPulse also reads the public summary at status.claude.com and status.openai.com every few minutes, without cookies or any information about you.

## Your control

Every AI TokenPulse supports is on from install, and you can turn any of them off at any time in settings or in Chrome's site-access menu. From settings you can export everything as JSON, export tokens as CSV, or delete all history. Removing the extension deletes all of its data.

## Contact

aijacob@oldport.ae
