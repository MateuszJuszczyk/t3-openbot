import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import ChatMarkdown from "../components/ChatMarkdown";
import { formatOpenBotThreadLink, parseOpenBotThreadLink } from "./openBotThreadLinks";

const hrefOf = (markdown: string) => /\]\((.*)\)$/.exec(markdown)![1]!;

describe("links to bot threads", () => {
  it("keeps ids and names that need escaping", () => {
    const link = { agentId: "a/1 (x)", taskId: "t?2" };
    const markdown = formatOpenBotThreadLink(link, "Ops [EU]");
    expect(markdown).toMatch(/^\[Ops EU in OpenBot\]\(/);
    expect(parseOpenBotThreadLink(hrefOf(markdown))).toEqual(link);
  });
  it("ignores other and broken links", () => {
    for (const href of [
      "https://example.com",
      "openbot-thread://v1/a1",
      "openbot-thread://v1/a1/",
      "openbot-thread://v1/a1/t/x",
      "openbot-thread://v1/%E0/t",
    ]) {
      expect(parseOpenBotThreadLink(href)).toBeNull();
    }
  });
  it("opens the bot's thread from an agent's message", async () => {
    const text = `Done. ${formatOpenBotThreadLink({ agentId: "a1", taskId: "task-1" }, "Ops")}`;
    await using screen = await render(<ChatMarkdown text={text} cwd={undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "OpenBot thread, Ops in OpenBot" }));
    await expect.poll(() => screen.router?.state.location.pathname).toBe("/openbot");
    expect(screen.router?.state.location.search).toEqual({
      kind: "agent",
      id: "a1",
      task: "task-1",
    });
  });
});
