// @ts-nocheck
// Everything refurnish needs from the OpenBot frontend. patch.mjs puts these exports in its slot.
import { Component, useMemo } from "react";
import { useAtomValue } from "@effect/atom-react";
import { OpenBotProvider } from "~/openbot/OpenBotProvider";
import { OpenBotThreadLink } from "~/openbot/useBotsInThreads";
import { OpenBotSidebarSection } from "~/openbot/OpenBotSidebarSection";
import { OpenBotMentionChip, OpenBotMentionIcon } from "~/openbot/OpenBotMention";
import { OPENBOT_MENTION_INSTANCE, openBotMentionsAtom, withOpenBotMentions } from "~/openbot/openBotMentions";
import { openbotSearchFromUrl } from "~/routes/_chat.openbot";
import { SidebarInset } from "~/components/ui/sidebar";
import { OpenBotWorkspaceView } from "~/openbot/OpenBotWorkspaceView";

/** Keeps an error in the bots from taking the whole app down. */
class Guard extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error("OpenBot add-on", error); }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.silent) return null;
    return <div role="alert" className="p-3 text-xs text-muted-foreground">{`OpenBot: ${String(this.state.error?.message ?? this.state.error)}`}</div>;
  }
}

export function Root({ children }) {
  return <OpenBotProvider><Guard silent><OpenBotThreadLink /></Guard>{children}</OpenBotProvider>;
}

export function useItems(items, trigger, environmentId) {
  const mentions = useAtomValue(openBotMentionsAtom);
  const query = trigger?.kind === "path" ? trigger.query : null;
  return useMemo(() => query === null ? items : withOpenBotMentions(items, mentions, environmentId, query), [items, mentions, environmentId, query]);
}

export function Section(props) { return <Guard><OpenBotSidebarSection {...props} /></Guard>; }
export function Chip(props) { return <Guard silent><OpenBotMentionChip {...props} /></Guard>; }
export function Icon(props) { return <Guard silent><OpenBotMentionIcon {...props} /></Guard>; }
export const INSTANCE = OPENBOT_MENTION_INSTANCE;
export const mentionsAtom = openBotMentionsAtom;

export function Page({ search: raw }) {
  const search = openbotSearchFromUrl(raw);
  return <SidebarInset className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden"><Guard key={JSON.stringify(search)}><OpenBotWorkspaceView search={search} /></Guard></SidebarInset>;
}
