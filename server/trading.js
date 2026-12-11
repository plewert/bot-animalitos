// 📈 Trading: señal de cruce de medias lento para BTC y ETH (solo avisos y simulación, no opera nada real).
// Trae las velas de 1 hora de varias fuentes públicas, una tras otra, porque algunas (como Binance) bloquean servidores de EE. UU.
const MON = {
  BTCUSDT: { n: "Bitcoin", r: 48, l: 400, cb: "BTC-USD", bs: "btcusd", cc: "BTC" },
  ETHUSDT: { n: "Ethereum", r: 100, l: 800, cb: "ETH-USD", bs: "ethusd", cc: "ETH" },
};
async function jf(url) {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (BotTrading)", "Accept": "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(new URL(url).host + " respondió " + r.status);
  return r.json();
}
const binance = (host) => async (s) => (await jf(host + "/api/v3/klines?symbol=" + s + "&interval=1h&limit=1000")).map((x) => [+x[0], +x[4], +x[6]]);
const FUENTES = [
  ["binance-vision", binance("https://data-api.binance.vision")],
  ["binance", binance("https://api.binance.com")],
  ["bitstamp", async (s) => (await jf("https://www.bitstamp.net/api/v2/ohlc/" + MON[s].bs + "/?step=3600&limit=1000")).data.ohlc.map((x) => [x.timestamp * 1000, +x.close, x.timestamp * 1000 + 3599999])],
  ["coinbase", async (s) => {
    const out = []; let fin = Math.floor(Date.now() / 3600000) * 3600;
    for (let p = 0; p < 4; p++) {
      const ini = fin - 300 * 3600;
      const d = await jf("https://api.exchange.coinbase.com/products/" + MON[s].cb + "/candles?granularity=3600&start=" + new Date(ini * 1000).toISOString() + "&end=" + new Date(fin * 1000).toISOString());
      d.forEach((x) => out.push([x[0] * 1000, +x[4], x[0] * 1000 + 3599999])); fin = ini;
    }
    return out.sort((a, b) => a[0] - b[0]);
  }],
  ["cryptocompare", async (s) => (await jf("https://min-api.cryptocompare.com/data/v2/histohour?fsym=" + MON[s].cc + "&tsym=USD&limit=1000")).Data.Data.map((x) => [x.time * 1000, +x.close, x.time * 1000 + 3599999])],
];
const sma = (c, n) => { let s = 0; for (let i = c.length - n; i < c.length; i++) s += c[i]; return s / n; };
let ULT_OK = null;
// devuelve { fuente, c (cierres de velas ya cerradas), T (hora de apertura) } o lanza error con el detalle de cada fuente
async function velas(sym, fuentes) {
  const lista = (fuentes || FUENTES).slice(); if (ULT_OK) lista.sort((a, b) => (a[0] === ULT_OK ? -1 : b[0] === ULT_OK ? 1 : 0));
  const errs = [];
  for (const [nombre, f] of lista) {
    try {
      const now = Date.now(), v = (await f(sym)).filter((x) => x[2] < now).sort((a, b) => a[0] - b[0]);
      if (v.length < MON[sym].l + 5) throw new Error("pocas velas (" + v.length + ")");
      ULT_OK = nombre; return { fuente: nombre, c: v.map((x) => x[1]), T: v.map((x) => x[0]) };
    } catch (e) { errs.push(nombre + ": " + (e.message || e)); }
  }
  throw new Error(errs.join(" | "));
}
const señal = (sym, c) => sma(c, MON[sym].r) > sma(c, MON[sym].l);
// compara con la señal guardada y arma el aviso (o null si no cambió)
function evento(sym, alza, px, antes) {
  const M = MON[sym], f = (x) => x.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (antes == null || antes === alza) return null;
  return alza
    ? { sym, titulo: "🟢 " + M.n + ": señal de COMPRA", texto: "Precio " + f(px) + ". La media " + M.r + "h subió sobre la media " + M.l + "h.\n📈 Si tienes un corto abierto: ciérralo." }
    : { sym, titulo: "🔴 " + M.n + ": señal de VENTA", texto: "Precio " + f(px) + ". La media " + M.r + "h bajó de la media " + M.l + "h.\nSi tienes " + M.n + " comprado: vender.\n📉 Si operas en corto: abrir corto." };
}
function juntar(evs) {
  if (!evs.length) return null;
  if (evs.length === 1) return { titulo: evs[0].titulo, texto: evs[0].texto };
  return { titulo: "📈 Trading: " + evs.length + " señales nuevas", texto: evs.map((e) => e.titulo + "\n" + e.texto).join("\n\n") };
}
// revisa todas las monedas. prev = { BTCUSDT: {alza,px,t}, ... } guardado antes. Devuelve { sig, aviso, fuentes, errores }
async function revisar(prev, fuentes) {
  const sig = Object.assign({}, prev || {}), evs = [], fu = {}, er = {};
  for (const sym of Object.keys(MON)) {
    try {
      const v = await velas(sym, fuentes), px = v.c[v.c.length - 1], alza = señal(sym, v.c); fu[sym] = v.fuente;
      const e = evento(sym, alza, px, prev && prev[sym] ? prev[sym].alza : null); if (e) evs.push(e);
      sig[sym] = { alza, px, t: v.T[v.T.length - 1], fuente: v.fuente };
    } catch (e) { er[sym] = String(e.message || e); }
  }
  return { sig, aviso: juntar(evs), fuentes: fu, errores: er };
}
// prueba cada fuente por separado (para saber cuáles funcionan desde el servidor)
async function diagnostico() {
  const out = [];
  for (const [nombre, f] of FUENTES) {
    const t0 = Date.now();
    try { const v = await f("BTCUSDT"); out.push({ fuente: nombre, ok: v.length >= MON.BTCUSDT.l + 5, velas: v.length, ms: Date.now() - t0 }); }
    catch (e) { out.push({ fuente: nombre, ok: false, error: String(e.message || e), ms: Date.now() - t0 }); }
  }
  return out;
}
module.exports = { MON, FUENTES, velas, señal, evento, juntar, revisar, diagnostico, sma };
