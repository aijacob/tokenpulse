# Store listing

The text and answers used for the Chrome Web Store, Microsoft Edge Add-ons and Opera add-ons. Build the upload with `node scripts/pack.mjs` and upload `dist/tokenpulse-<version>.zip`. Images are in `docs/store/`.

## Basics

- **Name:** TokenPulse: AI Token Monitoring & Analytics
- **Summary (132 characters max, taken from the manifest's description):** See how much of your AI chat and coding limits you have used, your pace, and when each one resets. Private, on your device.
- **Category:** Productivity (Chrome: Productivity > Tools; Edge: Productivity; Opera: Productivity)
- **Language:** English, plus Arabic, Hindi, Spanish, French, German, Portuguese (Brazil), Japanese, Korean, Chinese (Simplified), Russian, Turkish and Indonesian. The name and summary in each language come from `_locales/`; the stores pick them up from the package. The long description in each language is in [store-listing-translations.md](store-listing-translations.md), to paste into each store's per-language field.
- **Website:** https://github.com/aijacob/tokenpulse
- **Support:** https://github.com/aijacob/tokenpulse/issues
- **Support email:** aijacob@oldport.ae
- **Privacy policy:** https://github.com/aijacob/tokenpulse/blob/main/PRIVACY.md
- **Price:** Free

## Description

Chrome Web Store rejected a version of this text that listed every supported AI by name ("excessive keywords"). Keep names to where a feature needs them; the full list of supported sites lives on the project page.

```
Know your AI limits before you hit them.

TokenPulse shows how much of your AI chat and coding assistant limits you have used, whether you are on pace to run out before each one resets, and how many tokens your conversations use. It works on the AI chat sites it supports, and everything stays on your device.

In every chat
• A slim bar in the message box with each limit, its pace and a countdown to the reset. It takes the site's own colours and follows it between light and dark.
• A usage section in the site's left panel, which you can fold away or switch off.
• A token meter at the top of each chat: its size, how much the AI has re-read so far, and a warning when a chat gets long enough to drain your limits.
• A draft counter, so you see the size of a message before you send it.

For Claude
• Your 5-hour session and weekly limits as claude.ai reports them, with a forecast and an estimate of replies left.
• Everything Claude reads each turn, including files, images, tool results and project knowledge, measured against the model's context window, with a warning before it fills.
• Claude's published peak hours, shown in your time zone, with an alert before they start.

Take a chat with you
• Copy or download any chat as Markdown, or save a hand-off file that works even after you run out of usage.
• Send a chat to another AI for a second opinion, a check or a task of your own, then bring the answer back in one click.

Coding agents
With the optional companion program, TokenPulse reads your local coding agent logs and shows the tokens used and what the same work would cost at API prices.

Dashboard and alerts
Tokens per day, your busiest hours, your heaviest chats and a week of limit history. Alerts at the thresholds you choose, when you run ahead of pace, before a nearly unused weekly limit resets, and on service outages. Light and dark themes, in 13 languages.

Private by design
• No account, server, analytics or tracking. Nothing is sent to the developer or anyone else.
• Access only to the AI chat sites it supports. Turn off any you don't use in settings.
• Message text is counted in memory and dropped. Only numbers and chat titles are kept, on your device.
• Free and open source under the Apache 2.0 licence. Supported sites and source code: https://github.com/aijacob/tokenpulse

TokenPulse is an independent project and is not affiliated with any AI company.
```

## Single purpose

TokenPulse shows how much of your AI chat and coding assistant usage limits you have used, and how many tokens your conversations use, so you can pace your work before a limit runs out.

## Permission justifications

- **alarms:** Refreshes usage figures every few minutes, schedules alerts for limit resets and Claude's published peak hours, and sends the optional evening recap.
- **notifications:** Shows the alerts the person turns on: limit thresholds, pace warnings, resets, peak hours, long chats and service outages.
- **scripting:** Registers TokenPulse's content scripts on the supported AI sites with chrome.scripting.registerContentScripts, and removes them when the person turns a site off in settings. On claude.ai, chatgpt.com and grok.com it also registers a small page-world script that copies the usage figures those sites already fetch for themselves (it reads no prompts, replies, cookies or tokens, and makes no requests). After install or an update it starts the scripts in AI tabs that were already open (chrome.scripting.executeScript), so no reload is needed.
- **sidePanel:** Lets the person keep the TokenPulse panel open in Chrome's side panel.
- **nativeMessaging (optional):** Requested only if the person connects coding agents. It talks to TokenPulse's own companion program on their computer, which reads Claude Code, Codex and Gemini CLI usage logs and returns token counts. The companion opens no network connections.
- **Host permissions:** claude.ai, chatgpt.com, gemini.google.com, grok.com, www.perplexity.ai, chat.deepseek.com, chat.mistral.ai, copilot.microsoft.com, www.kimi.com, www.kimi.ai and cursor.com, granted at install so every supported AI works from the start; the person can turn any of them off in settings. TokenPulse reads the usage limits the site reports for the signed-in account and counts tokens in the chat on the page. On claude.ai it can also read the open chat from claude.ai's own API (with the person's existing sign-in) to count files, tool results and project knowledge; the text is counted in memory and never stored. On cursor.com it reads the plan usage the site's own dashboard shows. status.claude.com and status.openai.com are optional, requested only if the person turns on service status, to read the public status summary.
- **Remote code:** No. All code is in the package. Nothing is downloaded or evaluated at runtime.

## Data use (Chrome privacy practices)

- Data categories: **Website content**, **Personal communications** and **Web history**. Chrome asks for disclosure even when data is only handled on the device (developer.chrome.com/docs/webstore/program-policies/user-data-faq), and nothing here leaves it:
  - Website content: reads the text of AI chats on the page (and, on claude.ai, the open chat from claude.ai's own API) to count tokens, in memory, never stored.
  - Personal communications: the chat messages and the draft being typed are counted, copied or moved to another AI only when the person clicks.
  - Web history: keeps the titles and ids of the AI chats it counted, with when they were used, for the heaviest-chats list. Retention is set by the person (60 days by default).
  - Not handled: personally identifiable, health, financial, authentication, location or user activity data.
- Certifications: data is not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used or transferred to determine creditworthiness or for lending.

## Notes for reviewers

To test: install, then open claude.ai (or any supported AI site) while signed in. Every AI is on by default. The limits appear in the message box, the left panel and the popup. No test account is needed beyond a free account on any of the supported AI sites. Coding agents need the optional companion from https://github.com/aijacob/tokenpulse/releases.

## Images

- Store icon: `docs/store/store-icon-128.png` (128 x 128, 96 px artwork)
- Screenshots (1280 x 800): `docs/store/shot-1-claude.png` to `shot-5-peak-hours.png`
- Small promo tile (440 x 280): `docs/store/promo-small-440x280.png`
- Marquee (1400 x 560): `docs/store/promo-marquee-1400x560.png`
- Edge logo (300 x 300): `docs/store/edge-logo-300.png`
