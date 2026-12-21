"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type Ref } from "react";
import gsap from "gsap";
import { Pause, Play } from "lucide-react";
import { BannerCopy, BannerMedia, usesTall, useSmallScreen, useTone } from "@/components/BannerParts";
import type { Banner } from "@/lib/api";
import { useBanners } from "@/lib/banners";

const PHOTO_SECONDS = 6;

/** film is the shop's own video. It shows when the owner has no front-page banner on, or when the server is slow. */
const film: Banner = {
  id: 0, place: "home", image_url: "/images/banners/film-wide.jpg", video_url: "/images/banners/film-wide.mp4",
  tall_image_url: "/images/banners/film-tall.jpg", tall_video_url: "/images/banners/film-tall.mp4", focus_x: 22, focus_y: 50,
  title: "", text: "", button: "Shop all frames", link: "/products", starts_on: "", ends_on: "", active: true,
};

type SlideProps = { banner: Banner; on: boolean; small: boolean; playing: boolean; onLength: (seconds: number) => void; ref: Ref<HTMLDivElement> };

/** Slide is one full-page banner. The slide on screen also sets the colour of the menu lying over it (--hero-on). */
function Slide({ banner, on, small, playing, onLength, ref }: SlideProps) {
  const { tone, style } = useTone(banner, small);
  const bare = !banner.title && !banner.text;
  const menu = bare ? "#ffffff" : tone?.menu;
  useEffect(() => {
    if (on && menu) document.documentElement.style.setProperty("--hero-on", menu);
  }, [on, menu]);
  return (
    <div ref={ref} className="slide" data-on={on || undefined} data-tall={usesTall(banner, small) || undefined} data-bare={bare || undefined} style={style}>
      <BannerMedia banner={banner} small={small} playing={playing} onLength={onLength} />
      <BannerCopy banner={banner} />
    </div>
  );
}

/** HeroReel is the front page's full-screen banners: the owner's videos and photos, one after another. A video plays to
 * its end before the next banner wipes in. Visitors can swipe, press a line to jump, or stop it; it never moves by
 * itself for visitors who ask for less motion. */
export function HeroReel() {
  const shop = useBanners();
  const small = useSmallScreen();
  const [late, setLate] = useState(false);
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [lengths, setLengths] = useState<Record<number, number>>({});
  const slides = useRef<(HTMLDivElement | null)[]>([]);
  const shownBefore = useRef(0);
  const direction = useRef<1 | -1>(1);
  const pressed = useRef<{ x: number; y: number } | null>(null);

  const home = shop?.banners.filter((banner) => banner.place === "home") ?? [];
  const banners = home.length ? home : shop || late ? [film] : [];
  const count = banners.length;
  const current = index < count ? index : 0;
  const seconds = lengths[banners[current]?.id] ?? PHOTO_SECONDS;

  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), 1500);
    return () => {
      window.clearTimeout(timer);
      document.documentElement.style.removeProperty("--hero-on");
    };
  }, []);

  /** go moves to a banner, wrapping around at both ends. */
  function go(to: number, towards: 1 | -1) {
    direction.current = towards;
    setIndex((to + count) % count);
  }

  // The clock: one timer per banner on screen, started again whenever the banner, its length or the pause button changes.
  useEffect(() => {
    if (held || count < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) go(current + 1, 1);
    }, seconds * 1000);
    return () => window.clearInterval(timer);
    // go only needs the count, which is listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, held, count, seconds]);

  // The next banner wipes in from the side while its photo settles and the old one slides away.
  useLayoutEffect(() => {
    const from = slides.current[shownBefore.current];
    const to = slides.current[current];
    shownBefore.current = current;
    if (!from || !to || from === to) return;
    const video = to.querySelector("video");
    if (video) video.currentTime = 0;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const side = direction.current;
    const [fromMedia, toMedia] = [from.querySelector(".slide-media"), to.querySelector(".slide-media")];
    const words = to.querySelectorAll(".banner-copy > *");
    gsap.set(from, { visibility: "visible" });
    gsap.set(to, { zIndex: 1 });
    const run = gsap.timeline({ onComplete: () => { gsap.set([from, to, fromMedia, toMedia, words], { clearProps: "visibility,zIndex,clipPath,transform,opacity" }); } })
      .fromTo(to, { clipPath: side > 0 ? "inset(0% 0% 0% 100%)" : "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 1.1, ease: "power3.inOut" }, 0)
      .fromTo(toMedia, { xPercent: side * 22, scale: 1.14 }, { xPercent: 0, scale: 1, duration: 1.35, ease: "power3.out" }, 0.05)
      .to(fromMedia, { xPercent: -side * 16, duration: 1.1, ease: "power3.inOut" }, 0);
    if (words.length) run.fromTo(words, { y: 60, opacity: 0 }, { y: 0, opacity: 1, duration: 0.9, stagger: 0.08, ease: "power3.out" }, 0.5);
    // A quicker next move finishes this one first, so no banner is left half open.
    return () => { run.progress(1).kill(); };
  }, [current]);

  /** onPointerUp turns a sideways swipe into the next or previous banner. */
  function onPointerUp(event: PointerEvent) {
    const start = pressed.current;
    pressed.current = null;
    if (!start || count < 2) return;
    const across = event.clientX - start.x;
    if (Math.abs(across) > 46 && Math.abs(across) > Math.abs(event.clientY - start.y) * 1.3) go(current + (across < 0 ? 1 : -1), across < 0 ? 1 : -1);
  }

  return (
    <section
      className="reel" aria-roledescription="carousel" aria-label="Banners"
      onPointerDown={(event) => { pressed.current = (event.target as Element).closest("a, button") ? null : { x: event.clientX, y: event.clientY }; }}
      onPointerUp={onPointerUp} onPointerCancel={() => { pressed.current = null; }}
    >
      <h1 className="sr-only">Bongkey eyewear</h1>
      {banners.map((banner, position) => (
        <Slide
          key={banner.id} banner={banner} small={small} on={position === current} playing={position === current && !held}
          ref={(element) => { slides.current[position] = element; }}
          onLength={(length) => { if (Number.isFinite(length) && length > 1) setLengths((all) => ({ ...all, [banner.id]: length })); }}
        />
      ))}
      {count > 0 ? (
        <div className="reel-controls" data-held={held || undefined} style={{ "--len": `${seconds}s` } as CSSProperties}>
          {count > 1 ? banners.map((banner, position) => (
            <button key={banner.id} type="button" className="reel-bar" aria-current={position === current} aria-label={`Banner ${position + 1} of ${count}`}
              onClick={() => { if (position !== current) go(position, position > current ? 1 : -1); }}><i key={seconds} /></button>
          )) : null}
          <button type="button" className="reel-hold" aria-label={held ? "Play the banners" : "Stop the banners"} onClick={() => setHeld(!held)}>
            {held ? <Play aria-hidden="true" size={20} fill="currentColor" strokeWidth={0} /> : <Pause aria-hidden="true" size={20} fill="currentColor" strokeWidth={0} />}
          </button>
        </div>
      ) : null}
    </section>
  );
}
