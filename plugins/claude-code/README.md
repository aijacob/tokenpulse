# TokenPulse for Claude Code

Your Claude limits, pace, context and tokens, above the message box and in a side panel, and a quick way to take a chat to another AI.

- **The bar:** your 5-hour and weekly limits with a countdown to each reset, your pace, and how full the context is. A figure turns amber when you are ahead of pace and red from 90%.
- **The panel** (`/tokenpulse`): each limit with its pace, how much of the window has passed and, when you are going too fast, how long before the reset it runs out. Also what the last reply cost, about how many replies are left, peak hours, the context, tokens in this session, an estimate at API prices, and today's total across sessions.
- **Switch AI** (`/tokenpulse switch`): pick a task (continue, second opinion, check, improve, research, or your own), then ChatGPT, Gemini, Grok, Perplexity, DeepSeek, Le Chat, Copilot, Kimi or a new Claude chat. The conversation is copied with the task and the files Claude changed. Open the link, paste, check it, then send.
- **Take it with you:** ask Claude for a hand-off note, copy the last reply into a new chat, or copy the whole chat as Markdown.
- **Alerts:** one short message when a limit passes 75%, 90% and 100%, and when the context is 80% full. Turn them off in the plugin's settings.

`/tokenpulse bar` hides the bar or brings it back. On claude.ai, the TokenPulse browser extension (3.0.4 or later) shows its own bar in the message box and this one steps aside.

## Install

Install it in each place you use. A computer and a claude.ai account keep their plugins separately.

**The desktop app's Code tab, for sessions on your computer**

1. Open a session that runs on your computer, and select **+** beside the message box.
2. Select **Plugins**. If the app shows a list of plugins next, select **Add marketplace** there.
3. Enter `aijacob/tokenpulse`, add TokenPulse, and choose your user account when it asks where.
4. Start a new session. The bar appears above the message box after the first reply.

This needs [Git](https://git-scm.com/downloads) on your computer. A plugin that is only on your claude.ai account may not load here.

**A terminal, or VS Code's terminal**

```
/plugin install tokenpulse --marketplace aijacob/tokenpulse
```

On your computer this also covers the desktop app's Code tab and VS Code, because all three read the same settings.

**Chats and cloud sessions**

On claude.ai or in the app's sidebar, open **Plugins**, then **Add**, **Add marketplace**, enter `aijacob/tokenpulse`, and add TokenPulse. It is then on your account, and loads in sessions you start afterwards.

It needs Claude Code 2.1.287 or later, or 2.1.286 in the desktop app. Limits appear after Claude's first reply, on a Claude subscription. The app does not draw plugins in WSL sessions, or in SSH sessions when the plugin is only on your computer.

Anthropic documents plugins like this one for the Code tab, the terminal and VS Code. We have also seen it draw in a normal chat. A chat in the cloud keeps nothing from other chats, so there the panel leaves out the day's total and `/tokenpulse bar` lasts for that chat.

## What it can see

Figures Claude Code already has: limits, context, cost and token counts. It reads the conversation only when you press a button that copies it, and puts it on your clipboard and nowhere else. It makes no network requests, opens no files and starts no programs. `claude plugin validate` lists everything it calls.

## Test

```
claude plugin test plugins/claude-code
```
