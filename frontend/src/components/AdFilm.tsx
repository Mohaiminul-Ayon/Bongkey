"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Pause, Play } from "lucide-react";

const FILMS = {
  wide: { src: "/videos/bongkey-ad-wide.mp4", poster: "/videos/bongkey-ad-wide.jpg" },
  tall: { src: "/videos/bongkey-ad-tall.mp4", poster: "/videos/bongkey-ad-tall.jpg" },
};

/** AdFilm is the home page's brand film: the 9:16 cut on phones and the 16:9 cut elsewhere. It plays muted and only
 * while on screen; reduced-motion visitors start it themselves. */
export function AdFilm() {
  const video = useRef<HTMLVideoElement>(null);
  const [film, setFilm] = useState<keyof typeof FILMS | null>(null);
  const [playing, setPlaying] = useState(false);
  // Set when the visitor pauses, so scrolling back into view does not restart it against their wish.
  const pausedByVisitor = useRef(false);

  // Picks the cut once on the client, so the browser downloads only one of the two files.
  useEffect(() => {
    setFilm(window.matchMedia("(max-width: 767px)").matches ? "tall" : "wide");
  }, []);

  // Plays while at least a third of the film is visible and pauses when it leaves, to save data and battery.
  useEffect(() => {
    const element = video.current;
    if (!element || !film) return;
    const autoplay = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) element.pause();
      else if (autoplay && !pausedByVisitor.current) element.play().catch(() => undefined);
    }, { threshold: 0.33 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [film]);

  function toggle() {
    const element = video.current;
    if (!element) return;
    pausedByVisitor.current = !element.paused;
    if (element.paused) element.play().catch(() => undefined);
    else element.pause();
  }

  const source = film ? FILMS[film] : null;

  return (
    <section className="ad-film" aria-labelledby="film-title">
      <div className="ad-film-head">
        <p className="kicker">The Bongkey film</p>
        <h2 id="film-title" className="display">Made to be <em>seen in.</em></h2>
      </div>
      <div className="ad-film-media" data-unmask>
        {/* The film is mood only: its words repeat the page headings, so screen readers skip it. */}
        <video
          ref={video}
          aria-hidden="true"
          muted
          loop
          playsInline
          preload="metadata"
          poster={source?.poster}
          src={source?.src}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        />
        <div className="ad-film-bar">
          <Link className="ad-film-cta" href="/products">Shop the collection <span aria-hidden="true">→</span></Link>
          <button type="button" className="ad-film-toggle" onClick={toggle} aria-label={playing ? "Pause the film" : "Play the film"}>
            {playing ? <Pause aria-hidden="true" size={18} /> : <Play aria-hidden="true" size={18} />}
          </button>
        </div>
      </div>
    </section>
  );
}
