/// <reference path="../t3.d.ts" />
/** Pictures large over the whole window, by T3 Code itself: a frame can only fill its own place. */
import { useEffect, useEffectEvent } from "react";

interface Preview { readonly images: readonly { readonly src: string; readonly name: string }[]; readonly index: number }
const asData = async (src: string) => {
  if (src.startsWith("data:")) return src;
  const picture = await (await fetch(src)).blob();
  return new Promise<string>((done, failed) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.onerror = () => failed(reader.error); reader.readAsDataURL(picture); });
};
export function ExpandedImageDialog({ preview, onClose }: { readonly preview: Preview; readonly onClose: () => void }) {
  const show = useEffectEvent(async () => {
    try { await t3.pictures(await Promise.all(preview.images.map(async ({ src, name }) => ({ src: await asData(src), name }))), preview.index); } finally { onClose(); }
  });
  useEffect(() => void show(), []);
  return null;
}
