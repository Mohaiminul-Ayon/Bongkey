"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { RotatingWords } from "@/components/RotatingWords";
import { AssistantPill } from "@/components/assistant/AssistantPill";
import { useAssistant } from "@/components/assistant/AssistantProvider";
import { FaceIllustration } from "./FaceIllustration";
import { FRAMES, FRAME_STYLES, type FrameStyle } from "./frameGeometry";
import styles from "./EyewearHero.module.css";

const STYLE_LABELS: Record<FrameStyle, string> = { round: "Round", square: "Square", aviator: "Aviator", rectangle: "Rectangle" };

const FINISHES = [
  { key: "black", label: "Black" },
  { key: "gold", label: "Gold" },
  { key: "brown", label: "Tortoise brown" },
  { key: "crystal", label: "Crystal" },
] as const;
type Finish = (typeof FINISHES)[number]["key"];

// The showcase walks through these pairs until the visitor picks a shape or finish themselves.
const SHOWCASE: [FrameStyle, Finish][] = [["round", "black"], ["square", "brown"], ["aviator", "gold"], ["rectangle", "crystal"]];

type Motion = { morph: (style: FrameStyle) => void; stopShowcase: () => void };

/** EyewearHero is the animated hero: editorial copy, a line-art face whose glasses change shape and finish, and the
 * shape/finish picker. React owns the picked shape and finish; GSAP only animates toward them. */
