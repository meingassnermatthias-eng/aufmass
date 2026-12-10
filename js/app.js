// Aufmaß – Baustellen-App zum FassadenPlaner.
// UK-Reihen (Profillagen wie „Maße vom Monteur“, T/L/W/H) und Fenster (Lage, Mauerlichte, Tiefe) messen, Fotos und Notizen dazu,
// als Datei zurückschicken. Das Paket aus dem FassadenPlaner („Fürs Aufmaß mitnehmen“) liefert Ansichten, Reihen und Fenster als Skizze;
// ohne Paket geht es auch (nur Namen und Maße). Format der Dateien: siehe FassadenPlaner js/baustelle.js.
'use strict';
(() => {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const LS = 'aufmass-1';
  const EINHEIT = { mm: 1, cm: 10, m: 1000 };
  const DEZ = { mm: 0, cm: 1, m: 3 };
  const APP = window.AufApp || null;
  const uid = () => Math.random().toString(36).slice(2, 10);
  const fz = (v, d = 1) => v == null || !isFinite(+v) ? '' : String(Math.round(+v * 10 ** d) / 10 ** d).replace('.', ',');
  const num = s => { if (s == null || s === '') return null; const v = parseFloat(String(s).replace(',', '.')); return isFinite(v) ? v : null; };
  const F_FELDER = ['x', 'y', 'b', 'h', 'tiefe'];

  /** Wie im FassadenPlaner (core.aufmassEingabe): Zahlen, Dezimalkomma, „600*3“, Kennung T/L/W hinter der Zahl, H = Hutprofil (U wird zu H). */
  function eingabe(text) {
    const werte = [], typen = [];
    for (const t of String(text || '').replace(/(\d),(\d)/g, '$1.$2').split(/[\s;\/|]+|,/)) {
      if (!t) continue;
      if (/^[tlwhu]$/i.test(t)) { if (typen.length) typen[typen.length - 1] = t.toUpperCase().replace('U', 'H'); continue; }
      const m = t.match(/^(-?\d+(?:\.\d+)?)([tlwhu])?(?:[*x×](\d+))?([tlwhu])?$/i); if (!m) continue;
      const ty = (m[2] || m[4] || '').toUpperCase().replace('U', 'H');
      for (let k = 0; k < (m[3] ? Math.min(+m[3], 500) : 1); k++) { werte.push(+m[1]); typen.push(ty); }
    }
    return { werte, typen };
  }

  // ------------------------------------------------------------------ Daten am Gerät
  const STD = () => ({ einheit: 'cm', abX: 'links', abY: 'unten', tiefeAb: 'wand', reiheAb: 'links', art: 'bezug', bezug: 'umriss' });
  const leer = () => ({ version: 1, von: '', projekt: { nr: '', name: '' }, paket: null, ansichten: [], aktiv: 0, std: STD() });
  let D = (() => { try { const d = JSON.parse(localStorage.getItem(LS)); if (d && d.version === 1) { d.std = { ...STD(), ...(d.std || {}) }; return d; } } catch { } return leer(); })();
  function sichern() { try { localStorage.setItem(LS, JSON.stringify(D)); } catch (e) { toast('Speichern am Gerät fehlgeschlagen: ' + e.message); } }
  window.AufSichern = sichern;

  const fotoDb = (() => {
    let dbp = null;
    const db = () => dbp || (dbp = new Promise((res, rej) => { const q = indexedDB.open('aufmass', 1); q.onupgradeneeded = () => q.result.createObjectStore('fotos', { keyPath: 'id' }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }));
    const tx = async (m, f) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('fotos', m), r = f(t.objectStore('fotos')); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
    return { put: o => tx('readwrite', s => s.put(o)), get: id => tx('readonly', s => s.get(id)), del: id => tx('readwrite', s => s.delete(id)), clear: () => tx('readwrite', s => s.clear()) };
  })();
  const fotoUrl = new Map();
  async function fotoBilder() {
    for (const img of document.querySelectorAll('img[data-foto]')) {
      const id = img.dataset.foto;
      if (!fotoUrl.has(id)) { const f = await fotoDb.get(id).catch(() => null); fotoUrl.set(id, f ? 'data:image/jpeg;base64,' + f.b64 : ''); }
      img.src = fotoUrl.get(id);
    }
  }

  // ------------------------------------------------------------------ Zugriff
  const akt = () => D.ansichten[D.aktiv] || null;
  const paketAns = A => (A && A.ref && D.paket ? D.paket.ansichten.find(x => x.id === A.id) : null) || null;
  function bboxVon(pts) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return { x0, y0, x1, y1 }; }
  /** Ohne Plan: Wand als Rechteck aus den gemessenen Außenmaßen (A.wand = {b, h, einheit}, roh), Ecke links unten = 0/0. */
  const wandMm = A => { const w = A && !paketAns(A) && A.wand, f = w && (EINHEIT[w.einheit] || 10); return w && +w.b > 0 && +w.h > 0 ? { b: w.b * f, h: w.h * f } : null; };
  const umrissVon = A => { const P = paketAns(A); if (P && P.umriss && P.umriss.length >= 3) return P.umriss; const w = wandMm(A); return w ? [[0, 0], [w.b, 0], [w.b, w.h], [0, w.h]] : null; };
  const umrissBB = A => { const U = umrissVon(A); return U ? bboxVon(U) : null; };

  function reihenListe(A) {
    const P = paketAns(A), L = [];
    for (const pr of (P && P.reihen) || []) L.push({ id: pr.id, plan: pr, m: A.reihen.find(r => r.id === pr.id) || null });
    for (const r of A.reihen) if (r.neu) L.push({ id: r.id, plan: null, m: r });
    return L;
  }
  function fensterListe(A) {
    const P = paketAns(A), L = [];
    for (const pf of (P && P.fenster) || []) L.push({ id: pf.id, plan: pf, m: A.fenster.find(f => f.id === pf.id) || null });
    for (const f of A.fenster) if (f.neu) L.push({ id: f.id, plan: null, m: f });
    return L;
  }
  /** Nächster freier Name „Reihe n“ / „Fn“ (Plan-Namen können Lücken haben, z. B. Reihe 1, 2, 3, 6, 7). */
  const freierName = (liste, vor) => { const da = new Set(liste.map(x => ((x.m || x.plan).name || '').trim())); let n = 1; while (da.has(vor + n)) n++; return vor + n; };
  const reiheGemessen = m => !!(m && m.werte.length);
  const fensterGemessen = m => !!(m && F_FELDER.some(q => m[q] != null));
  const textVon = r => r.werte.map(x => x.w + x.t).join(' ');

  /** Einstellungen einer Reihe (Messung, sonst Plan). */
  const reiheEinst = row => row.m || { o: row.plan.o, einheit: row.plan.einheit, art: row.plan.art, ab: row.plan.ab, bezug: row.plan.bezug, versatz: row.plan.versatz };
  function reiheEintrag(A, row) {
    if (row.m) return row.m;
    const p = row.plan;
    row.m = { id: p.id, neu: false, name: p.name, o: p.o, bereich: null, werte: [], einheit: p.einheit || D.std.einheit, art: p.art || 'bezug', ab: p.ab || (p.o === 'h' ? 'unten' : 'links'), bezug: p.bezug || 'umriss', versatz: +p.versatz || 0, notiz: '', fotos: [] };
    A.reihen.push(row.m); return row.m;
  }
  function fensterEintrag(A, row) {
    if (row.m) return row.m;
    const p = row.plan;
    row.m = { id: p.id, neu: false, name: p.name, x: null, y: null, b: null, h: null, tiefe: null, einheit: D.std.einheit, abX: D.std.abX, abY: D.std.abY, tiefeAb: D.std.tiefeAb, notiz: '', fotos: [] };
    A.fenster.push(row.m); return row.m;
  }

  /** Rechteck der Reihe in Ansichtskoordinaten (mm). */
  function reiheRect(A, row) {
    if (row.plan) return row.plan.rechteck;
    const bb = umrissBB(A); if (!bb) return null;
    const r = row.m, f = EINHEIT[r.einheit] || 10, v = r.o !== 'h', von = num(r.bereich && r.bereich.von), bis = num(r.bereich && r.bereich.bis);
    if (von == null || bis == null) return bb;
    const lo = v ? bb.y0 : bb.x0, a = lo + Math.min(von, bis) * f, b = lo + Math.max(von, bis) * f;
    return v ? { x0: bb.x0, y0: a, x1: bb.x1, y1: b } : { x0: a, y0: bb.y0, x1: b, y1: bb.y1 };
  }
  /** Profile einer Reihe: u = Abstand ab Nullpunkt (Einheit), pos = Lage in der Ansicht (mm, wenn bekannt). */
  function profilLagen(A, row, s, text) {
    const bb = umrissBB(A), rahmen = (row.plan && row.plan.rahmen && (row.plan.rahmen[s.bezug] || row.plan.rahmen.umriss)) || bb;
    const v = s.o !== 'h', f = EINHEIT[s.einheit] || 10, hinten = s.ab === 'rechts' || s.ab === 'oben', vers = +s.versatz || 0;
    const nullp = rahmen ? (hinten ? (v ? rahmen.x1 : rahmen.y1) - vers : (v ? rahmen.x0 : rahmen.y0) + vers) : null;
    const e = eingabe(text); let sum = 0;
    return { nullp, f, hinten, L: e.werte.map((w, i) => { const u = s.art === 'kette' ? (sum += w) : w; return { u, w, t: e.typen[i], pos: nullp == null ? null : hinten ? nullp - u * f : nullp + u * f, null0: Math.abs(w) < 1e-9 && s.art !== 'kette' }; }) };
  }
  /** Plan-Werte eines Fensters im Messbezug m (roh, Einheit von m). */
  function fensterPlanRoh(A, pf, m) {
    const bb = umrissBB(A), P = paketAns(A); if (!bb || !pf) return null;
    const f = EINHEIT[m.einheit] || 10;
    const x = m.abX === 'rechts' ? bb.x1 - (pf.x + pf.b) : pf.x - bb.x0, y = m.abY === 'oben' ? bb.y1 - (pf.y + pf.h) : pf.y - bb.y0;
    const t = (+pf.einbau || 0) + (m.tiefeAb === 'uk' ? +P.wandabstand || 0 : m.tiefeAb === 'platte' ? (+P.wandabstand || 0) + (+P.platte || 0) : 0);
    return { x: x / f, y: y / f, b: pf.b / f, h: pf.h / f, tiefe: t / f };
  }
  /** Gemessenes Fenster als Rechteck in der Ansicht (fehlende Werte aus dem Plan). */
  function fensterRect(A, row) {
    const bb = umrissBB(A); if (!bb) return null;
    const m = row.m, p = row.plan;
    if (!fensterGemessen(m)) return p ? { x0: p.x, y0: p.y, x1: p.x + p.b, y1: p.y + p.h } : null;
    const f = EINHEIT[m.einheit] || 10, P = p ? fensterPlanRoh(A, p, m) : {};
    const g = q => m[q] != null ? m[q] : P && P[q] != null ? P[q] : null;
    const b = g('b'), h = g('h'), x = g('x'), y = g('y'); if ([b, h, x, y].some(v => v == null)) return p ? { x0: p.x, y0: p.y, x1: p.x + p.b, y1: p.y + p.h } : null;
    const x0 = m.abX === 'rechts' ? bb.x1 - x * f - b * f : bb.x0 + x * f, y0 = m.abY === 'oben' ? bb.y1 - y * f - h * f : bb.y0 + y * f;
    return { x0, y0, x1: x0 + b * f, y1: y0 + h * f };
  }

  // ------------------------------------------------------------------ Auswahl und Eingabe
  let sel = null;                  // { art: 'reihe' | 'fenster', id } | { art: 'wand' } (Wandmaße ohne Plan)
  const ed = { ziel: 'werte', buf: '', idx: null, ersetzen: false, typ: '' };
  const istWand = () => !!(sel && sel.art === 'wand');
  function waehlen(art, id, feld) {
    feldUebernehmen();
    sel = art ? { art, id } : null;
    Object.assign(ed, { ziel: art === 'fenster' ? 'x' : art === 'wand' ? 'wb' : 'werte', buf: '', idx: null, ersetzen: false, typ: '', einstAuf: null });
    if (art === 'fenster') feldStart(feld || 'x');
    if (art === 'wand') feldStart(feld || 'wb');
    alles();
  }
  const selRow = () => { const A = akt(); if (!A || !sel || sel.art === 'wand') return null; return (sel.art === 'reihe' ? reihenListe(A) : fensterListe(A)).find(x => x.id === sel.id) || null; };

  /** Zahlenfeld (Fenster, Bereich/Versatz der Reihe bzw. Wandmaße) zum Eintippen öffnen. */
  function feldStart(q) {
    if (istWand()) { const w = akt() && akt().wand; ed.ziel = q; ed.idx = null; ed.ersetzen = true; const v = w ? w[q === 'wb' ? 'b' : 'h'] : null; ed.buf = v == null ? '' : fz(v, 3); return; }
    const row = selRow(); if (!row) return;
    ed.ziel = q; ed.idx = null; ed.ersetzen = true;
    const v = sel.art === 'fenster' ? row.m && row.m[q] : q === 'versatz' ? reiheEinst(row).versatz : row.m && row.m.bereich ? row.m.bereich[q] : null;
    ed.buf = v == null ? '' : fz(v, 3);
  }
  function feldUebernehmen() {
    if (istWand()) {
      const A = akt(); if (!A || (ed.ziel !== 'wb' && ed.ziel !== 'wh')) return;
      const v = num(ed.buf), neu = ed.buf === '' ? null : v, k = ed.ziel === 'wb' ? 'b' : 'h';
      if ((ed.buf !== '' && v == null) || (neu != null && neu <= 0)) return;
      const w = A.wand || { b: null, h: null, einheit: D.std.einheit };
      if (w[k] === neu) return;
      w[k] = neu; A.wand = w; delete views[A.id]; sichern(); return;
    }
    const A = akt(), row = selRow(); if (!A || !row || ed.ziel === 'werte') return;
    const q = ed.ziel, v = num(ed.buf), neu = ed.buf === '' ? null : v;
    if (ed.buf !== '' && v == null) return;   // keine Zahl – nichts ändern
    if (sel.art === 'fenster') {
      if ((row.m ? row.m[q] : null) === neu) return;
      fensterEintrag(A, row)[q] = neu;
    } else if (q === 'versatz') {
      if ((+reiheEinst(row).versatz || 0) === (neu || 0)) return;
      reiheEintrag(A, row).versatz = neu || 0;
    } else {
      if ((row.m && row.m.bereich ? row.m.bereich[q] : null) === neu) return;
      const m = reiheEintrag(A, row);
      m.bereich = m.bereich || { von: null, bis: null }; m.bereich[q] = neu;
      if (m.bereich.von == null && m.bereich.bis == null) m.bereich = null;
    }
    sichern();
  }
  const FOLGE = { x: 'y', y: 'b', b: 'h', h: 'tiefe', tiefe: null, von: 'bis', bis: null, versatz: null, wb: 'wh', wh: null };

  function taste(k) {
    const A = akt(), row = selRow(); if (!A || (!row && !istWand())) return;
    if (istWand() && k === '⏎' && !FOLGE[ed.ziel]) { feldUebernehmen(); return waehlen(null); }   // Wand fertig → Skizze
    if (sel.art === 'reihe' && ed.ziel === 'werte') return werteTaste(A, row, k);
    // Zahlenfeld
    if (/^[0-9]$/.test(k) || k === ',' || k === '−') {
      if (ed.ersetzen) { ed.buf = ''; ed.ersetzen = false; }
      if (k === ',' && (ed.buf.includes(',') || ed.buf === '' )) { if (ed.buf === '') ed.buf = '0'; else return; }
      if (k === '−') { ed.buf = ed.buf.startsWith('-') ? ed.buf.slice(1) : '-' + ed.buf; return seite(); }
      ed.buf += k; return seite();
    }
    if (k === '⌫') { ed.ersetzen = false; ed.buf = ed.buf.slice(0, -1); return seite(); }
    if (k === '✕') { ed.buf = ''; ed.ersetzen = false; feldUebernehmen(); return alles(); }
    if (k === '⏎') {
      feldUebernehmen();
      const n = FOLGE[ed.ziel];
      if (n) feldStart(n); else if (sel.art === 'reihe') { ed.ziel = 'werte'; ed.buf = ''; } else { ed.buf = num(ed.buf) == null ? ed.buf : fz(num(ed.buf), 3); ed.ersetzen = true; }
      return alles();
    }
  }
  function werteTaste(A, row, k) {
    const r = reiheEintrag(A, row);
    const commit = t => {
      const w = ed.buf.replace(/,$/, '').replace(/\*$/, '');
      if (!/^-?\d+(,\d+)?(\*\d+)?$/.test(w)) { toast('„' + ed.buf + '“ ist keine Zahl'); return false; }
      const x = { w, t: t || '' };
      if (ed.idx != null && r.werte[ed.idx]) r.werte[ed.idx] = x; else r.werte.push(x);
      ed.buf = ''; ed.idx = null; ed.typ = ''; ed.ersetzen = false; return true;
    };
    if (/^[0-9]$/.test(k) || k === ',' || k === '−' || k === '×') {
      if (ed.ersetzen) { ed.buf = ''; ed.ersetzen = false; }
      const seg = ed.buf.split('*').pop();
      if (k === ',') { if (ed.buf.includes('*') || seg.includes(',')) return; if (seg === '') ed.buf += '0'; ed.buf += ','; }
      else if (k === '−') { if (ed.buf.includes('*')) return; ed.buf = ed.buf.startsWith('-') ? ed.buf.slice(1) : '-' + ed.buf; }
      else if (k === '×') { if (!ed.buf || ed.buf.includes('*')) return; ed.buf += '*'; }
      else ed.buf += k;
      return seite();
    }
    if (k === 'T' || k === 'L' || k === 'W' || k === 'H') {
      if (ed.buf) { if (!commit(k)) return; }
      else { const i = ed.idx != null ? ed.idx : r.werte.length - 1; if (i < 0) return; r.werte[i].t = r.werte[i].t === k ? '' : k; ed.idx = null; ed.ersetzen = false; }
      sichern(); return alles();
    }
    if (k === '⏎') { if (ed.buf) { if (!commit(ed.typ)) return; } else { ed.idx = null; ed.ersetzen = false; } sichern(); return alles(); }
    if (k === '⌫') {
      if (ed.ersetzen) { ed.buf = ''; ed.ersetzen = false; return seite(); }
      if (ed.buf) { ed.buf = ed.buf.slice(0, -1); return seite(); }
      if (ed.idx == null && r.werte.length) { const x = r.werte.pop(); ed.buf = x.w; ed.typ = x.t; sichern(); return alles(); }
      return;
    }
    if (k === '✕') {
      if (ed.idx != null) { r.werte.splice(ed.idx, 1); ed.idx = null; ed.buf = ''; ed.ersetzen = false; sichern(); return alles(); }
      ed.buf = ''; ed.typ = ''; return seite();
    }
  }

  // ------------------------------------------------------------------ Skizze (Pan/Zoom wie Karten-App)
  const svg = $('#svg');
  const views = {};
  let V = null;
  function einpassen(A) {
    const bb = umrissBB(A), W = svg.clientWidth || 600, H = (svg.clientHeight || 400) - 56;
    if (!bb || W < 10 || H < 10) return null;
    const bw = Math.max(bb.x1 - bb.x0, 1), bh = Math.max(bb.y1 - bb.y0, 1), s = Math.min(W / (bw * 1.08), H / (bh * 1.12));
    return { s, tx: W / 2 - (bb.x0 + bb.x1) / 2 * s, ty: H / 2 + (bb.y0 + bb.y1) / 2 * s };
  }
  const M = () => `matrix(${V.s},0,0,${-V.s},${V.tx},${V.ty})`;
  const P2 = pts => pts.map((q, i) => (i ? 'L' : 'M') + Math.round(q[0]) + ' ' + Math.round(q[1])).join('') + 'Z';
  const RP = r => `M${r.x0} ${r.y0}L${r.x1} ${r.y0}L${r.x1} ${r.y1}L${r.x0} ${r.y1}Z`;

  function zeichnen() {
    const A = akt(), P = paketAns(A), lr = $('#leer');
    if (!A) { svg.innerHTML = ''; lr.innerHTML = 'Noch kein Projekt.<small>Oben links auf „Projekt“ tippen: Paket aus dem FassadenPlaner laden oder ohne Plan anfangen.</small>'; lr.hidden = false; return; }
    const U = umrissVon(A);
    if (!U) { V = null; svg.innerHTML = ''; lr.innerHTML = `${esc(A.name)} – ohne Plan<small>Für die Skizze zuerst Breite und Höhe der Wand eintippen.</small><button class="haupt" data-a="wand">📐 Wandmaße eingeben</button>`; lr.hidden = false; return; }
    lr.hidden = true;
    V = views[A.id] || (views[A.id] = einpassen(A));
    if (!V) return;
    const k = 1 / V.s, fs = 13 * k;
    const lab = (x, y, t, cls = '') => `<text class="${cls}" transform="matrix(${k},0,0,${-k},${x},${y})">${esc(t)}</text>`;
    let g = P ? `<path d="${P.platten.map(P2).join('')}" fill="#f3f5f7" stroke="#c9d0d8" stroke-width="1" vector-effect="non-scaling-stroke"/>` : '';
    const wa = istWand();
    g += `<path${P ? '' : ' data-wand="1"'} d="${P2(U)}" fill="${P ? 'none' : wa ? 'rgba(240,140,30,.08)' : '#f3f5f7'}" stroke="${wa ? '#f08c1e' : '#1c2430'}" stroke-width="${wa ? 3 : 2}" vector-effect="non-scaling-stroke"/>`;
    if (!P) {   // Wandmaße anschreiben
      const w = A.wand, bb = bboxVon(U), e = w.einheit || 'cm';
      g += lab((bb.x0 + bb.x1) / 2, bb.y0 - 18 * k, `${fz(w.b, 3)} ${e}`, 'lm' + (wa && ed.ziel === 'wb' ? ' an' : ''));
      g += `<text class="lm${wa && ed.ziel === 'wh' ? ' an' : ''}" transform="matrix(0,${k},${k},0,${bb.x0 - 10 * k},${(bb.y0 + bb.y1) / 2})">${esc(fz(w.h, 3) + ' ' + e)}</text>`;
    }
    const RL = reihenListe(A), FL = fensterListe(A);
    // Reihen
    for (const row of RL) {
      const R = reiheRect(A, row); if (!R) continue;
      const an = sel && sel.art === 'reihe' && sel.id === row.id, ok = reiheGemessen(row.m);
      const d = row.plan && row.plan.form ? P2(row.plan.form) : RP(R);
      g += `<path data-r="${row.id}" d="${d}" fill="${an ? 'rgba(240,140,30,.13)' : ok ? 'rgba(21,128,61,.07)' : 'rgba(20,150,130,.06)'}" stroke="${an ? '#f08c1e' : ok ? '#15803d' : '#5fb3a6'}" stroke-width="${an ? 2.5 : 1.2}" stroke-dasharray="${an ? '' : '6 4'}" vector-effect="non-scaling-stroke"/>`;
      const v = (row.m || row.plan).o !== 'h';
      // geplante Profile grau, gemessene farbig
      const zeigen = (L, plan) => L.filter(x => x.pos != null && !x.null0).map(x => {
        const c = plan ? '#9aa5b1' : x.t === 'T' ? '#15803d' : x.t === 'L' ? '#b91c1c' : x.t === 'W' ? '#1d4ed8' : x.t === 'H' ? '#c2410c' : '#475569';
        const sw = plan ? 1 : x.t === 'T' || x.t === 'H' ? 3 : 1.8;
        return v ? `<line x1="${x.pos}" y1="${R.y0}" x2="${x.pos}" y2="${R.y1}" stroke="${c}" stroke-width="${sw}" vector-effect="non-scaling-stroke" pointer-events="none"/>`
          : `<line x1="${R.x0}" y1="${x.pos}" x2="${R.x1}" y2="${x.pos}" stroke="${c}" stroke-width="${sw}" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
      }).join('');
      if (row.plan && row.plan.text && (!ok || an)) g += zeigen(profilLagen(A, row, row.plan, row.plan.text).L, true);
      if (ok) g += zeigen(profilLagen(A, row, row.m, textVon(row.m)).L, false);
      if (an && ok) { const nl = profilLagen(A, row, row.m, '').nullp; if (nl != null) g += v ? `<line x1="${nl}" y1="${R.y0 - 20 * k}" x2="${nl}" y2="${R.y1 + 20 * k}" stroke="#f08c1e" stroke-width="2" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" pointer-events="none"/>` : `<line x1="${R.x0 - 20 * k}" y1="${nl}" x2="${R.x1 + 20 * k}" y2="${nl}" stroke="#f08c1e" stroke-width="2" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" pointer-events="none"/>`; }
      g += lab(R.x0 + 6 * k, R.y1 - 16 * k, (row.m || row.plan).name + (ok ? ' ✓' : ''), an ? 'la an' : ok ? 'la ok' : 'la');
    }
    // Fenster
    for (const row of FL) {
      const p = row.plan, an = sel && sel.art === 'fenster' && sel.id === row.id, ok = fensterGemessen(row.m);
      if (p) g += `<path data-f="${row.id}" d="${RP({ x0: p.x, y0: p.y, x1: p.x + p.b, y1: p.y + p.h })}" fill="${an ? 'rgba(240,140,30,.18)' : 'rgba(122,167,216,.22)'}" stroke="${an ? '#f08c1e' : '#3b6fb0'}" stroke-width="${an ? 2.5 : 1.2}" vector-effect="non-scaling-stroke"/>`;
      const R = ok ? fensterRect(A, row) : null;
      if (R) g += `<path data-f="${row.id}" d="${RP(R)}" fill="${p ? 'none' : 'rgba(122,167,216,.22)'}" stroke="#c2410c" stroke-width="2" stroke-dasharray="${p ? '5 3' : ''}" vector-effect="non-scaling-stroke"${p ? ' pointer-events="none"' : ''}/>`;
      const Q = R || (p ? { x0: p.x, y0: p.y, x1: p.x + p.b, y1: p.y + p.h } : null);
      if (Q) g += lab((Q.x0 + Q.x1) / 2, (Q.y0 + Q.y1) / 2 - 5 * k, (row.m || p).name + (ok ? ' ✓' : ''), an ? 'lf an' : ok ? 'lf ok' : 'lf');
    }
    svg.innerHTML = `<style>text{font:${13}px system-ui,sans-serif;fill:#334155;pointer-events:none}.la{fill:#0f766e;font-weight:600}.lf{text-anchor:middle;fill:#1e40af;font-weight:600}.lm{text-anchor:middle;fill:#475569;font-weight:600}.ok{fill:#15803d}.an{fill:#c2410c}</style><g id="welt" transform="${M()}">${g}</g>`;
  }

  const ptr = new Map(); let gest = null;
  function gestStart(target) { gest = { V0: { ...V }, pts: new Map([...ptr].map(([i, p]) => [i, { ...p }])), moved: gest ? gest.moved : false, target: target || (gest && gest.target) }; }
  svg.addEventListener('pointerdown', e => {
    if (!V) return;
    svg.setPointerCapture(e.pointerId); ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptr.size === 1) gest = null;
    gestStart(e.target);
  });
  svg.addEventListener('pointermove', e => {
    if (!ptr.has(e.pointerId) || !gest) return;
    ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const ids = [...gest.pts.keys()].filter(i => ptr.has(i));
    if (ids.length === 1) {
      const a0 = gest.pts.get(ids[0]), a = ptr.get(ids[0]), dx = a.x - a0.x, dy = a.y - a0.y;
      if (Math.hypot(dx, dy) > 8) gest.moved = true;
      if (!gest.moved) return;
      V.tx = gest.V0.tx + dx; V.ty = gest.V0.ty + dy;
    } else if (ids.length >= 2) {
      gest.moved = true;
      const [i, j] = ids, a0 = gest.pts.get(i), b0 = gest.pts.get(j), a = ptr.get(i), b = ptr.get(j);
      const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1, d = Math.hypot(b.x - a.x, b.y - a.y) || 1, r = svg.getBoundingClientRect();
      const m0 = { x: (a0.x + b0.x) / 2 - r.left, y: (a0.y + b0.y) / 2 - r.top }, m = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      const s = Math.min(Math.max(gest.V0.s * d / d0, 0.002), 5), wx = (m0.x - gest.V0.tx) / gest.V0.s, wy = (m0.y - gest.V0.ty) / -gest.V0.s;
      V.s = s; V.tx = m.x - wx * s; V.ty = m.y + wy * s;
    }
    const w = document.getElementById('welt'); if (w) w.setAttribute('transform', M());
  });
  const ende = e => {
    if (!ptr.has(e.pointerId)) return;
    const tap = gest && !gest.moved && ptr.size === 1, ziel = gest && gest.target;
    ptr.delete(e.pointerId);
    if (tap) {
      const t = ziel && ziel.closest ? ziel.closest('[data-f],[data-r],[data-wand]') : null;
      if (t && t.dataset.wand) waehlen('wand'); else if (t) waehlen(t.dataset.f ? 'fenster' : 'reihe', t.dataset.f || t.dataset.r); else if (sel) waehlen(null);
      gest = null; return;
    }
    if (ptr.size) gestStart(); else { gest = null; zeichnen(); }
  };
  svg.addEventListener('pointerup', ende);
  svg.addEventListener('pointercancel', ende);
  svg.addEventListener('wheel', e => {
    if (!V) return; e.preventDefault();
    const r = svg.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, f = Math.exp(-e.deltaY * 0.0015);
    const wx = (mx - V.tx) / V.s, wy = (my - V.ty) / -V.s; V.s = Math.min(Math.max(V.s * f, 0.002), 5); V.tx = mx - wx * V.s; V.ty = my + wy * V.s;
    zeichnen();
  }, { passive: false });
  $('#bGanz').onclick = () => { const A = akt(); if (A) { delete views[A.id]; zeichnen(); } };
  window.addEventListener('resize', () => { const A = akt(); if (A) delete views[A.id]; alles(); });

  // ------------------------------------------------------------------ Kopf, Liste unten
  function kopf() {
    $('#projName').textContent = [D.projekt.nr, D.projekt.name].filter(Boolean).join(' ') || '–';
    $('#ansichten').innerHTML = D.ansichten.map((A, i) => {
      const n = A.reihen.filter(reiheGemessen).length + A.fenster.filter(fensterGemessen).length;
      return `<button data-ans="${i}" class="${i === D.aktiv ? 'akt' : ''}"><b>${esc(A.name)}</b><small>${n ? n + ' gemessen' : A.ref ? 'aus Plan' : 'ohne Plan'}</small></button>`;
    }).join('') + (D.ansichten.length || D.projekt.name ? '<button class="plus" data-a="ansNeu" title="Ansicht dazu">+</button>' : '');
  }
  function liste() {
    const A = akt(), el = $('#liste');
    if (!A) { el.innerHTML = ''; return; }
    const RL = reihenListe(A), FL = fensterListe(A), an = (art, id) => sel && sel.art === art && sel.id === id ? ' akt' : '';
    el.innerHTML = RL.map(row => `<button class="r${reiheGemessen(row.m) ? ' ok' : ''}${an('reihe', row.id)}" data-sel="reihe:${row.id}">${esc((row.m || row.plan).name)}</button>`).join('')
      + '<button class="neu" data-a="reiheNeu">+ UK-Reihe</button><span class="tr"></span>'
      + FL.map(row => `<button class="f${fensterGemessen(row.m) ? ' ok' : ''}${an('fenster', row.id)}" data-sel="fenster:${row.id}">${esc((row.m || row.plan).name)}</button>`).join('')
      + '<button class="neu" data-a="fensterNeu">+ Fenster</button>';
    const a = el.querySelector('.akt'); if (a) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ------------------------------------------------------------------ Seite rechts: Bearbeiten
  const chips = (k, opts, wert) => opts.map(([v, t]) => `<button class="chip${wert === v ? ' an' : ''}" data-set="${k}:${v}">${t}</button>`).join('');
  const zeile = (titel, inhalt) => `<div class="zeile"><span>${titel}</span>${inhalt}</div>`;
  const BEZUG = { umriss: 'Rohbau-Ecke', platten: 'Plattenkante', ecke: 'Profil ums Eck', reihe: 'Rand der Reihe' };
  const TIEFE = { wand: 'Wand', uk: 'UK vorne', platte: 'Platte vorne' };
  /** Einstellungen zugeklappt mit Kurzinfo; offen bleibt, was man selbst aufgeklappt hat. */
  const einst = (kurz, vorgabe, inhalt) => `<details id="einst"${(ed.einstAuf ?? vorgabe) ? ' open' : ''}><summary><span>⚙</span> ${esc(kurz)}</summary>${inhalt}</details>`;
  const fotoLeiste = ids => ids && ids.length ? `<div class="fotos">${ids.map(id => `<img data-foto="${id}" data-a="fotoZeigen" data-id="${id}">`).join('')}</div>` : '';
  const knoepfe = (extra = '') => `<div class="knoepfe"><button data-a="foto">📷 Foto</button><button data-a="bild">🖼 Bild</button><button data-a="notiz">✎ Notiz</button>${extra}</div>`;

  function seite() {
    const el = $('#seite'), A = akt(), row = selRow();
    let h = '', tasten = '';
    if (!A) h = start();
    else if (istWand()) { h = wandSeite(A); tasten = 'wand'; }
    else if (!row) h = ansichtSeite(A);
    else if (sel.art === 'reihe') { h = reiheSeite(A, row); tasten = 'reihe'; }
    else { h = fensterSeite(A, row); tasten = 'fenster'; }
    const scroll = $('#ed') ? $('#ed').scrollTop : 0;
    el.innerHTML = `<div id="ed">${h}</div>${tasten ? tastenHtml(tasten) : ''}`;
    $('#ed').scrollTop = scroll;
    const de = $('#einst'); if (de) de.addEventListener('toggle', () => { ed.einstAuf = de.open; });
    fotoBilder();
  }
  function tastenHtml(art) {
    const t = (k, cls = '', lab = k) => `<button data-k="${k}" class="${cls}">${lab}</button>`;
    if (art === 'reihe' && ed.ziel === 'werte')
      return `<div id="tasten">${t('7')}${t('8')}${t('9')}${t('T', 'T')}${t('⌫', 'k', '⌫')}${t('4')}${t('5')}${t('6')}${t('L', 'L')}${t('✕', 'k', ed.idx != null ? 'Wert weg' : 'leeren')}${t('1')}${t('2')}${t('3')}${t('W', 'W')}${t('×', 'k', '× mal')}${t(',')}${t('0')}${t('−', 'k', '±')}${t('H', 'H')}<button data-k="⏎" class="ok" style="font-size:15px">weiter ⏎</button></div>`;
    return `<div id="tasten" style="grid-template-columns:repeat(4,1fr)">${t('7')}${t('8')}${t('9')}${t('⌫', 'k')}${t('4')}${t('5')}${t('6')}${t('✕', 'k', 'leeren')}${t('1')}${t('2')}${t('3')}${t('−', 'k', '±')}${t(',')}${t('0')}<button data-k="⏎" class="ok" style="grid-column:span 2">${FOLGE[ed.ziel] ? 'weiter ⏎' : 'fertig ⏎'}</button></div>`;
  }
  function start() {
    return `<h2>Aufmaß Fassade</h2>
      <p class="info">Auf der Baustelle UK-Profile (T/L/W, H = Hutprofil) und Fenster messen und als Datei an den FassadenPlaner schicken.</p>
      <div class="knoepfe" style="flex-direction:column"><button class="haupt" data-a="paket">📂 Projekt laden (Paket aus dem FassadenPlaner)</button><button data-a="ohnePlan">✎ Ohne Plan anfangen</button></div>
      <p class="info">Das Paket erzeugt der FassadenPlaner im Schritt „Projekt“ mit „Fürs Aufmaß mitnehmen“ – per OneDrive oder Mail aufs Tablet holen.</p>`;
  }
  /** Wandmaße (nur ohne Plan): Breite × Höhe der Fassadenfläche → Skizze, Reihen und Fenster bekommen ihre Lage. */
  function wandSeite(A) {
    const w = A.wand || { b: null, h: null, einheit: D.std.einheit }, e = w.einheit || D.std.einheit;
    const feld = (q, t) => {
      const k = q === 'wb' ? 'b' : 'h', an = ed.ziel === q, v = an && !(ed.ersetzen && ed.buf === fz(w[k], 3)) ? ed.buf : w[k] == null ? '' : fz(w[k], 3);
      return `<button class="feld${an ? ' akt' : ''}" data-feld="${q}"><span>${t}</span><b>${esc(v || (an ? '' : '–'))}</b><small>${e}</small></button>`;
    };
    return `<h2><span class="nm">Wand · ${esc(A.name)}</span></h2>
      <div class="plan">Breite und Höhe der Fassadenfläche (Rohbau) eintippen. Nullpunkt für Reihen und Fenster ist die Ecke links unten.</div>
      <div class="felder">${feld('wb', 'Breite')}${feld('wh', 'Höhe')}</div>
      ${zeile('Einheit', chips('wEinheit', [['cm', 'cm'], ['m', 'm'], ['mm', 'mm']], e))}
      <div class="knoepfe"><button class="haupt" data-a="wandFertig">✓ Fertig</button></div>`;
  }
  function ansichtSeite(A) {
    const RL = reihenListe(A), FL = fensterListe(A), nr = RL.filter(x => reiheGemessen(x.m)).length, nf = FL.filter(x => fensterGemessen(x.m)).length;
    const w = !paketAns(A) ? (A.wand || {}) : null, e = w && (w.einheit || D.std.einheit);
    const wf = (q, t, v) => `<button class="feld" data-a="wand" data-q="${q}"><span>${t}</span><b>${v == null ? '–' : fz(v, 3)}</b><small>${e}</small></button>`;
    return `<h2><span class="nm">${esc(A.name)}</span><button data-a="ansName">✎</button></h2>
      <div class="plan">${A.ref ? 'aus dem Plan' : 'ohne Plan'} · UK-Reihen ${nr} von ${RL.length} gemessen · Fenster ${nf} von ${FL.length} gemessen</div>
      ${w ? `<div class="felder">${wf('wb', 'Wand Breite', w.b)}${wf('wh', 'Wand Höhe', w.h)}</div>` : ''}
      <p class="info">Reihe oder Fenster in der Skizze antippen (oder unten in der Leiste) und die Maße eintippen. Zwei Finger zoomen, ein Finger schiebt.</p>
      <div class="knoepfe"><button data-a="reiheNeu">+ UK-Reihe</button><button data-a="fensterNeu">+ Fenster</button></div>
      ${A.notiz ? `<div class="notiz">${esc(A.notiz)}</div>` : ''}${fotoLeiste(A.fotos)}
      ${knoepfe(A.ref ? '' : '<button class="rot" data-a="ansWeg">Ansicht löschen</button>')}`;
  }
  function band(A, row, s) {
    const M1 = profilLagen(A, row, s, textVon(row.m || { werte: [] })), L = M1.L.filter(x => !x.null0);
    let plan = [];
    if (row.plan && row.plan.text && M1.nullp != null) plan = profilLagen(A, row, row.plan, row.plan.text).L.filter(x => x.pos != null && !x.null0).map(x => ({ u: M1.hinten ? (M1.nullp - x.pos) / M1.f : (x.pos - M1.nullp) / M1.f, t: x.t }));
    // Bereich: was gemessen ist (+ etwas Luft), sonst der ganze Plan – so bleibt der Abstand zwischen den Profilen lesbar
    const gm = L.map(x => x.u), us0 = gm.length >= 2 ? [0, ...gm] : [0, ...gm, ...plan.map(x => x.u)];
    let u0 = Math.min(...us0), u1 = Math.max(...us0); if (gm.length >= 2) u1 += (u1 - u0) * 0.08;
    plan = plan.filter(x => x.u >= u0 - 1e-6 && x.u <= u1 + 1e-6);
    const sp = u1 - u0 || 1;
    const X = u => 12 + (u - u0) / sp * 336, c = t => t === 'T' ? '#15803d' : t === 'L' ? '#b91c1c' : t === 'W' ? '#1d4ed8' : t === 'H' ? '#c2410c' : '#475569';
    return `<svg class="band" viewBox="0 0 360 54" width="100%" height="54">
      <line x1="8" y1="27" x2="352" y2="27" stroke="#c3cbd4"/>
      <path d="M${X(0)} 20 L${X(0) - 5} 12 L${X(0) + 5} 12Z" fill="#f08c1e"/><text x="${X(0)}" y="9" font-size="9" text-anchor="middle" fill="#c2410c">0</text>
      ${plan.map(x => `<line x1="${X(x.u)}" y1="16" x2="${X(x.u)}" y2="27" stroke="#9aa5b1" stroke-width="1"/>`).join('')}
      ${L.map(x => `<line x1="${X(x.u)}" y1="27" x2="${X(x.u)}" y2="${x.t === 'T' || x.t === 'H' ? 50 : 42}" stroke="${c(x.t)}" stroke-width="${x.t === 'T' || x.t === 'H' ? 3 : 1.8}"/>`).join('')}
      <text x="352" y="50" font-size="9" text-anchor="end" fill="#7b8794">${plan.length ? 'oben grau = Plan' : ''}</text></svg>`;
  }
  function reiheSeite(A, row) {
    const s = reiheEinst(row), m = row.m, p = row.plan, v = s.o !== 'h', W = m ? m.werte : [];
    const e = eingabe(textVon(m || { werte: [] })), nT = e.typen.filter(t => t === 'T').length, nL = e.typen.filter(t => t === 'L').length, nW = e.typen.filter(t => t === 'W').length, nH = e.typen.filter(t => t === 'H').length;
    let hinweis = '';
    if (s.art === 'bezug' && e.werte.length > 2) {
      const w = e.werte.filter(x => Math.abs(x) > 1e-9), steigt = w.every((x, i) => !i || x > w[i - 1]), faellt = w.every((x, i) => !i || x < w[i - 1]);
      if (!steigt && !faellt) { const i = w.findIndex((x, j) => j > 1 && Math.sign(x - w[j - 1]) !== Math.sign(w[1] - w[0])); hinweis = `<div class="info warn">⚠ Reihenfolge springt${i > 0 ? ` bei ${fz(w[i - 1], 3)} → ${fz(w[i], 3)}` : ''} – Zahlendreher?</div>`; }
    }
    const L = profilLagen(A, row, s, textVon(m || { werte: [] })).L.filter(x => !x.null0).map(x => x.u).sort((a, b) => a - b), ab = L.slice(1).map((u, i) => u - L[i]).filter(g => g > 1e-6);
    const pe = p ? eingabe(p.text) : null;
    const werte = W.map((x, i) => `<button class="w ${x.t}${ed.idx === i ? ' sel' : ''}" data-w="${i}">${esc(ed.idx === i && ed.buf !== x.w ? ed.buf || '…' : x.w.replace('*', ' ×'))}${x.t ? `<b>${x.t}</b>` : ''}</button>`).join('');
    const feld = (q, t, wert) => `<button class="chip${ed.ziel === q ? ' an' : ''}" data-feld="${q}">${t} ${esc(ed.ziel === q ? ed.buf || '…' : wert == null ? '–' : fz(wert, 3))}</button>`;
    // Bereich der Reihe (neue Reihen): große Felder wie beim Fenster; leer = ganze Höhe/Breite der Wand
    const feldB = (q, t) => {
      const wert = m && m.bereich ? m.bereich[q] : null, an = ed.ziel === q, w = an && !(ed.ersetzen && ed.buf === fz(wert, 3)) ? ed.buf : wert == null ? '' : fz(wert, 3);
      return `<button class="feld${an ? ' akt' : ''}" data-feld="${q}"><span>${t}</span><b>${esc(w || (an ? '' : '–'))}</b><small>${s.einheit}</small></button>`;
    };
    const bb = umrissBB(A), ganz = bb ? ((v ? bb.y1 - bb.y0 : bb.x1 - bb.x0) / (EINHEIT[s.einheit] || 10)) : null, teil = !!(m && m.bereich);
    const bereichHtml = `<div class="felder">${feldB('von', v ? 'Höhe von (ab unten)' : 'Breite von (ab links)')}${feldB('bis', v ? 'Höhe bis' : 'Breite bis')}</div>
      <div class="info">${teil ? chips('ganz', [['1', v ? '↕ doch ganze Höhe' : '↔ doch ganze Breite']], '') : `Leer = ganze ${v ? 'Höhe' : 'Breite'}${ganz != null ? ` (${fz(ganz, DEZ[s.einheit])} ${s.einheit})` : ''}`}</div>`;
    return `<h2><span class="nm">UK ${esc((m || p).name)}</span><button data-a="name">✎</button></h2>
      <div class="plan">${p ? `Plan: ${pe.werte.length ? pe.werte.length + ' Maße · ' + (p.art === 'kette' ? 'Kette' : 'ab 0') + ' ' + p.ab + ' · ' + p.einheit : 'noch keine Maße'}` : 'Neue Reihe'} · Profile ${v ? 'senkrecht' : 'waagrecht'}</div>
      ${!p ? zeile('Profile', chips('o', [['v', 'senkrecht'], ['h', 'waagrecht']], s.o)) + bereichHtml : ''}
      ${einst(`ab ${s.ab} · ${s.art === 'kette' ? 'Abstand zum vorigen' : 'alle ab 0'} · ${s.einheit} · 0 = ${BEZUG[s.bezug] || s.bezug}${+s.versatz ? ` + ${fz(s.versatz, 1)} mm` : ''}`, !p && !W.length,
        zeile('gemessen ab', chips('ab', v ? [['links', 'links'], ['rechts', 'rechts']] : [['unten', 'unten'], ['oben', 'oben']], s.ab))
        + zeile('Maße sind', chips('art', [['bezug', 'alle ab 0'], ['kette', 'Abstand zum vorigen']], s.art))
        + zeile('Einheit', chips('einheit', [['cm', 'cm'], ['mm', 'mm']], s.einheit))
        + zeile('Nullpunkt', chips('bezug', Object.entries(BEZUG), s.bezug) + ' ' + feld('versatz', 'versetzt mm', s.versatz || 0)))}
      ${band(A, row, s)}
      <div class="werte">${werte}${ed.ziel === 'werte' && ed.idx == null ? `<span class="neu">${esc(ed.buf.replace('*', ' ×'))}</span>` : ''}${!W.length && !ed.buf ? '<span class="leer">Maße eintippen, nach jeder Zahl T / L / W oder „weiter“</span>' : ''}</div>
      <div class="info">${e.werte.length} Maß${e.werte.length === 1 ? '' : 'e'}${nT ? ` · ${nT} T` : ''}${nL ? ` · ${nL} L` : ''}${nW ? ` · ${nW} W` : ''}${nH ? ` · ${nH} Hut` : ''}${ab.length ? ` · Abstände ${fz(Math.min(...ab), DEZ[s.einheit])}–${fz(Math.max(...ab), DEZ[s.einheit])} ${s.einheit}` : ''}</div>${hinweis}
      ${m && m.notiz ? `<div class="notiz">${esc(m.notiz)}</div>` : ''}${fotoLeiste(m && m.fotos)}
      ${knoepfe(m ? `<button class="rot" data-a="weg">${row.plan ? 'Messung verwerfen' : 'Reihe löschen'}</button>` : '')}`;
  }
  function fensterSeite(A, row) {
    const m = row.m || { x: null, y: null, b: null, h: null, tiefe: null, einheit: D.std.einheit, abX: D.std.abX, abY: D.std.abY, tiefeAb: D.std.tiefeAb };
    const p = row.plan, P = p ? fensterPlanRoh(A, p, m) : null, f = EINHEIT[m.einheit] || 10, d = DEZ[m.einheit];
    const T = { x: m.abX === 'rechts' ? 'Abstand Ecke rechts' : 'Abstand Ecke links', y: m.abY === 'oben' ? 'Sturz ab oben' : 'Brüstung ab unten', b: 'Breite (Mauerlichte)', h: 'Höhe (Mauerlichte)', tiefe: 'Tiefe bis Fenster' };
    const feld = q => {
      const akt = ed.ziel === q, w = akt && !(ed.ersetzen && ed.buf === fz(m[q], 3)) ? ed.buf : m[q] == null ? '' : fz(m[q], 3);
      const dmm = m[q] != null && P ? Math.round((m[q] - P[q]) * f) : null;
      return `<button class="feld${akt ? ' akt' : ''}" data-feld="${q}"${q === 'tiefe' ? ' style="grid-column:span 2"' : ''}><span>${T[q]}</span><b>${esc(w || (akt ? '' : '–'))}</b><small>${P ? `Plan ${fz(P[q], d)}` : ''}${dmm != null && Math.abs(dmm) >= 1 ? ` <span class="${Math.abs(dmm) > 10 ? 'ab' : ''}">${dmm > 0 ? '+' : ''}${dmm} mm</span>` : dmm === 0 ? ' ✓' : ''}</small></button>`;
    };
    return `<h2><span class="nm">${esc((row.m || p).name)}</span><button data-a="name">✎</button></h2>
      <div class="plan">${p ? `Plan: ${fz(P.b, d)} × ${fz(P.h, d)} ${m.einheit}` : 'Neues Fenster – Abstand, Brüstung, Breite und Höhe eingeben'}</div>
      ${p && p.bleche ? '<div class="info warn">Dieses Fenster steuern im FassadenPlaner die Laibungsbleche – Maße hier gehen nur als Info mit.</div>' : ''}
      ${einst(`Ecke ${m.abX} · Höhe ab ${m.abY} · Tiefe ab ${TIEFE[m.tiefeAb]} · ${m.einheit}`, false,
        zeile('Ecke', chips('abX', [['links', 'ab links'], ['rechts', 'ab rechts']], m.abX))
        + zeile('Höhe', chips('abY', [['unten', 'ab unten'], ['oben', 'ab oben']], m.abY))
        + zeile('Tiefe ab', chips('tiefeAb', Object.entries(TIEFE), m.tiefeAb))
        + zeile('Einheit', chips('einheit', [['cm', 'cm'], ['mm', 'mm']], m.einheit)))}
      <div class="felder">${F_FELDER.map(feld).join('')}</div>
      ${row.m && row.m.notiz ? `<div class="notiz">${esc(row.m.notiz)}</div>` : ''}${fotoLeiste(row.m && row.m.fotos)}
      ${knoepfe(row.m ? `<button class="rot" data-a="weg">${p ? 'Messung verwerfen' : 'Fenster löschen'}</button>` : '')}`;
  }

  function alles() { kopf(); zeichnen(); liste(); seite(); }

  // ------------------------------------------------------------------ Dialoge
  let dlgZu = null;
  function dlg(html, beiZu) {
    const el = $('#dlg'); el.innerHTML = `<div class="box">${html}</div>`; el.hidden = false; dlgZu = beiZu || null;
    return el;
  }
  function dlgSchliessen(wert) { const el = $('#dlg'); if (el.hidden) return; el.hidden = true; el.innerHTML = ''; const f = dlgZu; dlgZu = null; if (f) f(wert); }
  $('#dlg').addEventListener('click', e => { if (e.target.id === 'dlg') dlgSchliessen(null); });
  function frage(titel, wert = '', mehrzeilig = false) {
    return new Promise(res => {
      const el = dlg(`<h3>${esc(titel)}</h3>${mehrzeilig ? `<textarea id="fw" rows="4">${esc(wert)}</textarea>` : `<input id="fw" value="${esc(wert)}">`}<div class="knoepfe"><button data-d="nein">Abbrechen</button><button class="haupt" data-d="ja">OK</button></div>`, res);
      const i = el.querySelector('#fw'); setTimeout(() => { i.focus(); if (!mehrzeilig) i.select(); }, 50);
      el.querySelector('[data-d="ja"]').onclick = () => { const v = i.value; dlgZu = null; dlgSchliessen(); res(v); };
      el.querySelector('[data-d="nein"]').onclick = () => dlgSchliessen(null);
      if (!mehrzeilig) i.addEventListener('keydown', e => { if (e.key === 'Enter') el.querySelector('[data-d="ja"]').click(); });
    });
  }
  function bestaetigen(titel, text, ja = 'Ja') {
    return new Promise(res => {
      const el = dlg(`<h3>${esc(titel)}</h3><p>${esc(text)}</p><div class="knoepfe"><button data-d="nein">Abbrechen</button><button class="haupt" data-d="ja">${esc(ja)}</button></div>`, () => res(false));
      el.querySelector('[data-d="ja"]').onclick = () => { dlgZu = null; dlgSchliessen(); res(true); };
      el.querySelector('[data-d="nein"]').onclick = () => dlgSchliessen(false);
    });
  }
  let toastT = null;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 4000); }

  // ------------------------------------------------------------------ Dateien
  function dateiWahl(accept, capture) {
    return new Promise(res => {
      // im Dokument einhängen – Safari am iPad meldet die Auswahl sonst nicht immer
      document.querySelectorAll('input.dateiwahl').forEach(x => x.remove());
      const i = document.createElement('input'); i.type = 'file'; i.className = 'dateiwahl'; i.accept = accept; i.style.display = 'none'; if (capture) i.setAttribute('capture', 'environment');
      document.body.appendChild(i);
      i.onchange = () => { res(i.files && i.files[0] || null); i.remove(); }; i.click();
    });
  }
  async function paketLaden() {
    const f = await dateiWahl('.json,application/json,*/*'); if (!f) return;
    let p; try { p = JSON.parse(await f.text()); } catch (e) { return toast('Datei nicht lesbar: ' + e.message); }
    if (!p || p.typ !== 'fassadenplaner-paket' || !Array.isArray(p.ansichten)) return toast('Das ist kein Paket aus dem FassadenPlaner („Fürs Aufmaß mitnehmen“).');
    const gleich = (p.projekt.nr || '') === (D.projekt.nr || '') && (p.projekt.name || '') === (D.projekt.name || '');
    const hatMessung = D.ansichten.some(A => A.reihen.some(reiheGemessen) || A.fenster.some(fensterGemessen));
    if (hatMessung && !gleich && !await bestaetigen('Anderes Projekt', `Die Messungen von „${D.projekt.name}“ werden gelöscht. Vorher „Senden“, wenn sie noch gebraucht werden.`, 'Löschen und laden')) return;
    const alt = gleich ? D.ansichten : [];
    if (!gleich) { await fotoDb.clear().catch(() => { }); fotoUrl.clear(); }
    D.paket = p; D.projekt = { nr: p.projekt.nr || '', name: p.projekt.name || '' };
    D.ansichten = p.ansichten.map(pa => { const a = alt.find(x => x.id === pa.id); return a ? { ...a, ref: true, name: pa.name } : { id: pa.id, ref: true, name: pa.name, notiz: '', fotos: [], reihen: [], fenster: [] }; })
      .concat(alt.filter(a => !a.ref || !p.ansichten.some(pa => pa.id === a.id)).map(a => ({ ...a, ref: false })));
    // Messungen zu Reihen/Fenstern, die es im neuen Paket nicht mehr gibt, bleiben als „neu“
    for (const A of D.ansichten) {
      const P = paketAns(A);
      // selbst angelegte Reihen/Fenster, die der Planer inzwischen übernommen hat (gleicher Name) → mit dem Plan verbinden
      if (P) {
        for (const r of A.reihen) if (r.neu) { const x = P.reihen.find(y => y.name === r.name && !A.reihen.some(z => z !== r && z.id === y.id)); if (x) { r.id = x.id; r.neu = false; } }
        for (const f of A.fenster) if (f.neu) { const x = P.fenster.find(y => y.name === f.name && !A.fenster.some(z => z !== f && z.id === y.id)); if (x) { f.id = x.id; f.neu = false; } }
      }
      for (const r of A.reihen) if (!r.neu && !(P && P.reihen.some(x => x.id === r.id))) r.neu = true;
      for (const x of A.fenster) if (!x.neu && !(P && P.fenster.some(y => y.id === x.id))) x.neu = true;
    }
    D.aktiv = 0; sel = null; for (const k in views) delete views[k];
    sichern(); alles();
    toast(`${p.ansichten.length} Ansicht${p.ansichten.length === 1 ? '' : 'en'} geladen.`);
  }
  async function ohnePlan() {
    const hatMessung = D.ansichten.some(A => A.reihen.some(reiheGemessen) || A.fenster.some(fensterGemessen));
    if (hatMessung && !await bestaetigen('Neues Aufmaß', 'Die bisherigen Messungen werden gelöscht. Vorher „Senden“, wenn sie noch gebraucht werden.', 'Löschen')) return;
    const n = await frage('Projekt (Nr. und Name)', ''); if (n == null) return;
    const m = n.trim().match(/^(\d[\d.\-\/]*)\s+(.*)$/);
    const von = D.von; D = leer(); D.von = von; D.projekt = m ? { nr: m[1], name: m[2] } : { nr: '', name: n.trim() };
    await fotoDb.clear().catch(() => { }); fotoUrl.clear(); sel = null;
    sichern(); await ansNeu();
  }
  async function ansNeu() {
    const n = await frage('Name der Ansicht (wie im FassadenPlaner)', `Ansicht ${D.ansichten.length + 1}`); if (n == null || !n.trim()) return alles();
    D.ansichten.push({ id: uid(), ref: false, name: n.trim(), notiz: '', fotos: [], reihen: [], fenster: [], wand: null });
    D.aktiv = D.ansichten.length - 1; sel = null; sichern();
    waehlen('wand');   // gleich Breite × Höhe abfragen, damit die Skizze kommt
  }
  async function verkleinern(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Bild nicht lesbar')); i.src = url; });
      const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.8).split(',')[1];
    } finally { URL.revokeObjectURL(url); }
  }
  function zielObjekt(anlegen = true) {
    const A = akt(), row = selRow(); if (!A) return null;
    if (!row) return A;
    return sel.art === 'reihe' ? (anlegen ? reiheEintrag(A, row) : row.m) : (anlegen ? fensterEintrag(A, row) : row.m);
  }
  async function fotoDazu(kamera) {
    const z = zielObjekt();   // Ziel vorher festhalten – während Kamera/Verkleinern kann eine andere Auswahl kommen
    if (!z) return;
    const f = await dateiWahl('image/*', kamera); if (!f) return;
    try {
      const b64 = await verkleinern(f), id = uid();
      await fotoDb.put({ id, name: f.name || 'Foto.jpg', b64 });
      fotoUrl.set(id, 'data:image/jpeg;base64,' + b64);
      (z.fotos = z.fotos || []).push(id); sichern(); seite();
    } catch (e) { toast('Foto: ' + e.message); }
  }

  // ------------------------------------------------------------------ Fotos beschriften (Stift / Finger)
  // Antippen eines Fotos öffnet es groß zum Hineinschreiben: freihand, gerade Linien (rasten waagrecht, senkrecht und 45° ein)
  // und Radierer (nimmt nur Geschriebenes weg, das Foto bleibt). Hat das Gerät einen Stift (Apple Pencil, S Pen), schreibt nur
  // der Stift und Finger schieben/zoomen – der Handballen malt dann nicht mit; Radier-Ende bzw. Seitentaste des Stifts radiert.
  // Ohne Stift schreibt ein Finger, zwei Finger zoomen. Foto und Tinte liegen auf zwei Leinwänden übereinander. Gespeichert
  // werden Original + Striche (Bildpixel, später weiter bearbeitbar) und das fertige Bild, das mit „Senden“ rausgeht.
  const FARBEN = ['#e11d1d', '#f59e0b', '#111827', '#ffffff', '#2563eb'];
  const BREITEN = [['d', 2.5], ['m', 5], ['k', 10]];   // Strichstärke in Pixel bei 1600 px Bildgröße
  const RADIER = 4;                                     // Radierer = 4 × Strichstärke
  const WERKZEUGE = [['frei', '✎ Frei'], ['linie', '╱ Linie'], ['radier', '🧽 Radierer']];
  const bildLaden = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Bild nicht lesbar')); i.src = src; });
  let malZu = null;   // offenes Beschriften-Fenster schließen (Zurück-Taste)
  /** Strich s = {art?: 'linie'|'radier', f Farbe, w Breite, pts [[x, y, Druck]]} ab Punkt von zeichnen; ende = letztes Stück bis zum Endpunkt. */
  function strichZeichnen(ctx, s, von = 1, ende = true) {
    const p = s.pts, n = p.length, bw = d => s.w * (0.35 + 1.3 * d), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    ctx.globalCompositeOperation = s.art === 'radier' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = ctx.fillStyle = s.art === 'radier' ? '#000' : s.f; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (n === 1) { if (ende) { ctx.beginPath(); ctx.arc(p[0][0], p[0][1], bw(p[0][2]) / 2, 0, 7); ctx.fill(); } }
    else {
      for (let i = Math.max(von, 1); i < n; i++) {
        const a = i === 1 ? p[0] : mid(p[i - 2], p[i - 1]), e = mid(p[i - 1], p[i]);
        ctx.lineWidth = bw((p[i - 1][2] + p[i][2]) / 2); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(p[i - 1][0], p[i - 1][1], e[0], e[1]); ctx.stroke();
      }
      if (ende) { const a = mid(p[n - 2], p[n - 1]); ctx.lineWidth = bw(p[n - 1][2]); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(p[n - 1][0], p[n - 1][1]); ctx.stroke(); }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  /** Endpunkt einer geraden Linie: rastet bis 5° an waagrecht, senkrecht und 45° ein. */
  function linieEnde(a, x, y) {
    const dx = x - a[0], dy = y - a[1]; if (Math.hypot(dx, dy) < 1e-6) return [x, y];
    const w = Math.atan2(dy, dx), r = Math.round(w / (Math.PI / 4)) * (Math.PI / 4);
    if (Math.abs(w - r) > 5 * Math.PI / 180) return [x, y];
    const l = dx * Math.cos(r) + dy * Math.sin(r);
    return [a[0] + l * Math.cos(r), a[1] + l * Math.sin(r)];
  }
  async function beschriften(id) {
    if (malZu) return;
    const f = await fotoDb.get(id).catch(() => null); if (!f) return toast('Foto nicht gefunden.');
    let img; try { img = await bildLaden('data:image/jpeg;base64,' + (f.orig || f.b64)); } catch (e) { return toast(e.message); }
    const W = img.naturalWidth, H = img.naturalHeight, kf = Math.max(W, H) / 1600;
    let striche = (f.striche || []).map(s => ({ ...s, pts: s.pts.map(q => q.slice()) })), geaendert = false;
    if (!WERKZEUGE.some(w => w[0] === D.std.malWerkzeug) || D.std.malWerkzeug === 'radier') D.std.malWerkzeug = 'frei';   // Radierer nicht von gestern übernehmen
    const el = document.createElement('div'); el.id = 'mal';
    el.innerHTML = `<div class="leiste">
        <button data-m="zu" title="Schließen">✕</button>
        <span class="gr">${WERKZEUGE.map(([k, t]) => `<button class="wz" data-wz="${k}">${t}</button>`).join('')}</span>
        <span class="gr farben">${FARBEN.map(c => `<button class="fb" data-farbe="${c}" style="background:${c}" title="Farbe"></button>`).join('')}</span>
        <span class="gr">${BREITEN.map(([n, w]) => `<button class="bw" data-breite="${n}" title="Strichstärke"><i style="width:${Math.round(3 + w * 1.5)}px;height:${Math.round(3 + w * 1.5)}px"></i></button>`).join('')}</span>
        <span class="gr"><button data-m="rueck" title="Letzten Schritt zurück">↶</button><button data-m="leer">Alles weg</button><button data-m="ganz" title="Ganzes Foto zeigen">⤢</button></span>
        <span class="luecke"></span>
        <button class="rot" data-m="loeschen">Foto löschen</button><button class="haupt" data-m="fertig">✓ Fertig</button></div>
      <div class="flaeche"><div class="blatt"><canvas class="foto"></canvas><canvas class="tinte"></canvas></div><div class="ring" hidden></div><div class="tipp"></div></div>`;
    document.body.appendChild(el);
    const fl = el.querySelector('.flaeche'), blatt = el.querySelector('.blatt'), cf = el.querySelector('canvas.foto'), ct = el.querySelector('canvas.tinte');
    const ctx = ct.getContext('2d'), ring = el.querySelector('.ring'), tipp = el.querySelector('.tipp');
    cf.width = ct.width = W; cf.height = ct.height = H; blatt.style.width = W + 'px'; blatt.style.height = H + 'px';
    cf.getContext('2d').drawImage(img, 0, 0);
    const neuZeichnen = () => { ctx.clearRect(0, 0, W, H); for (const s of striche) strichZeichnen(ctx, s); };
    const wz = () => D.std.malWerkzeug || 'frei';
    const leiste = () => {
      el.querySelectorAll('[data-wz]').forEach(b => b.classList.toggle('an', b.dataset.wz === wz()));
      el.querySelectorAll('[data-farbe]').forEach(b => b.classList.toggle('an', b.dataset.farbe === (D.std.malFarbe || FARBEN[0])));
      el.querySelectorAll('[data-breite]').forEach(b => b.classList.toggle('an', b.dataset.breite === (D.std.malBreite || 'm')));
      el.querySelector('.farben').classList.toggle('aus', wz() === 'radier');
      el.querySelector('[data-m="rueck"]').disabled = el.querySelector('[data-m="leer"]').disabled = !striche.length;
      const was = wz() === 'linie' ? 'Linie ziehen – rastet waagrecht, senkrecht und bei 45° ein' : wz() === 'radier' ? 'Über das Geschriebene wischen – das Foto bleibt' : D.std.stift ? 'Mit dem Stift schreiben' : 'Mit Finger oder Stift schreiben';
      tipp.textContent = `${was} · ${D.std.stift ? 'Finger schieben, zwei Finger zoomen' : 'zwei Finger zoomen und schieben'}`;
    };
    // Ansicht: einpassen, schieben, zoomen (Transform auf dem Blatt, Striche in Bildpixeln)
    let T = null, s0 = 1;
    const setzen = () => { blatt.style.transform = `translate(${T.x}px,${T.y}px) scale(${T.s})`; };
    const einpassen = () => { const r = fl.getBoundingClientRect(); s0 = Math.min(r.width / W, r.height / H) * 0.98; T = { s: s0, x: (r.width - W * s0) / 2, y: (r.height - H * s0) / 2 }; setzen(); };
    const zoomUm = (mx, my, s) => { s = Math.min(Math.max(s, s0 * 0.5), s0 * 10); T.x = mx - (mx - T.x) * s / T.s; T.y = my - (my - T.y) * s / T.s; T.s = s; setzen(); };
    const imBild = e => { const r = blatt.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H]; };
    const druck = e => e.pointerType === 'pen' ? Math.min(1, Math.max(0.15, e.pressure || 0.5)) : 0.5;
    const ptr = new Map(); let strich = null, gest = null, stiftZuletzt = -1e9;
    const lokal = e => { const r = fl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const ringZeigen = (e, w) => { const p = lokal(e), d = Math.max(8, w * T.s); Object.assign(ring.style, { width: d + 'px', height: d + 'px', left: p.x - d / 2 + 'px', top: p.y - d / 2 + 'px' }); ring.hidden = false; };
    const gestStart = () => { const nav = [...ptr.entries()].filter(([, q]) => q.rolle === 'nav'); gest = { T0: { ...T }, p0: new Map(nav.map(([i, q]) => [i, { x: q.x, y: q.y }])) }; };
    const strichAbbrechen = (rolle = 'nav') => { if (!strich) return; const p = ptr.get(strich.id); if (p) p.rolle = rolle; strich = null; ring.hidden = true; neuZeichnen(); };
    fl.addEventListener('touchstart', e => e.preventDefault(), { passive: false });   // iOS: keine Lupe/Seitenzoom
    fl.addEventListener('pointerdown', e => {
      e.preventDefault(); try { fl.setPointerCapture(e.pointerId); } catch { }
      const pen = e.pointerType === 'pen', touch = e.pointerType === 'touch', pos = lokal(e);
      if (pen && !D.std.stift) { D.std.stift = true; sichern(); leiste(); }
      // Handballen: liegt die Hand schon auf, wenn der Stift kommt, zählt sie nicht mehr; Finger kurz nach dem Stift auch nicht
      if (pen) {
        if (strich && strich.touch) strichAbbrechen('aus');   // Handballen hatte schon zu malen begonnen
        for (const q of ptr.values()) if (q.rolle === 'nav') q.rolle = 'aus';
        gest = null;
      }
      let rolle = 'nav';
      if (pen || (e.pointerType === 'mouse' && e.button === 0)) rolle = strich ? 'aus' : 'mal';
      else if (touch && D.std.stift) { if (strich || performance.now() - stiftZuletzt < 900) rolle = 'aus'; }
      else if (touch && !D.std.stift) {
        const navDa = [...ptr.values()].some(q => q.rolle === 'nav');
        if (!strich && !navDa) rolle = 'mal';
        else if (strich && strich.touch && (strich.s.art === 'linie' || strich.s.pts.length < 12)) strichAbbrechen();   // zweiter Finger kurz nach dem ersten = zoomen
        else if (strich) rolle = 'aus';
      }
      ptr.set(e.pointerId, { ...pos, rolle });
      if (rolle === 'mal') {
        const [x, y] = imBild(e), w = pen && (e.buttons & 34) ? 'radier' : wz();   // 32 = Radier-Ende, 2 = Seitentaste
        const bw = (BREITEN.find(b => b[0] === (D.std.malBreite || 'm')) || BREITEN[1])[1] * kf, farbe = D.std.malFarbe || FARBEN[0];
        const s = w === 'radier' ? { art: 'radier', w: bw * RADIER, pts: [[x, y, 0.5]] }
          : w === 'linie' ? { art: 'linie', f: farbe, w: bw, pts: [[x, y, 0.5], [x, y, 0.5]] }
          : { f: farbe, w: bw, pts: [[x, y, druck(e)]] };
        strich = { id: e.pointerId, touch, s };
        if (s.art === 'radier') ringZeigen(e, s.w);
      }
      if (rolle === 'nav') gestStart();
    });
    fl.addEventListener('pointermove', e => {
      const q = ptr.get(e.pointerId); if (!q) return;
      if (strich && strich.id === e.pointerId) {
        const s = strich.s, p = s.pts;
        if (s.art === 'linie') { const [x, y] = imBild(e); p[1] = [...linieEnde(p[0], x, y), 0.5]; neuZeichnen(); strichZeichnen(ctx, s); return; }
        if (s.art === 'radier') ringZeigen(e, s.w);
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        for (const ev of evs.length ? evs : [e]) {
          const [x, y] = imBild(ev), l = p[p.length - 1];
          if (Math.hypot(x - l[0], y - l[1]) < 0.8 * kf) continue;
          p.push([x, y, s.art === 'radier' ? 0.5 : druck(ev)]); strichZeichnen(ctx, s, p.length - 1, false);
        }
        return;
      }
      Object.assign(q, lokal(e));
      if (q.rolle !== 'nav' || !gest) return;
      const ids = [...gest.p0.keys()].filter(i => ptr.has(i));
      if (ids.length === 1) { const a0 = gest.p0.get(ids[0]), a = ptr.get(ids[0]); T.x = gest.T0.x + a.x - a0.x; T.y = gest.T0.y + a.y - a0.y; T.s = gest.T0.s; setzen(); }
      else if (ids.length >= 2) {
        const [i, j] = ids, a0 = gest.p0.get(i), b0 = gest.p0.get(j), a = ptr.get(i), b = ptr.get(j);
        const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1, d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 }, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const s = Math.min(Math.max(gest.T0.s * d / d0, s0 * 0.5), s0 * 10), wx = (m0.x - gest.T0.x) / gest.T0.s, wy = (m0.y - gest.T0.y) / gest.T0.s;
        T = { s, x: m.x - wx * s, y: m.y - wy * s }; setzen();
      }
    });
    const hoch = e => {
      if (!ptr.has(e.pointerId)) return;
      if (e.pointerType === 'pen') stiftZuletzt = performance.now();
      if (strich && strich.id === e.pointerId) {
        const s = strich.s; strich = null; ring.hidden = true;
        if (s.art === 'linie') { if (Math.hypot(s.pts[1][0] - s.pts[0][0], s.pts[1][1] - s.pts[0][1]) >= 4 * kf) { striche.push(s); geaendert = true; } neuZeichnen(); }
        else { strichZeichnen(ctx, s, s.pts.length, true); striche.push(s); geaendert = true; }
        leiste();
      }
      const war = ptr.get(e.pointerId).rolle; ptr.delete(e.pointerId);
      if (war === 'nav') gestStart();
    };
    fl.addEventListener('pointerup', hoch); fl.addEventListener('pointercancel', hoch);
    fl.addEventListener('wheel', e => { e.preventDefault(); const p = lokal(e); zoomUm(p.x, p.y, T.s * Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    const beiGroesse = () => einpassen();
    window.addEventListener('resize', beiGroesse);
    const schliessen = () => { window.removeEventListener('resize', beiGroesse); document.removeEventListener('keydown', taste, true); el.remove(); malZu = null; seite(); };
    const speichern = async () => {
      const orig = f.orig || f.b64;
      let rec;
      if (striche.length) {
        neuZeichnen();
        const o = document.createElement('canvas'); o.width = W; o.height = H; const g = o.getContext('2d'); g.drawImage(img, 0, 0); g.drawImage(ct, 0, 0);
        rec = { id, name: f.name, b64: o.toDataURL('image/jpeg', 0.85).split(',')[1], orig, striche };
      } else rec = { id, name: f.name, b64: orig };
      await fotoDb.put(rec); fotoUrl.set(id, 'data:image/jpeg;base64,' + rec.b64);
    };
    const rueck = () => { if (!striche.length) return; striche.pop(); geaendert = true; neuZeichnen(); leiste(); };
    const zu = async () => {
      if (geaendert && !await bestaetigen('Ohne Speichern schließen?', 'Was du hineingeschrieben hast, geht verloren.', 'Verwerfen')) return;
      schliessen();
    };
    const taste = e => {
      if (!$('#dlg').hidden) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); rueck(); }
      else if (e.key === 'Escape') { e.stopPropagation(); zu(); }
      else e.stopPropagation();
    };
    document.addEventListener('keydown', taste, true);
    malZu = zu;
    el.querySelector('.leiste').addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.wz) { D.std.malWerkzeug = b.dataset.wz; sichern(); return leiste(); }
      if (b.dataset.farbe) { D.std.malFarbe = b.dataset.farbe; if (wz() === 'radier') D.std.malWerkzeug = 'frei'; sichern(); return leiste(); }
      if (b.dataset.breite) { D.std.malBreite = b.dataset.breite; sichern(); return leiste(); }
      const m = b.dataset.m;
      if (m === 'rueck') return rueck();
      if (m === 'ganz') return einpassen();
      if (m === 'leer') { if (striche.length && await bestaetigen('Alles weg?', 'Das Foto bleibt, nur das Hineingeschriebene wird gelöscht.', 'Alles weg')) { striche = []; geaendert = true; neuZeichnen(); leiste(); } return; }
      if (m === 'zu') return zu();
      if (m === 'fertig') { if (geaendert) { try { await speichern(); } catch (er) { return toast('Speichern ging nicht: ' + er.message); } } return schliessen(); }
      if (m === 'loeschen') {
        if (!await bestaetigen('Foto löschen', 'Das Foto samt Beschriftung löschen?', 'Löschen')) return;
        for (const A of D.ansichten) for (const o of [A, ...A.reihen, ...A.fenster]) if (o.fotos && o.fotos.includes(id)) o.fotos = o.fotos.filter(x => x !== id);
        await fotoDb.del(id).catch(() => { }); fotoUrl.delete(id); sichern(); return schliessen();
      }
    });
    neuZeichnen(); leiste(); einpassen();
  }

  function b64utf8(s) { const u = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(bin); }
  async function senden() {
    feldUebernehmen();
    const fids = new Set(), sauber = o => { const x = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined) x[k] = v; return x; };
    const ans = D.ansichten.map(A => {
      const reihen = A.reihen.filter(r => r.werte.length || r.notiz || (r.fotos || []).length).map(r => { (r.fotos || []).forEach(x => fids.add(x)); return sauber({ id: r.id, neu: !!r.neu, name: r.name, o: r.o, bereich: r.bereich || null, text: textVon(r), einheit: r.einheit, art: r.art, ab: r.ab, bezug: r.bezug, versatz: +r.versatz || 0, notiz: r.notiz || '', fotos: r.fotos || [] }); });
      const fenster = A.fenster.filter(f => fensterGemessen(f) || f.notiz || (f.fotos || []).length).map(f => { (f.fotos || []).forEach(x => fids.add(x)); return { id: f.id, neu: !!f.neu, name: f.name, x: f.x, y: f.y, b: f.b, h: f.h, tiefe: f.tiefe, einheit: f.einheit, abX: f.abX, abY: f.abY, tiefeAb: f.tiefeAb, notiz: f.notiz || '', fotos: f.fotos || [] }; });
      (A.fotos || []).forEach(x => fids.add(x));
      const w = wandMm(A);
      return sauber({ id: A.ref ? A.id : null, name: A.name, notiz: A.notiz || '', fotos: A.fotos || [], wand: w ? { b: A.wand.b, h: A.wand.h, einheit: A.wand.einheit || 'cm' } : undefined, reihen, fenster });
    }).filter(a => a.reihen.length || a.fenster.length || a.notiz || a.fotos.length || a.wand);
    if (!ans.length) return toast('Noch nichts gemessen.');
    if (!D.von) { const n = await frage('Wer hat gemessen? (steht im FassadenPlaner beim Übernehmen)', ''); if (n == null) return; D.von = n.trim(); sichern(); }
    const fotos = [];
    for (const id of fids) { const f = await fotoDb.get(id).catch(() => null); if (f) fotos.push({ id, name: f.name || '', b64: f.b64 }); }
    const jetzt = new Date(), pad = v => String(v).padStart(2, '0');
    const obj = { typ: 'fassadenplaner-aufmass', version: 1, erstellt: jetzt.toISOString(), von: D.von, projekt: D.projekt, ansichten: ans, fotos };
    const json = JSON.stringify(obj), name = `${[D.projekt.nr, D.projekt.name].filter(Boolean).join(' ') || 'Projekt'} Aufmass ${jetzt.getFullYear()}-${pad(jetzt.getMonth() + 1)}-${pad(jetzt.getDate())} ${pad(jetzt.getHours())}${pad(jetzt.getMinutes())}.json`.replace(/[<>:"/\\|?*]+/g, '_');
    const nR = ans.reduce((s, a) => s + a.reihen.length, 0), nF = ans.reduce((s, a) => s + a.fenster.length, 0);
    if (APP) {
      let r; try { r = JSON.parse(APP.speichern(name, b64utf8(json), 'application/json')); } catch (e) { r = { fehler: e.message }; }
      if (r.fehler) return toast('Speichern fehlgeschlagen: ' + r.fehler);
      APP.teilen(r.uri, 'application/json');
      toast(`${nR} Reihen, ${nF} Fenster, ${fotos.length} Fotos – liegt auch unter Downloads/Aufmass.`);
    } else {
      // Web-App (iPad, Browser): Teilen-Menü, wenn das Gerät Dateien teilen kann, sonst als Datei speichern.
      // Teilen braucht einen frischen Fingertipp – deshalb erst ein Fenster mit Knopf (Fotos laden kann dauern).
      const f = new File([json], name, { type: 'application/json' }), info = `${nR} Reihen, ${nF} Fenster, ${fotos.length} Fotos`;
      const speichern = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); toast(`${name} gespeichert (${info}).`); };
      let teilen = false; try { teilen = !!(navigator.canShare && navigator.canShare({ files: [f] })); } catch { }
      if (!teilen) speichern();
      else {
        const el = dlg(`<h3>Aufmaß senden</h3><p>${esc(info)}<br><small>${esc(name)}</small></p><div class="menu">
          <button class="haupt" data-d="teilen">📤 Teilen – Mail, OneDrive, Teams, AirDrop …</button>
          <button data-d="sichern">💾 Als Datei sichern</button></div><div class="knoepfe"><button data-d="zu">Schließen</button></div>`);
        el.querySelector('[data-d="teilen"]').onclick = () => navigator.share({ files: [f], title: name }).then(() => { dlgSchliessen(); toast(`Geteilt (${info}).`); })
          .catch(e => { if (!e || e.name !== 'AbortError') toast('Teilen ging nicht' + (e && e.message ? ': ' + e.message : '') + ' – „Als Datei sichern“ nehmen.'); });
        el.querySelector('[data-d="sichern"]').onclick = () => { dlgSchliessen(); speichern(); };
        el.querySelector('[data-d="zu"]').onclick = () => dlgSchliessen();
      }
    }
    window.AufLetzteDatei = { name, json };   // für Tests
  }
  async function menue() {
    const el = dlg(`<h3>Projekt</h3><div class="menu">
      <button data-m="paket">📂 Projekt laden (Paket aus dem FassadenPlaner)</button>
      <button data-m="ohne">✎ Neu ohne Plan anfangen</button>
      <button data-m="von">👤 Gemessen von: <b>${esc(D.von || '–')}</b></button>
      <button data-m="senden">📤 Senden (Aufmaß als Datei teilen)</button>
      </div><p>${esc([D.projekt.nr, D.projekt.name].filter(Boolean).join(' ') || 'Kein Projekt')}${D.paket ? ` · Paket vom ${new Date(D.paket.erstellt).toLocaleDateString('de-AT')}` : ''}${APP && APP.version ? ` · App ${esc(APP.version())}` : ''}</p>
      <div class="knoepfe"><button data-d="zu">Schließen</button></div>`);
    el.querySelector('[data-d="zu"]').onclick = () => dlgSchliessen();
    el.querySelectorAll('[data-m]').forEach(b => b.onclick = async () => {
      dlgSchliessen(); const m = b.dataset.m;
      if (m === 'paket') paketLaden(); else if (m === 'ohne') ohnePlan(); else if (m === 'senden') senden();
      else if (m === 'von') { const n = await frage('Gemessen von', D.von); if (n != null) { D.von = n.trim(); sichern(); } }
    });
  }

  // ------------------------------------------------------------------ Bedienung
  document.addEventListener('click', async e => {
    const b = e.target.closest('button,img'); if (!b || b.closest('#dlg') || b.closest('#mal')) return;
    const A = akt();
    if (b.dataset.k) return taste(b.dataset.k);
    if (b.dataset.ans != null) { feldUebernehmen(); D.aktiv = +b.dataset.ans; sel = null; sichern(); return alles(); }
    if (b.dataset.sel) { const [art, id] = b.dataset.sel.split(':'); return waehlen(art, id); }
    if (b.dataset.w != null) { const i = +b.dataset.w, r = selRow() && selRow().m; if (!r) return; if (ed.idx === i) { ed.idx = null; ed.buf = ''; ed.ersetzen = false; } else { ed.ziel = 'werte'; ed.idx = i; ed.buf = r.werte[i].w; ed.typ = r.werte[i].t; ed.ersetzen = true; } return seite(); }
    if (b.dataset.feld) { feldUebernehmen(); feldStart(b.dataset.feld); return alles(); }
    if (b.dataset.set) {
      const [k, v] = b.dataset.set.split(':'), row = selRow();
      if (A && istWand() && k === 'wEinheit') { feldUebernehmen(); A.wand = { b: null, h: null, ...(A.wand || {}), einheit: v }; delete views[A.id]; feldStart(ed.ziel); sichern(); return alles(); }
      if (!A || !row) return;
      feldUebernehmen();
      if (sel.art === 'reihe') {
        const m = reiheEintrag(A, row);
        if (k === 'ganz') { m.bereich = null; if (ed.ziel !== 'werte') { ed.ziel = 'werte'; ed.buf = ''; } }
        else if (k === 'o') { if (m.o !== v) { m.o = v; m.ab = v === 'h' ? (m.ab === 'rechts' ? 'oben' : 'unten') : (m.ab === 'oben' ? 'rechts' : 'links'); m.bereich = null; } }
        else { m[k] = v; if (k === 'ab' && m.o !== 'h') D.std.reiheAb = v; if (k === 'einheit') D.std.einheit = v; }
      } else {
        const m = fensterEintrag(A, row); m[k] = v; if (k in D.std) D.std[k] = v;
        if (ed.ziel !== 'werte') feldStart(ed.ziel);
      }
      sichern(); return alles();
    }
    const a = b.dataset.a; if (!a) return;
    if (a === 'paket') return paketLaden();
    if (a === 'ohnePlan') return ohnePlan();
    if (a === 'ansNeu') return ansNeu();
    if (!A) return;
    if (a === 'reiheNeu') {
      const r = { id: 'n' + uid(), neu: true, name: freierName(reihenListe(A), 'Reihe '), o: 'v', bereich: null, werte: [], einheit: D.std.einheit, art: D.std.art, ab: D.std.reiheAb, bezug: 'umriss', versatz: 0, notiz: '', fotos: [] };
      A.reihen.push(r); sichern(); return waehlen('reihe', r.id);
    }
    if (a === 'fensterNeu') {
      const f = { id: 'n' + uid(), neu: true, name: freierName(fensterListe(A), 'F'), x: null, y: null, b: null, h: null, tiefe: null, einheit: D.std.einheit, abX: D.std.abX, abY: D.std.abY, tiefeAb: D.std.tiefeAb, notiz: '', fotos: [] };
      A.fenster.push(f); sichern(); return waehlen('fenster', f.id);
    }
    if (a === 'wand') return waehlen('wand', null, b.dataset.q);
    if (a === 'wandFertig') return waehlen(null);
    if (a === 'ansName') { const n = await frage('Name der Ansicht', A.name); if (n && n.trim()) { A.name = n.trim(); sichern(); } return alles(); }
    if (a === 'ansWeg') { if (await bestaetigen('Ansicht löschen', `„${A.name}“ mit allen Messungen löschen?`, 'Löschen')) { D.ansichten.splice(D.aktiv, 1); D.aktiv = 0; sel = null; sichern(); } return alles(); }
    if (a === 'name') { const z = zielObjekt(); const n = await frage('Bezeichnung', z.name); if (n && n.trim()) { z.name = n.trim(); sichern(); } return alles(); }
    if (a === 'notiz') { const z = zielObjekt(); const n = await frage('Notiz', z.notiz || '', true); if (n != null) { z.notiz = n.trim(); sichern(); } return alles(); }
    if (a === 'foto' || a === 'bild') return fotoDazu(a === 'foto');
    if (a === 'fotoZeigen') return beschriften(b.dataset.id);
    if (a === 'weg') {
      const row = selRow(); if (!row || !row.m) return;
      const neu = !row.plan;
      if (!await bestaetigen(neu ? 'Löschen' : 'Messung verwerfen', neu ? `„${row.m.name}“ löschen?` : `Die gemessenen Werte von „${row.m.name}“ verwerfen? Der Plan bleibt.`, neu ? 'Löschen' : 'Verwerfen')) return;
      const L = sel.art === 'reihe' ? A.reihen : A.fenster; L.splice(L.indexOf(row.m), 1);
      for (const id of row.m.fotos || []) { await fotoDb.del(id).catch(() => { }); fotoUrl.delete(id); }
      if (neu) sel = null; ed.buf = ''; ed.idx = null; ed.ziel = sel && sel.art === 'fenster' ? 'x' : 'werte';
      sichern(); return alles();
    }
  });
  $('#bProj').onclick = () => menue();
  $('#bSenden').onclick = () => senden();
  // Tastatur am PC/Tablet mit Tastatur
  document.addEventListener('keydown', e => {
    if (!$('#dlg').hidden || /INPUT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName)) return;
    const k = e.key, map = { Enter: '⏎', Backspace: '⌫', Delete: '✕', '.': ',', '*': '×', '-': '−', t: 'T', l: 'L', w: 'W', h: 'H', T: 'T', L: 'L', W: 'W', H: 'H' };
    const t = /^[0-9,]$/.test(k) ? k : map[k]; if (!t || !sel) return;
    e.preventDefault(); taste(t);
  });
  window.AufZurueck = () => {
    if (!$('#dlg').hidden) { dlgSchliessen(null); return true; }
    if (malZu) { malZu(); return true; }
    if (sel) { waehlen(null); return true; }
    return false;
  };
  window.AufTest = { D: () => D, taste, waehlen, senden, paketLaden, beschriften, fotoDb };

  // Web-App (iPad/Browser): Seite nicht mit zwei Fingern vergrößern (Safari), offline über den Service Worker
  document.addEventListener('gesturestart', e => e.preventDefault());
  if (!APP && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => { });

  alles();
})();
