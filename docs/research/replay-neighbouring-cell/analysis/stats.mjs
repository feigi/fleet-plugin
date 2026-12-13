// Statistics of the replay analysis: bootstrap ranges, exact McNemar, rank correlations with a permutation null, variance share.
// Deterministic (mulberry32); no dependencies. Imported by derive.mjs.

export const BOOT = 2000;
export const PERMS = 1000;
export const SEED = 1;

export const sum = (xs) => xs.reduce((a, b) => a + b, 0);
export const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN);
export const variance = (xs) => { if (xs.length < 2) return NaN; const m = mean(xs); return sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1); };
export const quantile = (sorted, q) => { const k = (sorted.length - 1) * q, f = Math.floor(k), c = Math.min(f + 1, sorted.length - 1); return sorted[f] + (sorted[c] - sorted[f]) * (k - f); };
const sortedNum = (xs) => [...xs].sort((a, b) => a - b);
export const isNum = (x) => typeof x === "number" && Number.isFinite(x);

export function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** average ranks, 1-based */
export function ranks(xs) {
  const idx = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function pearson(a, b) {
  const ma = mean(a), mb = mean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : NaN;
}
/** Spearman rank correlation (Pearson on average ranks); NaN when either side is constant */
export const spearman = (a, b) => (a.length < 2 ? NaN : pearson(ranks(a), ranks(b)));

/** Percentile bootstrap 95% range of stat(items) over resamples of the items; null with fewer than 3 items. */
export function bootRange(items, stat, B = BOOT, seed = SEED) {
  if (items.length < 3) return null;
  const rand = mulberry32(seed), n = items.length, vals = [];
  for (let b = 0; b < B; b++) {
    const s = new Array(n);
    for (let i = 0; i < n; i++) s[i] = items[Math.floor(rand() * n)];
    const v = stat(s);
    if (isNum(v)) vals.push(v);
  }
  if (vals.length < B / 2) return null;
  vals.sort((a, b) => a - b);
  return [quantile(vals, 0.025), quantile(vals, 0.975)];
}

/** Two-sided exact McNemar test on the discordant counts b and c: min(1, 2 * P(X <= min(b, c))), X ~ Binomial(b + c, 1/2). */
export function mcnemarExact(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let pmf = 0.5 ** n, cum = 0;
  for (let i = 0; i <= k; i++) { cum += pmf; pmf = (pmf * (n - i)) / (i + 1); }
  return Math.min(1, 2 * cum);
}

/** Fisher-Yates shuffle of 0..n-1 */
function shuffled(n, rand) {
  const p = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  return p;
}

/**
 * Rank correlations of d with each input column, bootstrap ranges over the pairs, and the permutation null of the largest |rho|
 * over the inputs (d shuffled across the pairs PERMS times, add-one p). Each column is an array aligned with d, null = missing.
 */
export function correlationScan(d, columns, perms = PERMS, boot = BOOT, seed = SEED) {
  const n = d.length;
  const rhoOn = (dv, col, idx) => {
    const xs = [], ys = [];
    for (const i of idx) if (col[i] !== null && col[i] !== undefined) { xs.push(dv[i]); ys.push(col[i]); }
    return { n: xs.length, rho: spearman(xs, ys) };
  };
  const all = Array.from({ length: n }, (_, i) => i);
  const rows = columns.map((col) => {
    const { n: m, rho } = rhoOn(d, col, all);
    let range = null;
    if (m >= 3 && isNum(rho)) {
      const items = all.filter((i) => col[i] !== null && col[i] !== undefined);
      range = bootRange(items, (s) => rhoOn(d, col, s).rho, boot, seed);
    }
    return { n: m, rho, range };
  });
  const defined = rows.filter((r) => isNum(r.rho));
  const observed = defined.length ? Math.max(...defined.map((r) => Math.abs(r.rho))) : NaN;
  let p = null, runs = 0;
  if (n >= 3 && defined.length) {
    const rand = mulberry32(seed);
    let ge = 0;
    for (let k = 0; k < perms; k++) {
      const perm = shuffled(n, rand);
      const dp = perm.map((j) => d[j]);
      let mx = 0;
      for (const col of columns) { const r = rhoOn(dp, col, all).rho; if (isNum(r) && Math.abs(r) > mx) mx = Math.abs(r); }
      if (mx >= observed - 1e-12) ge++;
      runs++;
    }
    p = (1 + ge) / (runs + 1);
  }
  return { rows, observed, p };
}

/** Share of the between-ticket variance of the paired difference that twice the repeat variance does not explain. */
export function varianceShare(d, groups) {
  const vd = variance(d);
  const ss = sum(groups.map((g) => sum(g.map((x) => (x - mean(g)) ** 2))));
  const df = sum(groups.map((g) => g.length - 1));
  const s2 = df > 0 ? ss / df : NaN;
  return { varD: vd, repeatVar: s2, noise: 2 * s2, share: 1 - (2 * s2) / vd };
}
export function varianceShareRange(d, groups, B = BOOT, seed = SEED) {
  if (d.length < 3 || groups.length < 3) return null;
  const rand = mulberry32(seed), vals = [];
  for (let b = 0; b < B; b++) {
    const ds = Array.from({ length: d.length }, () => d[Math.floor(rand() * d.length)]);
    const gs = Array.from({ length: groups.length }, () => groups[Math.floor(rand() * groups.length)]);
    const v = varianceShare(ds, gs).share;
    if (isNum(v)) vals.push(v);
  }
  if (vals.length < B / 2) return null;
  vals.sort((a, b) => a - b);
  return [quantile(vals, 0.025), quantile(vals, 0.975)];
}

