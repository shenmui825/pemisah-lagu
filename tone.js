// Tab "Tone": banding tone patch multi-effect dengan rujukan (stem gitar StemJam, lagu penuh atau fail lain).
import { analyzeAll, compareTone, BAND_EDGES } from './tone-dsp.js';
import { parsePreset, adviseKnobs, modelName, presetSummary, BLK, chainChecks } from './mg50.js';
import { createPatchView } from './patchview.js';
const PV = createPatchView(document.getElementById('tPresetView'));

const $ = s => document.querySelector(s);
const SJ = () => window.stemjam || {};
const fmtT = t => { const m = Math.floor(t / 60); return m + ':' + (t - m * 60).toFixed(1).padStart(4, '0'); };
const parseT = s => { s = String(s).trim().replace(',', '.'); if (!s) return NaN; const p = s.split(':'); return p.length === 2 ? parseFloat(p[0]) * 60 + parseFloat(p[1]) : parseFloat(p[0]); };
const TNAME = { lead: 'Lead', rhythm: 'Rhythm' };
const LS_KEY = 'stemjam.tone.profiles.v1';

const T = {
  actx: null, src: '', mono: null, sr: 44100, name: '', fileMono: null, fileSr: 44100, fileName: '',
  A: 0, B: 0, type: 'lead', profiles: [], activeId: null,
  preset: null, scene: 0,
  mine: null, mineBuf: null, minePeak: 0, play: null, peaks: null, input: null, collecting: false, chunks: []
};

function actx() {
  if (!T.actx) T.actx = new (window.AudioContext || window.webkitAudioContext)();
  if (T.actx.state === 'suspended') T.actx.resume();
  return T.actx;
}
function toMono(buf) {
  const n = buf.length, ch = buf.numberOfChannels, out = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; }
  return out;
}
function stereoToMono(s) {
  const n = s.left.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (s.left[i] + s.right[i]) * 0.5;
  return out;
}
function loadProfiles() { try { const j = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); if (Array.isArray(j)) T.profiles = j; } catch (e) {} }
function saveProfiles() { try { localStorage.setItem(LS_KEY, JSON.stringify(T.profiles)); } catch (e) {} }
const dur = () => (T.mono ? T.mono.length / T.sr : 0);

/* ---------- Sumber rujukan ---------- */
function sourceOptions() {
  const sj = SJ(), song = sj.getSong && sj.getSong(), raw = sj.getRaw && sj.getRaw(), o = [];
  if (raw && raw.guitar) o.push({ v: 'stem', t: 'Stem gitar (dari pemisahan StemJam)' });
  else if (raw && raw.other) o.push({ v: 'other', t: 'Stem Lain-lain (gitar + piano)' });
  if (song) o.push({ v: 'mix', t: 'Lagu penuh (tanpa pemisahan)' });
  o.push({ v: 'file', t: 'Fail lain (cth. guitar.mp3 dari Colab)' });
  return o;
}
function refreshSources(preferStem) {
  const sel = $('#tSrc'), opts = sourceOptions(), cur = T.src;
  sel.innerHTML = '';
  opts.forEach(o => { const e = document.createElement('option'); e.value = o.v; e.textContent = o.t; sel.appendChild(e); });
  let pick = opts.some(o => o.v === cur) ? cur : null;
  if (preferStem && opts.some(o => o.v === 'stem')) pick = 'stem';
  if (!pick) pick = opts.some(o => o.v === 'stem') ? 'stem' : (T.fileMono ? 'file' : opts[0].v);
  sel.value = pick; T.src = pick; loadSource();
}
function loadSource() {
  const sj = SJ(), song = sj.getSong && sj.getSong(), raw = sj.getRaw && sj.getRaw();
  $('#tFileBtn').classList.toggle('hidden', T.src !== 'file');
  const keepA = T.A, keepB = T.B;
  if (T.src === 'stem' && raw && raw.guitar) { T.mono = stereoToMono(raw.guitar); T.sr = 44100; T.name = (song ? song.name : 'lagu') + ' · gitar'; }
  else if (T.src === 'other' && raw && raw.other) { T.mono = stereoToMono(raw.other); T.sr = 44100; T.name = (song ? song.name : 'lagu') + ' · lain-lain'; }
  else if (T.src === 'mix' && song) { T.mono = stereoToMono(song); T.sr = 44100; T.name = song.name + ' · lagu penuh'; }
  else if (T.src === 'file' && T.fileMono) { T.mono = T.fileMono; T.sr = T.fileSr; T.name = T.fileName; }
  else { T.mono = null; T.name = ''; }
  T.peaks = null;
  const D = dur();
  if (D) {
    if (keepB > keepA && keepB <= D) { T.A = keepA; T.B = keepB; } else { T.A = 0; T.B = Math.min(20, D); }
  } else { T.A = T.B = 0; }
  $('#tSrcInfo').textContent = T.mono ? T.name + ' · ' + fmtT(D) : (T.src === 'file' ? 'Tekan “Pilih fail” untuk muatkan stem gitar atau MP3.' : 'Muatkan lagu dahulu (butang ＋ di atas).');
  syncSel();
}
$('#tSrc').addEventListener('change', e => { stopPlay(); T.src = e.target.value; loadSource(); });
$('#tFileBtn').addEventListener('click', () => $('#tFile').click());
$('#tFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  $('#tSrcInfo').textContent = 'Memuatkan ' + f.name + '…';
  try {
    const buf = await actx().decodeAudioData(await f.arrayBuffer());
    T.fileMono = toMono(buf); T.fileSr = buf.sampleRate; T.fileName = f.name; loadSource();
  } catch (err) { $('#tSrcInfo').innerHTML = '<span class="t-warn">Gagal baca fail: ' + err.message + '</span>'; }
});
document.addEventListener('stemjam:song', () => { stopPlay(); refreshSources(false); });
document.addEventListener('stemjam:separated', () => { stopPlay(); refreshSources(true); });

