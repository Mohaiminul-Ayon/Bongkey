"use client";

import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Girl } from "@/components/girl/Girl";
import { wornFrame } from "@/components/girl/frames";
import { ProductVisual } from "@/components/ProductVisual";
import { assetUrl } from "@/lib/api";
import type { Product } from "@/lib/products";

type View = { label: string; photo?: string; zoom?: number; spot?: string };

// Closer looks at the cover photo fill the row when the frame has only a few photos of its own.
const closer = [
  { label: "Left lens", zoom: 2, spot: "18% 48%" },
  { label: "Right lens", zoom: 2, spot: "82% 48%" },
  { label: "Nose bridge", zoom: 2.6, spot: "50% 46%" },
];
const SMALL_PHOTOS = 5;

/** ProductGallery shows one big photo of the chosen colour with a row of small ones: the owner's own photos, closer
 * looks at the first one, and the Bongkey girl wearing the frame. Phones can swipe the big photo. Parents key it by
 * variant so a colour change starts at that colour's first photo. */
export function ProductGallery({ product, shapes }: { product: Product; shapes?: string[] }) {
  const [index, setIndex] = useState(0);
  // An upright photo is shown whole instead of cut to the wide box.
  const [tall, setTall] = useState(false);
  const touchStart = useRef<number | null>(null);
  const photos = [product.imageUrl, ...(product.galleryUrls ?? [])].filter((url): url is string => Boolean(url)).map(assetUrl);
  if (photos.length === 0) return <ProductVisual product={product} />;

  const own: View[] = photos.map((photo, position) => ({ label: `Photo ${position + 1}`, photo }));
  const views: View[] = [...own, ...closer.slice(0, Math.max(0, SMALL_PHOTOS - 1 - own.length)).map((look) => ({ ...look, photo: photos[0] })), { label: "On her" }];
  const view = views[index] ?? views[0];
  const worn = wornFrame({ ...product, shapes: shapes ?? product.shapes });
  const looks = (item: View) => ({ "--zoom": item.zoom ?? 1, "--spot": item.spot ?? "50% 50%" }) as CSSProperties;

  // show wraps around so swiping past the last photo returns to the first.
  const show = (next: number) => setIndex((next + views.length) % views.length);

  /** lookAt keeps the hover zoom on the spot under the mouse. */
  function lookAt(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${((event.clientX - box.left) / box.width) * 100}%`);
    event.currentTarget.style.setProperty("--my", `${((event.clientY - box.top) / box.height) * 100}%`);
  }

  return (
    <>
      <div className="gallery-main" style={looks(view)} data-look={view.photo ? "" : undefined} data-tall={(tall && !view.zoom) || undefined} onPointerMove={lookAt}
        onTouchStart={(event) => { touchStart.current = event.touches[0].clientX; }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          touchStart.current = null;
          if (start === null) return;
          const moved = event.changedTouches[0].clientX - start;
          if (Math.abs(moved) > 40) show(index + (moved < 0 ? 1 : -1));
        }}>
        {view.photo
          ? <img alt={`${product.name}, ${product.color}, ${view.label.toLowerCase()}`} src={view.photo} onLoad={(event) => setTall(event.currentTarget.naturalWidth < event.currentTarget.naturalHeight * 1.1)} />
          : <div className="gallery-girl" role="img" aria-label={`Drawing of the Bongkey girl wearing ${product.name}`}><Girl half shape={worn.shape} colour={worn.colour} sun={worn.sun} /></div>}
        {view.photo ? <span className="gallery-hint" aria-hidden="true">Point to look closer</span> : null}
      </div>
      <div className="gallery-small" role="group" aria-label="Photos">
        {views.map((item, position) => (
          <button key={item.label} type="button" aria-label={item.label} aria-pressed={position === index} style={looks(item)} onClick={() => show(position)}>
            {item.photo ? <img alt="" src={item.photo} loading="lazy" decoding="async" /> : <Girl half shape={worn.shape} colour={worn.colour} sun={worn.sun} />}
          </button>
        ))}
      </div>
    </>
  );
}
