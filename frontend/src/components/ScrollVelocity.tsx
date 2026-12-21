"use client";

import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import gsap from "gsap";

// A GSAP port of React Bits' ScrollVelocity (https://reactbits.dev), trimmed to the options the home page uses.
// Rows drift on their own, speed up, lean and stretch with the scroll speed, and can be dragged and thrown.

type Props = {
  texts: ReactNode[];
  /** Pixels per second at rest; odd rows run the other way. */
  velocity?: number;
  /** Degrees the rows lean at full speed. */
  skewWithVelocity?: number;
  /** Fraction the rows stretch taller at full speed. */
  scaleWithVelocity?: number;
  /** Starts the first row in the other direction. */
  reverse?: boolean;
  outlineAlternate?: boolean;
  draggable?: boolean;
  fadeEdges?: boolean;
  /** Extra pixels around the separator. */
  gap?: number;
  separator?: ReactNode;
  copies?: number;
};

type RowProps = Omit<Props, "texts" | "reverse" | "outlineAlternate" | "fadeEdges"> & { text: ReactNode; direction: 1 | -1; outline: boolean };

/** wrap keeps value inside [min, max) so the repeated copies loop seamlessly. */
function wrap(min: number, max: number, value: number) {
  const range = max - min;
  return ((((value - min) % range) + range) % range) + min;
}

/** VelocityRow is one moving line. All per-frame state lives in the effect, so scrolling never re-renders React. */
function VelocityRow({ text, direction, velocity = 50, skewWithVelocity = 0, scaleWithVelocity = 0, draggable = false, gap = 0, separator, copies = 6, outline }: RowProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const firstCopy = useRef<HTMLSpanElement>(null);
  // Drag state is shared with the pointer handlers below.
  const grab = useRef({ active: false, pointerId: -1, lastX: 0, lastTime: 0, velocity: 0, travel: 0, dx: 0 });
  const fling = useRef(0);

  useEffect(() => {
    const track = scroller.current;
    const copy = firstCopy.current;
    if (!track || !copy || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let width = copy.offsetWidth;
    const resize = new ResizeObserver(() => { width = copy.offsetWidth; });
    resize.observe(copy);

    const setX = gsap.quickSetter(track, "x", "px");
    const setSkew = gsap.quickSetter(track, "skewX", "deg");
    const setScale = gsap.quickSetter(track, "scaleY");
    let x = 0, heading = 1, pace = 1, skew = 0, scale = 1, smooth = 0;
    let lastScroll = window.scrollY;

    // tick runs on GSAP's shared frame loop (stopped when the tab is hidden); deltaTime is in milliseconds.
    const tick = (_time: number, deltaTime: number) => {
      const delta = Math.min(deltaTime, 64);
      const seconds = delta / 1000;
      // Scroll speed in px/s, smoothed so a single jumpy frame does not jolt the rows.
      const scrollY = window.scrollY;
      const raw = seconds > 0 ? (scrollY - lastScroll) / seconds : 0;
      lastScroll = scrollY;
      smooth += (raw - smooth) * (1 - Math.exp(-delta / 80));
      const factor = (smooth / 1000) * 5; // 1000 px/s of scrolling = 5x the resting speed, as in the original

      const drag = grab.current;
      pace += ((drag.active ? 0 : 1) - pace) * (1 - Math.exp(-delta / 150));
      if (factor < 0) heading = -1;
      else if (factor > 0) heading = 1;

      let move = heading * direction * velocity * seconds;
      move += heading * move * factor;
      let travel = move * pace + drag.dx;
      drag.dx = 0;
      if (!drag.active && fling.current !== 0) {
        travel += fling.current * seconds;
        fling.current *= Math.exp(-delta / 420);
        if (Math.abs(fling.current) < 4) fling.current = 0;
      }
      x += travel;
      if (width > 0) setX(wrap(-width, 0, x));

      if (!skewWithVelocity && !scaleWithVelocity) return;
      const thrown = drag.active ? drag.velocity : fling.current;
      const scrollSurge = Math.tanh(Math.abs(smooth) / 1600) * pace;
      const throwSurge = Math.tanh(Math.abs(thrown) / 2000);
      const surge = Math.max(scrollSurge, throwSurge);
      const lean = throwSurge > scrollSurge ? Math.sign(thrown) : Math.sign(travel) || direction;
      const ease = 1 - Math.exp(-delta / 110);
      skew += (-lean * skewWithVelocity * surge - skew) * ease;
      scale += (1 + scaleWithVelocity * surge - scale) * ease;
      setSkew(skew);
      setScale(scale);
    };

    gsap.ticker.add(tick);
    return () => {
      gsap.ticker.remove(tick);
      resize.disconnect();
    };
  }, [direction, velocity, skewWithVelocity, scaleWithVelocity]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    Object.assign(grab.current, { active: true, pointerId: event.pointerId, lastX: event.clientX, lastTime: event.timeStamp, velocity: 0, travel: 0, dx: 0 });
    fling.current = 0;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = grab.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.lastX;
    const dt = Math.max(event.timeStamp - drag.lastTime, 1);
    drag.lastX = event.clientX;
    drag.lastTime = event.timeStamp;
    drag.travel += Math.abs(dx);
    drag.dx += dx;
    drag.velocity += ((dx / dt) * 1000 - drag.velocity) * (1 - Math.exp(-dt / 50));
  }

  // On release a quick flick keeps gliding with inertia; a resting finger just lets go.
  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const drag = grab.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    drag.active = false;
    fling.current = event.timeStamp - drag.lastTime > 90 ? 0 : Math.max(-5000, Math.min(5000, drag.velocity));
    drag.velocity = 0;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return (
    <div
      className={`velocity-row${draggable ? " velocity-row--drag" : ""}`}
      onPointerDown={draggable ? onPointerDown : undefined}
      onPointerMove={draggable ? onPointerMove : undefined}
      onPointerUp={draggable ? onPointerUp : undefined}
      onPointerCancel={draggable ? onPointerUp : undefined}
    >
      <div ref={scroller} className={`velocity-track${outline ? " velocity-track--outline" : ""}`}>
        {Array.from({ length: copies }, (_, index) => (
          // Only the first copy is read by screen readers; the rest exist to fill the loop.
          <span key={index} ref={index === 0 ? firstCopy : undefined} aria-hidden={index > 0 ? true : undefined}>
            {text}&nbsp;
            {separator ? <><span style={gap ? { margin: `0 ${gap / 2}px` } : undefined}>{separator}</span>&nbsp;</> : null}
          </span>
        ))}
      </div>
    </div>
  );
}

/** ScrollVelocity renders one moving row per text, alternating direction (and outline, when asked). */
export function ScrollVelocity({ texts, reverse = false, outlineAlternate = false, fadeEdges = false, ...row }: Props) {
  return (
    <div className={`velocity${fadeEdges ? " velocity--fade" : ""}`}>
      {texts.map((text, index) => (
        <VelocityRow key={index} text={text} direction={(index % 2 === 1) !== reverse ? -1 : 1} outline={outlineAlternate && index % 2 === 1} {...row} />
      ))}
    </div>
  );
}
