import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { OpenBotHistory, rememberPosition } from "./OpenBotHistory";
import { buildOpenBotTimeline } from "./openbotTimeline";

it("keeps file-only messages, windows long histories and mounts deep links", async () => {
  const items = buildOpenBotTimeline(
    Array.from({ length: 5000 }, (_, i) => ({
      id: String(i),
      author: "user",
      text: "",
      createdAt: "2026-01-01T10:00:00Z",
      status: "completed",
      attachments: [
        { id: "f", name: "file", kind: "file", size: 1, mimeType: "text/plain", url: null },
      ],
    })),
    {},
  );
  expect(items.length).toBe(5001);
  const position = rememberPosition("test");
  await using _screen = await render(
    <div data-history-test="" style={{ height: 400, overflow: "auto" }}>
      <div>
        <OpenBotHistory
          position={position}
          items={items}
          target="2500"
          render={(item) => <div key={item.key} data-row={item.key} style={{ height: 80 }} />}
        />
      </div>
    </div>,
  );
  expect(document.querySelector('[data-row="2500"]')).toBeTruthy();
  expect(document.querySelector('[data-row="4999"]')).toBeTruthy();
  expect(document.querySelectorAll("[data-row]").length).toBeLessThan(150);
  const viewport = document.querySelector<HTMLElement>("[data-history-test]")!;
  await vi.waitFor(() => expect(document.querySelector('[data-row="1"]')).toBeTruthy());
  viewport.scrollTop = viewport.scrollHeight / 4;
  await vi.waitFor(() => expect(document.querySelector('[data-row="1"]')).toBeNull());
  await vi.waitFor(() =>
    expect(
      Array.from(document.querySelectorAll<HTMLElement>("[data-row]")).some((node) => {
        const row = Number(node.dataset.row);
        return row > 1100 && row < 1400;
      }),
    ).toBe(true),
  );
  position.save(123);
  expect(rememberPosition("test").top).toBe(123);
  expect(rememberPosition("another").top).toBe(-1);
});
