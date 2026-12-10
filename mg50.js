/* Pembaca preset NUX MG-50Li (.mg50Preset) dan penterjemah tip tone kepada knob sebenar.
   Format disahkan dengan preset PojieClean (NUX Audio app): 3 scene, setiap scene 14 slot x 18 bait
   [on][blok][model][nilai 0-100 ...]. Fail hanya dibaca, MG-50Li tidak diubah. */
import { BAND_GROUPS } from './tone-dsp.js';

export const BLK = { 1: 'GATE', 2: 'CMP', 3: 'EFX', 4: 'AMP', 5: 'IR', 6: 'EQ', 7: 'DLY', 8: 'RVB', 9: 'S/R', 10: 'WAH', 11: 'MOD' };
const PAR = {
  '1:0': ['SENS.', 'DECAY'],
  '2:0': ['SUSTAIN', 'LEVEL'],
  '3:4': ['DRIVE', 'TONE', 'LEVEL'],
  '6:0': ['100 Hz', '220 Hz', '500 Hz', '1.2K', '2.6K', '6.4K', 'LEVEL'],
  '4:98': ['INPUT', 'BASS', 'MIDDLE', 'TREBLE', 'OUTPUT'],
  '4:13': ['GAIN', 'MASTER', 'BASS', 'MIDDLE', 'TREBLE', 'PRES.', 'DEEP', null, 'POWER AMP', 'CUT', 'LEVEL'], // null = nilai tidak dipaparkan di NUX
  '7:1': ['E.LEVEL', 'F.BACK', 'D.TIME'],
  '8:1': ['DECAY', 'PRE.D', 'LIVELINESS', 'LEVEL'],
  '8:2': ['DECAY', 'LEVEL'],
  '11:1': ['RATE', 'DEPTH']
};
const MODEL = { 1: ['Noise Gate', 'Hum Noise'], 2: ['Rose Comp', 'K Comp', 'Studio Comp'], 6: ['6-band EQ', 'Align EQ', '10-band EQ'], 3: ['Distortion+','RC Boost','AC Boost','Dist One','T Screamer','Blues Drv','Morning Drv','Eat Dist','Red Dirt','Crunch','Muff Fuzz','Katana','Red Fuzz','ST Singer','Touch Wah','NOB ODR','Screamer','Crazy Pro OD','Horseman OD','Full-OD HP','Full-OD LP','British OD','Riv Blueflog 1','Riv Blueflog 2','Turbo OD','OD/Dist','80s Dist','90s Heavy Dist','Oct Bassline','Mono Octave'], 7: ['Analog Delay', 'Digi Delay', 'Modulation Delay', 'Tape Echo', 'Reverse Delay', 'Pan Delay', 'Phi Delay', 'Stereo Delay'], 8: ['Room', 'Hall', 'Plate', 'Spring', 'Shimmer', 'Damp'], 11: ['CE-1','CE-2','St.Chorus','Vibrator','Detune','Flanger','Phaser 90','Phaser 100','S.C.F','U-Vibe','Tremolo','Rotary','Harmonist','SCH-1','Pan'] };
const AMPS = ["Jazz Clean", "Deluxe Rvb", "Bassmate", "Tweedy", "Twin Rvb", "HiWire", "Cali Crunch", "Class A15", "Class A30", "Plexi 100W", "Plexi 45", "Brit 800", "1987 x 50W", "SLO 100", "Fireman HBE", "Dual Rect", "Die VH4", "Vib King", "Budda", "Mr.Z38", "Princetone", "Brit Blues", "Match D30", "Brit 2000", "Uber HiGain", "Vivo", "Lionstar", "Stageman", "Deluxe Rvb", "Class A30", "Fireman HBE", "PV 5150", "Blues Jr LTD", "Super Cham Clean", "Super Cham Lead", "Twin Custom15", "Hot Road DLX N", "Hot Road DLX D", "Mars JV410 Clean", "Mars JV410 Crunch", "Match DC30", "MB Triple Rect 1", "MB Triple Rect 2", "MB Triple Rect 3", "MB Cali 50 Normal", "ORA Rock 50TH", "TK Fal Rhythm", "TK Fal Lead", "TK Gal60 Rhythm", "TK Gal60 Lead", "T-R Exo15", "T-R GMaster50 1", "T-R GMaster50 2", "T-R DraganLTD", "T-R Studio Plus", "Claymore MKIII 1", "Claymore MKIII 2", "Claymore MKIII 3", "Deezl VH4 HG", "Mars VS 8100 HG", "Mars Asto 50 HG", "MB RA-100 HG", "ORA Dual Dark 1", "ORA Dual Dark 2", "Randl Satan HG 1", "Randl Satan HG 2", "Riv Knuckle Tre", "AGL DB700 Bass", "AMG SVT Pro Bass", "MB Walk Bass", "XTC Blue", "XTC Red"]; // amp terbina #1-#72 (model 0-71, andaian kiraan dari 0)
const NAM0 = 98; // user amp NAM #73-#102 = model 98-127 (disahkan dengan PojieClean)
const isNam = m => m >= NAM0 && m < NAM0 + 30;
const SCENE0 = 0x50, STRIDE = 0x157;
// 6-band EQ: 50 = 0 dB, 1 unit = 0.3 dB (0 = -15 dB, 100 = +15 dB). Band analisis StemJam yang dekat dengan setiap slider:
export const eqDb = v => +((v - 50) * 0.3).toFixed(1);
const EQ6_BANDS = [[0, 1], [1, 2, 3], [3, 4, 5], [5, 6, 7], [7, 8], [9, 10]];
const EFX_NODRIVE = new Set([14, 28, 29]); // Touch Wah, Oct Bassline, Mono Octave: bukan pedal drive

