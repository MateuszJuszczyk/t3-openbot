# Trying the mod without an OpenBot account

This folder holds a pretend OpenBot: an account service, a signal service and one pretend computer with invented agents, channels, mail, dashboards and so on. It answers on loopback only and speaks OpenBot's own protocol, so the mod signs in and works as it does with a real computer. It is for trying the mod and is not part of the built mod.

The browser step sets that exercised the mod (9 sets, 122 steps) run through t3-forge's own harness and are not in this folder.

## What it needs

- A built checkout from `node mods/openbot/build.mjs` — the `t3code` folder it makes. The stand-in is copied next to OpenBot's own `team-relay` and `@openbot/contracts/*` inside that checkout, which is where those imports resolve.
- `bun` (the stand-in uses `Bun.serve`), `openssl` (a throwaway TLS pair) and `node`.

## Run it

From the repository root:

```sh
node mods/openbot/build.mjs                 # once; writes mods/openbot/dist/openbot and t3code/
mods/openbot/test/run-stand-in.sh           # [built-checkout] [data-dir]
```

`run-stand-in.sh` takes the built checkout as its first argument (default: `t3code` in this repository) and the mod's data folder as its second (default: `~/.t3-forge/data/openbot`, or `$T3_FORGE_HOME/data/openbot`). It:

1. copies `pretend.ts` to `<checkout>/.openbot-src/packages/team-client/src/t3-try-host.ts` and copies `pretend-more.ts` and `pretend-pictures.ts` beside it;
2. makes a temporary self-signed TLS key and certificate with `openssl req -x509 …`;
3. runs `bun packages/team-client/src/t3-try-host.ts <key.pem> <cert.pem>` from `<checkout>/.openbot-src`, which prints one JSON line with its `service`, `secure` and `plain` ports;
4. writes `<data-dir>/pretend.json` with `{ "api": "http://127.0.0.1:<service>", "signal": "ws://127.0.0.1:<plain>" }` (the server part reads this once at startup);
5. waits until Ctrl+C, then stops the stand-in and removes `pretend.json` (putting back an earlier one, if there was one).

Start (or restart) T3 Code with t3-forge **after** the stand-in is up, install the mod as the main README says and press Install in T3 Code's sidebar. Sign in with any e-mail address and any 8-character code; a code containing `WRNG` gets the wrong-code answer. The invented agents are Mira, Otto, Lumi, Basil, Juno and Pip. `Mail` shows a few invented mails, `Dashboard` a few cards, and the agent tabs hold routines, memory, skills and files.

Do not leave `pretend.json` in the data folder of a real account: the mod's server part would talk to the stand-in instead of OpenBot.

## Doing it by hand

The script only does this:

```sh
checkout=/path/to/built/t3code
work=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key.pem" -out "$work/cert.pem" -days 2 -subj "/CN=localhost"
cp mods/openbot/test/pretend.ts "$checkout/.openbot-src/packages/team-client/src/t3-try-host.ts"
cp mods/openbot/test/pretend-more.ts mods/openbot/test/pretend-pictures.ts "$checkout/.openbot-src/packages/team-client/src/"
cd "$checkout/.openbot-src"
bun packages/team-client/src/t3-try-host.ts "$work/key.pem" "$work/cert.pem"
```

The printed line looks like `{"service":52341,"secure":52342,"plain":52343}`. Write `~/.t3-forge/data/openbot/pretend.json`:

```json
{ "api": "http://127.0.0.1:52341", "signal": "ws://127.0.0.1:52343" }
```

The stand-in logs what the mod asks to standard error; `LOOK=1 bun …` runs one call through every pretend route and prints `MISSING …` if one is not answered. The `/check/…` routes (`/check/say`, `/check/ask/<what>`, `/check/received` and so on) are only for the browser step sets.
