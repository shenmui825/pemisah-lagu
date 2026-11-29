/* Penganalisis Tone: DSP (spektrum, gain, ekor, delay, perbandingan). Tiada kebergantungan. */
/* DSP untuk Penganalisis Tone. Tiada kebergantungan; boleh dijalankan dalam pelayar dan Node. */
const BAND_EDGES = [70, 110, 170, 260, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000];
const BAND_GROUPS = [
  { name: 'Bass', from: 0, to: 2, knob: 'Bass / Low' },
  { name: 'Mid rendah', from: 3, to: 4, knob: 'Low-Mid / Body' },
  { name: 'Mid', from: 5, to: 6, knob: 'Mid' },
  { name: 'Presence', from: 7, to: 8, knob: 'Presence / High-Mid' },
  { name: 'Treble', from: 9, to: 10, knob: 'Treble / High' }
];

function median(a) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/* Bentuk spektrum (dB per jalur, tolak purata supaya hanya bentuk EQ dibandingkan). */
function analyzeSpectrum(x, sr) {
  const N = 4096, H = 2048;
  if (x.length < N) return null;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const starts = [], energies = [];
  let maxE = 0;
  for (let s = 0; s + N <= x.length; s += H) {
    let e = 0;
    for (let i = 0; i < N; i++) e += x[s + i] * x[s + i];
    starts.push(s); energies.push(e);
    if (e > maxE) maxE = e;
  }
  if (maxE <= 0) return null;
  const thr = maxE * Math.pow(10, -3.5);
  const acc = new Float64Array(N / 2 + 1);
  const re = new Float64Array(N), im = new Float64Array(N);
  let used = 0;
  for (let f = 0; f < starts.length; f++) {
    if (energies[f] < thr) continue;
    const s = starts[f];
    for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
    fftInPlace(re, im);
    for (let k = 0; k <= N / 2; k++) acc[k] += re[k] * re[k] + im[k] * im[k];
    used++;
  }
  if (!used) return null;
  const bandsDb = [];
  for (let b = 0; b < BAND_EDGES.length - 1; b++) {
    const lo = Math.max(1, Math.ceil(BAND_EDGES[b] * N / sr));
    const hi = Math.min(N / 2, Math.floor(BAND_EDGES[b + 1] * N / sr) - 1);
    let p = 0, c = 0;
    for (let k = lo; k <= hi; k++) { p += acc[k]; c++; }
    bandsDb.push(10 * Math.log10((c ? p / c / used : 0) + 1e-20));
  }
  const mean = bandsDb.reduce((a, b) => a + b, 0) / bandsDb.length;
  return { bandsDb, shape: bandsDb.map(v => v - mean), frames: used };
}

/* Crest factor median (dB). Lebih rendah = lebih padat/herot. */
function analyzeCrest(x) {
  const W = 2048, H = 1024;
  const rmsA = [], peakA = [];
  let maxR = 0;
  for (let s = 0; s + W <= x.length; s += H) {
    let e = 0, p = 0;
    for (let i = 0; i < W; i++) { const v = x[s + i]; e += v * v; const a = Math.abs(v); if (a > p) p = a; }
    const r = Math.sqrt(e / W);
    rmsA.push(r); peakA.push(p);
    if (r > maxR) maxR = r;
  }
  if (maxR <= 0) return null;
  const gate = maxR * Math.pow(10, -30 / 20);
  const c = [];
  for (let i = 0; i < rmsA.length; i++) if (rmsA[i] >= gate) c.push(20 * Math.log10(peakA[i] / rmsA[i]));
  return c.length ? median(c) : null;
}

function envelopeDb(x, sr) {
  const w = Math.max(1, Math.round(sr * 0.010)), h = Math.max(1, Math.round(sr * 0.005));
  if (x.length < w) return { env: new Float32Array(0), hopSec: h / sr };
  const cum = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) cum[i + 1] = cum[i] + x[i] * x[i];
  const n = Math.floor((x.length - w) / h) + 1;
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = i * h;
    env[i] = 10 * Math.log10((cum[s + w] - cum[s]) / w + 1e-18);
  }
  return { env, hopSec: h / sr };
}

