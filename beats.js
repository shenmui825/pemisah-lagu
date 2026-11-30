// Kesan rentak: aliran onset (spectral flux) + tempo (autokorelasi) + penjejakan DP (Ellis 2007). Anggap tempo tetap, 4/4.
import { makeFFT } from './chords.js';
const tick = () => new Promise(r => setTimeout(r, 0));

export async function detectBeats(left, right, sr, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  const FS = 11025, N = 1024, HOP = 256;
  const factor = Math.max(1, Math.round(sr / FS)), fs = sr / factor;
  const n = Math.floor(left.length / factor);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; const o = i * factor; for (let j = 0; j < factor; j++) s += left[o + j] + (right ? right[o + j] : left[o + j]); x[i] = s / (2 * factor); }
  const frames = Math.floor((n - N) / HOP) + 1;
  if (frames < 200) return null;
  const rate = fs / HOP, fft = makeFFT(N);
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const re = new Float32Array(N), im = new Float32Array(N);
  const kLo = Math.ceil(40 * N / fs), kHi = Math.min(N / 2 - 1, Math.floor(5000 * N / fs));
  let prev = new Float32Array(N / 2), cur = new Float32Array(N / 2);
  const env = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    const o = t * HOP;
    for (let i = 0; i < N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    let f = 0;
    for (let k = kLo; k <= kHi; k++) { cur[k] = Math.log1p(60 * Math.hypot(re[k], im[k]) / N * 8); const d = cur[k] - prev[k]; if (d > 0) f += d; }
    env[t] = f; [prev, cur] = [cur, prev];
    if (t % 400 === 0) { onProgress(0.7 * t / frames); await tick(); }
  }
  // buang purata tempatan, normal
  const w = Math.round(rate * 0.5), oenv = new Float32Array(frames);
  let acc = 0; const pre = new Float64Array(frames + 1); for (let i = 0; i < frames; i++) pre[i + 1] = pre[i] + env[i];
  for (let i = 0; i < frames; i++) { const a = Math.max(0, i - w), b = Math.min(frames, i + w + 1); oenv[i] = Math.max(0, env[i] - (pre[b] - pre[a]) / (b - a)); }
  let sd = 0; for (let i = 0; i < frames; i++) sd += oenv[i] * oenv[i]; sd = Math.sqrt(sd / frames) + 1e-9;
  for (let i = 0; i < frames; i++) oenv[i] /= sd;

  // tempo: autokorelasi + prior log-Gaussian sekitar 110 BPM
  const lagMin = Math.floor(rate * 60 / 200), lagMax = Math.ceil(rate * 60 / 55);
  const ac = new Float64Array(lagMax + 2);
  for (let l = lagMin - 1; l <= lagMax + 1; l++) { let s = 0; for (let i = l; i < frames; i++) s += oenv[i] * oenv[i - l]; ac[l] = s / (frames - l); }
  let bestL = lagMin, bestS = -Infinity;
  for (let l = lagMin; l <= lagMax; l++) {
    const bpm = 60 * rate / l, prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.8, 2));
    // sokong juga gandaan lag (separuh tempo) supaya tempo stabil
    const s = (ac[l] + 0.5 * (ac[2 * l] || 0)) * prior;
    if (s > bestS) { bestS = s; bestL = l; }
  }
  let tau = bestL;
  { const a = ac[bestL - 1], b = ac[bestL], c = ac[bestL + 1], d = a - 2 * b + c; if (d < 0) tau = bestL + 0.5 * (a - c) / d; }
  const bpm = 60 * rate / tau;

  // DP jejak rentak
  const ALPHA = 100, cum = new Float32Array(frames), from = new Int32Array(frames).fill(-1);
  for (let t = 0; t < frames; t++) {
    let best = 0, bp = -1;
    for (let p = Math.max(0, Math.floor(t - 2 * tau)); p <= Math.floor(t - tau / 2); p++) {
      const sc = cum[p] - ALPHA * Math.pow(Math.log((t - p) / tau), 2);
      if (sc > best || bp < 0) { if (bp < 0 && sc <= 0) { continue; } best = sc; bp = p; }
    }
    cum[t] = oenv[t] + (bp >= 0 ? best : 0); from[t] = bp;
    if (t % 3000 === 0) { onProgress(0.7 + 0.3 * t / frames); await tick(); }
  }
  let end = frames - 1, bv = -Infinity;
  for (let t = Math.max(0, frames - Math.round(tau)); t < frames; t++) if (cum[t] > bv) { bv = cum[t]; end = t; }
  const idx = []; for (let t = end; t >= 0; t = from[t]) { idx.push(t); if (from[t] < 0) break; }
  idx.reverse();
  const toSec = t => (t * HOP + N / 2) / fs;
  const beats = idx.map(toSec);
  if (beats.length < 8) return null;
  // sambung ke belakang & hadapan dengan tempoh purata
  const per = (beats[beats.length - 1] - beats[0]) / (beats.length - 1);
  const dur = left.length / sr;
  while (beats[0] - per >= 0) beats.unshift(beats[0] - per);
  while (beats[beats.length - 1] + per < dur) beats.push(beats[beats.length - 1] + per);
  onProgress(1);
  return { beats, bpm, period: per };
}
