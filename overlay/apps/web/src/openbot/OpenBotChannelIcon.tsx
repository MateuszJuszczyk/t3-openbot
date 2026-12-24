import {
  BookOpenIcon,
  BrainIcon,
  BriefcaseBusinessIcon,
  CalendarClockIcon,
  ChartAreaIcon,
  CodeIcon,
  CreditCardIcon,
  EarthIcon,
  GiftIcon,
  LifeBuoyIcon,
  type LucideIcon,
  MailIcon,
  MegaphoneIcon,
  PaletteIcon,
  SearchIcon,
  ShieldCheckIcon,
  // oxlint-disable-next-line t3code/no-sparkles-icon -- a picture the user picked in OpenBot, not a control
  SparklesIcon,
  StarIcon,
  StoreIcon,
  WorkflowIcon,
  ZapIcon,
} from "lucide-react";
import { createElement, type ReactNode } from "react";

import { cn } from "../lib/utils";
import type { OpenBotChannelSummary } from "./openbot-api.types";

/** The icons OpenBot offers for a channel, by the name it stores. */
const CHANNEL_ICONS = new Map<string, LucideIcon>([
  ["megaphone", MegaphoneIcon],
  ["chart", ChartAreaIcon],
  ["lifebuoy", LifeBuoyIcon],
  ["search", SearchIcon],
  ["briefcase", BriefcaseBusinessIcon],
  ["code", CodeIcon],
  ["globe", EarthIcon],
  ["mail", MailIcon],
  ["calendar", CalendarClockIcon],
  ["gift", GiftIcon],
  ["palette", PaletteIcon],
  ["brain", BrainIcon],
  ["book", BookOpenIcon],
  // oxlint-disable-next-line t3code/no-sparkles-icon -- a picture the user picked in OpenBot, not a control
  ["sparkles", SparklesIcon],
  ["star", StarIcon],
  ["zap", ZapIcon],
  ["shield", ShieldCheckIcon],
  ["store", StoreIcon],
  ["workflow", WorkflowIcon],
  ["card", CreditCardIcon],
]);

/** The picture or icon a channel has in OpenBot, or `fallback` when it has neither. */
export function OpenBotChannelIcon({
  channel,
  size,
  fallback,
}: {
  readonly channel: OpenBotChannelSummary;
  readonly size: number;
  readonly fallback: ReactNode;
}) {
  const rounding = size < 24 ? "rounded-md" : size < 36 ? "rounded-lg" : "rounded-xl";
  if (channel.pictureUrl) {
    return (
      <img
        src={channel.pictureUrl}
        alt=""
        draggable={false}
        className={cn("shrink-0 object-cover", rounding)}
        style={{ width: size, height: size }}
      />
    );
  }
  const glyph = channel.icon ? CHANNEL_ICONS.get(channel.icon.name) : undefined;
  if (!channel.icon || !glyph) return fallback;
  const { color } = channel.icon;
  return (
    <span
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center", rounding)}
      style={{
        width: size,
        height: size,
        color,
        backgroundColor: `color-mix(in oklab, ${color} 26%, transparent)`,
      }}
    >
      {createElement(glyph, { className: "size-[55%]" })}
    </span>
  );
}
