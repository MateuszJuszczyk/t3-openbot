import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { OpenBotAgentSummary } from "./openbot-api.types";
import { openBotMentions, withOpenBotMentions } from "./openBotMentions";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const other = EnvironmentId.make("other");
const bots = openBotMentions([
  { id: "a1", name: "Ops", title: null } as unknown as OpenBotAgentSummary,
]);
const labels = (environmentId: EnvironmentId, environmentIds: readonly EnvironmentId[]) =>
  withOpenBotMentions([], { environmentIds, bots }, environmentId, "op").map(({ label }) => label);

describe("bots in the @ list", () => {
  it("offers bots on every machine whose agents can reach OpenBot", () => {
    expect(labels(local, [local, remote])).toEqual(["Ops"]);
    expect(labels(remote, [local, remote])).toEqual(["Ops"]);
    expect(labels(remote, [remote])).toEqual(["Ops"]);
  });
  it("leaves out machines without it", () => {
    expect(labels(other, [local, remote])).toEqual([]);
    expect(labels(local, [])).toEqual([]);
  });
});
