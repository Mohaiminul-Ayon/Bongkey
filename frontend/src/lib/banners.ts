"use client";

import { useEffect, useState } from "react";
import { assetUrl, fetchBanners, type ShopBanners } from "@/lib/api";

// One request per visit: the header's notice, the home page and the shop pages all read the same answer.
let loaded: Promise<ShopBanners> | null = null;

/** forgetBanners makes the next shop page ask the server again; the admin page calls it after a change. */
export function forgetBanners() {
  loaded = null;
}

/** useBanners reads the notice and today's banners; null while loading. A failed request counts as "none", and the next
 * page tries again. */
export function useBanners() {
  const [shop, setShop] = useState<ShopBanners | null>(null);
  useEffect(() => {
    let active = true;
    loaded ??= fetchBanners();
    loaded.then((value) => { if (active) setShop(value); }).catch(() => {
      loaded = null;
      if (active) setShop({ notice: "", banners: [] });
    });
    return () => { active = false; };
  }, []);
  return shop;
}

/** Tone is what a photo needs from the page: the fade behind the words, the words' colour, and the menu's colour. */
export type Tone = { fade: string; words: string; menu: string };

const DARK_INK = "#141414";
const plain: Tone = { fade: "#0d0b09", words: "#ffffff", menu: "#ffffff" };
const tones = new Map<string, Promise<Tone>>();

/** photoTone reads the colours of a banner photo's lower left (where the words sit) and top (where the menu sits), so
 * any upload stays readable. A photo that cannot be read gets white words on a dark fade. */
export function photoTone(url: string) {
  const src = assetUrl(url);
  let tone = tones.get(src);
  if (!tone) {
    tone = readTone(src).catch(() => plain);
    tones.set(src, tone);
  }
  return tone;
}

/** readTone samples a 40 by 30 copy of the photo. */
async function readTone(src: string): Promise<Tone> {
  const image = new Image();
  // The API allows the shop's own address, so the canvas may read an uploaded photo.
  image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 40;
  canvas.height = 30;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return plain;
  context.drawImage(image, 0, 0, 40, 30);
  // average is the mean colour of one box of the small copy, and how light it looks (0-255).
  const average = (x: number, y: number, width: number, height: number) => {
    const { data } = context.getImageData(x, y, width, height);
    const mean = [0, 1, 2].map((channel) => {
      let sum = 0;
      for (let index = channel; index < data.length; index += 4) sum += data[index];
      return sum / (data.length / 4);
    });
    return { mean, light: 0.21 * mean[0] + 0.72 * mean[1] + 0.07 * mean[2] };
  };
  const low = average(0, 22, 26, 8);
  const top = average(0, 0, 40, 4);
  const dark = low.light < 128;
  // On a dark photo the fade is made darker still, so white words always stand out.
  return {
    fade: `rgb(${low.mean.map((value) => Math.round(dark ? value * 0.32 : value)).join(" ")})`,
    words: dark ? "#ffffff" : DARK_INK,
    menu: top.light < 128 ? "#ffffff" : DARK_INK,
  };
}

/** toneStyle hands a tone to the banner styles; --off is the colour of the words on the button. */
export function toneStyle(tone: Tone = plain) {
  return { "--w": tone.fade, "--on": tone.words, "--off": tone.words === "#ffffff" ? DARK_INK : "#ffffff" } as React.CSSProperties;
}
