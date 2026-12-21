"use client";

import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Button } from "@/components/Button";
import { ProductCard } from "@/components/ProductCard";
import { assetUrl, type ShopSection } from "@/lib/api";
import type { Product } from "@/lib/products";

/** SunStrip is the sunglasses walk on the home page. On wide screens it pins and scrolls sideways as the visitor scrolls
 * down; phones and reduced-motion visitors swipe it instead. */
export function SunStrip({ section: words, products }: { section: ShopSection; products: Product[] }) {
  const section = useRef<HTMLElement>(null);
  const count = products.length;

  useLayoutEffect(() => {
    const root = section.current;
    if (!root) return;
    gsap.registerPlugin(ScrollTrigger);
    const mm = gsap.matchMedia(root);
    mm.add("(min-width: 901px) and (prefers-reduced-motion: no-preference)", () => {
      const track = root.querySelector<HTMLElement>(".sun-track")!;
      const distance = () => Math.max(0, track.scrollWidth - window.innerWidth);
      gsap.to(track, {
        x: () => -distance(),
        ease: "none",
        scrollTrigger: { trigger: root, start: "top top", end: () => `+=${distance()}`, pin: true, scrub: 0.8, invalidateOnRefresh: true },
      });
    });
    return () => mm.revert();
    // The strip's length changes with the number of cards.
  }, [count]);

  if (!count) return null;
  return (
    // The wrapper stays in place while GSAP moves the pinned section into its own spacer.
    <div>
      <section ref={section} className="sun-strip" aria-labelledby="sun-title">
        <div className="sun-track">
          <div className="sun-intro">
            <h2 id="sun-title" className="display">{words.title} <em>{words.accent}</em></h2>
            {words.text ? <p>{words.text}</p> : null}
            {words.button ? <Button href="/products?type=sunglasses">{words.button}</Button> : null}
          </div>
          {words.image_url ? <figure className="sun-photo"><img src={assetUrl(words.image_url)} alt="" loading="lazy" decoding="async" /></figure> : null}
          {products.map((product) => <ProductCard key={product.slug} product={product} />)}
        </div>
      </section>
    </div>
  );
}
