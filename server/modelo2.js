/* MODELO NUEVO (en prueba): regresión logística con las señales del modelo de prueba:
   cuánto lleva cada animal sin salir, cuántas veces salió, hora, día de la semana, el que salió justo antes. No cambia la Señal ni el Pronóstico. */
const M2_NF = 19;
function m2Feats(seq, codes, nextF, nextH) {   // seq: [[fecha,hora,codigo],...] en orden; devuelve F de (T+1) sorteos; el último es el próximo
  const N = codes.length, T = seq.length, ix = {}; codes.forEach((c, i) => (ix[c] = i));
  const y = seq.map((s) => ix[s[2]]);
  const F = new Float32Array((T + 1) * N * M2_NF), C = new Int32Array((T + 1) * N);
  const last = new Int32Array(N).fill(-1), prev = new Int32Array(N).fill(-1), lastday = new Float64Array(N).fill(-9999);
  const P = new Float32Array(N * N), bySlot = {}, byW = {};
  let today = new Float32Array(N), curday = null, pos = 0;
  const dayNum = (f) => Math.floor(Date.UTC(+f.slice(0, 4), +f.slice(5, 7) - 1, +f.slice(8, 10)) / 86400000);
  const wd = (f) => (new Date(f + "T12:00:00Z").getUTCDay() + 6) % 7;
  for (let t = 0; t <= T; t++) {
    const f = t < T ? seq[t][0] : nextF, h = t < T ? seq[t][1] : nextH;
    if (t > 0) { for (let j = 0; j < N; j++) C[t * N + j] = C[(t - 1) * N + j]; C[t * N + y[t - 1]]++; }
    if (f !== curday) { curday = f; today = new Float32Array(N); pos = 0; }
    const d = dayNum(f), sl = new Float32Array(N), sw = new Float32Array(N);
    (bySlot[h] || []).slice(-60).forEach((u) => sl[y[u]]++); (byW[wd(f) + "|" + h] || []).slice(-20).forEach((u) => sw[y[u]]++);
    let rs = 0, pa = -1; if (t > 0) { pa = y[t - 1]; for (let j = 0; j < N; j++) rs += P[pa * N + j]; }
    for (let j = 0; j < N; j++) {
      const o = (t * N + j) * M2_NF;
      const g1 = last[j] >= 0 ? Math.min(400, t - last[j]) : 400, g2 = last[j] >= 0 && prev[j] >= 0 ? Math.min(400, last[j] - prev[j]) : 400;
      F[o] = Math.log1p(g1); F[o + 1] = Math.log1p(g2);
      let k = 2; for (const b of [0.3, 0.7, 1.0, 1.5, 2.2, 3.2]) F[o + k++] = g1 >= b * N ? 1 : 0;
      for (const w of [12, 48, 144, 600]) F[o + k++] = (C[t * N + j] - C[Math.max(0, t - w) * N + j]) / (w / N);
      F[o + 12] = today[j]; F[o + 13] = pos / 10; F[o + 14] = sl[j]; F[o + 15] = sw[j];
      F[o + 16] = Math.log1p(lastday[j] > -9000 ? Math.min(400, d - lastday[j]) : 400);
      F[o + 17] = pa >= 0 ? (P[pa * N + j] + 1) / (rs / N + 1) : 0;
      F[o + 18] = (C[t * N + j] / Math.max(1, t)) * N;
    }
    if (t < T) {
      const a = y[t]; if (t > 0) P[y[t - 1] * N + a]++;
      prev[a] = last[a]; last[a] = t; lastday[a] = d; today[a]++; pos++;
      (bySlot[h] = bySlot[h] || []).push(t); const kw = wd(f) + "|" + h; (byW[kw] = byW[kw] || []).push(t);
    }
  }
  return { F, N, T, y };
}
function m2Entrenar(Fo, lo, hi, C) {   // filas de los sorteos lo..hi-1 (todas las N por sorteo); regresión logística con L2 (Newton)
  const { F, N, y } = Fo, D = M2_NF + 1, n = (hi - lo) * N;
  const mu = new Float64Array(M2_NF), sd = new Float64Array(M2_NF);
  for (let r = 0; r < n; r++) { const o = (lo * N + r) * M2_NF; for (let k = 0; k < M2_NF; k++) mu[k] += F[o + k]; }
  for (let k = 0; k < M2_NF; k++) mu[k] /= n;
  for (let r = 0; r < n; r++) { const o = (lo * N + r) * M2_NF; for (let k = 0; k < M2_NF; k++) { const v = F[o + k] - mu[k]; sd[k] += v * v; } }
  for (let k = 0; k < M2_NF; k++) sd[k] = Math.sqrt(sd[k] / n) + 1e-6;
  const X = new Float32Array(n * D), Y = new Uint8Array(n);
  for (let r = 0; r < n; r++) { const o = (lo * N + r) * M2_NF; for (let k = 0; k < M2_NF; k++) X[r * D + k] = (F[o + k] - mu[k]) / sd[k]; X[r * D + M2_NF] = 1; Y[r] = (r % N) === y[lo + Math.floor(r / N)] ? 1 : 0; }
  const w = new Float64Array(D), lam = 1 / C;
  for (let it = 0; it < 12; it++) {
    const g = new Float64Array(D), H = new Float64Array(D * D);
    for (let r = 0; r < n; r++) {
      let z = 0; const b = r * D; for (let k = 0; k < D; k++) z += w[k] * X[b + k];
      const p = 1 / (1 + Math.exp(-z)), e = p - Y[r], s = p * (1 - p);
      for (let k = 0; k < D; k++) { const xk = X[b + k]; g[k] += e * xk; const sx = s * xk; for (let m = k; m < D; m++) H[k * D + m] += sx * X[b + m]; }
    }
    for (let k = 0; k < M2_NF; k++) { g[k] += lam * w[k]; H[k * D + k] += lam; }
    for (let k = 0; k < D; k++) for (let m = 0; m < k; m++) H[k * D + m] = H[m * D + k];
    const dw = m2Resolver(H, g, D); let mx = 0; for (let k = 0; k < D; k++) { w[k] -= dw[k]; mx = Math.max(mx, Math.abs(dw[k])); }
    if (mx < 1e-4) break;
  }
  return { w, mu, sd };
}
function m2Resolver(A, b, n) {   // Gauss con pivote
  const M = []; for (let i = 0; i < n; i++) { M.push(Array.from(A.subarray(i * n, i * n + n)).concat([b[i]])); }
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]];
    const v = M[c][c] || 1e-9; for (let r = c + 1; r < n; r++) { const f = M[r][c] / v; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } }
  const x = new Float64Array(n); for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let k = i + 1; k < n; k++) s -= M[i][k] * x[k]; x[i] = s / (M[i][i] || 1e-9); } return x;
}
function m2Probs(Fo, t, mod) {
  const { F, N } = Fo, out = new Float64Array(N), D = M2_NF;
  for (let j = 0; j < N; j++) { const o = (t * N + j) * M2_NF; let z = mod.w[D]; for (let k = 0; k < D; k++) z += mod.w[k] * (F[o + k] - mod.mu[k]) / mod.sd[k]; out[j] = 1 / (1 + Math.exp(-z)); }
  return out;
}
/* Corre todo: entrena con lo anterior a la fecha de inicio (y se reentrena cada 300 sorteos), anota si cada sorteo nuevo estaba entre los K primeros, y da la lista del próximo sorteo. */
function m2Correr(o) {   // o: { seq:[[f,h,cod],...], nextF, nextH, K, start }
  const seq = o.seq, K = o.K, T = seq.length, codes = [...new Set(seq.map((s) => s[2]))].sort();
  if (T < 1200) return { ok: false, motivo: "historial_corto", n: T };
  const Fo = m2Feats(seq, codes, o.nextF, o.nextH), N = codes.length;
  let t0 = seq.findIndex((s) => s[0] >= o.start); if (t0 < 0) t0 = T;
  let mod = null, hits = 0, n = 0, ult = [], ini = -1;
  const rank = (p) => [...p.keys()].sort((a, b) => p[b] - p[a]);
  for (let t = t0; t <= T; t++) {
    if (!mod || (t - t0) % 300 === 0) mod = m2Entrenar(Fo, Math.max(60, t - 3000), t, 0.3);
    if (t < T) { const r = rank(m2Probs(Fo, t, mod)), pos = r.indexOf(Fo.y[t]); n++; if (pos < K) hits++; ult.push([seq[t][0], seq[t][1], codes[Fo.y[t]], pos + 1]); }
    else { const p = m2Probs(Fo, T, mod), r = rank(p).slice(0, 12); return { ok: true, N, T, K, start: o.start, n, hits, azar: +(100 * K / N).toFixed(1), top: r.map((j) => [codes[j], +(p[j] * 100).toFixed(2)]), ult: ult.slice(-12) }; }
  }
}
module.exports = { m2Feats, m2Entrenar, m2Probs, m2Correr, M2_NF };
