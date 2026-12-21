"use strict";
const FS = 11; let _SRC = null, _cct = -1, _cc = null;
/* 🧠 Entrenador del modelo de análisis (gradient boosting, solo JavaScript, sin librerías).
   Entrada: historial [[fecha, [[hora, num], ...]], ...] de una lotería de 38 animales.
   Salida: {an, p:{b,t}, d:{b,t}} con los mismos árboles que lee la página (mlEval).
   p = modelo del próximo sorteo, d = modelo del animal del día. Las características son IGUALES a las de la página (mlBase/mlDia/mlDraw). */
// Los animales salen del propio historial (38 en Activo/Granjita/Inter; más en Guácharo, Chaima y Selva Plus), ordenados como texto.

function wdDe(f) { return (new Date(f + "T12:00:00Z").getUTCDay() + 6) % 7; }

/* ---- características ---- */
function prepararDatos(dias) {
  const STD = [...new Set(dias.flatMap(([f, it]) => (it || []).map((x) => String(x[1]))))].sort(), K = STD.length, ix = {}; STD.forEach((a, i) => { ix[a] = i; });
  const D = [], DH = []; for (const [f, it] of dias) { const ss = (it || []).slice().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).filter((x) => ix[String(x[1])] != null); const s = ss.map((x) => ix[String(x[1])]); if (s.length) { D.push([f, s]); DH.push(ss.map((x) => +x[0].slice(0, 2) * 60 + +x[0].slice(3, 5))); } }
  { const o = D.map((x, i) => i).sort((a, b) => (D[a][0] < D[b][0] ? -1 : 1)); const D2 = o.map((i) => D[i]), H2 = o.map((i) => DH[i]); D.length = 0; D2.forEach((x) => D.push(x)); DH.length = 0; H2.forEach((x) => DH.push(x)); }
  let N = 0; D.forEach(([f, s]) => { N += s.length; });
  const hr = new Int16Array(N), seq = new Int16Array(N), start = new Int32Array(D.length), dayOf = new Int32Array(N), wd = new Uint8Array(D.length);
  let t = 0; D.forEach(([f, s], i) => { start[i] = t; wd[i] = wdDe(f); s.forEach((j, q) => { seq[t] = j; hr[t] = DH[i][q]; dayOf[t] = i; t++; }); });
  const cum = new Int32Array((N + 1) * K); for (let u = 0; u < N; u++) { const a = u * K, b = (u + 1) * K; for (let j = 0; j < K; j++) cum[b + j] = cum[a + j]; cum[b + seq[u]]++; }
  const cpres = new Int32Array((D.length + 1) * K);
  D.forEach(([f, s], i) => { const a = i * K, b = (i + 1) * K; for (let j = 0; j < K; j++) cpres[b + j] = cpres[a + j]; new Set(s).forEach((j) => { cpres[b + j]++; }); });
  return { K, D, N, hr, seq, start, dayOf, wd, cum, cpres, nd: D.length, STD };
}
/* recorre el tiempo una vez: en cada t guarda gap/gap2 y llama a emitir(t, gap, gap2) */
function barrer(Dt, emitir) {
  const { K, N, seq } = Dt; const last = new Int32Array(K).fill(-1), l2 = new Int32Array(K).fill(-1), g = new Float32Array(K), g2 = new Float32Array(K);
  for (let t = 0; t <= N; t++) {
    for (let j = 0; j < K; j++) { g[j] = last[j] >= 0 ? Math.min(t - last[j], 3000) : 3000; g2[j] = l2[j] >= 0 ? Math.min(t - l2[j], 3000) : 3000; }
    emitir(t, g, g2);
    if (t < N) { const a = seq[t]; l2[a] = last[a]; last[a] = t; }
  }
}
function filaSorteo(Dt, t, g, g2, j, out, o) { /* 9 características */
  const { K, cum, dayOf, start, wd } = Dt, di = dayOf[t], t0 = start[di], cnt = (w) => (cum[t * K + j] - cum[Math.max(0, t - w) * K + j]);
  out[o] = g[j]; out[o + 1] = g2[j]; out[o + 2] = cnt(36); out[o + 3] = cnt(120) / (120 / K); out[o + 4] = cnt(360) / (360 / K); out[o + 5] = cnt(1200) / (1200 / K);
  out[o + 6] = cum[t * K + j] - cum[t0 * K + j]; out[o + 7] = Math.min(t - t0, 11); out[o + 8] = wd[di];
  if (_cct !== t) { _cct = t; _cc = [new Int8Array(K), new Int8Array(K)]; const f = Dt.D[di][0], m = Dt.hr[t]; (_SRC || []).forEach((S, q) => { const L = S && S.get(f); if (L) L.forEach(([mm, jj]) => { if (mm < m) _cc[q][jj]++; }); }); }
  out[o + 9] = _cc[0][j]; out[o + 10] = _cc[1][j];
}
function filaDia(Dt, i, g, g2, j, out, o) { /* 11 características, al empezar el día i */
  const { K, cum, start, cpres, wd } = Dt, t = start[i], cnt = (w) => (cum[t * K + j] - cum[Math.max(0, t - w) * K + j]), d = (w) => cpres[i * K + j] - cpres[Math.max(0, i - w) * K + j];
  out[o] = g[j]; out[o + 1] = g2[j]; out[o + 2] = cnt(36); out[o + 3] = cnt(120) / (120 / K); out[o + 4] = cnt(360) / (360 / K); out[o + 5] = cnt(1200) / (1200 / K);
  out[o + 6] = d(7); out[o + 7] = d(30); out[o + 8] = d(90) / 3; out[o + 9] = d(300) / 10; out[o + 10] = wd[i];
}

