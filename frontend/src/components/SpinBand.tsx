"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Mic } from "lucide-react";
import { useAssistant } from "@/components/assistant/AssistantProvider";
import { Button } from "@/components/Button";
import { Girl } from "@/components/girl/Girl";
import { wornFrame } from "@/components/girl/frames";
import { assetUrl, type FrameShape, type ShopSection } from "@/lib/api";
import { formatPrice, type Product } from "@/lib/products";

const TURNS = 13;

/** SpinBand is "Can't pick? Spin it": the Bongkey girl tries on one random frame after another and stops on one the
 * visitor can open. The shape buttons put one shape on her. */
export function SpinBand({ section, products, shapes }: { section: ShopSection; products: Product[]; shapes: FrameShape[] }) {
  const pool = products.filter((product) => product.imageUrl);
  const [slug, setSlug] = useState("");
  // A shape without any frame yet is still drawn on her; the card keeps the last frame.
  const [tried, setTried] = useState("");
  const [spinning, setSpinning] = useState(false);
  const timer = useRef(0);
  const { available, startVoice, mode } = useAssistant();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const frame = pool.find((product) => product.slug === slug) ?? pool[0];
  if (!frame) return null;
  const worn = tried ? { ...wornFrame(frame), shape: tried } : wornFrame(frame);

  /** spin shows random frames, slower each turn. */
  function spin() {
    if (spinning) return;
    const turns = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : TURNS;
    setTried("");
    setSpinning(turns > 1);
    let now = frame.slug;
    let turn = 0;
    const next = () => {
      const others = pool.filter((product) => product.slug !== now);
      now = others.length ? others[Math.floor(Math.random() * others.length)].slug : now;
      setSlug(now);
      turn += 1;
      if (turn < turns) timer.current = window.setTimeout(next, 70 + turn * turn * 1.7);
      else setSpinning(false);
    };
    next();
  }

  /** wear puts one shape on her, with a frame of that shape in the card when the shop has one. */
  function wear(shape: string) {
    const match = pool.find((product) => product.shapes?.[0] === shape) ?? pool.find((product) => product.shapes?.includes(shape));
    if (match) setSlug(match.slug);
    setTried(shape);
  }

  return (
    <section className="spin" aria-labelledby="spin-title">
      <div className="spin-inner">
        <div className="spin-stage"><Girl half shape={worn.shape} colour={worn.colour} sun={worn.sun} /></div>
        <div>
          <h2 id="spin-title" className="display section-title">{section.title} <em>{section.accent}</em></h2>
          {section.text ? <p>{section.text}</p> : null}
          <div className="spin-buttons">
            <Button onClick={spin} disabled={spinning}>Spin a frame</Button>
            {available ? <Button variant="secondary" onClick={startVoice} disabled={mode === "voice"}><Mic aria-hidden="true" size={20} />Talk to her</Button> : null}
          </div>
          {/* Announced only when the spin has stopped, not on every turn. */}
          <div className="spin-result" aria-live={spinning ? "off" : "polite"}>
            <Link className="spin-card" href={`/products/${frame.slug}`}>
              <img src={assetUrl(frame.imageUrl)} alt="" />
              <span><b>{frame.name}</b><small>{frame.color}</small><strong>{formatPrice(frame.price)}</strong></span>
            </Link>
          </div>
          <div className="spin-shapes" role="group" aria-label="Try a shape on her">
            {shapes.map((shape) => <button key={shape.key} type="button" disabled={spinning} aria-pressed={worn.shape === shape.key} onClick={() => wear(shape.key)}>{shape.name}</button>)}
          </div>
        </div>
      </div>
    </section>
  );
}
