# T3 OpenBot — Verified Architecture & Constraints

Everything in this document was verified directly against `pingdotgg/t3code` (`v0.1.18-nightly.20261221.6574`), `openbot-hub/openbot` (`v0.91.1` / `main`), and live `api.openbot.run` / `openbot.run/app` responses. Do not waste time re-testing ruled-out approaches.

---

## 1. Core Architectural Choice: Hybrid Embed (Headless Bridge + Official OpenBot Extension UI)

T3 Code's web frontend (`apps/web`) is **React 19 + TanStack Router + Tailwind + Vite+ (`vp`)**.
OpenBot's browser extension (`apps/browser-extension`) is **SolidJS 2 + Tailwind v4 + `@openbot/team-client` + `@openbot/contracts` + `@openbot/ui`**.

Instead of rewriting OpenBot's encrypted WebRTC/TeamRelay protocol, streaming markdown, question cards, approvals, file transfers, voice dictation, and animated avatars from scratch in React, we use a **clean 2-layer hybrid**:

1. **OpenBot Embed Bundle (`openbot-embed/` -> compiled via Bun/Vite to `apps/web/src/openbot/vendor/`)**
   - Pulls pinned `openbot-hub/openbot` into gitignored `.openbot-src/`.
   - Compiles an ES module (`openbot-embed.mjs`), the files it loads on demand (`chunks/`, `assets/`) and a stylesheet (`openbot-embed.css`) using OpenBot's own Bun + SolidJS toolchain.
   - Replaces Chrome-only storage via OpenBot's built-in `useStorageArea()` hook (`localStorage`-backed shim) and omits Chrome-tab / X.com content-script features.
   - Exposes a tiny framework-agnostic TypeScript API to T3 Code's React app:
     - `createOpenBotBridge(options)` — owns account auth, host discovery, persistent WebRTC/TeamRelay peer connection, workspace store, and pushes plain immutable snapshots (`status`, `hosts`, `activeHostId`, `agents`, `channels`, `unread`, `activeChat`, `pendingPrompts`) to React subscribers.
     - `mountOpenBotView(shadowRoot, bridge, route)` — mounts OpenBot's real SolidJS `ChatScreen`, `ChannelScreen`, `AgentSettingsScreen`, `NewAgentScreen`, `NewChatItemScreens`, or Email OTP `SignInScreen` inside a **Shadow DOM** container.
2. **Native T3 Code React Integration (`apps/web/src/openbot/` + 3 minimal hooks)**
   - **`OpenBotProvider`** mounted in `apps/web/src/AppRoot.tsx` (stays alive across route changes so WebRTC stays connected and unread/working badges stay live while you chat in T3 Code threads).
   - **`OpenBotSidebarSection`** mounted inside `apps/web/src/components/Sidebar.tsx` directly above the thread list (`<SidebarGroup className="flex-1">`). Rendered in **native React + T3 Code's own Tailwind & sidebar theme tokens**, so it matches T3 Code's compact sidebar, fonts, hover states, and light/dark appearance natively.
   - **`/_chat/openbot` route (`apps/web/src/routes/_chat.openbot.tsx`)** — standard TanStack Router child route under `_chat`. Clicking an OpenBot agent in the sidebar navigates to `/openbot?kind=agent&id=<agentId>`, hiding `ThreadRouteView` and rendering the Shadow DOM host for OpenBot's real chat UI in T3 Code's main content pane.

### Why ruled-out alternatives fail (do not revisit)

| Alternative | Why it fails (verified) |
|---|---|
| `<iframe>` of `https://openbot.run/app` | `openbot.run/app` sends `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`. Also cannot render agents natively above T3 Code's thread list. |
| Electron `<webview>` of `openbot.run/app` | `apps/desktop/src/window/DesktopWindow.ts:670` rejects `<webview>` partitions outside `previewManager.isBrowserPartition(...)`, and cannot expose agent rows above the thread list. |
| OpenBot Local Scripts API (`openbot-cli.mjs`) | Only exposes **local** OpenBot agents with "Local scripts" enabled. Does **not** connect to remote OpenBot servers over `webrtc-v2`. |
| Rewriting OpenBot client from scratch in React | `@openbot/team-client` handles Ed25519 identity/host pinning, Signal WebSocket negotiation, WebRTC framing, ChaCha20-Poly1305 TeamRelay fallback, sync cursors, conditional reads, approvals, prompts, and attachments. Rewriting it is high-risk and unnecessary. |