/* D.TIME Digi Delay: 0=80 ms, 50=503, 68=673, 100=1000 (disahkan dari NUX Audio app) */
export const dToMs = v => { const x = v / 100; return Math.round(80 + 920 * (0.8391 * x + 0.1609 * x * x)); };
export const msToD = ms => {
  const c = Math.max(0, Math.min(920, ms - 80)) / 920, a = 0.1609, b = 0.8391;
  return Math.round(100 * (-b + Math.sqrt(b * b + 4 * a * c)) / (2 * a));
};

export function parsePreset(buf, fileName) {
  const d = new Uint8Array(buf);
  const txt = (a, b) => { let t = ''; for (let i = a; i < b && i < d.length && d[i]; i++) t += String.fromCharCode(d[i]); return t; };
  if (txt(0, 14) !== 'NUXGeneralData') throw new Error('Bukan fail preset NUX.');
  if (!txt(0x24, 0x30).includes('MG-50')) throw new Error('Fail ini bukan preset MG-50Li.');
  const scenes = [];
  for (let n = 0; n < 3; n++) {
    const b = SCENE0 + n * STRIDE; if (b + 0x150 > d.length) break;
    const blocks = [];
    for (let k = 0; k < 14; k++) {
      const o = b + k * 18, id = d[o + 1];
      if (!id || id > 15) continue;
      blocks.push({ on: d[o] === 1, id, model: d[o + 2], vals: Array.from(d.slice(o + 3, o + 18)) });
    }
    scenes.push({ name: txt(b + 0x13e, b + 0x14e), tempo: d[b + 0x123], blocks });
  }
  // fail NAM yang dibenam, ikut susunan model NAM berbeza dalam scene
  const names = [];
  for (let i = 0; i < d.length - 4; i++) if (d[i] === 73 && d[i + 1] === 77 && d[i + 2] === 71 && d[i + 3] === 95) { names.push(txt(i + 8, i + 40).trim()); i += 40; }
  const order = []; scenes.forEach(sc => sc.blocks.forEach(b => { if (b.id === 4 && isNam(b.model) && !order.includes(b.model)) order.push(b.model); }));
  const namBy = {}; order.forEach((m, i) => { if (names[i]) namBy[m] = names[i]; });
  return { file: fileName, scenes, nam: names[0] || '', namBy };
}

