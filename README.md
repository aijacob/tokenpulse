<p align="center">
  <img src="docs/banner.jpg" alt="TokenPulse: know your AI limits before you hit them" width="100%">
</p>

<p align="center">
  <a href="https://github.com/aijacob/tokenpulse/actions/workflows/audit.yml"><img src="https://github.com/aijacob/tokenpulse/actions/workflows/audit.yml/badge.svg" alt="Security self-audit"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-3EC6F5" alt="MIT licence"></a>
  <img src="https://img.shields.io/badge/Chrome-116%2B-8B5CF6" alt="Chrome 116 or later">
  <img src="https://img.shields.io/badge/Manifest-V3-F062B8" alt="Manifest V3">
  <img src="https://img.shields.io/badge/servers-none-2E2E2E" alt="No servers">
</p>

# TokenPulse

**One meter for every AI you use.** TokenPulse is a Chrome extension that shows the real limits Claude, Codex and Grok report, counts the tokens you send and receive on ChatGPT, Gemini and five other chat apps, and reads exact usage from Claude Code, Codex and Gemini CLI on your computer. It tells you whether you're ahead of pace, on track or behind before you hit a wall, and nothing ever leaves your device.

- **Real numbers, not guesses.** Where a site reports its own limit, TokenPulse shows that number.
- **Pace on every limit.** A tick marks an even pace through each window, so "62% used" also tells you whether that's a problem.
- **Built like a vault.** No servers, no analytics, no message text stored, and a security self-audit that runs on every push.

## Contents

