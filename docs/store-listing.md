# Store listing

The text and answers used for the Chrome Web Store, Microsoft Edge Add-ons and Opera add-ons. Build the upload with `node scripts/pack.mjs` and upload `dist/tokenpulse-<version>.zip`. Images are in `docs/store/`.

## Basics

- **Name:** TokenPulse: AI Token Monitoring & Analytics
- **Summary (132 characters max):** Real limits and token counts for Claude, ChatGPT, Gemini, Grok, Claude Code and Codex. Pace, peak hours and alerts, on-device.
- **Category:** Productivity (Chrome: Productivity > Tools; Edge: Productivity; Opera: Productivity)
- **Language:** English
- **Website:** https://github.com/aijacob/tokenpulse
- **Support:** https://github.com/aijacob/tokenpulse/issues
- **Support email:** aijacob@oldport.ae
- **Privacy policy:** https://github.com/aijacob/tokenpulse/blob/main/PRIVACY.md
- **Price:** Free

## Description

Know your AI limits before you hit them.

TokenPulse shows the real usage limits that Claude, ChatGPT, Grok and Codex report for your account, counts the tokens in your chats on Claude, ChatGPT, Gemini, Grok, Perplexity, DeepSeek, Le Chat and Copilot, and tells you whether you're on pace to run out before each limit resets. Everything stays on your device.

On every AI site
• A slim bar in the message box with each limit, its pace and a countdown to its reset, or a floating pill you can drag anywhere. Both take the site's own colours and follow it between light and dark.
• A usage section in Claude's and ChatGPT's left panel with every limit, including per-model weekly ones. Fold it to one row, or switch between the bar, the pill and off from its options.
• A token meter at the top of each chat: the chat's size, how much the AI has re-read so far, and, on Claude, your 5-hour session with its pace, forecast and replies left. It flags long chats and can notify you when one passes the size you choose.
• On Claude, everything Claude reads each turn, not just the text on the page: files, images, tool results, earlier thinking and project knowledge, against the model's context window, with a warning at 75%.
• A draft counter in the message box, and what the next turn would cost at API prices.
• Copy or download any chat as Markdown, or download a hand-off file. Both work even after you run out of usage.
• Switch AI for a task: send a chat to Claude, ChatGPT, Gemini, Grok and others for a second opinion, a check or anything you type, then bring the answer back in one click.

Pace and forecasts
• Ahead of pace means you'll run out before the reset; behind pace means room to spare.
• "At this rate you hit the limit around 8:30 PM, 2 h before it resets."
• Daily and weekly token budgets measured against your active hours.

Peak hours, sourced
Anthropic has published that Claude's 5-hour session limit runs out faster on weekdays from 05:00 to 11:00 Pacific time. TokenPulse shows that schedule in your time with its sources, warns you before it starts, and shows how much of your own use fell inside it. No other AI maker has published peak hours, so TokenPulse says so instead of guessing.

Coding agents
With the optional companion program, TokenPulse reads Claude Code, Codex and Gemini CLI usage from their local logs and shows what the same work would cost at API prices.

Dashboard and alerts
A full dashboard with tokens per day, your busiest hours, heaviest chats, a breakdown by AI, a week of limit history and peak hours. Alerts at thresholds you choose, before peak hours, when a nearly unused weekly limit is about to reset, and on outages. A toolbar badge that can cycle through all your limits. Light and charcoal dark themes.

Private by design
• No account, server, analytics or tracking. Nothing is sent to the developer or anyone else.
• Each AI site is off until you turn it on, and Chrome asks you to allow it.
• It never stores your messages, replies, code, cookies or sign-in tokens, only numbers. Text is counted in memory and dropped.
• Free and open source under the MIT licence: https://github.com/aijacob/tokenpulse

TokenPulse is an independent project by Old Port Solutions and is not affiliated with Anthropic, OpenAI, Google, xAI or any other AI company.

## Single purpose

TokenPulse shows how much of your AI chat and coding assistant usage limits you have used, and how many tokens your conversations use, so you can pace your work before a limit runs out.

## Permission justifications

- **alarms:** Refreshes usage figures every few minutes, schedules alerts for limit resets and Claude's published peak hours, and sends the optional evening recap.
- **notifications:** Shows the alerts the person turns on: limit thresholds, pace warnings, resets, peak hours, long chats and service outages.
- **scripting:** Registers TokenPulse's content scripts only on the AI sites the person turns on, so it has no access to any site until they allow it, and removes them when the site is turned off.
- **sidePanel:** Lets the person keep the TokenPulse panel open in Chrome's side panel.
- **nativeMessaging (optional):** Requested only if the person connects coding agents. It talks to TokenPulse's own companion program on their computer, which reads Claude Code, Codex and Gemini CLI usage logs and returns token counts. The companion opens no network connections.
- **Host permissions (optional, one per site):** claude.ai, chatgpt.com, chat.openai.com, gemini.google.com, grok.com, perplexity.ai, chat.deepseek.com, chat.mistral.ai and copilot.microsoft.com are requested one at a time when the person turns that AI on. TokenPulse reads the usage limits the site reports for the signed-in account and counts tokens in the chat on the page. On claude.ai it can also read the open chat from claude.ai's own API (with the person's existing sign-in) to count files, tool results and project knowledge; the text is counted in memory and never stored. status.claude.com and status.openai.com are requested only if the person turns on service status, to read the public status summary.
- **Remote code:** No. All code is in the package. Nothing is downloaded or evaluated at runtime.

## Data use (Chrome privacy practices)

- Data categories: **Website content**, **Personal communications** and **Web history**. Chrome asks for disclosure even when data is only handled on the device (developer.chrome.com/docs/webstore/program-policies/user-data-faq), and nothing here leaves it:
  - Website content: reads the text of AI chats on the page (and, on claude.ai, the open chat from claude.ai's own API) to count tokens, in memory, never stored.
  - Personal communications: the chat messages and the draft being typed are counted, copied or moved to another AI only when the person clicks.
  - Web history: keeps the titles and ids of the AI chats it counted, with when they were used, for the heaviest-chats list. Retention is set by the person (60 days by default).
  - Not handled: personally identifiable, health, financial, authentication, location or user activity data.
- Certifications: data is not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used or transferred to determine creditworthiness or for lending.

## Notes for reviewers

To test: install, open settings, turn on Claude (or ChatGPT) and allow the site, then open claude.ai while signed in. The limits appear in the message box, the left panel and the popup. No test account is needed beyond a free account on any of the supported AI sites. Coding agents need the optional companion from https://github.com/aijacob/tokenpulse/releases.

## Images

- Store icon: `docs/store/store-icon-128.png` (128 x 128, 96 px artwork)
- Screenshots (1280 x 800): `docs/store/shot-1-claude.png` to `shot-5-peak-hours.png`
- Small promo tile (440 x 280): `docs/store/promo-small-440x280.png`
- Marquee (1400 x 560): `docs/store/promo-marquee-1400x560.png`
- Edge logo (300 x 300): `docs/store/edge-logo-300.png`
