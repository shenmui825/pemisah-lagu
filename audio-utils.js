// Fungsi audio tulen (tiada DOM) — digunakan oleh app dan ujian.

/** Kira gandaan akhir setiap stem: bisu / solo / kelantangan. */
export function effectiveGains(states) {
  const anySolo = states.some(s => s.solo);
  return states.map(s => (s.mute || (anySolo && !s.solo) ? 0 : s.vol));
}

/** Campur beberapa stem {left,right} dengan gandaan → {left,right}.
 *  Lalai: dihadkan -1..1. Dengan safe=true: jika melebihi, seluruh campuran dikecilkan (tiada keratan). */
export function mixDown(stems, gains, safe = false) {
  const n = stems[0].left.length;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let s = 0; s < stems.length; s++) {
    const g = gains[s];
    if (g === 0) continue;
    const L = stems[s].left, R = stems[s].right;
    for (let i = 0; i < n; i++) {
      left[i] += L[i] * g;
      right[i] += R[i] * g;
    }
  }
  if (safe) return fitPeak({ left, right });
  for (let i = 0; i < n; i++) {
    left[i] = Math.max(-1, Math.min(1, left[i]));
    right[i] = Math.max(-1, Math.min(1, right[i]));
  }
  return { left, right };
}

/** Kecilkan seluruh isyarat secara seragam jika puncak melebihi -0.1 dBFS (kekalkan bentuk gelombang). */
export function fitPeak(m, ceiling = 0.989) {
  let p = 0;
  for (let i = 0; i < m.left.length; i++) { const a = Math.abs(m.left[i]), b = Math.abs(m.right[i]); if (a > p) p = a; if (b > p) p = b; }
  if (p <= ceiling) return m;
  const k = ceiling / p;
  const left = new Float32Array(m.left.length), right = new Float32Array(m.right.length);
  for (let i = 0; i < left.length; i++) { left[i] = m.left[i] * k; right[i] = m.right[i] * k; }
  return { left, right };
}

export function floatToInt16(f, dither = false) {
  const o = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    let x = f[i] * 32767;
    if (dither) x += Math.random() - Math.random();     // TPDF, ±1 LSB
    x = Math.max(-32768, Math.min(32767, Math.round(x)));
    o[i] = x;
  }
  return o;
}

/** WAV stereo PCM, 16-bit (lalai, dengan dither) atau 24-bit (Hi-Fi). */
export function encodeWav(left, right, sampleRate, bits = 16) {
  const n = left.length, bytes = bits / 8, frame = bytes * 2;
  const buf = new ArrayBuffer(44 + n * frame);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * frame, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * frame, true);
  v.setUint16(32, frame, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, n * frame, true);
  let o = 44;
  if (bits === 24) {
    const put = x => {
      let q = Math.round(Math.max(-1, Math.min(1, x)) * 8388607);
      if (q < 0) q += 0x1000000;
      v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); o += 3;
    };
    for (let i = 0; i < n; i++) { put(left[i]); put(right[i]); }
  } else {
    const L = floatToInt16(left, true), R = floatToInt16(right, true);
    for (let i = 0; i < n; i++) { v.setInt16(o, L[i], true); v.setInt16(o + 2, R[i], true); o += 4; }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/** MP3 melalui lamejs (global `lamejs`). Beri ruang kepada UI bernafas setiap beberapa blok. */
export async function encodeMp3(left, right, sampleRate, kbps, onProgress, lame = globalThis.lamejs) {
  if (!lame) throw new Error('lamejs tidak dimuatkan');
  const enc = new lame.Mp3Encoder(2, sampleRate, kbps);
  const L = floatToInt16(left, true), R = floatToInt16(right, true);
  const block = 1152, parts = [];
  for (let i = 0; i < L.length; i += block) {
    const out = enc.encodeBuffer(L.subarray(i, i + block), R.subarray(i, i + block));
    if (out.length) parts.push(new Uint8Array(out));
    if ((i / block) % 400 === 0) {
      onProgress && onProgress(i / L.length);
      await new Promise(r => setTimeout(r, 0));
    }
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: 'audio/mpeg' });
}

/** Puncak bentuk gelombang untuk lukisan ringkas. */
export function peaks(left, right, buckets) {
  const n = left.length, out = new Float32Array(buckets);
  const step = Math.max(1, Math.floor(n / buckets));
  for (let b = 0; b < buckets; b++) {
    let m = 0;
    const s = b * step, e = Math.min(n, s + step);
    for (let i = s; i < e; i += 8) {
      const a = Math.abs(left[i] + right[i]) * 0.5;
      if (a > m) m = a;
    }
    out[b] = m;
  }
  return out;
}

export function fmtTime(t) {
  t = Math.max(0, t || 0);
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return m + ':' + String(s).padStart(2, '0');
}

export function safeName(name) {
  return (name || 'lagu').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}\-_ ]+/gu, '').trim().replace(/\s+/g, '_') || 'lagu';
}
