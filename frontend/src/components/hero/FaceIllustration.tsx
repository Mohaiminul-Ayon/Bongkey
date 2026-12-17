import { FRAMES, type FrameStyle } from "./frameGeometry";
import styles from "./EyewearHero.module.css";

// Fixed ids: the hero is shown once per page. Change them if two heroes ever share a page.
const ID = { eyeL: "bk-hero-eye-l", eyeR: "bk-hero-eye-r", lenses: "bk-hero-lenses", glint: "bk-hero-glint" };

const EYE_L = "M176 302C188 288 212 286 226 300C212 312 190 312 176 302Z";
const EYE_R = "M344 302C332 288 308 286 294 300C308 312 330 312 344 302Z";

// Line-art paths. data-draw marks the strokes the intro draws in.
const HAIR = [
  "M148 266C138 172 190 110 262 108C340 106 386 162 374 266",
  "M262 108C236 142 198 170 156 204",
  "M262 108C300 140 340 152 372 210",
  "M240 116C218 150 198 166 168 236",
  "M148 266C136 330 134 400 150 470",
  "M374 266C386 330 388 400 372 470",
  "M196 128C176 160 162 200 156 246",
  "M330 126C352 156 366 196 370 240",
  "M284 112C310 128 334 140 352 168",
];
const FACE = "M152 250C148 336 162 412 212 470C232 492 248 500 260 500C272 500 288 492 308 470C358 412 372 336 368 250";
const EARS = ["M152 300C134 292 130 330 142 352C147 361 152 363 156 360", "M368 300C386 292 390 330 378 352C373 361 368 363 364 360"];
const BODY = ["M222 488C224 530 220 560 206 590C160 600 110 615 62 640", "M298 488C296 530 300 560 314 590C360 600 410 615 458 640", "M226 600C240 618 280 618 294 600"];
const NOSE = "M262 304C258 340 252 366 248 380C254 388 266 390 274 384";
const LIPS = ["M232 428C244 420 254 422 260 425C266 422 276 420 288 428", "M232 428C248 434 272 434 288 428", "M240 436C250 446 270 446 280 436"];
// Lifted lip corners, shown only while listening.
const SMILE = ["M232 428C228 426 226 423 225 420", "M288 428C292 426 294 423 295 420"];
const CREASES = ["M180 291C194 280 212 280 224 290", "M340 291C326 280 308 280 296 290"];

/** Eye is one almond eye: the iris sits in its own group so it can track the pointer while the whole eye scales to blink. */
function Eye({ clip, outline, cx }: { clip: string; outline: string; cx: number }) {
  return (
    <g data-eye>
      <g clipPath={`url(#${clip})`}>
        <g data-iris>
          <circle className={styles.iris} cx={cx} cy={299} r={9} />
          <circle className={styles.pupil} cx={cx} cy={299} r={4.2} />
          <circle className={styles.catchlight} cx={cx + 3} cy={296} r={1.6} />
        </g>
      </g>
      <path className={styles.line} d={outline} />
    </g>
  );
}

/** FaceMood is what the shop assistant is doing; the face shows it with CSS only, so it never fights the GSAP idle motion. */
export type FaceMood = "idle" | "listening" | "talking";

/** FaceIllustration is the hand-drawn-style face and the glasses, all as inline SVG. Animation code finds parts by data-* attributes. */
export function FaceIllustration({ frame, finish, label, mood = "idle" }: { frame: FrameStyle; finish: string; label: string; mood?: FaceMood }) {
  // The d props never change after mount: GSAP morphs the live paths, and React leaves attributes alone when props are equal.
  const start = FRAMES.round;
  return (
    <svg className={styles.art} viewBox="0 0 520 640" role="img" aria-label={label} data-mood={mood}>
      <defs>
        <clipPath id={ID.eyeL}><path d={EYE_L} /></clipPath>
        <clipPath id={ID.eyeR}><path d={EYE_R} /></clipPath>
        <clipPath id={ID.lenses}><path data-shape="left" d={start.left} /><path data-shape="right" d={start.right} /></clipPath>
        <linearGradient id={ID.glint} x1="0" x2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g data-breathe>
        <g data-face>{BODY.map((d) => <path key={d} data-draw className={styles.line} d={d} />)}</g>
        <g data-head>
          <g data-look>
            {/* data-face groups the drawing without the glasses, so the scroll story can fade the face behind them. */}
            <g data-face>
              {HAIR.map((d) => <path key={d} data-draw className={`${styles.line} ${styles.fine}`} d={d} />)}
              <path data-draw className={styles.line} d={FACE} />
              {EARS.map((d) => <path key={d} data-draw className={styles.line} d={d} />)}
              {/* GSAP moves each brow; this wrapper lifts both while listening, so the two never set the same transform. */}
              <g className={styles.browLift}>
                <path data-brow="left" className={styles.brow} d="M164 243C180 229 210 227 234 237" />
                <path data-brow="right" className={styles.brow} d="M356 243C340 229 310 227 286 237" />
              </g>
              {CREASES.map((d) => <path key={d} className={`${styles.line} ${styles.fine}`} d={d} />)}
              <Eye clip={ID.eyeL} outline={EYE_L} cx={201} />
              <Eye clip={ID.eyeR} outline={EYE_R} cx={319} />
              <path data-draw className={styles.line} d={NOSE} />
              <ellipse className={styles.mouth} cx={260} cy={430} rx={24} ry={9} />
              {LIPS.slice(0, 2).map((d) => <path key={d} data-draw className={styles.line} d={d} />)}
              {/* The jaw carries the lower lip, so talking opens the mouth instead of only filling it. */}
              <g className={styles.jaw}><path data-draw className={styles.line} d={LIPS[2]} /></g>
              {SMILE.map((d) => <path key={d} className={`${styles.line} ${styles.smile}`} d={d} />)}
              <circle className={styles.pupil} cx={338} cy={354} r={1.4} />
            </g>
            <g data-lift>
              <g data-intro>
                <g data-pop>
                  <g className={styles.frame} data-finish={finish} data-frame={frame}>
                    <path data-shape="left" className={styles.lens} d={start.left} />
                    <path data-shape="right" className={styles.lens} d={start.right} />
                    <path data-shape="bridge" className={styles.rim} d={start.bridge} />
                    <path data-shape="bar" className={styles.rim} d={start.bar} opacity={0} />
                    <path data-shape="hinges" className={styles.hinge} d={start.hinges} />
                    <g clipPath={`url(#${ID.lenses})`}>
                      <g transform="skewX(-22)">
                        <rect data-glint x={250} y={230} width={34} height={160} fill={`url(#${ID.glint})`} />
                        <rect data-glint x={292} y={230} width={10} height={160} fill={`url(#${ID.glint})`} />
                      </g>
                    </g>
                  </g>
                </g>
              </g>
            </g>
          </g>
        </g>
      </g>
    </svg>
  );
}
