<p align="center">
  <img src="docs/banner.png" alt="T3 OPENBOT in ASCII art, with six fluffy bots sitting on the letters" width="100%">
</p>

<p align="center">
  <b>Talk to your <a href="https://github.com/openbot-hub/openbot">OpenBot</a> agents without leaving <a href="https://github.com/pingdotgg/t3code">T3 Code</a>.</b><br>
  Not a fork. Just a frontend you switch on, and off, from T3 Code's own menu.
</p>

<p align="center">
  <a href="https://x.com/jooszczyk"><img src="docs/follow-x.png" alt="Follow @jooszczyk on X for updates and the build log" height="48"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#with-refurnish">With refurnish</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#update-or-go-back">Update or go back</a> ·
  <a href="#how-it-works">How it works</a>
</p>

## Why

[**T3 Code**](https://github.com/pingdotgg/t3code) is where you run coding agents. [**OpenBot**](https://github.com/openbot-hub/openbot) is where your team of AI agents lives.

I kept switching between the two windows. Now the bots sit in the T3 Code sidebar, right above the threads.

![Bots as sidebar tiles, and picking a T3 Code thread in a bot chat (sample data)](docs/tiles.png)

## What you get

- **Bots as tiles.** Like pinned tabs in Arc. They fill the sidebar at any width, and the names are optional.
- **Only the bots you want to see.** Hide the rest with the sliders button next to "OpenBot".
- **Chats that feel native.** Bot conversations open in T3 Code's own style.
- **Your threads, one `@` away.** Mention a T3 Code thread in a bot chat, even one from another connected machine. The bot gets a link to it. To read the thread, the bot needs T3 Code's tools and access to that machine.
- **Your bots, one `@` away.** Mention a bot in a T3 Code thread and the thread's agent hands it the task, then brings back the answer. *Experimental.*
- **New bots on the spot.** Create an OpenBot agent from the sidebar.

Each bot also has its own tabs:

- **Routines.** Give a bot a job for every hour, day or week.
- **Memory.** See what it remembers, and fix or delete it.
- **Skills.** Switch them on and off.
- **Files.** Everything it made or received.
- **Browser.** Watch the page it's working on.

And you can just talk to it:

- **Voice mode.** Press the waveform button in a bot's chat and talk. It hears you, does the work and answers out loud. Hold to talk, or leave the microphone open. *Experimental.*
- **Private by default.** Speech recognition and the voice run on your own computer. No key needed, but the first conversation downloads the models (about 800 MB).
- **Or pick another voice.** Add your ElevenLabs, xAI or Groq key in **OpenBot settings → Voice**. With those, your speech or the replies go to that service.

And across all of them:

- **You say yes.** When a bot wants to run a command, you get Allow and Decline right in the chat.
- **One search for every bot.** Plus pinned messages.
- **Up next.** Upcoming routines and running workflows in one place. You can approve, pause or stop a workflow there.
- **Dashboards.** The pages and cards your bots build, with live charts.
- **Sidebar shortcuts.** Open the sidebar settings next to OpenBot and drag a dashboard or a thread from the active chat onto the OpenBot sidebar. Click a shortcut to open it or hover and click × to unpin it. Shortcuts are saved locally for each server.
- **Email.** Read the server's mail, and reply, sort and send.
- **Marketplace.** Connect apps like GitHub or Slack, and add ready-made agents and skills.
- **Server settings.** OpenBot's own pages for providers, personality, members and permissions.
- **Threads and channels.** Branch, rename or close a thread, attach any file, or dictate a message. When an agent in a T3 Code thread asks a bot, its reply links to the bot's thread (plain text in refurnish).

![One search across all bots (sample data)](docs/search.png)

You see the screens your OpenBot server and role allow. Passwords and building workflows stay in OpenBot itself.

> [!NOTE]
> Bots in threads need T3 Code open and connected to OpenBot on the computer the thread runs on. That can be another computer connected to T3 Code, if it has this frontend and **@ bots in threads** on too. Use the same OpenBot server and account on both: the `@` list shows the bots of the computer you are typing on. The first time OpenBot connects, the frontend adds an `openbot` MCP server to that computer's T3 Code settings, so agents in your threads can give tasks to your bots. Turn it off with **@ bots in threads** under the sliders button. In a thread you already started, send `/clear` first.

## Install

You need [T3 Code Desktop](https://t3.codes), [OpenBot](https://github.com/openbot-hub/openbot), macOS, Linux (with systemd) or Windows, and git, Node, pnpm and bun.

**1. Get it and build it**

```sh
git clone https://github.com/MateuszJuszczyk/t3-openbot.git
cd t3-openbot
node setup.mjs
```

**2. Start the connector.** It's a small local service that links T3 Code to OpenBot. It also starts at every login, and again if it stops. On Windows it runs as a scheduled task, with no window and no admin rights, and comes back within a minute.

```sh
node t3code/scripts/install-openbot-proxy-agent.mjs
```

**3. Switch it on.** In T3 Code Desktop, choose **View → Use Custom Frontend…** and pick the folder `t3code/apps/web/dist`.

That's it. Your bots are in the sidebar.

> [!NOTE]
> A custom frontend can reach your connected machines and run commands with your permissions. Everything this one adds is in [`overlay/`](overlay) and [`t3code.patch`](t3code.patch), so you can read it first.

## With refurnish

[**refurnish**](https://github.com/maria-rcks/refurnish) by [maria-rcks](https://github.com/maria-rcks) is a different interface for T3 Code. T3 Code loads one custom frontend at a time, so this repo has a script that puts the bots into your copy of refurnish.

1. Do steps 1 and 2 above.
2. [Install refurnish](https://github.com/maria-rcks/refurnish#install). You can skip switching it on.
3. Put them together:

   ```sh
   node refurnish/build.mjs
   ```

4. In T3 Code Desktop, choose **View → Use Custom Frontend…** and pick `~/.local/share/refurnish-openbot`.

Your refurnish folder stays as it was. After you update refurnish or this repo, run step 3 again and choose **View → Reload**.

> [!NOTE]
> refurnish publishes only its finished build, so the script finds the right places in that code by itself. If a new version changed too much, it stops and changes nothing. Tested with refurnish `20261223-e80da03fdf`. Report problems with the bots here, not to refurnish.

## Update or go back

**Update:** pull this repo, delete the old `t3code` folder and run `node setup.mjs` again. Then run `node t3code/scripts/install-openbot-proxy-agent.mjs` to restart the connector, and choose **View → Reload** in T3 Code.

**Go back to stock T3 Code:** switch the frontend back from the **View** menu. To stop and remove the connector too, on any system:

```sh
node t3code/scripts/install-openbot-proxy-agent.mjs --uninstall
```

## Optional: the compact look

It works with any T3 Code theme. If you like things quieter, the Compact Sidebar theme shortens thread rows and hides the sidebar buttons you rarely use, along with the conversation minimap.

![OpenBot agents in T3 Code with the Compact Sidebar theme](docs/screenshot.png)

Open **Settings → Appearance**, choose **Add theme** and pick `themes/t3-code-compact-sidebar.json`. Theme by [Wojciech Sacewicz](https://github.com/wojciechsacewicz).

## How it works

This repo holds only the custom code. `setup.mjs` downloads T3 Code and OpenBot at pinned versions, adds the code below and builds the result.

| Where | What |
| --- | --- |
| `overlay/apps/web/src/openbot/` | sidebar, chat, composer and sign-in |
| `overlay/openbot-embed/` | the connection to OpenBot, built against its source |
| `overlay/scripts/` | connector, voice and build scripts |
| `overlay/docs/t3-openbot/` | [architecture](overlay/docs/t3-openbot/ARCHITECTURE.md) and plan |
| `refurnish/` | puts the same bots into refurnish |
| `t3code.patch` | small edits to T3 Code's own files |
| `versions.json` | the T3 Code commit it is built on |

**Want to change something?** Edit and commit in the `t3code` checkout, then copy the result back here with `node export.mjs t3code`. Issues and pull requests are welcome.

## Voice and your ChatGPT plan

By default, speech recognition and the voice run on your own computer. **Codex live voice** in the voice settings is the one voice mode that uses your ChatGPT plan. It's off by default and goes through the official Codex app-server.

OpenAI [allows this sign-in](https://learn.chatgpt.com/docs/app-server) in local and open-source apps, but not in commercial or hosted services. Its main docs don't cover the voice part, so it may change. Turn it on at your own discretion, and only with your own account.

## License

The code in this repo is [MIT](LICENSE). OpenBot is not included: `setup.mjs` downloads it, and its own PolyForm Noncommercial license still applies to it and to builds that contain it.

## Credits

Built on [T3 Code](https://github.com/pingdotgg/t3code) (MIT) and [OpenBot](https://github.com/openbot-hub/openbot) (PolyForm Noncommercial). Works with [refurnish](https://github.com/maria-rcks/refurnish) (MIT). This is a community project, not an official part of either.

<p align="center">
  Made by <a href="https://x.com/jooszczyk">@jooszczyk</a>. I post every step of the build on X.
</p>
