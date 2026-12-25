/** OpenBot's client from the mod's own folder. In the tiles it only shows: a chat opened there would count as read. */
import type { OpenBotModule } from "~/openbot/openbotModule.types";
import { tryAgainTogether } from "../../connection/again";
import type { Hub } from "../../connection/tunnel";
import { askLong } from "../call";

/** The marketplace's pictures come from the web, which this page doesn't reach. */
const withPicture = async <Item extends { readonly pictureUrl: string | null }>(item: Item): Promise<Item> => ({ ...item, pictureUrl: item.pictureUrl ? await askLong("picture", { url: item.pictureUrl }).catch(() => null) : null });

/** The embed names its build in its first line; a new one gets a new address. */
async function readVersion(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const first = await reader.read();
    await reader.cancel().catch(() => undefined);
    if (!first.value?.length) return null;
    return /^\/\* build (\w+) \*\//.exec(new TextDecoder().decode(first.value).trimStart())?.[1] ?? null;
  } catch {
    return null;
  }
}

let loading: Promise<OpenBotModule> | null = null;
export function loadOpenBotEmbed(): Promise<OpenBotModule> {
  loading ??= (async () => {
    const url = new URL("openbot-embed.mjs", document.baseURI).href, version = await readVersion(url);
    const client = (await import(/* @vite-ignore */ version ? `${url}?v=${version}` : url)) as OpenBotModule;
    return {
      ...client,
      createOpenBotBridge(options) {
        const bridge = client.createOpenBotBridge(options);
        addEventListener("openbot-server", (event) => { const id = (event as CustomEvent).detail; if (typeof id === "string" && bridge.getSnapshot().activeHostId !== id) void bridge.selectHost(id); });
        tryAgainTogether(bridge, (globalThis as unknown as { __T3_OPENBOT_HUB__: Hub }).__T3_OPENBOT_HUB__.hear);
        const { listMarket, readMarket } = bridge.features;
        Object.assign(bridge.features, {
          listMarket: async (...input: Parameters<typeof listMarket>) => { const page = await listMarket(...input); return { ...page, items: await Promise.all(page.items.map(withPicture)) }; },
          readMarket: async (...input: Parameters<typeof readMarket>) => { const detail = await readMarket(...input); return { ...detail, item: await withPicture(detail.item) }; },
        });
        if (document.documentElement.dataset.place === "tiles") Object.assign(bridge, { openAgent: () => undefined, openChannel: () => undefined });
        return bridge;
      },
    };
  })();
  return loading;
}