/* Cari hentian not: puncak yang jatuh dropDb dB tanpa not baru. Ukur masa jatuh (ekor) dan pantulan (delay). */
function findEvents(env, hopSec, dropDb) {
  dropDb = dropDb || 20;
  const n = env.length;
  if (n < 50) return [];
  let mx = -Infinity;
  for (let i = 0; i < n; i++) if (env[i] > mx) mx = env[i];
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) e[i] = env[i] - mx;
  const R = Math.round(0.10 / hopSec);
  const maxTail = Math.round(3 / hopSec);
  const minEcho = Math.round(0.08 / hopSec), maxEcho = Math.round(0.95 / hopSec);
  const minOnsetGap = Math.round(0.08 / hopSec);
  const out = [];
  let i = R;
  while (i < n - R) {
    if (e[i] < -35) { i++; continue; }
    let isMax = true;
    for (let j = i - R; j <= i + R; j++) {
      if (j === i) continue;
      if (j < i ? e[j] >= e[i] : e[j] > e[i]) { isMax = false; break; }
    }
    if (!isMax) { i++; continue; }
    let k = i + 1, ok = false;
    const lim = Math.min(n - 1, i + maxTail);
    for (; k <= lim; k++) {
      if (e[k] <= e[i] - dropDb) { ok = true; break; }
      if (k - i >= minOnsetGap && e[k] > e[i] - 3) break;
    }
    if (!ok) { i++; continue; }
    let m = Infinity, echo = null;
    const qEnd = Math.min(n - 5, i + maxEcho);
    for (let q = i + 4; q <= qEnd; q++) {
      if (e[q] < m) m = e[q];
      if (q >= i + minEcho && e[q] > m + 4) {
        if (e[q] > e[i] - 3) break;            // terlalu kuat: not baru, bukan pantulan
        if (e[q] < e[i] - 30) continue;       // terlalu lemah: hampir senyap, abaikan
        let loc = true;
        for (let j = q - 4; j <= q + 4; j++) if (j !== q && e[j] > e[q]) { loc = false; break; }
        if (loc) { echo = { lag: (q - i) * hopSec, rel: e[q] - e[i] }; break; }
      }
    }
    out.push({ t: i * hopSec, tail: (k - i) * hopSec, echo });
    // langkau rantaian pantulan supaya tidak dikira sebagai hentian baru
    const skipTo = Math.min(n - 1, i + Math.round(1.3 / hopSec));
    let j = k;
    while (j < skipTo && e[j] < e[i] - 6) j++;
    i = Math.max(j, k);
  }
  return out;
}

function summarizeEvents(ev) {
  const r = { count: ev.length, tail: null, echoLag: null, echoRel: null, echoFrac: 0 };
  if (!ev.length) return r;
  r.tail = median(ev.map(v => v.tail));
  const we = ev.filter(v => v.echo);
  r.echoFrac = we.length / ev.length;
  if (r.echoFrac >= 0.5 && we.length >= 2) {
    const lags = we.map(v => v.echo.lag), med = median(lags);
    const mad = median(lags.map(l => Math.abs(l - med)));
    if (mad / med < 0.12) {              // delay sebenar mesti konsisten; pantulan rawak bukan delay
      r.echoLag = med;
      r.echoRel = median(we.map(v => v.echo.rel));
    } else r.echoInconsistent = true;
  } else if (r.echoFrac >= 0.5 && we.length === 1) {
    r.echoLag = we[0].echo.lag; r.echoRel = we[0].echo.rel;
  }
  return r;
}

