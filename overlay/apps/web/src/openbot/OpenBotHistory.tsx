import { observeResize } from "../lib/observeResize";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { OpenBotTimelineItem } from "./openbotTimeline";

const PAGE = 24;
class Position {
  top = -1;
  readonly heights = new Map<string, number>();
  save(top: number) {
    this.top = top;
  }
}
const positions = new Map<string, Position>();

export function rememberPosition(key: string) {
  const position = positions.get(key) ?? new Position();
  positions.delete(key);
  positions.set(key, position);
  if (positions.size > 24) positions.delete(positions.keys().next().value!);
  return position;
}

function Page({
  id,
  position,
  count,
  force,
  children,
}: {
  id: string;
  position: Position;
  count: number;
  force: boolean;
  children: () => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- track page visibility in the scroll container
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setVisible(entry.isIntersecting);
      },
      { root: node.parentElement?.parentElement ?? null, rootMargin: "1000px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const mounted = force || visible;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measure mounted content to size its placeholder
  useLayoutEffect(() => {
    const node = ref.current;
    if (!mounted || !node) return;
    return observeResize([node], ([entry]) => {
      if (entry) position.heights.set(id, entry.contentRect.height);
    });
  }, [mounted, position, id]);
  return (
    <div
      ref={ref}
      className="shrink-0"
      style={mounted ? undefined : { height: position.heights.get(id) ?? count * 112 }}
    >
      {mounted ? children() : null}
    </div>
  );
}

export function OpenBotHistory({
  items,
  position,
  target,
  render,
}: {
  items: readonly OpenBotTimelineItem[];
  position: Position;
  target: string | null;
  render: (item: OpenBotTimelineItem) => ReactNode;
}) {
  const pages = [];
  for (let start = 0; start < items.length; start += PAGE) {
    const chunk = items.slice(start, start + PAGE);
    const id = chunk[0]!.key;
    const force =
      start + PAGE >= items.length ||
      (target !== null && chunk.some((item) => item.key === target));
    pages.push(
      <Page key={id} id={id} count={chunk.length} position={position} force={force}>
        {() => chunk.map(render)}
      </Page>,
    );
  }
  return pages;
}
