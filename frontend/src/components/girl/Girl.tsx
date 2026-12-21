"use client";

import { useEffect, useId, useRef, useState } from "react";
import gsap from "gsap";
import { frameParts, isThin, rimColour, type FrameParts } from "./frames";

// The drawing's right half is the left half turned over: every x becomes 520 - x.
const flip = (path: string) => path.replace(/(-?[\d.]+)[ ,](-?[\d.]+)/g, (_, x: string, y: string) => `${520 - Number(x)} ${y}`);

const HAIR = "#2b161b";
const SKIN = "#f6c09a";
const SHADE = "#e29f74";
const EYE = "M177 308C178 290 193 282 206 282C223 282 233 294 233 310C231 326 219 332 205 332C189 332 178 325 177 308Z";
const LASH = "M160 290C165 292 170 292 174 291C181 279 194 274 208 275C226 276 237 290 238 308C231 295 221 287 207 287C193 287 183 294 179 306C171 306 163 300 160 290Z";
const LOCK = "M138 306C104 336 98 372 116 402C134 432 100 452 98 486C96 520 122 548 158 540C142 528 144 510 160 496C186 472 182 444 168 424C156 406 158 396 162 380Z";
const BROW = "M163 247C176 231 203 225 228 235C230 239 228 242 224 242C203 237 184 241 169 252C164 254 161 251 163 247Z";
const LID = "M170 268L240 268L240 298C220 290 190 290 170 302Z";

const line = { stroke: "#1b0f12", strokeWidth: 4.5, strokeLinejoin: "round", strokeLinecap: "round" } as const;
const strand = { fill: "none", stroke: "#6a3a3e", strokeWidth: 4, strokeLinecap: "round" } as const;

/** Both draws a path and its mirror image. */
function Both({ d, ...rest }: React.SVGProps<SVGPathElement>) {
  return <><path d={d} {...rest} /><path d={flip(d ?? "")} {...rest} /></>;
}

/** Eye is one eye with its iris (which looks around) clipped to the white. */
function Eye({ id, side }: { id: string; side: "left" | "right" }) {
  const own = (path: string) => (side === "left" ? path : flip(path));
  const x = side === "left" ? 208 : 312;
  return (
    <g data-part="eye">
      <defs><clipPath id={`${id}-${side}`}><path d={own(EYE)} /></clipPath></defs>
      <path d={own(EYE)} fill="#fff" />
      <g clipPath={`url(#${id}-${side})`}>
        <path d={own(LID)} fill="#d9cfe0" />
        <g data-part="iris">
          <circle cx={x} cy="307" r="20" fill="#4a2413" /><circle cx={x} cy="313" r="12.5" fill="#8a4a22" /><circle cx={x} cy="307" r="10" fill="#1b0f12" />
          <circle cx={x + 6} cy="300" r="5.6" fill="#fff" /><circle cx={x - 6} cy="315" r="2.8" fill="#fff" />
        </g>
      </g>
      <path d={own(LASH)} fill="#1b0f12" />
    </g>
  );
}

type GirlProps = {
  /** shape is one of the shop's shape keys; colour is the product's colour name. */
  shape?: string;
  colour?: string;
  /** sun tints the lenses. */
  sun?: boolean;
  /** half shows her to the waist; the default is only her head, for small circles. */
  half?: boolean;
};

/** Girl is the Bongkey girl, the face of the voice helper: a flat cartoon drawn in code, so she can wear any frame shape
 * and colour. She blinks, looks at the pointer, and moves her lips while the assistant speaks. She is decoration: the
 * text beside her always says the same thing. */