/* ---------- Gelombang dan pilihan A–B ---------- */
const cv = $('#tWave'), g = cv.getContext('2d');
let CW = 0, CH = 0, baseC = null, baseKey = '', lastPx = -1;
function sizeCanvas() {
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  const d = window.devicePixelRatio || 1;
  CW = r.width; CH = r.height;
  cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
  g.setTransform(d, 0, 0, d, 0, 0); T.peaks = null; baseKey = ''; draw();
}
function buildPeaks() {
  const w = Math.floor(cv.getBoundingClientRect().width), x = T.mono, step = x.length / w;
  const p = new Float32Array(w * 2); let big = 1e-6;
  for (let px = 0; px < w; px++) {
    let mn = 0, mx = 0; const a = Math.floor(px * step), b = Math.min(x.length, Math.floor((px + 1) * step));
    for (let i = a; i < b; i += 4) { const v = x[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    p[px * 2] = mn; p[px * 2 + 1] = mx; big = Math.max(big, -mn, mx);
  }
  for (let i = 0; i < p.length; i++) p[i] /= big;
  T.peaks = p;
}
/* Gelombang + A-B dilukis sekali ke kanvas simpanan; semasa main hanya garis putih yang dilukis semula */
function draw(playT) {
  if (!CW) { const r = cv.getBoundingClientRect(); if (!r.width) return; CW = r.width; CH = r.height; }
  const D = T.mono ? dur() : 0, key = [CW, CH, T.A, T.B, !!T.mono, T.peaks ? T.peaks.length : 0, D].join('|');
  if (key !== baseKey || !baseC) {
    const d = window.devicePixelRatio || 1;
    baseC = baseC || document.createElement('canvas'); baseC.width = cv.width; baseC.height = cv.height;
    const bg = baseC.getContext('2d'); bg.setTransform(d, 0, 0, d, 0, 0);
    drawBase(bg, CW, CH); baseKey = [CW, CH, T.A, T.B, !!T.mono, T.peaks ? T.peaks.length : 0, D].join('|'); lastPx = -1;
  }
  const px = playT != null && D ? Math.round(playT / D * CW) : -2;
  if (px === lastPx && playT != null) return;
  lastPx = px;
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(baseC, 0, 0);
  const d = window.devicePixelRatio || 1; g.setTransform(d, 0, 0, d, 0, 0);
  if (playT != null && D) { g.fillStyle = '#fff'; g.fillRect(px - 1, 0, 2, CH); }
}
function drawBase(g, w, h) {
  g.clearRect(0, 0, w, h); g.fillStyle = '#06122b'; g.fillRect(0, 0, w, h);
  if (!T.mono) { g.fillStyle = '#9aa6c8'; g.font = '14px system-ui'; g.fillText('Pilih sumber rujukan untuk lihat gelombang', 14, h / 2 + 5); return; }
  if (!T.peaks) buildPeaks();
  const D = dur(), mid = h / 2, xa = T.A / D * w, xb = T.B / D * w;
  g.fillStyle = 'rgba(245,179,1,.22)'; g.fillRect(Math.min(xa, xb), 0, Math.abs(xb - xa), h);
  g.strokeStyle = '#33466f'; g.lineWidth = 1; g.beginPath();
  for (let px = 0; px < T.peaks.length / 2; px++) { g.moveTo(px + .5, mid + T.peaks[px * 2] * mid * .9); g.lineTo(px + .5, mid + T.peaks[px * 2 + 1] * mid * .9); }
  g.stroke();
  g.strokeStyle = '#f5b301'; g.beginPath();
  for (let px = Math.floor(Math.min(xa, xb)); px < Math.max(xa, xb) && px < T.peaks.length / 2; px++) { g.moveTo(px + .5, mid + T.peaks[px * 2] * mid * .9); g.lineTo(px + .5, mid + T.peaks[px * 2 + 1] * mid * .9); }
  g.stroke();
  g.fillStyle = '#9aa6c8'; g.font = '11px system-ui';
  for (let t = 0; t < D; t += 30) { const x = t / D * w; g.fillRect(x, h - 8, 1, 8); g.fillText(fmtT(t).slice(0, -2), x + 3, h - 10); }
  g.fillStyle = '#a3e635'; g.fillRect(xa - 1, 0, 2, h); g.fillRect(xb - 1, 0, 2, h);
  g.fillText('A', xa + 4, 12); g.fillText('B', xb + 4, 12);
}
function syncSel() {
  if (T.A > T.B) [T.A, T.B] = [T.B, T.A];
  T.A = Math.max(0, T.A); T.B = Math.min(dur(), T.B);
  $('#tA').value = fmtT(T.A); $('#tB').value = fmtT(T.B);
  const L = T.B - T.A;
  $('#tLen').textContent = L > 0 ? '(' + L.toFixed(1) + ' s)' : '';
  $('#tSave').disabled = !(T.mono && L >= 1.5);
  $('#tPlay').disabled = !(T.mono && L >= 0.3);
  const l = SJ().getLoop ? SJ().getLoop() : {};
  $('#tTake').disabled = !(T.mono && l.a != null && l.b != null && l.b > l.a);
  defaultName(); draw();
}
let drag = null;
cv.addEventListener('pointerdown', e => {
  if (!T.mono) return;
  const r = cv.getBoundingClientRect(), x = e.clientX - r.left, D = dur(), t = x / r.width * D;
  const xa = T.A / D * r.width, xb = T.B / D * r.width;
  if (Math.abs(x - xa) < 10) drag = { m: 'A' };
  else if (Math.abs(x - xb) < 10) drag = { m: 'B' };
  else { drag = { m: 'new', t0: t }; T.A = T.B = t; }
  cv.setPointerCapture(e.pointerId);
});
cv.addEventListener('pointermove', e => {
  if (!drag) return;
  const r = cv.getBoundingClientRect(), D = dur(), t = Math.min(D, Math.max(0, (e.clientX - r.left) / r.width * D));
  if (drag.m === 'A') T.A = t; else if (drag.m === 'B') T.B = t; else { T.A = Math.min(drag.t0, t); T.B = Math.max(drag.t0, t); }
  $('#tA').value = fmtT(Math.min(T.A, T.B)); $('#tB').value = fmtT(Math.max(T.A, T.B)); draw();
});
cv.addEventListener('pointerup', () => { if (drag) { drag = null; syncSel(); } });
$('#tA').addEventListener('change', () => {
  const a = parseT($('#tA').value); if (isNaN(a)) { syncSel(); return; }
  T.A = Math.max(0, a); if (T.B <= T.A) T.B = Math.min(dur(), T.A + 10); syncSel();
});
$('#tB').addEventListener('change', () => {
  const b = parseT($('#tB').value); if (isNaN(b)) { syncSel(); return; }
  T.B = Math.min(dur(), b); if (T.A >= T.B) T.A = Math.max(0, T.B - 10); syncSel();
});
$('#tTake').addEventListener('click', () => {
  const l = SJ().getLoop(); if (l.a != null && l.b != null && l.b > l.a) { T.A = l.a; T.B = l.b; syncSel(); }
});
document.querySelectorAll('[data-tt]').forEach(b => b.addEventListener('click', () => {
  T.type = b.dataset.tt;
  document.querySelectorAll('[data-tt]').forEach(x => x.classList.toggle('on', x === b));
  defaultName();
}));
function defaultName() {
  const n = $('#tName');
  const base = (T.name || 'Rujukan').replace(/\.[^.]+$/, '').replace(/ · (gitar|lain-lain|lagu penuh)$/, '');
  const auto = base + ' · ' + TNAME[T.type] + ' ' + fmtT(T.A).replace(/\.\d$/, '') + '–' + fmtT(T.B).replace(/\.\d$/, '');
  if (!n.value || n.dataset.auto === n.value) { n.value = auto; n.dataset.auto = auto; }
}

/* ---------- Main bahagian A–B / rakaman ---------- */
function stopPlay() {
  if (T.play) { try { T.play.src.stop(); } catch (e) {} cancelAnimationFrame(T.play.raf); T.play = null; }
  $('#tPlay').textContent = '▶ Dengar'; $('#tPlayMine').textContent = '▶ Dengar rakaman'; draw();
}
$('#tPlay').addEventListener('click', () => {
  if (T.play) { stopPlay(); return; }
  if (SJ().pause) SJ().pause();
  const c = actx(), sr = T.sr, a = Math.floor(T.A * sr), b = Math.floor(T.B * sr);
  const buf = c.createBuffer(1, b - a, sr); buf.copyToChannel(T.mono.subarray(a, b), 0);
  const src = c.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(c.destination); src.start();
  const t0 = c.currentTime, L = T.B - T.A; T.play = { src, raf: 0 };
  const tick = () => { if (!T.play) return; draw(T.A + ((c.currentTime - t0) % L)); T.play.raf = requestAnimationFrame(tick); };
  tick(); $('#tPlay').textContent = '■ Henti';
});
$('#tPlayMine').addEventListener('click', () => {
  if (T.play) { stopPlay(); return; }
  if (!T.mineBuf) return;
  if (SJ().pause) SJ().pause();
  const c = actx(), src = c.createBufferSource();
  src.buffer = T.mineBuf; src.connect(c.destination); src.onended = () => { if (T.play && T.play.src === src) stopPlay(); };
  src.start(); T.play = { src, raf: 0 }; $('#tPlayMine').textContent = '■ Henti';
});

/* ---------- Profil ---------- */
function describe(f) {
  const ev = f.ev20.count >= 2 || f.ev20.count >= f.ev12.count ? f.ev20 : f.ev12, d = ev === f.ev20 ? 20 : 12;
  const p = [`crest <b>${f.crest != null ? f.crest.toFixed(1) : '—'} dB</b>`, `hentian not <b>${ev.count}</b> (jatuh ${d} dB)`];
  if (ev.tail != null) p.push(`ekor <b>${ev.tail.toFixed(2)} s</b>`);
  p.push(ev.echoLag != null ? `delay <b>~${Math.round(ev.echoLag * 1000)} ms</b>` : 'delay <b>tiada yang konsisten</b>');
  return p.join(' · ');
}
const active = () => T.profiles.find(p => p.id === T.activeId) || null;
function renderProfiles() {
  const sel = $('#tProf'); sel.innerHTML = '';
  if (!T.profiles.length) { const o = document.createElement('option'); o.textContent = '(tiada)'; o.value = ''; sel.appendChild(o); }
  T.profiles.forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.name; sel.appendChild(o); });
  if (!active() && T.profiles.length) T.activeId = T.profiles[T.profiles.length - 1].id;
  sel.value = T.activeId || '';
  $('#tDel').disabled = !active();
  const p = active();
  $('#tProfInfo').innerHTML = p
    ? `<b>${TNAME[p.type]}</b> dari ${p.file}, ${fmtT(p.a)}–${fmtT(p.b)}. ${describe(p.features)}`
    : 'Belum ada profil. Pilih bahagian A–B pada gelombang, kemudian tekan Simpan profil.';
  $('#tVs').textContent = p ? '· lawan: ' + p.name : '';
}
$('#tProf').addEventListener('change', e => { T.activeId = e.target.value; renderProfiles(); renderResult(); });
$('#tDel').addEventListener('click', () => {
  const p = active(); if (!p) return;
  T.profiles = T.profiles.filter(x => x.id !== p.id); T.activeId = null; saveProfiles(); renderProfiles(); renderResult();
});
$('#tSave').addEventListener('click', () => {
  const sr = T.sr, x = T.mono.subarray(Math.floor(T.A * sr), Math.floor(T.B * sr));
  const f = analyzeAll(x, sr);
  if (!f.spec) { $('#tProfInfo').innerHTML = '<span class="t-warn">Bahagian ini terlalu senyap atau pendek.</span>'; return; }
  const id = 'p' + Date.now().toString(36);
  const name = ($('#tName').value || '').trim() || 'Profil ' + (T.profiles.length + 1);
  T.profiles.push({ id, name, type: T.type, file: T.name, a: T.A, b: T.B, features: f, saved: new Date().toISOString() });
  T.activeId = id; saveProfiles(); renderProfiles(); renderResult();
});

