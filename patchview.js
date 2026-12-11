/* Paparan preset MG-50Li penuh (dipindah dari Video Jamming · tab Patch):
   rantai blok, knob setiap blok, semakan amp + IR, dan sasaran julat knob. Hanya membaca fail. */
import { BLK, modelName, paramNames, isKnown, knobSub, tgtKey, chainChecks } from './mg50.js';

const COL = { 1: '#9aa82a', 2: '#f2e41b', 3: '#c9c9c9', 4: '#e53935', 5: '#b8c4d6', 6: '#e6e6e6', 7: '#7fe0dc', 8: '#b06ad9', 9: '#b8c4d6', 10: '#f39c4b', 11: '#3d6fe8' };
const LS = 'stemjam.patch.targets.v1';

function loadTgt() {
  try {
    const t = JSON.parse(localStorage.getItem(LS) || 'null');
    if (t) return t;
    // pindah sasaran lama dari Video Jamming (alamat yang sama, storan dikongsi)
    const vj = JSON.parse(localStorage.getItem('scaleTrainer') || '{}');
    if (vj && vj.ptTgt && Object.keys(vj.ptTgt).length) { localStorage.setItem(LS, JSON.stringify(vj.ptTgt)); return vj.ptTgt; }
  } catch (e) {}
  return {};
}
let TGT = loadTgt();
const saveTgt = () => { try { localStorage.setItem(LS, JSON.stringify(TGT)); } catch (e) {} };

function check(b) {
  const out = [];
  paramNames(b).forEach((nm, i) => { if (!nm) return; const t = TGT[tgtKey(b, i)]; if (!t) return; const v = b.vals[i]; out.push({ i, name: nm, v, t, st: v < t.min ? 'lo' : v > t.max ? 'hi' : 'ok' }); });
  return out;
}

function knob(v, name, chk, sub) {
  const a0 = 135, sweep = 270, ang = a0 + sweep * Math.max(0, Math.min(100, v)) / 100, r = 34, cx = 43, cy = 43;
  const pt = a => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)];
  const [x0, y0] = pt(a0), [x1, y1] = pt(ang), [x2, y2] = pt(a0 + sweep), big = (ang - a0) > 180 ? 1 : 0;
  const col = chk ? (chk.st === 'ok' ? '#34d399' : '#fb7185') : '#7fe0dc';
  return `<div class="pv-k"><svg viewBox="0 0 86 86"><path d="M${x0} ${y0} A${r} ${r} 0 1 1 ${x2} ${y2}" fill="none" stroke="#22386b" stroke-width="7" stroke-linecap="round"/>${v > 0 ? `<path d="M${x0} ${y0} A${r} ${r} 0 ${big} 1 ${x1} ${y1}" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round"/>` : ''}<text x="43" y="50" text-anchor="middle" font-size="20" font-weight="800" fill="#eef2ff">${v}</text></svg><b>${name}</b>${sub ? `<small class="dim">${sub}</small>` : ''}${chk ? `<small style="color:${col}">${chk.st === 'ok' ? '✓ ' : '✗ '}${chk.t.min}–${chk.t.max}</small>` : ''}</div>`;
}

const BID = { GATE: 1, CMP: 2, EFX: 3, AMP: 4, IR: 5, EQ: 6, DLY: 7, RVB: 8, 'S/R': 9, WAH: 10, MOD: 11 };
const blkIdOf = name => { const m = /^([A-Z/]+)1/.exec(name || ''); return m ? BID[m[1]] : null; };
/* Status setiap blok berdasarkan rujukan tone (lagu): ✗ ada cadangan, ✓ diukur dan sepadan, ? belum boleh diukur */
function audioStatus(S, A, P) {
  if (!A) return null;
  const st = {}, r = A.r, parts = r.parts || {};
  const eq = S.blocks.find(b => b.id === 6), useEq = r.bands && eq && eq.on && eq.model === 0;
  const covered = new Set();
  if (r.bands) covered.add(useEq ? 6 : 4);
  if (parts.gain) { covered.add(4); covered.add(3); }
  if (parts.echo) covered.add(7);
  if (parts.tail) { covered.add(8); }
  covered.add(5); // IR disemak melalui semakan amp + cabinet
  S.blocks.forEach(b => { st[b.id] = { s: covered.has(b.id) ? 'ok' : 'na', items: [] }; });
  A.k.forEach(x => { const id = blkIdOf(x.blk); if (id && st[id]) { st[id].s = 'bad'; st[id].items.push(x); } else if (id === 7 || id === 8 || id === 3) { st[id] = { s: 'bad', items: [x] }; } });
  chainChecks(P, S).forEach(c => { if (c.lvl !== 'warn') return; const id = /IR1/.test(c.text) && /Matikan|Hidupkan IR1/.test(c.text) ? 5 : 4; if (st[id]) { st[id].s = 'bad'; st[id].items.push({ knob: 'Rantai', from: '', to: '', why: c.text }); } });
  return st;
}