export function Girl({ shape = "round", colour = "Black", sun = false, half = false }: GirlProps) {
  const root = useRef<HTMLSpanElement>(null);
  const id = `girl-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
  // The first frame is drawn by React; later ones are morphed by GSAP, so React must not redraw the paths.
  const [first] = useState<FrameParts>(() => frameParts(shape));
  const drawn = useRef("");

  useEffect(() => {
    const specs = root.current?.querySelector<SVGGElement>("[data-part=specs]");
    const key = `${shape} ${colour} ${sun}`;
    if (!specs || drawn.current === key) return;
    const calm = drawn.current === "" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    drawn.current = key;
    const parts = frameParts(shape);
    const rim = rimColour(colour);
    for (const [name, d] of Object.entries(parts)) {
      gsap.to(specs.querySelector(`[data-frame=${name}]`), { attr: { d }, opacity: name === "bar" && shape !== "aviator" ? 0 : 1, duration: calm ? 0 : 0.6, ease: "expo.out", overwrite: "auto" });
    }
    specs.style.stroke = rim;
    specs.style.strokeWidth = isThin(colour) ? "4" : "6.5";
    specs.querySelectorAll<SVGPathElement>("[data-lens]").forEach((lens) => {
      lens.style.fill = sun ? "#2a2a31" : rim;
      lens.style.fillOpacity = sun ? ".72" : ".07";
    });
    // The new pair drops onto her nose.
    if (!calm) gsap.fromTo(specs, { y: -26, rotation: -5 }, { y: 0, rotation: 0, svgOrigin: "260 300", duration: 0.8, ease: "elastic.out(1,.5)", overwrite: "auto" });
  }, [shape, colour, sun]);

  useEffect(() => {
    const box = root.current;
    if (!box || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const all = (part: string) => [...box.querySelectorAll<SVGGElement>(`[data-part=${part}]`)];
    const [irises, eyes, heads, mouths, brows] = ["iris", "eye", "head", "mouth", "brows"].map(all);
    let pointer: { x: number; y: number; at: number } | null = null;
    let [x, y, level, blinkAt] = [0, 0, 0, 1 + Math.random() * 3];
    const onMove = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY, at: performance.now() }; };

    // live runs on GSAP's shared frame loop, which stops with a hidden tab; it does nothing while she is off screen.
    const live = (time: number) => {
      const place = box.getBoundingClientRect();
      if (!place.width || place.bottom < 0 || place.top > window.innerHeight) return;
      // AssistantProvider marks when she speaks and sets --voice (0 to 1). The recorded greeting has no --voice, so her
      // lips get a small beat of their own; they stay still while the customer talks.
      const page = document.documentElement;
      const beat = 0.4 * Math.abs(Math.sin(time * 11) * Math.sin(time * 6.7));
      const voice = page.hasAttribute("data-assistant-talking") ? Math.max(Number(page.style.getPropertyValue("--voice")) || 0, beat) : 0;
      level += (voice - level) * 0.3;
      const idle = !pointer || performance.now() - pointer.at > 3500;
      const dx = idle || !pointer ? Math.sin(time * 0.7) * 300 : pointer.x - place.left - place.width / 2;
      const dy = idle || !pointer ? 0 : pointer.y - place.top - place.height / 2;
      const far = Math.hypot(dx, dy) || 1;
      const pull = Math.min(1, far / 260);
      x += ((dx / far) * pull * 8 - x) * 0.12;
      y += ((dy / far) * pull * 4.5 - y) * 0.12;
      if (time > blinkAt + 0.2) blinkAt = time + 2 + Math.random() * 3.5;
      const open = time > blinkAt ? Math.min(1, Math.max(0.08, Math.abs((time - blinkAt) / 0.1 - 1))) : 1;
      const speak = 1 + level * 0.9;
      const set = (parts: SVGGElement[], transform: string) => parts.forEach((part) => part.setAttribute("transform", transform));
      set(irises, `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
      set(eyes, `translate(0 ${(307 * (1 - open)).toFixed(1)}) scale(1 ${open.toFixed(3)})`);
      set(heads, `rotate(${(x * 0.28 + Math.sin(time * 1.1) * 0.8).toFixed(2)} 260 520)`);
      set(mouths, `translate(0 ${(392 * (1 - speak)).toFixed(1)}) scale(1 ${speak.toFixed(3)})`);
      set(brows, `translate(0 ${(-level * 5).toFixed(1)})`);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    gsap.ticker.add(live);
    return () => {
      window.removeEventListener("pointermove", onMove);
      gsap.ticker.remove(live);
    };
  }, []);

  return (
    <span ref={root} className="girl" aria-hidden="true">
      <svg viewBox={half ? "50 84 420 556" : "70 88 380 440"}>
        <g data-part="head">
          <path d="M258 92C168 86 112 150 114 240C115 284 84 300 82 342C80 378 104 392 98 426C92 458 66 466 72 506C77 538 108 542 128 528L392 528C412 542 443 538 448 506C454 466 428 458 422 426C416 392 440 378 438 342C436 300 405 284 406 240C408 150 350 86 258 92Z" fill={HAIR} {...line} />
        </g>
        <path d="M206 500C160 512 108 526 84 560C66 588 60 626 58 668L462 668C460 626 454 588 436 560C412 526 360 512 314 500Z" fill="#ff6a4d" {...line} />
        <Both d="M84 560C66 588 60 626 58 668L104 668C102 634 112 602 130 580C112 572 96 566 84 560Z" fill="#e04f35" />
        <path d="M214 494C214 520 226 548 260 562C294 548 306 520 306 494Z" fill="#fff" {...line} />
        <path d="M230 424C231 466 228 488 216 502C226 530 294 530 304 502C292 488 289 466 290 424Z" fill="#eeb389" {...line} />
        <path d="M231 430C248 446 272 446 289 430L290 462C274 478 246 476 231 458Z" fill="#cf8558" />
        <Both d="M200 490C174 502 176 534 206 558C226 574 246 580 260 582C262 572 260 564 258 560C232 550 214 528 212 498Z" fill="#ff8265" {...line} />
        <Both d="M228 576C226 596 229 606 226 630" fill="none" stroke="#fff" strokeWidth={5} strokeLinecap="round" />
        <Both d="M221 632L231 632L231 650L221 650Z" fill="#fff" {...line} />
        <g data-part="head">
          <Both d={LOCK} fill={HAIR} {...line} />
          <Both d="M132 344C116 366 120 386 134 404C150 428 122 452 116 476C112 494 118 510 126 520" {...strand} />
          <Both d="M152 372C172 372 172 402 152 402C132 402 132 372 152 372Z" fill="none" stroke="#f5b81f" strokeWidth={6} />
          <path d="M154 262C152 330 164 378 202 412C224 431 242 440 260 440C278 440 296 431 318 412C356 378 368 330 366 262C364 200 320 166 260 166C200 166 156 200 154 262Z" fill={SKIN} {...line} />
          <path d="M154 262C156 226 172 200 196 186C196 218 178 246 170 262C166 300 166 340 178 380C160 350 153 312 154 262Z" fill={SHADE} />
          <path d="M366 262C364 226 348 200 324 186C326 218 342 246 350 262C354 300 354 340 342 380C360 350 367 312 366 262Z" fill={SHADE} />
          <Both d="M166 356C166 343 202 343 202 356C202 369 166 369 166 356Z" fill="#f4705f" opacity=".5" />
          <Both d="M177 361L182 351M187 361L192 351" stroke="#d9503f" strokeWidth={3} strokeLinecap="round" />
          <Eye id={id} side="left" />
          <Eye id={id} side="right" />
          <path d="M264 346C271 354 268 363 256 362" fill="none" stroke="#b5673f" strokeWidth={4.5} strokeLinecap="round" />
          <circle cx="274" cy="357" r="3.4" fill="#ffcf3f" stroke="#1b0f12" strokeWidth={1.4} />
          <g data-part="mouth">
            <path d="M230 384C246 391 274 391 290 384C290 408 276 421 260 421C244 421 230 408 230 384Z" fill="#8c1f32" {...line} />
            <path d="M235 388C250 393 270 393 285 388C284 392 283 395 282 397C268 401 252 401 238 397C237 395 236 392 235 388Z" fill="#fff" />
            <path d="M243 413C248 403 272 403 277 413C268 420 252 420 243 413Z" fill="#ff7f86" />
          </g>
          <path d="M240 96C158 92 108 152 112 244C112 284 120 318 138 350C150 318 148 282 166 254C204 238 238 196 248 148C268 196 312 236 354 254C372 282 370 318 382 350C400 318 408 284 408 244C412 148 344 84 240 96Z" fill={HAIR} {...line} />
          {["M244 106C234 160 196 206 152 232", "M214 112C192 156 162 188 132 214", "M262 108C282 160 322 204 366 230", "M300 112C332 148 362 182 388 214"].map((d) => <path key={d} d={d} {...strand} />)}
          <path d="M140 190C150 154 176 126 208 114C188 142 166 168 140 190Z" fill="#6a3a3e" />
          <g data-part="brows"><Both d={BROW} fill={HAIR} /></g>
          <g data-part="specs" fill="none" stroke="#17161a" strokeWidth={6.5} strokeLinecap="round" strokeLinejoin="round">
            <path data-frame="left" data-lens="" d={first.left} fill="#17161a" fillOpacity=".07" />
            <path data-frame="right" data-lens="" d={first.right} fill="#17161a" fillOpacity=".07" />
            <path data-frame="bridge" d={first.bridge} />
            <path data-frame="bar" d={first.bar} opacity={0} />
            <path data-frame="arms" d={first.arms} />
          </g>
        </g>
      </svg>
    </span>
  );
}