/* ---------- Input audio dan rakaman ---------- */
$('#tDur').addEventListener('input', () => $('#tDurTxt').textContent = $('#tDur').value + ' s');
async function listDevices() {
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: true });
    st.getTracks().forEach(t => t.stop());
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    const sel = $('#tDev'), cur = sel.value; sel.innerHTML = '<option value="">Lalai sistem</option>';
    devs.forEach(d => { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || 'Input ' + sel.length; sel.appendChild(o); });
    const guess = devs.find(d => /nux|usb|mg-?50|multi|asio/i.test(d.label));
    sel.value = cur || (guess ? guess.deviceId : '');
    $('#tRecStatus').textContent = devs.length + ' input dijumpai. Pilih input multi-effect kau.';
  } catch (e) { $('#tRecStatus').innerHTML = '<span class="t-warn">Tak dapat akses input audio: ' + e.message + '. Benarkan mikrofon untuk halaman ini.</span>'; }
}
$('#tFindDev').addEventListener('click', listDevices);

const WK = `class R extends AudioWorkletProcessor{process(inp){const c=inp[0];if(c&&c.length&&c[0]){const n=c[0].length,m=new Float32Array(n);for(let i=0;i<n;i++){let s=0;for(let k=0;k<c.length;k++)s+=c[k][i];m[i]=s/c.length;}this.port.postMessage(m,[m.buffer]);}return true;}}registerProcessor('rec',R);`;
async function openInput() {
  if (T.input) return T.input;
  const id = $('#tDev').value;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } } });
  const c = actx();
  const src = c.createMediaStreamSource(stream), an = c.createAnalyser(); an.fftSize = 2048;
  const mute = c.createGain(); mute.gain.value = 0;
  let node;
  try {
    await c.audioWorklet.addModule(URL.createObjectURL(new Blob([WK], { type: 'application/javascript' })));
    node = new AudioWorkletNode(c, 'rec');
    node.port.onmessage = e => { if (T.collecting) T.chunks.push(e.data); };
  } catch (err) {
    node = c.createScriptProcessor(4096, 2, 1);
    node.onaudioprocess = e => {
      if (!T.collecting) return;
      const a = e.inputBuffer, n = a.length, ch = a.numberOfChannels, m = new Float32Array(n);
      for (let k = 0; k < ch; k++) { const d = a.getChannelData(k); for (let i = 0; i < n; i++) m[i] += d[i] / ch; }
      T.chunks.push(m);
    };
  }
  src.connect(an); src.connect(node); node.connect(mute); mute.connect(c.destination);   // senyap: tiada bunyi keluar
  const inp = { stream, src, an, node, mute, raf: 0, buf: new Float32Array(2048) };
  const loop = () => {
    inp.an.getFloatTimeDomainData(inp.buf);
    let p = 0; for (let i = 0; i < inp.buf.length; i++) { const a = Math.abs(inp.buf[i]); if (a > p) p = a; }
    const db = 20 * Math.log10(p + 1e-9), pct = Math.max(0, Math.min(100, (db + 60) / 60 * 100));
    const bar = $('#tMeterBar'); bar.style.width = pct + '%'; bar.style.background = db > -1 ? 'var(--bad)' : db > -6 ? '#f5b942' : 'var(--acc)';
    $('#tPeak').textContent = db > -90 ? db.toFixed(0) + ' dBFS' + (db > -1 ? ' · TERPOTONG' : '') : '—';
    inp.raf = requestAnimationFrame(loop);
  };
  loop(); T.input = inp; return inp;
}
function closeInput() {
  const i = T.input; if (!i) return;
  cancelAnimationFrame(i.raf); i.stream.getTracks().forEach(t => t.stop());
  try { i.src.disconnect(); i.node.disconnect(); i.mute.disconnect(); } catch (e) {}
  T.input = null; $('#tMeterBar').style.width = '0'; $('#tPeak').textContent = '—';
}
$('#tLevel').addEventListener('click', async () => {
  if (T.input) { closeInput(); $('#tLevel').textContent = 'Uji paras'; return; }
  try { if (SJ().pause) SJ().pause(); await openInput(); $('#tLevel').textContent = 'Henti uji'; $('#tRecStatus').textContent = 'Main kuat. Sasaran puncak antara −12 dan −6 dBFS. Laras Volume/Output pada multi-effect jika perlu.'; }
  catch (e) { $('#tRecStatus').innerHTML = '<span class="t-warn">Gagal buka input: ' + e.message + '</span>'; }
});
$('#tRec').addEventListener('click', async () => {
  if (T.collecting) { finishRec(); return; }
  try { if (SJ().pause) SJ().pause(); await openInput(); } catch (e) { $('#tRecStatus').innerHTML = '<span class="t-warn">Gagal buka input: ' + e.message + '</span>'; return; }
  $('#tLevel').textContent = 'Henti uji';
  T.chunks = []; T.collecting = true; $('#tRec').textContent = '■ Henti rakam';
  const total = +$('#tDur').value, t0 = performance.now();
  T.recTimer = setInterval(() => {
    const el = (performance.now() - t0) / 1000;
    $('#tRecStatus').textContent = 'Merakam… ' + el.toFixed(0) + ' / ' + total + ' s. Main frasa, tekan senar, biar ekor berbunyi.';
    if (el >= total) finishRec();
  }, 200);
});
function finishRec() {
  clearInterval(T.recTimer); T.collecting = false; $('#tRec').textContent = '● Rakam';
  const sr = T.actx.sampleRate; let n = 0; T.chunks.forEach(c => n += c.length);
  const x = new Float32Array(n); let o = 0; T.chunks.forEach(c => { x.set(c, o); o += c.length; }); T.chunks = [];
  closeInput(); $('#tLevel').textContent = 'Uji paras';
  useMine(x, sr, 'Rakaman ' + (n / sr).toFixed(1) + ' s siap.');
}
$('#tMineFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const buf = await actx().decodeAudioData(await f.arrayBuffer()); useMine(toMono(buf), buf.sampleRate, 'Fail ' + f.name + ' dimuat.'); }
  catch (err) { $('#tRecStatus').innerHTML = '<span class="t-warn">Gagal baca fail: ' + err.message + '</span>'; }
});
function useMine(x, sr, msg) {
  const f = analyzeAll(x, sr);
  const b = actx().createBuffer(1, x.length, sr); b.copyToChannel(x, 0); T.mineBuf = b; $('#tPlayMine').disabled = false;
  if (!f.spec) { $('#tRecStatus').innerHTML = '<span class="t-warn">Rakaman terlalu senyap atau pendek. Semak input dan paras.</span>'; T.mine = null; renderResult(); return; }
  let peak = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; }
  const pk = 20 * Math.log10(peak + 1e-9);
  T.mine = f; T.minePeak = pk;
  $('#tRecStatus').innerHTML = msg + ' Puncak ' + pk.toFixed(0) + ' dBFS' + (pk > -1 ? ' <span class="t-warn">(terpotong, kurangkan volume dan rakam semula)</span>' : pk < -30 ? ' <span class="t-warn">(terlalu perlahan)</span>' : '') + '.';
  renderResult();
}