/* ---- gradient boosting (logística, árboles por niveles, histogramas) ---- */
function armarBins(X, n, F, maxBins) {
  const edges = [], paso = Math.max(1, Math.floor(n / 20000));
  for (let f = 0; f < F; f++) {
    const v = []; for (let r = 0; r < n; r += paso) v.push(X[r * F + f]); v.sort((a, b) => a - b);
    const u = []; for (let i = 0; i < v.length; i++) if (!i || v[i] !== v[i - 1]) u.push(v[i]);
    let cand = []; if (u.length <= maxBins) { for (let i = 0; i + 1 < u.length; i++) cand.push((u[i] + u[i + 1]) / 2); }
    else { for (let b = 1; b < maxBins; b++) { const q = u[Math.floor(b * u.length / maxBins)], p = u[Math.floor(b * u.length / maxBins) - 1]; cand.push((p + q) / 2); } cand = [...new Set(cand)]; }
    cand = cand.map((c) => Math.round(c * 1e4) / 1e4).filter((c, i, a) => !i || c !== a[i - 1]); edges.push(cand);
  }
  return edges;
}
function binear(X, n, F, edges) {
  const B = new Uint8Array(n * F);
  for (let f = 0; f < F; f++) { const e = edges[f], m = e.length;
    for (let r = 0; r < n; r++) { const x = X[r * F + f]; let lo = 0, hi = m; while (lo < hi) { const mid = (lo + hi) >> 1; if (e[mid] < x) lo = mid + 1; else hi = mid; } B[r * F + f] = lo; } }
  return B;
}
function entrenarGB(X, y, n, F, o) {
  const lr = o.lr, lam = o.l2, minL = o.minLeaf, maxD = o.depth, iters = o.iters;
  const edges = armarBins(X, n, F, 63), B = binear(X, n, F, edges), NB = 64;
  let pos = 0; for (let r = 0; r < n; r++) pos += y[r]; const pm = pos / n, base = Math.log(pm / (1 - pm));
  const raw = new Float64Array(n).fill(base), gr = new Float64Array(n), hs = new Float64Array(n), nodo = new Int32Array(n);
  const arboles = [];
  for (let it = 0; it < iters; it++) {
    for (let r = 0; r < n; r++) { const p = 1 / (1 + Math.exp(-raw[r])); gr[r] = p - y[r]; hs[r] = p * (1 - p); nodo[r] = 0; }
    const T = [[0, 0, 0, 0]]; /* nodos: [feat, thrBin, left, right] provisional; hoja = null */
    let nivel = [0]; const info = {}; info[0] = { depth: 0 };
    const hojas = new Set();
    for (let d = 0; d < maxD; d++) {
      const nuevo = [];
      /* histogramas de todos los nodos del nivel de una vez */
      const idx = new Map(); nivel.forEach((nd, k) => idx.set(nd, k));
      const L = nivel.length, HG = new Float64Array(L * F * NB), HH = new Float64Array(L * F * NB), HC = new Int32Array(L * F * NB);
      for (let r = 0; r < n; r++) { const k = idx.get(nodo[r]); if (k === undefined) continue; const g = gr[r], h = hs[r], base2 = (k * F) * NB, ro = r * F;
        for (let f = 0; f < F; f++) { const q = base2 + f * NB + B[ro + f]; HG[q] += g; HH[q] += h; HC[q]++; } }
      for (let k = 0; k < L; k++) {
        const nd = nivel[k]; let G = 0, H = 0, C = 0; for (let b = 0; b < NB; b++) { const q = (k * F) * NB + b; G += HG[q]; H += HH[q]; C += HC[q]; }
        let mejor = null, mg = 1e-9;
        for (let f = 0; f < F; f++) { let gl = 0, hl = 0, cl = 0; const ne = edges[f].length;
          for (let b = 0; b < ne; b++) { const q = (k * F + f) * NB + b; gl += HG[q]; hl += HH[q]; cl += HC[q]; const cr = C - cl; if (cl < minL || cr < minL) continue;
            const gg = gl * gl / (hl + lam) + (G - gl) * (G - gl) / (H - hl + lam) - G * G / (H + lam); if (gg > mg) { mg = gg; mejor = [f, b]; } } }
        if (!mejor) { hojas.add(nd); T[nd] = [-G / (H + lam) * lr]; continue; }
        const li = T.length, ri = T.length + 1; T.push([0, 0, 0, 0], [0, 0, 0, 0]); T[nd] = [mejor[0], edges[mejor[0]][mejor[1]], li, ri, mejor[1]]; nuevo.push(li, ri);
        info[nd] = { f: mejor[0], b: mejor[1], li, ri };
      }
      /* reasignar filas */
      for (let r = 0; r < n; r++) { const nd = nodo[r], inf = info[nd]; if (inf && inf.li !== undefined && T[nd].length > 1) nodo[r] = B[r * F + inf.f] <= inf.b ? inf.li : inf.ri; }
      nivel = nuevo; if (!nivel.length) break;
    }
    /* hojas finales: nodos del último nivel (o sin dividir) */
    const G2 = new Float64Array(T.length), H2 = new Float64Array(T.length);
    for (let r = 0; r < n; r++) { G2[nodo[r]] += gr[r]; H2[nodo[r]] += hs[r]; }
    for (let nd = 0; nd < T.length; nd++) if (T[nd].length === 4 && T[nd][2] === 0 && T[nd][3] === 0) T[nd] = [-G2[nd] / (H2[nd] + lam) * lr];
    for (let r = 0; r < n; r++) raw[r] += T[nodo[r]][0];
    arboles.push(T.map((x) => x.length === 1 ? [Math.round(x[0] * 1e5) / 1e5] : [x[0], x[1], x[2], x[3]]));
  }
  return { b: Math.round(base * 1e5) / 1e5, t: arboles };
}
function evalArb(M, x, o) { let r = M.b; for (const t of M.t) { let n = 0; for (;;) { const nd = t[n]; if (nd.length === 1) { r += nd[0]; break; } n = x[o + nd[0]] <= nd[1] ? nd[2] : nd[3]; } } return 1 / (1 + Math.exp(-r)); }

