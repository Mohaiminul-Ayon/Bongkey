"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

const FILMS = {
  wide: { src: "/videos/bongkey-ad-wide.mp4", poster: "/videos/bongkey-ad-wide.jpg" },
  tall: { src: "/videos/bongkey-ad-tall.mp4", poster: "/videos/bongkey-ad-tall.jpg" },
};

/** AdFilm is the home page's brand film: the 9:16 cut on phones and the 16:9 cut elsewhere. It loops continuously and
 * muted under a thin editorial grid and a passing light flare; reduced-motion visitors see the still poster instead. */
export function AdFilm() {
  const media = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [film, setFilm] = useState<keyof typeof FILMS | null>(null);
  const [autoplay, setAutoplay] = useState(false);

  // Picks the cut once on the client, so the browser downloads only one of the two files.
  useEffect(() => {
    setFilm(window.matchMedia("(max-width: 767px)").matches ? "tall" : "wide");
    setAutoplay(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  // The grid lines draw across the film as it scrolls into view (the framed opening itself lives in ScrollEffects).
  useLayoutEffect(() => {
    const root = media.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.registerPlugin(ScrollTrigger);
    const ctx = gsap.context(() => {
      gsap.timeline({ scrollTrigger: { trigger: root, start: "top 80%", end: "top 20%", scrub: 0.8 } })
        .from(".ad-film-grid i:nth-child(-n+2)", { scaleY: 0, stagger: 0.1, ease: "none" }, 0)
        .from(".ad-film-grid i:nth-child(n+3)", { scaleX: 0, stagger: 0.1, ease: "none" }, 0.1);
    }, root);
    return () => ctx.revert();
  }, []);

  // Starts playback once the source is set; the autoplay attribute alone can miss a source added after mount.
  useEffect(() => {
    if (film && autoplay) video.current?.play().catch(() => undefined);
  }, [film, autoplay]);

  const source = film ? FILMS[film] : null;

  return (
    <section className="ad-film" aria-labelledby="film-title">
      <div className="ad-film-head">
        <p className="kicker">The Bongkey film</p>
        <h2 id="film-title" className="display">Made to be <em>seen in.</em></h2>
      </div>
      <div ref={media} className="ad-film-media" data-unmask>
        {/* The film is mood only: its words repeat the page headings, so screen readers skip it. */}
        <video ref={video} aria-hidden="true" muted loop playsInline autoPlay={autoplay} preload="metadata" poster={source?.poster} src={source?.src} />
        <div className="ad-film-grid" aria-hidden="true"><i /><i /><i /><i /></div>
        <div className="ad-film-flare" aria-hidden="true" />
        <div className="ad-film-bar">
          <Link className="ad-film-cta" href="/products">Shop the collection <span aria-hidden="true">→</span></Link>
        </div>
      </div>
    </section>
  );
}