/* ---------- Keputusan ---------- */
const BC = []; for (let i = 0; i < BAND_EDGES.length - 1; i++) BC.push(Math.round(Math.sqrt(BAND_EDGES[i] * BAND_EDGES[i + 1])));
function drawChart(bands) {
  const c = $('#tChart'), r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  c.width = Math.round(r.width * d); c.height = Math.round(r.height * d);
  const q = c.getContext('2d'); q.setTransform(d, 0, 0, d, 0, 0);
  const w = r.width, h = r.height, L = 34, B = 20, Tp = 8, Rr = 8;
  const all = bands.ref.concat(bands.mine); let mn = Math.min(...all), mx = Math.max(...all);
  mn = Math.floor(mn / 5) * 5 - 5; mx = Math.ceil(mx / 5) * 5 + 5;
  const X = i => L + (w - L - Rr) * i / (BC.length - 1), Y = v => Tp + (h - Tp - B) * (1 - (v - mn) / (mx - mn));
  q.clearRect(0, 0, w, h); q.font = '11px system-ui'; q.fillStyle = '#9aa6c8'; q.strokeStyle = '#22386b'; q.lineWidth = 1;
  for (let v = mn; v <= mx; v += 10) { q.beginPath(); q.moveTo(L, Y(v)); q.lineTo(w - Rr, Y(v)); q.stroke(); q.fillText(v + '', 4, Y(v) + 4); }
  BC.forEach((f, i) => { q.fillText(f >= 1000 ? (f / 1000).toFixed(f < 2000 ? 1 : 0) + 'k' : f + '', X(i) - 8, h - 5); });
  const line = (arr, col) => { q.strokeStyle = col; q.lineWidth = 2.5; q.beginPath(); arr.forEach((v, i) => i ? q.lineTo(X(i), Y(v)) : q.moveTo(X(i), Y(v))); q.stroke(); };
  line(bands.ref, '#5b8cff'); line(bands.mine, '#a3e635');
}
const lab = s => s >= 85 ? ['Sangat dekat', '#2dd4bf'] : s >= 70 ? ['Hampir', '#a3e635'] : s >= 50 ? ['Masih berbeza', '#f5b942'] : ['Jauh berbeza', '#fb7185'];
function renderResult() {
  const el = $('#tResult'), p = active();
  if (!p) { el.innerHTML = '<div class="t-empty">Simpan satu profil rujukan di bahagian 1 dahulu.</div>'; return; }
  if (!T.mine) { try { PV.audio(null); } catch (e) {} el.innerHTML = '<div class="t-empty">Buat satu rakaman patch (bahagian 2) untuk lihat skor.</div>'; return; }
  const r = compareTone(p.features, T.mine);
  const [lt, lc] = lab(r.score == null ? 0 : r.score);
  const pt = (name, v, sub) => `<div class="t-part">${name}<b>${v == null ? '—' : Math.round(v)}</b>${sub || ''}</div>`;
  const P = r.parts;
  el.innerHTML = `
    <div class="t-score"><div class="t-big" style="color:${lc}">${r.score == null ? '—' : r.score}<small>/100</small></div><div><div class="t-lab" style="color:${lc}">${lt}</div><div class="dim">lawan ${p.name}</div></div></div>
    <div class="t-parts">
      ${pt('Bentuk EQ', P.spec && P.spec.score, P.spec ? 'sisihan ' + P.spec.rms.toFixed(1) + ' dB' : '')}
      ${pt('Gain', P.gain && P.gain.score, P.gain ? 'beza crest ' + (P.gain.dc >= 0 ? '+' : '') + P.gain.dc.toFixed(1) + ' dB' : '')}
      ${pt('Ekor', P.tail && P.tail.score, P.tail ? P.tail.mine.toFixed(2) + ' s lawan ' + P.tail.ref.toFixed(2) + ' s' : 'tiada data')}
      ${pt('Delay', P.echo && P.echo.score, P.echo ? (P.echo.mine ? Math.round(P.echo.mine * 1000) + ' ms' : 'tiada') + ' lawan ' + (P.echo.ref ? Math.round(P.echo.ref * 1000) + ' ms' : 'tiada') : 'tiada data')}
    </div>
    <div class="t-legend"><span><i style="background:#5b8cff"></i>Rujukan</span><span><i style="background:#a3e635"></i>Patch kau</span><span>Bentuk EQ (dB, tolak purata)</span></div>
    <canvas id="tChart"></canvas>
    <ul class="t-tips">${r.tips.map(t => '<li>' + t.text + '</li>').join('')}</ul>
    ${knobHtml(r)}
    ${r.notes.map(n => '<div class="t-note">' + n + '</div>').join('')}
    <div class="dim" style="margin-top:8px">Skor ialah panduan arah. Rujukan studio ada mic, mixing dan mastering yang berbeza, jadi jangan kejar 100. Ekor dan delay paling dipercayai apabila kau main frasa pendek dengan hentian jelas.</div>`;
  if (r.bands) drawChart(r.bands);
}