// Semakan amp + cabinet (IR). Pulangkan senarai {lvl:'warn'|'info', text}
const CAB_HINT = /cab|\+\s*amp\s*\+|full ?rig|\bir\b|speaker|4x12|2x12|1x12/i;
export function chainChecks(P, sc) {
  const out = [], amp = sc.blocks.find(b => b.id === 4), ir = sc.blocks.find(b => b.id === 5), irOn = !!(ir && ir.on);
  if (!amp || !amp.on) return out;
  if (!isNam(amp.model)) {
    if (!irOn) out.push({ lvl: 'warn', text: `AMP1 ialah amp terbina (${AMPS[amp.model] || 'model #' + amp.model}) tanpa cabinet. Hidupkan IR1 supaya bunyi tak kasar dan berdesing.` });
  } else {
    const n = (P.namBy && P.namBy[amp.model]) || '';
    if (irOn && CAB_HINT.test(n)) out.push({ lvl: 'warn', text: `IR1 ON, tapi capture NAM "${n}" nampaknya dah termasuk cabinet. Matikan IR1 supaya bunyi tak jadi pekat dan teredam.` });
    else if (!irOn && n && !CAB_HINT.test(n)) out.push({ lvl: 'info', text: `IR1 OFF dengan capture NAM "${n}". Kalau capture ini amp sahaja (tanpa cab), hidupkan IR1.` });
  }
  return out;
}

