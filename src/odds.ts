function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) r = (r * (n - Math.min(k, n - k) + i)) / i;
  return r;
}

/** Chance of at least `min` hits when drawing `draws` from `size` cards holding `hits`. */
export function atLeast(size: number, hits: number, draws: number, min: number): number {
  return bothAtLeast(size, hits, 0, 0, draws, min, 0);
}

/**
 * Chance of at least `minA` cards of kind A and at least `minB` of kind B in one
 * draw. A card that is both kinds counts towards each.
 */
export function bothAtLeast(size: number, onlyA: number, both: number, onlyB: number, draws: number, minA: number, minB: number): number {
  const n = Math.min(draws, size);
  const rest = size - onlyA - both - onlyB;
  let ways = 0;
  for (let a = 0; a <= Math.min(onlyA, n); a++)
    for (let ab = 0; ab <= Math.min(both, n - a); ab++)
      for (let b = 0; b <= Math.min(onlyB, n - a - ab); b++)
        if (a + ab >= minA && b + ab >= minB) ways += choose(onlyA, a) * choose(both, ab) * choose(onlyB, b) * choose(rest, n - a - ab - b);
  return ways / choose(size, n);
}

export function shuffle<T>(list: T[]): T[] {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