export function EyewearHero() {
  const root = useRef<HTMLElement>(null);
  const motion = useRef<Motion | null>(null);
  const [frame, setFrame] = useState<FrameStyle>("round");
  const [finish, setFinish] = useState<Finish>("black");
  const { mood, mode, startVoice } = useAssistant();
  // The shape on screen, read when the animations are set up again after a media-query change.
  const frameRef = useRef<FrameStyle>("round");

  // Sets up every animation once. gsap.matchMedia reverts all of it (tweens, ScrollTriggers, inline styles) on unmount
  // or when the reduced-motion / small-screen media queries flip, and then runs the setup again for the new conditions.
  useLayoutEffect(() => {
    const scope = root.current;
    if (!scope) return;
    gsap.registerPlugin(ScrollTrigger, SplitText);
    const mm = gsap.matchMedia(scope);
    let introPlayed = false;

    mm.add({ reduce: "(prefers-reduced-motion: reduce)", small: "(max-width: 767px)", wide: "(min-width: 901px)" }, (context) => {
      const { reduce, small, wide } = context.conditions as { reduce: boolean; small: boolean; wide: boolean };
      const q = gsap.utils.selector(scope);
      const morphTime = reduce ? 0 : 1;

      // applyShape tweens every frame path to a style. The lens clip paths share data-shape, so the glint follows.
      const applyShape = (style: FrameStyle, duration: number) => {
        const geometry = FRAMES[style];
        for (const part of ["left", "right", "bridge", "bar", "hinges"] as const) {
          gsap.to(q(`[data-shape="${part}"]`), { attr: { d: geometry[part] }, duration, ease: "expo.inOut", overwrite: "auto" });
        }
        gsap.to(q('[data-shape="bar"]'), { opacity: style === "aviator" ? 1 : 0, duration: duration * 0.6, overwrite: "auto" });
      };
      // A media-query change reverts the paths to the server-rendered round frame, so restore the picked one at once.
      let shown = frameRef.current;
      applyShape(shown, 0);
      const morph = context.add("morph", (style: FrameStyle) => {
        if (style === shown) return;
        shown = style;
        applyShape(style, morphTime);
        if (!reduce) {
          // A fixed origin (the glasses' centre), not "50% 50%": the frame's box changes size while it morphs, and GSAP
          // shifts an SVG group to make up for a moving origin while it is scaled, which drifted the glasses right
          // a little with every shape change.
          gsap.timeline({ defaults: { svgOrigin: "260 300", smoothOrigin: false, overwrite: "auto" } })
            .to(q("[data-pop]"), { y: -9, scale: 1.02, duration: 0.45, ease: "power2.out" })
            .to(q("[data-pop]"), { y: 0, scale: 1, duration: 0.6, ease: "power2.inOut" });
        }
      }) as (style: FrameStyle) => void;
      let showcase: gsap.core.Tween | null = null;
      motion.current = { morph, stopShowcase: () => { showcase?.kill(); showcase = null; } };
      if (reduce) return () => { motion.current = null; };

      // One pending timer per loop (blink, brows, glance), so finished timers are not kept around.
      const timers = new Map<string, gsap.core.Tween>();
      const later = (key: string, seconds: number, fn: () => void) => {
        timers.get(key)?.kill();
        timers.set(key, gsap.delayedCall(seconds, fn));
      };

      // Intro, once per visit: copy rises line by line, the face draws itself, then the glasses drop onto the nose.
      if (!introPlayed) {
        introPlayed = true;
        const lines = Array.from(scope.querySelectorAll<SVGPathElement>("[data-draw]"));
        lines.forEach((path) => {
          const length = path.getTotalLength();
          gsap.set(path, { strokeDasharray: length, strokeDashoffset: length });
        });
        // The headline arrives letter by letter, rising and un-blurring inside each line's mask; the split is undone after.
        const title = SplitText.create(q("h1")[0], { type: "chars" });
        gsap.timeline({ defaults: { ease: "expo.out" } })
          .from(title.chars, { yPercent: 115, opacity: 0, filter: "blur(10px)", rotate: 4, duration: 1.3, stagger: 0.035, onComplete: () => title.revert() }, 0.1)
          .from(q("[data-fade]"), { y: 20, opacity: 0, duration: 1.1, stagger: 0.08 }, 0.55)
          .to(lines, { strokeDashoffset: 0, duration: 1.8, ease: "power2.inOut", stagger: 0.03, clearProps: "strokeDasharray,strokeDashoffset" }, 0)
          .from(q("[data-eye], [data-brow]"), { opacity: 0, duration: 0.8, ease: "power1.out" }, 1.1)
          .from(q("[data-intro]"), { y: -260, rotation: -8, opacity: 0, duration: 1.6, ease: "back.out(1.15)", svgOrigin: "260 300" }, 1.5);
      }

      // Idle life: slow breathing and a gentle head sway, on separate groups so they never fight the pointer tilt.
      gsap.to(q("[data-breathe]"), { scaleY: 1.008, svgOrigin: "260 640", duration: 3.4, ease: "sine.inOut", yoyo: true, repeat: -1 });
      gsap.fromTo(q("[data-head]"), { rotation: -1 }, { rotation: 1.2, svgOrigin: "260 520", duration: 5.5, ease: "sine.inOut", yoyo: true, repeat: -1 });
      gsap.fromTo(q("[data-glint]"), { x: -60 }, { x: 300, duration: 1.5, ease: "power2.inOut", repeat: -1, repeatDelay: 4.5, delay: 3.4 });

      // Blinks at irregular gaps, with an occasional double blink or a wink with a raised brow.
      const eyes = q("[data-eye]");
      const blink = context.add("blink", () => {
        const roll = Math.random();
        const tl = gsap.timeline({ defaults: { transformOrigin: "50% 50%" }, onComplete: () => later("blink", gsap.utils.random(2.2, 6), blink) });
        if (roll < 0.08) {
          tl.to(eyes[1], { scaleY: 0.08, duration: 0.12, ease: "power2.in" })
            .to(q('[data-brow="left"]'), { y: -5, duration: 0.3, ease: "power2.out", overwrite: "auto" }, 0)
            .to(eyes[1], { scaleY: 1, duration: 0.24, ease: "power2.out" }, "+=0.2")
            .to(q('[data-brow="left"]'), { y: 0, duration: 0.5, ease: "power2.inOut" }, "<");
          return;
        }
        tl.to(eyes, { scaleY: 0.08, duration: 0.07, ease: "power2.in" }).to(eyes, { scaleY: 1, duration: 0.14, ease: "power2.out" });
        if (roll > 0.85) tl.to(eyes, { scaleY: 0.08, duration: 0.07, ease: "power2.in" }, "+=0.08").to(eyes, { scaleY: 1, duration: 0.14, ease: "power2.out" });
      }) as () => void;
      later("blink", 3.4, blink);

      // Brows lift now and then: sometimes both, sometimes one with a slight tilt.
      const brows = context.add("brows", () => {
        const one = Math.random() < 0.4;
        const target = one ? q('[data-brow="right"]') : q("[data-brow]");
        gsap.timeline({ defaults: { overwrite: "auto" }, onComplete: () => later("brows", gsap.utils.random(5, 10), brows) })
          .to(target, { y: -3.5, rotation: one ? -3 : 0, transformOrigin: "50% 50%", duration: 0.45, ease: "power2.out" })
          .to(target, { y: 0, rotation: 0, duration: 0.6, ease: "power2.inOut" }, "+=0.9");
      }) as () => void;
      later("brows", 6, brows);

      // Pointer tracking. The SVG box is cached and re-measured on scroll/resize so pointer moves never force layout.
      const svg = scope.querySelector("svg")!;
      let box = svg.getBoundingClientRect();
      const measure = () => { box = svg.getBoundingClientRect(); };
      const irisX = gsap.quickTo(q("[data-iris]"), "x", { duration: 0.45, ease: "power3.out" });
      const irisY = gsap.quickTo(q("[data-iris]"), "y", { duration: 0.45, ease: "power3.out" });
      gsap.set(q("[data-look]"), { svgOrigin: "260 500" });
      const tilt = small ? null : gsap.quickTo(q("[data-look]"), "rotation", { duration: 1.4, ease: "power3.out" });
      let lastPointer = 0;
      const lookAt = (x: number, y: number) => {
        const dx = x - (box.left + box.width / 2);
        const dy = y - (box.top + box.height * (300 / 640));
        const distance = Math.hypot(dx, dy) || 1;
        const reach = Math.min(1, distance / (box.width * 0.6));
        irisX((dx / distance) * reach * 9);
        irisY((dy / distance) * reach * 4.5);
        tilt?.((dx / distance) * reach * 2.5);
      };
      const onMove = (event: PointerEvent) => {
        if (event.pointerType === "touch") return;
        lastPointer = performance.now();
        lookAt(event.clientX, event.clientY);
      };
      // Phones have no hover, so a tap is where the eyes look.
      const onDown = (event: PointerEvent) => {
        if (event.pointerType !== "touch") return;
        lastPointer = performance.now();
        lookAt(event.clientX, event.clientY);
      };
      // With no pointer for a few seconds the eyes glance around, or back to centre, on their own.
      const glance = () => {
        if (performance.now() - lastPointer > 3000) {
          const centre = Math.random() < 0.35;
          irisX(centre ? 0 : gsap.utils.random(-8, 8));
          irisY(centre ? 0 : gsap.utils.random(-3, 3));
          tilt?.(0);
        }
        later("glance", gsap.utils.random(1.8, 3.6), glance);
      };
      later("glance", 4, glance);
      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerdown", onDown, { passive: true });
      window.addEventListener("scroll", measure, { passive: true });
      window.addEventListener("resize", measure);

      // Showcase: change shape and finish every few seconds, only while the hero is on screen.
      const inView = ScrollTrigger.create({ trigger: scope, start: "top bottom", end: "bottom top" });
      let step = 0;
      const advance = () => {
        if (inView.isActive) {
          step = (step + 1) % SHOWCASE.length;
          setFrame(SHOWCASE[step][0]);
          setFinish(SHOWCASE[step][1]);
        }
        showcase = gsap.delayedCall(4.5, advance);
      };
      showcase = gsap.delayedCall(6.5, advance);

      // Scroll story on wide screens: the hero pins while the copy steps aside, the face fades back and the glasses
      // float forward to the centre, then a closing line appears before the page moves on to the collection.
      if (wide) {
        gsap.timeline({ scrollTrigger: { trigger: scope, start: "top top", end: "+=120%", pin: true, scrub: 0.8, anticipatePin: 1 } })
          .to(q("[data-copy]"), { xPercent: -14, opacity: 0, duration: 0.35, ease: "power2.in" }, 0)
          .to(q("[data-caption]"), { opacity: 0, duration: 0.2 }, 0)
          .to(q("[data-word]"), { scale: 1.35, opacity: 0, duration: 0.5, ease: "power1.in" }, 0.05)
          .to(q("[data-face]"), { opacity: 0.12, duration: 0.45, ease: "power1.inOut" }, 0.1)
          .to(q("[data-stage]"), { xPercent: -40, duration: 0.6, ease: "power2.inOut" }, 0.15)
          .to(q("[data-lift]"), { y: -30, scale: 1.8, svgOrigin: "260 300", duration: 0.6, ease: "power2.inOut" }, 0.15)
          .fromTo(q("[data-outro]"), { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.3, ease: "power2.out" }, 0.62)
          .to({}, { duration: 0.15 });
      } else {
        // Narrow screens skip the pin (mobile browser bars resize the viewport mid-scroll) and keep a light parallax.
        gsap.timeline({ scrollTrigger: { trigger: scope, start: "top top", end: "bottom top", scrub: 0.8 } })
          .to(q("[data-stage]"), { yPercent: 10, scale: 0.92, ease: "none" }, 0)
          .to(q("[data-lift]"), { y: -50, rotation: -6, svgOrigin: "260 300", ease: "none" }, 0)
          .to(q("[data-copy]"), { y: -40, opacity: 0.3, ease: "none" }, 0);
      }
      return () => {
        motion.current = null;
        showcase?.kill();
        timers.forEach((timer) => timer.kill());
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerdown", onDown);
        window.removeEventListener("scroll", measure);
        window.removeEventListener("resize", measure);
      };
    });
    // The CSS keeps the copy and drawing hidden until here, so the server-rendered HTML never flashes before the intro.
    scope.dataset.ready = "";
    return () => mm.revert();
  }, []);

  // GSAP follows React: every shape change, from the picker or the showcase, morphs the frame.
  useEffect(() => {
    frameRef.current = frame;
    motion.current?.morph(frame);
  }, [frame]);

  function pickFrame(style: FrameStyle) {
    motion.current?.stopShowcase();
    setFrame(style);
  }

  function pickFinish(key: Finish) {
    motion.current?.stopShowcase();
    setFinish(key);
  }

  const index = FRAME_STYLES.indexOf(frame);
  const finishLabel = FINISHES.find((item) => item.key === finish)?.label ?? "";

  return (
    <section ref={root} className={styles.hero} aria-labelledby="home-title">
      <div className={styles.copy} data-copy>
        <p className="kicker" data-fade>Bongkey eyewear · Bangladesh</p>
        <h1 id="home-title" className={`display ${styles.title}`}>
          <span className={styles.titleLine} data-reveal><span>See life</span></span>{" "}
          <span className={styles.titleLine} data-reveal><span><em>clearly.</em></span></span>
        </h1>
        <p className={styles.rotator} data-fade>
          Eyewear for <RotatingWords words={["every face", "every day", "every light", "every mood"]} label="every face, every day, every light and every mood." />
        </p>
        <p className={styles.lead} data-fade>Frames for the way you live, chosen with care and delivered across Bangladesh.</p>
        <div className={styles.actions} data-fade>
          <Link className={styles.shop} href="/products">
            <span>Shop collection</span>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><path d="M4 12h15m-6-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
          </Link>
          <Link className="text-link" href={`/products?type=eyeglasses&shape=${frame}`}>{STYLE_LABELS[frame]} frames <span aria-hidden="true">→</span></Link>
        </div>
        <div className={styles.picker} data-fade>
          <div className={styles.group} role="group" aria-label="Frame shape">
            <span className={styles.groupLabel} aria-hidden="true">Shape</span>
            {FRAME_STYLES.map((style) => (
              <button key={style} type="button" className={styles.option} aria-pressed={frame === style} onClick={() => pickFrame(style)}>{STYLE_LABELS[style]}</button>
            ))}
          </div>
          <div className={styles.group} role="group" aria-label="Frame finish">
            <span className={styles.groupLabel} aria-hidden="true">Finish</span>
            {FINISHES.map((item) => (
              <button key={item.key} type="button" className={styles.swatch} data-finish={item.key} aria-label={item.label} title={item.label} aria-pressed={finish === item.key} onClick={() => pickFinish(item.key)} />
            ))}
          </div>
        </div>
      </div>
      <div className={styles.stage} data-stage>
        {/* The wrapper stays for the scroll animation; the key restarts the word's fade-in on every shape change. */}
        <div className={styles.wordWrap} data-word aria-hidden="true">
          <span key={frame} className={styles.word}>{STYLE_LABELS[frame]}</span>
        </div>
        {/* The face is the assistant: one tap starts talking, the same as the Talk to Bongkey button under her. */}
        <button type="button" className={styles.talkTap} aria-label="Talk to Bongkey" onClick={() => { if (mode === "closed") startVoice(); }}>
          <FaceIllustration frame={frame} finish={finish} label={`Line drawing of a face wearing ${finishLabel.toLowerCase()} ${STYLE_LABELS[frame].toLowerCase()} glasses`} mood={mood} />
        </button>
        <AssistantPill inline />
        <p className={styles.caption} data-caption aria-hidden="true">N° 0{index + 1} — {STYLE_LABELS[frame]} · {finishLabel}</p>
        <p className={styles.outro} data-outro aria-hidden="true">Find the frame that&rsquo;s <em>yours.</em></p>
      </div>
    </section>
  );
}
