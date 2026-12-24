import { isAvatarMimeType } from "@openbot/contracts/avatar-images";
import type { ChannelSummary } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import {
  CHANNEL_PICTURE_CAPABILITY,
  CHANNEL_PICTURE_ROUTES,
} from "@openbot/contracts/team-protocol/channel-picture-v1";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";

const HOST_PICTURE_SCHEME = "openbot-avatar:";

function pictureVersion(source: string): string | null {
  if (!source.startsWith(HOST_PICTURE_SCHEME)) return null;
  try {
    return new URL(source).searchParams.get("v");
  } catch {
    return null;
  }
}

function decodePicture(value: unknown): string {
  if (
    !isDynamicRecord(value) ||
    !isString(value.mimeType) ||
    !isAvatarMimeType(value.mimeType) ||
    !isString(value.base64)
  )
    throw new Error("The server returned an invalid channel picture.");
  return `data:${value.mimeType};base64,${value.base64}`;
}

/** The uploaded pictures of one server's channels; each is read once, when first asked for. */
export class ChannelPictures {
  private readonly known = new Map<string, { source: string; url: string | null }>();

  constructor(
    private readonly request: TeamApiRequest,
    private readonly granted: readonly string[],
    private readonly loaded: () => void,
  ) {}

  /** The picture as a data URL, or null while it loads and for a channel without one. */
  url(channel: Pick<ChannelSummary, "id" | "imageUrl">): string | null {
    const source = channel.imageUrl;
    const version = source ? pictureVersion(source) : null;
    if (!source || !version || !this.granted.includes(CHANNEL_PICTURE_CAPABILITY)) return null;
    const known = this.known.get(channel.id);
    if (known?.source === source) return known.url;
    const picture: { source: string; url: string | null } = { source, url: null };
    this.known.set(channel.id, picture);
    const query = new URLSearchParams({ channelId: channel.id, v: version });
    void this.request("GET", `${CHANNEL_PICTURE_ROUTES.image}?${query}`, decodePicture).then(
      (url) => {
        if (this.known.get(channel.id) !== picture) return;
        picture.url = url;
        this.loaded();
      },
      // The channel keeps its plain icon until the picture changes or the server reconnects.
      () => undefined,
    );
    return null;
  }
}
