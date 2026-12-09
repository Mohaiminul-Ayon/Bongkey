// Lens and frame outlines for the hero illustration, in the SVG's 520 x 640 coordinate space.
// Every style is sampled at the same angles, so all path strings hold the same commands and the same count of
// numbers. That is what lets GSAP's attr tween morph one style into another without a morph plugin.

export const FRAME_STYLES = ["round", "square", "aviator", "rectangle"] as const;
export type FrameStyle = (typeof FRAME_STYLES)[number];

export const EYES = { left: 200, right: 320, y: 300 };

const POINTS = 48;
// Indexes into the 48 samples (sample 0 is the top, going clockwise in a nose-on-the-right lens).
const NOSE_TOP = 4;
const NOSE_SIDE = 8;
const OUTER_TOP = 40;

type Spec = { a: number; b: number; n: number; aviator?: boolean };

// a/b are half width/height; n is the superellipse power (2 = ellipse, higher = squarer corners).
const specs: Record<FrameStyle, Spec> = {
  round: { a: 50, b: 50, n: 2 },
  square: { a: 51, b: 46, n: 4.5 },
  aviator: { a: 55, b: 47, n: 2.6, aviator: true },
  rectangle: { a: 57, b: 34, n: 6 },
};

type Point = [number, number];

const signedPow = (value: number, power: number) => Math.sign(value) * Math.abs(value) ** power;
const fmt = (value: number) => value.toFixed(1);

/** lensPoints samples one lens outline; side is 1 for the viewer's left lens (nose to its right) and -1 for the mirror. */
function lensPoints(style: FrameStyle, cx: number, side: 1 | -1): Point[] {
  const { a, b, n, aviator } = specs[style];
  return Array.from({ length: POINTS }, (_, k) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * k) / POINTS;
    const u = signedPow(Math.cos(angle), 2 / n);
    let v = signedPow(Math.sin(angle), 2 / n);
    // Aviator teardrop: a flatter brow line and a bottom that drops deeper toward the nose.
    if (aviator) v = v < 0 ? v * 0.74 : v * (0.92 + 0.34 * (u + 1) / 2);
    return [cx + side * u * a, EYES.y + v * b];
  });
}

/** smoothPath turns closed points into a Catmull-Rom curve written as cubic Béziers. */
function smoothPath(points: Point[]): string {
  const at = (i: number) => points[(i + points.length) % points.length];
  let d = `M${fmt(points[0][0])},${fmt(points[0][1])}`;
  for (let i = 0; i < points.length; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += `C${fmt(p1[0] + (p2[0] - p0[0]) / 6)},${fmt(p1[1] + (p2[1] - p0[1]) / 6)} `
      + `${fmt(p2[0] - (p3[0] - p1[0]) / 6)},${fmt(p2[1] - (p3[1] - p1[1]) / 6)} ${fmt(p2[0])},${fmt(p2[1])}`;
  }
  return `${d}Z`;
}

/** arch draws a curve from a to b that rises by lift in the middle. */
function arch([ax, ay]: Point, [bx, by]: Point, lift: number): string {
  return `M${fmt(ax)},${fmt(ay)}C${fmt(ax + 10)},${fmt(ay - lift)} ${fmt(bx - 10)},${fmt(by - lift)} ${fmt(bx)},${fmt(by)}`;
}

export type FrameGeometry = { left: string; right: string; bridge: string; bar: string; hinges: string };

/** frameGeometry builds every path of one frame style: both lenses, the bridge, the aviator brow bar and the hinges. */
function frameGeometry(style: FrameStyle): FrameGeometry {
  const left = lensPoints(style, EYES.left, 1);
  const right = lensPoints(style, EYES.right, -1);
  const [lx, ly] = left[OUTER_TOP];
  const [rx, ry] = right[OUTER_TOP];
  return {
    left: smoothPath(left),
    right: smoothPath(right),
    bridge: arch(left[NOSE_SIDE], right[NOSE_SIDE], 10),
    bar: arch(left[NOSE_TOP], right[NOSE_TOP], 5),
    hinges: `M${fmt(lx)},${fmt(ly)}L${fmt(lx - 9)},${fmt(ly + 1)}M${fmt(rx)},${fmt(ry)}L${fmt(rx + 9)},${fmt(ry + 1)}`,
  };
}

export const FRAMES = Object.fromEntries(FRAME_STYLES.map((style) => [style, frameGeometry(style)])) as Record<FrameStyle, FrameGeometry>;