function analyzeAll(x, sr) {
  let sumSq = 0;
  for (let i = 0; i < x.length; i++) sumSq += x[i] * x[i];
  const { env, hopSec } = envelopeDb(x, sr);
  return {
    spec: analyzeSpectrum(x, sr),
    crest: analyzeCrest(x),
    ev20: summarizeEvents(findEvents(env, hopSec, 20)),
    ev12: summarizeEvents(findEvents(env, hopSec, 12)),
    levelDb: 10 * Math.log10(sumSq / Math.max(1, x.length) + 1e-18),
    seconds: x.length / sr
  };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function compareTone(ref, mine) {
  const res = { parts: {}, bands: null, tips: [], score: null, notes: [] };
  const w = { spec: 0.5, gain: 0.2, tail: 0.15, echo: 0.15 };
  let tot = 0, ws = 0;

  if (ref.spec && mine.spec) {
    const d = mine.spec.shape.map((v, i) => v - ref.spec.shape[i]);
    const rms = Math.sqrt(d.reduce((a, b) => a + b * b, 0) / d.length);
    res.parts.spec = { score: clamp(100 - rms * 10, 0, 100), rms };
    res.bands = { ref: ref.spec.shape, mine: mine.spec.shape, diff: d };
    for (const g of BAND_GROUPS) {
      let s = 0;
      for (let i = g.from; i <= g.to; i++) s += d[i];
      const dv = s / (g.to - g.from + 1);
      if (dv <= -2) res.tips.push({ kind: 'eq', text: `${g.name} kurang ${Math.abs(dv).toFixed(1)} dB berbanding rujukan. Naikkan ${g.knob}.` });
      else if (dv >= 2) res.tips.push({ kind: 'eq', text: `${g.name} terlebih ${dv.toFixed(1)} dB berbanding rujukan. Turunkan ${g.knob}.` });
    }
    if (!res.tips.length) res.tips.push({ kind: 'eq', text: 'Bentuk EQ sudah dekat dengan rujukan.' });
    tot += res.parts.spec.score * w.spec; ws += w.spec;
  }

  if (ref.crest != null && mine.crest != null) {
    const dc = mine.crest - ref.crest;
    res.parts.gain = { score: clamp(100 - Math.abs(dc) * 12, 0, 100), dc };
    if (dc > 1.5) res.tips.push({ kind: 'gain', text: `Patch kau lebih bersih dan dinamik (crest ${mine.crest.toFixed(1)} dB lawan ${ref.crest.toFixed(1)} dB). Naikkan Gain/Drive atau tambah kompresi.` });
    else if (dc < -1.5) res.tips.push({ kind: 'gain', text: `Patch kau lebih padat daripada rujukan (crest ${mine.crest.toFixed(1)} dB lawan ${ref.crest.toFixed(1)} dB). Turunkan Gain/Drive.` });
    else res.tips.push({ kind: 'gain', text: 'Tahap gain sudah dekat dengan rujukan.' });
    tot += res.parts.gain.score * w.gain; ws += w.gain;
  }

  // pilih ambang hentian: utamakan 20 dB, jatuh ke 12 dB jika terlalu sedikit hentian
  let drop = null;
  for (const d of [20, 12]) {
    if (ref['ev' + d].count >= 2 && mine['ev' + d].count >= 2) { drop = d; break; }
  }
  if (drop == null) for (const d of [20, 12]) {
    if (ref['ev' + d].count >= 1 && mine['ev' + d].count >= 1) { drop = d; break; }
  }
  if (drop != null) {
    const re = ref['ev' + drop], me = mine['ev' + drop];
    res.drop = drop;
    const rt = re.tail, mt = me.tail, r = mt / rt;
    res.parts.tail = { score: clamp(100 - Math.abs(Math.log(r)) * 100, 0, 100), ratio: r, ref: rt, mine: mt };
    if (r < 0.7) res.tips.push({ kind: 'tail', text: `Ekor lebih pendek (${mt.toFixed(2)} s lawan ${rt.toFixed(2)} s). Naikkan Reverb decay/mix atau Delay feedback.` });
    else if (r > 1.4) res.tips.push({ kind: 'tail', text: `Ekor lebih panjang (${mt.toFixed(2)} s lawan ${rt.toFixed(2)} s). Kurangkan Reverb decay/mix atau Delay feedback.` });
    else res.tips.push({ kind: 'tail', text: 'Panjang ekor (reverb dan delay) sudah dekat.' });
    tot += res.parts.tail.score * w.tail; ws += w.tail;
    if (re.count < 2 || me.count < 2) res.notes.push('Ukuran ekor dan delay berdasarkan hanya satu hentian not, jadi kurang pasti.');
    if (drop === 12) res.notes.push('Hentian not jelas (jatuh 20 dB) tidak cukup, jadi ekor diukur pada jatuh 12 dB. Ketepatan lebih rendah.');

    const rl = re.echoLag, ml = me.echoLag;
    if (rl == null && ml == null) {
      res.parts.echo = { score: 100, ref: null, mine: null };
      res.tips.push({ kind: 'echo', text: 'Tiada delay jelas dalam kedua-duanya.' });
    } else if (rl != null && ml == null) {
      res.parts.echo = { score: 30, ref: rl, mine: null };
      res.tips.push({ kind: 'echo', text: `Rujukan ada delay sekitar ${Math.round(rl * 1000)} ms, patch kau tiada. Tambah Delay sekitar ${Math.round(rl * 1000)} ms.` });
    } else if (rl == null && ml != null) {
      res.parts.echo = { score: 30, ref: null, mine: ml };
      res.tips.push({ kind: 'echo', text: `Patch kau ada delay sekitar ${Math.round(ml * 1000)} ms yang tiada dalam rujukan. Kurangkan Delay mix.` });
    } else {
      const rel = Math.abs(ml - rl) / rl;
      res.parts.echo = { score: clamp(100 - rel * 150, 0, 100), ref: rl, mine: ml };
      if (rel > 0.2) res.tips.push({ kind: 'echo', text: `Masa delay ${Math.round(ml * 1000)} ms, rujukan sekitar ${Math.round(rl * 1000)} ms. Ubah Delay time ke sekitar ${Math.round(rl * 1000)} ms.` });
      else res.tips.push({ kind: 'echo', text: 'Masa delay sudah dekat dengan rujukan.' });
    }
    tot += res.parts.echo.score * w.echo; ws += w.echo;
  } else {
    res.notes.push(!(ref.ev12.count)
      ? 'Bahagian rujukan tiada hentian atau penurunan not yang jelas, jadi ekor dan delay tidak dapat diukur. Pilih bahagian yang ada jeda di hujung frasa.'
      : 'Rakaman kau tiada hentian not yang jelas. Main frasa pendek, kemudian tekan senar dengan tapak tangan dan biar ekor berbunyi.');
  }

  res.score = ws ? Math.round(tot / ws) : null;
  return res;
}

export { analyzeAll, compareTone, analyzeSpectrum, analyzeCrest, findEvents, envelopeDb, summarizeEvents, BAND_EDGES, BAND_GROUPS };
