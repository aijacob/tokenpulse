# Security

## Reporting

Email aijacob@oldport.ae with the details. Please don't open a public issue for a vulnerability.

## What TokenPulse protects

Your token history, the titles of your chats, and the fact of which AIs you use and when. It never holds your messages, passwords or sign-in tokens, so those can't leak from it.

## Threat model

| Threat | What stops it |
| --- | --- |
| A web page reads your TokenPulse history | History is in IndexedDB on `chrome-extension://<id>`, which no web page or content script can open. TokenPulse doesn't use `chrome.storage`, which content scripts can read. Content scripts hold no history; the service worker pushes them only what the pill shows. |
| A page injects markup through a chat title | Extension pages enforce `require-trusted-types-for 'script'` with no policies, so `innerHTML` and similar sinks throw. The interface is built with `createElement` and `textContent`. Links are limited to https and TokenPulse's own files. The pill lives in a closed shadow root and uses `textContent` only. |
| A page sends forged messages to TokenPulse | The page can't message the service worker; there is no `externally_connectable`, and external messages and connections are refused. A page can post to the content script, so the content script validates every field (types, formats, sizes) before forwarding, and the service worker checks it again against an exact schema, the sender's extension id, top frame and an enabled site. The most a page can do is distort its own site's stats; a forged "reply started" signal expires after five minutes. |
| TokenPulse is used to make requests on your behalf | The service worker can only ask for an allow list of read-only usage endpoints on claude.ai, grok.com and cursor.com, and the content script checks the same list before calling them. A site that is turned off gets no requests at all. Requests use `redirect: 'error'`. |
| A moved chat reaches the wrong site | The text waits in memory for the one tab TokenPulse opened, for at most three minutes, and is released once, only while that tab is on the AI you picked. |
| A page floods TokenPulse | The content script passes on at most 60 page signals a minute, stored lists have fixed ceilings, and at most 30 notifications are shown in an hour. |
| Your messages are kept or leaked | Text is sent once from the content script to the service worker, counted in memory and dropped. The content script keeps only a short fingerprint to spot edits. Stored records have counts, times, chat ids and titles. Duplicate detection uses HMAC-SHA-256 with a non-extractable key generated in your browser, so a stored hash can't be matched against a guessed message elsewhere. |
| Sign-in tokens are exposed | TokenPulse never reads cookies (apart from claude.ai's non-secret `lastActiveOrg` id), passwords, `localStorage` tokens or ChatGPT's bearer token. ChatGPT and Grok data come from the responses those pages already fetch. |
| Over-broad permissions | Required permissions are `alarms`, `notifications`, `scripting` and `sidePanel`. Host access at install covers only the supported AI sites, never all sites. You can turn any of them off in settings or in Chrome; its content script is then unregistered and its open tabs stop at once. |
| Supply chain | One vendored library, gpt-tokenizer 4.1.2 (MIT), bundled into `vendor/o200k.js` and pinned by SHA-256 in `scripts/audit.mjs`. It contains no eval or network code. No other runtime dependencies, no remote code, no CDN. |
| The release pipeline is tampered with | GitHub Actions are pinned to commits, and the Firefox tools come from a lockfile with integrity hashes, installed without their install scripts and without access to store secrets. Only the job that creates the release can write to the repository. |
| Fingerprinting by sites | No `web_accessible_resources`. The page hook is a small wrapper around `fetch` on three sites only. |
| Private browsing | `incognito: not_allowed`. |
| The companion is abused | It is a native messaging host: no port, no server. Chrome starts it only for the extension ids listed in its manifest (TokenPulse's ids in the Chrome, Edge and Opera stores, the fixed id of the unpacked build, whose key is in `scripts/dev-key.txt`, plus any id you pass to the installer). It accepts four request types, caps requests at 64 KB, takes no file paths from the extension, and reads only the agents' own log folders without following symbolic links. Names found in logs are kept in maps without a prototype, and there is a limit on how far a compressed log can unpack. It has no network modules at all. |
| The companion leaks your code | Agent logs contain prompts and code. The companion parses one line at a time and keeps only token counts, model names, timestamps, session ids and the last folder name of each project (hideable). Its cache stores the same numbers, in your user cache folder with owner-only permissions. |
| Codex credentials | For Codex's plan limits the companion starts `codex app-server` in read-only mode with approvals off, asks `account/rateLimits/read` and stops it. It starts in the companion's own folder and never looks for `codex` in the current one. Codex reads its own credentials; the companion never opens `~/.codex/auth.json`. You can turn this off and use the limits Codex writes to its session logs instead. |
| The installer | Writes only to your user folders and your user registry hive (Windows). Runs `reg` with arguments, never through a shell. Paths in the launcher it writes are quoted, so the shell reads them literally. No administrator rights. |

## Known limits

- Cursor only accepts text through a web link, so a chat sent there reaches cursor.com in the link itself and stays in your browser history. TokenPulse says so and asks again before doing it.
- A web page fully controls its own JavaScript world. On claude.ai, grok.com and chatgpt.com, the page hook runs there, so the site could see that `fetch` is wrapped and could feed it false signals. Both only affect that site's numbers in TokenPulse.
- Someone with access to your unlocked computer and browser profile can open TokenPulse's pages and see your history, like any local app's data. Use "Delete all history" or shorten the retention period if that matters.
- claude.ai, grok.com and chatgpt.com endpoints are internal and undocumented. If they change, TokenPulse shows an error or no data rather than guessing.

## Self-audit (also covers the companion)

`node scripts/audit.mjs` checks the manifest, scans every source file for HTML sinks, string evaluation, `chrome.storage`, sensitive APIs and non-AI hosts, confirms that network calls exist only in the two allow-listed modules and the opt-in status check (two fixed public addresses, no cookies, no redirects), verifies the vendored tokenizer's hash, and checks that the hardening above and the workflow pinning are still in place. `node tests/security.mjs` tests the hardening itself, and `node tests/security-live.cjs` tests it in a browser. CI runs the first two on every push and pull request.