/* ---- filas extra: otras loterías con los mismos 38 animales (entrenamiento conjunto) ---- */
function filasDe(ds, fechaCorte, paso) {
  const Dt = prepararDatos(ds.dias), { K, nd, N } = Dt; _cct = -1;
  _SRC = (ds.src || []).map((dd) => { const M = new Map(); dd.forEach(([f, it]) => { const L = []; (it || []).forEach((x) => { const jj = Dt.STD.indexOf(String(x[1])); if (jj >= 0) L.push([+x[0].slice(0, 2) * 60 + +x[0].slice(3, 5), jj]); }); M.set(f, L); }); return M; }); while (_SRC.length < 2) _SRC.push(new Map());
  const T0 = N > 6000 ? 1300 : 600, tr = [];
  for (let t = T0; t < N; t++) { if (Dt.D[Dt.dayOf[t]][0] < fechaCorte && (t % paso) === 0) tr.push(t); }
  const X = new Float32Array(tr.length * K * FS), y = new Uint8Array(tr.length * K), m = new Map(tr.map((t, i) => [t, i]));
  barrer(Dt, (t, g, g2) => { if (m.has(t)) { const r = m.get(t); for (let j = 0; j < K; j++) { filaSorteo(Dt, t, g, g2, j, X, (r * K + j) * FS); y[r * K + j] = Dt.seq[t] === j ? 1 : 0; } } });
  return { X, y, n: tr.length * K, STD: Dt.STD };
}
/* ---- entrenamiento completo de una lotería ---- */
const P_DIA = { lr: 0.05, l2: 10, minLeaf: 300, depth: 3, iters: 120 }, P_SOR = { lr: 0.05, l2: 5, minLeaf: 200, depth: 4, iters: 70 };
function entrenarLoteria(dias, o = {}) {
  const Dt = prepararDatos(dias), { K, nd, N } = Dt, STD = Dt.STD; _cct = -1;
  _SRC = (o.src || []).map((dd) => { const M = new Map(); dd.forEach(([f, it]) => { const L = []; (it || []).forEach((x) => { const jj = Dt.STD.indexOf(String(x[1])); if (jj >= 0) L.push([+x[0].slice(0, 2) * 60 + +x[0].slice(3, 5), jj]); }); M.set(f, L); }); return M; }); while (_SRC.length < 2) _SRC.push(new Map()); if (nd < 250) throw new Error("poca_historia");
  const holdout = o.holdout || 0, corte = nd - holdout, paso = o.paso || 3, T0 = N > 6000 ? 1300 : 600, NT = K > 60 ? 7 : 8;
  /* filas de entrenamiento y de evaluación */
  const trS = [], teS = [], trD = [], teD = [];
  for (let t = T0; t < N; t += 1) { const di = Dt.dayOf[t]; if (di < corte) { if ((t % paso) === 0) trS.push(t); } else if (holdout) teS.push(t); }
  for (let i = 110; i < nd; i++) (i < corte ? trD : teD).push(i);
  const XS = new Float32Array(trS.length * K * FS), yS = new Uint8Array(trS.length * K), XD = new Float32Array(trD.length * K * 11), yD = new Uint8Array(trD.length * K);
  const XeS = new Float32Array(teS.length * K * FS), XeD = new Float32Array(teD.length * K * 11);
  const mS = new Map(trS.map((t, i) => [t, i])), mD = new Map(trD.map((t, i) => [t, i])), eS = new Map(teS.map((t, i) => [t, i])), eD = new Map(teD.map((t, i) => [t, i]));
  barrer(Dt, (t, g, g2) => {
    if (mS.has(t)) { const r = mS.get(t); for (let j = 0; j < K; j++) { filaSorteo(Dt, t, g, g2, j, XS, (r * K + j) * FS); yS[r * K + j] = Dt.seq[t] === j ? 1 : 0; } }
    if (eS.has(t)) { const r = eS.get(t); for (let j = 0; j < K; j++) filaSorteo(Dt, t, g, g2, j, XeS, (r * K + j) * FS); }
    if (t < N) { const di = Dt.dayOf[t]; if (Dt.start[di] === t) { if (mD.has(di)) { const r = mD.get(di); for (let j = 0; j < K; j++) { filaDia(Dt, di, g, g2, j, XD, (r * K + j) * 11); yD[r * K + j] = Dt.cpres[(di + 1) * K + j] - Dt.cpres[di * K + j]; } }
      if (eD.has(di)) { const r = eD.get(di); for (let j = 0; j < K; j++) filaDia(Dt, di, g, g2, j, XeD, (r * K + j) * 11); } } }
  });
  let XS2 = XS, yS2 = yS, nS2 = trS.length * K;
  if (o.extra && o.extra.length) { // 14-dic: Inter aprende también de Activo, Granjita, Ruleta y Mega (probado: +0,8 puntos en promedio)
    const fc = holdout ? Dt.D[corte][0] : "9999-99-99", parts = [];
    for (const e of o.extra) { try { const p = filasDe(e, fc, paso); if (p.STD.join(",") === STD.join(",")) parts.push(p); } catch (er) {} }
    if (parts.length) { nS2 += parts.reduce((a, p) => a + p.n, 0); XS2 = new Float32Array(nS2 * FS); yS2 = new Uint8Array(nS2); XS2.set(XS, 0); yS2.set(yS, 0); let off = trS.length * K; parts.forEach((p) => { XS2.set(p.X, off * FS); yS2.set(p.y, off); off += p.n; }); }
  }
  const mp = entrenarGB(XS2, yS2, nS2, FS, P_SOR), md = entrenarGB(XD, yD, trD.length * K, 11, P_DIA);
  const res = { an: STD.slice(), p: mp, d: md, dias: nd, filas: [nS2, trD.length * K] };
  if (holdout) {
    let h = 0, hf = 0, h1 = 0, hf1 = 0, azD = 0;
    teS.forEach((t, r) => { const p = [], fr = []; for (let j = 0; j < K; j++) { p.push([evalArb(mp, XeS, (r * K + j) * FS), j]); fr.push([XeS[(r * K + j) * FS + 4], j]); } p.sort((x, y) => y[0] - x[0]); fr.sort((x, y) => y[0] - x[0]);
      if (p.slice(0, NT).some((x) => x[1] === Dt.seq[t])) h++; if (fr.slice(0, NT).some((x) => x[1] === Dt.seq[t])) hf++; });
    teD.forEach((i, r) => { let bj = 0, bp = -1, fj = 0, fp = -1, s = 0; for (let j = 0; j < K; j++) { const p = evalArb(md, XeD, (r * K + j) * 11); if (p > bp) { bp = p; bj = j; } const f = XeD[(r * K + j) * 11 + 3]; if (f > fp) { fp = f; fj = j; } s += Dt.cpres[(i + 1) * K + j] - Dt.cpres[i * K + j]; }
      h1 += Dt.cpres[(i + 1) * K + bj] - Dt.cpres[i * K + bj]; hf1 += Dt.cpres[(i + 1) * K + fj] - Dt.cpres[i * K + fj]; azD += s / K; });
    const P1 = (x, n) => +(100 * x / n).toFixed(1);
    res.metricas = { n: NT, sorteos: teS.length, dias: teD.length, top: P1(h, teS.length), azar: +(100 * NT / K).toFixed(1), frec: P1(hf, teS.length), dia1: P1(h1, teD.length), azarDia: P1(azD, teD.length), frecDia: P1(hf1, teD.length) };
  }
  return res;
}
/* 15-dic: utilidades para el Modelo B (modo prueba). No cambian nada del modelo actual. */
function fijarSrc(src, STD) { _cct = -1; _SRC = (src || []).map((dd) => { const M = new Map(); dd.forEach(([f, it]) => { const L = []; (it || []).forEach((x) => { const jj = STD.indexOf(String(x[1])); if (jj >= 0) L.push([+x[0].slice(0, 2) * 60 + +x[0].slice(3, 5), jj]); }); M.set(f, L); }); return M; }); while (_SRC.length < 2) _SRC.push(new Map()); }
module.exports = { entrenarLoteria, evalArb, prepararDatos, barrer, filaSorteo, entrenarGB, fijarSrc, FS, P_SOR };
