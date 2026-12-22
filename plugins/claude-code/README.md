# TokenPulse for Claude Code

Your Claude limits, pace, context and tokens, above the message box and in a side panel.

- **The bar:** your 5-hour and weekly limits with a countdown to each reset, and how full the context is. A figure turns amber when you are ahead of pace and red from 90%.
- **The panel** (`/tokenpulse`): each limit with its pace, how much of the window has passed and, when you are going too fast, how long before the reset it runs out. Also the context, tokens in this session, an estimate at API prices, and today's total across sessions.
- **Alerts:** one short message when a limit passes 75%, 90% and 100%, and when the context is 80% full. Turn them off in the plugin's settings.

`/tokenpulse bar` hides the bar or brings it back.

## Install

In a terminal session:

```
/plugin install tokenpulse --marketplace aijacob/tokenpulse
```

In the Claude desktop app's Code tab: **+** next to the message box, **Plugins**, **Add marketplace**, `aijacob/tokenpulse`, then add TokenPulse.

It needs Claude Code 2.1.287 or later, or 2.1.286 in the desktop app. Limits appear after Claude's first reply, on a Claude subscription.

## What it can see

Only figures Claude Code already has: limits, context, cost and token counts. It never reads your prompts, Claude's answers or your files, and it makes no network requests and starts no programs. `claude plugin validate` lists everything it calls.

## Test

```
claude plugin test plugins/claude-code
```
