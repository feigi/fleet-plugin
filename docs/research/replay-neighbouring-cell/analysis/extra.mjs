#!/usr/bin/env node
// Figures the note quotes that derive.mjs does not print: the Spend ratio per ticket, the judge-free
// first-review measure, the sample sizes a fixed replay set needs. Reads replays.tsv (written by
// derive.mjs). Deterministic (mulberry32 seed 1). Node >= 18, no dependencies.
//   node analysis/extra.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const tsv = (f) => {
  const L = readFileSync(join(dir, f), "utf8").trim().split("\n");
  const H = L[0].split("\t");
  return L.slice(1).map((l) => Object.fromEntries(l.split("\t").map((c, i) => [H[i], c])));
};
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(1);
// two-sided exact binomial (McNemar) p for b, c discordant counts
function mcnemarP(b, c) {
  const n = b + c, k = Math.min(b, c);
  if (n === 0) return 1;
  let s = 0, t = 1;
  for (let i = 0; i <= k; i++) { if (i > 0) t = (t * (n - i + 1)) / i; s += t; }
  return Math.min(1, (2 * s) / 2 ** n);
}

const rows = tsv("replays.tsv").filter((r) => r.repeat === "1");
const by = {};
for (const r of rows) (by[r.ticket] ??= {})[r.cell] = r;
const pairs = Object.values(by).filter((p) => p["task-high"] && p["slow-high"] && p["task-high"].outcome === "pr" && p["slow-high"].outcome === "pr");
console.log(`pairs with a PR on both Cells (repeat 1): ${pairs.length}`);

// Spend ratio, implementer incl. nested subagents
const ratios = pairs.map((p) => +p["task-high"].impl_spend_all / +p["slow-high"].impl_spend_all).sort((a, b) => a - b);
const lr = ratios.map(Math.log);
const m = lr.reduce((a, b) => a + b, 0) / lr.length;
const sd = Math.sqrt(lr.reduce((a, b) => a + (b - m) ** 2, 0) / (lr.length - 1));
console.log(`Spend ratio task-high / slow-high: median ${ratios[Math.floor(ratios.length / 2)].toFixed(2)}, min ${ratios[0].toFixed(2)}, max ${ratios.at(-1).toFixed(2)}, task-high cheaper on ${ratios.filter((x) => x < 1).length} of ${ratios.length}`);
console.log(`log ratio: mean ${m.toFixed(3)} (geometric ratio ${Math.exp(m).toFixed(2)}), sd ${sd.toFixed(3)}`);
for (const d of [0.1, 0.2, 0.3]) console.log(`  pairs for 80% power, 5% two-sided, to see a ${d * 100}% shift of the ratio (normal approximation): ${Math.ceil(((1.96 + 0.8416) * sd / d) ** 2)}`);

// judge-free: did the first review leave a surviving finding?
let a = 0, b = 0, both = 0, neither = 0;
for (const p of pairs) {
  const t = +p["task-high"].review_survived > 0, s = +p["slow-high"].review_survived > 0;
  if (t && !s) a++; else if (!t && s) b++; else if (t && s) both++; else neither++;
}
const n = pairs.length;
console.log(`surviving finding (no Ruling involved): task-high only ${a}, slow-high only ${b}, both ${both}, neither ${neither}; rate task-high ${((a + both) / n * 100).toFixed(1)}%, slow-high ${((b + both) / n * 100).toFixed(1)}%; exact McNemar p = ${mcnemarP(a, b).toFixed(4)}`);

// pairs a fixed set needs: power of the exact McNemar test at the observed discordance rate (12 of 41)
const q = 12 / 41;
const power = (nn, p10, p01, N = 4000) => {
  let hit = 0;
  for (let t = 0; t < N; t++) {
    let x = 0, y = 0;
    for (let i = 0; i < nn; i++) { const u = rand(); if (u < p10) x++; else if (u < p10 + p01) y++; }
    if (x + y > 0 && mcnemarP(x, y) < 0.05) hit++;
  }
  return hit / N;
};
console.log(`failed first review, discordant rate fixed at ${q.toFixed(3)} (12 of 41), power of exact McNemar at 5% two-sided (4000 simulations per cell):`);
for (const d of [0.15, 0.244]) {
  const out = [40, 60, 80, 100, 120].map((nn) => `${nn} pairs ${(power(nn, (q + d) / 2, (q - d) / 2) * 100).toFixed(0)}%`);
  console.log(`  true difference ${(d * 100).toFixed(1)} points: ${out.join(", ")}`);
}
console.log(`  no difference (false positive rate): ${[40, 100].map((nn) => `${nn} pairs ${(power(nn, q / 2, q / 2, 2000) * 100).toFixed(1)}%`).join(", ")}`);
