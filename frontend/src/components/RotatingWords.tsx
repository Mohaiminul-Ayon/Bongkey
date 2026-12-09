"use client";

import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";

/** RotatingWords cycles through words in one masked slot: each word rises and un-blurs in, holds, then lifts away.
 * All words share one grid cell, so the slot is as wide as the longest word and nothing around it shifts. Screen
 * readers get the whole list once (label), and reduced-motion visitors see the first word only. */
export function RotatingWords({ words, label, hold = 2.2 }: { words: string[]; label: string; hold?: number }) {
  const slot = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const root = slot.current;
    if (!root || words.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = gsap.context(() => {
      const items = gsap.utils.toArray<HTMLElement>(".rotating-word", root);
      gsap.set(items.slice(1), { yPercent: 110, opacity: 0 });
      const tl = gsap.timeline({ repeat: -1, delay: hold });
      items.forEach((item, index) => {
        const next = items[(index + 1) % items.length];
        tl.to(item, { yPercent: -110, opacity: 0, filter: "blur(6px)", duration: 0.7, ease: "power3.in" })
          .fromTo(next, { yPercent: 110, opacity: 0, filter: "blur(6px)" }, { yPercent: 0, opacity: 1, filter: "blur(0px)", duration: 0.9, ease: "expo.out" }, "-=0.25")
          .to({}, { duration: hold });
      });
    }, root);
    return () => ctx.revert();
    // Keyed on the words' text, not the array, so a parent re-render does not restart the cycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words.join("|"), hold]);

  return (
    <>
      <span className="sr-only">{label}</span>
      <span ref={slot} className="rotating-words" aria-hidden="true">
        {words.map((word) => <span key={word} className="rotating-word">{word}</span>)}
      </span>
    </>
  );
}
