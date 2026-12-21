# T3 OpenBot frontend

![T3 Code with OpenBot agents above the thread list](docs/screenshot.png)

A custom frontend for T3 Code Desktop that shows your OpenBot agents above the thread list and opens their chats in T3 Code's own style.

This repo holds only the custom code. `setup.mjs` downloads [T3 Code](https://github.com/pingdotgg/t3code) and [OpenBot](https://github.com/openbot-hub/openbot) at pinned versions.

## Set up

Needs macOS or Linux (systemd), git, Node, pnpm and bun.

```sh
node setup.mjs
node t3code/scripts/install-openbot-proxy-agent.mjs
```

The second command starts the local connector to OpenBot, now and at every login. Add `--uninstall` to remove it.

Then in T3 Code Desktop choose **View → Use Custom Frontend…** and pick `t3code/apps/web/dist`.

## What is where

- `overlay/`: files added to T3 Code
  - `apps/web/src/openbot/`: sidebar, chat, composer, sign-in
  - `openbot-embed/`: connection to OpenBot, built against OpenBot's source
  - `scripts/`: connector and build scripts
  - `docs/t3-openbot/`: architecture and plan
- `t3code.patch`: small edits to T3 Code's own files
- `versions.json`: the T3 Code commit it is built on. OpenBot's tag is set in `overlay/scripts/build-openbot-embed.mjs`.

## Save changes

Edit and commit in the T3 Code checkout, then copy the result back here:

```sh
node export.mjs path/to/checkout
```

T3 Code is MIT licensed. OpenBot is under the PolyForm Noncommercial License.