- [See it](#see-it)
- [Install](#install)
- [What it measures](#what-it-measures)
- [Features](#features)
- [Coding agents](#coding-agents)
- [How it compares](#how-it-compares)
- [Security and privacy](#security-and-privacy)
- [FAQ](#faq)
- [For developers](#for-developers)

## See it

![The TokenPulse dashboard in the charcoal theme](docs/dashboard.png)

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/panel.png" alt="The popup in dark and light themes"><br><sub>The popup, also in Chrome's side panel. Your limits as activity rings, with the notch on each ring at an even pace.</sub></td>
    <td width="50%" valign="top"><img src="docs/pill.png" alt="The floating pill on an AI site"><br><sub>On each AI site, as a bar in the message box or this floating pill, in the site's own colours.</sub><br><br><img src="docs/agents.png" alt="Coding agents in the dashboard"><br><sub>Claude Code, Codex and Gemini CLI, with what the same work would cost at API prices.</sub></td>
  </tr>
</table>

## Install

TokenPulse is in review at Microsoft Edge Add-ons, Opera add-ons and Firefox Add-ons, with the Chrome Web Store to follow; links will appear here once each is live. Until then, it installs from the latest release in about a minute.

1. Download `tokenpulse-<version>-unpacked.zip` from the [latest release](https://github.com/aijacob/tokenpulse/releases/latest) and unzip it. Or `git clone https://github.com/aijacob/tokenpulse`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder that contains `manifest.json`.
4. In the settings page that opens, turn on the AIs you use. Chrome asks you to allow each site, one at a time.
5. Pin TokenPulse from the puzzle-piece menu. **Alt+Shift+T** opens it.

Works in Chrome, Edge, Brave, Arc, Vivaldi, Opera and other Chromium browsers, version 116 or later, and in Firefox 128 or later (`tokenpulse-<version>-firefox.zip`, through about:debugging until the Firefox Add-ons listing is live). To track Claude Code, Codex or Gemini CLI as well, add the [companion](#coding-agents).

## What it measures

| AI | Limits | Tokens |
| --- | --- | --- |
| **Claude** | Real 5-hour session, weekly, per-model weekly and extra usage, from claude.ai | Counted |
| Claude in other apps (Duet, mobile, desktop, Chrome) | Included in Claude's real numbers, shown as Claude in other apps | Not visible to a browser |
| **Grok** | Real queries left per model, from grok.com | Counted |
| **ChatGPT** | Shown when ChatGPT says you're near or at a limit | Counted exactly (same tokenizer) |
| **Gemini** | Not published by Google | Counted |
| Perplexity, DeepSeek, Le Chat, Copilot | Not published | Counted (beta) |
| **Claude Code** | Your Claude plan's limits; usage while it works is labelled Claude Code | Exact, from its logs, with cache reads and writes |
| **Codex** (CLI, IDE, app) | Real 5-hour, weekly and per-model limits | Exact, from its logs, with cached input |
| **Gemini CLI** | Not published | Exact, from its logs |

Chat tokens are counted on your device with OpenAI's o200k tokenizer from the text on the page. That's exact for ChatGPT and a close estimate for the others, whose tokenizers aren't public. Files, images, web results and hidden reasoning never appear on the page, so they aren't counted.

## Features

### Know where you stand

- **Pace on everything.** Ahead of pace means you'll run out before the reset, behind pace means room to spare. The same goes for daily and weekly token budgets you set, measured against your active hours.
- **Forecasts.** From your recent burn rate: "at this rate you hit the limit around 8:30 PM, 2 h before it resets."
- **Peak hours, sourced.** Anthropic is the only AI maker that has published peak hours: on weekdays from 05:00 to 11:00 Pacific time, Claude's 5-hour session limit runs out faster on Free, Pro and Max chat (Claude Code on Pro and Max is exempt). TokenPulse shows the schedule in your time with its sources, says "none published" for every other AI rather than guessing, shades peak hours on every chart and warns you before they start.
- **Your own use in peak hours.** How much of your measured Claude session use, chat tokens and coding agent tokens fell inside peak hours over the last week, and how much a reply cost in peak hours compared with outside them.
- **Plan detection.** Your Claude plan (Free, Pro, Max, Team, Enterprise) and Codex plan beside their limits.
- **The cost of each Claude reply.** Usage is read just before and after a reply, and the difference appears on the page.
- **Tokens at the top of each chat.** The full count for the conversation and how much the AI has re-read so far: each reply reads the whole chat again, so a long chat costs far more than its length. Click it for the details: you and the AI, the biggest message, the last reply, what the next reply will re-read, and on Claude the 5-hour session with its pace, forecast and the tokens your chats used in it. Exact on ChatGPT, marked "~" where the AI's tokenizer isn't public.
- **Long-chat warnings.** The meter flags a chat as long or very long, and an optional notification tells you when one passes the size you pick (50K to 300K tokens), so you can start a fresh chat before it eats your limit.

### See your usage

- **A popup that feels like an instrument.** Activity rings on an oscilloscope screen, tabs for Overview, Limits, Tokens and Agents, and the same view in the side panel.
- **A full dashboard.** Tokens per day, your busiest hours as a heatmap, heaviest chats, a breakdown by AI, coding agents by day, model and project, and a week of Claude and Codex limits as hoverable charts.
- **What your coding agents would cost on the API.** Claude Code, Codex and Gemini CLI usage priced per model at each maker's list price, so you can see what your plan is worth. Prices are editable and you can add any model.
- **Achievements.** Small badges from your own week: Polyglot, Night owl, Early bird, Peak dodger, Cache wizard, Million-token day, budget streaks and Steady hand.

### Get told in time

- **Alerts** at the thresholds you choose, when a limit runs ahead of pace, when a nearly used limit resets, around peak hours, and on outages if you turn service status on. Quiet hours hold them back.
- **Use it or lose it.** A reminder when a Claude or Codex weekly limit is about to reset with most of it unused.
- **A badge that takes turns.** Show one limit on the toolbar icon, or cycle through them all: S for the Claude session, W for the week, C and CW for Codex, G for Grok.
- **Daily recap.** An optional evening notification with the day's tokens and where your Claude week stands.

### Make it yours

- **Light and charcoal dark themes**, or follow the system, switchable from the popup and dashboard headers.
- **On the page, your way.** A slim bar inside the message box shows each limit, its pace and a countdown to its reset (the weekly one on hover), or choose a floating pill you can drag anywhere. Both take the site's own colours and font and follow it between light and dark.
- **A usage section in the left panel** on Claude and ChatGPT lists every limit, including per-model weekly ones, with countdowns. Click its heading to fold it down to a single row; its options button switches between the message box, the pill and off without leaving the page. Choosing off hides the bar and pill only: the section and its options stay, so you can always switch back.
- **Customise almost everything:** accent, density, number format, panel sections and their order, what the pill and badge show, budgets, active hours, thresholds, the peak schedule and history length.
- **Privacy mode** hides chat titles and project names while you share your screen.
- **Export and backup.** Tokens as CSV, everything as JSON, and your settings as a file to load in another browser.

## Coding agents

Claude Code, Codex and Gemini CLI run on your computer, not in a browser tab, so TokenPulse reads them through a small companion program in `companion/`.

1. In TokenPulse settings, under **Coding agents**, click **Allow**.
2. Download [`tokenpulse-companion.zip`](https://github.com/aijacob/tokenpulse/releases/latest/download/tokenpulse-companion.zip) and unzip it (a clone or the unpacked release already has it). In that folder, run the command TokenPulse settings shows, `node companion/install.mjs` (Node.js 18 or newer; on Windows, use PowerShell). Settings adds `--extension-id` for you when your copy of TokenPulse has a different ID, such as a store install.
3. Click **Check the connection**.

The companion is a Chrome native messaging host. Chrome starts it only when TokenPulse asks, and only TokenPulse may: its manifest names TokenPulse's extension ID and nothing else. It reads only the agents' usage logs (`~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/tmp`, or the folders set by `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `GEMINI_CLI_HOME`), keeps only the numbers, opens no network connections and needs no administrator rights. For Codex's plan limits it asks Codex's own local app server in read-only mode; Codex keeps its own sign-in. `node companion/install.mjs --uninstall` removes it.

## How it compares

TokenPulse learned from several good tools. Its focus is the chat apps you use in the browser, with your coding agents alongside, and pace on every limit. If you live in the terminal, ccusage and CodexBar cover more agents.

| | TokenPulse | Claude Usage Tracker | ccusage | CodexBar |
| --- | --- | --- | --- | --- |
| Runs as | Browser extension, plus optional companion | Browser extension | Command line | Menu bar app (macOS), desktop app and CLI (Linux) |
| Chat apps in the browser | Claude, ChatGPT, Gemini, Grok and four more | Claude | No | No |
| Coding agents | Claude Code, Codex, Gemini CLI | No | Claude Code, Codex, Gemini CLI and many more | Codex, Claude and many more providers |
| Pace against each limit | Yes, with peak hours | No | 5-hour block view | Burndown with an even-use guide |
| API cost estimates | Coding agents | No | Yes | Yes |

Based on each project's public description in December 2026. If something here is out of date, please open an issue.

## Security and privacy

TokenPulse is built so that a hostile web page, another extension or a copied browser profile gets as little as possible. [SECURITY.md](SECURITY.md) has the full threat model and [PRIVACY.md](PRIVACY.md) the plain-language policy.

- **No access until you grant it.** At install TokenPulse can't touch any website. You turn on each AI one at a time. It never asks for all sites, tabs, cookies, history or web requests.
- **No servers.** No TokenPulse backend, no analytics and no third-party code. Requests go only to an allow list of read-only usage endpoints on the sites you turned on, checked in two places.
- **Your messages are never stored.** Text is counted in memory and dropped. Only counts are kept, plus a keyed hash so a message isn't counted twice; the key is generated in your browser and can't be exported.
- **Storage web pages can't reach.** History lives in IndexedDB on the extension's own origin. TokenPulse doesn't use `chrome.storage` at all.
- **No sign-in tokens.** It never reads cookies, passwords or access tokens.
- **Locked-down pages.** A strict Content Security Policy with Trusted Types on every extension page, so text from a website can never become markup or code.
- **Every message checked** for sender, frame, site, exact shape and size.
- **A companion that can't phone home.** It has no network code at all, reads only the agents' log folders and answers only TokenPulse.

Run the self-audit yourself with `node scripts/audit.mjs`. It fails if the manifest asks for more than it needs, if any code writes HTML from strings or evaluates code, if anything reaches a host that isn't an AI site or one of the two opt-in status pages, if the companion contains network code, or if the bundled tokenizer doesn't match its pinned hash.

## FAQ

**Is this made by Anthropic, OpenAI or Google?**
No. TokenPulse is an independent open-source project and isn't affiliated with any AI company.

**Does it read my conversations?**
It reads the text of finished messages on the page to count tokens, the same text you can see, and drops it right away. Only the numbers are saved, in your browser.

**Why are some counts estimates?**
Only OpenAI publishes the tokenizer its chat app uses. For the others TokenPulse uses the same tokenizer as a close stand-in, and wherever a site reports its own limit, TokenPulse shows that instead.

**Will it slow down the AI sites?**
No. It reads the page about once a second, only re-reads the newest messages on long chats, and does nothing on sites you haven't turned on.

**Firefox or Safari?**
Not yet. Firefox needs a small port and Safari needs an Apple app wrapper. Open an issue if you'd use either.

**Something stopped working.**
TokenPulse relies on how these sites work today, which can change without notice. Please [open an issue](https://github.com/aijacob/tokenpulse/issues) with the site and what you see.

## For developers

There's no build step: edit the files and reload the extension.

```
node scripts/audit.mjs        # security self-audit, also run in CI
node tests/e2e.cjs out/       # whole extension in Chromium against mocked AI sites
node tests/site-theme.cjs out/  # the pill following a site from dark to light
node tests/docks.cjs out/     # the message box bar, left panel section and chat meter
node tests/errors-page.cjs    # nothing lands on chrome://extensions' errors list
node scripts/pack.mjs         # store zip (no manifest key), Firefox zip, unpacked zip and companion zip in dist/
```

Store listing text, permission justifications and images are in [`docs/store-listing.md`](docs/store-listing.md) and `docs/store/`.

With `TP_FAKE_HOME` set, the end-to-end test also connects the real companion to fake Claude Code, Codex and Gemini CLI logs (see `tests/fake-agents.mjs`).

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

<details>
<summary>Project layout</summary>

```
manifest.json
src/background/   service worker: main, validate, net, db, claude, quotas, tokens, agents, status, notify
src/content/      page-hook (page world), adapters and content (isolated world, the pill)
src/ui/           popup and side panel, shared components and view model
src/dashboard/    full dashboard
src/options/      settings
src/lib/          usage parsing, pace, peak hours, prices, settings, providers, DOM builder
images/           bundled photographs (WebP)
vendor/o200k.js   gpt-tokenizer 4.1.2, o200k_base, bundled (MIT); rebuild with scripts/vendor-build
fonts/            Archivo variable (SIL OFL 1.1)
companion/        native messaging host for Claude Code, Codex and Gemini CLI, and its installer
scripts/audit.mjs security self-audit
tests/            end-to-end tests, fake agent logs and a stand-in Codex
```

</details>

Pull requests are welcome. Please run the self-audit and the end-to-end test before opening one, and keep the extension free of network code outside `src/background/net.js` and `src/content/content.js`.

## Credits

The log formats TokenPulse reads were learned from the open-source projects [ccusage](https://github.com/ryoppippi/ccusage) and [CodexBar](https://github.com/steipete/CodexBar). The photographs in `images/` were generated for TokenPulse with Higgsfield and ship with the extension, so nothing is loaded from the web. Product names are trademarks of their owners.

## Licence

MIT, by [Athul Iyju Jacob](https://github.com/aijacob). Archivo is licensed under the SIL Open Font License 1.1 (`fonts/OFL.txt`). gpt-tokenizer is MIT (`vendor/gpt-tokenizer-LICENSE.txt`).
