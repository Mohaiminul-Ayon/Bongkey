"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { shapePicture, type FrameShape, type ShapeKind, type ShopSection } from "@/lib/api";

const kinds: { key: ShapeKind; label: string }[] = [
  { key: "eyeglasses", label: "Eyeglasses" },
  { key: "sunglasses", label: "Sunglasses" },
];

/** ShapeShelf shows a scrollable row of all shape tiles for eyeglasses or sunglasses. Every shape shows even without
 * frames (owner's choice); the shop then says none are in yet. */
export function ShapeShelf({ section, shapes }: { section: ShopSection; shapes: FrameShape[] }) {
  const [kind, setKind] = useState<ShapeKind>("eyeglasses");
  const row = useRef<HTMLUListElement>(null);
  if (shapes.length === 0) return null;

  // scroll moves the row by most of its visible width, for mouse users who cannot swipe.
  function scroll(direction: 1 | -1) {
    row.current?.scrollBy({ left: direction * row.current.clientWidth * 0.8, behavior: "smooth" });
  }

  return (
    // The header's Shapes link jumps here.
    <section id="shapes" className="home-section" aria-labelledby="shape-title">
      <h2 id="shape-title" className="display section-title">{section.title} <em>{section.accent}</em></h2>
      <div className="tab-pills" role="group" aria-label="Show shapes for">
        {kinds.map((item) => (
          <button key={item.key} type="button" aria-pressed={kind === item.key} onClick={() => setKind(item.key)}>{item.label}</button>
        ))}
      </div>
      <ul ref={row} className="shape-row">
        {shapes.map((shape) => (
          <li key={shape.key}>
            <Link className="shape-tile" href={`/products?type=${kind}&shape=${shape.key}`}>
              <span className="shape-tile-image"><img alt="" src={shapePicture(shape, kind)} loading="lazy" /></span>
              <span className="shape-tile-name display">{shape.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="shape-arrows">
        <button type="button" aria-label="Previous shapes" onClick={() => scroll(-1)}><ChevronLeft aria-hidden="true" /></button>
        <button type="button" aria-label="More shapes" onClick={() => scroll(1)}><ChevronRight aria-hidden="true" /></button>
      </div>
    </section>
  );
}
