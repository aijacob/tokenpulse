# TokenPulse: AI Token Monitoring & Analytics

One meter for every AI you use, in the browser and on your computer. TokenPulse shows the real limits Claude, Codex, Grok and Cursor report, counts the tokens you send and receive on ChatGPT, Gemini, Perplexity, DeepSeek, Le Chat, Copilot and Kimi, reads exact usage from Claude Code, Codex and Gemini CLI, and tells you whether you're ahead of pace, on track or behind before you hit a wall. Everything stays on your device, in 13 languages.

![TokenPulse dashboard](docs/dashboard.png)

## What it measures

| AI | Limits | Tokens |
| --- | --- | --- |
| Claude | Real 5-hour session, weekly, per-model weekly and extra usage, from claude.ai | Counted |
| Claude Duet, mobile, desktop, Claude in Chrome, Claude Code | Included in Claude's real numbers, shown as Claude in other apps | Not visible to a browser |
| Grok | Real queries left per model, from grok.com | Counted |
| ChatGPT | Uses left of Thinking, images, file uploads, long pastes and deep research, with reset times, as ChatGPT reports them; any limit you've hit | Counted exactly (same tokenizer) |
| Gemini | Not published by Google | Counted |
| Perplexity, DeepSeek, Le Chat, Copilot | Not published | Counted (beta) |
| Kimi (kimi.com and kimi.ai) | Not published by Moonshot AI | Estimated (beta) |
| Cursor, now Grok Build | Included usage, Auto and Composer, named models, and the weekly pool on paid plans, read from your cursor.com dashboard while it is open (beta) | Not visible to a browser |
| Claude Code | Your Claude plan's limits (above); Claude usage while it works is labelled Claude Code | Exact, from its logs, with cache reads and writes |
| Codex (CLI, IDE, app) | Real 5-hour, weekly and per-model limits from the Codex app, or from Codex on chatgpt.com | Exact, from its logs, with cached input |
| Gemini CLI | Not published | Exact, from its logs |

Tokens are counted locally with OpenAI's o200k tokenizer from the text on the page. That's exact for ChatGPT and a close estimate for the others, whose tokenizers aren't public. Files, images, web results and hidden reasoning never appear on the page, so they aren't counted. Where a site reports its own limit, TokenPulse shows that number instead of guessing.

Cursor has no public usage API, so TokenPulse reads the same figures its dashboard at cursor.com/dashboard shows, through the dashboard's own requests and your existing sign-in. SpaceX renamed Cursor to Grok Build on 1 December 2026; if those requests change, the Cursor figures stop until TokenPulse is updated, and nothing else is affected.

## Coding agents

Claude Code, Codex and Gemini CLI run on your computer, not in a browser tab, so TokenPulse reads them through a small companion program in `companion/`:

1. In TokenPulse settings, under Coding agents, click **Allow**.
2. In the TokenPulse folder, run `node companion/install.mjs` (Node.js 18 or newer). On Windows use PowerShell.
3. Click **Check the connection**.

