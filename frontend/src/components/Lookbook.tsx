"use client";

import { useLayoutEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

const LOOKS = [
  { src: "/images/lookbook/golden-hour.jpg", width: 1200, height: 1800, alt: "Man in round tortoiseshell sunglasses at sunset", caption: "Golden hour, round frames." },
  { src: "/images/lookbook/warm-tones.jpg", width: 1800, height: 1200, alt: "Brown gradient sunglasses on an orange background", caption: "Warm tones for long days." },
  { src: "/images/lookbook/blue-sky.jpg", width: 1800, height: 1200, alt: "Hand holding black sunglasses up against a blue sky", caption: "Hold them up to the light." },
];

/** Lookbook is the sunglasses edit on the home page. On wide screens it pins and scrolls sideways as the visitor
 * scrolls down, with each photo drifting inside its frame; phones and reduced-motion visitors swipe it instead. */
export function Lookbook() {
  const section = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const root = section.current;
    if (!root) return;
    gsap.registerPlugin(ScrollTrigger);
    const mm = gsap.matchMedia(root);
    mm.add("(min-width: 901px) and (prefers-reduced-motion: no-preference)", () => {
      const track = root.querySelector<HTMLElement>(".lookbook-track")!;
      const distance = () => track.scrollWidth - window.innerWidth;
      const slide = gsap.to(track, {
        x: () => -distance(),
        ease: "none",
        scrollTrigger: { trigger: root, start: "top top", end: () => `+=${distance()}`, pin: true, scrub: 0.8, invalidateOnRefresh: true },
      });
      // Each photo drifts against the slide, so the frames feel like windows onto a deeper scene.
      gsap.utils.toArray<HTMLElement>(".lookbook-photo img", root).forEach((img) => {
        gsap.fromTo(img, { xPercent: -6 }, {
          xPercent: 6,
          ease: "none",
          scrollTrigger: { trigger: img.parentElement, containerAnimation: slide, start: "left right", end: "right left", scrub: true },
        });
      });
    });
    return () => mm.revert();
  }, []);

  return (
    <section ref={section} className="lookbook" aria-labelledby="lookbook-title">
      <div className="lookbook-track">
        <div className="lookbook-intro">
          <p className="kicker">The summer edit</p>
          <h2 id="lookbook-title" className="display">Sun, <em>styled.</em></h2>
          <p>Sunglasses in shapes and tints made for bright Bangladesh days.</p>
          <Link className="text-link" href="/products?type=sunglasses">Shop sunglasses <span aria-hidden="true">→</span></Link>
        </div>
        {LOOKS.map((look, index) => (
          <figure key={look.src} className="lookbook-panel">
            <div className="lookbook-photo" style={{ aspectRatio: `${look.width} / ${look.height}` }}>
              <Image src={look.src} alt={look.alt} width={look.width} height={look.height} sizes="(max-width: 900px) 80vw, 45vw" />
            </div>
            <figcaption><span>0{index + 1}</span>{look.caption}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