/* ---------- Preset MG-50 ---------- */
function knobHtml(r) {
  if (!T.preset) return '<div class="dim" style="margin-top:8px">Muat preset MG-50 di bahagian 2 untuk dapat cadangan knob sebenar.</div>';
  const sc = T.preset.scenes[T.scene] || T.preset.scenes[0];
  const k = adviseKnobs(r, T.preset, sc);
  try { PV.audio({ r, k, name: (active() || {}).name }); } catch (e) {}
  const cc = chainChecks(T.preset, sc).map(c => `<div class="${c.lvl === 'warn' ? 't-warn' : 'dim'}" style="margin-top:6px;font-weight:600">${c.lvl === 'warn' ? '⚠ ' : 'ℹ '}${c.text}</div>`).join('');
  const head = `<div class="t-knh">Cadangan knob untuk <span style="color:#7fe0dc">${sc.name || 'preset'}</span> (S${T.scene + 1})</div>` + cc;
  if (!k.length) return head + '<div class="dim" style="margin-top:6px">Tiada perubahan knob dicadangkan. Patch ini sudah dekat dengan rujukan untuk aspek yang dapat diukur.</div>';
  return head + `<table class="t-kn"><tr><th>Blok</th><th>Knob</th><th>Sekarang → Cadangan</th><th>Sebab</th></tr>${k.map(x => `<tr><td>${x.blk}</td><td>${x.knob}</td><td>${x.from} → <b>${x.to}</b></td><td class="why">${x.why}${x.note ? '<br><i>' + x.note + '</i>' : ''}</td></tr>`).join('')}</table>
    <div class="dim" style="margin-top:6px">Langkah knob ialah anggaran. Ubah di MG-50, rakam semula dengan riff yang sama, dan banding lagi sampai telinga kau puas.</div>`;
}
function presetInfo() {
  const el = $('#tPresetInfo');
  if (!T.preset) return;
  const sc = T.preset.scenes[T.scene] || T.preset.scenes[0];
  const dly = sc.blocks.find(b => b.id === 7), amp = sc.blocks.find(b => b.id === 4);
  el.innerHTML = `Preset <b>${sc.name}</b> (${T.preset.file}) · S${T.scene + 1} · ♩=${sc.tempo}<br>${presetSummary(T.preset, sc)}` +
    (amp ? `<br>Amp: ${modelName(amp, T.preset)}` : '') + (dly ? ` · Delay: ${modelName(dly)}` : '') +
    chainChecks(T.preset, sc).map(c => `<br><span class="${c.lvl === 'warn' ? 't-warn' : ''}" style="font-weight:600">${c.lvl === 'warn' ? '⚠ ' : 'ℹ '}${c.text}</span>`).join('') +
    '<br><span class="t-warn" style="font-weight:600">Pastikan rakaman di bahagian 2 dibuat dengan preset dan scene ini.</span>';
}
$('#tPresetFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { T.preset = parsePreset(await f.arrayBuffer(), f.name); T.scene = 0; $('#tScene').disabled = false; $('#tScene').value = '0'; presetInfo(); PV.set(T.preset, 0); renderResult(); }
  catch (err) { $('#tPresetInfo').innerHTML = '<span class="t-warn">Tak dapat baca preset: ' + err.message + '</span>'; }
});
$('#tScene').addEventListener('change', e => { T.scene = +e.target.value; presetInfo(); PV.scene(T.scene); renderResult(); });

/* ---------- Mula ---------- */
loadProfiles(); renderProfiles(); renderResult();
refreshSources(false);
window.addEventListener('resize', () => { sizeCanvas(); if (T.mine && active()) renderResult(); });
document.querySelectorAll('.tabs [data-tab]').forEach(b => b.addEventListener('click', () => { if (b.dataset.tab === 'tone') setTimeout(() => { sizeCanvas(); if (T.mine && active()) renderResult(); }, 0); }));
sizeCanvas(); syncSel();