export function createPatchView(root) {
  let P = null, sc = 0, sel = null, editing = false, AUD = null;
  root.innerHTML = '';
  const render = () => {
    if (!P) { root.innerHTML = ''; return; }
    const S = P.scenes[sc] || P.scenes[0];
    if (sel === null || !S.blocks.find(b => b.id === sel)) sel = (S.blocks.find(b => b.id === 4) || S.blocks[0] || {}).id;
    const AS = audioStatus(S, AUD, P);
    const chain = S.blocks.map(b => {
      let flag = '';
      if (AS) { const a = AS[b.id] || { s: 'na' }; flag = `<span class="pv-flag" style="background:${a.s === 'bad' ? '#e11d48' : a.s === 'ok' ? '#059669' : '#475569'}" title="${a.s === 'na' ? 'Belum boleh diukur dari bunyi' : ''}">${a.s === 'bad' ? '✗' : a.s === 'ok' ? '✓' : '?'}</span>`; }
      else { const ck = check(b), bad = ck.some(x => x.st !== 'ok'); if (ck.length) flag = `<span class="pv-flag" style="background:${bad ? '#e11d48' : '#059669'}">${bad ? '✗' : '✓'}</span>`; }
      return `<button class="pv-b ${b.on ? '' : 'off'} ${b.id === sel ? 'sel' : ''}" data-id="${b.id}" style="background:${COL[b.id] || '#999'}">${BLK[b.id] || '#' + b.id}1<small>${b.on ? 'ON' : 'OFF'}</small>${flag}</button>`;
    }).join('');
    const legend = AS ? `<div class="dim" style="margin:-4px 0 8px;font-size:12.5px">Tanda ikut <b style="color:var(--acc)">rujukan tone (${AUD.name || 'lagu'})</b>: ✗ perlu ubah · ✓ sepadan · ? belum boleh diukur dari bunyi (gate, compressor, modulation)</div>`
      : `<div class="dim" style="margin:-4px 0 8px;font-size:12.5px">Tanda ikut <b>sasaran julat preset</b>. Simpan profil rujukan dan buat rakaman di bahagian 1–2 untuk tanda ikut lagu.</div>`;
    const b = S.blocks.find(x => x.id === sel);
    let blk = '';
    if (b) {
      const ck = check(b);
      blk = `<div class="pv-bt">${BLK[b.id] || '#' + b.id}1 · ${modelName(b, P)} · <span style="color:${b.on ? '#34d399' : '#fb7185'}">${b.on ? 'ON' : 'OFF'}</span>${isKnown(b) ? '' : ' <span class="dim">(nama knob model ini belum dipetakan)</span>'}</div>
        <div class="pv-knobs">${paramNames(b).map((nm, i) => nm ? knob(b.vals[i], nm, ck.find(x => x.i === i), knobSub(b, i)) : '').join('')}</div>`;
      if (AS) { const a = AS[b.id] || { s: 'na', items: [] };
        blk += `<div class="pv-bt" style="margin-top:10px">Ikut rujukan tone</div>` + (a.s === 'bad' ? a.items.map(x => `<div class="pv-row"><i style="color:#fb7185">✗</i><span>${x.knob}${x.from !== '' ? ': ' + x.from + ' → <b>' + x.to + '</b>' : ''}<br><span class="dim">${x.why}</span></span></div>`).join('')
          : a.s === 'ok' ? '<div class="pv-row"><i style="color:#34d399">✓</i><span>Sepadan dengan rujukan untuk aspek yang diukur.</span></div>'
          : '<div class="pv-row"><i style="color:#9aa6c8">?</i><span class="dim">Blok ini belum boleh dinilai dari bunyi lagu. Guna sasaran julat atau telinga kau.</span></div>'); }
    }
    // keputusan sasaran
    const rows = []; let nBad = 0;
    S.blocks.forEach(x => {
      const ck = check(x); if (!ck.length) return; const n = BLK[x.id] || '#' + x.id;
      if (!x.on) rows.push(`<div class="pv-row"><i style="color:#ffc27a">!</i><span><b>${n}1 OFF</b>, tapi ada sasaran untuk blok ini.</span></div>`);
      ck.forEach(c => {
        if (c.st === 'ok') rows.push(`<div class="pv-row"><i style="color:#34d399">✓</i><span>${n} ${c.name} = <b>${c.v}</b> (sasaran ${c.t.min}–${c.t.max})</span></div>`);
        else { nBad++; rows.push(`<div class="pv-row"><i style="color:#fb7185">✗</i><span>${n} ${c.name} = <b>${c.v}</b> → ${c.st === 'lo' ? 'naikkan' : 'turunkan'} ke <b>${c.st === 'lo' ? c.t.min : c.t.max}</b> (sasaran ${c.t.min}–${c.t.max})</span></div>`); }
      });
    });
    const cc = chainChecks(P, S).map(c => `<div class="pv-row"><i style="color:${c.lvl === 'warn' ? '#f5b301' : '#7fe0dc'}">${c.lvl === 'warn' ? '⚠' : 'ℹ'}</i><span>${c.text}</span></div>`).join('');
    const res = cc + (rows.length ? `<div style="font-weight:800;margin:6px 0;color:${nBad ? '#fb7185' : '#34d399'}">${nBad ? nBad + ' knob belum ikut sasaran' : '✓ Semua knob ikut sasaran'}</div>` + rows.join('')
      : '<div class="dim">Belum ada sasaran julat. Tekan "Jadikan sasaran" pada preset yang bunyinya kau suka, atau "Ubah sasaran" untuk tetapkan sendiri.</div>');
    // editor sasaran
    let ed = '';
    if (editing) {
      const tr = [];
      S.blocks.forEach(x => paramNames(x).forEach((nm, i) => {
        if (!nm || nm === 'POWER AMP') return; const k = tgtKey(x, i), t = TGT[k] || {}, sub = knobSub(x, i);
        tr.push(`<tr><td>${BLK[x.id] || '#' + x.id}</td><td>${nm}</td><td>${x.vals[i]}${sub ? ' <span class="dim">(' + sub + ')</span>' : ''}</td><td><input type="number" min="0" max="100" data-k="${k}" data-f="min" value="${t.min ?? ''}"></td><td><input type="number" min="0" max="100" data-k="${k}" data-f="max" value="${t.max ?? ''}"></td></tr>`);
      }));
      ed = `<div class="pv-ed"><div class="pv-bt">Sasaran julat (kosongkan untuk tidak disemak)</div><table class="t-kn"><tr><th>Blok</th><th>Knob</th><th>Sekarang</th><th>Min</th><th>Maks</th></tr>${tr.join('')}</table><div class="row" style="margin-top:8px"><button data-act="clear">Padam semua sasaran</button></div></div>`;
    }
    root.innerHTML = `<div class="pv-chain">${chain}</div>${legend}
      <div class="pv-grid"><div class="pv-box">${blk}</div>
      <div class="pv-box"><div class="pv-bt">Semakan preset · S${sc + 1}</div>${res}
        <div class="row" style="margin-top:10px"><button data-act="set">🎯 Jadikan sasaran (±5)</button><button data-act="edit">${editing ? 'Tutup' : '✎ Ubah'} sasaran</button></div></div></div>${ed}`;
    root.querySelectorAll('.pv-b').forEach(e => e.onclick = () => { sel = +e.dataset.id; render(); });
    root.querySelector('[data-act=set]').onclick = () => {
      const T = {};
      S.blocks.filter(x => x.on).forEach(x => paramNames(x).forEach((nm, i) => {
        if (!nm || nm === 'POWER AMP' || !isKnown(x)) return; const v = x.vals[i];
        T[tgtKey(x, i)] = { min: Math.max(0, v - 5), max: Math.min(100, v + 5) };
      }));
      TGT = T; saveTgt(); render();
    };
    root.querySelector('[data-act=edit]').onclick = () => { editing = !editing; render(); };
    const clr = root.querySelector('[data-act=clear]'); if (clr) clr.onclick = () => { TGT = {}; saveTgt(); render(); };
    root.querySelectorAll('.pv-ed input').forEach(inp => inp.onchange = () => {
      const k = inp.dataset.k, o = TGT[k] || {}; o[inp.dataset.f] = inp.value === '' ? null : Math.max(0, Math.min(100, +inp.value));
      if (o.min == null && o.max == null) delete TGT[k];
      else { if (o.min == null) o.min = 0; if (o.max == null) o.max = 100; if (o.min > o.max) { if (inp.dataset.f === 'max') o.min = o.max; else o.max = o.min; } TGT[k] = o; }
      saveTgt(); render();
    });
  };
  return {
    set(preset, scene) { P = preset; sc = scene || 0; sel = null; render(); },
    audio(a) { AUD = a; render(); },
    scene(s) { sc = s; render(); }
  };
}