The companion is a Chrome native messaging host. Chrome starts it only when TokenPulse asks, and only TokenPulse may: its manifest lists TokenPulse's fixed extension id and nothing else. It reads only the agents' usage logs (`~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/tmp`, or the folders set by `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `GEMINI_CLI_HOME`), keeps only the numbers, opens no network connections and needs no administrator rights. For Codex's plan limits it starts Codex's own local app server in read-only mode and asks it; Codex uses its own sign-in, which TokenPulse never sees. `node companion/install.mjs --uninstall` removes it.

![Coding agents in the dashboard](docs/agents.png)

### Inside Claude Code and Codex

TokenPulse also comes as a plugin for each, so the figures sit in the app itself. Neither needs the companion or the browser extension.

**Claude Code** (the Code tab of the Claude desktop app, the terminal and VS Code). A bar above the message box shows your 5-hour and weekly limits, their countdowns and how full the context is. `/tokenpulse` opens a panel with pace, what the last reply cost, peak hours and tokens. **Switch AI** copies the chat with a task, ready to paste into ChatGPT, Gemini, Grok and others; you can also copy it as Markdown or ask for a hand-off note. In a terminal:

```
/plugin install tokenpulse --marketplace aijacob/tokenpulse
```

In the desktop app's Code tab, open a session on your computer, then **+** beside the message box, **Plugins**, **Add marketplace**, `aijacob/tokenpulse`, and add TokenPulse. Chats and cloud sessions take it from your claude.ai account instead. Steps for each are in [plugins/claude-code](plugins/claude-code#install).

**Codex.** Ask "Show my TokenPulse usage" for your limits, pace, reset times and tokens. Ask "Hand this chat off to another AI" to take a conversation elsewhere. It also brings a panel for apps that can show one. In a terminal:

```
codex plugin marketplace add aijacob/tokenpulse
codex plugin add tokenpulse@tokenpulse
```

More in [plugins/codex](plugins/codex).

## Features

- **A popup that feels like an instrument.** Your limits sit as animated activity rings on an oscilloscope screen: hover a ring or its label to bring it forward, click to see its details. Tabs for Overview, Limits, Tokens and Agents, and the same view in Chrome's side panel.
- **The pulse beats with your pace.** The TokenPulse mark in the popup, the dashboard and the pill on each site runs faster as you get further ahead of pace, and settles when you have room to spare.
- **Everything is hoverable.** Hour-by-hour pulse line, day-by-day bars, the busiest-hours heatmap and coding agent bars all show exact breakdowns on hover or keyboard focus. Click an AI in a chart legend to hide it.
- **Achievements.** Small badges earned from your own week: Polyglot, Night owl, Early bird, Peak dodger, Cache wizard, Million-token day, budget streaks and Steady hand.

- **Pace on everything.** Each limit has a tick marking an even pace through its window. TokenPulse says whether you're ahead of pace (you'll run out before it resets), on track, or behind pace (room to spare). It does the same for the daily and weekly token budgets you set, measured against your active hours.
- **Claude peak hours.** On weekdays from 05:00 to 11:00 Pacific time, a Claude 5-hour session drains faster. TokenPulse finds your computer's time zone and shows the window in your own days and times (Monday to Friday, 5 PM to 11 PM in Dubai; 10 PM to 4 AM the next day in Tokyo; Tuesday to Saturday in Sydney), says when it will move because clocks change, shades it on every chart, and alerts you before it starts and when it ends. The schedule is editable in case Anthropic moves it.
- **Your own busiest hours.** A weekday-by-hour heatmap of your token use, with Claude's peak hours outlined.
- **The cost of each Claude reply.** Usage is read just before and after a reply, and the difference is shown on the page.
- **Everything Claude reads each turn.** On claude.ai, TokenPulse counts not just the text on the page but what Claude actually re-reads on every reply: pasted text and files, images (sized the way Anthropic's vision docs describe), tool calls and their results, earlier thinking on models that keep it, and the project's instructions and knowledge. It shows the total against the model's context window on claude.ai (1M for Opus 5.5, Sonnet 5.5 and Fable 5.2), warns at 75% before claude.ai starts summarizing early messages, and only counts the branch you are on. The text is counted in memory and dropped.
- **Replies left.** How many more Claude replies fit in your 5-hour session if they cost what your last few measured replies did.
- **Draft counter.** The tokens in the message you are typing, in the message box and at the top of the chat, with what the next turn will read in total.
- **Next turn at API prices.** What the whole Claude context would cost as input through the API, fresh and from the prompt cache, so long chats have a visible price.
- **Take it with you, even after you run out.** Copy a chat as Markdown, download it as a .md file, or download a hand-off file: the whole conversation with a note asking the next AI to pick up where you left off. All of these read the page, so they use none of your usage and work when an account has hit its limit. Attach the file to a chat on another account or another AI.
- **Your language.** TokenPulse speaks English, Arabic (right to left), Hindi, Spanish, French, German, Portuguese (Brazil), Japanese, Korean, Chinese (Simplified), Russian, Turkish and Indonesian. It follows your browser's language, or pick one in settings under Look. Dates, times and numbers follow the language too.
- **Switch AI for a task, and come back.** From any chat, send the conversation to Claude, ChatGPT, Gemini, Grok, Perplexity, DeepSeek, Le Chat, Copilot or Kimi with a task: continue it, get a second opinion, check or improve the last reply, research it on the web, or your own instruction. A new chat opens there with everything in its message box, ready to send. When that AI answers, **Back to Claude** (or wherever you started) puts its reply into your original chat's message box, so Claude to Gemini to Claude takes two clicks. Long chats keep the first message and the most recent ones, and say how many were left out. The dashboard's chat list can move a chat without opening it. **Send to Cursor** opens the Cursor app with the chat and your task as a prompt through Cursor's prompt link, trimmed to fit its 10,000-character limit, with the full chat on your clipboard.
- **Pill on the page.** A small bar on each AI site showing its limits, your pace, tokens in this chat and how full the conversation is, today's total, and peak hours. Drag it anywhere, click it for details.
- **What your coding agents would cost on the API.** Claude Code, Codex and Gemini CLI usage priced at each maker's API list price, per model and per range, so you can see what your plan is worth. Prices are built in and editable, and you can add any model. Costs can show in your own currency at a rate you set; TokenPulse never looks rates up.
- **Use it or lose it.** An alert when a Claude or Codex weekly limit is about to reset with much of it still unused.
- **Plan detection.** Your Claude plan (Free, Pro, Max, Team, Enterprise) and Codex plan shown beside their limits.
- **Service status, opt-in.** Reads the public summaries on status.claude.com and status.openai.com, shows them beside your limits, and can alert you to an outage.
- **Limits over time.** A week of Claude and Codex limit readings as hoverable charts, with resets drawn as clean drops and Claude's peak hours shaded.
- **Popup, side panel and dashboard.** The same view in the toolbar popup or Chrome's side panel, plus a full dashboard with tokens per day, by AI, heaviest chats and Claude's limit history.
- **Alerts.** At the thresholds you pick, when a limit runs ahead of pace, when a nearly used limit resets, when a weekly limit is about to reset unused, when you go ahead of pace on a budget, around peak hours, and on service outages if you turn status on. Quiet hours hold them back.
- **A badge that takes turns.** Show one limit in the toolbar badge, or let it cycle through every limit you have: S for the Claude session, W for the week, C and CW for Codex, G for Grok.
- **Light and dark.** A paper-white light theme and a charcoal dark theme, or follow the system. Switch from the button in the popup and dashboard headers; the pill on each site matches that site's own colours and font, and follows it when you switch the site between light and dark (or uses TokenPulse's theme, if you prefer).
- **Customisable.** Theme, accent, density, number format, which panel sections show and in what order, everything in the pill, what the toolbar badge shows, budgets, active hours, alert thresholds, peak schedule, history length and check interval.
- **Privacy mode.** Hide chat titles and project names while you share your screen.
- **Daily recap.** An optional evening notification with the day's tokens and where your Claude week stands.
- **Shortcut.** Alt+Shift+T opens TokenPulse.
- **Export and backup.** Tokens from chats and coding agents as CSV, everything as JSON, and your settings to a file you can load in another browser.

![Popup and side panel](docs/panel.png)

![The pill on claude.ai](docs/pill.png)

## Security

TokenPulse is built so that a hostile web page, another extension or a stolen laptop profile gets as little as possible. See [SECURITY.md](SECURITY.md) for the full threat model.

- **Only the AI sites, and you choose which.** TokenPulse asks at install for the AI chat sites it supports and nothing else, so every AI works from the start. Turn off any you don't use in settings and it stops reading that site at once; Chrome's own site-access menu works too. It never asks for all sites, tabs, cookies, history or web requests.
- **Talks only to the AI sites you turned on.** There's no TokenPulse server, no analytics and no third-party code. Requests to AI sites are limited to an allow list of read-only usage endpoints, checked in two places.
- **Never keeps your messages.** Message text is counted in memory and dropped. Only token counts are stored, plus a keyed HMAC so a message isn't counted twice. The key is generated in your browser and can't be exported.
- **Storage pages can't reach.** History lives in IndexedDB on the extension's own origin, which web pages and content scripts can't open. TokenPulse doesn't use `chrome.storage` at all.
- **No sign-in tokens.** It never reads cookies, passwords or ChatGPT's access token. ChatGPT and Grok limits are read from the responses those sites already fetch for themselves.
- **Locked-down pages.** Every extension page enforces a strict CSP with Trusted Types, so text from a website, like a chat title, can never become markup or code. The interface is built with DOM APIs only.
- **Every message is checked.** The service worker accepts messages only from TokenPulse, only from the top frame of a tab on an enabled site, and only in an exact shape with size limits.
- **A companion that can't phone home.** The coding-agent companion has no network code at all, reads only the agents' log folders, and answers only TokenPulse.
- **No Incognito, no external messaging, no exposed files.**

Run the self-audit yourself:

```
node scripts/audit.mjs
```

It fails if the manifest asks for more than it needs, if any source writes HTML from strings or evaluates code, if any code reaches a host that isn't an AI site, if the companion contains network code or answers anyone but TokenPulse, or if the vendored tokenizer doesn't match its pinned hash. It runs in CI on every push.

## Install

**Chrome, Brave, Vivaldi and Arc:** [TokenPulse on the Chrome Web Store](https://chromewebstore.google.com/detail/mbbiehiphkomdoponnegoibdjfjkbfpm)

**Microsoft Edge:** [TokenPulse on Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/lkagoedebhhngphdhlhcfbmfajbkpfap)

**Firefox and Opera:** in review.

Stores review every version, so the latest [release](https://github.com/aijacob/tokenpulse/releases/latest) can be ahead of them.

From GitHub:

1. Download `tokenpulse-<version>-unpacked.zip` from the latest release and unzip it. It keeps one fixed extension id, which the companion for coding agents trusts.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder that contains `manifest.json`.
4. Every AI is on. In the settings page that opens, turn off any you don't use.
5. Pin TokenPulse from the puzzle-piece menu.

Works in Chrome, Edge, Brave, Arc and other Chromium browsers, version 116 or later.

## Releasing

Raise the version in `manifest.json` and merge to `main`. A GitHub Actions workflow builds the packages, creates the GitHub release, and submits the new version to the Chrome Web Store, Microsoft Edge Add-ons and Firefox Add-ons. One-time setup and the first Chrome listing are in [docs/publishing.md](docs/publishing.md).

## How it works

```
AI site tab                                         TokenPulse service worker
───────────                                         ─────────────────────────
page-hook.js  (Claude, Grok, ChatGPT only)          validate.js   checks every message
  sees a Claude reply start and end      ──┐        claude.js     reads /usage, measures each reply
  copies Grok's and ChatGPT's own        ──┤        quotas.js     Grok and ChatGPT limits
  limit responses                          │        tokens.js     o200k count, keyed hash, totals
adapters.js + content.js                   ├──────▶ db.js         IndexedDB, serialised writes
  finds finished messages, sends text   ───┘        main.js       sites, alarms, badge, peak hours
  once to be counted, draws the pill   ◀──── pill state
```

No build step. Edit the files and reload the extension.

Text on screen is written in English in the code, inside `tr('…')`, and each language has a table in `src/i18n/<code>.json` keyed by that English. `node scripts/i18n.mjs` checks every table against the code (CI runs it too), and `node scripts/i18n.mjs missing ar` lists what a language still needs. The store name and summary for each language are in `_locales/`. `tests/e2e.cjs` runs the whole extension in Chromium against mocked AI sites; with `TP_FAKE_HOME` set it also connects the real companion to fake Claude Code, Codex and Gemini CLI logs (see `tests/fake-agents.mjs`).

## Project layout

```
manifest.json
src/background/   service worker: main, validate, net, db, claude, quotas, tokens, notify
src/content/      page-hook (page world), adapters and content (isolated world, the pill)
src/ui/           popup and side panel, shared components and view model
src/dashboard/    full dashboard
src/options/      settings
src/lib/          shared logic: usage parsing, pace, peak hours, settings, providers, DOM builder,
                  translations; sidepanel.js (Chrome) and sidepanel.firefox.js (Firefox's sidebar)
src/i18n/         one translation table per language
_locales/         store name, summary and shortcut name per language
images/           bundled photographs (WebP, about 100 KB together)
vendor/o200k.js   gpt-tokenizer 4.1.2, o200k_base, bundled (MIT)
fonts/            Archivo variable (SIL OFL 1.1)
companion/        native messaging host for Claude Code, Codex and Gemini CLI, and its installer
plugins/          the Claude Code plugin and the Codex plugin; .claude-plugin/ and .agents/ list them
scripts/audit.mjs security and store-policy self-audit
scripts/i18n.mjs  checks every translation table against the code
scripts/dev-key.txt public key that gives the unpacked build its fixed id (stores give their own)
scripts/pack.mjs  builds the store, unpacked, Firefox and companion zips. The store zip has no key;
                  the Firefox zip swaps in sidepanel.firefox.js and sets its add-on id
scripts/publish.mjs submits a package to the Chrome Web Store or Edge Add-ons (used by the release workflow)
tests/            end-to-end test against mocked sites, fake agent logs and a stand-in Codex
```

## Images

The photographs in `images/` (the oscilloscope, the trace close-up and the desk) were generated for TokenPulse with Higgsfield and are bundled with the extension, so nothing is loaded from the web.

## Not affiliated

TokenPulse is an independent open-source project. It isn't made by, endorsed by or affiliated with Anthropic, OpenAI, Google, xAI, SpaceX, Perplexity, DeepSeek, Mistral, Microsoft or Moonshot AI. The log formats it reads were learned from the open-source projects ccusage and CodexBar. Product names are trademarks of their owners. TokenPulse relies on how these sites work today, which can change without notice; when one does, please open an issue.

## Licence

Apache 2.0, by Athul Iyju Jacob. Archivo is licensed under the SIL Open Font License 1.1 (`fonts/OFL.txt`). gpt-tokenizer is MIT (`vendor/gpt-tokenizer-LICENSE.txt`).

**Using TokenPulse in your own project?** If you share it or something built on it, keep the [NOTICE](https://github.com/aijacob/tokenpulse/blob/main/NOTICE) file with it, as the licence asks. A visible credit is optional and always welcome:

```md
[![Made with TokenPulse](https://img.shields.io/badge/made_with-TokenPulse-blue)](https://github.com/aijacob/tokenpulse)
```
