// Frame outlines for the Bongkey girl. Every shape is sampled at the same 48 angles, so one can turn into another.
// Plain drawing maths; keys are the shop's own shape keys (catalog.FrameShapes).

type Curve = { a: number; b: number; n: number; drop?: boolean; lift?: number; six?: boolean };
type Point = [number, number];

const POINTS = 48;
const curves: Record<string, Curve> = {
  round: { a: 50, b: 50, n: 2 },
  oval: { a: 56, b: 41, n: 2 },
  rectangle: { a: 57, b: 34, n: 6 },
  square: { a: 51, b: 46, n: 4.5 },
  cat_eye: { a: 55, b: 40, n: 3, lift: 17 },
  aviator: { a: 55, b: 47, n: 2.6, drop: true },
  geometric: { a: 55, b: 48, n: 2, six: true },
  wayfarer: { a: 55, b: 43, n: 3.6, lift: 5 },
};

/** lens returns one lens outline around a centre; side mirrors it for the other eye. */
function lens({ a, b, n, drop, lift, six }: Curve, centre: number, side: 1 | -1): Point[] {
  const power = (value: number) => Math.sign(value) * Math.abs(value) ** (2 / n);
  return Array.from({ length: POINTS }, (_, index) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / POINTS;
    let x = power(Math.cos(angle));
    let y = power(Math.sin(angle));
    if (six) {
      const step = Math.PI / 3;
      const radius = (Math.cos(step / 2) / Math.cos((((angle % step) + step) % step) - step / 2)) * 1.06;
      x = Math.cos(angle) * radius;
      y = Math.sin(angle) * radius;
    }
    if (drop) y = y < 0 ? y * 0.74 : y * (0.92 + 0.17 * (x + 1));
    const raise = lift && y < 0.3 ? lift * Math.max(0, -x) ** 2 * (0.3 - y) : 0;
    return [centre + side * x * a, 300 + y * b - raise];
  });
}

/** outline turns the points into one smooth closed path. */
function outline(points: Point[]) {
  const at = (index: number) => points[(index + POINTS) % POINTS];
  let path = `M${at(0)[0].toFixed(1)},${at(0)[1].toFixed(1)}`;
  for (let index = 0; index < POINTS; index++) {
    const [before, from, to, after] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
    const numbers = [
      from[0] + (to[0] - before[0]) / 6, from[1] + (to[1] - before[1]) / 6,
      to[0] - (after[0] - from[0]) / 6, to[1] - (after[1] - from[1]) / 6, to[0], to[1],
    ].map((value) => value.toFixed(1));
    path += `C${numbers.join(",")}`;
  }
  return `${path}Z`;
}

/** arch is a bridge or brow bar between the two lenses. */
function arch(from: Point, to: Point, height: number) {
  return `M${from[0].toFixed(1)},${from[1].toFixed(1)}C${(from[0] + 10).toFixed(1)},${(from[1] - height).toFixed(1)},${(to[0] - 10).toFixed(1)},${(to[1] - height).toFixed(1)},${to[0].toFixed(1)},${to[1].toFixed(1)}`;
}

/** FrameParts are the paths of one pair of glasses. */
export type FrameParts = { left: string; right: string; bridge: string; bar: string; arms: string };

/** frameParts draws the frame for a shape key; an unknown one is drawn as a wayfarer. */
export function frameParts(shape: string): FrameParts {
  const curve = curves[shape] ?? curves.wayfarer;
  const left = lens(curve, 200, 1);
  const right = lens(curve, 320, -1);
  const [l, r] = [left[40], right[40]].map(([x, y]) => [Number(x.toFixed(1)), Number(y.toFixed(1))]);
  return {
    left: outline(left),
    right: outline(right),
    bridge: arch(left[8], right[8], 10),
    bar: arch(left[4], right[4], 5),
    arms: `M${l[0]},${l[1]}L${l[0] - 9},${l[1] + 1}M${r[0]},${r[1]}L${r[0] + 9},${r[1] + 1}`,
  };
}

// The colour named first is the main one: "Tortoise and gold" is a brown frame, "Gold and tortoise" a gold one.
const rims: [RegExp, string][] = [
  [/black/i, "#17161a"], [/rose|pink/i, "#c98a78"], [/green/i, "#2f7a58"], [/wine|red/i, "#a3323c"], [/navy/i, "#34539e"],
  [/gold/i, "#c9a04e"], [/coffee|brown|tort|amber|bronze/i, "#9a5a2c"], [/olive/i, "#7d7a45"], [/blue/i, "#3f8fb8"],
  [/purple|violet/i, "#7a5aa6"], [/silver|smoke|clear|transparent|gr[ae]y|ash|white/i, "#9aa3ad"], [/yellow/i, "#d9a400"],
];

/** rimColour picks the drawn frame's colour from the product's colour name; black when it names none we know. */
export function rimColour(name: string) {
  const named = rims.map(([pattern, colour]) => ({ at: name.search(pattern), colour })).filter((item) => item.at >= 0);
  return named.sort((a, b) => a.at - b.at)[0]?.colour ?? "#17161a";
}

/** isThin says whether a frame is drawn with a fine metal line. */
export function isThin(name: string) {
  return /^(rose )?gold|^silver/i.test(name);
}

/** wornFrame is what the girl needs to know about a product. */
export function wornFrame(product: { shapes?: string[]; color: string; shape: string }) {
  return { shape: product.shapes?.[0] ?? "wayfarer", colour: product.color, sun: product.shape === "sunglass" };
}