export function modelName(b, P) {
  if (b.id === 4 && isNam(b.model)) { const n = P && P.namBy ? P.namBy[b.model] : (typeof P === 'string' ? P : ''); return 'NAM #' + (b.model - NAM0 + 73) + (n ? ': ' + n : ''); }
  if (b.id === 4 && AMPS[b.model]) return AMPS[b.model] + ' (amp terbina)';
  if (MODEL[b.id] && MODEL[b.id][b.model]) return MODEL[b.id][b.model];
  return 'model #' + b.model;
}
const known = b => PAR[b.id + ':' + (b.id === 4 && isNam(b.model) ? 98 : b.model)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* r = hasil compareTone(rujukan, rakaman kau); sc = scene preset yang dirakam.
   Pulangkan senarai cadangan knob: {blk, knob, from, to, why, note} */
export function adviseKnobs(r, preset, sc) {
  const out = [], B = id => sc.blocks.find(b => b.id === id);
  const amp = B(4), efx = B(3), dly = B(7), rvb = B(8);
  const an = amp ? 'AMP1 · ' + modelName(amp, preset) : 'AMP1';
  const add = (blk, knob, from, to, why, note) => out.push({ blk, knob, from, to, why, note });
  const P = r.parts || {};

  // ---- Delay ----
  if (P.echo) {
    const rl = P.echo.ref, ml = P.echo.mine;
    if (rl != null) {
      const ms = Math.round(rl * 1000), tgt = msToD(ms);
      if (!dly) add('DLY1', 'Blok', 'tiada', 'tambah blok delay', `Rujukan ada delay sekitar ${ms} ms.`);
      else if (!dly.on) add('DLY1', 'ON/OFF', 'OFF', 'ON', `Rujukan ada delay sekitar ${ms} ms.`);
      if (dly && dly.model === 1) {
        const cur = dly.vals[2];
        if (Math.abs(dToMs(cur) - ms) / ms > 0.12) add('DLY1', 'D.TIME', `${cur} (${dToMs(cur)} ms)`, `${tgt} (${dToMs(tgt)} ms)`, `Jarak gema rujukan ${ms} ms.`);
      } else if (dly) add('DLY1', 'D.TIME', '—', `≈ ${ms} ms`, `Jarak gema rujukan ${ms} ms.`, 'Formula ms disahkan untuk Digi Delay sahaja. Semak nilai ms di NUX Audio app.');
    } else if (ml != null && dly && dly.on) {
      const lv = dly.model === 1 ? dly.vals[0] : null;
      add('DLY1', dly.model === 1 ? 'E.LEVEL' : 'Level/Mix', lv != null ? String(lv) : '—', lv != null ? String(clamp(lv - 15, 0, 100)) + ' atau OFF' : 'turunkan atau OFF', `Patch kau ada delay ${Math.round(ml * 1000)} ms, rujukan tiada delay jelas.`);
    }
  }

  // ---- Ekor (reverb + feedback delay) ----
  if (P.tail) {
    const t = P.tail, longer = t.ratio < 0.7, shorter = t.ratio > 1.4;
    if (longer || shorter) {
      const why = `Ekor kau ${t.mine.toFixed(2)} s, rujukan ${t.ref.toFixed(2)} s.`, s = longer ? 1 : -1;
      const step = clamp(Math.round(Math.abs(Math.log(t.ratio)) * 25), 5, 20);
      if (!rvb || !rvb.on) { if (longer) add('RVB1', 'ON/OFF', rvb ? 'OFF' : 'tiada', 'ON', why); }
      else if (known(rvb) && known(rvb).includes('DECAY')) {
        const N = known(rvb), di = N.indexOf('DECAY'), li = N.indexOf('LEVEL'), rn = 'RVB1 · ' + modelName(rvb);
        add(rn, 'DECAY', String(rvb.vals[di]), String(clamp(rvb.vals[di] + s * step, 0, 100)), why);
        if (li >= 0) add(rn, 'LEVEL', String(rvb.vals[li]), String(clamp(rvb.vals[li] + s * Math.round(step * 0.6), 0, 100)), why);
      } else add('RVB1', 'Decay/Level', modelName(rvb), longer ? 'naikkan' : 'turunkan', why, 'Nama knob reverb ' + modelName(rvb) + ' belum dipetakan.');
      if (dly && dly.on && dly.model === 1 && P.echo && P.echo.ref != null)
        add('DLY1', 'F.BACK', String(dly.vals[1]), String(clamp(dly.vals[1] + s * Math.round(step / 2), 0, 100)), why + ' Delay juga menyumbang kepada ekor.');
    }
  }

  // ---- Gain ----
  if (P.gain && Math.abs(P.gain.dc) > 1.5) {
    const dc = P.gain.dc, up = dc > 0, step = clamp(Math.round(Math.abs(dc) * 5), 5, 25);
    const why = up ? `Patch kau lebih bersih (crest lebih tinggi ${dc.toFixed(1)} dB).` : `Patch kau lebih padat/herot (crest lebih rendah ${(-dc).toFixed(1)} dB).`;
    const AN = amp && known(amp), gi = AN ? (AN.indexOf('GAIN') >= 0 ? AN.indexOf('GAIN') : AN.indexOf('INPUT')) : -1;
    if (amp && gi >= 0) add(an, AN[gi] + (isNam(amp.model) ? ' (gain NAM)' : ''), String(amp.vals[gi]), String(clamp(amp.vals[gi] + (up ? step : -step), 0, 100)), why);
    else if (amp) add(an, 'Gain', modelName(amp, preset), up ? 'naikkan' : 'turunkan', why, 'Nama knob amp ini belum dipetakan.');
    const isDrive = efx && !EFX_NODRIVE.has(efx.model), en = efx ? 'EFX1 · ' + modelName(efx) : 'EFX1';
    const di = efx && known(efx) ? known(efx).indexOf('DRIVE') : -1;
    if (up) {
      if (!efx) add('EFX1', 'Blok', 'tiada', 'tambah overdrive (cth T Screamer)', why + ' Boost overdrive sebelum amp memadatkan distortion.');
      else if (!isDrive) add(en, 'Model', modelName(efx), 'tukar ke overdrive (cth T Screamer)', why + ' Pedal ini bukan pedal drive.');
      else if (!efx.on) add(en, 'ON/OFF', 'OFF', 'ON (sebagai boost)', why + ' Boost overdrive sebelum amp memadatkan distortion.');
      else if (di >= 0) add(en, 'DRIVE', String(efx.vals[di]), String(clamp(efx.vals[di] + Math.round(step / 2), 0, 100)), why);
    } else if (efx && efx.on && isDrive) {
      if (di >= 0) add(en, 'DRIVE', String(efx.vals[di]), String(clamp(efx.vals[di] - step, 0, 100)) + ' atau OFF', why);
      else add(en, 'Drive / ON', 'ON', 'kurangkan drive atau OFF', why);
    }
  }

  // ---- EQ ----
  const eq = B(6), useEq = r.bands && eq && eq.on && eq.model === 0;
  if (useEq) {
    const d = r.bands.diff, N = known(eq), en = 'EQ1 · 6-band EQ', f = v => (eqDb(v) > 0 ? '+' : '') + eqDb(v) + ' dB';
    EQ6_BANDS.forEach((idx, k) => {
      const dv = idx.reduce((a, i) => a + d[i], 0) / idx.length;
      if (Math.abs(dv) < 2) return;
      const cur = eq.vals[k], nv = clamp(cur + Math.round(clamp(-dv, -6, 6) / 0.3), 0, 100);
      if (nv !== cur) add(en, N[k], `${cur} (${f(cur)})`, `${nv} (${f(nv)})`, `Sekitar ${N[k]} kau ${dv < 0 ? 'kurang' : 'lebih'} ${Math.abs(dv).toFixed(1)} dB berbanding rujukan.`);
    });
  }
  if (r.bands && amp && !useEq) {
    const d = r.bands.diff, g = name => { const G = BAND_GROUPS.find(x => x.name === name); let s = 0; for (let i = G.from; i <= G.to; i++) s += d[i]; return s / (G.to - G.from + 1); };
    const AN = known(amp) || [];
    const zones = [['BASS', AN.indexOf('BASS'), (g('Bass'))], ['MIDDLE', AN.indexOf('MIDDLE'), (g('Mid rendah') + g('Mid')) / 2], ['TREBLE', AN.indexOf('TREBLE'), (g('Presence') + g('Treble')) / 2]];
    for (const [knob, idx, dv] of zones) {
      if (Math.abs(dv) < 2) continue;
      const up = dv < 0, step = clamp(Math.round(Math.abs(dv) * 2.5), 3, 15);
      const why = `${knob === 'BASS' ? 'Bass' : knob === 'MIDDLE' ? 'Mid' : 'Treble/presence'} kau ${up ? 'kurang' : 'lebih'} ${Math.abs(dv).toFixed(1)} dB berbanding rujukan.`;
      if (idx >= 0) add(an, knob, String(amp.vals[idx]), String(clamp(amp.vals[idx] + (up ? step : -step), 0, 100)), why);
      else add(an, knob, '—', up ? 'naikkan' : 'turunkan', why, 'Nama knob amp ini belum dipetakan.');
    }
  }
  return out;
}

export function presetSummary(P, sc) {
  return sc.blocks.map(b => `${BLK[b.id] || '#' + b.id}1${b.on ? '' : ' (off)'}`).join(' → ');
}
export { known };
/* Nama knob untuk paparan: nama yang dipetakan (null = nilai tersembunyi), atau P1..Pn sehingga nilai bukan sifar terakhir */
export function paramNames(b) {
  const k = known(b); if (k) return k;
  let last = -1; b.vals.forEach((v, i) => { if (v) last = i; });
  return b.vals.slice(0, Math.max(1, last + 1)).map((_, i) => 'P' + (i + 1));
}
export const isKnown = b => !!known(b);
const POWER = { 0: 'EL84' };
/* Teks kecil di bawah knob: ms untuk D.TIME Digi Delay, dB untuk 6-band EQ, nama tiub untuk POWER AMP */
export function knobSub(b, i) {
  const n = paramNames(b)[i];
  if (b.id === 7 && b.model === 1 && i === 2) return dToMs(b.vals[i]) + ' ms';
  if (b.id === 6 && b.model === 0) { const db = eqDb(b.vals[i]); return (db > 0 ? '+' : '') + db + ' dB'; }
  if (b.id === 4 && n === 'POWER AMP') return POWER[b.vals[i]] || 'jenis #' + b.vals[i];
  return '';
}
/* Kunci sasaran sama dengan Video Jamming (blok:model:indeks, semua NAM dikira model 98) */
export const tgtKey = (b, i) => b.id + ':' + (b.id === 4 && isNam(b.model) ? 98 : b.model) + ':' + i;
