"use client";

import { useEffect } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

// Content that rises into view as the visitor scrolls, on every shop page.
const RISE = [
  ".home-section > .kicker", ".home-section > h2", ".shape-tabs", ".shelf-head", ".shape-row > li", ".product-grid > *",
  ".home-steps li", ".home-story-copy > *", ".related-section > h2", ".perk-strip li", ".ad-film-head > *", ".lookbook-intro > *",
].join(",");
// Photos and films that open from a framed window to full size, tied to the scroll position.
const UNMASK = ".home-story-media img, [data-unmask] video";

/** ScrollEffects adds the site-wide scroll animations and renders nothing. Products load after the page, so a
 * MutationObserver picks up new matching elements (and new routes) instead of a one-time scan. */
export function ScrollEffects() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.registerPlugin(ScrollTrigger);
    const seen = new WeakSet<Element>();
    let triggers: ScrollTrigger[] = [];
    let frame = 0;

    // rise sets up the fade-and-rise for elements not seen before; batching staggers cards that enter together.
    const rise = (elements: HTMLElement[]) => {
      gsap.set(elements, { opacity: 0, y: 48 });
      triggers.push(...ScrollTrigger.batch(elements, {
        start: "top 92%",
        once: true,
        onEnter: (batch) => gsap.to(batch, { opacity: 1, y: 0, duration: 1.1, ease: "expo.out", stagger: 0.08, overwrite: true, clearProps: "opacity,transform" }),
      }));
    };

    // unmask scrubs the media's parent from an inset, rounded window to full bleed while the media settles from a zoom.
    const unmask = (media: HTMLElement) => {
      const frameEl = media.parentElement;
      if (!frameEl) return;
      const tl = gsap.timeline({ scrollTrigger: { trigger: frameEl, start: "top 95%", end: "top 25%", scrub: 0.8 } })
        .fromTo(frameEl, { clipPath: "inset(9% 7% 9% 7% round 28px)" }, { clipPath: "inset(0% 0% 0% 0% round 0px)", ease: "none" }, 0)
        .fromTo(media, { scale: 1.22 }, { scale: 1, ease: "none" }, 0);
      if (tl.scrollTrigger) triggers.push(tl.scrollTrigger);
    };

    const scan = () => {
      frame = 0;
      // Drop triggers whose element left the page (a route change), so they do not pile up.
      triggers = triggers.filter((trigger) => {
        const alive = (trigger.trigger as Element | undefined)?.isConnected;
        if (!alive) trigger.kill();
        return alive;
      });
      const fresh = (selector: string) => gsap.utils.toArray<HTMLElement>(selector).filter((element) => !seen.has(element));
      const risers = fresh(RISE);
      const media = fresh(UNMASK);
      if (!risers.length && !media.length) return;
      [...risers, ...media].forEach((element) => seen.add(element));
      if (risers.length) rise(risers);
      media.forEach(unmask);
      // New content changes the page height, so trigger positions are measured again; only then, to avoid jumps.
      ScrollTrigger.refresh();
    };

    // One scan per animation frame at most, however many nodes React adds.
    const observer = new MutationObserver(() => { frame ||= requestAnimationFrame(scan); });
    observer.observe(document.body, { childList: true, subtree: true });
    scan();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      triggers.forEach((trigger) => trigger.kill());
    };
  }, []);

  return null;
}
