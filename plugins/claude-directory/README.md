# TokenPulse

Your Claude usage limits, pace, context and tokens, in a bar above the message box and in a side panel, and a quick way to take a chat to another AI.

- **The bar:** your 5-hour and weekly limits with a countdown to each reset, your pace, and how full the context is. A figure turns amber when you are ahead of pace and red from 90%.
- **The panel** (`/tokenpulse`): each limit with its pace, how much of the window has passed and, when you are going too fast, how long before the reset it runs out. Also what the last reply cost, about how many replies are left, peak hours, the context, tokens in this session, and an estimate at API prices.
- **Switch AI** (`/tokenpulse switch`): pick a task and an AI. The plugin puts a request for a hand-off note in your message box, Claude writes the note, and you copy the reply and paste it into the other AI.
- **Alerts:** one short message when a limit passes 75%, 90% and 100%, and when the context is 80% full. Turn them off in the plugin's settings.

## Examples

1. **See if you will run out.** Type `/tokenpulse`. The panel shows, for example, that the 5-hour limit is 62% used with 40% of the time passed, that you are ahead of pace, and that at this rate it runs out about 50 min before it resets.
2. **Move a chat when a limit is close.** Type `/tokenpulse switch`, choose "Continue the conversation" and press ChatGPT. Send the request that appears in your message box, copy Claude's reply, and paste it into ChatGPT with the link in the panel.
3. **Get a second opinion.** In the same view, choose "Get a second opinion" and press Gemini. Claude's note then quotes your last question and its own last reply, and asks Gemini to answer independently and compare.
4. **Hide the bar for a while.** Type `/tokenpulse bar`. Type it again to bring the bar back.

## Where it works

It draws in Claude Code 2.1.287 or later (terminal, VS Code, and the Code tab of the desktop app). Limits appear after Claude's first reply, on a Claude subscription. It does not draw in WSL sessions of the desktop app.

## What it reads, keeps and sends

- **Reads:** the figures Claude Code already has: your limits and their reset times, how full the context is, the estimated cost, and each turn's token counts. When you press an AI in Switch AI, it checks that your message box is empty, so nothing you are writing is replaced.
- **When:** at the start of a session, when Claude Code measures usage, and when a turn starts and ends, to count its tokens and what the reply cost. It passes every event on unchanged.
- **Does not read:** your conversation, Claude's replies, your files, your memory or your environment.
- **Keeps, in Claude Code's own storage on your computer:** the last limits seen, 30 days of daily token totals, which alerts it has shown, and whether the bar is on.
- **Sends:** nothing. It makes no network requests and starts no other programs. The links in Switch AI open only when you press them.

[Privacy policy](https://github.com/aijacob/tokenpulse/blob/main/PRIVACY.md). Made by Athul Iyju Jacob. Questions and problems: aijacob@oldport.ae or [the issue tracker](https://github.com/aijacob/tokenpulse/issues). Apache 2.0 licence.

ChatGPT, Gemini, Grok and the other AI names belong to their owners. TokenPulse is not affiliated with them or with Anthropic.
