/* oxlint-disable t3code/no-untranslated-copy -- the label is written into agents' messages */
const PREFIX = "openbot-thread://v1/";

export interface OpenBotThreadLink {
  readonly agentId: string;
  readonly taskId: string;
}

/** A Markdown link that opens a bot's thread in T3 Code. */
export function formatOpenBotThreadLink({ agentId, taskId }: OpenBotThreadLink, name: string) {
  // Characters that would end or restyle the label.
  const label = name.replace(/[\\[\]`<>*_~\s]+/g, " ").trim() || "bot";
  const part = (value: string) =>
    encodeURIComponent(value).replace(/[()]/g, (char) => (char === "(" ? "%28" : "%29"));
  return `[${label} in OpenBot](${PREFIX}${part(agentId)}/${part(taskId)})`;
}

export function parseOpenBotThreadLink(href: string): OpenBotThreadLink | null {
  if (!href.startsWith(PREFIX)) return null;
  const parts = href.slice(PREFIX.length).split("/");
  if (parts.length !== 2) return null;
  try {
    const [agentId, taskId] = parts.map(decodeURIComponent);
    return agentId && taskId ? { agentId, taskId } : null;
  } catch {
    return null;
  }
}
