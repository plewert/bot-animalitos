"use strict";
/* 🧪 MODELO B (modo prueba) — 15-dic-2026
   Es el mismo modelo de análisis, con 5 datos más: cuánto "se atrae" cada animal con el que salió en el sorteo anterior
   y con el de hace dos sorteos (parejas calculadas con las OTRAS loterías de 38 animales).
   Probado en 4 años distintos: +0,6 puntos en promedio con 8 animales (mejor en Activo, Granjita y Ruleta; peor en Inter).
   NO se muestra a los clientes ni cambia la Señal: solo se anota, sorteo por sorteo, cuánto acierta contra el modelo actual. */
const M = require("./modelo.js");
const { prepararDatos, barrer, filaSorteo, entrenarGB, evalArb, fijarSrc, FS, P_SOR } = M;
const NP = 5, FSB = FS + NP, TOP = 8;

/* tablas de atracción. Se cuentan UNA lotería a la vez (así no hace falta tener todos los historiales en memoria) */
const stdDe = (dias) => [...new Set((dias || []).flatMap(([f, it]) => (it || []).map((x) => String(x[1]))))].sort();
function paresNuevo(STD) { const K = STD.length, ix = {}; STD.forEach((a, i) => { ix[a] = i; }); return { K, ix, C: [new Float64Array(K * K), new Float64Array(K * K)] }; }
function paresSumar(acc, dias, fechaMax) {
  const { K, ix, C } = acc, hist = [];
  const ord = (dias || []).filter(([f]) => !fechaMax || f < fechaMax).slice().sort((a, b) => (a[0] < b[0] ? -1 : 1));
  for (const [f, it] of ord) {
    const ss = (it || []).slice().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const x of ss) { const j = ix[String(x[1])]; if (j == null) continue; for (let L = 0; L < 2; L++) if (hist.length > L) C[L][hist[hist.length - 1 - L] * K + j]++; hist.push(j); }
  }
}
function paresFin(acc) {
  const { K, C } = acc, out = {};
  for (let L = 0; L < 2; L++) {
    const P = C[L], fr = new Float64Array(K), bc = new Float64Array(K); let N = 0;
    for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) { fr[a] += P[a * K + b]; bc[b] += P[a * K + b]; N += P[a * K + b]; }
    const lf = new Array(K * K), zz = new Array(K * K);
    for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) { const e = N > 0 ? fr[a] * bc[b] / N : 0, c = P[a * K + b]; lf[a * K + b] = Math.round((c + 5) / (e + 5) * 1000) / 1000; zz[a * K + b] = Math.round((c - e) / Math.sqrt(Math.max(e * (1 - (N > 0 ? bc[b] / N : 0)), 1e-9)) * 1000) / 1000; }
    out["l" + (L + 1)] = lf; out["z" + (L + 1)] = zz;
  }
  return out;
}
function tablasPares(listas, STD, fechaMax) { const a = paresNuevo(STD); for (const d of listas) paresSumar(a, d, fechaMax); return paresFin(a); }
function filaB(Dt, t, g, g2, j, pp, out, o) {
  const K = Dt.K; filaSorteo(Dt, t, g, g2, j, out, o);
  const a1 = Dt.seq[t - 1], a2 = Dt.seq[t - 2], p1 = pp.l1[a1 * K + j], p2 = pp.l2[a2 * K + j];
  out[o + FS] = p1; out[o + FS + 1] = pp.z1[a1 * K + j]; out[o + FS + 2] = p2; out[o + FS + 3] = pp.z2[a2 * K + j]; out[o + FS + 4] = Math.log(p1) + Math.log(p2);
}
/* entrena el Modelo B. o = {src:[hist,hist], pares:[hist,hist,hist] (otras loterías), holdout:días} */
function entrenarB(dias, o = {}) {
  const Dt = prepararDatos(dias), { K, nd, N } = Dt; if (nd < 400) throw new Error("poca_historia");
  fijarSrc(o.src, Dt.STD);
  const holdout = o.holdout || 0, corte = nd - holdout, paso = o.paso || 3, T0 = N > 6000 ? 1300 : 600;
  const pp = o.pp || tablasPares(o.pares || [], Dt.STD, holdout ? Dt.D[corte][0] : null);
  const tr = [], te = []; for (let t = T0; t < N; t++) { const di = Dt.dayOf[t]; if (di < corte) { if (t % paso === 0) tr.push(t); } else if (holdout) te.push(t); }
  const X = new Float32Array(tr.length * K * FSB), y = new Uint8Array(tr.length * K), Xe = new Float32Array(te.length * K * FSB);
  const mT = new Map(tr.map((t, i) => [t, i])), mE = new Map(te.map((t, i) => [t, i]));
  barrer(Dt, (t, g, g2) => {
    if (mT.has(t)) { const r = mT.get(t); for (let j = 0; j < K; j++) { filaB(Dt, t, g, g2, j, pp, X, (r * K + j) * FSB); y[r * K + j] = Dt.seq[t] === j ? 1 : 0; } }
    if (mE.has(t)) { const r = mE.get(t); for (let j = 0; j < K; j++) filaB(Dt, t, g, g2, j, pp, Xe, (r * K + j) * FSB); }
  });
  const mp = entrenarGB(X, y, tr.length * K, FSB, P_SOR);
  const res = { an: Dt.STD.slice(), p: mp, pp, dias: nd };
  if (holdout) { let h = 0; te.forEach((t, r) => { const p = []; for (let j = 0; j < K; j++) p.push([evalArb(mp, Xe, (r * K + j) * FSB), j]); p.sort((a, b) => b[0] - a[0]); if (p.slice(0, TOP).some((x) => x[1] === Dt.seq[t])) h++; }); res.top8 = +(100 * h / te.length).toFixed(2); res.sorteos = te.length; }
  return res;
}
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
/* puntúa los sorteos con fecha >= desde que todavía no están anotados (ya = Set de "fecha|hora").
   A = modelo actual {an,p,src?}, B = Modelo B {an,p,pp}. Devuelve [[clave, y, rankA, rankB], ...] (rank 1 = el que más esperaba; 0 si no lo tenía en el modelo) */
