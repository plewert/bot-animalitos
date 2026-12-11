'use strict';
/* Señal de trading ETH/USDT (velas de 1 hora) — sin dependencias, sirve en Node y en el navegador.
 *
 * Reglas (probadas con 2018-2023, ver README-trading.md):
 *  - Tendencia: media móvil rápida (50h) vs lenta (400h) del cierre.
 *  - COMPRA: rápida > lenta.
 *  - CORTO selectivo (solo en modo 'compra+corto'): rápida < lenta  Y  cierre < lenta  Y  la lenta bajó respecto a hace 240 h.
 *  - SALIDA DE SEGURIDAD (trailing): se sale si el precio cae 10 % desde el máximo alcanzado tras entrar
 *    (en corto: sube 10 % desde el mínimo). Tras una salida por stop NO se vuelve a entrar hasta que la señal
 *    cambie y se reinicie (evita entrar y salir sin parar).
 *  - Comisión simulada: 0,1 % cada vez que se abre o cierra una posición.
 * La señal de la vela t se ejecuta al cierre de t (la vela cerrada, nunca la que está en curso).
 *
 * velas: [{t, o, h, l, c}] ordenadas, SOLO velas cerradas. Hacen falta al menos ~700 (mejor 1000+).
 */
const CFG = { rapida: 50, lenta: 400, pendiente: 240, stop: 0.10, comision: 0.001 };

function sma(x, k) { const o = new Array(x.length).fill(NaN); let s = 0; for (let i = 0; i < x.length; i++) { s += x[i]; if (i >= k) s -= x[i - k]; if (i >= k - 1) o[i] = s / k; } return o; }

function deseada(i, A, B, C, modo, cfg) {
  if (Number.isNaN(B[i])) return 0;
  if (A[i] > B[i]) return 1;
  if (modo === 'compra+corto' && i >= cfg.pendiente && !Number.isNaN(B[i - cfg.pendiente]) && A[i] < B[i] && C[i] < B[i] && B[i] < B[i - cfg.pendiente]) return -1;
  return 0;
}

/** Recorre todas las velas y devuelve la simulación completa y el estado actual. modo: 'compra' | 'compra+corto' */
function simular(velas, modo, opc) {
  const cfg = Object.assign({}, CFG, opc || {}), n = velas.length;
  const C = velas.map((v) => v.c), A = sma(C, cfg.rapida), B = sma(C, cfg.lenta);
  const retornos = new Array(n).fill(0), operaciones = [], eventos = [];
  let pos = 0, entrada = 0, ext = 0, bloq = 0, abierta = null;
  const cerrar = (i, precio, motivo) => { if (!abierta) return; const r = abierta.lado * (precio / abierta.entrada - 1); operaciones.push({ lado: abierta.lado === 1 ? 'compra' : 'corto', tIn: abierta.t, pIn: abierta.entrada, tOut: velas[i].t, pOut: precio, rend: r - 2 * cfg.comision, motivo }); eventos.push({ i, t: velas[i].t, tipo: 'salida', lado: abierta.lado, precio, motivo }); abierta = null; };
  for (let i = 1; i < n; i++) {
    let tgt = deseada(i - 1, A, B, C, modo, cfg);
    if (bloq && (tgt !== bloq)) bloq = 0;
    if (bloq) tgt = 0;
    let costo = 0;
    if (tgt !== pos) {
      if (pos !== 0) { costo += cfg.comision; cerrar(i - 1, C[i - 1], 'cambio de señal'); }
      if (tgt !== 0) { costo += cfg.comision; entrada = ext = C[i - 1]; abierta = { lado: tgt, entrada, t: velas[i - 1].t }; eventos.push({ i: i - 1, t: velas[i - 1].t, tipo: 'entrada', lado: tgt, precio: entrada }); }
      pos = tgt;
    }
    if (pos === 0) { retornos[i] = -costo; continue; }
    const nivel = pos === 1 ? ext * (1 - cfg.stop) : ext * (1 + cfg.stop);
    const toca = pos === 1 ? velas[i].l <= nivel : velas[i].h >= nivel;
    if (toca) { retornos[i] = pos * (nivel / C[i - 1] - 1) - costo - cfg.comision; cerrar(i, nivel, 'salida de seguridad'); bloq = pos; pos = 0; continue; }
    ext = pos === 1 ? Math.max(ext, velas[i].h) : Math.min(ext, velas[i].l);
    retornos[i] = pos * (C[i] / C[i - 1] - 1) - costo;
  }
  // señal para la PRÓXIMA vela (lo que el bot debe avisar ahora)
  let proxima = deseada(n - 1, A, B, C, modo, cfg); if (bloq && proxima === bloq) proxima = 0; else if (bloq && proxima !== bloq) bloq = 0;
  const nivelStop = pos === 0 ? null : pos === 1 ? ext * (1 - cfg.stop) : ext * (1 + cfg.stop);
  let eq = 1, pico = 1, caida = 0; const curva = retornos.map((r) => { eq *= 1 + r; pico = Math.max(pico, eq); caida = Math.min(caida, eq / pico - 1); return eq; });
  return { modo, posicion: pos === 1 ? 'compra' : pos === -1 ? 'corto' : 'fuera', proxima: proxima === 1 ? 'compra' : proxima === -1 ? 'corto' : 'fuera', entrada: pos ? entrada : null, nivelStop, extremo: pos ? ext : null, retorno: eq - 1, peorCaida: caida, curva, operaciones, eventos, cfg };
}

/** Atajo: señal actual para avisar (Telegram/pantalla). Devuelve también el cambio respecto a la señal anterior de `ultima`. */
function senalActual(velas, modo, ultima) {
  const s = simular(velas, modo); const cambio = ultima !== undefined && ultima !== s.posicion;
  return { modo, estado: s.posicion, nivelStop: s.nivelStop, entrada: s.entrada, precio: velas[velas.length - 1].c, vela: velas[velas.length - 1].t, cambio, ultimaSalida: s.eventos.length ? s.eventos[s.eventos.length - 1] : null };
}
const api = { CFG, simular, senalActual };
if (typeof module !== 'undefined') module.exports = api; else window.SenalTrading = api;
