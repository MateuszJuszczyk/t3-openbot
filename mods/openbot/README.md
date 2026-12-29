# T3 OpenBot as a mod

This frontend, for people who use T3 Code with [t3-forge](https://github.com/tolgaerdonmez/t3-forge).

**For an agent:** if you are a coding agent setting this up for someone, use a t3-forge 0.2.0 or newer checkout. From this repository run `node mods/openbot/build.mjs`; in the t3-forge folder run `node cli/main.ts install <this repository>/mods/openbot/dist/openbot`; then press **Install** in T3 Code's sidebar. Without an OpenBot account, [test/README.md](test/README.md) builds a pretend OpenBot and points the mod at it. Build and test details are below.

Needs **t3-forge 0.2.0 or newer**. Markdown, code and tables in messages and dashboard pages use T3 Code's Shiki highlighter, which needs WebAssembly; t3-forge 0.2.0 allows `'wasm-unsafe-eval'` in a mod page's rules. `src/mod.json` asks for `"forge": ">=0.2"`, so older t3-forge refuses to install it.

Build it: `node mods/openbot/build.mjs`. It fetches T3 Code and OpenBot at the versions in `versions.json`, applies `overlay/`, and writes `mods/openbot/dist/openbot`. You need git, Node, pnpm and bun. The first build took two and a half minutes here and about 9 GB of space, nearly all of it in the folder `t3code`. The mod itself is 118 MB; once it is installed, you can delete `t3code`.

Install it: in t3-forge's folder, `node cli/main.ts install <this repository>/mods/openbot/dist/openbot`, then press Install in T3 Code's sidebar.

Not in the mod yet: saving files (from a chat, an agent's files, a mail's attachment or server settings), dictating, `@` for bots in T3 Code's own box and the three bot tools for T3 Code's agents, and T3 Code's back and forward between chats. The first four are things t3-forge can't do yet. Voice conversations (the waveform button in a bot's chat) aren't included: the button says so, the Voice settings page opens but can't change anything, and OpenBot's speech/voice service doesn't run here. App icons in the Marketplace's Apps tab come from `openbot.run` and the page's image rules block them; the Apps catalog itself opens. `@` finds only the settled threads T3 Code has loaded, and the list above the threads scrolls after a few bots (240 pixels at most). A `mailto:` link can't open your mail program from a mod's frame: it shows a short notice with the address instead.

Signing in gives the mod your whole OpenBot account. The sign-in is kept in the mod's data folder, in a file that every program running as you can read. "Sign out" removes it.

`src/connection` is the server part: one connection to each OpenBot computer, shared by every open page. `src/page` puts the author's screens into a mod's page. `test` holds the pretend OpenBot (a stand-in for trying the mod without an account); [test/README.md](test/README.md) says how to run it beside a built checkout. The browser step sets used for the checks run through t3-forge's own harness and are not in this folder.

For the stand-in only, the server part reads `pretend.json` in its data folder (`~/.t3-forge/data/openbot/`) and points the OpenBot API and signal there; a missing or malformed file is ignored. Don't use it with a real account.

The files in this folder are MIT, see `LICENSE`. What the build puts beside them is not: it contains this repository's frontend and OpenBot's client, each under its own terms. Don't publish a built mod.
