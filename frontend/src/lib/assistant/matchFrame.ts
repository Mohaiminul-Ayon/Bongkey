// Matches a frame name the customer said to the shop's frames. Speech recognition often mishears names
// ("silver green" for "Sylhet Green"), so words count as matching when they are close, not only when equal.

export type NamedFrame = { slug: string; name: string; color?: string };

// Words every frame shares or that say nothing about which frame is meant.
const IGNORED = new Set(["bongkey", "frame", "frames", "glass", "glasses", "the", "a", "show", "me", "open", "er", "ta", "ti"]);

/** words lowercases text and keeps the meaningful words. */
function words(text: string) {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 1 && !IGNORED.has(word));
}

/** distance is the Levenshtein edit distance between two words. */
function distance(a: string, b: string) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/** close says whether a heard word is the same word or a likely mishearing of it (half the letters right or better). */
function close(heard: string, word: string) {
  if (heard === word) return true;
  if (Math.min(heard.length, word.length) < 4) return false;
  return distance(heard, word) <= Math.max(heard.length, word.length) / 2;
}

/** scoreFrame counts heard words found in the name (2 points) or the colour (1 point). A word many names share says
 * less about which frame is meant, so each point is divided by how many frames have that word: in "student metal",
 * "student" (one frame) beats "metal" (four frames). */
function scoreFrame(heard: string[], frame: NamedFrame, frames: NamedFrame[]) {
  const name = words(frame.name);
  const color = words(frame.color ?? "");
  return heard.reduce((score, word) => {
    const points = name.some((part) => close(word, part)) ? 2 : color.some((part) => close(word, part)) ? 1 : 0;
    if (!points) return score;
    const sharing = frames.filter((other) => words(`${other.name} ${other.color ?? ""}`).some((part) => close(word, part))).length;
    return score + points / Math.max(1, sharing);
  }, 0);
}

/** matchFrame returns the best frame for what the customer said, or the tied candidates when it cannot choose. */
export function matchFrame(said: string, frames: NamedFrame[]): { best?: NamedFrame; candidates: NamedFrame[] } {
  const heard = words(said);
  if (!heard.length) return { candidates: [] };
  const scored = frames.map((frame) => ({ frame, score: scoreFrame(heard, frame, frames) })).filter((item) => item.score > 0);
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length) return { candidates: [] };
  const top = scored.filter((item) => item.score === scored[0].score).map((item) => item.frame);
  return top.length === 1 ? { best: top[0], candidates: [] } : { candidates: top.slice(0, 3) };
}
