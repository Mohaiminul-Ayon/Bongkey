"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import styles from "./LensCursor.module.css";

const ZOOM = 2.2;
// Must match .ring[data-mode="lens"] in LensCursor.module.css: the photo is centred on the lens at its full size.
const LENS_SIZE = 150;
// Only mouse screens get the lens: phones have no cursor, and people who ask for less motion keep the plain one.
const LENS_MEDIA = "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

/** photoUnder finds the frame photo under the pointer (the one on top, so a card's hover photo wins), if any. */
function photoUnder(x: number, y: number) {
  for (const element of document.elementsFromPoint(x, y)) {
    if (element instanceof HTMLImageElement && element.closest(".product-visual, .product-gallery") && !element.classList.contains("product-photo-backdrop")
      && element.complete && element.naturalWidth && Number(getComputedStyle(element).opacity) > 0.5) return element;
  }
  return null;
}

/** drawnBox is where the photo's pixels really sit inside its box, after object-fit crops (cover) or letterboxes (contain) it. */
function drawnBox(image: HTMLImageElement) {
  const box = image.getBoundingClientRect();
  const fit = getComputedStyle(image).objectFit;
  if (fit !== "cover" && fit !== "contain") return { left: box.left, top: box.top, width: box.width, height: box.height };
  const pick = fit === "cover" ? Math.max : Math.min;
  const scale = pick(box.width / image.naturalWidth, box.height / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height };
}

/** LensCursor adds a small glass ring that follows the mouse. Over a frame photo it grows into a magnifying lens, over
 * anything clickable it shrinks, so the shop feels like looking through glasses. The normal cursor always stays, so
 * pointing stays exact; the ring never catches clicks. */
export function LensCursor() {
  const pathname = usePathname();
  const ring = useRef<HTMLDivElement>(null);
  const off = pathname.startsWith("/admin");

  useEffect(() => {
    const element = ring.current;
    if (off || !element || !window.matchMedia(LENS_MEDIA).matches) return;
    const target = { x: -100, y: -100 };
    const shown = { x: -100, y: -100 };
    let frame = 0;

    // The ring eases toward the pointer every frame, which gives it a soft trail; it stops when it has caught up.
    const tick = () => {
      shown.x += (target.x - shown.x) * 0.3;
      shown.y += (target.y - shown.y) * 0.3;
      element.style.translate = `${shown.x}px ${shown.y}px`;
      frame = Math.abs(target.x - shown.x) + Math.abs(target.y - shown.y) > 0.2 ? requestAnimationFrame(tick) : 0;
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      target.x = event.clientX;
      target.y = event.clientY;
      element.dataset.visible = "";
      // A button over a photo (a card's Add to bag) wins over the photo, so the lens never hides what is being clicked.
      const top = event.target as Element | null;
      const control = top?.closest("button, select, label, input, textarea, [role=button]");
      const photo = control ? null : photoUnder(event.clientX, event.clientY);
      if (photo) {
        // The lens shows the photo under its centre at ZOOM times its size.
        const box = drawnBox(photo);
        const radius = LENS_SIZE / 2;
        element.dataset.mode = "lens";
        element.style.backgroundImage = `url("${photo.currentSrc || photo.src}")`;
        element.style.backgroundSize = `${box.width * ZOOM}px ${box.height * ZOOM}px`;
        element.style.backgroundPosition = `${radius - (event.clientX - box.left) * ZOOM}px ${radius - (event.clientY - box.top) * ZOOM}px`;
      } else {
        element.dataset.mode = control || top?.closest("a") ? "press" : "";
        element.style.backgroundImage = "";
      }
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const onLeave = () => { delete element.dataset.visible; };

    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      delete element.dataset.visible;
    };
  }, [off]);

  if (off) return null;
  return <div ref={ring} className={styles.ring} aria-hidden="true" />;
}
