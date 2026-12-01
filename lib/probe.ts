/**
 * Rank statistics: average ranks under ties, and Spearman's rho.
 * Standard library only.
 */

/**
 * 1-based ranks of `xs` in ascending order, returned in the input's own order.
 * Tied values share the average of the ranks they span: [10, 20, 20] -> [1, 2.5, 2.5].
 */
export function ranks(xs: number[]): number[] {
  const order = xs.map((v, i) => ({ v, i })).sort((p, q) => p.v - q.v);
  const out = new Array<number>(xs.length);
  let k = 0;
  while (k < order.length) {
    let j = k;
    while (j + 1 < order.length && order[j + 1].v === order[k].v) j++;
    const avg = (k + j) / 2 + 1; // mean of the 1-based ranks k+1 .. j+1
    for (let t = k; t <= j; t++) out[order[t].i] = avg;
    k = j + 1;
  }
  return out;
}

/** Pearson correlation; 0 when either vector is constant. */
function pearson(a: number[], b: number[]): number {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma, db = b[i] - mb;
    ab += da * db; aa += da * da; bb += db * db;
  }
  return aa === 0 || bb === 0 ? 0 : ab / Math.sqrt(aa * bb);
}

/**
 * Spearman rank correlation of `a` and `b`: Pearson's r over average ranks.
 * A constant array has no rank variance, so the answer is 0.
 * @throws when the arrays differ in length.
 */
export function spearman(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(`spearman: length mismatch (${a.length} vs ${b.length})`);
  }
  if (a.length < 2) return 0;
  // Clamp guards against float drift landing just outside [-1, 1].
  return Math.max(-1, Math.min(1, pearson(ranks(a), ranks(b))));
}