---

## 2. Verified Network, CSP & CORS Constraints

### T3 Code Desktop CSP (`apps/desktop/src/electron/ElectronProtocol.ts`)

T3 Code Desktop serves custom frontends on `t3code://app` (both static `dist` folders and Vite dev servers proxied via `desktopFrontendPlugin`) with this CSP:

- `connect-src 'self' blob: http: https: ws: wss:` — **Allows** loopback HTTP proxy, `wss://signal.openbot.run`, and WebRTC.
- `img-src 'self' t3code: blob: data: http: https:` — **Allows** agent avatars and attachment previews (blob/data URLs).
- `media-src 'self' t3code: blob: http: https:` — **Allows** voice dictation and audio playback.
- `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ...` — **Allows** local bundled ESM modules.

### The CORS Constraint on `https://api.openbot.run` (Critical!)

Verified live (`curl -si -X POST https://api.openbot.run/v1/auth/email/start`):
- `https://api.openbot.run` returns **no `Access-Control-Allow-Origin` header**.
- Chrome's extension bypasses CORS via `host_permissions`; Obsidian's plugin bypasses CORS via Node `requestUrl`.
- T3 Code Desktop runs the renderer in sandboxed Chromium (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`). Although `apps/desktop/src/window/RemoteRequestHeaders.ts` strips the outgoing `Origin: t3code://app` header, **Chromium still rejects cross-origin `fetch("https://api.openbot.run/...")` when the response lacks `Access-Control-Allow-Origin`**.

### Solution: Local Loopback Control-Plane Proxy (`scripts/openbot-proxy.mjs`)

- Tiny (~80-line), zero-dependency Node ESM HTTP server bound strictly to **`127.0.0.1:28425`** (configurable via `OPENBOT_PROXY_PORT`).
- Forwards **only** allowlisted OpenBot auth/directory paths (`/v1/auth/*`, `/v1/mobile-auth/*`, `/v1/remote/*`, `/v1/me/*`) to `https://api.openbot.run`.
- Adds CORS headers (`Access-Control-Allow-Origin`, `Access-Control-Allow-Methods`, `Access-Control-Allow-Headers`) for loopback / `t3code://app` origins and handles `OPTIONS` preflights.
- **Data plane stays direct:** Once the proxy fetches a short-lived Signal bootstrap ticket, `@openbot/team-client` opens WebRTC (and/or `wss://signal.openbot.run` ChaCha20-encrypted TeamRelay) **directly from the renderer** — WebSockets and WebRTC do not require HTTP CORS preflight.
- Works identically in both **Vite dev mode (`vp run dev:web`)** and **static built folder mode (`apps/web/dist`)** — important because `apps/web/vite/desktopFrontend.ts` rejects non-GET requests to Vite (`if (req.method !== "GET") return 404`), so a Vite dev proxy alone would fail on `POST` sign-in requests!

---

## 3. Chrome API Audit of `openbot/apps/browser-extension`

Every `chrome.*` reference in `openbot-hub/openbot`'s `apps/browser-extension/src/` was audited:

| Module | `chrome.*` usage | Handling in `openbot-embed` |
|---|---|---|
| `extension-storage.ts` | `chrome.storage.local` | **Already has `useStorageArea(next)`!** Pass a `localStorage`-backed `StorageArea` adapter (keys prefixed `t3-openbot:`). |
| `account.ts` | `chrome.permissions.contains/request` (only in `unreachable()` / permission button); `chrome.identity` & `chrome.tabs` & `chrome.runtime.onMessageExternal` (only in `signInWithWeb()`) | Provide a tiny global shim for `chrome.permissions` returning `true`. Use Email OTP sign-in (`startEmailSignIn` + `verifyEmailCode`), which uses plain `fetch()` only (exact same flow as `apps/obsidian-plugin`). |
| `app-sign-in.ts` | `chrome.runtime.id` | Optional: not needed for Email OTP MVP (can be omitted from `EmbedSignInScreen`). |
| `analytics.ts` | `chrome.runtime.getManifest().version` | Set `VITE_OPENBOT_ANALYTICS_URL=""` at build time so analytics is a no-op; shim `chrome.runtime.getManifest` -> `{ version: "0.91.1" }` as safety net. |
| `App.tsx`, `background.ts`, `panel-window.ts`, `client-browser-*`, `x-*`, `BrowserSharing.tsx`, `XOutboxCard.tsx` | `chrome.windows`, `chrome.tabs`, `chrome.sidePanel`, `chrome.debugger`, `chrome.runtime.connect` | **Not imported by `openbot-embed/src/entry.tsx`.** We compose `createHostConnection`, `createWorkspace`, `createReconnectLoop`, and the chat/channel/settings/creation screens directly. |

---

## 4. Shadow DOM & CSS Isolation Notes

OpenBot's `extension.css` imports Tailwind v4 + `@openbot/brand/tokens.css` + `@openbot/brand/tokens-light.css` + `@openbot/ui/styles.css`. To keep styles 100% isolated from T3 Code's Tailwind setup:

1. Mount the SolidJS view inside an open Shadow Root (`container.attachShadow({ mode: "open" })`).
2. **Critical `:root` -> `:host` rewrite:** Inside Shadow DOM, `:root` does not match the shadow host. In `openbot-embed/vite.embed.config.ts`, post-process the emitted `openbot-embed.css` so `:root` selectors become `:host` (including `:root[data-openbot-color-scheme="light"]` -> `:host([data-openbot-color-scheme="light"])`), and extract `@font-face` / `@property` rules into a tiny `openbot-embed-host.css` injected once into `document.head` (browsers only honor `@font-face` and `@property` at document scope).
3. Sync theme automatically: T3 Code exports `useRenderedAppearance()` (`"light" | "dark"`) from `apps/web/src/hooks/useTheme.ts`. Toggle `data-openbot-color-scheme="light"` on the shadow host whenever T3 Code's rendered appearance is `"light"`.
4. **Link handling:** In Electron, override external links inside the OpenBot pane (or let `window.open` / `window.desktopBridge?.openExternal(url)` open links in the default browser).

---

## 5. Minimal Touchpoints in Upstream T3 Code Files

To make future `git fetch upstream --tags && git rebase <new-tag>` nearly conflict-free, keep edits to existing T3 Code files strictly minimal:

| Existing T3 Code file | Touchpoint |
|---|---|
| `.gitignore` | Ignore `.openbot-src/` |
| `apps/web/src/AppRoot.tsx` | Wrap children with `<OpenBotProvider>` (1 import + 2 JSX lines) |
| `apps/web/src/components/Sidebar.tsx` | Render `<OpenBotSidebarSection />` inside `<SidebarContent>` right before `<SidebarGroup className="flex-1" role="presentation">` (around line 3809; 1 import + 1 JSX line) |
| `apps/web/src/routeTree.gen.ts` | Auto-generated by TanStack Router plugin when `apps/web/src/routes/_chat.openbot.tsx` is added |

All new code lives in dedicated directories/files:
- `scripts/openbot-proxy.mjs`
- `scripts/build-openbot-embed.mjs`
- `openbot-embed/`
- `apps/web/src/openbot/`
- `apps/web/src/routes/_chat.openbot.tsx`

---

## 6. Upstream Update Playbook

### Updating T3 Code when Desktop updates
Follow [docs/user/custom-frontends.md](../user/custom-frontends.md#keep-your-fork-up-to-date):
```sh
git fetch upstream --tags
git rebase v<installed-t3-version>
vp i
vp run check apps/web/src/openbot apps/web/src/routes/_chat.openbot.tsx
```

### Updating OpenBot when OpenBot releases a new version
1. Bump `OPENBOT_REF` in `scripts/build-openbot-embed.mjs` (e.g., `v0.92.0`).
2. Run `bun scripts/build-openbot-embed.mjs`.
3. Verify `vp build` in `apps/web` and test live sign-in + chat.
