import { MAC_APPS_LIMIT_CAPABILITY } from "@openbot/contracts/team-protocol/mac-apps-limit-v1";
import { createWebMarketplaceCalls } from "@openbot-renderer/features/web-client/web-marketplace";
import {
  remoteAdminServer,
  serverCanAdminister,
  serverCanManageMcp,
  serverRoleCanAdminister,
  serverSupportsCapability,
} from "@openbot-renderer/features/servers/server-capabilities";
import {
  loadMarketplacePlugins,
  marketplacePluginsForServer,
} from "@openbot-renderer/features/settings/marketplace-plugin-source";
import { MarketplaceModal } from "@openbot-renderer/features/settings/MarketplaceModal";
import { createSignal, onCleanup } from "solid-js";

import { createPageCalls, platform, type SettingsPageProps } from "./SettingsPages";
import { serverSummary } from "./settings-host";

/** The apps of OpenBot's marketplace. T3 Code's own screens show its agents and skills. */
export function AppsPage(props: SettingsPageProps) {
  const { connection, host } = props;
  const server = () => serverSummary(connection.host, connection.granted);
  const [agents, setAgents] = createSignal(connection.agents());
  const { connectors } = createPageCalls(props, server);
  const calls = createWebMarketplaceCalls(
    (input, init) => fetch(`${props.apiBaseUrl}${String(input)}`, init),
    () => host.request,
    // Sign-in pages that only open on the server need OpenBot's view of its browser.
    { canAdminister: () => serverRoleCanAdminister(server()), hostTab: () => false },
  );
  void loadMarketplacePlugins(calls.pluginCatalog);
  connectors.reload();
  onCleanup(
    connection.onHostEvent((event) => {
      if (event.type === "agents-changed") setAgents(connection.agents());
    }),
  );
  // Sign-in pages open in the person's browser, not in a window of this frame.
  window.open = (url) => {
    if (url) props.onOpenLink(String(url));
    return null;
  };
  const managed = () => (serverCanManageMcp(server()) ? server() : undefined);
  const manages = (capability: Parameters<typeof serverCanAdminister>[1]) =>
    serverCanAdminister(server(), capability);
  return (
    <MarketplaceModal
      open
      onOpenChange={() => undefined}
      calls={{ ...calls, openUrl: async (url) => props.onOpenLink(url) }}
      connectors={connectors}
      agents={manages("skills-admin-v1") ? agents() : []}
      activeAgentId=""
      hostServerId={remoteAdminServer(server(), "skills-admin-v1")?.id}
      agentServerId={remoteAdminServer(server(), "agent-install-v1")?.id}
      agentUpdateServerId={remoteAdminServer(server(), "agent-update-v1")?.id}
      xApp={manages("skills-admin-v1") && manages("agent-install-v1")}
      onAgentInstalled={(agent) => props.onOpenAgent(agent.id)}
      plugins={marketplacePluginsForServer(server())}
      pluginServerId={managed()?.id}
      pluginHostName={managed()?.name}
      pluginSignInRelay={serverSupportsCapability(server(), "sign-in-relay-v1")}
      pluginSignInApp={serverSupportsCapability(server(), "mcp-sign-in-app-v1")}
      pluginAccounts={serverSupportsCapability(server(), "mcp-accounts-v1")}
      pluginAccess={manages("mcp-access-v1")}
      t3CodeFind={manages("t3-code-v1")}
      macOS={platform() === "darwin"}
      macAppsUnavailable={serverSupportsCapability(server(), MAC_APPS_LIMIT_CAPABILITY)}
    />
  );
}