function puntuar(dias, src, A, B, desde, ya) {
  const Dt = prepararDatos(dias), K = Dt.K;
  if (K !== A.an.length || Dt.STD.join(",") !== A.an.join(",") || Dt.STD.join(",") !== B.an.join(",")) return [];
  fijarSrc(src, Dt.STD);
  const want = new Map(); for (let t = 0; t < Dt.N; t++) { const f = Dt.D[Dt.dayOf[t]][0]; if (f < desde) continue; const k = f + "|" + hhmm(Dt.hr[t]); if (!ya.has(k)) want.set(t, k); }
  if (!want.size) return [];
  const out = [], xa = new Float32Array(FS), xb = new Float32Array(FSB);
  barrer(Dt, (t, g, g2) => {
    if (!want.has(t) || t < 3) return;
    const pa = [], pb = [];
    for (let j = 0; j < K; j++) { filaSorteo(Dt, t, g, g2, j, xa, 0); pa.push([evalArb(A.p, xa, 0), j]); filaB(Dt, t, g, g2, j, B.pp, xb, 0); pb.push([evalArb(B.p, xb, 0), j]); }
    pa.sort((a, b) => b[0] - a[0]); pb.sort((a, b) => b[0] - a[0]); const y = Dt.seq[t];
    out.push([want.get(t), Dt.STD[y], pa.findIndex((x) => x[1] === y) + 1, pb.findIndex((x) => x[1] === y) + 1]);
  });
  return out;
}
/* resumen de lo anotado: regs = {clave: "y,rA,rB"} */
function resumir(regs) {
  const porDia = {}; let n = 0, hA = 0, hB = 0, soloA = 0, soloB = 0;
  for (const k in regs) { const [f] = k.split("|"), [, ra, rb] = String(regs[k]).split(",").map(Number), a = ra >= 1 && ra <= TOP, b = rb >= 1 && rb <= TOP; n++; if (a) hA++; if (b) hB++; if (a && !b) soloA++; if (b && !a) soloB++; const d = porDia[f] || (porDia[f] = { n: 0, A: 0, B: 0 }); d.n++; if (a) d.A++; if (b) d.B++; }
  const dif = soloB - soloA, z = soloA + soloB > 0 ? dif / Math.sqrt(soloA + soloB) : 0;
  const lectura = n < 1500 ? "Todavía son muy pocos sorteos para saber cuál es mejor." : Math.abs(z) < 2 ? "Hasta ahora no hay diferencia clara entre A y B." : (dif > 0 ? "Hasta ahora el Modelo B acierta más que el actual (diferencia clara)." : "Hasta ahora el modelo actual acierta más que el B (diferencia clara).");
  return { n, A: hA, B: hB, pctA: n ? +(100 * hA / n).toFixed(1) : 0, pctB: n ? +(100 * hB / n).toFixed(1) : 0, soloA, soloB, z: +z.toFixed(2), lectura, dias: Object.keys(porDia).sort().slice(-14).map((f) => ({ fecha: f, ...porDia[f] })) };
}
module.exports = { entrenarB, tablasPares, stdDe, paresNuevo, paresSumar, paresFin, puntuar, resumir, TOP };
