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

On claude.ai or in the Claude desktop app: open **Plugins**, then **Add**, **Add marketplace**, enter `aijacob/tokenpulse`, and add TokenPulse. It is then on your account, and loads in sessions you start afterwards.

It needs Claude Code 2.1.287 or later, or 2.1.286 in the desktop app. Limits appear after Claude's first reply, on a Claude subscription.

Anthropic documents plugins like this one for the Code tab, the terminal and VS Code. We have also seen it draw in a normal chat. A chat in the cloud keeps nothing from other chats, so there the panel leaves out the day's total and `/tokenpulse bar` lasts for that chat.

## What it can see

Only figures Claude Code already has: limits, context, cost and token counts. It never reads your prompts, Claude's answers or your files, and it makes no network requests and starts no programs. `claude plugin validate` lists everything it calls.

## Test

```
claude plugin test plugins/claude-code
```
