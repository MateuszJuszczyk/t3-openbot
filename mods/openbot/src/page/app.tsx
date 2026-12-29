/// <reference path="./t3.d.ts" />
// The author's screens, unchanged, inside T3 Code's own providers and a small router of their own.
import "~/i18n/initializeI18n";
import "@fontsource-variable/inter";
import "~/index.css";
import "./page.css";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { StrictMode, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ConfirmDialogHost } from "~/components/ConfirmDialogHost";
import { SharedTooltipProvider } from "~/components/ui/shared-tooltip";
import { SidebarProvider } from "~/components/ui/sidebar";
import { AnchoredToastProvider, ToastProvider } from "~/components/ui/toast";
import { I18nProvider } from "~/i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { OpenBotProvider } from "~/openbot/OpenBotProvider";
import { OpenBotSidebarSection } from "~/openbot/OpenBotSidebarSection";
import { OpenBotWorkspaceView, type OpenBotWorkspaceSearch } from "~/openbot/OpenBotWorkspaceView";
import { openbotSearchFromUrl } from "~/routes/_chat.openbot";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { me } from "./boot";

const isTiles = document.documentElement.dataset.place === "tiles";
interface Place { readonly search: OpenBotWorkspaceSearch | null; readonly by: string }
const hrefOf = (search: OpenBotWorkspaceSearch | null) => (search === null ? "/" : `/openbot?${new URLSearchParams(search as Record<string, string>)}`);
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const root = createRootRoute({ component: Around });
const openbot = createRoute({ getParentRoute: () => root, path: "/openbot", validateSearch: openbotSearchFromUrl, component: Page });
const start = createRoute({ getParentRoute: () => root, path: "/", component: () => null });

function Page() { const search = openbot.useSearch(); return isTiles ? null : <OpenBotWorkspaceView search={search} />; }

/** A menu or card can't leave the frame, so the frame grows while one is open. */
function RoomForMenus() {
  useEffect(() => {
    const fit = () => { document.body.style.minHeight = document.querySelector('[role="menu"], [role="dialog"], [data-slot="preview-card-popup"]') ? "240px" : ""; };
    const watch = new MutationObserver(fit);
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, []);
  return null;
}
function Around() {
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        <ConfirmDialogHost />
        <SharedTooltipProvider>
          <SidebarProvider defaultOpen className="min-h-0 flex-1">
            {isTiles ? <div className="w-full min-w-0"><OpenBotSidebarSection /><RoomForMenus /></div> : <main className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden"><Outlet /></main>}
          </SidebarProvider>
        </SharedTooltipProvider>
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

export async function show() {
  startI18n();
  const at = (await t3.call("place")) as Place | null;
  const router = createRouter({ routeTree: root.addChildren([start, openbot]), history: createMemoryHistory({ initialEntries: [hrefOf(at?.search ?? (isTiles ? null : {}))] }) });
  const here = () => (router.state.location.pathname === "/openbot" ? openbotSearchFromUrl(router.state.location.search as Record<string, unknown>) : null);
  /** Set while the page follows another place, so it doesn't answer. */
  let following = false;
  router.subscribe("onResolved", () => {
    if (following) return;
    const search = here();
    if (search === null) return;
    void t3.call("go", { search, by: me } satisfies Place);
    if (isTiles) void t3.open("page");
  });
  t3.on("place", async (next: Place | null) => {
    if (!next || next.by === me || (next.search === null && !isTiles) || same(next.search, here())) return;
    following = true;
    try { router.history.replace(hrefOf(next.search)); await router.load(); } finally { setTimeout(() => { following = false; }, 0); }
  });
  // A closing page keeps its place in the server part, so the next one opens where you left off.
  if (!isTiles) void t3.call("go", { search: here(), by: me } satisfies Place);
  await Promise.all([router.load(), whenLocaleReady()]);
  const wrap = (content: ReactNode) => <I18nProvider><AppAtomRegistryProvider><OpenBotProvider>{content}</OpenBotProvider></AppAtomRegistryProvider></I18nProvider>;
  createRoot(document.getElementById("root")!).render(<StrictMode>{wrap(<RouterProvider router={router as never} />)}</StrictMode>);
}
