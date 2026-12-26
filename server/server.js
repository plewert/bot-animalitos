// Servidor de resultados para el Bot de animalitos.
// No necesita librerías: solo Node 18 o más nuevo (Render lo trae).
// Lee las páginas de lotoven.com y entrega los datos al bot en formato JSON.

const http = require("http");
const crypto = require("crypto");
const zlib = require("zlib");

// ===================== CONFIGURACIÓN =====================
// Enlaces de cada lotería. "estadisticas" = tabla de última fecha / días sin salir.
// "resultados" = página de resultados; el servidor le agrega la fecha de hoy (…/resultados/2026-11-15/).
// Si un enlace está vacío (""), esa parte se apaga.
const FUENTES = {
  activo: {
    nombre: "Lotto Activo",
    estadisticas: "https://lotoven.com/animalito/lottoactivo/estadisticas/",
    resultados: "https://lotoven.com/animalito/lottoactivo/resultados/",
    respaldo: "https://loteriadehoy.com/animalito/lottoactivo/resultados/",
  },
  granjita: {
    nombre: "La Granjita",
    estadisticas: "https://lotoven.com/animalito/lagranjita/estadisticas/",
    resultados: "https://lotoven.com/animalito/lagranjita/resultados/",
    respaldo: "https://loteriadehoy.com/animalito/lagranjita/resultados/",
  },
  guacharo: {
    nombre: "Guácharo",
    estadisticas: "https://lotoven.com/animalito/guacharoactivo/estadisticas/",
    resultados: "https://lotoven.com/animalito/guacharoactivo/resultados/",
    respaldo: "https://loteriadehoy.com/animalito/guacharoactivo/resultados/",
  },
  chaima: {
    nombre: "Loto Chaima",
    estadisticas: "https://lotoven.com/animalito/lotochaima/estadisticas/",
    resultados: "https://lotoven.com/animalito/lotochaima/resultados/",
    respaldo: "https://loteriadehoy.com/animalito/lotochaima/resultados/",
  },
  selva: {
    nombre: "Selva Plus",
    estadisticas: "https://lotoven.com/animalito/selvaplus/estadisticas/",
    resultados: "https://lotoven.com/animalito/selvaplus/resultados/",
    respaldo: "https://loteriadehoy.com/animalito/selvaplus/resultados/",
  },
  monje: {
    nombre: "Monje Millonario",   // Lotto Activo 2: 77 animales (como Guácharo, pero el 75 es Patronus); sorteos a los :05
    estadisticas: "https://lotoven.com/animalito/lottoactivo2(monjemillonario)/estadisticas/",
    resultados: "https://lotoven.com/animalito/lottoactivo2(monjemillonario)/resultados/",
    desde: "2026-08-01",          // antes no existía: no se buscan días más viejos
  },
  ruleta: {
    nombre: "Ruleta Activa",      // 38 animales como Lotto Activo; 11 sorteos de 9 a. m. a 7 p. m.
    estadisticas: "https://lotoven.com/animalito/ruletaactiva/estadisticas/",
    resultados: "https://lotoven.com/animalito/ruletaactiva/resultados/",
  },
  mega: {
    nombre: "Mega Animal",         // 14-dic-2026: 38 animales como Lotto Activo; sorteos cada hora desde las 9 a. m. (lotoven: Mega Animal 40)
    estadisticas: "https://lotoven.com/animalito/megaanimal40/estadisticas/",
    resultados: "https://lotoven.com/animalito/megaanimal40/resultados/",
    respaldo: "https://loteriadehoy.com/animalito/megaanimal40/resultados/",   // 15-dic-2026: lotoven se atrasa con Mega Animal (ver respaldoMega)
  },
  granjamil: {
    nombre: "Granja Millonaria",   // 20-dic-2026: 38 animales numerados del 1 al 38; 10 sorteos (9 a 1 p. m. y 4 a 8 p. m.). Lotoven no la tiene: hoy se lee de tuazar / animalitoshoy (ver datosSoloAlt)
    solo: "alt",
    histUrl: "https://resultadosvenezuela.com/lottery/granja-millonaria?date",   // historial: una página por día (?date=AAAA-MM-DD)
    desde: "2025-01-01",
  },
  guacharito: {
    nombre: "El Guacharito Millonario",   // 20-dic: 101 animales (0, 00 y del 01 al 99), 12 sorteos al día a las :30 (8:30 a. m. a 7:30 p. m.)
    estadisticas: "https://lotoven.com/animalito/elguacharitomillonario/estadisticas/",
    resultados: "https://lotoven.com/animalito/elguacharitomillonario/resultados/",
    respaldo: "https://loteriadehoy.com/animalito/elguacharitomillonario/resultados/",
    desde: "2024-06-01",
  },
  inter: {
    nombre: "Lotto Internacional",
    estadisticas: "https://lotoven.com/animalito/lottoactivordint/estadisticas/",
    resultados: "https://lotoven.com/animalito/lottoactivordint/resultados/",
    respaldo: "https://loteriadehoy.com/animalito/lottoactivordint/resultados/",
  },
};
const MINUTOS_CACHE = 5;           // cada cuánto se vuelve a leer la página como máximo
const ZONA = "America/Caracas";     // hora de Venezuela
// =========================================================

const MAX_NUM = { activo: 36, granjita: 36, guacharo: 75, chaima: 55, inter: 36, selva: 99, guacharito: 99, monje: 75, ruleta: 36, mega: 36, granjamil: 38 };   // Granja Millonaria: animales del 1 al 38 (sin 0 ni 00)
const cache = new Map();
// 26-dic: cuando una respuesta no se lee (error, 404), Node se queda con su cuerpo en memoria; esto lo suelta
// 26-dic: cada 5 minutos guarda cuánta memoria usa el servidor (las últimas 24 horas), para ver cuándo sube
const MEMH = [];
setInterval(() => { try { const m = process.memoryUsage(); MEMH.push({ h: horaVE(), rss: +(m.rss / 1048576).toFixed(0), heap: +(m.heapUsed / 1048576).toFixed(0), ext: +(m.external / 1048576).toFixed(0) }); if (MEMH.length > 288) MEMH.shift(); } catch (_) {} }, 300000).unref();
const soltar = (r) => { try { if (r && r.body && !r.bodyUsed) r.body.cancel().catch(() => {}); } catch (_) {} };

/* 16-dic-2026: los formateadores de fecha se crean UNA vez (antes se creaba uno nuevo en cada llamada; leer 8 años de historial los creaba por miles y engordaba la memoria) */
const FMT_HORA = new Intl.DateTimeFormat("en-GB", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hour12: false });
const FMT_HOY = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" });
const FMT_HMS = new Intl.DateTimeFormat("en-GB", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const hmsVE = (t) => FMT_HMS.format(new Date(t)).replace(/^24/, "00");
function horaVE() {
  const p = FMT_HORA.format(new Date());
  return p.replace(/^24/, "00"); // HH:MM
}
function hoyVE() {
  const p = FMT_HOY.format(new Date());
  return p; // YYYY-MM-DD
}

const NAVEGADOR = { "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36", "Accept": "text/html,application/xhtml+xml", "Accept-Language": "es-VE,es;q=0.9" };
// 18-dic-2026: en los primeros 14 minutos de cada hora (cuando salen los sorteos) las páginas de resultados se leen cada 1 minuto en vez de cada 5
function minCacheAhora(fresco) { if (!fresco) return MINUTOS_CACHE; const [h, m] = horaVE().split(":").map(Number); return h >= 8 && h <= 20 && m <= 14 ? 1 : MINUTOS_CACHE; }
async function leer(url, comoNavegador, fresco) {
  const c = cache.get(url);
  if (c && Date.now() - c.t < minCacheAhora(fresco) * 60000) return c.html;
  const r = await fetch(url, {
    headers: comoNavegador ? NAVEGADOR : { "User-Agent": "Mozilla/5.0 (BotAnimalitos)", "Accept": "text/html" },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) { soltar(r); throw new Error("La página respondió " + r.status); }
  const html = await r.text();
  cache.set(url, { t: Date.now(), html });
  return html;
}

// Convierte el HTML en texto plano, una celda/bloque por línea.
function aTexto(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, " $1 ")
    .replace(/<\/(td|th|tr|li|p|div|h\d|span|a)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/[ \t]+/g, " ")
    .split("\n").map(s => s.trim()).filter(Boolean).join("\n");
}

function normNum(t, max) {
  if (t === "00") return "00";
  const n = parseInt(t, 10);
  if (isNaN(n) || n > max) return null;
  return n === 0 ? "0" : String(n).padStart(2, "0");
}

// Tabla de estadísticas: "3 Ciempies  2026-10-25  20"
function parseEstadisticas(html, lot) {
  const txt = aTexto(html).replace(/\n/g, " ");
  const re = /(?:^|\s)(00|\d{1,2})\s+([A-Za-zÁÉÍÓÚÑÜáéíóúñü][A-Za-zÁÉÍÓÚÑÜáéíóúñü ]{1,20}?)\s+(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,4}))?/g;
  const out = {};
  let m;
  while ((m = re.exec(txt))) {
    const n = normNum(m[1], MAX_NUM[lot]);
    if (n && !out[n]) out[n] = { fecha: m[3], dias: m[4] ? +m[4] : null, nombre: m[2].trim() };
  }
  return out;
}

// Resultados del día: busca horas (9:00 AM, 09:00 a. m., 13:00) y el animal más cercano.
function hora24(h) {
  const m = h.toLowerCase().replace(/\s|\./g, "").match(/^(\d{1,2}):(\d{2})(am|pm)?$/);
  if (!m) return null;
  let hh = +m[1];
  if (m[3] === "pm" && hh < 12) hh += 12;
  if (m[3] === "am" && hh === 12) hh = 0;
  if (hh > 23) return null;
  return String(hh).padStart(2, "0") + ":" + m[2];
}
function parseResultados(html, lot) {
  const txt = aTexto(html).replace(/\n/g, "  ");
  const horas = [];
  const reH = /\b(\d{1,2}:\d{2}\s*(?:[ap]\.?\s?m\.?)?)/gi;
  let m;
  while ((m = reH.exec(txt))) { const h = hora24(m[1]); if (h) horas.push({ i: m.index, fin: m.index + m[0].length, h }); }
  const reA = /(?:^|[\s\-–:(])(00|\d{1,2})\s*[-–]?\s*([A-Za-zÁÉÍÓÚÑÜáéíóúñü]{3,}(?:\s[A-Za-zÁÉÍÓÚÑÜáéíóúñü]{3,})?)/g;
  const anim = [];
  while ((m = reA.exec(txt))) {
    const n = normNum(m[1], MAX_NUM[lot]);
    if (n) anim.push({ i: m.index, n, nombre: m[2] });
  }
  // Quitar "animales" que en realidad son parte de una hora (ej. "00 AM")
  const enHora = (i) => horas.some(h => i >= h.i - 1 && i < h.fin);
  const A2 = anim.filter(a => !enHora(a.i));
  // Mezclar horas y animales en el orden en que aparecen y ver cuál va primero:
  // "09:00 AM  27 Perro" (hora antes) o "27 Perro  09:00 AM" (animal antes).
  const fila = [...horas.map(h => ({ t: "H", i: h.i, h })), ...A2.map(a => ({ t: "A", i: a.i, a }))].sort((x, y) => x.i - y.i);
  let ha = 0, ah = 0;
  for (let k = 0; k + 1 < fila.length; k++) {
    if (fila[k].t === "H" && fila[k + 1].t === "A") ha++;
    if (fila[k].t === "A" && fila[k + 1].t === "H") ah++;
  }
  const animalAntes = ah > ha;
  const porHora = new Map();
  for (let k = 0; k < fila.length; k++) {
    if (fila[k].t !== "H") continue;
    const vecino = animalAntes ? fila[k - 1] : fila[k + 1];
    if (!vecino || vecino.t !== "A") continue;
    const h = fila[k].h, a = vecino.a;
    if (Math.abs(a.i - h.i) > 160) continue;
    if (!porHora.has(h.h)) porHora.set(h.h, { hora: h.h, num: a.n, nombre: a.nombre });
  }
  return [...porHora.values()].sort((a, b) => a.hora.localeCompare(b.hora));
}

function enviar(res, code, obj, tipo) {
  const cuerpo = typeof obj === "string" ? obj : JSON.stringify(obj);
  const h = {
    "Content-Type": tipo || "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, X-Clave",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Cache-Control": "no-store",
    "Vary": "Accept-Encoding",
  };
  // 📦 comprimido (gzip): las respuestas grandes, como el historial, pesan mucho menos
  let ae = ""; try { ae = String((res.req && res.req.headers["accept-encoding"]) || ""); } catch (e) {}
  if (cuerpo.length > 1024 && /\bgzip\b/.test(ae)) {
    try { const z = zlib.gzipSync(cuerpo); h["Content-Encoding"] = "gzip"; res.writeHead(code, h); return res.end(z); } catch (e) {}
  }
  res.writeHead(code, h);
  res.end(cuerpo);
}

// ⏱️ 18-dic-2026: anota a qué hora vio el servidor cada resultado en cada página (para medir cuál publica primero). Ver /api/tiempos
const RELOJ = new Map();
function anotarVisto(lot, r) {
  try {
    if (!r || !r.datos || !r.datos.length) return;
    const f = r.fuente || "lotoven", dia = hoyVE(), t = Date.now(), minAhora = aMin(horaVE());
    for (const x of r.datos) {
      if (aMin(x.hora) < minAhora - 70) continue;   // solo los recientes (si el servidor se reinicia, no marca los viejos como nuevos)
      const k = lot + "|" + dia + "|" + x.hora; let o = RELOJ.get(k); if (!o) { o = {}; RELOJ.set(k, o); }
      if (!o[f]) o[f] = t;
    }
    if (RELOJ.size > 3000) { const ks = [...RELOJ.keys()]; for (const k of ks.slice(0, ks.length - 2000)) RELOJ.delete(k); }
  } catch (e) {}
}
// ¿Estamos en los primeros 14 minutos de una hora y todavía falta el sorteo de esta hora? Entonces también se mira el respaldo
function esperandoSorteo(principal) {
  const [h, m] = horaVE().split(":").map(Number); if (h < 8 || h > 20 || m > 14) return false;
  const hh = String(h).padStart(2, "0") + ":00";
  return !(principal && principal.datos && principal.datos.some((x) => x.hora === hh));
}
async function datos(lot, que) {
  if (FUENTES[lot] && FUENTES[lot].solo === "alt") return que === "resultados" ? datosSoloAlt(lot) : { lot, que, activo: false, mensaje: "Sin estadísticas: se arman con el historial guardado" };
  if (que !== "resultados" || !FUENTES[lot] || !FUENTES[lot].respaldo) return datosLotoven(lot, que);
  let principal = null, err = null;
  try { principal = await datosLotoven(lot, que); } catch (e) { err = e; }
  anotarVisto(lot, principal);
  if (principal && !atrasado(principal) && !esperandoSorteo(principal)) return principal;
  let resp = null;
  try { resp = await datosRespaldo(lot, principal); } catch (e) {}
  if (resp && resp.total > 0 && !contradice(resp, principal)) anotarVisto(lot, resp);
  if (resp && resp.total > (principal ? principal.total : 0) && !contradice(resp, principal)) return resp;
  if (principal) return principal;
  throw err || new Error("Sin resultados");
}
async function datosLotoven(lot, que) {
  const f = FUENTES[lot];
  if (!f) throw new Error("Lotería desconocida");
  let url = f[que];
  if (!url) return { lot, que, activo: false, mensaje: "Sin enlace configurado" };
  if (que === "resultados" && /\/resultados\/?$/.test(url)) url = url.replace(/\/?$/, "/") + hoyVE() + "/";
  let html;
  try { html = await leer(url, false, que === "resultados"); }
  catch (e) {
    // La página del día todavía no existe (nadie ha jugado hoy): no es un error.
    if (que === "resultados" && /404/.test(String(e.message))) return { lot, que, activo: true, hoy: hoyVE(), total: 0, datos: [], mensaje: "Todavía no hay sorteos hoy" };
    throw e;
  }
  if (que === "estadisticas") {
    const d = parseEstadisticas(html, lot);
    return { lot, que, activo: true, hoy: hoyVE(), total: Object.keys(d).length, datos: d };
  }
  return resultadosDeHtml(html, lot);
}
// Lee el HTML de resultados y quita lo que sea de ayer
var CHAIMA_SOLO_EN_PUNTO = true;
function resultadosDeHtml(html, lot, fuente) {
  let r = parseResultados(html, lot);
  /* 🐙 22-dic-2026 · Loto Chaima: solo hay 12 sorteos, en punto, de 8:00 a. m. a 7:00 p. m. La página de resultados trae además filas con horas
     raras (7:14, 7:37, 8:21…, casi todas "0 Delfín") que se guardaban como sorteos. Aquí se descartan. Para quitar el filtro: CHAIMA_SOLO_EN_PUNTO=false */
  if (lot === "chaima" && CHAIMA_SOLO_EN_PUNTO) r = r.filter((x) => /^(0[89]|1[0-9]):00$/.test(x.hora) && x.hora <= "19:00");
  // Si la página todavía muestra sorteos con hora posterior a la hora actual,
  // son de AYER (pasa después de medianoche): no se entregan como de hoy.
  const ahora = horaVE();
  const margen = (h) => { const [a, b] = h.split(":").map(Number); return a * 60 + b; };
  if (r.length && r.some(x => margen(x.hora) > margen(ahora) + 20)) {
    return { lot, que: "resultados", activo: true, hoy: hoyVE(), total: 0, datos: [], fuente: fuente || "lotoven", mensaje: "La página aún muestra los sorteos de ayer" };
  }
  return { lot, que: "resultados", activo: true, hoy: hoyVE(), total: r.length, datos: r, fuente: fuente || "lotoven" };
}
// 🛟 Respaldos (solo resultados del día): 1) elgrandatero.com.ve (una página con todas)  2) loteriadehoy.com
const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const sinAcento = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
function esDeOtroDia(txt) {
  const [y, mo, d] = hoyVE().split("-").map(Number), t = sinAcento(txt);
  const f1 = [...t.matchAll(/(\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre) de (\d{4})/g)].map((m) => [+m[1], MESES.indexOf(m[2]) + 1, +m[3]]);
  const f2 = [...t.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)].map((m) => [+m[1], +m[2], +m[3]]);
  const fs = [...f1, ...f2]; if (!fs.length) return false;
  return !fs.some(([dd, mm, yy]) => dd === d && mm === mo && yy === y);
}
const GD_URL = "https://elgrandatero.com.ve/resultados-de-animalitos";
const GD_NOM = { activo: "loto activo", granjita: "la granjita", guacharo: "guacharo activo", chaima: "loto chaima", selva: "selva plus", inter: "loto activo internacional" };
const GD_OTRAS = ["guacharito millonario", "granja millonaria", "el granjazo", "chance animal a", "chance animal b", "chance b", "jungla millonaria", "monje millonario", "la ricachona", "centena animalitos", "centena plus", "bestia activa", "mega animal 40", "loto rey", "lotto rey", "prioritarias", "otras loterias"];
const GD_TODAS = [...Object.values(GD_NOM), ...GD_OTRAS];
const titulo = (linea) => { const t = sinAcento(linea).replace(/^resultados (de )?/, "").replace(/[:#*]/g, "").trim(); return GD_TODAS.includes(t) ? t : null; };
async function respaldoGD(lot) {
  const nom = GD_NOM[lot]; if (!nom) throw new Error("Sin respaldo");
  const html = await leer(GD_URL, true, true), lineas = aTexto(html).split("\n");
  if (esDeOtroDia(lineas.slice(0, 80).join(" "))) return { lot, que: "resultados", activo: true, hoy: hoyVE(), total: 0, datos: [], fuente: "elgrandatero", mensaje: "Muestra otro día" };
  let mejor = null;
  for (let i = 0; i < lineas.length; i++) {
    if (titulo(lineas[i]) !== nom) continue;
    let j = i + 1; while (j < lineas.length && !titulo(lineas[j])) j++;
    const r = resultadosDeHtml(lineas.slice(i + 1, j).join("\n"), lot, "elgrandatero");
    if (!mejor || r.total > mejor.total) mejor = r;
  }
  return mejor || { lot, que: "resultados", activo: true, hoy: hoyVE(), total: 0, datos: [], fuente: "elgrandatero", mensaje: "No encontré la lotería en la página" };
}
async function respaldoLDH(lot) {
  const f = FUENTES[lot]; if (!f || !f.respaldo) throw new Error("Sin respaldo");
  const html = await leer(f.respaldo, true, true);
  if (esDeOtroDia(aTexto(html))) return { lot, que: "resultados", activo: true, hoy: hoyVE(), total: 0, datos: [], fuente: "loteriadehoy", mensaje: "Muestra otro día" };
  return resultadosDeHtml(html, lot, "loteriadehoy");
}
// 🛟 15-dic-2026 · Mega Animal: lotoven se queda atrás (hoy solo hasta las 12:00 mientras otras páginas ya tenían las 4:00 p. m.).
// Se leen otras páginas donde Mega Animal 40 es una sección y se toma la que traiga más sorteos de hoy.
const MEGA_ALT = [
  { fuente: "tuazar", url: "https://resultados.tuazar.com/loteria/animalitos/resultados/" },
  { fuente: "animalitoshoy", url: "https://animalitoshoy.com/" },
  { fuente: "tuanimalitohoy", url: "https://tuanimalitohoy.com/" },
];
const INI_ALT = { mega: /^(resultados )?(de )?mega animal( 40)?( hoy)?$/, granjamil: /^(resultados )?(de )?granja millonaria( - animalitos)?( hoy)?$/ };
const OTROS_ALT = ["lotto activo", "la granjita", "selva plus", "guacharo activo", "guacharito millonario", "el guacharito millonario", "lotto rey", "chance con animalitos", "chance con animalitos a", "chance con animalitos b", "ruleta activa", "granja millonaria", "granja millonaria - animalitos", "granja millonaria - granjazo", "el granjazo", "lotto chaima", "lotto activo internacional", "la ricachona", "loto activo", "loto chaima", "monje millonario", "lotto activo rd internacional", "tropi gana", "lotto gato", "triple popular", "gatazo", "el arrejuntao", "ruleta royal", "animalitos del oriente - fieras", "animalitos del oriente - bichitos", "animalitos del oriente - mascotas", "mega animal 40", "mega animal"];
function seccionDe(html, lot) {
  const ini = INI_ALT[lot]; if (!ini) return null;
  const lineas = aTexto(html).split("\n"), norm = (l) => sinAcento(l).replace(/[:#*]/g, "").trim(), esIni = (l) => ini.test(norm(l));
  const esOtro = (l) => { const t0 = norm(l).replace(/ hoy$/, ""), t = titulo(t0) || (OTROS_ALT.includes(t0) ? t0 : null); return !!t && !ini.test(t0) && !ini.test(norm(l)); };   // 20-dic: animalitoshoy titula "La Ricachona hoy": se reconoce para no mezclar sus sorteos
  let mejor = null;
  for (let i = 0; i < lineas.length; i++) {
    if (!esIni(lineas[i])) continue;
    let j = i + 1; while (j < lineas.length && !esIni(lineas[j]) && !esOtro(lineas[j]) && j - i < 120) j++;
    const trozo = lineas.slice(i + 1, j).join("\n");
    const nh = (trozo.match(/\d{1,2}:\d{2}/g) || []).length;   // el menú de la página también nombra la lotería (sin horas): se elige la sección con más horas
    if (!mejor || nh > mejor.nh || (nh === mejor.nh && trozo.length > mejor.t.length)) mejor = { t: trozo, nh };
  }
  return mejor ? mejor.t : null;
}
const seccionMega = (html) => seccionDe(html, "mega");
// 20-dic-2026 · Granja Millonaria (y cualquier lotería que lotoven no tenga): solo se lee de las páginas alternativas
async function datosSoloAlt(lot) {
  let mejor = null;
  for (const f of MEGA_ALT) {
    try {
      const html = await leer(f.url, true, true);
      if (esDeOtroDia(aTexto(html).split("\n").slice(0, 400).join(" "))) continue;
      const sec = seccionDe(html, lot); if (!sec) continue;
      const r = resultadosDeHtml(sec, lot, f.fuente);
      if (r.total > 0) anotarVisto(lot, r);
      if (r.total > 0 && (!mejor || (r.total > mejor.total && !contradice(r, mejor)))) mejor = r;
    } catch (e) {}
  }
  return mejor || { lot, que: "resultados", activo: true, hoy: hoyVE(), total: 0, datos: [], mensaje: "Todavía no hay sorteos hoy" };
}
async function respaldoMega(lot, principal) {
  if (lot !== "mega") throw new Error("Sin respaldo");
  let mejor = null, err = null;
  for (const f of MEGA_ALT) {
    try {
      const html = await leer(f.url, true, true);
      if (esDeOtroDia(aTexto(html).split("\n").slice(0, 400).join(" "))) continue;
      const sec = seccionMega(html); if (!sec) continue;
      const r = resultadosDeHtml(sec, lot, f.fuente);
      if (r.total > 0 && !contradice(r, principal) && (!mejor || r.total > mejor.total)) mejor = r;
    } catch (e) { err = e; }
  }
  if (mejor) return mejor; throw err || new Error("Sin respaldo");
}
// ¿El respaldo contradice a la fuente principal en alguna hora que tienen las dos? Entonces no se confía en él.
const contradice = (a, b) => { if (!a || !b || !a.datos || !b.datos) return false; const m = new Map(b.datos.map((x) => [x.hora, x.num])); return a.datos.some((x) => m.has(x.hora) && m.get(x.hora) !== x.num); };
async function datosRespaldo(lot, principal) {
  let mejor = null, err = null;
  for (const fn of [respaldoMega, respaldoGD, respaldoLDH]) {
    try { const r = await fn(lot, principal); if (r.total > 0) return r; mejor = mejor || r; } catch (e) { err = e; }
  }
  if (mejor) return mejor; throw err || new Error("Sin respaldo");
}
const aMin = (h) => { const [a, b] = String(h).split(":").map(Number); return a * 60 + b; };
// ¿Lotoven está atrasada? (en horario de sorteos, su último resultado tiene más de 70 minutos)
function atrasado(r) {
  const ah = aMin(horaVE()); if (ah < aMin("08:40")) return false;
  if (!r || !r.datos || !r.datos.length) return true;   // 19-dic: sin resultados hoy => buscar respaldo a cualquier hora (antes, pasadas las 8:45 pm ya no lo intentaba)
  if (ah > aMin("20:45")) return aMin(r.datos[r.datos.length - 1].hora) < aMin("20:00") && r.datos.length < 12;   // de noche: si le falta el último sorteo, también

  return ah - aMin(r.datos[r.datos.length - 1].hora) > 70;
}


// ===================== CÓDIGOS (un dispositivo por código) =====================
// Guarda en Upstash Redis qué dispositivo usa cada código y desde cuándo.
// Variables en Render (Environment): UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, ADMIN_CLAVE
const DIAS = 7, DIAS_OK = [2, 4, 7, 14, 30], ACTIVAR_ANTES = "2026-12-31";
const CODIGOS = new Set(["14gat7m66cu", "rqrxoytdtf", "gm6i7ht7jp", "10o6ajpujw1", "125d1selcsh", "1nhjhao2hs1", "26pm5tofx3f", "y6p8qnr1af", "359pq4oy10", "jkm9c38d1w", "2cq7u9phnu2", "xsdrqx0swc", "1lah7i3pm7z", "2e5t20hp67o", "22dgpgvjygj", "14q10rmpqh6", "wr6xje4hbc", "2c7qwhaaz1s", "1wnb7igg6sv", "1mhsyzq5p4q", "1vs14asr7bh", "1ixjk7vo6bl", "18p6v9zzgka", "9jx8t7y9vr", "y6st0galuf", "162t9pohu2o", "26ls882ju64", "15008dtai3o", "3fefjgqa8i", "284hxm9stst", "ch89qxhdt0", "1bux781n9t4", "8adt2athro", "ytkzv3dp1e", "1220dtxx3fo", "20sdcq9qcfz", "1zpjzzptch6", "1idnagh9jkr", "2aakjoogwb5", "14yfu80lndw", "u7j3kpla0f", "15m2m3n7vkd", "23k1fxgiy62", "1olnoes7tly", "16y3fhvnien", "hcgarkck4y", "26ppazi62z9", "13b2k5vcwrb", "27avjvk8h80", "jrrr6ftgdu", "11aznlbutgh", "1v5hl0romd5", "1r0lm4kkgkx", "1kwq39t0sp7", "190hsb28xo", "195mmrvgeo2", "dzqll3vea6", "gnma17pb4", "bwmb4evvgy", "2cv59qh21ug", "2cvurfpk05e", "vl78qdr1fz", "2axtfla9piu", "slzmdo89na", "2a00fgx8s37", "1f403ot17lm", "141551813z3", "8e5n1ouqz1", "27zypw7ze4g", "yyme9pxcz0", "2gnxqy7rcff", "2ctdrjzni88", "2d9lhrl3km6", "24gw0d8xo65", "1ch0c0m9usb", "loutb0fq0s", "9onawau68v", "yu8fmajs3i", "rv773kohjc", "2dl03w7sxi1", "2eszpqridp0", "17k15idcnlx", "2f53fnqp6ws", "xcssihwxge", "fvx0jcvsos", "qitl16z2l5", "8cgdhcbdhp", "1c5t85pkzj9", "kqzvoxgfv2", "1u0n8u75zvk", "1pwqupjdpq1", "138qwpw6sg6", "15er547glhg", "2b0decpif4", "1fukcp1tsad", "1axxoxc0afg", "1e5ian7m518", "17gjq9r3bu5", "1049kf9pscv", "mya45h6lza", "ahdyefzrmi", "xutcpatghh", "nzob9wwknx", "2lhgbnkk2d", "2b613v8donw", "df79mzcfrt", "jbhfcfhcf3", "y2oqzb2uid", "2165hxhga9h", "1qgpq2e0w1z", "13hk926sir", "27rjzk2hy2m", "liw37aupt5", "1z0jsmr4uig", "26kj3n5fraa", "4e5q2h4j5x", "uu1skskl22", "1x6wlxpmvso", "pvf9o9w7do", "1jz5p4qglyq", "qetz5erlur", "28h3jvdskhm", "twuoyflspp", "259xfsiz7gl", "17w6cpq3wlm", "1lwz54lpcd1", "l0nfzg90ck", "6exjud2xmn", "jpuxq69rpt", "23672w1sl6", "1v4eiztwcm0", "q4g5801r0e", "1z21eupvuif", "20u1k7e7va7", "1c7phfyfiew", "1a50fdzxbph", "yrncobkn51", "1x31b4drjn8", "yn4ho7zna4", "13sltzf1do3"]); // huellas de los códigos válidos (no los códigos en sí)
const R_URL = (process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/$/, "");
const R_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || "";
const CLAVE = process.env.ADMIN_CLAVE || "";
/* 24-dic: cuenta cuántos comandos hace el servidor a Upstash y de qué tipo (se ve en /api/redis/uso). Solo en memoria; se reinicia con el servidor. */
const RUSO = { desde: Date.now(), total: 0, tipos: {}, horas: {} };
function rContar(cmd) { try { const k = String(cmd[0]).toUpperCase() + " " + String(cmd[1] == null ? "" : cmd[1]).split(":")[0].slice(0, 24), h = new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 13); RUSO.total++; RUSO.tipos[k] = (RUSO.tipos[k] || 0) + 1; RUSO.horas[h] = (RUSO.horas[h] || 0) + 1; const hs = Object.keys(RUSO.horas); if (hs.length > 30) delete RUSO.horas[hs.sort()[0]]; } catch (e) {} }
async function redis(cmd) {
  if (!R_URL || !R_TOK) throw new Error("no_config");
  rContar(cmd);
  const r = await fetch(R_URL, { method: "POST", headers: { Authorization: "Bearer " + R_TOK, "Content-Type": "application/json" }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
async function leerCuerpo(req) {
  let d = ""; for await (const c of req) { d += c; if (d.length > 5000) break; }
  try { return JSON.parse(d || "{}"); } catch (e) { return {}; }
}
const finDe = (ini, d, x) => ini + ((d || DIAS) + (+x || 0)) * 86400000;   // d = días del código (2, 4, 7, 14 o 30) · x = días regalados
// 🚫 Códigos eliminados desde el panel de admin: dejan de funcionar
const cyrb53S = (str, seed = 7) => { let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed; for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909); return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36); };
const normCodeS = (c) => { const t = String(c || "").normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, ""); return t.length === 11 && t.startsWith("BOT") ? "BOT-" + t.slice(3, 7) + "-" + t.slice(7) : String(c || "").trim().toUpperCase(); };
const anulado = async (hash) => !!(await redis(["GET", "anu:" + hash]));
// ➕ Códigos generados desde el panel (y los que agregas a tu lista): se guardan en Upstash como "gen:<huella>"
const existeCodigo = async (hash) => CODIGOS.has(hash) || !!(await redis(["GET", "gen:" + hash]));
const ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
async function generarCodigos(n, dias) {
  dias = DIAS_OK.includes(+dias) ? +dias : DIAS;
  n = Math.max(1, Math.min(50, parseInt(n, 10) || 0)); const out = [];
  for (let k = 0; out.length < n && k < n * 20; k++) {
    const r = () => Array.from(crypto.randomBytes(4), (b) => ABC[b % ABC.length]).join("");
    const c = "BOT-" + r() + "-" + r(), h = cyrb53S(c);
    if (CODIGOS.has(h) || out.some((x) => x.h === h) || (await redis(["GET", "gen:" + h]))) continue;
    out.push({ c, h });
  }
  const t = Date.now();
  for (const x of out) await redis(["SET", "gen:" + x.h, JSON.stringify({ codigo: x.c, t, gen: true, dias })]);
  return out.map((x) => x.c);
}
async function agregarALista(texto) {
  const cods = [...new Set((String(texto || "").toUpperCase().match(/BOT[-\s]?[A-Z0-9]{4}[-\s]?[A-Z0-9]{4}/g) || []).map(normCodeS))];
  let ok = 0, ya = 0; const malos = [];
  for (const c of cods) { const h = cyrb53S(c);
    if (!CODIGOS.has(h)) { if (await redis(["GET", "gen:" + h])) ya++; else malos.push(c); continue; }
    if (await redis(["GET", "gen:" + h])) { ya++; continue; }
    await redis(["SET", "gen:" + h, JSON.stringify({ codigo: c, t: Date.now(), lista: true })]); ok++; }
  return { ok: true, agregados: ok, ya, malos };
}
// 🤝 Referidos (19-dic): 5 personas que activen su código con el código de invitación de un cliente = 7 días gratis (los aprueba el administrador)
const REF_META = 1, REF_DIAS = 7, GRP_META = 10, GRP_DIAS = 7;   // 1 persona que active un código = 7 días · 10 teléfonos que entran al grupo por su enlace = 7 días
const refCodigo = (hash) => "REF-" + crypto.createHash("sha1").update("ref|" + hash).digest("hex").slice(0, 6).toUpperCase();
const refSha = (dev) => "dev:" + crypto.createHash("sha1").update("d|" + dev).digest("hex").slice(0, 16);   // quien aún no tiene código también puede invitar: se identifica por su teléfono
async function refAsegurar(hash) { const c = refCodigo(hash); try { await redis(["SET", "ref:" + c, hash]); } catch (e) {} return c; }
async function refRegistrar(nuevoHash, nuevoDev, refTxt) {
  const c = String(refTxt || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12); if (!/^REF-[A-F0-9]{6}$/.test(c)) return null;
  const rh = await redis(["GET", "ref:" + c]); if (!rh || rh === nuevoHash) return null;
  if (rh.startsWith("dev:")) { if (rh === refSha(nuevoDev)) return null; }
  else {
    if (await anulado(rh)) return null;
    const rr = await redis(["GET", "cod:" + rh]); if (!rr) return null; let rec; try { rec = JSON.parse(rr); } catch (e) { return null; }
    if (rec.dev && rec.dev === nuevoDev) return null;   // mismo teléfono: no cuenta
  }
  await redis(["SADD", "refs:" + rh, nuevoHash]); return rh;
}
async function refGrupo(b) {   // alguien tocó "Entrar al grupo" desde el enlace de un cliente: se cuenta una vez por teléfono
  const c = String(b.ref || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12), dev = String(b.dev || "").slice(0, 64);
  if (!/^REF-[A-F0-9]{6}$/.test(c) || !dev) return { ok: false };
  const rh = await redis(["GET", "ref:" + c]); if (!rh) return { ok: false };
  if (rh.startsWith("dev:")) { if (rh === refSha(dev)) return { ok: false }; }
  else {
    const rr = await redis(["GET", "cod:" + rh]); let rec = null; try { rec = JSON.parse(rr || "null"); } catch (e) {}
    if (!rec || (rec.dev && rec.dev === dev)) return { ok: false };   // el mismo dueño no se cuenta a sí mismo
  }
  const id = crypto.createHash("sha1").update("g|" + dev).digest("hex").slice(0, 16);
  await redis(["SADD", "grp:" + rh, id]); return { ok: true };
}
async function refEstado(b) {
  const dev = String(b.dev || "").slice(0, 64); let hash = String(b.hash || "");
  if (b.anon) { if (!dev) return { ok: false, motivo: "error" }; hash = refSha(dev); }
  else {
    const rr = await redis(["GET", "cod:" + hash]); if (!rr) return { ok: false, motivo: "no_activado" };
    let rec; try { rec = JSON.parse(rr); } catch (e) { return { ok: false, motivo: "error" }; }
    if (rec.dev !== dev) return { ok: false, motivo: "en_uso" };
    if (await anulado(hash)) return { ok: false, motivo: "anulado" };
  }
  const ref = await refAsegurar(hash);
  const n = +(await redis(["SCARD", "refs:" + hash])) || 0, pag = +(await redis(["GET", "refpag:" + hash])) || 0;
  const g = +(await redis(["SCARD", "grp:" + hash])) || 0, gpag = +(await redis(["GET", "grppag:" + hash])) || 0;
  return { ok: true, anon: !!b.anon, ref, n, meta: REF_META, dias: REF_DIAS, ganados: Math.floor(n / REF_META), pagados: pag, g, gmeta: GRP_META, gdias: GRP_DIAS, gganados: Math.floor(g / GRP_META), gpagados: gpag };
}
async function refAdminLista() {
  const k1 = (await redis(["KEYS", "refs:*"])) || [], k2 = (await redis(["KEYS", "grp:*"])) || [], hs = new Set([...k1.map((k) => k.slice(5)), ...k2.map((k) => k.slice(4))]), out = [];
  for (const h of hs) {
    const n = +(await redis(["SCARD", "refs:" + h])) || 0, pag = +(await redis(["GET", "refpag:" + h])) || 0, g = +(await redis(["SCARD", "grp:" + h])) || 0, gpag = +(await redis(["GET", "grppag:" + h])) || 0;
    let rec = null; try { rec = JSON.parse((await redis(["GET", "cod:" + h])) || "null"); } catch (e) {}
    out.push({ hash: h, anon: h.startsWith("dev:"), codigo: h.startsWith("dev:") ? "(sin código) " + refCodigo(h) : (rec && rec.codigo) || "?", n, pagados: pag, pendientes: Math.max(0, Math.floor(n / REF_META) - pag), g, gpagados: gpag, gpendientes: Math.max(0, Math.floor(g / GRP_META) - gpag) });
  }
  out.sort((a, b) => (b.pendientes + b.gpendientes) - (a.pendientes + a.gpendientes) || (b.n + b.g) - (a.n + a.g));
  return { ok: true, lista: out, meta: REF_META, dias: REF_DIAS, gmeta: GRP_META, gdias: GRP_DIAS };
}
async function refAdminDar(b) {
  const h = String(b.hash || ""), grp = b.tipo === "grp", META = grp ? GRP_META : REF_META, DIASP = grp ? GRP_DIAS : REF_DIAS;
  const n = +(await redis(["SCARD", (grp ? "grp:" : "refs:") + h])) || 0, pag = +(await redis(["GET", (grp ? "grppag:" : "refpag:") + h])) || 0;
  if (Math.floor(n / META) - pag <= 0) return { ok: false, error: "Ese cliente no tiene premios pendientes" };
  if (h.startsWith("dev:")) {   // no tiene código: se le crea uno nuevo de 7 días para que se lo entregues
    const cs = await generarCodigos(1, DIASP); if (!cs.length) return { ok: false, error: "No se pudo crear el código" };
    await redis(["INCR", (grp ? "grppag:" : "refpag:") + h]); return { ok: true, codigo: cs[0], dias: DIASP, nuevo: true };
  }
  const key = "cod:" + h; let r; try { r = JSON.parse((await redis(["GET", key])) || "null"); } catch (e) { r = null; }
  if (!r || !r.ini) return { ok: false, error: "Ese código no está activado" };
  const ahora = Date.now(), DIA = 86400000, fin = finDe(r.ini, r.dias, r.extra), nf = Math.max(fin, ahora) + DIASP * DIA;
  r.extra = (nf - r.ini) / DIA - (r.dias || DIAS); r.reg = { d: DIASP, t: ahora };
  await redis(["SET", key, JSON.stringify(r)]); await redis(["INCR", (grp ? "grppag:" : "refpag:") + h]);
  return { ok: true, codigo: r.codigo, dias: DIASP };
}
const VALID_MEM = new Map(), ADIA_MEM = new Map();
async function usarCodigo(b) {
  const hash = String(b.hash || ""), dev = String(b.dev || "").slice(0, 64);
  if (!(VALID_MEM.get(hash) > Date.now())) {   // 24-dic: "existe" y "no anulado" se recuerdan 3 min (antes 2 lecturas en cada validación)
    if (!(await existeCodigo(hash))) return { ok: false, motivo: "no_existe" };
    if (await anulado(hash)) return { ok: false, motivo: "anulado" };
    VALID_MEM.set(hash, Date.now() + 180000);
  }
  if (!dev) return { ok: false, motivo: "sin_dispositivo" };
  const key = "cod:" + hash;
  let rec = await redis(["GET", key]); rec = rec ? JSON.parse(rec) : null;
  const ahora = Date.now();
  if (!rec) {
    if (!b.activar) return { ok: false, motivo: "no_activado" };
    if (CODIGOS.has(hash) && ahora > Date.parse(ACTIVAR_ANTES + "T23:59:59-04:00")) return { ok: false, motivo: "no_activable" };
    let dias = DIAS; try { const g = await redis(["GET", "gen:" + hash]); if (g) dias = DIAS_OK.includes(+JSON.parse(g).dias) ? +JSON.parse(g).dias : DIAS; } catch (e) {}
    rec = { codigo: String(b.codigo || "").slice(0, 20), dev, ua: String(b.ua || "").slice(0, 20), ini: ahora, uso: ahora, dias };
    let refH = null; try { refH = await refRegistrar(hash, dev, b.ref); } catch (e) {}
    if (refH) rec.ref = refH;
    await redis(["SET", key, JSON.stringify(rec)]);
    try { await refAsegurar(hash); } catch (e) {}
    return { ok: true, fin: finDe(rec.ini, rec.dias, rec.extra) };
  }
  if (ahora > finDe(rec.ini, rec.dias, rec.extra)) return { ok: false, motivo: "vencido", fin: finDe(rec.ini, rec.dias, rec.extra) };
  if (!rec.dev) { // liberado: lo toma este dispositivo, la semana sigue igual
    if (!b.activar) return { ok: false, motivo: "no_activado" };
    rec.dev = dev; rec.ua = String(b.ua || "").slice(0, 20);
  }
  if (rec.dev !== dev) return { ok: false, motivo: "en_uso" };
  const nuevoNombre = !rec.codigo && b.codigo;
  if (nuevoNombre || !rec.uso || ahora - rec.uso > 600000) {   // 24-dic: "último uso" se guarda cada 10 min, no en cada validación
    rec.uso = ahora; if (nuevoNombre) rec.codigo = String(b.codigo).slice(0, 20);
    await redis(["SET", key, JSON.stringify(rec)]);
  }
  return { ok: true, fin: finDe(rec.ini, rec.dias, rec.extra), reg: rec.reg || null };
}
// 🎁 Regalar días: a todos los activos, también a los vencidos hace poco, o a un solo código
async function regalarDias(b) {
  const d = Math.max(1, Math.min(60, parseInt(b.dias, 10) || 0)), modo = String(b.modo || "activos"), ahora = Date.now(), DIA = 86400000;
  let keys = [];
  if (modo === "uno") { const h = cyrb53S(normCodeS(b.codigo)); if (!(await redis(["GET", "cod:" + h]))) return { ok: false, error: "Ese código no está activado todavía" }; keys = ["cod:" + h]; }
  else keys = (await redis(["KEYS", "cod:*"])) || [];
  const vals = keys.length ? await redis(["MGET", ...keys]) : [];
  let n = 0, rev = 0;
  for (let i = 0; i < keys.length; i++) {
    let r; try { r = JSON.parse(vals[i] || "null"); } catch (e) { r = null; } if (!r || !r.ini) continue;
    const h = keys[i].slice(4); if (await anulado(h)) continue;
    const fin = finDe(r.ini, r.dias, r.extra), vencido = ahora > fin;
    if (vencido && modo === "activos") continue;
    if (vencido && modo === "recientes" && ahora - fin > 7 * DIA) continue;
    const nf = Math.max(fin, ahora) + d * DIA;
    r.extra = (nf - r.ini) / DIA - (r.dias || DIAS); r.reg = { d, t: ahora };
    await redis(["SET", keys[i], JSON.stringify(r)]); n++; if (vencido) rev++;
  }
  return { ok: true, dias: d, clientes: n, reactivados: rev };
}
// 🎁 Regalo de Navidad: 1 intento por teléfono al día, 10 premios en total, máximo 1 premio por día
const REGALO = { premios: 10, prob: 200, maxDia: 1 };
const fechaVE = () => new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
function temporadaRegalo() { const f = fechaVE(), m = +f.slice(5, 7), d = +f.slice(8, 10); return (m === 11 && d >= 21) || m === 12 || (m === 1 && d <= 7); }
async function regaloEstado() {
  const n = +(await redis(["GET", "reg:n"])) || 0;
  return { ok: true, activo: temporadaRegalo(), quedan: Math.max(0, REGALO.premios - n), total: REGALO.premios };
}
async function abrirRegalo(b, ip) {
  if (!temporadaRegalo()) return { ok: false, motivo: "fuera" };
  const dev = String(b.dev || "").slice(0, 80); if (!dev) return { ok: false, motivo: "sin_dispositivo" };
  const f = fechaVE(), kd = "reg:dia:" + f + ":" + dev;
  const ya = await redis(["GET", kd]); if (ya) return Object.assign({ ok: true, repetido: true }, JSON.parse(ya), await regaloEstado());
  let res = { gano: false };
  const est = await regaloEstado();
  if (est.quedan <= 0) res = { gano: false, agotado: true };
  else if (crypto.randomInt(REGALO.prob) === 0) {
    const nd = await redis(["INCR", "reg:d:" + f]); await redis(["EXPIRE", "reg:d:" + f, 172800]);
    if (nd > REGALO.maxDia) await redis(["DECR", "reg:d:" + f]);
    else {
      const n = await redis(["INCR", "reg:n"]);
      if (n > REGALO.premios) { await redis(["DECR", "reg:n"]); await redis(["DECR", "reg:d:" + f]); }
      else {
        const [c] = await generarCodigos(1);
        const h = cyrb53S(c), g = JSON.parse((await redis(["GET", "gen:" + h])) || "{}"); g.regalo = true;
        await redis(["SET", "gen:" + h, JSON.stringify(g)]);
        await redis(["SET", "reg:gan:" + h, JSON.stringify({ codigo: c, t: Date.now(), ua: String(b.ua || "").slice(0, 20), donde: String(b.donde || "").slice(0, 10) })]);
        res = { gano: true, codigo: c };
      }
    }
  }
  await redis(["SET", kd, JSON.stringify(res), "EX", 172800]);
  return Object.assign({ ok: true }, res, await regaloEstado());
}
// Prueba gratis: una por dispositivo
const DEMO_MIN = 30;
async function usarDemo(b) {
  const dev = String(b.dev || "").slice(0, 80);
  if (!dev) return { ok: false, motivo: "sin_dispositivo" };
  const key = "demo:" + dev, ahora = Date.now();
  let v = await redis(["GET", key]);
  if (!v) { v = JSON.stringify({ ini: ahora, ua: String(b.ua || "").slice(0, 40) }); await redis(["SET", key, v]); }
  const fin = JSON.parse(v).ini + DEMO_MIN * 60000;
  return ahora < fin ? { ok: true, fin } : { ok: false, motivo: "usada" };
}


// ===================== AVISOS AL TELÉFONO (notificaciones) =====================
// El servidor revisa los resultados cada 2 minutos (de 7 a. m. a 9 p. m.) y,
// cuando sale uno nuevo, avisa a los teléfonos suscritos a esa lotería.
// Las claves de los avisos se crean solas y se guardan en Upstash.
const AVISO_GUIA = {"activo": {"nombre": "Lotto Activo", "A": {"0": ["Delfín", "🐬"], "10": ["Tigre", "🐯"], "11": ["Gato", "🐱"], "12": ["Caballo", "🐴"], "13": ["Mono", "🐒"], "14": ["Paloma", "🕊️"], "15": ["Zorro", "🦊"], "16": ["Oso", "🐻"], "17": ["Pavo", "🦃"], "18": ["Burro", "🫏"], "19": ["Chivo", "🐐"], "20": ["Cochino", "🐷"], "21": ["Gallo", "🐓"], "22": ["Camello", "🐫"], "23": ["Cebra", "🦓"], "24": ["Iguana", "🦎"], "25": ["Gallina", "🐔"], "26": ["Vaca", "🐄"], "27": ["Perro", "🐶"], "28": ["Zamuro", "🪶"], "29": ["Elefante", "🐘"], "30": ["Caimán", "🐊"], "31": ["Lapa", "🐹"], "32": ["Ardilla", "🐿️"], "33": ["Pescado", "🐟"], "34": ["Venado", "🦌"], "35": ["Jirafa", "🦒"], "36": ["Culebra", "🐍"], "00": ["Ballena", "🐋"], "01": ["Carnero", "🐏"], "02": ["Toro", "🐂"], "03": ["Ciempiés", "🐛"], "04": ["Alacrán", "🦂"], "05": ["León", "🦁"], "06": ["Rana", "🐸"], "07": ["Perico", "🦜"], "08": ["Ratón", "🐭"], "09": ["Águila", "🦅"]}, "sig": {"0": ["03", "11", "18", "28", "30"], "10": ["05", "09", "11", "18", "25"], "11": ["03", "04", "05", "18", "25", "33", "35", "36"], "12": ["0", "00", "04", "05", "15", "16", "19", "21", "31", "36"], "13": ["0", "00", "15", "16", "30", "31", "34"], "14": ["0", "00", "04", "17", "35"], "15": ["07", "12", "20", "26", "30"], "16": ["05", "12", "16", "19", "28"], "17": ["0", "00", "02", "14", "15", "20", "22", "26", "29", "31"], "18": ["01", "10", "15"], "19": ["02", "07", "12", "14", "32"], "20": ["03", "07", "09", "30", "35"], "21": ["05", "07", "13"], "22": ["0", "00", "16", "28", "33"], "23": ["03", "05", "06", "09", "14", "24", "30", "32", "36"], "24": ["0", "00", "02", "03", "07", "08", "16", "20", "30", "32", "35"], "25": ["01", "10", "26", "29", "33"], "26": ["02", "15", "17", "20", "24", "29", "34", "35", "36"], "27": ["0", "03", "04", "13", "26", "30", "32", "34"], "28": ["01", "11", "19", "22"], "29": ["01", "02", "03", "15", "17", "20", "24", "26", "36"], "30": ["0", "02", "03", "04", "07", "16", "20", "24", "27", "31", "32"], "31": ["01", "03", "04", "29"], "32": ["06", "13", "27", "30", "31"], "33": ["07", "14", "23", "26", "34"], "34": ["11", "15", "36"], "35": ["03", "04", "10", "11", "27", "33", "36"], "36": ["01", "05", "10", "11", "35"], "00": ["16", "19", "22", "33", "36"], "01": ["0", "05", "12", "21", "28"], "02": ["01", "03", "07", "15", "17", "19", "20", "24", "26", "29", "30", "35"], "03": ["0", "02", "04", "07", "11", "18", "20", "24", "27", "30", "32", "33", "35", "36"], "04": ["0", "00", "03", "07", "11", "12", "15", "19", "27", "30", "32", "33", "35", "36"], "05": ["03", "04", "16", "19", "28"], "06": ["04", "05", "08", "09", "21", "23", "32", "36"], "07": ["02", "03", "04", "15", "20", "24", "30", "33"], "08": ["0", "00", "12", "15", "16", "24", "28", "32"], "09": ["05", "06", "08", "12", "20", "23", "32", "34", "36"]}}, "granjita": {"nombre": "La Granjita", "A": {"0": ["Delfín", "🐬"], "10": ["Tigre", "🐯"], "11": ["Gato", "🐱"], "12": ["Caballo", "🐴"], "13": ["Mono", "🐒"], "14": ["Paloma", "🕊️"], "15": ["Zorro", "🦊"], "16": ["Oso", "🐻"], "17": ["Pavo", "🦃"], "18": ["Burro", "🫏"], "19": ["Chivo", "🐐"], "20": ["Cochino", "🐷"], "21": ["Gallo", "🐓"], "22": ["Camello", "🐫"], "23": ["Cebra", "🦓"], "24": ["Iguana", "🦎"], "25": ["Gallina", "🐔"], "26": ["Vaca", "🐄"], "27": ["Perro", "🐶"], "28": ["Zamuro", "🪶"], "29": ["Elefante", "🐘"], "30": ["Caimán", "🐊"], "31": ["Lapa", "🐹"], "32": ["Ardilla", "🐿️"], "33": ["Pescado", "🐟"], "34": ["Venado", "🦌"], "35": ["Jirafa", "🦒"], "36": ["Culebra", "🐍"], "00": ["Ballena", "🐋"], "01": ["Carnero", "🐏"], "02": ["Toro", "🐂"], "03": ["Ciempiés", "🐛"], "04": ["Alacrán", "🦂"], "05": ["León", "🦁"], "06": ["Rana", "🐸"], "07": ["Perico", "🦜"], "08": ["Ratón", "🐭"], "09": ["Águila", "🦅"]}, "sig": {"0": ["03", "11", "18", "28", "30"], "10": ["05", "09", "11", "18", "25"], "11": ["03", "04", "05", "18", "25", "33", "35", "36"], "12": ["0", "00", "04", "05", "15", "16", "19", "21", "31", "36"], "13": ["0", "00", "15", "16", "30", "31", "34"], "14": ["0", "00", "04", "17", "35"], "15": ["07", "12", "20", "26", "30"], "16": ["05", "12", "16", "19", "28"], "17": ["0", "00", "02", "14", "15", "20", "22", "26", "29", "31"], "18": ["01", "10", "15"], "19": ["02", "07", "12", "14", "32"], "20": ["03", "07", "09", "30", "35"], "21": ["05", "07", "13"], "22": ["0", "00", "16", "28", "33"], "23": ["03", "05", "06", "09", "14", "24", "30", "32", "36"], "24": ["0", "00", "02", "03", "07", "08", "16", "20", "30", "32", "35"], "25": ["01", "10", "26", "29", "33"], "26": ["02", "15", "17", "20", "24", "29", "34", "35", "36"], "27": ["0", "03", "04", "13", "26", "30", "32", "34"], "28": ["01", "11", "19", "22"], "29": ["01", "02", "03", "15", "17", "20", "24", "26", "36"], "30": ["0", "02", "03", "04", "07", "16", "20", "24", "27", "31", "32"], "31": ["01", "03", "04", "29"], "32": ["06", "13", "27", "30", "31"], "33": ["07", "14", "23", "26", "34"], "34": ["11", "15", "36"], "35": ["03", "04", "10", "11", "27", "33", "36"], "36": ["01", "05", "10", "11", "35"], "00": ["16", "19", "22", "33", "36"], "01": ["0", "05", "12", "21", "28"], "02": ["01", "03", "07", "15", "17", "19", "20", "24", "26", "29", "30", "35"], "03": ["0", "02", "04", "07", "11", "18", "20", "24", "27", "30", "32", "33", "35", "36"], "04": ["0", "00", "03", "07", "11", "12", "15", "19", "27", "30", "32", "33", "35", "36"], "05": ["03", "04", "16", "19", "28"], "06": ["04", "05", "08", "09", "21", "23", "32", "36"], "07": ["02", "03", "04", "15", "20", "24", "30", "33"], "08": ["0", "00", "12", "15", "16", "24", "28", "32"], "09": ["05", "06", "08", "12", "20", "23", "32", "34", "36"]}}, "guacharo": {"nombre": "Guácharo", "A": {"0": ["Delfín", "🐬"], "10": ["Tigre", "🐯"], "11": ["Gato", "🐱"], "12": ["Caballo", "🐴"], "13": ["Mono", "🐒"], "14": ["Paloma", "🕊️"], "15": ["Zorro", "🦊"], "16": ["Oso", "🐻"], "17": ["Pavo", "🦃"], "18": ["Burro", "🫏"], "19": ["Chivo", "🐐"], "20": ["Cochino", "🐷"], "21": ["Gallo", "🐓"], "22": ["Camello", "🐫"], "23": ["Cebra", "🦓"], "24": ["Iguana", "🦎"], "25": ["Gallina", "🐔"], "26": ["Vaca", "🐄"], "27": ["Perro", "🐶"], "28": ["Zamuro", "🪶"], "29": ["Elefante", "🐘"], "30": ["Caimán", "🐊"], "31": ["Lapa", "🐹"], "32": ["Ardilla", "🐿️"], "33": ["Pescado", "🐟"], "34": ["Venado", "🦌"], "35": ["Jirafa", "🦒"], "36": ["Culebra", "🐍"], "37": ["Tortuga", "🐢"], "38": ["Búfalo", "🐃"], "39": ["Lechuza", "🦉"], "40": ["Avispa", "🐝"], "41": ["Canguro", "🦘"], "42": ["Tucán", "🐦"], "43": ["Mariposa", "🦋"], "44": ["Chigüire", "🦫"], "45": ["Garza", "🦢"], "46": ["Puma", "🐆"], "47": ["Pavo Real", "🦚"], "48": ["Puercoespín", "🦔"], "49": ["Pereza", "🦥"], "50": ["Canario", "🐤"], "51": ["Pelícano", "🦤"], "52": ["Pulpo", "🐙"], "53": ["Caracol", "🐌"], "54": ["Grillo", "🦗"], "55": ["Oso Hormiguero", "🦡"], "56": ["Tiburón", "🦈"], "57": ["Pato", "🦆"], "58": ["Hormiga", "🐜"], "59": ["Pantera", "🐈‍⬛"], "60": ["Camaleón", "🦎"], "61": ["Panda", "🐼"], "62": ["Cachicamo", "🐾"], "63": ["Cangrejo", "🦀"], "64": ["Gavilán", "🦅"], "65": ["Araña", "🕷️"], "66": ["Lobo", "🐺"], "67": ["Avestruz", "🦩"], "68": ["Jaguar", "🐆"], "69": ["Conejo", "🐰"], "70": ["Bisonte", "🦬"], "71": ["Guacamaya", "🦜"], "72": ["Gorila", "🦍"], "73": ["Hipopótamo", "🦛"], "74": ["Turpial", "🐦"], "75": ["Guácharo", "🦇"], "00": ["Ballena", "🐋"], "01": ["Carnero", "🐏"], "02": ["Toro", "🐂"], "03": ["Ciempiés", "🐛"], "04": ["Alacrán", "🦂"], "05": ["León", "🦁"], "06": ["Rana", "🐸"], "07": ["Perico", "🦜"], "08": ["Ratón", "🐭"], "09": ["Águila", "🦅"]}, "sig": {"0": ["00", "06", "14", "17", "24", "37", "56", "66"], "10": ["16", "22", "31", "49", "74", "75"], "11": ["27", "37", "49", "50", "59"], "12": ["26", "34", "50", "72", "73"], "13": ["0", "00", "06", "26", "29", "31", "51", "59"], "14": ["0", "00", "08", "17", "21", "40", "52", "72"], "15": ["02", "20", "24", "26", "29", "35", "53", "56", "60"], "16": ["10", "48", "52", "54", "63", "67"], "17": ["0", "00", "09", "14", "28", "55", "59", "63"], "18": ["27", "56", "64", "73", "74"], "19": ["13", "16", "18", "56", "57", "70"], "20": ["02", "15", "21", "26", "29", "58", "67"], "21": ["03", "08", "54", "56", "59"], "22": ["06", "44", "60", "62", "71"], "23": ["05", "10", "16", "43", "61"], "24": ["01", "04", "48", "57", "62"], "25": ["01", "23", "32", "44", "52", "63"], "26": ["02", "04", "15", "16", "20", "29", "42", "51", "64", "68"], "27": ["25", "28", "52", "61", "66", "73"], "28": ["15", "47", "62", "66", "71"], "29": ["02", "09", "15", "20", "26", "27", "54", "67", "72"], "30": ["33", "68"], "31": ["19", "38", "53"], "32": ["03", "14", "70"], "33": ["0", "71"], "34": ["04", "05", "40", "43", "50", "72"], "35": ["12", "37", "73"], "36": ["10", "74"], "37": ["23", "51", "53"], "38": ["16", "33", "48"], "39": ["01", "10", "16", "35", "53", "57", "61", "75"], "40": ["02", "07", "16", "20", "24", "70"], "41": ["01", "03"], "42": ["04", "66", "69"], "43": ["05", "32", "35"], "44": ["27", "53", "56"], "45": ["12", "38", "62"], "46": ["04", "08", "18"], "47": ["06", "12", "64"], "48": ["57", "58", "62"], "49": ["11", "21", "24"], "50": ["12", "17", "57"], "51": ["23", "29", "61"], "52": ["14", "15", "27", "41", "72"], "53": ["01", "15", "23", "32", "33", "38", "51"], "54": ["03", "16", "39"], "55": ["17", "34", "56"], "56": ["13", "18"], "57": ["01", "38", "64"], "58": ["20", "32"], "59": ["21", "28", "49"], "60": ["09", "22", "37"], "61": ["0", "23", "53"], "62": ["24", "71", "74"], "63": ["05", "67"], "64": ["24", "42", "45", "47", "74"], "65": ["15", "27", "39"], "66": ["27", "30", "46", "54"], "67": ["18", "36", "45"], "68": ["33", "53", "57"], "69": ["20", "47", "52"], "70": ["01", "02", "47"], "71": ["15", "16", "43"], "72": ["52", "69"], "73": ["04", "37", "40", "69"], "74": ["10", "56", "62"], "75": ["39", "47", "61"], "00": ["0", "09", "14", "17", "23", "31", "37", "54", "56"], "01": ["24", "26", "39", "43", "53", "57"], "02": ["15", "17", "20", "26", "29", "40", "52", "65", "70"], "03": ["11", "18", "40", "41", "68"], "04": ["18", "24", "42", "43", "48", "60"], "05": ["08", "10", "29", "43", "47"], "06": ["19", "37", "38", "44", "53", "70"], "07": ["24", "33", "38", "45", "57"], "08": ["07", "39", "42", "46", "51", "55", "63", "64"], "09": ["17", "27", "28", "44", "66"]}}, "inter": {"nombre": "Lotto Internacional", "A": {"0": ["Delfín", "🐬"], "10": ["Tigre", "🐯"], "11": ["Gato", "🐱"], "12": ["Caballo", "🐴"], "13": ["Mono", "🐒"], "14": ["Paloma", "🕊️"], "15": ["Zorro", "🦊"], "16": ["Oso", "🐻"], "17": ["Pavo", "🦃"], "18": ["Burro", "🫏"], "19": ["Chivo", "🐐"], "20": ["Cochino", "🐷"], "21": ["Gallo", "🐓"], "22": ["Camello", "🐫"], "23": ["Cebra", "🦓"], "24": ["Iguana", "🦎"], "25": ["Gallina", "🐔"], "26": ["Vaca", "🐄"], "27": ["Perro", "🐶"], "28": ["Zamuro", "🪶"], "29": ["Elefante", "🐘"], "30": ["Caimán", "🐊"], "31": ["Lapa", "🐹"], "32": ["Ardilla", "🐿️"], "33": ["Pescado", "🐟"], "34": ["Venado", "🦌"], "35": ["Jirafa", "🦒"], "36": ["Culebra", "🐍"], "00": ["Ballena", "🐋"], "01": ["Carnero", "🐏"], "02": ["Toro", "🐂"], "03": ["Ciempiés", "🐛"], "04": ["Alacrán", "🦂"], "05": ["León", "🦁"], "06": ["Rana", "🐸"], "07": ["Perico", "🦜"], "08": ["Ratón", "🐭"], "09": ["Águila", "🦅"]}, "sig": {"0": ["03", "11", "18", "28", "30"], "10": ["05", "09", "11", "18", "25"], "11": ["03", "04", "05", "18", "25", "33", "35", "36"], "12": ["0", "00", "04", "05", "15", "16", "19", "21", "31", "36"], "13": ["0", "00", "15", "16", "30", "31", "34"], "14": ["0", "00", "04", "17", "35"], "15": ["07", "12", "20", "26", "30"], "16": ["05", "12", "16", "19", "28"], "17": ["0", "00", "02", "14", "15", "20", "22", "26", "29", "31"], "18": ["01", "10", "15"], "19": ["02", "07", "12", "14", "32"], "20": ["03", "07", "09", "30", "35"], "21": ["05", "07", "13"], "22": ["0", "00", "16", "28", "33"], "23": ["03", "05", "06", "09", "14", "24", "30", "32", "36"], "24": ["0", "00", "02", "03", "07", "08", "16", "20", "30", "32", "35"], "25": ["01", "10", "26", "29", "33"], "26": ["02", "15", "17", "20", "24", "29", "34", "35", "36"], "27": ["0", "03", "04", "13", "26", "30", "32", "34"], "28": ["01", "11", "19", "22"], "29": ["01", "02", "03", "15", "17", "20", "24", "26", "36"], "30": ["0", "02", "03", "04", "07", "16", "20", "24", "27", "31", "32"], "31": ["01", "03", "04", "29"], "32": ["06", "13", "27", "30", "31"], "33": ["07", "14", "23", "26", "34"], "34": ["11", "15", "36"], "35": ["03", "04", "10", "11", "27", "33", "36"], "36": ["01", "05", "10", "11", "35"], "00": ["16", "19", "22", "33", "36"], "01": ["0", "05", "12", "21", "28"], "02": ["01", "03", "07", "15", "17", "19", "20", "24", "26", "29", "30", "35"], "03": ["0", "02", "04", "07", "11", "18", "20", "24", "27", "30", "32", "33", "35", "36"], "04": ["0", "00", "03", "07", "11", "12", "15", "19", "27", "30", "32", "33", "35", "36"], "05": ["03", "04", "16", "19", "28"], "06": ["04", "05", "08", "09", "21", "23", "32", "36"], "07": ["02", "03", "04", "15", "20", "24", "30", "33"], "08": ["0", "00", "12", "15", "16", "24", "28", "32"], "09": ["05", "06", "08", "12", "20", "23", "32", "34", "36"]}}};
// 🐙 Loto Chaima: los animales del 00 al 55 son los mismos del Guácharo. Usa la guía del Guácharo sin los del 56 al 75.
// 🎡 Ruleta Activa: mismos animales y guía de Lotto Activo
(() => { const G = AVISO_GUIA.activo; if (!G) return; AVISO_GUIA.ruleta = Object.assign({}, G, { nombre: "Ruleta Activa" }); AVISO_GUIA.mega = Object.assign({}, G, { nombre: "Mega Animal" }); })();
// 🧙 Monje Millonario: mismos animales y guía del Guácharo, salvo el 75 (Patronus).
(() => { const G = AVISO_GUIA.guacharo; if (!G) return; AVISO_GUIA.monje = { nombre: "Monje Millonario", A: Object.assign({}, G.A, { "75": ["Patronus", "🧙"] }), sig: G.sig }; })();
(() => { const G = AVISO_GUIA.guacharo; if (!G) return; const ok = (n) => n === "0" || n === "00" || (+n >= 1 && +n <= 55);
  const A = {}; Object.keys(G.A).filter(ok).forEach((n) => (A[n] = G.A[n]));
  const sig = {}; Object.keys(G.sig || {}).filter(ok).forEach((n) => (sig[n] = (G.sig[n] || []).filter(ok)));
  AVISO_GUIA.chaima = { nombre: "Loto Chaima", A, sig }; })();
let VAPID = null;
async function vapid() {
  if (VAPID) return VAPID;
  const v = await redis(["GET", "vapid"]);
  if (v) { VAPID = JSON.parse(v); return VAPID; }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pub = publicKey.export({ format: "jwk" });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]);
  VAPID = { jwk: privateKey.export({ format: "jwk" }), pub: raw.toString("base64url") };
  await redis(["SET", "vapid", JSON.stringify(VAPID)]);
  return VAPID;
}
async function empujar(endpoint) {
  const v = await vapid();
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const sinFirma = b64({ typ: "JWT", alg: "ES256" }) + "." + b64({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://bot-animalitos.onrender.com" });
  const firma = crypto.sign("sha256", Buffer.from(sinFirma), { key: crypto.createPrivateKey({ key: v.jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }).toString("base64url");
  const r = await fetch(endpoint, { method: "POST", headers: { TTL: "3600", Urgency: "high", Authorization: "vapid t=" + sinFirma + "." + firma + ", k=" + v.pub, "Content-Length": "0" } });
  soltar(r);
  return r.status;
}
const subKey = (endpoint) => "sub:" + crypto.createHash("sha256").update(String(endpoint)).digest("hex").slice(0, 24);
async function suscribir(b) {
  const sub = b.sub || {}, endpoint = String(sub.endpoint || "");
  if (!/^https:\/\//.test(endpoint)) return { ok: false, motivo: "sin_suscripcion" };
  const lots = (Array.isArray(b.lots) ? b.lots : []).filter((l) => FUENTES[l]);
  if (!lots.length) { await redis(["DEL", subKey(endpoint)]); return { ok: true, lots: [] }; }
  const hash = String(b.hash || ""), dev = String(b.dev || "").slice(0, 64);
  let rec = await redis(["GET", "cod:" + hash]); rec = rec ? JSON.parse(rec) : null;
  if (!rec || !(await existeCodigo(hash))) return { ok: false, motivo: "sin_codigo" };
  if (await anulado(hash)) { await redis(["DEL", subKey(endpoint)]); return { ok: false, motivo: "anulado" }; }
  if (rec.dev !== dev) return { ok: false, motivo: "en_uso" };
  const fin = finDe(rec.ini, rec.dias, rec.extra); if (Date.now() > fin) return { ok: false, motivo: "vencido" };
  await redis(["SET", subKey(endpoint), JSON.stringify({ sub, lots, hash, fin, t: Date.now() })]);
  return { ok: true, lots };
}

// ===================== 📈 TRADING (avisos de BTC y ETH al celular) =====================
// Solo avisos y simulación: no opera nada real. Cada teléfono se apunta aparte (clave "tsub:") y con su código, sin tocar los avisos de animalitos.
const TRD = require("./trading.js");
async function trdValidar(b) {
  const hash = String(b.hash || ""), dev = String(b.dev || "").slice(0, 64);
  let rec = await redis(["GET", "cod:" + hash]); rec = rec ? JSON.parse(rec) : null;
  if (!rec || !(await existeCodigo(hash))) return { ok: false, motivo: "sin_codigo" };
  if (await anulado(hash)) return { ok: false, motivo: "anulado" };
  if (rec.dev !== dev) return { ok: false, motivo: "en_uso" };
  const fin = finDe(rec.ini, rec.dias, rec.extra); if (Date.now() > fin) return { ok: false, motivo: "vencido" };
  return { ok: true, fin, hash };
}
const trdKey = (endpoint) => "tsub:" + crypto.createHash("sha256").update(String(endpoint)).digest("hex").slice(0, 24);
async function trdSuscribir(b) {
  const sub = b.sub || {}, endpoint = String(sub.endpoint || "");
  if (!/^https:\/\//.test(endpoint)) return { ok: false, motivo: "sin_suscripcion" };
  if (b.on === false) { await redis(["DEL", trdKey(endpoint)]); return { ok: true, on: false }; }
  const v = await trdValidar(b); if (!v.ok) return v;
  await redis(["SET", trdKey(endpoint), JSON.stringify({ sub, hash: v.hash, fin: v.fin, t: Date.now() })]);
  return { ok: true, on: true };
}
async function trdEmpujar(solo) {
  const keys = (await redis(["KEYS", "tsub:*"])) || []; if (!keys.length) return 0;
  const vals = await redis(["MGET", ...keys]);
  const anu = new Set((((await redis(["KEYS", "anu:*"])) || [])).map((k) => k.slice(4)));
  let n = 0;
  for (let i = 0; i < keys.length; i++) {
    if (!vals[i]) continue;
    const s = JSON.parse(vals[i]);
    if (Date.now() > s.fin || (s.hash && anu.has(s.hash))) { await redis(["DEL", keys[i]]); continue; }
    if (solo && s.sub.endpoint !== solo) continue;
    try { const st = await empujar(s.sub.endpoint); if (st === 404 || st === 410) await redis(["DEL", keys[i]]); else n++; } catch (e) {}
  }
  return n;
}
async function trdProbar(b) {
  const v = await trdValidar(b); if (!v.ok) return v;
  const endpoint = String((b.sub || {}).endpoint || ""); if (!/^https:\/\//.test(endpoint)) return { ok: false, motivo: "sin_suscripcion" };
  await redis(["SET", "trd:ult", JSON.stringify({ ts: Date.now(), clave: "p" + Date.now(), prueba: true, titulo: "✅ Prueba de avisos de trading", texto: "Si ves esto con la app cerrada, los avisos funcionan." })]);
  return { ok: true, enviados: await trdEmpujar(endpoint) };
}
let TRD_ULT = null;
async function trdVigilar() {
  let prev = null; try { const s = await redis(["GET", "trd:sig"]); if (s) prev = JSON.parse(s); } catch (e) {}
  const r = await TRD.revisar(prev);
  // 🗒️ historial: guarda cada cambio de señal (y el primer registro de cada moneda) con fecha, precio y fuente
  try {
    for (const sym of Object.keys(r.sig)) {
      const n = r.sig[sym], o = prev && prev[sym]; if (!n || typeof n.alza !== "boolean") continue;
      if (!o || o.alza !== n.alza) await redis(["RPUSH", "trd:hist", JSON.stringify({ ts: Date.now(), sym, alza: n.alza, px: n.px, fuente: n.fuente, tipo: o ? "cambio" : "inicio" })]);
    }
    await redis(["LTRIM", "trd:hist", "-500", "-1"]);
  } catch (e) {}
  if (Object.keys(r.sig).length) await redis(["SET", "trd:sig", JSON.stringify(r.sig)]);
  if (r.aviso) { await redis(["SET", "trd:ult", JSON.stringify(Object.assign({ ts: Date.now(), clave: "t" + Date.now() }, r.aviso))]); await trdEmpujar(); }
  TRD_ULT = { t: Date.now(), fuentes: r.fuentes, errores: r.errores, sig: r.sig };
  return TRD_ULT;
}

// ---- 🔥 Patrones confirmados (el mismo cálculo que el bot): se buscan en 9 meses y se prueban en los últimos 3 ----
const PATS = new Map();
function patFr(h) { return parseInt(h, 10) <= 13 ? "m" : "t"; }
function patTail(k, n, p) {
  if (k <= 0) return 1; if (p <= 0) return 0; if (p >= 1) return 1;
  const lf = [0]; for (let i = 1; i <= n; i++) lf[i] = lf[i - 1] + Math.log(i);
  let s = 0; for (let i = k; i <= n; i++) s += Math.exp(lf[n] - lf[i] - lf[n - i] + i * Math.log(p) + (n - i) * Math.log(1 - p));
  return Math.min(1, s);
}
function patStats(A, dias) {
  const S = { T: 0, cnt: {}, na: {}, cab: {}, nd: 0, dh: {}, cp: {} };
  const inc = (o, k) => (o[k] = (o[k] || 0) + 1);
  dias.forEach(([f, it]) => {
    const its = it.filter((x) => A[x[1]]).slice().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); if (!its.length) return;
    S.nd++;
    its.forEach(([h, n], i) => { S.T++; inc(S.cnt, n); if (i < its.length - 1) { inc(S.na, n); inc(S.cab, n + "|" + its[i + 1][1]); } });
    const u = [...new Set(its.map((x) => x[1]))]; u.forEach((n) => inc(S.dh, n));
    for (let i = 0; i < u.length; i++) for (let j = 0; j < u.length; j++) if (i !== j) inc(S.cp, u[i] + "|" + u[j]);
  });
  return S;
}
async function patronesLot(lot) {
  const hoy = hoyVE(), c = PATS.get(lot); if (c && c.fecha === hoy) return c.conf;
  const g = AVISO_GUIA[lot]; if (!g) return [];
  const A = g.A, order = Object.keys(A);
  const H = await historial(lot), dd = (H.dias || []).filter((x) => x[0] < hoy).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (dd.length < 150) { PATS.set(lot, { fecha: hoy, conf: [] }); return []; }
  const lim = new Date(dd[dd.length - 1][0] + "T12:00:00Z"); lim.setUTCDate(lim.getUTCDate() - 90);
  const fl = lim.toISOString().slice(0, 10), Aa = patStats(A, dd.filter((x) => x[0] < fl)), B = patStats(A, dd.filter((x) => x[0] >= fl));
  const gg = (o, k) => o[k] || 0, conf = [];
  const ok = (tn, tk, tp) => tn >= 15 && tk >= 4 && tk / tn >= tp * 1.4 && patTail(tk, tn, tp) < 0.001;
  order.forEach((a) => {
    if (gg(Aa.na, a) >= 20) order.forEach((b) => { const cc = gg(Aa.cab, a + "|" + b), r = cc / Aa.na[a], base = gg(Aa.cnt, b) / Aa.T;
      if (cc >= 4 && base && r >= base * 1.6) { const tn = gg(B.na, a), tk = gg(B.cab, a + "|" + b), tp = gg(B.cnt, b) / (B.T || 1); if (ok(tn, tk, tp)) conf.push({ tipo: "seq", a, b, k: tk, n: tn, p: tp }); } });
    if (gg(Aa.dh, a) >= 15) order.forEach((b) => { if (b === a || !(a < b)) return; const cc = gg(Aa.cp, a + "|" + b), r = cc / Aa.dh[a], base = gg(Aa.dh, b) / Aa.nd;
      if (cc >= 8 && base && r >= base * 1.3) { const tn = gg(B.dh, a), tk = gg(B.cp, a + "|" + b), tp = gg(B.dh, b) / (B.nd || 1); if (ok(tn, tk, tp)) conf.push({ tipo: "par", a, b, k: tk, n: tn, p: tp }); } });
  });
  PATS.set(lot, { fecha: hoy, conf });
  return conf;
}
async function alertasPatron(lot, num, deHoy) {
  try {
    const conf = await patronesLot(lot), A = (AVISO_GUIA[lot] || {}).A || {}, nom = (n) => ((A[n] || [])[1] ? A[n][1] + " " : "") + n + " " + ((A[n] || [])[0] || "");
    const salio = new Set(deHoy), out = [];
    conf.forEach((c) => {
      if (c.tipo === "seq" && c.a === num) out.push("Después del " + num + " suele salir el " + nom(c.b));
      if (c.tipo === "par" && (c.a === num || c.b === num)) { const o = c.a === num ? c.b : c.a; if (!salio.has(o)) out.push("El " + num + " suele salir el mismo día que el " + nom(o)); }
    });
    return out.slice(0, 3);
  } catch (e) { return []; }
}

// ---- 🔀 Cruces entre loterías: un animal sale en una lotería y después en otra el mismo día ----
let CRUCES = { fecha: "", conf: [] };
async function crucesConf() {
  const hoy = hoyVE(); if (CRUCES.fecha === hoy) return CRUCES.conf;
  const ids = Object.keys(FUENTES).filter((id) => AVISO_GUIA[id] && id !== "chaima"), por = {}, fset = new Set();
  for (const id of ids) { const H = await historial(id); por[id] = {}; (H.dias || []).forEach(([f, it]) => { if (f < hoy) { por[id][f] = it.slice().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); fset.add(f); } }); }
  const ok_ = ids.filter((id) => Object.keys(por[id]).length >= 150);
  if (ok_.length < 2) { CRUCES = { fecha: hoy, conf: [] }; return []; }
  const comun = Object.keys(AVISO_GUIA[ok_[0]].A).filter((n) => ok_.every((id) => AVISO_GUIA[id].A[n]));
  const fechas = [...fset].sort(), lim = new Date(fechas[fechas.length - 1] + "T12:00:00Z"); lim.setUTCDate(lim.getUTCDate() - 90);
  const fl = lim.toISOString().slice(0, 10), freq = {};
  ok_.forEach((id) => { const c = {}; let T = 0; fechas.filter((f) => f < fl).forEach((f) => (por[id][f] || []).forEach(([h, n]) => { c[n] = (c[n] || 0) + 1; T++; })); freq[id] = { c, T }; });
  const ev = (X, Y, n, test) => { let N = 0, K = 0, P = 0; const r = (freq[Y].c[n] || 0) / (freq[Y].T || 1);
    fechas.forEach((f) => { if ((f >= fl) !== test) return; const ix = (por[X][f] || []).find((x) => x[1] === n); if (!ix) return; const ys = por[Y][f]; if (!ys || !ys.length) return;
      const rest = ys.filter((y) => y[0] > ix[0]); if (!rest.length) return; N++; if (rest.some((y) => y[1] === n)) K++; P += 1 - Math.pow(1 - r, rest.length); });
    return { n: N, k: K, p: N ? P / N : 0 }; };
  const conf = [];
  ok_.forEach((X) => ok_.forEach((Y) => { if (X === Y) return; comun.forEach((n) => {
    const A = ev(X, Y, n, false); if (A.n < 15 || A.k < 5 || !A.p || A.k / A.n < A.p * 1.4) return;
    const B = ev(X, Y, n, true); if (B.n >= 15 && B.k >= 5 && B.k / B.n >= B.p * 1.4 && patTail(B.k, B.n, B.p) < 0.002) conf.push({ a: n, x: X, y: Y, k: B.k, n: B.n, p: B.p }); }); }));
  CRUCES = { fecha: hoy, conf };
  return conf;
}
async function alertasCruce(lot, num) {
  try {
    const conf = await crucesConf(), hoy = hoyVE(), out = [];
    for (const c of conf) {
      if (c.x !== lot || c.a !== num) continue;
      const H = await historial(c.y), d = (H.dias || []).find((x) => x[0] === hoy);
      if (d && d[1].some((x) => x[1] === num)) continue;
      out.push("🔀 El " + num + " suele cruzar a " + ((AVISO_GUIA[c.y] || {}).nombre || c.y) + " hoy");
    }
    return out;
  } catch (e) { return []; }
}
// 🔄 Ciclo: de los animales de la guía para el próximo sorteo, los 2 que mejor están en su ciclo
// (cuántos sorteos llevan sin salir). En Guácharo no se usa: en la prueba de 1 año no mejoró.
const CYC_EDG = [2, 5, 12, 24, 48, 96, 200];
const cycBinS = (g) => { if (g >= 99999) return 8; for (let i = 0; i < CYC_EDG.length; i++) if (g <= CYC_EDG[i]) return i; return 7; };
async function cicloAviso(lot, x) {
  if (lot === "guacharo" || lot === "chaima" || lot === "monje") return [];
  const g = AVISO_GUIA[lot]; if (!g) return [];
  const cand = (g.sig[x] || []).filter((k) => k !== x); if (!cand.length) return [];
  const h = await historial(lot); const seq = [];
  (h.dias || []).forEach(([f, it]) => (it || []).slice().sort((a, b) => (a[0] < b[0] ? -1 : 1)).forEach(([hr, n]) => { if (g.A[n]) seq.push(n); }));
  if (seq.length < 1500) return [];
  const an = Object.keys(g.A), N = an.length, hit = {}, esp = {}, li = {};
  seq.forEach((n, i) => { if (i > 300) an.forEach((a) => { const b = cycBinS(a in li ? i - li[a] : 99999); esp[b] = (esp[b] || 0) + 1 / N; if (a === n) hit[b] = (hit[b] || 0) + 1; }); li[n] = i; });
  const tasa = (k) => { const b = cycBinS(k in li ? seq.length - li[k] : 99999); return ((hit[b] || 0) + 5) / ((esp[b] || 0) + 5); };
  return cand.map((k) => [k, tasa(k)]).filter(([, r]) => r >= 1.2).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => ((g.A[k] || [])[1] || "") + " " + k);
}
// ---- 🤖 Tripletas IA para mañana (mismo cálculo que el bot: ciclo por días, probado ×1.50) ----
const fijBinS = (g) => (g <= 1 ? 0 : g <= 2 ? 1 : g <= 4 ? 2 : g <= 8 ? 3 : g <= 16 ? 4 : 5);
async function iaManana(lot) {
  const g = AVISO_GUIA[lot]; if (!g) return null;
  const A = g.A, rk = (k) => (k === "0" ? -2 : k === "00" ? -1 : +k), order = Object.keys(A).sort((a, b) => rk(a) - rk(b)), N = order.length;
  const h = await historial(lot); const D = (h.dias || []).slice().sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (D.length < 60) return null;
  const hh = {}, e = {}, ls = {}; let i = 0;
  D.forEach(([f, it]) => { const s = new Set((it || []).map((x) => x[1]).filter((n) => A[n])); const d0 = new Date(f + "T12:00:00Z");
    if (i++ > 30 && s.size >= 8) { const base = s.size / N; order.forEach((a) => { if (!ls[a]) return; const b = fijBinS(Math.round((d0 - new Date(ls[a] + "T12:00:00Z")) / 864e5)); e[b] = (e[b] || 0) + base; if (s.has(a)) hh[b] = (hh[b] || 0) + 1; }); }
    s.forEach((n) => (ls[n] = f)); });
  const T = {}; Object.keys(e).forEach((b) => (T[b] = ((hh[b] || 0) + 5) / (e[b] + 5)));
  const man = new Date(hoyVE() + "T12:00:00Z"); man.setUTCDate(man.getUTCDate() + 1);
  const gap = (a) => Math.round((man - new Date(ls[a] + "T12:00:00Z")) / 864e5);
  const four = order.filter((a) => ls[a]).map((a) => ({ n: a, g: gap(a), r: T[fijBinS(gap(a))] || 1 })).sort((x, y) => y.r - x.r || x.g - y.g || order.indexOf(x.n) - order.indexOf(y.n)).slice(0, 4);
  if (four.length < 4) return null;
  const nm = (n) => ((A[n] || [])[1] ? A[n][1] + " " : "") + n;
  const tri = []; for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) for (let c = b + 1; c < 4; c++) tri.push([four[a].n, four[b].n, four[c].n].map(nm).join(" - "));
  const dias = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  return { para: dias[man.getUTCDay()] + " " + man.getUTCDate() + "/" + (man.getUTCMonth() + 1), tri };
}
async function enviarAvisos(lot) {
  const keys = (await redis(["KEYS", "sub:*"])) || [];
  if (!keys.length) return 0;
  const vals = await redis(["MGET", ...keys]);
  const anu = new Set((((await redis(["KEYS", "anu:*"])) || [])).map((k) => k.slice(4)));
  let n = 0;
  for (let i = 0; i < keys.length; i++) {
    if (!vals[i]) continue;
    const s = JSON.parse(vals[i]);
    if (Date.now() > s.fin || (s.hash && anu.has(s.hash))) { await redis(["DEL", keys[i]]); continue; }
    if (!s.lots.includes(lot)) continue;
    try { const st = await empujar(s.sub.endpoint); if (st === 404 || st === 410) await redis(["DEL", keys[i]]); else n++; } catch (e) {}
  }
  return n;
}
async function empujarTodos() {
  const keys = (await redis(["KEYS", "sub:*"])) || [];
  if (!keys.length) return { ok: true, enviados: 0 };
  const vals = await redis(["MGET", ...keys]);
  const anu = new Set((((await redis(["KEYS", "anu:*"])) || [])).map((k) => k.slice(4)));
  let n = 0;
  for (let i = 0; i < keys.length; i++) {
    if (!vals[i]) continue;
    const s = JSON.parse(vals[i]);
    if (Date.now() > s.fin || (s.hash && anu.has(s.hash))) { await redis(["DEL", keys[i]]); continue; }
    try { const st = await empujar(s.sub.endpoint); if (st === 404 || st === 410) await redis(["DEL", keys[i]]); else n++; } catch (e) {}
  }
  return { ok: true, enviados: n };
}
async function avisarVersion() {
  // Marca el aviso de versión nueva y empuja a TODOS los teléfonos con avisos activos.
  await redis(["SET", "aviso:ver", JSON.stringify({ ts: Date.now(), clave: "v" + Date.now() })]);
  return empujarTodos();
}
async function avisarMensaje(b) {
  // 📢 Mensaje libre del administrador a TODOS los teléfonos con avisos activos.
  const texto = String((b && b.texto) || "").trim().slice(0, 300);
  if (!texto) return { ok: false, error: "Escribe el mensaje" };
  await redis(["SET", "aviso:msg", JSON.stringify({ ts: Date.now(), clave: "m" + Date.now(), texto })]);
  return empujarTodos();
}

// ===================== 💬 CHAT GENERAL =====================
// Salas: todos + una por lotería. Los mensajes viven en memoria (rápido) y se guardan en Upstash ("chat:<sala>").
// Se borran solos a las 24 h. Solo escriben los que tienen código activo. Sin teléfonos ni enlaces.
const CHAT_SALAS = ["todos", "activo", "granjita", "guacharo", "chaima", "selva", "monje", "ruleta", "inter", "mega"];
const CHAT_TTL = 24 * 3600000, CHAT_MAX = 150;
const CHAT = { msgs: {}, cargado: {}, enLinea: new Map(), ultEnvio: new Map(), auth: new Map(), mudos: null };
const chatLimpio = (t) => String(t || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
function chatProhibido(t) {
  const x = String(t || "");
  if (/(https?:\/\/|www\.|\.(com|net|org|ly|me|io|co|ve|app|link|xyz)\b|wa\.me|t\.me|chat\.whatsapp|telegram|instagram|facebook|tiktok|@[a-z0-9_.]{3,})/i.test(x)) return "Sin enlaces ni redes en el chat";
  if (/(\+?\d[\d\-.]{8,}\d)/.test(x.replace(/\s+/g, " ")) || /(\+?\s?58|\b0)\s?4\d{2}[\s\-.]?\d{3}[\s\-.]?\d{2}[\s\-.]?\d{2}/.test(x)) return "Sin números de teléfono en el chat";
  return "";
}
async function chatSala(sala) {
  if (!CHAT.cargado[sala]) {
    CHAT.cargado[sala] = true;
    try { const l = (await redis(["LRANGE", "chat:" + sala, 0, CHAT_MAX - 1])) || []; CHAT.msgs[sala] = l.map((v) => { try { return JSON.parse(v); } catch (e) { return null; } }).filter(Boolean).reverse(); } catch (e) { CHAT.msgs[sala] = CHAT.msgs[sala] || []; }
  }
  const lim = Date.now() - CHAT_TTL; CHAT.msgs[sala] = (CHAT.msgs[sala] || []).filter((m) => m.t > lim);
  return CHAT.msgs[sala];
}
async function chatPoner(sala, m) {
  const arr = await chatSala(sala); arr.push(m); if (arr.length > CHAT_MAX) arr.splice(0, arr.length - CHAT_MAX);
  try { await redis(["LPUSH", "chat:" + sala, JSON.stringify(m)]); await redis(["LTRIM", "chat:" + sala, 0, CHAT_MAX - 1]); await redis(["EXPIRE", "chat:" + sala, 26 * 3600]); } catch (e) {}
}
async function chatMudos() {
  if (!CHAT.mudos) { CHAT.mudos = new Set(); try { ((await redis(["KEYS", "chatmudo:*"])) || []).forEach((k) => CHAT.mudos.add(k.slice(9))); } catch (e) {} }
  return CHAT.mudos;
}
async function chatAuth(hash, dev) {
  hash = String(hash || ""); dev = String(dev || "").slice(0, 64); if (!hash || !dev) return false;
  const k = hash + "|" + dev, c = CHAT.auth.get(k); if (c && Date.now() - c.t < 10 * 60000) return c.ok;
  let ok = false;
  try { if (!(await anulado(hash))) { const r = await redis(["GET", "cod:" + hash]); if (r) { const rec = JSON.parse(r); ok = rec.dev === dev && Date.now() <= finDe(rec.ini, rec.dias, rec.extra); } } } catch (e) { ok = !!(c && c.ok); }
  CHAT.auth.set(k, { ok, t: Date.now() }); return ok;
}
const chatPublico = (m) => ({ id: m.id, t: m.t, n: m.n, x: m.x, a: m.a ? 1 : 0, s: m.s ? 1 : 0, yo: 0, u: m.u || "" });
async function chatLeer(q) {
  const sala = CHAT_SALAS.includes(q.sala) ? q.sala : "todos", desde = +q.desde || 0, dev = String(q.dev || "").slice(0, 64);
  if (dev) CHAT.enLinea.set(dev, Date.now());
  const lim = Date.now() - 90000; for (const [d, t] of CHAT.enLinea) if (t < lim) CHAT.enLinea.delete(d);
  const arr = (await chatSala(sala)).filter((m) => m.t > desde).slice(-100);
  return { ok: true, sala, enLinea: Math.max(1, CHAT.enLinea.size), msgs: arr.map(chatPublico), ahora: Date.now() };
}
async function chatEnviar(b) {
  const sala = CHAT_SALAS.includes(b.sala) ? b.sala : "todos";
  if (!(await chatAuth(b.hash, b.dev))) return { ok: false, error: "Para escribir necesitas un código activo" };
  if ((await chatMudos()).has(String(b.hash))) return { ok: false, error: "No puedes escribir en el chat" };
  const n = chatLimpio(b.nombre).slice(0, 16), x = chatLimpio(b.texto).slice(0, 200);
  if (n.length < 2 || !/^[\p{L}\p{N}_ .\-]+$/u.test(n) || /betcom|admin|soporte|agencia|oficial/i.test(n)) return { ok: false, error: "Escoge otro apodo (2 a 16 letras o números)" };
  if (!x) return { ok: false, error: "Escribe un mensaje" };
  const pro = chatProhibido(x + " " + n); if (pro) return { ok: false, error: pro };
  const dev = String(b.dev).slice(0, 64), ult = CHAT.ultEnvio.get(dev) || 0;
  if (Date.now() - ult < 5000) return { ok: false, error: "Espera unos segundos antes de escribir otra vez" };
  CHAT.ultEnvio.set(dev, Date.now());
  const m = { id: Date.now().toString(36) + crypto.randomBytes(2).toString("hex"), t: Date.now(), n, x, h: String(b.hash), u: cyrb53S(String(b.hash), 3).slice(0, 4) };
  await chatPoner(sala, m);
  return { ok: true, msg: chatPublico(m) };
}
// 🎮 22-dic-2026: JUEGOS (Avioncito y Memoria): puntaje del día y de la semana. Sin dinero ni apuestas; no toca la Señal ni nada de los animalitos. Para apagar: JUEGOS_ON = false
var JUEGOS_ON = true;
const JG_MAX = { avion: 30000, atrapa: 1500, aventura: 8000, memoria: 1000, duelo: 1000000 };
const jgUlt = new Map();
function semanaVE() { const d = new Date(hoyVE() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
const jgId = (hash) => cyrb53S(String(hash), 5);
function jgParse(arr) { const out = []; for (let i = 0; i + 1 < (arr || []).length; i += 2) { try { const v = JSON.parse(arr[i + 1]); out.push({ id: arr[i], n: String(v.n || ""), p: +v.p || 0 }); } catch (e) {} } return out.sort((a, b) => b.p - a.p); }
async function jgPuntaje(b) {
  if (!JUEGOS_ON) return { ok: false, error: "Los juegos están apagados" };
  const juego = Object.prototype.hasOwnProperty.call(JG_MAX, b.juego) ? b.juego : null; if (!juego) return { ok: false, error: "juego" };
  if (!(await chatAuth(b.hash, b.dev))) return { ok: false, error: "Necesitas un código activo para entrar al ranking" };
  const p = Math.floor(+b.puntos), seg = +b.seg;
  if (!(p >= 0) || p > JG_MAX[juego] || !(seg >= 5)) return { ok: false, error: "puntaje" };
  if (juego === "duelo") return { ok: false, error: "juego" };
  if (juego === "avion" && p > seg * 40 + 100) return { ok: false, error: "puntaje" };
  if (juego === "atrapa" && p > seg * 25 + 50) return { ok: false, error: "puntaje" };
  if (juego === "aventura" && p > seg * 40 + 150) return { ok: false, error: "puntaje" };
  if (juego === "memoria" && seg < 8) return { ok: false, error: "puntaje" };
  const dev = String(b.dev).slice(0, 64), ult = jgUlt.get(dev) || 0; if (Date.now() - ult < 4000) return { ok: false, error: "Espera unos segundos" }; jgUlt.set(dev, Date.now());
  const id = jgId(b.hash); let n = chatLimpio(b.nombre).slice(0, 16);
  if (n.length < 2 || !/^[\p{L}\p{N}_ .\-]+$/u.test(n) || /betcom|admin|soporte|agencia|oficial/i.test(n) || chatProhibido(n)) n = "Cliente " + id.slice(0, 4);
  const claves = [["jg:d:" + hoyVE() + ":" + juego, 864000], ["jg:w:" + semanaVE() + ":" + juego, 1728000]]; const res = {};
  for (const [k, ex] of claves) {
    const ant = await redis(["HGET", k, id]); let mejor = 0; try { mejor = ant ? +JSON.parse(ant).p || 0 : 0; } catch (e) {}
    if (p > mejor || !ant) { await redis(["HSET", k, id, JSON.stringify({ n, p: Math.max(p, mejor) })]); await redis(["EXPIRE", k, String(ex)]); }
    res[k.startsWith("jg:d") ? "dia" : "semana"] = Math.max(p, mejor);
  }
  return { ok: true, mejor: res };
}
async function jgRanking(juego, periodo, hash) {
  if (!Object.prototype.hasOwnProperty.call(JG_MAX, juego)) return { ok: false, error: "juego" };
  const k = periodo === "semana" ? "jg:w:" + semanaVE() + ":" + juego : "jg:d:" + hoyVE() + ":" + juego;
  const todos = jgParse(await redis(["HGETALL", k])); const yo = hash ? jgId(hash) : "";
  const top = todos.slice(0, 10).map((x, i) => ({ pos: i + 1, n: x.n, p: x.p, yo: x.id === yo ? 1 : 0 }));
  const ix = yo ? todos.findIndex((x) => x.id === yo) : -1;
  return { ok: true, periodo: periodo === "semana" ? "semana" : "dia", fecha: hoyVE(), semana: semanaVE(), top, total: todos.length, yo: ix >= 0 ? { pos: ix + 1, p: todos[ix].p } : null };
}

// ⚔️ 22-dic-2026: DUELO DE MEMORIA 1 contra 1 (por código). El servidor guarda la partida en Upstash (2400 s), baraja las cartas y solo muestra las que están abiertas. Sin dinero ni apuestas.
const DU_KEYS = Array.from({ length: 36 }, (_, i) => String(i + 1).padStart(2, "0"));
const DU_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const duVis = new Map();
const duMezcla = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const duGet = async (c) => { const r = await redis(["GET", "jgd:" + c]); return r ? JSON.parse(r) : null; };
const duSet = async (c, d) => { d.v = (d.v || 0) + 1; await redis(["SET", "jgd:" + c, JSON.stringify(d), "EX", "2400"]); };
const duNombre = (b, id) => { let n = chatLimpio(b.nombre).slice(0, 16); if (n.length < 2 || !/^[\p{L}\p{N}_ .\-]+$/u.test(n) || /betcom|admin|soporte|agencia|oficial/i.test(n) || chatProhibido(n)) n = "Cliente " + id.slice(0, 4); return n; };
function duPublico(c, d, yo) {
  const lado = d.a.id === yo ? "a" : d.b && d.b.id === yo ? "b" : "";
  return { ok: true, cod: c, estado: d.estado, v: d.v, yo: lado, a: { n: d.a.n, p: d.pts.a }, b: d.b ? { n: d.b.n, p: d.pts.b } : null, turno: d.turno, ult: d.ult || null, ganador: d.ganador || "", motivo: d.motivo || "",
    cartas: d.cartas.map((x, i) => (d.hecha[i] || d.abiertas.includes(i) ? { n: x.n, t: x.t, h: d.hecha[i] || "" } : null)), pts: d.premio || null };
}
async function duSuma(id, n, pts) {
  for (const [k, ex] of [["jg:d:" + hoyVE() + ":duelo", 864000], ["jg:w:" + semanaVE() + ":duelo", 1728000]]) {
    const ant = await redis(["HGET", k, id]); let p = 0; try { p = ant ? +JSON.parse(ant).p || 0 : 0; } catch (e) {}
    await redis(["HSET", k, id, JSON.stringify({ n, p: p + pts })]); await redis(["EXPIRE", k, String(ex)]);
  }
}
async function duFin(c, d, ganador, motivo) {
  d.estado = "fin"; d.ganador = ganador; d.motivo = motivo || "";
  const pa = ganador === "empate" ? 10 : ganador === "a" ? 30 : 5, pb = ganador === "empate" ? 10 : ganador === "b" ? 30 : 5;
  d.premio = { a: pa, b: pb };
  try { await duSuma(jgId(d.a.h), d.a.n, pa); await duSuma(jgId(d.b.h), d.b.n, pb); } catch (e) {}
}
async function duCrear(b) {
  if (!JUEGOS_ON) return { ok: false, error: "Los juegos están apagados" };
  if (!(await chatAuth(b.hash, b.dev))) return { ok: false, error: "Necesitas un código activo para retar" };
  const id = jgId(b.hash); let cod = "";
  for (let k = 0; k < 8; k++) { let c = ""; for (let i = 0; i < 4; i++) c += DU_ABC[crypto.randomInt(DU_ABC.length)]; if (!(await duGet(c))) { cod = c; break; } }
  if (!cod) return { ok: false, error: "Intenta otra vez" };
  const ks = duMezcla(DU_KEYS.slice()).slice(0, 6), cartas = []; ks.forEach((n) => { cartas.push({ n, t: "n" }); cartas.push({ n, t: "a" }); });
  const d = { a: { id, n: duNombre(b, id), h: String(b.hash) }, b: null, estado: "espera", cartas: duMezcla(cartas), hecha: {}, abiertas: [], pts: { a: 0, b: 0 }, turno: "a", ult: null, t: Date.now() };
  await duSet(cod, d); duVis.set(cod, { a: Date.now(), b: 0 }); return duPublico(cod, d, id);
}
async function duUnirse(b) {
  if (!(await chatAuth(b.hash, b.dev))) return { ok: false, error: "Necesitas un código activo para jugar" };
  const cod = String(b.cod || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4), id = jgId(b.hash), d = cod.length === 4 ? await duGet(cod) : null;
  if (!d) return { ok: false, error: "Ese reto no existe o ya venció" };
  if (d.a.id === id) return { ok: false, error: "Ese es tu propio reto: pásale el código a tu amigo" };
  if (d.b && d.b.id !== id) return { ok: false, error: "Ese reto ya tiene rival" };
  if (!d.b) { d.b = { id, n: duNombre(b, id), h: String(b.hash) }; if (d.b.n === d.a.n) d.b.n = d.b.n.slice(0, 13) + " 2"; d.estado = "jugando"; d.t = Date.now(); await duSet(cod, d); }
  duVis.set(cod, Object.assign(duVis.get(cod) || { a: Date.now(), b: 0 }, { b: Date.now() }));
  return duPublico(cod, d, id);
}
async function duEstado(cod, hash) {
  cod = String(cod || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4); const d = cod.length === 4 ? await duGet(cod) : null; if (!d) return { ok: false, error: "Ese reto no existe o ya venció" };
  const yo = jgId(hash), lado = d.a.id === yo ? "a" : d.b && d.b.id === yo ? "b" : ""; if (!lado) return { ok: false, error: "No eres parte de este duelo" };
  const v = duVis.get(cod) || { a: Date.now(), b: Date.now() }; v[lado] = Date.now(); duVis.set(cod, v);
  if (d.estado === "jugando") { const otro = lado === "a" ? "b" : "a"; if (d.turno === otro && v[otro] && Date.now() - v[otro] > 60000) { await duFin(cod, d, lado, "abandono"); await duSet(cod, d); } }
  return duPublico(cod, d, yo);
}
async function duJugada(b) {
  if (!(await chatAuth(b.hash, b.dev))) return { ok: false, error: "Necesitas un código activo" };
  const cod = String(b.cod || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4), d = cod.length === 4 ? await duGet(cod) : null; if (!d) return { ok: false, error: "Ese reto no existe o ya venció" };
  const yo = jgId(b.hash), lado = d.a.id === yo ? "a" : d.b && d.b.id === yo ? "b" : "";
  if (!lado) return { ok: false, error: "No eres parte de este duelo" };
  if (d.estado !== "jugando") return duPublico(cod, d, yo);
  if (d.turno !== lado) return Object.assign(duPublico(cod, d, yo), { aviso: "No es tu turno" });
  const i = Math.floor(+b.i); if (d.abiertas.length >= 2) d.abiertas = [];
  if (!(i >= 0 && i < 12) || d.hecha[i] || d.abiertas.includes(i)) return Object.assign(duPublico(cod, d, yo), { aviso: "Carta no válida" });
  d.abiertas.push(i);
  if (d.abiertas.length === 2) {
    const [x, y] = d.abiertas, cx = d.cartas[x], cy = d.cartas[y], ok = cx.n === cy.n && cx.t !== cy.t;
    d.ult = { a: x, b: y, ok, por: lado };
    if (ok) { d.hecha[x] = lado; d.hecha[y] = lado; d.pts[lado]++; d.abiertas = []; if (d.pts.a + d.pts.b >= 6) await duFin(cod, d, d.pts.a > d.pts.b ? "a" : d.pts.b > d.pts.a ? "b" : "empate", ""); }
    else d.turno = lado === "a" ? "b" : "a";
  }
  const v = duVis.get(cod) || { a: Date.now(), b: Date.now() }; v[lado] = Date.now(); duVis.set(cod, v);
  await duSet(cod, d); return duPublico(cod, d, yo);
}
async function chatSistema(lot, texto) {
  const m = { id: Date.now().toString(36) + crypto.randomBytes(2).toString("hex"), t: Date.now(), n: "", x: texto, s: 1 };
  for (const sala of ["todos", lot]) if (CHAT_SALAS.includes(sala)) { try { await chatPoner(sala, Object.assign({}, m)); } catch (e) {} }
}
async function chatAdminEnviar(b) {
  const sala = CHAT_SALAS.includes(b.sala) ? b.sala : "todos", x = chatLimpio(b.texto).slice(0, 400);
  if (!x) return { ok: false, error: "Escribe el mensaje" };
  const m = { id: Date.now().toString(36) + crypto.randomBytes(2).toString("hex"), t: Date.now(), n: "👑 Admin", x, a: 1 };
  await chatPoner(sala, m); return { ok: true };
}
async function chatAdminLista() {
  const out = []; for (const sala of CHAT_SALAS) (await chatSala(sala)).forEach((m) => { if (!m.s) out.push(Object.assign({ sala }, m)); });
  const mud = await chatMudos(); out.sort((a, b) => b.t - a.t);
  return { ok: true, msgs: out.slice(0, 80).map((m) => ({ sala: m.sala, id: m.id, t: m.t, n: m.n, x: m.x, a: m.a ? 1 : 0, h: m.h || "", mudo: m.h ? mud.has(m.h) : false })), enLinea: CHAT.enLinea.size };
}
async function chatAdminBorrar(b) {
  const sala = CHAT_SALAS.includes(b.sala) ? b.sala : "", id = String(b.id || ""); if (!sala || !id) return { ok: false, error: "Falta el mensaje" };
  const arr = await chatSala(sala), i = arr.findIndex((m) => m.id === id); if (i < 0) return { ok: false, error: "Ese mensaje ya no está" };
  arr.splice(i, 1);
  try { await redis(["DEL", "chat:" + sala]); if (arr.length) await redis(["RPUSH", "chat:" + sala, ...arr.slice().reverse().map((m) => JSON.stringify(m))]); await redis(["EXPIRE", "chat:" + sala, 26 * 3600]); } catch (e) {}
  CHAT.borrados = (CHAT.borrados || []).concat([{ sala, id, t: Date.now() }]).slice(-200);
  return { ok: true };
}
async function chatAdminMudo(b) {
  const h = String(b.h || ""); if (!h) return { ok: false, error: "Falta el usuario" };
  const mud = await chatMudos();
  if (b.quitar) { mud.delete(h); try { await redis(["DEL", "chatmudo:" + h]); } catch (e) {} }
  else { mud.add(h); try { await redis(["SET", "chatmudo:" + h, "1"]); } catch (e) {} }
  return { ok: true, mudo: !b.quitar };
}
let vigilando = false;
async function vigilar() {
  if (!R_URL || !R_TOK || vigilando) return;
  const hh = +horaVE().split(":")[0]; if (hh < 7 || hh > 21) return;
  vigilando = true;
  try {
    for (const lot of Object.keys(FUENTES)) {
      try {
        const r = await datos(lot, "resultados");
        if (!r.datos || !r.datos.length) continue;
        try { const items = r.datos.map((x) => [x.hora, x.num]), js = lot + "|" + hoyVE() + "|" + JSON.stringify(items);   // 24-dic: solo se escribe en Redis si el día cambió (antes se escribía cada minuto: gastaba casi todo el cupo de Upstash)
          if (GD_MEM.get(lot) !== js) { await guardarDia(lot, hoyVE(), items); GD_MEM.set(lot, js); for (const k of [...HISTCACHE.keys()]) if (k.startsWith(lot + ":")) HISTCACHE.delete(k); } } catch (e) {}
        const u = r.datos[r.datos.length - 1];
        const clave = hoyVE() + " " + u.hora + " " + u.num;
        if (ULT_MEM.get(lot) === clave) continue;   // 24-dic: ya se avisó este resultado; no se vuelve a leer Redis cada minuto
        const prev = await redis(["GET", "ult:" + lot]);
        if (prev && JSON.parse(prev).clave === clave) { ULT_MEM.set(lot, clave); continue; }
        if (M2_LOTS.includes(lot)) M2.sucio[lot] = true;   // hay un sorteo nuevo: el Modelo nuevo se recalcula
        const g = AVISO_GUIA[lot] || { A: {}, sig: {} }, a = g.A[u.num] || [u.nombre || "", ""];
        const pat = (await alertasPatron(lot, u.num, r.datos.slice(0, -1).map((x) => x.num))).concat(await alertasCruce(lot, u.num));
        let ciclo = []; try { ciclo = await cicloAviso(lot, u.num); } catch (e) {}
        let ia = null;
        if (+String(u.hora).split(":")[0] >= 19) { try { const ya = await redis(["GET", "ia:" + lot]); if (ya !== hoyVE()) { ia = await iaManana(lot); if (ia) await redis(["SET", "ia:" + lot, hoyVE()]); } } catch (e) {} }
        await redis(["SET", "ult:" + lot, JSON.stringify({ lot, clave, hora: u.hora, num: u.num, nombre: a[0], emoji: a[1], picks: (g.sig[u.num] || []).map((k) => ((g.A[k] || [])[1] || "") + " " + k), ciclo, pat, ia, ts: Date.now() })]);
        ULT_MEM.set(lot, clave);
        if (prev) { try { const hh2 = +String(u.hora).split(":")[0], mm2 = String(u.hora).split(":")[1] || "00"; await chatSistema(lot, "✅ Salió " + u.num + " " + (a[0] || u.nombre || "") + " · " + ((AVISO_GUIA[lot] || {}).nombre || lot) + " " + (((hh2 + 11) % 12) + 1) + ":" + mm2 + (hh2 >= 12 ? " p. m." : " a. m.")); } catch (e) {} }
        if (prev) await enviarAvisos(lot); // la primera vez solo se guarda, para no avisar algo viejo
      } catch (e) {}
    }
  } finally { vigilando = false; }
}
async function ultimos() {
  const lots = Object.keys(FUENTES);
  const vals = await redis(["MGET", ...lots.map((l) => "ult:" + l)]);
  const o = {}; lots.forEach((l, i) => { if (vals[i]) o[l] = Object.assign(JSON.parse(vals[i]), { lotNombre: (AVISO_GUIA[l] || {}).nombre || l }); });
  return o;
}

// ===================== HISTORIAL DE 1 AÑO =====================
// Guarda en Upstash los sorteos de cada día: clave "h:<lotería>:<AAAA-MM-DD>" = [["13:00","09"], ...]
// Al arrancar, completa poco a poco los días que falten del último año (sin apuro, para no cargar a lotoven).
const HIST_DIAS = 365;   // lo que usa el bot
const HIST_MAX = 2920;   // 8 años guardados para estudiar los datos (/api/historial?lot=x&dias=2920)
const fechaMenos = (n, hoy) => { const d = new Date((hoy || hoyVE()) + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
async function bajarDia(lot, fecha) {
  if (FUENTES[lot].histUrl) {   // 20-dic: lotería sin lotoven (Granja Millonaria): una página por día, se comprueba que la fecha de la página sea la pedida
    const r = await fetch(FUENTES[lot].histUrl + "=" + fecha, { headers: { "User-Agent": "Mozilla/5.0 (BotAnimalitos)", "Accept": "text/html" }, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) { soltar(r); return []; }
    if (!r.ok) { soltar(r); throw new Error("La página respondió " + r.status); }
    const html = await r.text(), [y, m, d] = fecha.split("-");
    if (!aTexto(html).slice(0, 6000).includes(d + "/" + m + "/" + y)) throw new Error("La página no muestra la fecha pedida");   // no se guarda: así no entra un día equivocado
    const filas = parseResultados(html, lot).map((x) => [x.hora, x.num]);
    return filas.length >= 8 ? filas : [];   // 20-dic: días con menos de 8 sorteos (página vacía o con un dato suelto) no se guardan
  }
  const url = FUENTES[lot].resultados.replace(/\/?$/, "/") + fecha + "/";
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (BotAnimalitos)", "Accept": "text/html" }, signal: AbortSignal.timeout(20000) });
  if (r.status === 404) { soltar(r); return []; }
  if (!r.ok) { soltar(r); throw new Error("La página respondió " + r.status); }
  return parseResultados(await r.text(), lot).map((x) => [x.hora, x.num]);
}
const GD_MEM = new Map(), ULT_MEM = new Map();
async function guardarDia(lot, fecha, items) { await redis(["SET", "h:" + lot + ":" + fecha, JSON.stringify(items)]); }
const HIST = { corriendo: false, hechos: 0, faltan: 0, errores: 0, ultimo: "" };
async function completarHistorial() {
  if (!R_URL || !R_TOK || HIST.corriendo) return;
  HIST.corriendo = true;
  try {
    for (const [desde, hasta] of [[1, HIST_DIAS], [HIST_DIAS + 1, HIST_MAX]]) for (const lot of Object.keys(FUENTES).filter((l) => FUENTES[l].resultados || FUENTES[l].histUrl)) {
      const fechas = []; for (let i = desde; i <= hasta; i++) fechas.push(fechaMenos(i));
      const ya = [];
      for (let i = 0; i < fechas.length; i += 100) ya.push(...(await redis(["MGET", ...fechas.slice(i, i + 100).map((f) => "h:" + lot + ":" + f)])));
      const pend = fechas.filter((f, i) => ya[i] == null && !(FUENTES[lot].desde && f < FUENTES[lot].desde));
      HIST.faltan += pend.length;
      for (const f of pend) {
        try { await guardarDia(lot, f, await bajarDia(lot, f)); HIST.hechos++; HIST.ultimo = lot + " " + f; }
        catch (e) { HIST.errores++; }
        HIST.faltan--;
        await new Promise((ok) => setTimeout(ok, 2500));
      }
    }
  } finally { HIST.corriendo = false; HISTCACHE.clear(); HRAW.clear(); }
}
const HISTCACHE = new Map(), HRAW = new Map();
// 🧠 Modelo de análisis que se reentrena solo (Activo, Granjita, Inter). Entrena en un hilo aparte (worker) con el historial guardado.
const ML_LOTS = ["activo", "granjita", "inter", "guacharo", "selva", "chaima", "monje", "ruleta", "mega", "granjamil", "guacharito"], ML_CADA_DIAS = 7, ML_KEY = "ml:modelos";
// 14-dic-2026: el modelo también mira lo que ya salió HOY en otras loterías (probado 8 años: mejora en 20 de 20 pruebas, ~1 punto)
const ML_SRC = { activo: ["granjita", "inter"], granjita: ["activo", "inter"], inter: ["activo", "granjita"], ruleta: ["activo", "granjita"], mega: ["activo", "granjita"] };
// 14-dic: Inter también aprende de estas loterías (mismos 38 animales): probado en 4 tramos, +0,8 puntos en promedio
const ML_POOL = { inter: ["activo", "granjita", "ruleta", "mega"] };
const ML_POCOS = { granjamil: 250, guacharito: 250 };   // 20-dic: loterías nuevas: se entrenan con 250 días (las demás piden 400); igual solo se publica si le ganan al azar
const ML = { corriendo: false, ultimo: null, error: "", paso: "", cache: null };
function mlEntrenarEnHilo(dias, holdout, src, extra) {
  return new Promise((ok, mal) => {
    const { Worker } = require("worker_threads");
    const w = new Worker("const {parentPort,workerData}=require('worker_threads');try{parentPort.postMessage({ok:true,r:require(workerData.f).entrenarLoteria(workerData.d,{holdout:workerData.h,src:workerData.s||[],extra:workerData.x||[]})});}catch(e){parentPort.postMessage({ok:false,e:String(e.message||e)});}", { eval: true, workerData: { f: require("path").join(__dirname, "modelo.js"), d: dias, h: holdout, s: src || [], x: extra || [] }, resourceLimits: { maxOldGenerationSizeMb: 300 } });
    const t = setTimeout(() => { w.terminate(); mal(new Error("tiempo_agotado")); }, 15 * 60000);
    w.once("message", (m) => { clearTimeout(t); m.ok ? ok(m.r) : mal(new Error(m.e)); w.terminate(); });
    w.once("error", (e) => { clearTimeout(t); mal(e); });
  });
}
async function mlCargar() {
  if (ML.cache) return ML.cache;
  try { const v = await redis(["GET", ML_KEY]); if (v) ML.cache = JSON.parse(v); } catch (e) {}
  return ML.cache;
}
async function mlReentrenar(forzar) {
  if (!R_URL || !R_TOK || ML.corriendo) return;
  const act = await mlCargar();
  const vencido = !act || Date.now() - act.t >= ML_CADA_DIAS * 86400000, faltan = ML_LOTS.filter((l) => !act || !act.modelos[l]);
  if (!forzar && !vencido && !faltan.length) return;
  const lotes = forzar || vencido ? ML_LOTS : faltan;   // si solo faltan loterías nuevas, se entrenan solo esas
  ML.corriendo = true; ML.error = "";
  try {
    const nuevo = { t: vencido || forzar || !act ? Date.now() : act.t, fecha: vencido || forzar || !act ? hoyVE() : act.fecha, modelos: Object.assign({}, act ? act.modelos : {}), metricas: Object.assign({}, act ? act.metricas : {}), descartados: {} };
    for (const lot of lotes) {
      try {
        ML.paso = lot + ": leyendo historial";
        const h = await historial(lot, HIST_MAX); h.dias = (h.dias || []).filter(([f]) => f < hoyVE());
        if (!h.dias || h.dias.length < (ML_POCOS[lot] || 400)) { ML.error = lot + ": historial insuficiente (" + (h.dias ? h.dias.length : 0) + " días)"; continue; }
        let src = []; if (ML_SRC[lot]) { ML.paso = lot + ": leyendo otras loterías"; src = []; for (const o of ML_SRC[lot]) { const ho = await historial(o, HIST_MAX); src.push((ho.dias || []).filter(([f]) => f < hoyVE())); } }
        let extra = []; if (ML_POOL[lot]) { ML.paso = lot + ": leyendo loterías para entrenar en conjunto"; for (const o of ML_POOL[lot]) { try { const ho = await historial(o, HIST_MAX), dd = (ho.dias || []).filter(([f]) => f < hoyVE()); if (dd.length < 400) continue; const s2 = []; for (const q of (ML_SRC[o] || ["activo", "granjita"])) { const hq = await historial(q, HIST_MAX); s2.push((hq.dias || []).filter(([f]) => f < hoyVE())); } extra.push({ dias: dd, src: s2 }); } catch (e) {} } }
        ML.paso = lot + ": probando con el último tramo";
        const v = await mlEntrenarEnHilo(h.dias, h.dias.length >= 900 ? 365 : h.dias.length < 400 ? 60 : 120, src, extra), m = v.metricas;
        // solo se publica si en la prueba le gana al azar y a "elegir los más frecuentes" por buen margen
        const bueno = m && m.top >= Math.max(m.azar, m.frec) + 2 && (lot === "mega" || m.dia1 >= m.azarDia + 2);   // Mega: su modelo del día no gana, se usa solo el de sorteo
        if (!bueno) { nuevo.descartados[lot] = m; continue; }
        nuevo.metricas[lot] = m;
        ML.paso = lot + ": entrenando con todo el historial";
        const f = await mlEntrenarEnHilo(h.dias, 0, src, extra);
        nuevo.modelos[lot] = { an: f.an, p: f.p, d: f.d, dias: f.dias, hasta: h.hasta };
        if (ML_SRC[lot]) nuevo.modelos[lot].src = ML_SRC[lot];
      } catch (e) { ML.error = lot + ": " + String(e.message || e); }
    }
    if (Object.keys(nuevo.modelos).length) { await redis(["SET", ML_KEY, JSON.stringify(nuevo)]); ML.cache = nuevo; ML.ultimo = nuevo.fecha; }
  } catch (e) { ML.error = String(e.message || e); }
  finally { ML.corriendo = false; ML.paso = ""; }
}

// 🧪 15-dic-2026: MODELO B (modo prueba). Mismo modelo + parejas que se atraen. No se muestra en la página ni cambia la Señal:
// cada sorteo nuevo se puntúa con el modelo actual (A) y con el B, y se anota quién lo tenía entre sus 8 primeros.
// Ver el marcador: /api/modelo/prueba  (o /api/modelo/prueba?ver=1 para verlo en tabla)
/* 🧪 Modelo B — versión LIVIANA (16-dic-2026)
   - Trabaja de noche (2 a 6 am hora de Venezuela), cuando casi no hay clientes. Variable MLB_AHORA=1 para saltarse el horario.
   - UNA lotería por vuelta (cada 10 min), nunca las 4 seguidas; las parejas se cuentan una lotería a la vez.
   - Entrenar y anotar sorteos se hace en un PROCESO aparte con límite de memoria que muere al terminar (el servidor principal no engorda).
   - Freno anti-caída: antes de trabajar anota "mlb:enCurso" en Redis; si el servidor se reinicia a mitad de trabajo, al volver
     se bloquea solo ("mlb:bloq"=1) y NO vuelve a intentarlo (así nunca entra en bucle). Para reintentar: borrar la clave mlb:bloq en Upstash.
   - Para apagarlo del todo: variable MLB_OFF=1 en Render. */
const MLB_LOTS = ["activo", "granjita", "inter", "ruleta"], MLB_KEY = "mlb:modelo", MLB = { corriendo: false, cache: null, error: "", paso: "", pts: {} };
function mlbEnHilo(tipo, datos) {
  /* se hace en un PROCESO aparte que muere al terminar: así toda su memoria vuelve al sistema y el servidor principal no engorda */
  return new Promise((ok, mal) => {
    const { spawn } = require("child_process");
    const codigo = "let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{try{const w=JSON.parse(s),M=require(process.argv[1]),d=w.d;const r=w.t==='puntuar'?M.puntuar(d.dias,d.src,d.A,d.B,d.desde,new Set(d.ya)):M.entrenarB(d.dias,{src:d.src,pp:d.pp});process.stdout.write(JSON.stringify({ok:true,r:r}));}catch(e){process.stdout.write(JSON.stringify({ok:false,e:String(e&&e.message||e)}));}});";
    const p = spawn(process.execPath, ["--max-old-space-size=300", "-e", codigo, require("path").join(__dirname, "modeloB.js")], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "", fin = false;
    const t = setTimeout(() => { if (!fin) { fin = true; p.kill("SIGKILL"); mal(new Error("tiempo_agotado")); } }, 20 * 60000);
    p.stdout.setEncoding("utf8"); p.stdout.on("data", (c) => { out += c; });
    p.once("error", (e) => { if (!fin) { fin = true; clearTimeout(t); mal(e); } });
    p.once("close", (cod) => { if (fin) return; fin = true; clearTimeout(t); try { const m = JSON.parse(out); m.ok ? ok(m.r) : mal(new Error(m.e)); } catch (e) { mal(new Error("el proceso de entrenamiento terminó con código " + cod + " (¿poca memoria?)")); } });
    p.stdin.on("error", () => {}); p.stdin.end(JSON.stringify({ t: tipo, d: datos }));
  });
}
async function mlbCargar() { if (MLB.cache) return MLB.cache; try { const v = await redis(["GET", MLB_KEY]); if (v) MLB.cache = JSON.parse(v); } catch (e) {} return MLB.cache; }
async function mlbDias(lot, conHoy) { const h = await historial(lot, HIST_MAX); return (h.dias || []).filter(([f]) => conHoy || f < hoyVE()); }
const mlbDeNoche = () => process.env.MLB_AHORA === "1" || (() => { const h = +horaVE().slice(0, 2); return h >= 2 && h < 6; })();
async function mlbCiclo() {
  if (process.env.MLB_OFF === "1") { MLB.error = "apagado (MLB_OFF=1)"; return; }
  if (!R_URL || !R_TOK) { MLB.error = "sin_redis"; return; }
  if (MLB.corriendo || ML.corriendo) { MLB.error = "ocupado"; return; }
  MLB.corriendo = true;
  try {
    // freno anti-caída (se revisa una vez por arranque)
    if ((await redis(["GET", "mlb:bloq"])) === "1") { MLB.error = "bloqueado: un trabajo anterior reinició el servidor (para reintentar, borra la clave mlb:bloq en Upstash)"; return; }
    if (!MLB.revisado) { MLB.revisado = true; const ec = await redis(["GET", "mlb:enCurso"]); if (ec) { await redis(["SET", "mlb:bloq", "1"]); await redis(["DEL", "mlb:enCurso"]); MLB.error = "bloqueado: el servidor se reinició durante «" + ec + "»"; console.log("[mlb] " + MLB.error); return; } }
    if (!mlbDeNoche()) { MLB.error = "esperando la noche (2 a 6 am hora de Venezuela)"; return; }
    MLB.intentos = (MLB.intentos || 0) + 1; MLB.ultimo = new Date().toISOString(); MLB.error = "";
    const A = await mlCargar(); if (!A || !A.modelos) { MLB.error = "sin_modelo_A"; return; }
    const MM = require("./modeloB.js");
    let B = await mlbCargar(); const nuevo = { t: Date.now(), fecha: hoyVE(), modelos: Object.assign({}, B ? B.modelos : {}) };
    // 1) entrena UNA lotería (la primera que le falte; el B se reentrena cuando el modelo actual se reentrenó)
    for (const lot of MLB_LOTS) {
      const a = A.modelos[lot], b = nuevo.modelos[lot]; if (!a) continue;
      if (b && b.deA === A.fecha) continue;
      try {
        MLB.paso = lot + ": entrenando Modelo B"; await redis(["SET", "mlb:enCurso", "entrenar " + lot]);
        const dias = await mlbDias(lot, false); if (dias.length < 400) { MLB.error = lot + ": historial insuficiente (" + dias.length + ")"; continue; }
        const src = []; for (const o of (ML_SRC[lot] || [])) src.push(await mlbDias(o, false));
        const acc = MM.paresNuevo(MM.stdDe(dias)); for (const o of MLB_LOTS) if (o !== lot) MM.paresSumar(acc, await mlbDias(o, false), null);
        const r = await mlbEnHilo("entrenar", { dias, src, pp: MM.paresFin(acc) });
        nuevo.modelos[lot] = { an: r.an, p: r.p, pp: r.pp, dias: r.dias, fecha: hoyVE(), deA: A.fecha }; if (ML_SRC[lot]) nuevo.modelos[lot].src = ML_SRC[lot];
        nuevo.t = Date.now(); await redis(["SET", MLB_KEY, JSON.stringify(nuevo)]); MLB.cache = nuevo;
        await redis(["DEL", "mlb:enCurso"]); MLB.paso = ""; return;   // una por vuelta
      } catch (e) { MLB.error = lot + ": " + String(e.message || e); console.log("[mlb] error", MLB.error); try { await redis(["DEL", "mlb:enCurso"]); } catch (_) {} return; }
    }
    B = nuevo;
    // 2) anota los sorteos nuevos de UNA lotería por vuelta, una vez al día (solo los posteriores a la fecha en que se entrenó el B)
    for (const lot of MLB_LOTS) {
      const a = A.modelos[lot], b = B.modelos[lot]; if (!a || !b) continue;
      if (MLB.pts[lot] === hoyVE()) continue;
      try {
        MLB.paso = lot + ": anotando sorteos"; await redis(["SET", "mlb:enCurso", "anotar " + lot]);
        const key = "mlb:p:" + lot, flat = (await redis(["HGETALL", key])) || [], ya = []; for (let i = 0; i < flat.length; i += 2) ya.push(flat[i]);
        const dias = await mlbDias(lot, true), src = []; for (const o of (a.src || [])) src.push(await mlbDias(o, true));
        const desde = b.fecha > (A.fecha || "") ? b.fecha : A.fecha;
        const filas = await mlbEnHilo("puntuar", { dias, src, A: a, B: b, desde, ya });
        for (const [k, y, ra, rb] of filas) await redis(["HSETNX", key, k, y + "," + ra + "," + rb]);
        MLB.pts[lot] = hoyVE(); await redis(["DEL", "mlb:enCurso"]); MLB.paso = ""; return;
      } catch (e) { MLB.error = lot + ": " + String(e.message || e); try { await redis(["DEL", "mlb:enCurso"]); } catch (_) {} return; }
    }
    MLB.error = "al día";
  } catch (e) { MLB.error = String(e.message || e); }
  finally { MLB.corriendo = false; MLB.paso = ""; }
}
async function mlbMarcador() {
  const { resumir } = require("./modeloB.js"), out = { ok: true, nota: "Modelo A = el actual. Modelo B = con parejas. Acierto = el animal que salió estaba entre los 8 primeros.", lots: {} }, todo = {};
  for (const lot of MLB_LOTS) {
    const flat = (await redis(["HGETALL", "mlb:p:" + lot])) || [], regs = {}; for (let i = 0; i < flat.length; i += 2) { regs[flat[i]] = flat[i + 1]; todo[flat[i] + "#" + lot] = flat[i + 1]; }
    out.lots[lot] = resumir(regs);
  }
  out.total = resumir(todo); out.error = MLB.error || undefined; return out;
}
function mlbHtml(m) {
  const fila = (n, r) => `<tr><td>${n}</td><td>${r.n}</td><td>${r.pctA} %</td><td>${r.pctB} %</td><td>${r.soloB} / ${r.soloA}</td></tr>`;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prueba Modelo A / B</title><body style="font-family:sans-serif;background:#10142b;color:#eee;padding:16px"><h2>🧪 Prueba: Modelo A (actual) contra Modelo B (con parejas)</h2><p>Acierto = el animal que salió estaba entre los 8 primeros. Solo cuentan sorteos que ninguno de los dos había visto.</p><table border="1" cellpadding="8" style="border-collapse:collapse"><tr><th>Lotería</th><th>Sorteos</th><th>A</th><th>B</th><th>Solo B / Solo A</th></tr>${MLB_LOTS.map((l) => fila(l, m.lots[l])).join("")}${fila("<b>TOTAL</b>", m.total)}</table><p><b>${m.total.lectura}</b></p><p style="opacity:.7">Una diferencia de medio punto necesita muchos sorteos para notarse (varios meses). No garantiza resultados.</p></body>`;
}

/* 🧪 MODELO NUEVO (en prueba) — 23-dic-2026. No toca la Señal, el Pronóstico ni los modelos A/B: solo da su propia lista y su marcador.
   Es una regresión logística (archivo modelo2.js). Marcador en vivo desde M2_INICIO: cada sorteo nuevo se anota si estaba entre los K primeros.
   Trabaja en un PROCESO aparte (muere al terminar), una lotería a la vez; si el servidor se reinicia a mitad de trabajo se bloquea solo (clave m2:bloq en Upstash).
   Para apagarlo: variable M2_OFF=1 en Render. Ver: /api/modelo2?lot=activo  ·  /api/modelo2/estado */
const M2_LOTS = ["activo", "granjita", "inter", "ruleta", "guacharo", "chaima", "selva", "monje", "mega"], M2_INICIO = "2026-12-24";
const M2_DESDE = { selva: "2026-09-07" }, M2_K = { selva: 12, guacharo: 10, monje: 10, mega: 7 };
const M2 = { res: {}, cola: [], corriendo: false, error: "", revisado: false, paso: "", sucio: {}, inicio: false };
function m2EnHilo(datos) {
  return new Promise((ok, mal) => {
    const { spawn } = require("child_process");
    const codigo = "let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{try{const M=require(process.argv[1]);process.stdout.write(JSON.stringify({ok:true,r:M.m2Correr(JSON.parse(s))}))}catch(e){process.stdout.write(JSON.stringify({ok:false,e:String(e&&e.message||e)}))}})";
    const p = spawn(process.execPath, ["--max-old-space-size=250", "-e", codigo, require("path").join(__dirname, "modelo2.js")], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "", fin = false;
    const t = setTimeout(() => { if (!fin) { fin = true; p.kill("SIGKILL"); mal(new Error("tiempo_agotado")); } }, 5 * 60000);
    p.stdout.setEncoding("utf8"); p.stdout.on("data", (c) => { out += c; });
    p.once("error", (e) => { if (!fin) { fin = true; clearTimeout(t); mal(e); } });
    p.once("close", (cod) => { if (fin) return; fin = true; clearTimeout(t); try { const m = JSON.parse(out); m.ok ? ok(m.r) : mal(new Error(m.e)); } catch (e) { mal(new Error("el proceso terminó con código " + cod)); } });
    p.stdin.on("error", () => {}); p.stdin.end(JSON.stringify(datos));
  });
}
async function m2Datos(lot) {   // arma la lista de sorteos y cuál es el próximo
  const h = await historial(lot), hoy = hoyVE(), desde = M2_DESDE[lot] || "";
  const dias = (h.dias || []).filter(([f]) => f >= desde).slice().sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const seq = []; dias.forEach(([f, it]) => it.slice().sort((a, b) => (a[0] < b[0] ? -1 : 1)).forEach((x) => seq.push([f, String(x[0]), String(x[1])])));
  const pas = dias.filter(([f]) => f < hoy).slice(-30); let sched = []; pas.forEach(([f, it]) => { if (it.length > sched.length) sched = it.map((x) => String(x[0])).sort(); });
  const hoyIt = (dias.find(([f]) => f === hoy) || [hoy, []])[1]; let nextF = hoy, nextH = sched[hoyIt.length];
  if (!nextH) { nextF = fechaMenos(-1, hoy); nextH = sched[0] || "08:00"; }
  return { seq: seq.slice(-5000), nextF, nextH, K: M2_K[lot] || 8, start: M2_INICIO };
}
async function m2Trabajar() {
  if (process.env.M2_OFF === "1") { M2.cola.length = 0; return; }   // apagado: no calcula ni toca Upstash
  if (M2.corriendo || ML.corriendo || MLB.corriendo || !M2.cola.length) return;
  M2.corriendo = true; const lot = M2.cola.shift();
  try {
    if (!M2.revisado) { M2.revisado = true; const ec = await redis(["GET", "m2:enCurso"]); if (ec) { await redis(["SET", "m2:bloq", "1"]); await redis(["DEL", "m2:enCurso"]); } }
    if (M2.bloqRev !== true && (await redis(["GET", "m2:bloq"])) !== "1") M2.bloqRev = true;
    if (M2.bloqRev !== true) { M2.error = "bloqueado: un trabajo anterior reinició el servidor (para reintentar, borra la clave m2:bloq en Upstash)"; M2.cola.length = 0; return; }
    M2.paso = lot; await redis(["SET", "m2:enCurso", lot]);
    const d = await m2Datos(lot), r = await m2EnHilo(d);
    M2.res[lot] = { key: lot + "|" + d.seq.length + "|" + (d.seq.length ? d.seq[d.seq.length - 1][2] : ""), t: Date.now(), r, proximo: { fecha: d.nextF, hora: d.nextH } }; M2.error = "";
    await redis(["DEL", "m2:enCurso"]);
  } catch (e) { M2.error = lot + ": " + String(e.message || e); try { await redis(["DEL", "m2:enCurso"]); } catch (_) {} }
  finally { M2.corriendo = false; M2.paso = ""; if (M2.cola.length) setTimeout(() => m2Trabajar().catch(() => {}), 3000); }
}
async function m2Revisar() {   // 24-dic: no lee Redis; solo mira las marcas que deja vigilar() cuando entra un sorteo nuevo (y calcula todo una vez al arrancar)
  if (process.env.M2_OFF === "1" || !R_URL || !R_TOK) return;
  if (!M2.inicio) { M2.inicio = true; for (const lot of M2_LOTS) if (!M2.cola.includes(lot)) M2.cola.push(lot); }
  for (const lot of M2_LOTS) if (M2.sucio[lot] && !M2.cola.includes(lot)) { M2.sucio[lot] = false; M2.cola.push(lot); }
  m2Trabajar().catch(() => {});
}
async function m2Respuesta(lot) {
  if (process.env.M2_OFF === "1") return { ok: false, motivo: "apagado" };
  if (!M2_LOTS.includes(lot)) return { ok: false, motivo: "lotería_no_incluida" };
  const c = M2.res[lot]; if (!M2.cola.includes(lot) && !c && !String(M2.error || "").startsWith("bloqueado")) { M2.cola.push(lot); m2Trabajar().catch(() => {}); }
  if (!c) return { ok: true, lot, cargando: true, error: M2.error || undefined };
  const r = c.r; if (!r || !r.ok) return { ok: false, motivo: (r && r.motivo) || "sin_datos", lot };
  return { ok: true, lot, inicio: r.start, proximo: c.proximo, K: r.K, top: r.top.slice(0, r.K), siguientes: r.top.slice(r.K), n: r.n, aciertos: r.hits, pct: r.n ? +(100 * r.hits / r.n).toFixed(1) : null, azar: r.azar, ultimos: r.ult, actualizado: c.t, error: M2.error || undefined };
}

async function historial(lot, nd = HIST_DIAS) {
  const ck = lot + ":" + nd, c = HISTCACHE.get(ck); if (c && Date.now() - c.t < 10 * 60000) return c.d;
  const hoy0 = hoyVE(), fechas = []; for (let i = nd; i >= 0; i--) fechas.push(fechaMenos(i, hoy0));
  let vals = [];
  const raw = HRAW.get(ck);   // 24-dic: el pasado no cambia: se guarda en memoria y solo se relee ayer y hoy (1 comando en vez de 4)
  if (raw && raw.hoy === hoy0 && Date.now() - raw.t < 6 * 3600000 && raw.vals.length === fechas.length) {
    vals = raw.vals.slice(); const m = await redis(["MGET", ...fechas.slice(-2).map((f) => "h:" + lot + ":" + f)]); vals[vals.length - 2] = m[0]; vals[vals.length - 1] = m[1]; raw.vals = vals.slice();
  } else {
    for (let i = 0; i < fechas.length; i += 100) vals.push(...(await redis(["MGET", ...fechas.slice(i, i + 100).map((f) => "h:" + lot + ":" + f)])));
    HRAW.set(ck, { t: Date.now(), hoy: hoy0, vals: vals.slice() });
  }
  const dias = []; fechas.forEach((f, i) => { if (vals[i]) { const it = JSON.parse(vals[i]); if (it.length) dias.push([f, it]); } });
  if (FUENTES[lot] && FUENTES[lot].histUrl) {   // 20-dic: Granja Millonaria: se quitan días basura (menos de 8 sorteos, o idénticos al día anterior = página repetida)
    const limpio = []; let prev = "";
    for (const [f, it] of dias) { const k = JSON.stringify(it); if (f < hoy0 && (it.length < 8 || k === prev)) continue; prev = k; limpio.push([f, it]); }
    dias.length = 0; dias.push(...limpio);
  }
  const d = { ok: true, lot, desde: dias.length ? dias[0][0] : null, hasta: dias.length ? dias[dias.length - 1][0] : null, dias, cargando: HIST.corriendo, faltan: HIST.faltan };
  HISTCACHE.set(ck, { t: Date.now(), d });
  return d;
}

// 🔗 Parejas de 8 años: para cada animal, cuántas veces salió cada uno justo después (tabla chica para la Señal del teléfono)
const PAR = new Map();
async function parejas(lot) {
  const c = PAR.get(lot); if (c && Date.now() - c.t < 12 * 3600000) return c.d;
  const h = await historial(lot, HIST_MAX);
  const seq = []; h.dias.forEach(([f, it]) => it.slice().sort((a, b) => (a[0] < b[0] ? -1 : 1)).forEach((x) => seq.push(String(x[1]))));
  const T = {}, N = {};
  for (let i = 0; i < seq.length - 1; i++) { const a = seq[i], b = seq[i + 1]; (T[a] = T[a] || {})[b] = (T[a][b] || 0) + 1; N[a] = (N[a] || 0) + 1; }
  const d = { ok: true, lot, desde: h.desde, hasta: h.hasta, n: seq.length, N, T };
  if (seq.length > 500) PAR.set(lot, { t: Date.now(), d });
  return d;
}

// 🎯 TRIPLETAS DEL DÍA (Activo y Granjita): las 10 tripletas que más se han dado (los 3 animales el mismo día).
// Probado 8 años: cada una pega ~2,0% de los días (azar 1,7% en Activo, 1,9% en Granjita).
const TRIP = new Map();
async function tripletas(lot) {
  const hoy = hoyVE(), c = TRIP.get(lot); if (c && c.dia === hoy && Date.now() - c.t < 3 * 3600000) return c.d;
  const h = await historial(lot, HIST_MAX);
  const dias = h.dias.map(([f, it]) => [f, [...new Set(it.map(x => String(x[1])))].sort()]).filter(([f, a]) => a.length >= 8 && f < hoy).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const C = new Map(), last = new Map();
  const top10 = () => { const t = []; for (const [k, v] of C) { if (t.length < 10) { t.push([k, v]); t.sort((a, b) => b[1] - a[1]); } else if (v > t[9][1]) { t[9] = [k, v]; t.sort((a, b) => b[1] - a[1]); } } return t; };
  const mes = hoy.slice(0, 7); let mn = 0, mok = 0, ayer = null, n = 0, ok = 0, sumK = 0;
  const ini = Math.max(365, dias.length - 120);   // aciertos de los últimos ~4 meses (lista de cada mañana)
  dias.forEach(([f, a], i) => {
    if (i >= ini) {
      const T = top10(), S = new Set(a), hit = T.filter(([k]) => k.split(",").every(x => S.has(x))).map(([k]) => k.split(","));
      n += T.length; ok += hit.length;
      if (f.slice(0, 7) === mes) { mn++; mok += hit.length; }
      if (i === dias.length - 1) ayer = { f, hit };
    }
    const L = a.length; sumK += L * (L - 1) * (L - 2) / 6;
    for (let x = 0; x < L; x++) for (let y = x + 1; y < L; y++) for (let z = y + 1; z < L; z++) { const k = a[x] + "," + a[y] + "," + a[z]; C.set(k, (C.get(k) || 0) + 1); last.set(k, f); }
  });
  const NA = 38, azar = dias.length ? sumK / dias.length / (NA * (NA - 1) * (NA - 2) / 6) : 0;
  const d = { ok: true, lot, desde: dias.length ? dias[0][0] : null, dias: dias.length,
    top: top10().map(([k, v]) => [k.split(","), v, last.get(k)]), mes: { dias: mn, pegadas: mok }, ayer,
    pct: n ? Math.round(ok / n * 1000) / 10 : null, azar: Math.round(azar * 1000) / 10 };
  if (dias.length > 400) TRIP.set(lot, { t: Date.now(), dia: hoy, d });
  return d;
}
async function listaCodigos() {
  const keys = (await redis(["KEYS", "cod:*"])) || [];
  const vals = keys.length ? await redis(["MGET", ...keys]) : [];
  const ahora = Date.now();
  const demos = ((await redis(["KEYS", "demo:*"])) || []).length;
  const ak = (await redis(["KEYS", "anu:*"])) || [], av = ak.length ? await redis(["MGET", ...ak]) : [];
  const anu = {}; ak.forEach((k, i) => { try { anu[k.slice(4)] = JSON.parse(av[i] || "{}"); } catch (e) { anu[k.slice(4)] = {}; } });
  const gk = (await redis(["KEYS", "gen:*"])) || [], gv = gk.length ? await redis(["MGET", ...gk]) : [];
  const gen = {}; gk.forEach((k, i) => { try { gen[k.slice(4)] = JSON.parse(gv[i] || "{}"); } catch (e) { gen[k.slice(4)] = {}; } });
  const usadoH = new Set(keys.map((k) => k.slice(4)));
  const rk = (await redis(["KEYS", "reg:gan:*"])) || [], rv = rk.length ? await redis(["MGET", ...rk]) : [];
  const regalos = rv.map((v) => { try { return JSON.parse(v); } catch (e) { return null; } }).filter(Boolean).sort((a, b) => b.t - a.t);
  return {
    anulados: Object.keys(anu).filter((h) => !usadoH.has(h)).map((h) => ({ hash: h, codigo: anu[h].codigo || (gen[h] && gen[h].codigo) || "(código sin activar)", t: anu[h].t })),
    regalos, regaloTotal: REGALO.premios, regaloProb: REGALO.prob,
    sinUsar: Object.keys(gen).filter((h) => !usadoH.has(h) && !anu[h]).map((h) => ({ hash: h, codigo: gen[h].codigo, t: gen[h].t, gen: !!gen[h].gen, dias: +gen[h].dias || DIAS })).sort((a, b) => (b.t || 0) - (a.t || 0)),
    demos,
    total: CODIGOS.size + Object.keys(gen).filter((h) => !CODIGOS.has(h)).length,
    usados: keys.map((k, i) => { const r = JSON.parse(vals[i] || "{}"); const fin = finDe(r.ini || 0, r.dias, r.extra);
      return { hash: k.slice(4), codigo: r.codigo || "(sin nombre)", ua: r.ua || "", ini: r.ini, fin, uso: r.uso, dias: r.dias || DIAS, libre: !r.dev, estado: anu[k.slice(4)] ? "anulado" : ahora > fin ? "vencido" : "activo" }; })
      .sort((a, b) => (b.ini || 0) - (a.ini || 0)),
  };
}
const ADMIN_HTML = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin · Bot de animalitos</title>
<style>body{margin:0;background:#070b18;color:#e8f1ff;font:15px/1.45 system-ui,sans-serif;padding:16px}h1{font-size:19px;color:#2ef2ff;margin:0 0 12px}
input,button{font:inherit;border-radius:10px;border:1px solid #2b3550;background:#0b1124;color:#e8f1ff;padding:9px 12px}button{cursor:pointer}
.b1{background:linear-gradient(90deg,#2ef2ff,#ff3df2);color:#05060c;border:0;font-weight:700}
.it{display:flex;gap:10px;align-items:center;border:1px solid #24304f;border-radius:12px;padding:10px;margin:8px 0;background:#0b1124;flex-wrap:wrap}
.it b{font-family:monospace;font-size:15px}.s{color:#8a9bbd;font-size:13px}.ok{color:#2dff8a}.ve{color:#ff8ea0}.li{color:#ffd23f}
.lb{margin-left:auto;border-color:rgba(255,59,92,.6);color:#ff8ea0}#msg{color:#ff8ea0;margin:8px 0}
.el{border-color:#ff3b5c;background:#2a0710;color:#ff8ea0}.rs{margin-left:auto;border-color:#2dff8a;color:#2dff8a}.an{color:#ff3b5c;font-weight:700}
.fil{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.fil button{border-radius:999px;padding:6px 12px;font-size:13.5px}.fil .on{background:#2dff8a22;border-color:#2dff8a;color:#2dff8a;font-weight:700}
.cp{margin-left:auto;border-color:#2ef2ff;color:#2ef2ff}.gbox{border-color:#2dff8a88!important}.gres{margin-top:6px;padding:8px;border-radius:10px;background:#0f2a1a;border:1px solid #2dff8a55}.gl{font-family:monospace;font-size:15px;line-height:1.7}.gres .cp{margin:6px 0 0}
.dz{font-size:11.5px;font-weight:800;padding:2px 8px;border-radius:999px;border:1px solid #2b3550;color:#8a9bbd;vertical-align:middle}.dz.d2,.dz.d4{color:#ff9fd8;border-color:#ff9fd888}.dz.d14{color:#2ef2ff;border-color:#2ef2ff88}.dz.d30{color:#ffd76a;border-color:#ffd76a88}
.rbox{border-color:#ffd76a88!important;background:#1a0f05}.abox{display:block}.abox summary{cursor:pointer;color:#8a9bbd}.abox textarea{width:100%;box-sizing:border-box;min-height:80px;margin:8px 0;border-radius:10px;background:#0b1124;color:#e8f1ff;border:1px solid #2b3550;font:inherit}
.ebox{border:1px dashed #ff3b5c88;border-radius:12px;padding:10px;margin:10px 0;display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ebox input{flex:1;min-width:150px}</style></head><body>
<h1>◆ Códigos · Bot de animalitos</h1>
<div id="login"><input id="cl" type="password" placeholder="Clave de administrador"> <button class="b1" id="en">Entrar</button><div id="msg"></div></div>
<div id="pan" style="display:none"><div class="s" id="res"></div><div class="ebox rbox" id="reg"></div>
<div class="ebox gbox"><span>➕ Generar códigos nuevos:</span><input id="gn" type="number" min="1" max="50" value="5" style="max-width:70px;flex:none"><span>de</span><select id="gd" style="font:inherit;border-radius:10px;border:1px solid #2b3550;background:#0b1124;color:#e8f1ff;padding:9px 10px"><option value="2">2 días</option><option value="4">4 días</option><option value="7" selected>7 días</option><option value="14">14 días</option><option value="30">30 días</option></select><button class="b1" id="gbtn">Generar</button><div id="gout" style="width:100%"></div></div>
<div class="ebox gbox"><span>🎁 Regalar</span><input id="rd" type="number" min="1" max="60" value="2" style="max-width:70px;flex:none"><span>días a</span><select id="rm" style="font:inherit;border-radius:10px;border:1px solid #2b3550;background:#0b1124;color:#e8f1ff;padding:9px 10px"><option value="activos">todos los clientes activos</option><option value="recientes">activos + vencidos hace 7 días o menos</option><option value="uno">un solo código</option></select><input id="rc" placeholder="BOT-XXXX-XXXX" style="display:none"><button class="b1" id="rbtn">Regalar</button><span class="s" id="rmsg" style="width:100%"></span></div>
<div class="ebox"><span>📢 Mandar un mensaje a todos (les llega como notificación a los que tienen los avisos activados):</span><textarea id="mtx" rows="3" style="width:100%;box-sizing:border-box;margin:6px 0;border-radius:10px;padding:8px;background:#0b1020;color:#e8f1ff;border:1px solid #2a3558;font:inherit">📢 Número de WhatsApp de soporte: escríbenos solo al +58 412-6212622</textarea><button class="b1" id="mbtn">📢 Enviar mensaje a todos</button><span class="s" id="mmsg"></span></div>
<details class="ebox" id="chbox"><summary>💬 Chat general · <span id="chon">…</span></summary><div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0"><select id="chs" style="font:inherit;border-radius:10px;border:1px solid #2b3550;background:#0b1124;color:#e8f1ff;padding:8px"><option value="todos">Todos</option><option value="activo">Lotto Activo</option><option value="granjita">Granjita</option><option value="guacharo">Guácharo</option><option value="chaima">Chaima</option><option value="selva">Selva Plus</option><option value="monje">Monje Millonario</option><option value="ruleta">Ruleta Activa</option><option value="inter">Inter</option></select><input id="chtx" placeholder="Escribe como 👑 Admin" style="flex:1;min-width:180px"><button class="b1" id="chbtn">Enviar</button><button class="b1" id="chrec">🔄</button></div><span class="s" id="chmsg"></span><div id="chlis" style="max-height:420px;overflow:auto"></div></details>
<div class="ebox"><span>📲 Avisar a todos que hay versión nueva del bot (solo a los que tienen los avisos activados):</span><button class="b1" id="vbtn">📲 Avisar actualización</button><span class="s" id="vmsg"></span></div>
<div class="ebox"><span>🚫 Eliminar un código (aunque no esté activado):</span><input id="ecod" placeholder="BOT-XXXX-XXXX"><button class="el" id="ebtn">Eliminar</button><span class="s" id="emsg"></span></div>
<details class="ebox" id="rfbox"><summary>🤝 Referidos · <span id="rfn">…</span></summary><div id="rflis" style="width:100%"></div></details>
<div class="fil" id="fil"></div>
<input id="bus" placeholder="Buscar código" style="width:100%;margin:6px 0;box-sizing:border-box"><div id="lis"></div>
<details class="ebox abox"><summary>📋 Agregar a "Sin usar" los códigos que ya tenías (pega la lista)</summary><textarea id="atx" placeholder="BOT-XXXX-XXXX&#10;BOT-XXXX-XXXX"></textarea><button class="b1" id="abtn">Guardar en mi lista</button><span class="s" id="amsg"></span></details></div>
<script>
let C=sessionStorage.getItem("cl")||"";const f=d=>new Date(d).toLocaleString("es-VE",{day:"2-digit",month:"2-digit",hour:"numeric",minute:"2-digit"});
async function api(p,b){const r=await fetch(p,{method:b?"POST":"GET",headers:{"X-Clave":C,"Content-Type":"application/json"},body:b?JSON.stringify(b):undefined});if(r.status===401)throw new Error("Clave incorrecta");const j=await r.json();if(j.error)throw new Error(j.error);return j;}
let D=null, FIL="uso";
async function cargar(){try{D=await api("/admin/api/lista");sessionStorage.setItem("cl",C);document.getElementById("login").style.display="none";document.getElementById("pan").style.display="";pintar();}catch(e){document.getElementById("msg").textContent=e.message;}}
function copiar(t,b){const ok=()=>{const o=b.textContent;b.textContent="✅ Copiado";setTimeout(()=>b.textContent=o,1500);};try{navigator.clipboard.writeText(t).then(ok,()=>{prompt("Copia:",t);});}catch(e){prompt("Copia:",t);}}
function pintar(){const q=document.getElementById("bus").value.trim().toUpperCase();
const U=D.usados, SU=D.sinUsar||[], AN=D.anulados||[];
const uso=U.filter(x=>x.estado==="activo"), ven=U.filter(x=>x.estado==="vencido"), elim=U.filter(x=>x.estado==="anulado");
const nEl=elim.length+AN.length, nSin=Math.max(0,D.total-U.length-AN.length);
const RG=D.regalos||[];document.getElementById("reg").innerHTML='<div style="width:100%"><b>🎁 Regalo de Navidad:</b> '+RG.length+' de '+(D.regaloTotal||10)+' premios entregados · probabilidad 1 en '+(D.regaloProb||200)+(RG.length?'<div class="s" style="margin-top:4px">'+RG.map(x=>'🏆 <b>'+x.codigo+'</b> · '+f(x.t)+' · '+(x.ua||"")+(x.donde==="entrada"?" · gente nueva":(x.donde==="bot"?" · cliente":""))).join("<br>")+'</div>':'<div class="s">Todavía nadie ha ganado.</div>')+'</div>';
document.getElementById("res").textContent=D.total+" códigos · "+uso.length+" en uso ahora · "+ven.length+" vencidos · "+nEl+" eliminados · "+nSin+" sin usar · "+(D.demos||0)+" pruebas gratis";
const T=[["uso","🟢 En uso",uso.length],["sin","🆕 Sin usar",SU.length],["ven","⏰ Vencidos",ven.length],["eli","🚫 Eliminados",nEl],["tod","Todos",""]];
document.getElementById("fil").innerHTML=T.map(t=>'<button data-f="'+t[0]+'" class="'+(FIL===t[0]?"on":"")+'">'+t[1]+(t[2]!==""?" ("+t[2]+")":"")+'</button>').join("");
document.querySelectorAll("#fil button").forEach(b=>b.onclick=()=>{FIL=b.dataset.f;pintar();});
const m=x=>!q||String(x.codigo).includes(q);
const fU=x=>'<div class="it"><div><b>'+x.codigo+'</b> <span class="dz d'+(x.dias||7)+'">'+(x.dias||7)+' días</span><div class="s">'+(x.libre?"liberado, esperando otro dispositivo":(x.ua||"dispositivo"))+' · desde '+f(x.ini)+'</div></div>'+(x.estado==="anulado"?'<div class="an">🚫 Eliminado</div><button class="rs" data-h="'+x.hash+'">Restaurar</button>':'<div class="'+(x.estado==="vencido"?"ve":(x.libre?"li":"ok"))+'">'+(x.estado==="vencido"?"Vencido "+f(x.fin):"Activo · vence "+f(x.fin))+'</div>'+(x.libre||x.estado==="vencido"?"":'<button class="lb" data-h="'+x.hash+'">Liberar</button>')+'<button class="el" data-h="'+x.hash+'">Eliminar</button>')+'</div>';
const fS=x=>'<div class="it"><div><b>'+x.codigo+'</b> <span class="dz d'+(x.dias||7)+'">'+(x.dias||7)+' días</span><div class="s">Nunca activado · '+(x.gen?"creado ":"agregado ")+(x.t?f(x.t):"")+'</div></div><button class="cp" data-c="'+x.codigo+'">⧉ Copiar</button><button class="el" data-h="'+x.hash+'">Eliminar</button></div>';
const fA=x=>'<div class="it"><div><b>'+x.codigo+'</b><div class="s">sin activar · eliminado '+(x.t?f(x.t):"")+'</div></div><div class="an">🚫 Eliminado</div><button class="rs" data-h="'+x.hash+'">Restaurar</button></div>';
let h="";
if(FIL==="uso") h=uso.filter(m).map(fU).join("")||'<div class="s">Nadie está usando un código ahora mismo.</div>';
else if(FIL==="sin") h=(SU.filter(m).map(fS).join("")||'<div class="s">No hay códigos sin usar en tu lista. Genera nuevos arriba o pega los que ya tenías abajo.</div>')+(nSin>SU.length?'<div class="s" style="margin:6px 0">Hay '+(nSin-SU.length)+' códigos más sin usar que no están en tu lista (de los que te mandaron antes). Pégalos abajo para verlos aquí.</div>':"");
else if(FIL==="ven") h=ven.filter(m).map(fU).join("")||'<div class="s">No hay códigos vencidos.</div>';
else if(FIL==="eli") h=(elim.filter(m).map(fU).join("")+AN.filter(m).map(fA).join(""))||'<div class="s">No hay códigos eliminados.</div>';
else h=(U.filter(m).map(fU).join("")+SU.filter(m).map(fS).join("")+AN.filter(m).map(fA).join(""))||'<div class="s">Sin códigos.</div>';
document.getElementById("lis").innerHTML=h;
document.querySelectorAll(".it .cp").forEach(b=>b.onclick=()=>copiar(b.dataset.c,b));
document.querySelectorAll(".it .el").forEach(b=>b.onclick=async()=>{if(!confirmar(b,"Eliminar"))return;await api("/admin/api/eliminar",{hash:b.dataset.h});cargar();});
document.querySelectorAll(".rs").forEach(b=>b.onclick=async()=>{if(!confirmar(b,"Restaurar"))return;await api("/admin/api/restaurar",{hash:b.dataset.h});cargar();});
document.querySelectorAll(".lb").forEach(b=>b.onclick=async()=>{if(!confirmar(b))return;await api("/admin/api/liberar",{hash:b.dataset.h});cargar();});}
document.getElementById("rm").onchange=e=>{document.getElementById("rc").style.display=e.target.value==="uno"?"":"none";};
document.getElementById("rbtn").onclick=async()=>{const m=document.getElementById("rmsg"),d=+document.getElementById("rd").value||0,mo=document.getElementById("rm").value,c=document.getElementById("rc").value;
if(d<1||d>60){m.textContent="Escribe de 1 a 60 días.";return;} if(mo==="uno"&&!c.trim()){m.textContent="Escribe el código.";return;}
if(!confirm("¿Regalar "+d+" día"+(d>1?"s":"")+" a "+(mo==="uno"?"el código "+c:mo==="activos"?"todos los clientes activos":"los activos y los vencidos hace 7 días o menos")+"?"))return;
m.textContent="Regalando…";try{const r=await api("/admin/api/regalar",{dias:d,modo:mo,codigo:c});if(!r.ok){m.textContent="❌ "+(r.error||"No se pudo");return;}
m.textContent="✅ "+r.dias+" día"+(r.dias>1?"s":"")+" regalado"+(r.dias>1?"s":"")+" a "+r.clientes+" cliente"+(r.clientes===1?"":"s")+(r.reactivados?" ("+r.reactivados+" reactivado"+(r.reactivados>1?"s":"")+")":"")+".";cargar();}catch(e){m.textContent="❌ "+e.message;}};

async function chCargar(){const L=document.getElementById("chlis");try{const j=await api("/admin/api/chat-lista");document.getElementById("chon").textContent=j.enLinea+" en línea";L.innerHTML="";if(!j.msgs.length){L.textContent="Todavía no hay mensajes de clientes en las últimas 24 h.";return;}j.msgs.forEach(function(m){const d=document.createElement("div");d.style.cssText="border:1px solid #2a3558;border-radius:10px;padding:6px 8px;margin:4px 0";const cab=document.createElement("div");cab.style.cssText="font-size:12px;color:#8fa3c8";cab.textContent=(m.a?"👑 Admin":m.n)+" · "+m.sala+" · "+f(m.t)+(m.mudo?" · 🔇 silenciado":"");const tx=document.createElement("div");tx.textContent=m.x;const bb=document.createElement("div");bb.style.marginTop="4px";const b1=document.createElement("button");b1.className="el";b1.textContent="🗑️ Borrar";b1.onclick=async function(){if(!confirm("¿Borrar este mensaje?"))return;try{await api("/admin/api/chat-borrar",{sala:m.sala,id:m.id});chCargar();}catch(e){alert(e.message);}};bb.appendChild(b1);if(m.h){const b2=document.createElement("button");b2.className="el";b2.style.marginLeft="6px";b2.textContent=m.mudo?"🔊 Quitar silencio":"🔇 Silenciar";b2.onclick=async function(){if(!m.mudo&&!confirm("¿Silenciar a "+m.n+"? Ya no podrá escribir en el chat."))return;try{await api("/admin/api/chat-mudo",{h:m.h,quitar:m.mudo});chCargar();}catch(e){alert(e.message);}};bb.appendChild(b2);}d.appendChild(cab);d.appendChild(tx);d.appendChild(bb);L.appendChild(d);});}catch(e){L.textContent=e.message;}}
document.getElementById("chbox").addEventListener("toggle",function(){if(this.open)chCargar();});
document.getElementById("chrec").onclick=chCargar;
document.getElementById("chbtn").onclick=async function(){const t=document.getElementById("chtx").value.trim(),m=document.getElementById("chmsg");if(!t)return;try{await api("/admin/api/chat-enviar",{sala:document.getElementById("chs").value,texto:t});document.getElementById("chtx").value="";m.textContent="✅ Enviado";chCargar();}catch(e){m.textContent=e.message;}};
document.getElementById("mbtn").onclick=async()=>{const m=document.getElementById("mmsg"),b=document.getElementById("mbtn"),t=document.getElementById("mtx").value.trim();if(!t){m.textContent="Escribe el mensaje";return;}if(!confirm("¿Enviar a todos este mensaje?\\n\\n"+t))return;b.disabled=true;m.textContent="Enviando…";try{const r=await api("/admin/api/avisar-mensaje",{texto:t});m.textContent=r.ok?"✅ Mensaje enviado a "+r.enviados+" teléfono"+(r.enviados===1?"":"s")+".":"❌ "+(r.error||"No se pudo");}catch(e){m.textContent="❌ "+e.message;}b.disabled=false;};
document.getElementById("vbtn").onclick=async()=>{const m=document.getElementById("vmsg"),b=document.getElementById("vbtn");if(!confirm("¿Enviar a todos el aviso: Hay una versión nueva del bot, ábrelo?"))return;b.disabled=true;m.textContent="Enviando…";try{const r=await api("/admin/api/avisar-version",{});m.textContent=r.ok?"✅ Aviso enviado a "+r.enviados+" teléfono"+(r.enviados===1?"":"s")+".":"❌ No se pudo";}catch(e){m.textContent="❌ "+e.message;}b.disabled=false;};
document.getElementById("gbtn").onclick=async()=>{const b=document.getElementById("gbtn"),o=document.getElementById("gout"),n=+document.getElementById("gn").value||0;if(n<1||n>50){o.innerHTML='<div class="ve">Escribe un número del 1 al 50.</div>';return;}b.disabled=true;o.innerHTML='<div class="s">Generando…</div>';
try{const dd=+document.getElementById("gd").value||7;const r=await api("/admin/api/generar",{n,dias:dd});const L=r.codigos||[];o.innerHTML='<div class="gres"><div class="ok"><b>✅ '+L.length+' código'+(L.length>1?"s":"")+' nuevo'+(L.length>1?"s":"")+' de '+(r.dias||dd)+' días listo'+(L.length>1?"s":"")+' (funcionan ya):</b></div><div class="gl">'+L.join("<br>")+'</div><button class="cp" id="gcp">⧉ Copiar '+(L.length>1?"los "+L.length:"")+'</button></div>';document.getElementById("gcp").onclick=e=>copiar(L.join("\\n"),e.target);FIL="sin";cargar();}catch(e){o.innerHTML='<div class="ve">'+e.message+'</div>';}b.disabled=false;};
document.getElementById("abtn").onclick=async()=>{const m=document.getElementById("amsg"),t=document.getElementById("atx").value;if(!t.trim()){m.textContent="Pega los códigos primero";return;}
try{const r=await api("/admin/api/agregar",{texto:t});m.textContent="✅ "+r.agregados+" agregados"+(r.ya?" · "+r.ya+" ya estaban":"")+(r.malos.length?" · ❌ no existen: "+r.malos.join(", "):"");document.getElementById("atx").value="";FIL="sin";cargar();}catch(e){m.textContent=e.message;}};
function confirmar(b,t){t=t||"Liberar";if(b.dataset.c)return true;b.dataset.c=1;b.textContent="¿Seguro? Toca otra vez";setTimeout(()=>{b.dataset.c="";b.textContent=t},4000);return false;}
document.getElementById("ebtn").onclick=async()=>{const b=document.getElementById("ebtn"),m=document.getElementById("emsg"),c=document.getElementById("ecod").value.trim();if(!c){m.textContent="Escribe el código";return;}if(!confirmar(b,"Eliminar"))return;try{await api("/admin/api/eliminar",{codigo:c});m.textContent="✅ "+c.toUpperCase()+" eliminado";document.getElementById("ecod").value="";cargar();}catch(e){m.textContent=e.message;}};
document.getElementById("en").onclick=()=>{C=document.getElementById("cl").value;cargar();};
document.getElementById("bus").oninput=pintar; if(C)cargar();
async function rfCargar(){var L=document.getElementById("rflis");try{var j=await api("/admin/api/referidos");var p=j.lista.filter(function(x){return x.pendientes>0||x.gpendientes>0}).length;document.getElementById("rfn").textContent=p+" por aprobar";L.innerHTML="";if(!j.lista.length){L.innerHTML='<div class="s">Todavía nadie ha invitado a nadie.</div>';return;}j.lista.forEach(function(x){var d=document.createElement("div");d.className="it";d.innerHTML='<div><b>'+x.codigo+'</b><div class="s">Compraron código: '+x.n+' · premios dados: '+x.pagados+'<br>Tocaron entrar al grupo: '+x.g+' · premios dados: '+x.gpagados+'</div></div>';function btn(tipo,txt,cant,dias){var b=document.createElement("button");b.className="rs";b.textContent=txt;b.onclick=async function(){if(!confirm("¿Dar "+dias+" días gratis al código "+x.codigo+"?"))return;try{var r=await api("/admin/api/referidos-dar",{hash:x.hash,tipo:tipo});if(!r.ok){alert(r.error||"No se pudo");return;}if(r.nuevo){prompt("Código nuevo de "+r.dias+" días para entregar (cópialo):",r.codigo);}rfCargar();}catch(e){alert(e.message);}};d.appendChild(b);}if(x.pendientes>0)btn("act","🎁 Dar "+j.dias+" días (compra) x"+x.pendientes,x.pendientes,j.dias);if(x.gpendientes>0)btn("grp","🎁 Dar "+j.gdias+" días (grupo) x"+x.gpendientes,x.gpendientes,j.gdias);L.appendChild(d);});}catch(e){L.textContent=e.message;}}
document.getElementById("rfbox").addEventListener("toggle",function(){if(this.open)rfCargar();});
</script></body></html>`;


// ===================== ⚽ FÚTBOL (football-data.org, plan gratis) =====================
// Variable en Render (Environment): FOOTBALL_DATA_KEY
// Descarga las temporadas 1 vez cada 12 horas y los partidos de -3 a +4 días cada 30 min (solo cuando alguien abre la pestaña).
// Nada en vivo: solo pronósticos antes del partido y el resultado final después.
const FD_KEY = process.env.FOOTBALL_DATA_KEY || "";
const FUT_COMPS = { CL: "Champions", PL: "Premier League", PD: "LaLiga", SA: "Serie A", BL1: "Bundesliga", FL1: "Ligue 1", DED: "Eredivisie", PPL: "Portugal", BSA: "Brasil", GSL: "Grecia", TSL: "Turquía", ELC: "Championship (Inglaterra 2ª)", SPL: "Arabia Saudita", JPN: "Japón (J1)", AUS: "Australia (A-League)", CHN: "China (Superliga)", KOR: "Corea (K League 1)", COL: "Colombia", ARG: "Argentina", MEX: "México (Liga MX)",
  CDR: "Copa del Rey", CIT: "Coppa Italia", FAC: "FA Cup", EFL: "Copa de la Liga inglesa", DFB: "Copa de Alemania", CDF: "Copa de Francia" };
const FUT_FD = ["CL", "PL", "PD", "SA", "BL1", "FL1", "DED", "PPL", "BSA", "ELC"];   // las que vienen de football-data.org
const FUT_PRIOR = { PL: 0, PD: -0.08, SA: -0.08, BL1: -0.1, FL1: -0.18, PPL: -0.25, DED: -0.25, BSA: -0.2, GSL: -0.3, TSL: -0.28, ELC: -0.3, SPL: -0.3, JPN: -0.25, AUS: -0.3, CHN: -0.35, KOR: -0.3, COL: -0.3, ARG: -0.25, MEX: -0.2, OTRO: -0.4, COPA: -0.5 };   // COPA = equipo de división baja que solo aparece en copa (sin datos)
const FUT_LR = 0.05, FUT_LR_LIGA = 0.03, FUT_LRC = 0.02;   // probado: en ligas funciona mejor cambiar más despacio; Champions igual
const FUT = { matches: new Map(), teams: {}, full: {}, meta: {}, preds: {}, model: null, cargado: false, ocupado: false, winAt: 0, builtAt: 0, err: "" };

let fdUlt = 0, fdCola = Promise.resolve();
async function fdReal(path) {
  if (!FD_KEY) throw new Error("sin_clave");
  const espera = fdUlt + (+process.env.FD_GAP || 6500) - Date.now();          // plan gratis: 10 consultas por minuto
  if (espera > 0) await new Promise(r => setTimeout(r, espera));
  fdUlt = Date.now();
  const r = await fetch("https://api.football-data.org/v4" + path, { headers: { "X-Auth-Token": FD_KEY }, signal: AbortSignal.timeout(25000) });
  if (r.status === 429) { soltar(r); fdUlt = Date.now() + 60000; throw new Error("limite"); }
  if (!r.ok) { soltar(r); throw new Error("fd_" + r.status); }
  return r.json();
}
function fd(path) { const p = fdCola.then(() => fdReal(path)); fdCola = p.catch(() => {}); return p; }

function futCompacta(m, comp) {
  const s = m.score || {};
  const ft = (s.regularTime && s.regularTime.home != null) ? s.regularTime : (s.fullTime || {});   // resultado a los 90 minutos
  const h = m.homeTeam || {}, a = m.awayTeam || {};
  if (h.id) FUT.teams[h.id] = h.shortName || h.name || FUT.teams[h.id] || "?";
  if (h.id && h.name) FUT.full[h.id] = h.name; if (a.id && a.name) FUT.full[a.id] = a.name;
  if (a.id) FUT.teams[a.id] = a.shortName || a.name || FUT.teams[a.id] || "?";
  return { id: m.id, d: m.utcDate, c: comp || (m.competition && m.competition.code), h: h.id, a: a.id, st: m.status, hg: ft.home, ag: ft.away, stg: m.stage || "" };
}
const futRedis = async (cmd) => { try { return await redis(cmd); } catch (e) { return null; } };

async function futCargar() {
  if (FUT.cargado) return;
  FUT.cargado = true;
  try {
    const [meta, teams, preds, full] = await Promise.all([futRedis(["GET", "fut:meta"]), futRedis(["GET", "fut:teams"]), futRedis(["GET", "fut:preds"]), futRedis(["GET", "fut:full"])]);
    FUT.full = full ? JSON.parse(full) : {};
    FUT.meta = meta ? JSON.parse(meta) : {};
    FUT.teams = teams ? JSON.parse(teams) : {};
    FUT.preds = preds ? JSON.parse(preds) : {};
    const claves = Object.keys(FUT.meta.keys || {});
    if (claves.length) {
      const vals = await futRedis(["MGET", ...claves]) || [];
      vals.forEach(v => { if (v) JSON.parse(v).forEach(m => FUT.matches.set(m.id, m)); });
    }
    FUT.builtAt = FUT.meta.at || 0;
    await grCargar();
    await trCargar();
    try { await ksaCargar(); } catch (e) {}
    try { await asiaCargar(); } catch (e) {}
    futModelo();
  } catch (e) { FUT.err = String(e.message || e); }
}

// Descarga la temporada actual de cada liga (y la anterior, 1 vez por semana)
async function futTemporadas() {
  if (!FD_KEY || FUT.ocupado) return;
  FUT.ocupado = true;
  try {
    await futCargar();
    FUT.meta.keys = FUT.meta.keys || {}; FUT.meta.prev = FUT.meta.prev || {};
    for (const comp of FUT_FD) {
      let j;
      try { j = await fd("/competitions/" + comp + "/matches"); } catch (e) { FUT.err = comp + ": " + e.message; if (e.message === "limite") break; continue; }
      const ms = (j.matches || []);
      const temp = parseInt((j.filters && j.filters.season) || (ms[0] && ms[0].season && String(ms[0].season.startDate).slice(0, 4)), 10);
      const lista = ms.map(m => futCompacta(m, comp));
      lista.forEach(m => FUT.matches.set(m.id, m));
      const k = "fut:m:" + comp + ":" + temp;
      FUT.meta.keys[k] = Date.now();
      await futRedis(["SET", k, JSON.stringify(lista)]);
      if (temp && (!FUT.meta.prev[comp] || Date.now() - FUT.meta.prev[comp] > 7 * 86400000)) {
        try {
          const jp = await fd("/competitions/" + comp + "/matches?season=" + (temp - 1));
          const lp = (jp.matches || []).map(m => futCompacta(m, comp));
          lp.forEach(m => FUT.matches.set(m.id, m));
          const kp = "fut:m:" + comp + ":" + (temp - 1);
          FUT.meta.keys[kp] = Date.now();
          await futRedis(["SET", kp, JSON.stringify(lp)]);
        } catch (e) { if (e.message === "limite") break; }
        FUT.meta.prev[comp] = Date.now();
      }
    }
    // Solo se guardan las 2 temporadas más nuevas de cada liga
    const porComp = {};
    Object.keys(FUT.meta.keys).forEach(k => { const [, , c, t] = k.split(":"); (porComp[c] = porComp[c] || []).push(+t); });
    for (const c in porComp) { porComp[c].sort((x, y) => y - x).slice(2).forEach(t => { delete FUT.meta.keys["fut:m:" + c + ":" + t]; futRedis(["DEL", "fut:m:" + c + ":" + t]); }); }
    FUT.meta.at = Date.now(); FUT.builtAt = FUT.meta.at;
    await futRedis(["SET", "fut:meta", JSON.stringify(FUT.meta)]);
    await futRedis(["SET", "fut:teams", JSON.stringify(FUT.teams)]);
    await futRedis(["SET", "fut:full", JSON.stringify(FUT.full)]);
    futModelo();
  } finally { FUT.ocupado = false; }
}

// ===================== 🇬🇷 GRECIA (Superliga) =====================
// football-data.org no trae Grecia gratis. Los partidos salen de API-Football si hay clave
// (variable en Render: API_FOOTBALL_KEY, plan gratis 100 consultas/día) y si no, o si falla, de ESPN (sin clave).
// Historial: temporadas 2023-2026 de football-data.co.uk (archivos del dueño) + lo que se va jugando (Redis "fut:gr").
const AF_KEY = process.env.API_FOOTBALL_KEY || "";
const GR_HIST = [["2023-08-18","Volos NFC","Lamia",2,2],["2023-08-20","Olympiakos","Panserraikos",2,0],["2023-08-20","PAOK","Asteras Tripolis",3,0],["2023-08-20","OFI Crete","Aris",3,2],["2023-08-20","Giannina","Kifisia",3,0],["2023-08-25","Panetolikos","Giannina",0,0],["2023-08-26","Panathinaikos","Volos NFC",3,0],["2023-08-26","AEK","Panserraikos",1,1],["2023-08-26","Asteras Tripolis","OFI Crete",3,0],["2023-08-27","Lamia","Aris",1,0],["2023-08-27","PAOK","Kifisia",2,1],["2023-08-27","Olympiakos","Atromitos",4,0],["2023-09-01","Kifisia","Atromitos",2,1],["2023-09-02","Panserraikos","Panetolikos",1,1],["2023-09-03","Aris","Asteras Tripolis",3,2],["2023-09-03","OFI Crete","PAOK",1,0],["2023-09-03","Olympiakos","Lamia",4,0],["2023-09-03","Volos NFC","AEK",2,3],["2023-09-03","Giannina","Panathinaikos",0,1],["2023-09-16","Lamia","OFI Crete",2,2],["2023-09-16","Panetolikos","Panathinaikos",0,5],["2023-09-17","PAOK","Aris",0,0],["2023-09-17","AEK","Olympiakos",1,1],["2023-09-17","Asteras Tripolis","Giannina",2,2],["2023-09-17","Kifisia","Panserraikos",4,4],["2023-09-18","Atromitos","Volos NFC",1,1],["2023-09-23","OFI Crete","Atromitos",1,1],["2023-09-23","Panserraikos","Lamia",2,0],["2023-09-24","Olympiakos","Kifisia",4,0],["2023-09-24","Aris","Panetolikos",3,0],["2023-09-24","Volos NFC","Asteras Tripolis",1,2],["2023-09-24","Giannina","PAOK",1,3],["2023-09-25","Panathinaikos","AEK",1,2],["2023-09-27","Kifisia","Lamia",1,1],["2023-09-27","Olympiakos","Aris",4,1],["2023-09-27","PAOK","Volos NFC",3,0],["2023-09-27","Panetolikos","OFI Crete",1,1],["2023-09-28","Panserraikos","Giannina",3,2],["2023-09-28","Asteras Tripolis","Panathinaikos",1,4],["2023-09-28","AEK","Atromitos",2,1],["2023-10-01","Lamia","Panetolikos",1,0],["2023-10-01","Panathinaikos","PAOK",2,2],["2023-10-01","Aris","Kifisia",1,1],["2023-10-01","Giannina","Olympiakos",0,3],["2023-10-02","Atromitos","Asteras Tripolis",0,0],["2023-10-02","OFI Crete","AEK",2,0],["2023-10-08","AEK","Panetolikos",3,0],["2023-10-08","Panathinaikos","Atromitos",5,0],["2023-10-20","Lamia","Giannina",2,1],["2023-10-21","Aris","Panserraikos",1,0],["2023-10-21","Panetolikos","Volos NFC",2,0],["2023-10-22","Asteras Tripolis","AEK",0,3],["2023-10-22","Kifisia","OFI Crete",0,0],["2023-10-22","Olympiakos","Panathinaikos",0,3],["2023-10-22","PAOK","Atromitos",2,0],["2023-10-28","Atromitos","Panetolikos",3,2],["2023-10-28","Volos NFC","Kifisia",2,1],["2023-10-29","Asteras Tripolis","Lamia",0,1],["2023-10-29","Panathinaikos","Panserraikos",5,0],["2023-10-29","Aris","Giannina",2,0],["2023-10-30","AEK","PAOK",2,0],["2023-10-30","OFI Crete","Olympiakos",0,2],["2023-11-04","Kifisia","AEK",1,1],["2023-11-04","Lamia","Panathinaikos",1,2],["2023-11-05","Panetolikos","Asteras Tripolis",0,1],["2023-11-05","Giannina","Volos NFC",1,1],["2023-11-05","Olympiakos","PAOK",2,4],["2023-11-05","Aris","Atromitos",1,3],["2023-11-06","Panserraikos","OFI Crete",2,1],["2023-11-11","OFI Crete","Giannina",1,1],["2023-11-11","Atromitos","Panserraikos",1,1],["2023-11-11","Volos NFC","Aris",0,2],["2023-11-12","PAOK","Panetolikos",2,1],["2023-11-12","AEK","Lamia",3,0],["2023-11-12","Kifisia","Panathinaikos",0,1],["2023-11-12","Asteras Tripolis","Olympiakos",0,2],["2023-11-24","OFI Crete","Volos NFC",1,1],["2023-11-25","Olympiakos","Panetolikos",3,1],["2023-11-25","PAOK","Panserraikos",5,0],["2023-11-26","Kifisia","Asteras Tripolis",1,3],["2023-11-26","Giannina","AEK",0,1],["2023-11-26","Aris","Panathinaikos",2,0],["2023-11-26","Lamia","Atromitos",3,3],["2023-11-29","Volos NFC","Panserraikos",1,0],["2023-12-02","Panetolikos","Kifisia",3,0],["2023-12-02","Asteras Tripolis","Panserraikos",1,0],["2023-12-03","Volos NFC","Olympiakos",2,2],["2023-12-03","Atromitos","Giannina",1,1],["2023-12-03","Panathinaikos","OFI Crete",4,0],["2023-12-04","PAOK","Lamia",3,0],["2023-12-04","AEK","Aris",1,0],["2023-12-16","Kifisia","Giannina",4,2],["2023-12-17","Asteras Tripolis","PAOK",1,4],["2023-12-17","Aris","OFI Crete",1,0],["2023-12-17","Lamia","Volos NFC",1,2],["2023-12-17","Atromitos","Panathinaikos",3,2],["2023-12-18","Panetolikos","AEK",2,2],["2023-12-18","Panserraikos","Olympiakos",0,1],["2023-12-20","Volos NFC","Panathinaikos",0,3],["2023-12-20","Aris","Lamia",2,2],["2023-12-21","OFI Crete","Asteras Tripolis",0,2],["2023-12-21","Atromitos","Olympiakos",0,0],["2023-12-21","Kifisia","PAOK",0,6],["2023-12-21","Panserraikos","AEK",2,2],["2023-12-21","Giannina","Panetolikos",0,0],["2024-01-03","Asteras Tripolis","Aris",3,2],["2024-01-03","Lamia","Olympiakos",1,0],["2024-01-03","AEK","Volos NFC",3,0],["2024-01-03","Panathinaikos","Giannina",2,0],["2024-01-03","PAOK","OFI Crete",4,0],["2024-01-04","Panetolikos","Panserraikos",3,2],["2024-01-04","Atromitos","Kifisia",3,0],["2024-01-07","Aris","PAOK",2,1],["2024-01-07","Panserraikos","Kifisia",1,1],["2024-01-07","Volos NFC","Atromitos",1,2],["2024-01-07","Panathinaikos","Panetolikos",2,1],["2024-01-07","Giannina","Asteras Tripolis",2,1],["2024-01-07","Olympiakos","AEK",1,2],["2024-01-08","OFI Crete","Lamia",1,1],["2024-01-13","Lamia","Panserraikos",0,2],["2024-01-13","Atromitos","OFI Crete",1,1],["2024-01-14","Panetolikos","Aris",0,4],["2024-01-14","Asteras Tripolis","Volos NFC",1,0],["2024-01-14","Kifisia","Olympiakos",2,3],["2024-01-14","AEK","Panathinaikos",2,2],["2024-01-14","PAOK","Giannina",4,0],["2024-01-20","Lamia","Kifisia",4,1],["2024-01-20","Giannina","Panserraikos",0,2],["2024-01-20","OFI Crete","Panetolikos",1,0],["2024-01-21","Volos NFC","PAOK",1,5],["2024-01-21","Atromitos","AEK",0,5],["2024-01-21","Panathinaikos","Asteras Tripolis",2,0],["2024-01-21","Aris","Olympiakos",1,2],["2024-01-27","Panetolikos","Lamia",1,2],["2024-01-27","Panserraikos","Volos NFC",2,2],["2024-01-27","Kifisia","Aris",0,1],["2024-01-28","PAOK","Panathinaikos",2,1],["2024-01-28","Olympiakos","Giannina",3,1],["2024-01-28","Asteras Tripolis","Atromitos",3,1],["2024-01-28","AEK","OFI Crete",3,0],["2024-02-03","Volos NFC","Panetolikos",1,1],["2024-02-03","Panserraikos","Aris",1,1],["2024-02-04","Atromitos","PAOK",0,2],["2024-02-04","OFI Crete","Kifisia",1,2],["2024-02-04","AEK","Asteras Tripolis",4,2],["2024-02-04","Giannina","Lamia",1,4],["2024-02-04","Panathinaikos","Olympiakos",2,0],["2024-02-10","Olympiakos","OFI Crete",4,0],["2024-02-10","Giannina","Aris",0,0],["2024-02-10","Panetolikos","Atromitos",1,0],["2024-02-11","Lamia","Asteras Tripolis",2,1],["2024-02-11","Panserraikos","Panathinaikos",0,3],["2024-02-11","PAOK","AEK",1,1],["2024-02-11","Kifisia","Volos NFC",0,0],["2024-02-17","Panathinaikos","Lamia",2,2],["2024-02-17","Atromitos","Aris",0,2],["2024-02-18","Volos NFC","Giannina",1,2],["2024-02-18","PAOK","Olympiakos",1,4],["2024-02-18","AEK","Kifisia",3,0],["2024-02-19","OFI Crete","Panserraikos",4,0],["2024-02-19","Asteras Tripolis","Panetolikos",2,2],["2024-02-24","Lamia","AEK",1,3],["2024-02-24","Panserraikos","Atromitos",0,0],["2024-02-25","Panetolikos","PAOK",1,3],["2024-02-25","Panathinaikos","Kifisia",1,1],["2024-02-25","Giannina","OFI Crete",2,2],["2024-02-25","Olympiakos","Asteras Tripolis",2,1],["2024-02-25","Aris","Volos NFC",2,0],["2024-02-28","Asteras Tripolis","Kifisia",3,3],["2024-02-28","Volos NFC","OFI Crete",3,1],["2024-02-28","Atromitos","Lamia",3,1],["2024-02-28","Panetolikos","Olympiakos",1,2],["2024-02-28","AEK","Giannina",4,2],["2024-02-28","Panserraikos","PAOK",0,2],["2024-02-28","Panathinaikos","Aris",2,0],["2024-03-03","Olympiakos","Volos NFC",3,0],["2024-03-03","OFI Crete","Panathinaikos",2,2],["2024-03-03","Panserraikos","Asteras Tripolis",2,1],["2024-03-03","Kifisia","Panetolikos",2,2],["2024-03-03","Giannina","Atromitos",1,1],["2024-03-03","Lamia","PAOK",0,2],["2024-03-03","Aris","AEK",3,3],["2024-03-10","PAOK","Aris",0,1],["2024-03-10","Olympiakos","Panathinaikos",1,3],["2024-03-10","Lamia","AEK",0,4],["2024-03-16","Asteras Tripolis","Volos NFC",0,2],["2024-03-16","Kifisia","OFI Crete",0,0],["2024-03-16","Atromitos","Giannina",3,2],["2024-03-16","Panetolikos","Panserraikos",3,0],["2024-03-30","Volos NFC","Kifisia",4,1],["2024-03-30","Giannina","Panetolikos",1,1],["2024-03-30","OFI Crete","Atromitos",0,0],["2024-03-30","Panserraikos","Asteras Tripolis",2,0],["2024-03-31","Panathinaikos","PAOK",2,3],["2024-03-31","AEK","Olympiakos",1,0],["2024-03-31","Aris","Lamia",3,1],["2024-04-03","Olympiakos","Aris",3,0],["2024-04-03","PAOK","Lamia",3,1],["2024-04-03","Panathinaikos","AEK",2,1],["2024-04-06","Atromitos","Panserraikos",1,1],["2024-04-06","Panetolikos","Volos NFC",0,1],["2024-04-06","OFI Crete","Giannina",4,0],["2024-04-06","Asteras Tripolis","Kifisia",1,2],["2024-04-07","Aris","Panathinaikos",0,2],["2024-04-07","AEK","PAOK",2,2],["2024-04-07","Lamia","Olympiakos",1,5],["2024-04-13","Panserraikos","OFI Crete",2,2],["2024-04-13","Volos NFC","Atromitos",2,2],["2024-04-13","Giannina","Asteras Tripolis",0,1],["2024-04-13","Kifisia","Panetolikos",0,1],["2024-04-14","AEK","Aris",2,0],["2024-04-14","Panathinaikos","Lamia",3,1],["2024-04-20","Asteras Tripolis","Panetolikos",0,2],["2024-04-20","Atromitos","Kifisia",1,2],["2024-04-20","OFI Crete","Volos NFC",2,1],["2024-04-21","Panserraikos","Giannina",2,1],["2024-04-21","Lamia","Panathinaikos",0,5],["2024-04-21","Aris","AEK",1,2],["2024-04-21","Olympiakos","PAOK",2,1],["2024-04-24","AEK","Panathinaikos",3,0],["2024-04-24","Aris","Olympiakos",1,1],["2024-04-24","Lamia","PAOK",1,1],["2024-04-27","Asteras Tripolis","OFI Crete",1,1],["2024-04-27","Kifisia","Giannina",2,3],["2024-04-27","Panetolikos","Atromitos",1,0],["2024-04-27","Volos NFC","Panserraikos",1,0],["2024-04-28","Olympiakos","Lamia",4,1],["2024-04-28","PAOK","AEK",3,2],["2024-04-28","Panathinaikos","Aris",0,1],["2024-05-11","Panserraikos","Kifisia",2,0],["2024-05-11","Giannina","Volos NFC",1,1],["2024-05-11","Atromitos","Asteras Tripolis",0,1],["2024-05-11","OFI Crete","Panetolikos",1,2],["2024-05-12","PAOK","Olympiakos",2,0],["2024-05-15","Lamia","Aris",2,4],["2024-05-15","Olympiakos","AEK",2,0],["2024-05-15","PAOK","Panathinaikos",4,1],["2024-05-19","AEK","Lamia",3,0],["2024-05-19","Panathinaikos","Olympiakos",2,2],["2024-05-19","Aris","PAOK",1,2],["2024-08-17","PAOK","Panserraikos",3,2],["2024-08-17","Volos NFC","Olympiakos",0,2],["2024-08-18","Levadeiakos","Athens Kallithea",0,0],["2024-08-18","Panathinaikos","Asteras Tripolis",0,1],["2024-08-18","Atromitos","Aris",1,1],["2024-08-18","AEK","OFI Crete",3,0],["2024-08-19","Panetolikos","Lamia",0,1],["2024-08-24","OFI Crete","Atromitos",1,1],["2024-08-24","Panserraikos","Aris",0,1],["2024-08-24","AEK","Lamia",1,1],["2024-08-25","Asteras Tripolis","Volos NFC",0,1],["2024-08-25","PAOK","Panetolikos",2,0],["2024-08-25","Panathinaikos","Levadeiakos",1,0],["2024-08-26","Olympiakos","Athens Kallithea",2,1],["2024-08-31","Lamia","Olympiakos",0,3],["2024-08-31","Aris","Asteras Tripolis",1,1],["2024-08-31","Panetolikos","Panserraikos",3,0],["2024-09-01","Athens Kallithea","Panathinaikos",2,2],["2024-09-01","Atromitos","PAOK",1,2],["2024-09-01","Levadeiakos","AEK",0,3],["2024-09-01","Volos NFC","OFI Crete",1,3],["2024-09-14","Lamia","Athens Kallithea",0,0],["2024-09-14","Asteras Tripolis","Atromitos",1,2],["2024-09-15","Panserraikos","Levadeiakos",2,2],["2024-09-15","Olympiakos","Panetolikos",0,0],["2024-09-15","OFI Crete","Aris",3,2],["2024-09-15","PAOK","Panathinaikos",0,0],["2024-09-16","AEK","Volos NFC",2,0],["2024-09-21","Panetolikos","Asteras Tripolis",1,1],["2024-09-21","Volos NFC","PAOK",1,4],["2024-09-21","Aris","Olympiakos",2,1],["2024-09-22","Levadeiakos","OFI Crete",1,1],["2024-09-22","Panathinaikos","Panserraikos",3,1],["2024-09-22","Atromitos","Lamia",4,2],["2024-09-22","Athens Kallithea","AEK",0,0],["2024-09-28","Volos NFC","Athens Kallithea",1,1],["2024-09-28","Asteras Tripolis","Levadeiakos",1,1],["2024-09-29","AEK","Panathinaikos",2,0],["2024-09-29","PAOK","Aris",0,1],["2024-09-29","OFI Crete","Panetolikos",1,2],["2024-09-29","Olympiakos","Atromitos",2,0],["2024-09-30","Lamia","Panserraikos",1,2],["2024-10-05","Aris","Lamia",2,0],["2024-10-05","Panetolikos","AEK",1,0],["2024-10-05","Atromitos","Volos NFC",1,2],["2024-10-06","Panserraikos","OFI Crete",2,3],["2024-10-06","Athens Kallithea","Asteras Tripolis",1,3],["2024-10-06","Levadeiakos","PAOK",0,2],["2024-10-06","Panathinaikos","Olympiakos",0,0],["2024-10-19","Volos NFC","Panserraikos",0,1],["2024-10-19","Atromitos","Panetolikos",0,2],["2024-10-19","Lamia","Asteras Tripolis",0,0],["2024-10-20","AEK","PAOK",1,1],["2024-10-20","Olympiakos","Levadeiakos",2,2],["2024-10-20","OFI Crete","Panathinaikos",0,1],["2024-10-20","Aris","Athens Kallithea",2,0],["2024-10-26","Panetolikos","Volos NFC",0,1],["2024-10-26","Levadeiakos","Lamia",2,2],["2024-10-26","Panserraikos","AEK",1,0],["2024-10-27","Athens Kallithea","Atromitos",0,3],["2024-10-27","Panathinaikos","Aris",1,1],["2024-10-27","PAOK","OFI Crete",1,2],["2024-10-27","Asteras Tripolis","Olympiakos",1,0],["2024-11-02","Olympiakos","Panserraikos",2,1],["2024-11-02","Athens Kallithea","Panetolikos",1,1],["2024-11-03","Aris","Levadeiakos",3,1],["2024-11-03","Volos NFC","Panathinaikos",0,1],["2024-11-03","Atromitos","AEK",0,1],["2024-11-03","Lamia","PAOK",1,2],["2024-11-04","Asteras Tripolis","OFI Crete",3,0],["2024-11-09","Panetolikos","Aris",2,1],["2024-11-09","Panserraikos","Atromitos",2,3],["2024-11-09","AEK","Asteras Tripolis",3,0],["2024-11-10","OFI Crete","Athens Kallithea",2,2],["2024-11-10","Levadeiakos","Volos NFC",3,2],["2024-11-10","Panathinaikos","Lamia",1,0],["2024-11-10","PAOK","Olympiakos",2,3],["2024-11-22","Athens Kallithea","Panserraikos",1,2],["2024-11-23","Lamia","OFI Crete",1,1],["2024-11-23","Aris","Volos NFC",0,1],["2024-11-24","Olympiakos","AEK",4,1],["2024-11-24","Panetolikos","Panathinaikos",1,2],["2024-11-24","Asteras Tripolis","PAOK",1,2],["2024-11-25","Atromitos","Levadeiakos",2,1],["2024-11-30","Volos NFC","Lamia",0,0],["2024-11-30","Levadeiakos","Panetolikos",1,1],["2024-11-30","AEK","Aris",4,0],["2024-12-01","Panserraikos","Asteras Tripolis",2,1],["2024-12-01","PAOK","Athens Kallithea",2,2],["2024-12-01","Panathinaikos","Atromitos",1,1],["2024-12-01","OFI Crete","Olympiakos",0,2],["2024-12-07","Olympiakos","Volos NFC",3,0],["2024-12-07","Aris","Atromitos",2,1],["2024-12-08","Panserraikos","PAOK",1,4],["2024-12-08","OFI Crete","AEK",1,2],["2024-12-08","Asteras Tripolis","Panathinaikos",0,1],["2024-12-08","Lamia","Panetolikos",0,1],["2024-12-09","Athens Kallithea","Levadeiakos",2,4],["2024-12-14","Volos NFC","Asteras Tripolis",2,1],["2024-12-14","Atromitos","OFI Crete",0,0],["2024-12-14","Lamia","AEK",0,1],["2024-12-15","Aris","Panserraikos",1,0],["2024-12-15","Levadeiakos","Panathinaikos",0,1],["2024-12-15","Panetolikos","PAOK",0,1],["2024-12-16","Athens Kallithea","Olympiakos",1,1],["2024-12-21","Olympiakos","Lamia",1,0],["2024-12-22","Panserraikos","Panetolikos",0,0],["2024-12-22","Panathinaikos","Athens Kallithea",1,0],["2024-12-22","PAOK","Atromitos",3,0],["2024-12-22","AEK","Levadeiakos",1,1],["2024-12-23","Asteras Tripolis","Aris",2,1],["2024-12-23","OFI Crete","Volos NFC",4,0],["2025-01-04","Athens Kallithea","Lamia",2,1],["2025-01-05","Panathinaikos","PAOK",2,1],["2025-01-05","Levadeiakos","Panserraikos",1,0],["2025-01-05","Aris","OFI Crete",0,2],["2025-01-05","Volos NFC","AEK",2,4],["2025-01-05","Atromitos","Asteras Tripolis",0,1],["2025-01-06","Panetolikos","Olympiakos",0,2],["2025-01-11","Olympiakos","Aris",2,1],["2025-01-12","Panserraikos","Panathinaikos",2,2],["2025-01-12","Lamia","Atromitos",0,3],["2025-01-12","PAOK","Volos NFC",1,2],["2025-01-12","AEK","Athens Kallithea",2,0],["2025-01-13","OFI Crete","Levadeiakos",0,0],["2025-01-13","Asteras Tripolis","Panetolikos",2,0],["2025-01-18","Athens Kallithea","Volos NFC",2,0],["2025-01-19","Atromitos","Olympiakos",1,2],["2025-01-19","Panetolikos","OFI Crete",1,0],["2025-01-19","Aris","PAOK",0,0],["2025-01-19","Panathinaikos","AEK",1,0],["2025-01-19","Levadeiakos","Asteras Tripolis",1,2],["2025-01-20","Panserraikos","Lamia",2,0],["2025-01-24","Volos NFC","Atromitos",0,1],["2025-01-25","Asteras Tripolis","Athens Kallithea",1,0],["2025-01-25","OFI Crete","Panserraikos",3,2],["2025-01-25","AEK","Panetolikos",1,0],["2025-01-26","PAOK","Levadeiakos",1,0],["2025-01-26","Olympiakos","Panathinaikos",1,1],["2025-01-26","Lamia","Aris",0,2],["2025-02-01","Panathinaikos","OFI Crete",3,2],["2025-02-01","Panserraikos","Volos NFC",1,1],["2025-02-02","Levadeiakos","Olympiakos",0,1],["2025-02-02","Athens Kallithea","Aris",0,1],["2025-02-02","PAOK","AEK",1,2],["2025-02-02","Panetolikos","Atromitos",0,1],["2025-02-03","Asteras Tripolis","Lamia",1,0],["2025-02-08","Volos NFC","Panetolikos",0,1],["2025-02-08","OFI Crete","PAOK",0,5],["2025-02-09","Olympiakos","Asteras Tripolis",1,1],["2025-02-09","Aris","Panathinaikos",2,0],["2025-02-09","AEK","Panserraikos",5,0],["2025-02-10","Atromitos","Athens Kallithea",1,2],["2025-02-10","Lamia","Levadeiakos",0,2],["2025-02-15","OFI Crete","Asteras Tripolis",2,1],["2025-02-15","AEK","Atromitos",2,1],["2025-02-16","Panetolikos","Athens Kallithea",2,0],["2025-02-16","Levadeiakos","Aris",4,1],["2025-02-16","Panserraikos","Olympiakos",0,4],["2025-02-16","PAOK","Lamia",7,0],["2025-02-16","Panathinaikos","Volos NFC",2,1],["2025-02-22","Athens Kallithea","OFI Crete",1,3],["2025-02-22","Atromitos","Panserraikos",1,0],["2025-02-22","Volos NFC","Levadeiakos",1,2],["2025-02-23","Olympiakos","PAOK",2,1],["2025-02-23","Lamia","Panathinaikos",3,1],["2025-02-23","Asteras Tripolis","AEK",0,3],["2025-02-23","Aris","Panetolikos",2,1],["2025-03-01","Panserraikos","Athens Kallithea",2,1],["2025-03-01","Volos NFC","Aris",1,1],["2025-03-01","Panathinaikos","Panetolikos",2,0],["2025-03-02","Levadeiakos","Atromitos",1,2],["2025-03-02","OFI Crete","Lamia",3,0],["2025-03-02","PAOK","Asteras Tripolis",2,0],["2025-03-02","AEK","Olympiakos",0,1],["2025-03-09","Olympiakos","OFI Crete",1,0],["2025-03-09","Lamia","Volos NFC",1,0],["2025-03-09","Panetolikos","Levadeiakos",0,0],["2025-03-09","Asteras Tripolis","Panserraikos",1,2],["2025-03-09","Athens Kallithea","PAOK",2,1],["2025-03-09","Atromitos","Panathinaikos",1,1],["2025-03-09","Aris","AEK",0,0],["2025-03-29","Athens Kallithea","Volos NFC",1,1],["2025-03-29","Asteras Tripolis","Aris",0,2],["2025-03-29","Panetolikos","Levadeiakos",1,2],["2025-03-29","OFI Crete","Atromitos",1,2],["2025-03-30","Panserraikos","Lamia",1,1],["2025-03-30","AEK","PAOK",2,3],["2025-03-30","Olympiakos","Panathinaikos",4,2],["2025-04-05","Levadeiakos","Panserraikos",3,0],["2025-04-05","Aris","OFI Crete",2,0],["2025-04-05","Lamia","Athens Kallithea",0,2],["2025-04-06","Volos NFC","Panetolikos",0,0],["2025-04-06","PAOK","Olympiakos",2,1],["2025-04-06","Panathinaikos","AEK",3,1],["2025-04-07","Atromitos","Asteras Tripolis",0,1],["2025-04-12","Panetolikos","Lamia",1,0],["2025-04-12","Panserraikos","Athens Kallithea",3,1],["2025-04-12","Volos NFC","Levadeiakos",1,0],["2025-04-13","Asteras Tripolis","OFI Crete",2,1],["2025-04-13","Panathinaikos","PAOK",3,1],["2025-04-13","Aris","Atromitos",1,0],["2025-04-13","Olympiakos","AEK",1,0],["2025-04-23","Panserraikos","Panetolikos",1,1],["2025-04-23","Athens Kallithea","Levadeiakos",0,3],["2025-04-23","Lamia","Volos NFC",1,3],["2025-04-26","Atromitos","Aris",1,1],["2025-04-26","OFI Crete","Asteras Tripolis",0,2],["2025-04-27","AEK","Olympiakos",0,2],["2025-04-27","PAOK","Panathinaikos",2,1],["2025-04-28","Levadeiakos","Lamia",0,0],["2025-04-28","Panetolikos","Athens Kallithea",0,1],["2025-04-28","Volos NFC","Panserraikos",3,0],["2025-05-03","Asteras Tripolis","Atromitos",1,4],["2025-05-03","OFI Crete","Aris",1,1],["2025-05-04","Olympiakos","PAOK",4,2],["2025-05-04","AEK","Panathinaikos",1,2],["2025-05-05","Athens Kallithea","Panetolikos",0,0],["2025-05-05","Panserraikos","Volos NFC",3,0],["2025-05-05","Lamia","Levadeiakos",2,3],["2025-05-10","Lamia","Panserraikos",2,1],["2025-05-10","Levadeiakos","Athens Kallithea",4,1],["2025-05-10","Aris","Asteras Tripolis",4,2],["2025-05-10","Atromitos","OFI Crete",0,0],["2025-05-10","Panetolikos","Volos NFC",0,3],["2025-05-11","PAOK","AEK",1,0],["2025-05-11","Panathinaikos","Olympiakos",0,1],["2025-05-14","Levadeiakos","Panetolikos",1,2],["2025-05-14","Athens Kallithea","Panserraikos",1,1],["2025-05-14","Volos NFC","Lamia",3,0],["2025-05-18","Panserraikos","Levadeiakos",0,1],["2025-05-18","Lamia","Panetolikos",1,3],["2025-05-18","Volos NFC","Athens Kallithea",0,2],["2025-08-23","Aris","Volos NFC",2,0],["2025-08-23","Olympiakos","Asteras Tripolis",2,0],["2025-08-23","Panetolikos","Atromitos",0,2],["2025-08-24","PAOK","Larisa",1,0],["2025-08-24","AEK","Panserraikos",2,0],["2025-08-25","Levadeiakos","Kifisia",3,2],["2025-08-30","Panserraikos","OFI Crete",0,1],["2025-08-30","Aris","Panetolikos",0,2],["2025-08-30","Larisa","Kifisia",1,1],["2025-08-30","Volos NFC","Olympiakos",0,2],["2025-08-31","AEK","Asteras Tripolis",1,0],["2025-08-31","PAOK","Atromitos",1,0],["2025-08-31","Panathinaikos","Levadeiakos",1,1],["2025-09-13","Olympiakos","Panserraikos",5,0],["2025-09-13","Atromitos","Aris",1,2],["2025-09-13","Panetolikos","Volos NFC",1,2],["2025-09-14","Asteras Tripolis","Larisa",2,2],["2025-09-14","Kifisia","Panathinaikos",3,2],["2025-09-14","Levadeiakos","AEK",0,1],["2025-09-14","OFI Crete","PAOK",1,2],["2025-09-20","Panserraikos","Atromitos",1,1],["2025-09-20","Kifisia","Aris",0,1],["2025-09-20","Volos NFC","Asteras Tripolis",2,1],["2025-09-20","PAOK","Panetolikos",0,0],["2025-09-21","Larisa","AEK",1,1],["2025-09-21","Levadeiakos","OFI Crete",4,0],["2025-09-21","Panathinaikos","Olympiakos",1,1],["2025-09-27","Olympiakos","Levadeiakos",3,2],["2025-09-27","Aris","Panserraikos",1,1],["2025-09-28","AEK","Volos NFC",1,0],["2025-09-28","OFI Crete","Kifisia",1,3],["2025-09-28","Asteras Tripolis","PAOK",3,3],["2025-09-28","Panetolikos","Panathinaikos",1,2],["2025-09-29","Atromitos","Larisa",1,1],["2025-10-04","OFI Crete","Aris",3,0],["2025-10-04","Panserraikos","Asteras Tripolis",2,1],["2025-10-04","Larisa","Volos NFC",2,5],["2025-10-05","Panathinaikos","Atromitos",1,0],["2025-10-05","PAOK","Olympiakos",2,1],["2025-10-05","Kifisia","AEK",2,3],["2025-10-05","Levadeiakos","Panetolikos",6,0],["2025-10-18","Atromitos","Levadeiakos",2,2],["2025-10-18","Larisa","Olympiakos",0,2],["2025-10-18","Panetolikos","OFI Crete",4,2],["2025-10-19","Volos NFC","Panserraikos",2,1],["2025-10-19","Aris","Panathinaikos",1,1],["2025-10-19","AEK","PAOK",0,2],["2025-10-19","Asteras Tripolis","Kifisia",2,2],["2025-10-25","Kifisia","Panetolikos",1,1],["2025-10-25","Panserraikos","Larisa",0,2],["2025-10-25","OFI Crete","Atromitos",1,3],["2025-10-26","Levadeiakos","Aris",1,1],["2025-10-26","Panathinaikos","Asteras Tripolis",2,0],["2025-10-26","PAOK","Volos NFC",3,0],["2025-10-26","Olympiakos","AEK",2,0],["2025-11-01","Volos NFC","Panathinaikos",1,0],["2025-11-01","Atromitos","Kifisia",1,2],["2025-11-01","Olympiakos","Aris",2,1],["2025-11-02","AEK","Panetolikos",1,0],["2025-11-02","Larisa","Levadeiakos",0,2],["2025-11-02","Panserraikos","PAOK",0,5],["2025-11-03","Asteras Tripolis","OFI Crete",3,0],["2025-11-08","Panetolikos","Larisa",3,0],["2025-11-09","Aris","Asteras Tripolis",0,0],["2025-11-09","Kifisia","Olympiakos",1,3],["2025-11-09","Levadeiakos","Panserraikos",5,2],["2025-11-09","OFI Crete","AEK",0,1],["2025-11-09","Atromitos","Volos NFC",0,1],["2025-11-09","Panathinaikos","PAOK",2,1],["2025-11-22","Asteras Tripolis","Panetolikos",1,1],["2025-11-22","Olympiakos","Atromitos",3,0],["2025-11-23","Panserraikos","Panathinaikos",0,3],["2025-11-23","PAOK","Kifisia",3,0],["2025-11-23","AEK","Aris",1,0],["2025-11-24","Volos NFC","Levadeiakos",1,2],["2025-11-24","Larisa","OFI Crete",1,2],["2025-11-29","OFI Crete","Volos NFC",0,1],["2025-11-29","Aris","Larisa",2,1],["2025-11-29","Kifisia","Panserraikos",3,0],["2025-11-30","Panathinaikos","AEK",2,3],["2025-11-30","Panetolikos","Olympiakos",0,1],["2025-11-30","Levadeiakos","PAOK",2,3],["2025-11-30","Atromitos","Asteras Tripolis",0,1],["2025-12-06","Olympiakos","OFI Crete",3,0],["2025-12-06","Volos NFC","Kifisia",1,1],["2025-12-07","Asteras Tripolis","Levadeiakos",1,1],["2025-12-07","Larisa","Panathinaikos",2,2],["2025-12-07","PAOK","Aris",3,1],["2025-12-07","AEK","Atromitos",4,1],["2025-12-08","Panserraikos","Panetolikos",0,1],["2025-12-13","Levadeiakos","Larisa",3,0],["2025-12-13","OFI Crete","Panserraikos",3,0],["2025-12-13","Kifisia","Asteras Tripolis",0,0],["2025-12-14","Panetolikos","AEK",0,5],["2025-12-14","Atromitos","PAOK",2,0],["2025-12-14","Aris","Olympiakos",0,0],["2025-12-14","Panathinaikos","Volos NFC",2,1],["2025-12-20","Olympiakos","Kifisia",1,1],["2025-12-20","Volos NFC","Panetolikos",1,0],["2025-12-20","Asteras Tripolis","Aris",0,1],["2025-12-21","Larisa","Atromitos",0,0],["2025-12-21","PAOK","Panathinaikos",2,0],["2025-12-21","AEK","OFI Crete",2,1],["2025-12-22","Panserraikos","Levadeiakos",0,2],["2026-01-10","Kifisia","Larisa",1,1],["2026-01-10","Atromitos","Olympiakos",0,2],["2026-01-10","Panetolikos","PAOK",0,3],["2026-01-11","Levadeiakos","Volos NFC",3,1],["2026-01-11","OFI Crete","Asteras Tripolis",4,0],["2026-01-11","Aris","AEK",1,1],["2026-01-11","Panathinaikos","Panserraikos",3,0],["2026-01-17","Panserraikos","Kifisia",2,1],["2026-01-18","AEK","Panathinaikos",4,0],["2026-01-18","Larisa","Aris",1,0],["2026-01-18","PAOK","OFI Crete",3,0],["2026-01-19","Volos NFC","Atromitos",0,3],["2026-01-19","Panetolikos","Levadeiakos",1,3],["2026-01-24","Olympiakos","Volos NFC",1,0],["2026-01-24","Larisa","Panserraikos",1,0],["2026-01-24","Asteras Tripolis","AEK",0,1],["2026-01-25","Aris","Levadeiakos",2,2],["2026-01-25","OFI Crete","Panetolikos",1,0],["2026-01-25","Atromitos","Panathinaikos",0,0],["2026-01-31","Panetolikos","Aris",0,1],["2026-01-31","Atromitos","OFI Crete",1,2],["2026-01-31","Volos NFC","Larisa",0,2],["2026-02-01","AEK","Olympiakos",1,1],["2026-02-01","PAOK","Panserraikos",4,1],["2026-02-01","Levadeiakos","Asteras Tripolis",3,1],["2026-02-01","Panathinaikos","Kifisia",3,0],["2026-02-04","Asteras Tripolis","Olympiakos",0,3],["2026-02-07","Kifisia","Atromitos",0,1],["2026-02-07","Larisa","Panetolikos",1,4],["2026-02-07","Asteras Tripolis","Volos NFC",2,0],["2026-02-08","Olympiakos","Panathinaikos",0,1],["2026-02-08","Aris","PAOK",0,0],["2026-02-08","Panserraikos","AEK",0,4],["2026-02-08","OFI Crete","Levadeiakos",3,2],["2026-02-14","Panetolikos","Asteras Tripolis",3,1],["2026-02-14","Levadeiakos","Olympiakos",0,0],["2026-02-14","Volos NFC","Aris",1,1],["2026-02-15","Kifisia","OFI Crete",2,2],["2026-02-15","PAOK","AEK",0,0],["2026-02-15","Panathinaikos","Larisa",1,1],["2026-02-16","Atromitos","Panserraikos",2,2],["2026-02-21","Asteras Tripolis","Atromitos",1,2],["2026-02-21","Olympiakos","Panetolikos",2,0],["2026-02-22","Aris","Kifisia",1,1],["2026-02-22","OFI Crete","Panathinaikos",0,2],["2026-02-22","Panserraikos","Volos NFC",2,1],["2026-02-22","Larisa","PAOK",1,1],["2026-02-22","AEK","Levadeiakos",4,0],["2026-02-28","OFI Crete","Larisa",3,0],["2026-02-28","Kifisia","Levadeiakos",1,0],["2026-02-28","Atromitos","Panetolikos",1,0],["2026-03-01","Panserraikos","Olympiakos",1,2],["2026-03-01","PAOK","Asteras Tripolis",2,0],["2026-03-01","Panathinaikos","Aris",3,1],["2026-03-01","Volos NFC","AEK",2,2],["2026-03-04","Panathinaikos","OFI Crete",4,1],["2026-03-04","Kifisia","PAOK",1,4],["2026-03-07","Aris","Atromitos",0,0],["2026-03-07","AEK","Larisa",1,0],["2026-03-08","Asteras Tripolis","Panserraikos",0,1],["2026-03-08","Volos NFC","OFI Crete",1,1],["2026-03-08","Levadeiakos","Panathinaikos",1,4],["2026-03-08","Olympiakos","PAOK",0,0],["2026-03-09","Panetolikos","Kifisia",2,1],["2026-03-14","OFI Crete","Olympiakos",0,3],["2026-03-14","Panserraikos","Aris",0,0],["2026-03-14","Larisa","Asteras Tripolis",1,1],["2026-03-15","Kifisia","Volos NFC",2,0],["2026-03-15","PAOK","Levadeiakos",3,0],["2026-03-15","Atromitos","AEK",2,2],["2026-03-15","Panathinaikos","Panetolikos",0,0],["2026-03-22","Volos NFC","PAOK",2,1],["2026-03-22","Asteras Tripolis","Panathinaikos",1,2],["2026-03-22","Panetolikos","Panserraikos",0,0],["2026-03-22","Olympiakos","Larisa",0,0],["2026-03-22","AEK","Kifisia",3,0],["2026-03-22","Aris","OFI Crete",0,2],["2026-03-22","Levadeiakos","Atromitos",1,0],["2026-04-04","Kifisia","Panserraikos",1,2],["2026-04-04","Asteras Tripolis","Larisa",3,1],["2026-04-04","Panetolikos","Atromitos",1,1],["2026-04-05","Levadeiakos","Aris",1,1],["2026-04-05","Volos NFC","OFI Crete",1,1],["2026-04-05","PAOK","Panathinaikos",0,0],["2026-04-05","Olympiakos","AEK",0,1],["2026-04-08","Panserraikos","Asteras Tripolis",0,0],["2026-04-08","Larisa","Panetolikos",1,2],["2026-04-08","Atromitos","Kifisia",0,0],["2026-04-18","Kifisia","Asteras Tripolis",0,0],["2026-04-18","Aris","Volos NFC",3,2],["2026-04-18","Atromitos","Larisa",3,2],["2026-04-18","OFI Crete","Levadeiakos",2,0],["2026-04-18","Panetolikos","Panserraikos",2,3],["2026-04-19","AEK","PAOK",3,0],["2026-04-19","Panathinaikos","Olympiakos",0,2],["2026-04-22","Panserraikos","Atromitos",0,4],["2026-04-22","Larisa","Kifisia",1,1],["2026-04-22","Asteras Tripolis","Panetolikos",2,1],["2026-04-26","Atromitos","Asteras Tripolis",2,1],["2026-04-26","Kifisia","Panetolikos",0,0],["2026-04-26","Larisa","Panserraikos",0,1],["2026-05-02","Panetolikos","Kifisia",0,1],["2026-05-02","Panserraikos","Larisa",1,1],["2026-05-02","Asteras Tripolis","Atromitos",4,2],["2026-05-03","OFI Crete","Aris",0,2],["2026-05-03","Levadeiakos","Volos NFC",5,2],["2026-05-03","Panathinaikos","AEK",0,0],["2026-05-03","PAOK","Olympiakos",3,1],["2026-05-09","Atromitos","Panetolikos",1,2],["2026-05-09","Panserraikos","Kifisia",1,2],["2026-05-09","Larisa","Asteras Tripolis",1,1],["2026-05-10","Aris","OFI Crete",3,1],["2026-05-10","Volos NFC","Levadeiakos",0,3],["2026-05-10","AEK","Panathinaikos",2,1],["2026-05-10","Olympiakos","PAOK",1,1],["2026-05-12","Asteras Tripolis","Panserraikos",1,0],["2026-05-12","Kifisia","Atromitos",0,3],["2026-05-12","Panetolikos","Larisa",1,1],["2026-05-13","Levadeiakos","OFI Crete",3,2],["2026-05-13","Volos NFC","Aris",1,2],["2026-05-13","Olympiakos","Panathinaikos",1,0],["2026-05-13","PAOK","AEK",1,1],["2026-05-16","Asteras Tripolis","Kifisia",0,0],["2026-05-16","Larisa","Atromitos",2,1],["2026-05-17","Panserraikos","Panetolikos",1,1],["2026-05-17","Aris","Levadeiakos",3,0],["2026-05-17","AEK","Olympiakos",1,1],["2026-05-17","Panathinaikos","PAOK",2,2],["2026-05-17","OFI Crete","Volos NFC",3,1],["2026-05-21","Atromitos","Panserraikos",6,0],["2026-05-21","Panetolikos","Asteras Tripolis",1,2],["2026-05-21","Kifisia","Larisa",3,2],["2026-08-22","Olympiakos","Atromitos",1,0],["2026-08-22","AEK","Iraklis",4,0],["2026-08-22","Kalamata","Aris",2,3],["2026-08-23","OFI Crete","Volos NFC",2,0],["2026-08-23","PAOK","Levadeiakos",4,0],["2026-08-23","Panetolikos","Asteras Tripolis",3,1],["2026-08-29","Volos NFC","Iraklis",1,1],["2026-08-29","Panetolikos","Kalamata",2,0],["2026-08-30","Aris","OFI Crete",2,1],["2026-08-30","Atromitos","PAOK",1,2],["2026-08-30","Asteras Tripolis","Olympiakos",0,1],["2026-08-30","Kifisia","AEK",1,1],["2026-08-31","Levadeiakos","Panathinaikos",0,2],["2026-09-05","Volos NFC","Olympiakos",1,1],["2026-09-05","AEK","Aris",5,0],["2026-09-06","Levadeiakos","Panetolikos",0,2],["2026-09-06","Panathinaikos","PAOK",3,1],["2026-09-06","Atromitos","Kalamata",1,1],["2026-09-06","OFI Crete","Kifisia",2,0],["2026-09-07","Asteras Tripolis","Iraklis",0,2],["2026-09-10","Panathinaikos","Kifisia",3,1],["2026-09-12","Olympiakos","OFI Crete",0,1],["2026-09-12","Iraklis","Atromitos",1,1],["2026-09-13","PAOK","Aris",2,0],["2026-09-13","Panathinaikos","Panetolikos",3,0],["2026-09-13","Asteras Tripolis","AEK",1,1],["2026-09-13","Kalamata","Volos NFC",3,1],["2026-09-13","Kifisia","Levadeiakos",0,0],["2026-09-19","Atromitos","Kifisia",1,2],["2026-09-19","Aris","Iraklis",0,0],["2026-09-20","Levadeiakos","Olympiakos",0,1],["2026-09-20","Volos NFC","AEK",1,2],["2026-09-20","OFI Crete","Asteras Tripolis",2,2],["2026-09-20","Kalamata","Panathinaikos",0,1],["2026-09-20","Panetolikos","PAOK",1,3],["2026-10-10","AEK","OFI Crete",3,0],["2026-10-10","Asteras Tripolis","Atromitos",2,1],["2026-10-11","Iraklis","Levadeiakos",2,0],["2026-10-11","Aris","Volos NFC",3,2],["2026-10-11","Kifisia","Panetolikos",2,0],["2026-10-11","Olympiakos","Panathinaikos",1,0],["2026-10-12","PAOK","Kalamata",1,3],["2026-10-17","Levadeiakos","Volos NFC",0,0],["2026-10-18","Kalamata","OFI Crete",4,3],["2026-10-18","Panetolikos","Olympiakos",0,2],["2026-10-18","Panathinaikos","Asteras Tripolis",5,1],["2026-10-18","Kifisia","Aris",1,2],["2026-10-18","PAOK","Iraklis",2,1],["2026-10-24","AEK","Panetolikos",5,0],["2026-10-24","Asteras Tripolis","Levadeiakos",0,0],["2026-10-24","Iraklis","Kifisia",2,3],["2026-10-25","Olympiakos","Kalamata",5,0],["2026-10-25","Volos NFC","Panathinaikos",0,1],["2026-10-25","Aris","Atromitos",3,1],["2026-10-25","OFI Crete","PAOK",2,1],["2026-10-31","Kifisia","Olympiakos",2,3],["2026-11-01","Panathinaikos","AEK",2,0],["2026-11-01","Panetolikos","OFI Crete",0,1],["2026-11-01","Levadeiakos","Aris",3,0],["2026-11-01","PAOK","Asteras Tripolis",2,1],["2026-11-02","Atromitos","Volos NFC",3,0],["2026-11-02","Kalamata","Iraklis",1,1],["2026-11-07","Volos NFC","Kifisia",1,3],["2026-11-07","Aris","Panetolikos",3,0],["2026-11-08","Olympiakos","PAOK",1,1],["2026-11-08","OFI Crete","Atromitos",0,0],["2026-11-08","Asteras Tripolis","Kalamata",1,1],["2026-11-08","AEK","Levadeiakos",2,1],["2026-11-08","Iraklis","Panathinaikos",1,2],["2026-11-21","Kalamata","AEK",0,1],["2026-11-22","Levadeiakos","Atromitos",1,1],["2026-11-22","Panetolikos","Volos NFC",1,0],["2026-11-22","Panathinaikos","OFI Crete",2,0],["2026-11-22","Olympiakos","Iraklis",6,2],["2026-11-22","PAOK","Kifisia",4,0],["2026-11-23","Asteras Tripolis","Aris",0,1]];
const GR = { extra: {}, fuente: "", err: "", at: 0 };
const GR_NOM = [[/olymp/, "Olympiakos"], [/panathin/, "Panathinaikos"], [/paok/, "PAOK"], [/\baek\b/, "AEK"], [/laris/, "Larisa"], [/\baris\b/, "Aris"],
  [/asteras/, "Asteras Tripolis"], [/atromitos/, "Atromitos"], [/iraklis/, "Iraklis"], [/kalamata/, "Kalamata"], [/kifisi/, "Kifisia"],
  [/le[vb]a?d[ei]{1,2}akos/, "Levadeiakos"], [/\bofi\b/, "OFI Crete"], [/pan?a?[ie]?tolikos|panaitolikos/, "Panetolikos"], [/volos/, "Volos NFC"],
  [/lamia/, "Lamia"], [/panserraikos/, "Panserraikos"], [/giannina/, "Giannina"], [/kallithea/, "Athens Kallithea"]];
function grNom(n) {
  const t = String(n || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ");
  for (const [re, c] of GR_NOM) if (re.test(t)) return c;
  return String(n || "?").trim();
}
function grPartido(d, st, hn, an, hg, ag) {
  const h = grNom(hn), a = grNom(an), dia = String(d).slice(0, 10);
  const ih = "gr:" + h, ia = "gr:" + a;
  FUT.teams[ih] = h; FUT.teams[ia] = a;
  const fin = st === "FINISHED";
  return { id: "gr_" + dia + "_" + h.replace(/\s/g, "") + "_" + a.replace(/\s/g, ""), d, c: "GSL", h: ih, a: ia, st,
    hg: fin && hg != null && hg !== "" ? +hg : null, ag: fin && ag != null && ag !== "" ? +ag : null, stg: "" };
}
async function grCargar() {
  for (const [d, h, a, hg, ag] of GR_HIST) { const m = grPartido(d + "T16:00:00Z", "FINISHED", h, a, hg, ag); FUT.matches.set(m.id, m); }
  try { const x = await futRedis(["GET", "fut:gr"]); GR.extra = x ? JSON.parse(x) : {}; } catch (e) { GR.extra = {}; }
  for (const id in GR.extra) { const m = GR.extra[id]; FUT.matches.set(m.id, m); if (m.h) FUT.teams[m.h] = m.h.slice(3); if (m.a) FUT.teams[m.a] = m.a.slice(3); }
}
async function grJson(url, headers) {
  const r = await fetch(url, { headers: headers || {}, signal: AbortSignal.timeout(20000) });
  if (!r.ok) { soltar(r); throw new Error("http_" + r.status); }
  return r.json();
}
async function grApiFootball(desde, hasta) {
  const y = +hasta.slice(0, 4), mes = +hasta.slice(5, 7), temp = mes >= 7 ? y : y - 1;
  const j = await grJson("https://v3.football.api-sports.io/fixtures?league=197&season=" + temp + "&from=" + desde + "&to=" + hasta, { "x-apisports-key": AF_KEY });
  const e = j.errors; if (e && (Array.isArray(e) ? e.length : Object.keys(e).length)) throw new Error("af_" + JSON.stringify(e).slice(0, 80));
  return (j.response || []).map(x => {
    const s = (x.fixture && x.fixture.status && x.fixture.status.short) || "NS";
    const st = /^(FT|AET|PEN)$/.test(s) ? "FINISHED" : /^(1H|HT|2H|ET|BT|P|LIVE|INT)$/.test(s) ? "IN_PLAY" : /^(PST|CANC|ABD|SUSP|AWD|WO)$/.test(s) ? "POSTPONED" : "TIMED";
    const ft = (x.score && x.score.fulltime) || x.goals || {};
    return grPartido(x.fixture.date, st, x.teams.home.name, x.teams.away.name, ft.home, ft.away);
  });
}
async function grEspn(desde, hasta) {   // 4-dic-2026: si ESPN rechaza el rango (http_400) se pide por semanas o por día
  return (await cpEspnRaw("gre.1", desde, hasta)).map(e => espnPartido(e, grPartido)).filter(Boolean);
}
async function grVentana(desde, hasta) {
  let lista = null, err = [];
  if (AF_KEY) { try { lista = await grApiFootball(desde, hasta); GR.fuente = "api-football"; if (!lista.length) lista = null; } catch (e) { err.push("af: " + e.message); } }
  if (!lista) { try { lista = await grEspn(desde, hasta); GR.fuente = "espn"; } catch (e) { err.push("espn: " + e.message); } }
  GR.err = err.join(" · "); GR.at = Date.now();
  if (!lista) throw new Error(GR.err || "grecia");
  let cambio = false;
  for (const m of lista) if (m.st === "FINISHED" && m.hg != null && !GR.extra[m.id]) { GR.extra[m.id] = m; cambio = true; }
  if (cambio) {
    const ks = Object.keys(GR.extra).sort((x, y) => (GR.extra[x].d < GR.extra[y].d ? -1 : 1));
    ks.slice(0, Math.max(0, ks.length - 500)).forEach(k => delete GR.extra[k]);
    await futRedis(["SET", "fut:gr", JSON.stringify(GR.extra)]);
  }
  return lista;
}

// ===================== 🎟️ TRIPLES (Zulia y Táchira) — PRUEBA =====================
// Baja el historial de lotoven.com (semana por semana), lo guarda en Redis por mes ("tp:<lot>:<AAAA-MM>")
// y mide si una "Señal" de terminales o de signos le gana al azar. Todavía NO sale en el panel.
const TP_FUENTE = { zulia: "https://lotoven.com/loteria/triplezulia/", tachira: "https://lotoven.com/loteria/tripletachira/", chance: "https://lotoven.com/loteria/triplechance/" };
const TP = { corriendo: false, prog: "", err: "", semanas: 0, dias: 0, formato: "", res: {} };
const TP_SIG = { ari: "Aries", tau: "Tauro", gem: "Géminis", can: "Cáncer", leo: "Leo", vir: "Virgo", lib: "Libra", esc: "Escorpio", sag: "Sagitario", cap: "Capricornio", acu: "Acuario", pis: "Piscis" };
function tpTexto(h) { return String(h).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim(); }
// Tabla: fila de arriba con las fechas; cada fila de abajo empieza con la hora y en cada celda "AAA BBB CCC Sig"
function tpParse(html, fechaSola) {
  const out = {};
  const filas = String(html).match(/<tr[\s\S]*?<\/tr>/gi) || [];
  let fechas = null;
  for (const tr of filas) {
    const cel = (tr.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || []).map(tpTexto);
    if (!cel.length) continue;
    const fs = cel.map(c => (/(\d{4}-\d{2}-\d{2})/.exec(c) || [])[1] || null);
    if (fs.filter(Boolean).length) { fechas = fs; continue; }
    const hm = /^(\d{1,2}):(\d{2})/.exec(cel[0]); if (!hm) continue;
    const hora = hm[1].padStart(2, "0") + ":" + hm[2];
    for (let i = 1; i < cel.length; i++) {
      const f = fechas ? fechas[i] : fechaSola; if (!f) continue;
      const m = /(\d{3})\D+(\d{3})\D+(\d{3})\s*([A-Za-zÁÉÍÓÚáéíóú]{3})?/.exec(cel[i]); if (!m) continue;
      (out[f] = out[f] || []).push([hora, m[1], m[2], m[3], m[4] ? m[4].slice(0, 3).toLowerCase() : ""]);
    }
  }
  return out;
}
async function tpBajar(url) {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (BotAnimalitos)", "Accept": "text/html" }, signal: AbortSignal.timeout(25000) });
  if (r.status === 404) { soltar(r); return ""; }
  if (!r.ok) { soltar(r); throw new Error("http_" + r.status); }
  return r.text();
}
async function tpMes(lot, mes) { try { const x = await redis(["GET", "tp:" + lot + ":" + mes]); return x ? JSON.parse(x) : {}; } catch (e) { return {}; } }
async function tpHistorial(anios) {
  if (TP.corriendo) return; TP.corriendo = true; TP.err = "";
  try {
    const hoy = hoyVE();
    for (const lot in TP_FUENTE) {
      const meses = {};
      // de hoy hacia atrás, semana por semana (lunes a domingo)
      let d = new Date(hoy + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const fin = new Date(hoy + "T12:00:00Z"); fin.setUTCFullYear(fin.getUTCFullYear() - anios);
      let vacias = 0;
      for (; d > fin; d.setUTCDate(d.getUTCDate() - 7)) {
        const ini = d.toISOString().slice(0, 10), f2 = new Date(d); f2.setUTCDate(f2.getUTCDate() + 6); const fi = f2.toISOString().slice(0, 10);
        const mes = ini.slice(0, 7);
        if (!meses[mes]) meses[mes] = await tpMes(lot, mes);
        const mes2 = fi.slice(0, 7); if (!meses[mes2]) meses[mes2] = await tpMes(lot, mes2);
        const yaTodo = [0, 1, 2, 3, 4, 5].every(k => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + k); const s = x.toISOString().slice(0, 10); return (meses[s.slice(0, 7)] || {})[s]; });
        if (yaTodo && fi < futSumDias(hoy, -8)) continue;
        TP.prog = lot + " " + ini;
        let dias = {};
        try { dias = tpParse(await tpBajar(TP_FUENTE[lot] + "historial/" + ini + "/" + fi + "/")); TP.formato = "historial por semana"; }
        catch (e) { TP.err = lot + " " + ini + ": " + e.message; }
        const n = Object.keys(dias).length;
        if (!n) { if (++vacias >= 6) break; } else vacias = 0;   // 6 semanas seguidas sin nada: ya no hay más historial
        for (const f in dias) { const m = f.slice(0, 7); meses[m] = meses[m] || await tpMes(lot, m); meses[m][f] = dias[f]; }
        TP.semanas++; TP.dias += n;
        for (const m of [mes, mes2]) if (meses[m] && Object.keys(meses[m]).length) await redis(["SET", "tp:" + lot + ":" + m, JSON.stringify(meses[m])]);
        await new Promise(r => setTimeout(r, 2500));
      }
    }
    TP.prog = "listo";
  } catch (e) { TP.err = String(e.message || e); TP.prog = "error"; }
  finally { TP.corriendo = false; TP.res = {}; }
}
async function tpSorteos(lot, anios) {
  const hoy = hoyVE(), out = [];
  const d = new Date(hoy + "T12:00:00Z"); d.setUTCDate(1); d.setUTCFullYear(d.getUTCFullYear() - anios);
  const meses = []; for (; d.toISOString().slice(0, 7) <= hoy.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) meses.push(d.toISOString().slice(0, 7));
  for (let i = 0; i < meses.length; i += 50) {
    const vals = await redis(["MGET", ...meses.slice(i, i + 50).map(m => "tp:" + lot + ":" + m)]) || [];
    vals.forEach(v => { if (!v) return; const o = JSON.parse(v); for (const f in o) o[f].forEach(x => out.push([f].concat(x))); });
  }
  return out.sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));   // [fecha, hora, A, B, C, signo]
}
// Prueba: antes de cada sorteo, con lo que había hasta ese momento, se eligen 10 terminales y 3 signos; ¿cuántas veces salió uno?
function tpPrueba(S) {
  const T = x => x.slice(1), cuenta = () => ({ n: 0, ok: 0 });
  const R = { terminales: { azar: 10, frecuentes30: cuenta(), atrasados: cuenta(), mixto: cuenta(), frecuentesTodo: cuenta() },
              signos: { azar: 25, frecuentes60: cuenta(), atrasados: cuenta() }, porAnio: {}, jaulaTerminal: {} };
  const dig = [0, 1, 2].map(() => [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), cuantos = {};
  // 🎯 triples completos: listas de 10 y de 30 triples; acierta si sale en A, B o C. Azar: 10 → 3,0% · 30 → 8,7%
  R.triples = { azar10: 3.0, azar30: 8.7 };
  const MT = ["repetidos", "centenaTerminal", "porPosicion"];
  MT.forEach(k => { R.triples[k + "10"] = cuenta(); R.triples[k + "30"] = cuenta(); });
  const porAnioT = {};
  const ultT = {}, ultS = {}, totT = {}, totS = {};
  const vent = [];   // últimos sorteos para frecuencias recientes
  const top = (obj, k, inv) => Object.keys(obj).sort((a, b) => inv ? obj[a] - obj[b] : obj[b] - obj[a]).slice(0, k);
  const TER = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, "0")), SIG = Object.keys(TP_SIG);
  S.forEach((x, i) => {
    const [f, h, A, B, C, sg] = x, ter = [T(A), T(B), T(C)];
    if (i >= 300) {
      const f30 = {}, f60 = {};
      vent.slice(-90).forEach(v => [T(v[2]), T(v[3]), T(v[4])].forEach(t => f30[t] = (f30[t] || 0) + 1));
      vent.slice(-180).forEach(v => { if (v[5]) f60[v[5]] = (f60[v[5]] || 0) + 1; });
      TER.forEach(t => { f30[t] = f30[t] || 0; }); SIG.forEach(s => { f60[s] = f60[s] || 0; });
      const at = {}; TER.forEach(t => at[t] = ultT[t] == null ? -1 : ultT[t]);
      const as = {}; SIG.forEach(s => as[s] = ultS[s] == null ? -1 : ultS[s]);
      const tt = {}; TER.forEach(t => tt[t] = totT[t] || 0);
      const L = { frecuentes30: top(f30, 10), atrasados: top(at, 10, true), frecuentesTodo: top(tt, 10) };
      L.mixto = top(f30, 5).concat(top(at, 10, true).filter(t => !top(f30, 5).includes(t)).slice(0, 5));
      // 🔒 ¿conviene sacar un rato el terminal que acaba de salir? (sorteos atrás: 1 = el último, 3 = un día, 9 = 3 días, 18 = una semana)
      const ordT = Object.keys(tt).sort((a, b) => tt[b] - tt[a]);
      for (const q of [0, 1, 3, 9, 18]) {
        const LQ = ordT.filter(t => q === 0 || ultT[t] == null || i - 1 - ultT[t] >= q).slice(0, 10);
        const o = R.jaulaTerminal["quita" + q] = R.jaulaTerminal["quita" + q] || { n: 0, ok: 0 };
        o.n++; if (ter.some(t => LQ.includes(t))) o.ok++;
      }
      const an = f.slice(0, 4);
      for (const k in L) { const hit = ter.some(t => L[k].includes(t)); R.terminales[k].n++; if (hit) R.terminales[k].ok++;
        const y = (R.porAnio[an] = R.porAnio[an] || {}); y[k] = y[k] || { n: 0, ok: 0 }; y[k].n++; if (hit) y[k].ok++; }
      {
        const cen = dig[0].map((v, d) => [d, v]).sort((a, b) => b[1] - a[1]);
        const tops = Object.keys(totT).sort((a, b) => totT[b] - totT[a]);
        const rep = Object.keys(cuantos).sort((a, b) => cuantos[b] - cuantos[a]);
        // centena × terminal: probabilidad = (veces centena) × (veces terminal)
        const ct = []; cen.slice(0, 4).forEach(([d, v]) => tops.slice(0, 15).forEach(t => ct.push([d + t, v * totT[t]])));
        ct.sort((a, b) => b[1] - a[1]);
        // por posición: (centena) × (decena) × (unidad)
        const pp = [];
        const o0 = dig[0].map((v, d) => [d, v]).sort((a, b) => b[1] - a[1]).slice(0, 5), o1 = dig[1].map((v, d) => [d, v]).sort((a, b) => b[1] - a[1]).slice(0, 5), o2 = dig[2].map((v, d) => [d, v]).sort((a, b) => b[1] - a[1]).slice(0, 5);
        o0.forEach(a => o1.forEach(b => o2.forEach(c => pp.push(["" + a[0] + b[0] + c[0], a[1] * b[1] * c[1]])))); pp.sort((a, b) => b[1] - a[1]);
        const LT = { repetidos: rep, centenaTerminal: ct.map(x => x[0]), porPosicion: pp.map(x => x[0]) };
        const an2 = f.slice(0, 4);
        for (const k in LT) for (const N of [10, 30]) {
          const L = new Set(LT[k].slice(0, N)), hit = [A, B, C].some(n => L.has(n));
          R.triples[k + N].n++; if (hit) R.triples[k + N].ok++;
          if (N === 30) { const y = (porAnioT[an2] = porAnioT[an2] || {}); y[k] = y[k] || { n: 0, ok: 0 }; y[k].n++; if (hit) y[k].ok++; }
        }
        if (i === S.length - 1 || i === S.length - 2) {}
        R.triplesHoy = { repetidos: rep.slice(0, 10), centenaTerminal: ct.slice(0, 10).map(x => x[0]), porPosicion: pp.slice(0, 10).map(x => x[0]) };
      }
      if (sg) {
        const LS = { frecuentes60: top(f60, 3), atrasados: top(as, 3, true) };
        for (const k in LS) { R.signos[k].n++; if (LS[k].includes(sg)) R.signos[k].ok++; }
      }
    }
    [A, B, C].forEach(n => { if (/^\d{3}$/.test(n)) for (let k = 0; k < 3; k++) dig[k][+n[k]]++; });
    [A, B, C].forEach(n => { cuantos[n] = (cuantos[n] || 0) + 1; });
    ter.forEach(t => { ultT[t] = i; totT[t] = (totT[t] || 0) + 1; }); if (sg) { ultS[sg] = i; totS[sg] = (totS[sg] || 0) + 1; }
    vent.push(x); if (vent.length > 400) vent.shift();
  });
  // azar real de "uno de 10 terminales" cuando salen 3 terminales (A, B, C): 1 − 0,9³ ≈ 27%
  R.terminales.azar = 27.1;
  for (const an in R.porAnio) for (const k in R.porAnio[an]) { const o = R.porAnio[an][k]; R.porAnio[an][k] = Math.round(o.ok / o.n * 1000) / 10 + "% de " + o.n; }
  const tot = Object.entries(totT).sort((a, b) => b[1] - a[1]);
  R.diagnostico = { terminalesMas: tot.slice(0, 12), terminalesMenos: tot.slice(-12), terminalesNuncaVistos: 100 - tot.length,
    digitosCentena: dig[0], digitosDecena: dig[1], digitosUnidad: dig[2], triplesDistintos: Object.keys(cuantos).length,
    triplesMasRepetidos: Object.entries(cuantos).sort((a, b) => b[1] - a[1]).slice(0, 10) };
  for (const an in porAnioT) for (const k in porAnioT[an]) { const o = porAnioT[an][k]; porAnioT[an][k] = Math.round(o.ok / o.n * 1000) / 10 + "% de " + o.n; }
  R.triplesPorAnio30 = porAnioT;
  for (const g of ["terminales", "signos", "triples", "jaulaTerminal"]) for (const k in R[g]) if (typeof R[g][k] === "object") R[g][k].pct = R[g][k].n ? Math.round(R[g][k].ok / R[g][k].n * 1000) / 10 : null;
  return R;
}
async function tpRespuesta(q) {
  const anios = Math.min(8, Math.max(1, +q.get("anios") || 8));
  if (!TP.corriendo && (TP.prog !== "listo" || q.get("rehacer") === "1")) tpHistorial(anios).catch(e => { TP.err = String(e.message || e); });
  if (TP.corriendo) return { ok: true, preparando: true, progreso: TP.prog, semanas: TP.semanas, diasLeidos: TP.dias, error: TP.err, nota: "Bajando el historial de los triples. Vuelve a abrir este link en unos minutos (son varios años, puede tardar 30-60 min)." };
  const out = { ok: true, estado: TP.prog, error: TP.err, formato: TP.formato };
  for (const lot in TP_FUENTE) {
    const S = await tpSorteos(lot, anios);
    out[lot] = { sorteos: S.length, desde: S.length ? S[0][0] : null, hasta: S.length ? S[S.length - 1][0] : null, ultimos: S.slice(-3), prueba: S.length > 400 ? tpPrueba(S) : "pocos datos" };
  }
  return out;
}

// 🎟️ TRIPLE ZULIA en el bot: Señal de 10 terminales + 10 triples fuertes (centena × terminal), con lo probado en /api/triples
const TZS = { zulia: { c: null, t: 0, act: 0, actOcupado: false, err: "" }, tachira: { c: null, t: 0, act: 0, actOcupado: false, err: "" }, chance: { c: null, t: 0, act: 0, actOcupado: false, err: "" } };
const TZ = TZS.zulia;
async function tzActualizar(lot = "zulia") {
  const TZ = TZS[lot];   // baja la semana actual (y la anterior los lunes) y la guarda
  if (TZ.actOcupado) return; TZ.actOcupado = true;
  try {
    const hoy = hoyVE(), d = new Date(hoy + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const sem = [d.toISOString().slice(0, 10)]; if (hoy === sem[0]) { const p = new Date(d); p.setUTCDate(p.getUTCDate() - 7); sem.push(p.toISOString().slice(0, 10)); }
    for (const ini of sem) {
      const f2 = new Date(ini + "T12:00:00Z"); f2.setUTCDate(f2.getUTCDate() + 6); const fi = f2.toISOString().slice(0, 10);
      const dias = tpParse(await tpBajar(TP_FUENTE[lot] + "historial/" + ini + "/" + fi + "/"));
      const meses = {};
      for (const f in dias) { const m = f.slice(0, 7); meses[m] = meses[m] || await tpMes(lot, m); meses[m][f] = dias[f]; }
      for (const m in meses) await redis(["SET", "tp:" + lot + ":" + m, JSON.stringify(meses[m])]);
    }
    TZ.act = Date.now(); TZ.c = null;
  } finally { TZ.actOcupado = false; }
}
function tzListas(totT, dig) {
  const ter = Object.keys(totT).sort((a, b) => totT[b] - totT[a]);
  const cen = dig.map((v, d) => [d, v]).sort((a, b) => b[1] - a[1]);
  const ct = []; cen.slice(0, 4).forEach(([d, v]) => ter.slice(0, 15).forEach(t => ct.push([d + t, v * totT[t]])));
  ct.sort((a, b) => b[1] - a[1]);
  return { ter: ter.slice(0, 10), tri: ct.slice(0, 10).map(x => x[0]) };
}
async function tzRespuesta(lot = "zulia") {
  const TZ = TZS[lot], NOM = lot === "tachira" ? "Táchira" : lot === "chance" ? "Chance" : "Zulia", CH = lot === "chance", Q = 27;
  if (!TZ.actOcupado && Date.now() - TZ.act > 15 * 60000) { try { await tzActualizar(lot); } catch (e) { TZ.err = String(e.message || e); } }
  if (TZ.c && Date.now() - TZ.t < 5 * 60000) return TZ.c;
  const S = await tpSorteos(lot, 8);
  if (S.length < 400) { if (!TP.corriendo) tpHistorial(8).catch(e => { TP.err = String(e.message || e); }); return { ok: true, preparando: true, nota: "Todavía no hay historial del " + NOM + ". El servidor lo está bajando (puede tardar un rato). Vuelve más tarde." }; }
  const totT = {}, dig = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ultT = {};
  // Chance: los 10 terminales más salidos, sin los que salieron en los últimos 27 sorteos (probado 2022-2026: 35,5% contra 27,1% de azar)
  const lista = i => CH ? { ter: Object.keys(totT).sort((a, b) => totT[b] - totT[a]).filter(t => ultT[t] == null || i - 1 - ultT[t] >= Q).slice(0, 10), tri: [] } : tzListas(totT, dig);
  const hoy = hoyVE(), d7 = futSumDias(hoy, -6);
  let n = 0, ok = 0, nT = 0, okT = 0; const sem = { n: 0, ok: 0, tn: 0, tok: 0 }, dia = { n: 0, ok: 0 };
  const det = [];
  // ♈ signos: los 3 más atrasados (probado: 27,6% contra 25% al azar)
  let sgN = 0, sgOk = 0;
  const ultS = {}, sigAtr = j => Object.keys(TP_SIG).map(k => [k, ultS[k] == null ? 9999 : j - 1 - ultS[k]]).sort((a, b) => b[1] - a[1]).slice(0, 3), sigHoy = [];
  S.forEach((x, i) => {
    const [f, h, A, B, C, sg] = x, ts = [A, B, C].map(v => v.slice(1));
    if (f === hoy) sigHoy.push({ h, s: sg, sel: sigAtr(i).map(x => x[0]), ok: !!sg && sigAtr(i).some(x => x[0] === sg) });
    if (sg && i >= 300) { sgN++; if (sigAtr(i).some(x => x[0] === sg)) sgOk++; }
    if (sg) ultS[sg] = i;
    if (i >= 300) {
      const L = lista(i), hitT = ts.filter(t => L.ter.includes(t)), hitTr = [A, B, C].filter(v => L.tri.includes(v));
      n++; if (hitT.length) ok++; nT++; if (hitTr.length) okT++;
      if (f >= d7) { sem.n++; if (hitT.length) sem.ok++; sem.tn++; if (hitTr.length) sem.tok++; det.push({ f, h, n: [A, B, C], s: sg, okT: hitT, okTr: hitTr }); }
      if (f === hoy) { dia.n++; if (hitT.length) dia.ok++; }
    }
    ts.forEach(t => { totT[t] = (totT[t] || 0) + 1; ultT[t] = i; }); [A, B, C].forEach(v => { if (/^\d{3}$/.test(v)) dig[+v[0]]++; });
  });
  const L = lista(S.length), esp = S.length * 3 / 100;
  const dobles = ["00", "11", "22", "33", "44", "55", "66", "77", "88", "99"].map(t => [t, totT[t] || 0]).filter(x => x[1] < esp * 0.7).sort((a, b) => a[1] - b[1]);
  TZ.c = { ok: true, at: Date.now(), desde: S[0][0], sorteos: S.length, normal: Math.round(esp),
    terminales: L.ter.map(t => [t, totT[t]]), triples: L.tri, dobles,
    total: { n, ok, pct: Math.round(ok / n * 1000) / 10, azar: 27.1 }, totalTriples: { n: nT, ok: okT, pct: Math.round(okT / nT * 1000) / 10, azar: 3.0 },
    semana: sem, hoy: dia, ultimos: det.slice(CH ? -33 : -21), modo: lot, quita: CH ? Q : 0, err: TZ.err || "",
    signos: (sgN > 200 && !CH) ? { prox: sigAtr(S.length).map(([k, g]) => [k, TP_SIG[k], g]), hoy: sigHoy, nombres: TP_SIG, prueba: String(Math.round(sgOk / sgN * 1000) / 10).replace(".", ",") + "% (azar 25%)" } : null };
  TZ.t = Date.now();
  return TZ.c;
}


// 🔬 Pruebas extra de triples: franja horaria, día de la semana, signo anterior y "lo que salió antes". Cada lista se arma solo con lo que había hasta ese sorteo.
function tpExtra(S) {
  const TER = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, "0")), SIG = Object.keys(TP_SIG);
  const dow = f => new Date(f + "T12:00:00Z").getUTCDay();
  const top = (o, k, ks) => ks.map(t => [t, o && o[t] || 0]).sort((a, b) => b[1] - a[1]).slice(0, k).map(x => x[0]);
  const M = {}, add = (k, n, ok) => { const o = M[k] = M[k] || { n: 0, ok: 0 }; o.n += n; o.ok += ok; };
  const C = { glob: {}, hora: {}, dia: {}, horaDia: {}, sigAnt: {}, sigHora: {} }, SUC = {}, SC = { glob: {}, hora: {}, dia: {}, sigAnt: {}, horaDia: {} };
  const bump = (o, key, v) => { const x = o[key] = o[key] || {}; x[v] = (x[v] || 0) + 1; };
  const totS2 = {}, POR = {}, ultT = {}, totT = {}, ultS = {}, diasAnio = {};
  S.forEach((x, i) => {
    const [f, h, A, B, C3, sg] = x, ter = [A, B, C3].map(v => v.slice(1)), d = dow(f), P = i ? S[i - 1] : null;
    const ctx = { glob: "g", hora: h, dia: d, horaDia: h + "|" + d, sigAnt: P ? P[5] : "", sigHora: (P ? P[5] : "") + "|" + h };
    if (i >= Math.min(1000, Math.floor(S.length / 3))) {
      const an = f.slice(0, 4), hit = L => ter.some(t => L.includes(t));
      for (const k in ctx) {
        const c = C[k][ctx[k]]; if (!c || Object.keys(c).length < 5) continue;
        const ok = hit(top(c, 10, TER)) ? 1 : 0; add("term_" + k, 1, ok);
      }
      if (P) {   // sucesores: lo que salió después de cada terminal del sorteo anterior
        const v = {}; [P[2], P[3], P[4]].map(q => q.slice(1)).forEach(pt => { const u = SUC[pt]; if (u) for (const t in u) v[t] = (v[t] || 0) + u[t]; });
        if (Object.keys(v).length) add("term_trasTerminales", 1, hit(top(v, 10, TER)) ? 1 : 0);
        // ¿el terminal del anterior se repite en el siguiente?
        add("repite_algun_terminal_del_anterior", 1, [P[2], P[3], P[4]].some(q => ter.includes(q.slice(1))) ? 1 : 0);
      }
      add("azar_10_terminales", 1, 0);
      // 🔒 más salidos de todo el historial, saltando los que salieron en los últimos q sorteos (por año)
      const ordT = TER.slice().sort((a, b) => (totT[b] || 0) - (totT[a] || 0));
      for (const q of [0, 9, 18, 27, 36, 54]) {
        const LQ = ordT.filter(t => q === 0 || ultT[t] == null || i - 1 - ultT[t] >= q).slice(0, 10), ok = hit(LQ) ? 1 : 0;
        add("quita" + q, 1, ok); add("quita" + q + "_" + an, 1, ok);
      }
      if (sg) {   // 3 signos más atrasados, por año
        const at = SIG.map(k => [k, ultS[k] == null ? 9999 : i - 1 - ultS[k]]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
        const ok = at.includes(sg) ? 1 : 0; add("signoAtrasados", 1, ok); add("signoAtrasados_" + an, 1, ok);
        const fr = SIG.slice().sort((a, b) => (totS2[b] || 0) - (totS2[a] || 0)).slice(0, 3), ok2 = fr.includes(sg) ? 1 : 0; add("signoMasSalidos", 1, ok2); add("signoMasSalidos_" + an, 1, ok2);
      }
      if (sg) for (const k in SC) {
        const key = k === "glob" ? "g" : k === "hora" ? h : k === "dia" ? d : k === "sigAnt" ? (P ? P[5] : "") : h + "|" + d;
        const c = SC[k][key]; if (!c || Object.keys(c).length < 3) continue;
        add("signo_" + k, 1, top(c, 3, SIG).includes(sg) ? 1 : 0);
      }
    }
    for (const k in ctx) for (const t of ter) bump(C[k], ctx[k], t);
    ter.forEach(t => { ultT[t] = i; totT[t] = (totT[t] || 0) + 1; }); if (sg) { ultS[sg] = i; totS2[sg] = (totS2[sg] || 0) + 1; }
    { const an0 = f.slice(0, 4); diasAnio[an0] = diasAnio[an0] || { d: new Set(), n: 0 }; diasAnio[an0].d.add(f); diasAnio[an0].n++; }
    if (P) [P[2], P[3], P[4]].map(q => q.slice(1)).forEach(pt => ter.forEach(t => bump(SUC, pt, t)));
    if (sg) for (const k in SC) { const key = k === "glob" ? "g" : k === "hora" ? h : k === "dia" ? d : k === "sigAnt" ? (P ? P[5] : "") : h + "|" + d; bump(SC[k], key, sg); }
  });
  delete M.azar_10_terminales;
  const out = { nota: "Terminales: azar 27,1% (10 de 100, salen 3). Signos: azar 25% (3 de 12). Error normal de cada número: ±0,8 puntos. repite_algun_terminal_del_anterior: azar 8,8%.", resultados: {} };
  for (const k in M) out.resultados[k] = { n: M[k].n, pct: Math.round(M[k].ok / M[k].n * 1000) / 10 };
  // ¿cuántas veces sale cada hora? y chi-cuadrado simple de terminales por franja (¿alguna franja tiene terminales distintos?)
  const porHora = {}; S.forEach(x => { porHora[x[1]] = (porHora[x[1]] || 0) + 1; });
  out.sorteosPorHora = porHora;
  out.sorteosPorDiaPorAnio = {}; for (const a in diasAnio) out.sorteosPorDiaPorAnio[a] = Math.round(diasAnio[a].n / diasAnio[a].d.size * 10) / 10;
  return out;
}
async function tpExtraRespuesta(q) {
  const out = { ok: true };
  for (const lot of (q.get("lot") ? [q.get("lot")] : ["chance", "tachira", "zulia"])) { const S = await tpSorteos(lot, 8); out[lot] = S.length > 600 ? tpExtra(S) : "pocos datos"; }
  return out;
}

// ===================== 🇹🇷 TURQUÍA (Süper Lig) =====================
// Historial: temporadas 2023-2026 de football-data.co.uk (archivos del dueño). Partidos de ahora: ESPN (tur.1, sin clave).
// Lo que se va jugando se guarda en Redis "fut:tr". Los nombres se dejan como en football-data.co.uk.
const TR_HIST = [["2023-08-11","Trabzonspor","Antalyaspor",1,0],["2023-08-12","Kasimpasa","Ankaragucu",3,2],["2023-08-12","Konyaspor","Istanbulspor",1,1],["2023-08-12","Kayserispor","Galatasaray",0,0],["2023-08-12","Pendikspor","Hatayspor",1,5],["2023-08-13","Sivasspor","Samsunspor",1,1],["2023-08-13","Ad. Demirspor","Rizespor",2,1],["2023-08-13","Fenerbahce","Gaziantep",2,1],["2023-08-14","Alanyaspor","Buyuksehyr",2,0],["2023-08-14","Karagumruk","Besiktas",0,1],["2023-08-18","Antalyaspor","Konyaspor",1,1],["2023-08-18","Istanbulspor","Kayserispor",1,1],["2023-08-19","Rizespor","Alanyaspor",0,0],["2023-08-19","Galatasaray","Trabzonspor",2,0],["2023-08-19","Hatayspor","Kasimpasa",0,0],["2023-08-20","Buyuksehyr","Karagumruk",0,2],["2023-08-20","Besiktas","Pendikspor",1,1],["2023-08-20","Gaziantep","Sivasspor",1,3],["2023-08-21","Ankaragucu","Ad. Demirspor",1,1],["2023-08-21","Samsunspor","Fenerbahce",0,2],["2023-08-25","Konyaspor","Gaziantep",2,0],["2023-08-26","Kasimpasa","Pendikspor",1,1],["2023-08-26","Trabzonspor","Rizespor",2,3],["2023-08-26","Sivasspor","Antalyaspor",1,1],["2023-08-27","Karagumruk","Ankaragucu",1,1],["2023-08-27","Kayserispor","Samsunspor",2,1],["2023-08-27","Alanyaspor","Hatayspor",0,0],["2023-09-01","Kasimpasa","Trabzonspor",1,5],["2023-09-01","Rizespor","Karagumruk",1,0],["2023-09-02","Buyuksehyr","Konyaspor",0,1],["2023-09-02","Pendikspor","Alanyaspor",1,1],["2023-09-02","Antalyaspor","Kayserispor",1,1],["2023-09-02","Gaziantep","Galatasaray",0,3],["2023-09-03","Besiktas","Sivasspor",2,0],["2023-09-03","Ankaragucu","Fenerbahce",0,1],["2023-09-03","Hatayspor","Ad. Demirspor",3,3],["2023-09-16","Kayserispor","Gaziantep",2,0],["2023-09-16","Konyaspor","Rizespor",1,2],["2023-09-16","Ad. Demirspor","Pendikspor",3,0],["2023-09-16","Galatasaray","Samsunspor",4,2],["2023-09-17","Fenerbahce","Antalyaspor",3,2],["2023-09-17","Istanbulspor","Buyuksehyr",0,2],["2023-09-17","Alanyaspor","Kasimpasa",3,3],["2023-09-17","Trabzonspor","Besiktas",3,0],["2023-09-18","Karagumruk","Hatayspor",0,0],["2023-09-18","Sivasspor","Ankaragucu",1,3],["2023-09-22","Gaziantep","Istanbulspor",2,0],["2023-09-23","Pendikspor","Karagumruk",1,1],["2023-09-23","Rizespor","Sivasspor",1,1],["2023-09-23","Antalyaspor","Samsunspor",2,0],["2023-09-23","Buyuksehyr","Galatasaray",1,2],["2023-09-24","Ankaragucu","Konyaspor",1,1],["2023-09-24","Besiktas","Kayserispor",2,1],["2023-09-24","Alanyaspor","Fenerbahce",0,1],["2023-09-24","Kasimpasa","Ad. Demirspor",2,1],["2023-09-25","Hatayspor","Trabzonspor",3,2],["2023-09-26","Istanbulspor","Galatasaray",0,1],["2023-09-27","Ad. Demirspor","Besiktas",4,2],["2023-09-28","Fenerbahce","Buyuksehyr",4,0],["2023-09-29","Samsunspor","Gaziantep",1,2],["2023-09-30","Sivasspor","Hatayspor",0,0],["2023-09-30","Istanbulspor","Antalyaspor",1,2],["2023-09-30","Trabzonspor","Pendikspor",2,1],["2023-09-30","Galatasaray","Ankaragucu",2,1],["2023-10-01","Karagumruk","Kasimpasa",2,3],["2023-10-01","Fenerbahce","Rizespor",5,0],["2023-10-01","Ad. Demirspor","Alanyaspor",4,0],["2023-10-01","Konyaspor","Besiktas",0,2],["2023-10-02","Kayserispor","Buyuksehyr",0,0],["2023-10-06","Ad. Demirspor","Trabzonspor",1,0],["2023-10-06","Alanyaspor","Karagumruk",2,1],["2023-10-07","Pendikspor","Sivasspor",2,3],["2023-10-07","Ankaragucu","Kayserispor",3,0],["2023-10-07","Antalyaspor","Galatasaray",0,2],["2023-10-07","Buyuksehyr","Gaziantep",2,0],["2023-10-08","Rizespor","Samsunspor",1,0],["2023-10-08","Besiktas","Istanbulspor",2,0],["2023-10-08","Hatayspor","Konyaspor",3,1],["2023-10-08","Kasimpasa","Fenerbahce",0,2],["2023-10-21","Kayserispor","Rizespor",3,1],["2023-10-21","Gaziantep","Antalyaspor",1,0],["2023-10-21","Konyaspor","Pendikspor",1,2],["2023-10-21","Galatasaray","Besiktas",2,1],["2023-10-22","Sivasspor","Kasimpasa",0,1],["2023-10-22","Istanbulspor","Ankaragucu",2,1],["2023-10-22","Fenerbahce","Hatayspor",4,2],["2023-10-22","Samsunspor","Buyuksehyr",0,0],["2023-10-23","Karagumruk","Ad. Demirspor",2,0],["2023-10-23","Trabzonspor","Alanyaspor",1,0],["2023-10-27","Hatayspor","Kayserispor",1,2],["2023-10-27","Kasimpasa","Istanbulspor",3,1],["2023-10-28","Alanyaspor","Sivasspor",1,2],["2023-10-28","Ad. Demirspor","Konyaspor",3,0],["2023-10-28","Rizespor","Galatasaray",0,1],["2023-10-29","Karagumruk","Trabzonspor",0,0],["2023-10-29","Ankaragucu","Samsunspor",2,0],["2023-10-29","Antalyaspor","Buyuksehyr",1,0],["2023-10-29","Pendikspor","Fenerbahce",0,5],["2023-10-30","Besiktas","Gaziantep",2,0],["2023-11-03","Galatasaray","Kasimpasa",2,1],["2023-11-04","Istanbulspor","Pendikspor",2,4],["2023-11-04","Samsunspor","Hatayspor",2,1],["2023-11-04","Fenerbahce","Trabzonspor",2,3],["2023-11-05","Sivasspor","Ad. Demirspor",1,1],["2023-11-05","Buyuksehyr","Ankaragucu",3,3],["2023-11-05","Konyaspor","Karagumruk",1,1],["2023-11-05","Antalyaspor","Besiktas",3,2],["2023-11-06","Gaziantep","Rizespor",2,0],["2023-11-06","Kayserispor","Alanyaspor",1,0],["2023-11-08","Samsunspor","Istanbulspor",2,1],["2023-11-10","Ankaragucu","Antalyaspor",0,4],["2023-11-10","Trabzonspor","Konyaspor",2,1],["2023-11-11","Kasimpasa","Kayserispor",3,4],["2023-11-11","Alanyaspor","Gaziantep",0,3],["2023-11-11","Karagumruk","Sivasspor",3,0],["2023-11-11","Hatayspor","Galatasaray",2,1],["2023-11-12","Pendikspor","Samsunspor",1,0],["2023-11-12","Besiktas","Buyuksehyr",1,0],["2023-11-12","Rizespor","Istanbulspor",1,0],["2023-11-12","Ad. Demirspor","Fenerbahce",0,0],["2023-11-25","Istanbulspor","Hatayspor",2,1],["2023-11-25","Gaziantep","Ankaragucu",0,1],["2023-11-25","Konyaspor","Kasimpasa",2,0],["2023-11-25","Galatasaray","Alanyaspor",4,0],["2023-11-26","Kayserispor","Ad. Demirspor",1,1],["2023-11-26","Antalyaspor","Rizespor",0,0],["2023-11-26","Samsunspor","Besiktas",1,2],["2023-11-26","Fenerbahce","Karagumruk",2,1],["2023-11-27","Buyuksehyr","Pendikspor",4,1],["2023-11-27","Sivasspor","Trabzonspor",3,3],["2023-12-01","Hatayspor","Antalyaspor",3,3],["2023-12-01","Karagumruk","Istanbulspor",3,0],["2023-12-02","Alanyaspor","Konyaspor",2,2],["2023-12-02","Rizespor","Buyuksehyr",3,2],["2023-12-02","Ad. Demirspor","Samsunspor",2,3],["2023-12-02","Pendikspor","Galatasaray",0,2],["2023-12-03","Kasimpasa","Gaziantep",4,2],["2023-12-03","Trabzonspor","Kayserispor",0,1],["2023-12-03","Ankaragucu","Besiktas",1,1],["2023-12-04","Fenerbahce","Sivasspor",4,1],["2023-12-08","Galatasaray","Ad. Demirspor",3,1],["2023-12-09","Antalyaspor","Karagumruk",2,1],["2023-12-09","Samsunspor","Kasimpasa",4,2],["2023-12-09","Besiktas","Fenerbahce",1,3],["2023-12-10","Istanbulspor","Alanyaspor",0,1],["2023-12-10","Buyuksehyr","Hatayspor",1,0],["2023-12-10","Kayserispor","Pendikspor",2,0],["2023-12-10","Gaziantep","Trabzonspor",1,3],["2023-12-11","Ankaragucu","Rizespor",1,1],["2023-12-11","Konyaspor","Sivasspor",0,1],["2023-12-19","Buyuksehyr","Sivasspor",3,1],["2023-12-19","Gaziantep","Ad. Demirspor",2,2],["2023-12-19","Istanbulspor","Trabzonspor",0,3],["2023-12-20","Kayserispor","Fenerbahce",3,4],["2023-12-20","Antalyaspor","Kasimpasa",0,0],["2023-12-20","Galatasaray","Karagumruk",1,0],["2023-12-21","Rizespor","Pendikspor",5,1],["2023-12-21","Samsunspor","Konyaspor",1,1],["2023-12-21","Ankaragucu","Hatayspor",0,0],["2023-12-21","Besiktas","Alanyaspor",1,3],["2023-12-23","Sivasspor","Istanbulspor",1,0],["2023-12-23","Karagumruk","Gaziantep",0,3],["2023-12-23","Trabzonspor","Buyuksehyr",1,1],["2023-12-24","Konyaspor","Kayserispor",2,0],["2023-12-24","Ad. Demirspor","Antalyaspor",2,1],["2023-12-24","Fenerbahce","Galatasaray",0,0],["2023-12-25","Alanyaspor","Samsunspor",3,1],["2023-12-25","Kasimpasa","Rizespor",2,2],["2023-12-25","Hatayspor","Besiktas",1,2],["2023-12-25","Pendikspor","Ankaragucu",1,1],["2024-01-05","Gaziantep","Pendikspor",2,2],["2024-01-05","Antalyaspor","Alanyaspor",0,0],["2024-01-05","Besiktas","Kasimpasa",1,3],["2024-01-06","Rizespor","Hatayspor",2,0],["2024-01-06","Buyuksehyr","Ad. Demirspor",0,0],["2024-01-06","Ankaragucu","Trabzonspor",0,1],["2024-01-06","Samsunspor","Karagumruk",1,0],["2024-01-07","Kayserispor","Sivasspor",1,3],["2024-01-07","Istanbulspor","Fenerbahce",1,5],["2024-01-07","Galatasaray","Konyaspor",3,0],["2024-01-09","Alanyaspor","Ankaragucu",1,1],["2024-01-09","Pendikspor","Antalyaspor",0,1],["2024-01-09","Kasimpasa","Buyuksehyr",0,3],["2024-01-09","Rizespor","Besiktas",0,4],["2024-01-10","Hatayspor","Gaziantep",0,0],["2024-01-10","Karagumruk","Kayserispor",4,1],["2024-01-10","Ad. Demirspor","Istanbulspor",2,2],["2024-01-10","Fenerbahce","Konyaspor",7,1],["2024-01-11","Sivasspor","Galatasaray",1,1],["2024-01-11","Trabzonspor","Samsunspor",2,1],["2024-01-13","Ankaragucu","Kasimpasa",3,1],["2024-01-13","Hatayspor","Pendikspor",1,1],["2024-01-13","Buyuksehyr","Alanyaspor",3,2],["2024-01-13","Besiktas","Karagumruk",3,0],["2024-01-13","Rizespor","Ad. Demirspor",1,0],["2024-01-14","Istanbulspor","Konyaspor",0,0],["2024-01-14","Antalyaspor","Trabzonspor",1,1],["2024-01-14","Samsunspor","Sivasspor",2,0],["2024-01-14","Gaziantep","Fenerbahce",0,1],["2024-01-15","Galatasaray","Kayserispor",2,1],["2024-01-20","Kasimpasa","Hatayspor",3,0],["2024-01-20","Alanyaspor","Rizespor",2,1],["2024-01-20","Karagumruk","Buyuksehyr",1,1],["2024-01-20","Ad. Demirspor","Ankaragucu",1,1],["2024-01-20","Pendikspor","Besiktas",4,0],["2024-01-21","Sivasspor","Gaziantep",2,2],["2024-01-21","Fenerbahce","Samsunspor",1,1],["2024-01-21","Konyaspor","Antalyaspor",1,1],["2024-01-21","Trabzonspor","Galatasaray",1,5],["2024-01-22","Kayserispor","Istanbulspor",0,1],["2024-01-23","Hatayspor","Alanyaspor",1,1],["2024-01-23","Besiktas","Ad. Demirspor",0,0],["2024-01-23","Pendikspor","Kasimpasa",3,2],["2024-01-24","Ankaragucu","Karagumruk",2,0],["2024-01-24","Gaziantep","Konyaspor",1,1],["2024-01-24","Antalyaspor","Sivasspor",2,1],["2024-01-24","Buyuksehyr","Fenerbahce",0,1],["2024-01-25","Samsunspor","Kayserispor",2,0],["2024-01-25","Galatasaray","Istanbulspor",3,1],["2024-01-25","Rizespor","Trabzonspor",1,0],["2024-01-27","Alanyaspor","Pendikspor",1,1],["2024-01-27","Ad. Demirspor","Hatayspor",0,1],["2024-01-28","Konyaspor","Buyuksehyr",2,3],["2024-01-28","Karagumruk","Rizespor",4,0],["2024-01-28","Sivasspor","Besiktas",1,0],["2024-01-28","Fenerbahce","Ankaragucu",2,1],["2024-01-29","Istanbulspor","Samsunspor",1,1],["2024-01-29","Kayserispor","Antalyaspor",1,1],["2024-01-29","Galatasaray","Gaziantep",2,1],["2024-01-29","Trabzonspor","Kasimpasa",2,3],["2024-02-02","Ankaragucu","Sivasspor",0,0],["2024-02-02","Hatayspor","Karagumruk",3,1],["2024-02-02","Samsunspor","Galatasaray",0,2],["2024-02-03","Rizespor","Konyaspor",0,0],["2024-02-03","Buyuksehyr","Istanbulspor",2,0],["2024-02-03","Antalyaspor","Fenerbahce",0,2],["2024-02-03","Gaziantep","Kayserispor",1,1],["2024-02-04","Pendikspor","Ad. Demirspor",2,1],["2024-02-04","Kasimpasa","Alanyaspor",2,1],["2024-02-04","Besiktas","Trabzonspor",2,0],["2024-02-09","Ad. Demirspor","Kasimpasa",1,3],["2024-02-10","Karagumruk","Pendikspor",2,0],["2024-02-10","Galatasaray","Buyuksehyr",2,0],["2024-02-11","Sivasspor","Rizespor",1,0],["2024-02-11","Istanbulspor","Gaziantep",1,3],["2024-02-11","Konyaspor","Ankaragucu",1,0],["2024-02-11","Fenerbahce","Alanyaspor",2,2],["2024-02-12","Trabzonspor","Hatayspor",2,0],["2024-02-12","Kayserispor","Besiktas",0,0],["2024-02-12","Samsunspor","Antalyaspor",2,0],["2024-02-16","Kasimpasa","Karagumruk",1,1],["2024-02-17","Antalyaspor","Istanbulspor",2,2],["2024-02-17","Hatayspor","Sivasspor",1,1],["2024-02-17","Rizespor","Fenerbahce",1,3],["2024-02-18","Alanyaspor","Ad. Demirspor",3,3],["2024-02-18","Gaziantep","Samsunspor",1,1],["2024-02-18","Pendikspor","Trabzonspor",0,2],["2024-02-18","Ankaragucu","Galatasaray",0,3],["2024-02-19","Besiktas","Konyaspor",2,0],["2024-02-19","Buyuksehyr","Kayserispor",2,3],["2024-02-23","Samsunspor","Rizespor",3,0],["2024-02-24","Kayserispor","Ankaragucu",3,2],["2024-02-24","Gaziantep","Buyuksehyr",0,2],["2024-02-24","Fenerbahce","Kasimpasa",2,1],["2024-02-24","Konyaspor","Hatayspor",2,0],["2024-02-25","Sivasspor","Pendikspor",4,1],["2024-02-25","Karagumruk","Alanyaspor",1,1],["2024-02-25","Trabzonspor","Ad. Demirspor",1,0],["2024-02-25","Istanbulspor","Besiktas",0,2],["2024-02-26","Galatasaray","Antalyaspor",2,1],["2024-03-01","Kasimpasa","Sivasspor",0,0],["2024-03-02","Ankaragucu","Istanbulspor",1,1],["2024-03-02","Rizespor","Kayserispor",3,0],["2024-03-02","Hatayspor","Fenerbahce",0,2],["2024-03-03","Buyuksehyr","Samsunspor",1,0],["2024-03-03","Pendikspor","Konyaspor",0,2],["2024-03-03","Besiktas","Galatasaray",0,1],["2024-03-04","Ad. Demirspor","Karagumruk",1,0],["2024-03-04","Alanyaspor","Trabzonspor",3,1],["2024-03-04","Antalyaspor","Gaziantep",1,0],["2024-03-08","Galatasaray","Rizespor",6,2],["2024-03-09","Sivasspor","Alanyaspor",1,2],["2024-03-09","Konyaspor","Ad. Demirspor",2,2],["2024-03-09","Buyuksehyr","Antalyaspor",1,0],["2024-03-09","Trabzonspor","Karagumruk",5,1],["2024-03-10","Kayserispor","Hatayspor",1,1],["2024-03-10","Istanbulspor","Kasimpasa",1,2],["2024-03-10","Samsunspor","Ankaragucu",2,1],["2024-03-10","Fenerbahce","Pendikspor",4,1],["2024-03-11","Gaziantep","Besiktas",2,0],["2024-03-15","Karagumruk","Konyaspor",1,1],["2024-03-15","Pendikspor","Istanbulspor",1,0],["2024-03-16","Alanyaspor","Kayserispor",1,0],["2024-03-16","Ankaragucu","Buyuksehyr",2,1],["2024-03-16","Ad. Demirspor","Sivasspor",4,1],["2024-03-16","Besiktas","Antalyaspor",1,2],["2024-03-17","Rizespor","Gaziantep",3,1],["2024-03-17","Hatayspor","Samsunspor",3,0],["2024-03-17","Kasimpasa","Galatasaray",3,4],["2024-03-17","Trabzonspor","Fenerbahce",2,3],["2024-04-02","Istanbulspor","Rizespor",0,4],["2024-04-02","Antalyaspor","Ankaragucu",1,1],["2024-04-02","Galatasaray","Hatayspor",1,0],["2024-04-02","Gaziantep","Alanyaspor",0,3],["2024-04-03","Sivasspor","Karagumruk",1,0],["2024-04-03","Fenerbahce","Ad. Demirspor",4,2],["2024-04-03","Kayserispor","Kasimpasa",0,2],["2024-04-03","Konyaspor","Trabzonspor",1,3],["2024-04-04","Buyuksehyr","Besiktas",1,1],["2024-04-04","Samsunspor","Pendikspor",0,0],["2024-04-12","Trabzonspor","Sivasspor",0,1],["2024-04-13","Kasimpasa","Konyaspor",0,2],["2024-04-13","Ankaragucu","Gaziantep",3,1],["2024-04-13","Ad. Demirspor","Kayserispor",0,0],["2024-04-13","Besiktas","Samsunspor",1,1],["2024-04-14","Pendikspor","Buyuksehyr",2,3],["2024-04-14","Hatayspor","Istanbulspor",0,3],["2024-04-14","Rizespor","Antalyaspor",3,0],["2024-04-14","Karagumruk","Fenerbahce",1,2],["2024-04-15","Alanyaspor","Galatasaray",0,4],["2024-04-19","Besiktas","Ankaragucu",2,0],["2024-04-20","Istanbulspor","Karagumruk",1,2],["2024-04-20","Konyaspor","Alanyaspor",0,2],["2024-04-20","Kayserispor","Trabzonspor",1,2],["2024-04-20","Samsunspor","Ad. Demirspor",1,1],["2024-04-21","Buyuksehyr","Rizespor",2,0],["2024-04-21","Antalyaspor","Hatayspor",2,1],["2024-04-21","Galatasaray","Pendikspor",4,1],["2024-04-21","Gaziantep","Kasimpasa",2,0],["2024-04-22","Sivasspor","Fenerbahce",2,2],["2024-04-26","Ad. Demirspor","Galatasaray",0,3],["2024-04-27","Kasimpasa","Samsunspor",1,0],["2024-04-27","Sivasspor","Konyaspor",1,0],["2024-04-27","Fenerbahce","Besiktas",2,1],["2024-04-27","Hatayspor","Buyuksehyr",1,2],["2024-04-28","Alanyaspor","Istanbulspor",6,0],["2024-04-28","Pendikspor","Kayserispor",1,2],["2024-04-28","Rizespor","Ankaragucu",2,2],["2024-04-28","Trabzonspor","Gaziantep",4,2],["2024-04-29","Karagumruk","Antalyaspor",4,1],["2024-05-03","Ankaragucu","Alanyaspor",1,1],["2024-05-03","Besiktas","Rizespor",3,2],["2024-05-04","Istanbulspor","Ad. Demirspor",0,1],["2024-05-04","Kayserispor","Karagumruk",2,2],["2024-05-04","Samsunspor","Trabzonspor",3,1],["2024-05-05","Buyuksehyr","Kasimpasa",4,1],["2024-05-05","Galatasaray","Sivasspor",6,1],["2024-05-05","Gaziantep","Hatayspor",1,1],["2024-05-06","Antalyaspor","Pendikspor",1,2],["2024-05-06","Konyaspor","Fenerbahce",0,0],["2024-05-12","Ad. Demirspor","Gaziantep",1,6],["2024-05-12","Alanyaspor","Besiktas",1,1],["2024-05-12","Fenerbahce","Kayserispor",3,0],["2024-05-12","Hatayspor","Ankaragucu",2,1],["2024-05-12","Karagumruk","Galatasaray",2,3],["2024-05-12","Kasimpasa","Antalyaspor",3,1],["2024-05-12","Konyaspor","Samsunspor",3,0],["2024-05-12","Pendikspor","Rizespor",2,1],["2024-05-12","Sivasspor","Buyuksehyr",0,1],["2024-05-12","Trabzonspor","Istanbulspor",3,0],["2024-05-17","Istanbulspor","Sivasspor",1,3],["2024-05-17","Antalyaspor","Ad. Demirspor",2,1],["2024-05-18","Ankaragucu","Pendikspor",0,0],["2024-05-18","Besiktas","Hatayspor",2,2],["2024-05-18","Buyuksehyr","Trabzonspor",0,1],["2024-05-18","Gaziantep","Karagumruk",3,1],["2024-05-18","Kayserispor","Konyaspor",2,2],["2024-05-18","Rizespor","Kasimpasa",0,0],["2024-05-18","Samsunspor","Alanyaspor",1,1],["2024-05-19","Galatasaray","Fenerbahce",0,1],["2024-05-24","Alanyaspor","Antalyaspor",1,1],["2024-05-25","Karagumruk","Samsunspor",3,1],["2024-05-25","Sivasspor","Kayserispor",2,1],["2024-05-26","Ad. Demirspor","Buyuksehyr",2,6],["2024-05-26","Fenerbahce","Istanbulspor",6,0],["2024-05-26","Hatayspor","Rizespor",2,0],["2024-05-26","Kasimpasa","Besiktas",2,1],["2024-05-26","Konyaspor","Galatasaray",1,3],["2024-05-26","Pendikspor","Gaziantep",0,1],["2024-05-26","Trabzonspor","Ankaragucu",4,2],["2024-08-09","Galatasaray","Hatayspor",2,1],["2024-08-10","Kasimpasa","Konyaspor",2,3],["2024-08-10","Antalyaspor","Goztep",0,0],["2024-08-10","Fenerbahce","Ad. Demirspor",1,0],["2024-08-11","Sivasspor","Trabzonspor",0,0],["2024-08-11","Alanyaspor","Eyupspor",1,1],["2024-08-11","Samsunspor","Besiktas",0,2],["2024-08-12","Bodrumspor","Gaziantep",0,1],["2024-08-12","Rizespor","Buyuksehyr",1,1],["2024-08-16","Konyaspor","Galatasaray",1,2],["2024-08-17","Kayserispor","Sivasspor",1,2],["2024-08-17","Ad. Demirspor","Rizespor",1,2],["2024-08-17","Goztep","Fenerbahce",2,2],["2024-08-18","Buyuksehyr","Alanyaspor",4,2],["2024-08-18","Besiktas","Antalyaspor",4,2],["2024-08-18","Gaziantep","Samsunspor",0,1],["2024-08-19","Eyupspor","Bodrumspor",4,1],["2024-08-19","Hatayspor","Kasimpasa",1,1],["2024-08-23","Alanyaspor","Goztep",1,1],["2024-08-24","Sivasspor","Eyupspor",0,1],["2024-08-24","Bodrumspor","Konyaspor",3,1],["2024-08-25","Kasimpasa","Ad. Demirspor",2,2],["2024-08-25","Antalyaspor","Hatayspor",3,2],["2024-08-25","Rizespor","Fenerbahce",0,5],["2024-08-30","Fenerbahce","Alanyaspor",3,0],["2024-08-31","Konyaspor","Kayserispor",0,0],["2024-08-31","Rizespor","Kasimpasa",0,1],["2024-08-31","Ad. Demirspor","Galatasaray",1,5],["2024-08-31","Goztep","Bodrumspor",2,0],["2024-09-01","Buyuksehyr","Antalyaspor",5,2],["2024-09-01","Eyupspor","Trabzonspor",0,0],["2024-09-01","Besiktas","Sivasspor",2,0],["2024-09-01","Hatayspor","Samsunspor",0,3],["2024-09-14","Samsunspor","Konyaspor",0,1],["2024-09-14","Sivasspor","Gaziantep",3,2],["2024-09-14","Bodrumspor","Buyuksehyr",0,1],["2024-09-14","Galatasaray","Rizespor",5,0],["2024-09-15","Kasimpasa","Fenerbahce",0,2],["2024-09-15","Kayserispor","Eyupspor",2,2],["2024-09-15","Alanyaspor","Hatayspor",0,0],["2024-09-15","Trabzonspor","Besiktas",1,1],["2024-09-16","Antalyaspor","Ad. Demirspor",2,1],["2024-09-17","Galatasaray","Gaziantep",3,1],["2024-09-18","Samsunspor","Buyuksehyr",2,0],["2024-09-19","Trabzonspor","Kayserispor",2,2],["2024-09-20","Hatayspor","Bodrumspor",0,1],["2024-09-21","Konyaspor","Sivasspor",0,0],["2024-09-21","Fenerbahce","Galatasaray",1,3],["2024-09-22","Kasimpasa","Antalyaspor",0,0],["2024-09-22","Rizespor","Samsunspor",0,1],["2024-09-22","Ad. Demirspor","Alanyaspor",0,2],["2024-09-22","Besiktas","Eyupspor",2,1],["2024-09-23","Gaziantep","Trabzonspor",0,0],["2024-09-23","Goztep","Kayserispor",3,0],["2024-09-27","Sivasspor","Buyuksehyr",1,2],["2024-09-28","Samsunspor","Goztep",4,3],["2024-09-28","Alanyaspor","Rizespor",1,0],["2024-09-28","Galatasaray","Kasimpasa",3,3],["2024-09-29","Eyupspor","Gaziantep",3,2],["2024-09-29","Trabzonspor","Konyaspor",3,2],["2024-09-29","Antalyaspor","Fenerbahce",0,2],["2024-09-29","Bodrumspor","Ad. Demirspor",3,1],["2024-09-30","Kayserispor","Besiktas",0,3],["2024-10-04","Rizespor","Antalyaspor",2,1],["2024-10-05","Kasimpasa","Bodrumspor",0,0],["2024-10-05","Goztep","Sivasspor",3,2],["2024-10-05","Buyuksehyr","Kayserispor",1,1],["2024-10-05","Hatayspor","Trabzonspor",1,1],["2024-10-06","Konyaspor","Eyupspor",2,1],["2024-10-06","Ad. Demirspor","Samsunspor",1,3],["2024-10-06","Galatasaray","Alanyaspor",1,0],["2024-10-06","Gaziantep","Besiktas",1,1],["2024-10-19","Kayserispor","Gaziantep",2,2],["2024-10-19","Trabzonspor","Buyuksehyr",1,0],["2024-10-19","Antalyaspor","Galatasaray",0,3],["2024-10-19","Eyupspor","Goztep",1,0],["2024-10-20","Sivasspor","Hatayspor",3,2],["2024-10-20","Besiktas","Konyaspor",2,0],["2024-10-20","Alanyaspor","Kasimpasa",1,2],["2024-10-20","Samsunspor","Fenerbahce",2,2],["2024-10-21","Bodrumspor","Rizespor",0,1],["2024-10-25","Ad. Demirspor","Sivasspor",2,4],["2024-10-26","Hatayspor","Kayserispor",0,1],["2024-10-26","Kasimpasa","Samsunspor",1,4],["2024-10-26","Goztep","Trabzonspor",2,1],["2024-10-27","Gaziantep","Konyaspor",3,1],["2024-10-27","Alanyaspor","Antalyaspor",1,2],["2024-10-27","Fenerbahce","Bodrumspor",2,0],["2024-10-28","Buyuksehyr","Eyupspor",1,1],["2024-10-28","Galatasaray","Besiktas",2,1],["2024-11-01","Gaziantep","Goztep",2,1],["2024-11-02","Sivasspor","Rizespor",2,1],["2024-11-02","Kayserispor","Ad. Demirspor",0,0],["2024-11-02","Besiktas","Kasimpasa",1,3],["2024-11-03","Konyaspor","Buyuksehyr",3,2],["2024-11-03","Bodrumspor","Alanyaspor",0,0],["2024-11-03","Eyupspor","Hatayspor",2,0],["2024-11-03","Trabzonspor","Fenerbahce",2,3],["2024-11-04","Samsunspor","Antalyaspor",2,0],["2024-11-08","Kasimpasa","Kayserispor",1,2],["2024-11-09","Antalyaspor","Bodrumspor",3,2],["2024-11-09","Hatayspor","Gaziantep",3,1],["2024-11-09","Ad. Demirspor","Eyupspor",0,1],["2024-11-09","Rizespor","Trabzonspor",3,1],["2024-11-10","Goztep","Konyaspor",2,0],["2024-11-10","Galatasaray","Samsunspor",3,2],["2024-11-10","Buyuksehyr","Besiktas",0,0],["2024-11-10","Fenerbahce","Sivasspor",4,0],["2024-11-23","Eyupspor","Rizespor",1,2],["2024-11-23","Gaziantep","Buyuksehyr",3,0],["2024-11-23","Kayserispor","Fenerbahce",2,6],["2024-11-23","Bodrumspor","Galatasaray",0,1],["2024-11-24","Sivasspor","Kasimpasa",0,0],["2024-11-24","Konyaspor","Hatayspor",1,1],["2024-11-24","Samsunspor","Alanyaspor",1,1],["2024-11-24","Besiktas","Goztep",2,4],["2024-11-25","Trabzonspor","Ad. Demirspor",5,0],["2024-11-29","Antalyaspor","Sivasspor",2,1],["2024-11-30","Samsunspor","Bodrumspor",4,0],["2024-11-30","Ad. Demirspor","Konyaspor",0,1],["2024-11-30","Alanyaspor","Trabzonspor",2,1],["2024-11-30","Buyuksehyr","Goztep",4,1],["2024-12-01","Rizespor","Kayserispor",3,0],["2024-12-01","Galatasaray","Eyupspor",2,2],["2024-12-02","Fenerbahce","Gaziantep",3,1],["2024-12-02","Hatayspor","Besiktas",1,1],["2024-12-06","Trabzonspor","Kasimpasa",2,2],["2024-12-07","Konyaspor","Antalyaspor",1,1],["2024-12-07","Goztep","Ad. Demirspor",3,1],["2024-12-07","Besiktas","Fenerbahce",1,0],["2024-12-08","Eyupspor","Samsunspor",3,0],["2024-12-08","Kayserispor","Alanyaspor",2,0],["2024-12-08","Sivasspor","Galatasaray",2,3],["2024-12-08","Buyuksehyr","Hatayspor",3,0],["2024-12-09","Gaziantep","Rizespor",1,0],["2024-12-13","Bodrumspor","Sivasspor",2,0],["2024-12-13","Kasimpasa","Eyupspor",2,0],["2024-12-14","Rizespor","Konyaspor",1,1],["2024-12-14","Alanyaspor","Gaziantep",3,0],["2024-12-15","Hatayspor","Goztep",1,1],["2024-12-15","Antalyaspor","Kayserispor",2,0],["2024-12-15","Fenerbahce","Buyuksehyr",3,1],["2024-12-16","Ad. Demirspor","Besiktas",2,1],["2024-12-16","Galatasaray","Trabzonspor",4,3],["2024-12-20","Eyupspor","Fenerbahce",1,1],["2024-12-21","Sivasspor","Samsunspor",0,0],["2024-12-21","Besiktas","Alanyaspor",1,1],["2024-12-22","Gaziantep","Antalyaspor",2,0],["2024-12-22","Goztep","Rizespor",3,0],["2024-12-22","Kayserispor","Galatasaray",1,5],["2024-12-22","Trabzonspor","Bodrumspor",1,0],["2024-12-23","Buyuksehyr","Kasimpasa",2,2],["2024-12-23","Hatayspor","Ad. Demirspor",1,3],["2025-01-03","Alanyaspor","Konyaspor",2,1],["2025-01-03","Rizespor","Besiktas",1,1],["2025-01-04","Ad. Demirspor","Buyuksehyr",0,1],["2025-01-04","Antalyaspor","Eyupspor",1,4],["2025-01-04","Galatasaray","Goztep",2,1],["2025-01-04","Samsunspor","Trabzonspor",2,1],["2025-01-05","Kasimpasa","Gaziantep",2,2],["2025-01-05","Bodrumspor","Kayserispor",1,1],["2025-01-05","Fenerbahce","Hatayspor",2,1],["2025-01-11","Kayserispor","Samsunspor",0,1],["2025-01-11","Hatayspor","Rizespor",1,2],["2025-01-11","Besiktas","Bodrumspor",2,1],["2025-01-12","Sivasspor","Alanyaspor",1,1],["2025-01-12","Trabzonspor","Antalyaspor",5,0],["2025-01-12","Buyuksehyr","Galatasaray",1,2],["2025-01-12","Gaziantep","Ad. Demirspor",1,0],["2025-01-13","Goztep","Kasimpasa",5,0],["2025-01-13","Konyaspor","Fenerbahce",2,3],["2025-01-17","Hatayspor","Galatasaray",1,1],["2025-01-18","Buyuksehyr","Rizespor",2,0],["2025-01-18","Gaziantep","Bodrumspor",0,0],["2025-01-18","Besiktas","Samsunspor",0,0],["2025-01-19","Goztep","Antalyaspor",1,0],["2025-01-19","Konyaspor","Kasimpasa",3,3],["2025-01-19","Ad. Demirspor","Fenerbahce",0,4],["2025-01-19","Eyupspor","Alanyaspor",3,0],["2025-01-20","Trabzonspor","Sivasspor",4,0],["2025-01-24","Samsunspor","Gaziantep",2,1],["2025-01-25","Sivasspor","Kayserispor",5,2],["2025-01-25","Alanyaspor","Buyuksehyr",5,4],["2025-01-25","Galatasaray","Konyaspor",1,0],["2025-01-26","Rizespor","Ad. Demirspor",3,2],["2025-01-26","Antalyaspor","Besiktas",1,1],["2025-01-26","Bodrumspor","Eyupspor",0,1],["2025-01-26","Fenerbahce","Goztep",3,2],["2025-01-27","Kasimpasa","Hatayspor",5,4],["2025-01-31","Eyupspor","Sivasspor",1,0],["2025-01-31","Konyaspor","Bodrumspor",3,1],["2025-02-01","Hatayspor","Antalyaspor",2,3],["2025-02-01","Kayserispor","Trabzonspor",0,0],["2025-02-01","Buyuksehyr","Samsunspor",4,0],["2025-02-02","Ad. Demirspor","Kasimpasa",3,5],["2025-02-02","Goztep","Alanyaspor",0,1],["2025-02-02","Fenerbahce","Rizespor",3,2],["2025-02-03","Gaziantep","Galatasaray",0,1],["2025-02-07","Samsunspor","Hatayspor",2,0],["2025-02-08","Kayserispor","Konyaspor",3,2],["2025-02-08","Sivasspor","Besiktas",0,2],["2025-02-09","Kasimpasa","Rizespor",3,2],["2025-02-09","Alanyaspor","Fenerbahce",0,2],["2025-02-09","Antalyaspor","Buyuksehyr",0,0],["2025-02-09","Galatasaray","Ad. Demirspor",3,0],["2025-02-10","Bodrumspor","Goztep",0,0],["2025-02-10","Trabzonspor","Eyupspor",1,0],["2025-02-14","Ad. Demirspor","Antalyaspor",1,1],["2025-02-15","Gaziantep","Sivasspor",2,1],["2025-02-15","Buyuksehyr","Bodrumspor",0,1],["2025-02-15","Besiktas","Trabzonspor",2,1],["2025-02-16","Hatayspor","Alanyaspor",1,0],["2025-02-16","Eyupspor","Kayserispor",1,1],["2025-02-16","Konyaspor","Samsunspor",0,1],["2025-02-16","Fenerbahce","Kasimpasa",3,1],["2025-02-17","Rizespor","Galatasaray",1,2],["2025-02-21","Bodrumspor","Hatayspor",1,0],["2025-02-21","Eyupspor","Besiktas",1,3],["2025-02-22","Sivasspor","Konyaspor",1,1],["2025-02-22","Antalyaspor","Kasimpasa",2,1],["2025-02-22","Samsunspor","Rizespor",2,3],["2025-02-23","Kayserispor","Goztep",1,0],["2025-02-23","Alanyaspor","Ad. Demirspor",3,2],["2025-02-23","Trabzonspor","Gaziantep",3,2],["2025-02-24","Galatasaray","Fenerbahce",0,0],["2025-03-01","Ad. Demirspor","Bodrumspor",0,0],["2025-03-01","Besiktas","Kayserispor",2,0],["2025-03-02","Rizespor","Alanyaspor",3,1],["2025-03-02","Kasimpasa","Galatasaray",3,3],["2025-03-02","Fenerbahce","Antalyaspor",3,0],["2025-03-03","Gaziantep","Eyupspor",3,1],["2025-03-03","Konyaspor","Trabzonspor",1,0],["2025-03-03","Buyuksehyr","Sivasspor",1,0],["2025-03-03","Goztep","Samsunspor",2,2],["2025-03-07","Bodrumspor","Kasimpasa",1,0],["2025-03-08","Kayserispor","Buyuksehyr",3,1],["2025-03-08","Antalyaspor","Rizespor",2,1],["2025-03-08","Trabzonspor","Hatayspor",1,2],["2025-03-09","Sivasspor","Goztep",3,1],["2025-03-09","Eyupspor","Konyaspor",2,1],["2025-03-09","Samsunspor","Ad. Demirspor",3,2],["2025-03-09","Alanyaspor","Galatasaray",1,2],["2025-03-10","Besiktas","Gaziantep",1,2],["2025-03-14","Galatasaray","Antalyaspor",4,0],["2025-03-15","Gaziantep","Kayserispor",1,0],["2025-03-15","Kasimpasa","Alanyaspor",2,1],["2025-03-15","Buyuksehyr","Trabzonspor",0,3],["2025-03-15","Konyaspor","Besiktas",1,0],["2025-03-16","Rizespor","Bodrumspor",0,2],["2025-03-16","Goztep","Eyupspor",1,1],["2025-03-16","Hatayspor","Sivasspor",3,2],["2025-03-16","Fenerbahce","Samsunspor",0,0],["2025-03-28","Antalyaspor","Alanyaspor",2,1],["2025-03-28","Kayserispor","Hatayspor",5,0],["2025-03-28","Bodrumspor","Fenerbahce",2,4],["2025-03-28","Konyaspor","Gaziantep",1,0],["2025-03-29","Sivasspor","Ad. Demirspor",5,1],["2025-03-29","Samsunspor","Kasimpasa",0,2],["2025-03-29","Trabzonspor","Goztep",1,1],["2025-03-29","Besiktas","Galatasaray",2,1],["2025-03-31","Eyupspor","Buyuksehyr",1,3],["2025-04-04","Ad. Demirspor","Kayserispor",0,2],["2025-04-05","Rizespor","Sivasspor",1,1],["2025-04-05","Buyuksehyr","Konyaspor",1,0],["2025-04-05","Antalyaspor","Samsunspor",2,1],["2025-04-06","Alanyaspor","Bodrumspor",0,1],["2025-04-06","Hatayspor","Eyupspor",0,1],["2025-04-06","Fenerbahce","Trabzonspor",4,1],["2025-04-07","Goztep","Gaziantep",1,1],["2025-04-07","Kasimpasa","Besiktas",1,1],["2025-04-11","Samsunspor","Galatasaray",0,2],["2025-04-12","Konyaspor","Goztep",1,0],["2025-04-12","Besiktas","Buyuksehyr",0,2],["2025-04-12","Bodrumspor","Antalyaspor",0,0],["2025-04-13","Gaziantep","Hatayspor",2,1],["2025-04-13","Kayserispor","Kasimpasa",1,0],["2025-04-13","Sivasspor","Fenerbahce",1,3],["2025-04-13","Trabzonspor","Rizespor",2,0],["2025-04-14","Eyupspor","Ad. Demirspor",6,0],["2025-04-18","Galatasaray","Bodrumspor",2,0],["2025-04-18","Hatayspor","Konyaspor",2,3],["2025-04-19","Kasimpasa","Sivasspor",3,1],["2025-04-19","Ad. Demirspor","Trabzonspor",0,1],["2025-04-19","Goztep","Besiktas",1,1],["2025-04-20","Buyuksehyr","Gaziantep",2,1],["2025-04-20","Rizespor","Eyupspor",1,0],["2025-04-20","Fenerbahce","Kayserispor",3,3],["2025-04-21","Alanyaspor","Samsunspor",1,0],["2025-04-25","Besiktas","Hatayspor",5,1],["2025-04-26","Sivasspor","Antalyaspor",2,0],["2025-04-26","Bodrumspor","Samsunspor",1,2],["2025-04-26","Gaziantep","Fenerbahce",1,3],["2025-04-27","Konyaspor","Ad. Demirspor",3,1],["2025-04-27","Trabzonspor","Alanyaspor",4,3],["2025-04-27","Eyupspor","Galatasaray",1,5],["2025-04-27","Kayserispor","Rizespor",1,0],["2025-04-28","Goztep","Buyuksehyr",4,1],["2025-05-02","Antalyaspor","Konyaspor",1,0],["2025-05-03","Alanyaspor","Kayserispor",1,1],["2025-05-03","Rizespor","Gaziantep",2,0],["2025-05-03","Galatasaray","Sivasspor",4,1],["2025-05-03","Hatayspor","Buyuksehyr",2,4],["2025-05-04","Samsunspor","Eyupspor",3,0],["2025-05-04","Ad. Demirspor","Goztep",1,2],["2025-05-04","Fenerbahce","Besiktas",0,1],["2025-05-05","Kasimpasa","Trabzonspor",1,1],["2025-05-09","Buyuksehyr","Fenerbahce",1,4],["2025-05-09","Gaziantep","Alanyaspor",0,1],["2025-05-10","Eyupspor","Kasimpasa",0,3],["2025-05-10","Konyaspor","Rizespor",2,1],["2025-05-10","Trabzonspor","Galatasaray",0,2],["2025-05-11","Sivasspor","Bodrumspor",0,0],["2025-05-11","Besiktas","Ad. Demirspor",4,1],["2025-05-11","Goztep","Hatayspor",1,1],["2025-05-12","Kayserispor","Antalyaspor",3,1],["2025-05-17","Ad. Demirspor","Hatayspor",0,5],["2025-05-18","Alanyaspor","Besiktas",1,1],["2025-05-18","Antalyaspor","Gaziantep",0,0],["2025-05-18","Bodrumspor","Trabzonspor",1,1],["2025-05-18","Fenerbahce","Eyupspor",2,1],["2025-05-18","Galatasaray","Kayserispor",3,0],["2025-05-18","Kasimpasa","Buyuksehyr",2,3],["2025-05-18","Rizespor","Goztep",6,3],["2025-05-18","Samsunspor","Sivasspor",1,0],["2025-05-24","Eyupspor","Antalyaspor",2,1],["2025-05-24","Gaziantep","Kasimpasa",2,2],["2025-05-24","Goztep","Galatasaray",0,2],["2025-05-25","Besiktas","Rizespor",1,2],["2025-05-25","Buyuksehyr","Ad. Demirspor",2,3],["2025-05-25","Kayserispor","Bodrumspor",1,1],["2025-05-25","Konyaspor","Alanyaspor",1,2],["2025-05-25","Trabzonspor","Samsunspor",2,2],["2025-05-26","Hatayspor","Fenerbahce",4,2],["2025-05-30","Antalyaspor","Trabzonspor",0,2],["2025-05-30","Galatasaray","Buyuksehyr",2,0],["2025-05-30","Kasimpasa","Goztep",1,2],["2025-05-31","Fenerbahce","Konyaspor",2,1],["2025-05-31","Rizespor","Hatayspor",5,2],["2025-05-31","Ad. Demirspor","Gaziantep",2,2],["2025-05-31","Alanyaspor","Sivasspor",2,0],["2025-06-01","Bodrumspor","Besiktas",0,4],["2025-06-01","Samsunspor","Kayserispor",2,1],["2025-08-08","Gaziantep","Galatasaray",0,3],["2025-08-09","Samsunspor","Genclerbirligi",2,1],["2025-08-09","Antalyaspor","Kasimpasa",2,1],["2025-08-10","Rizespor","Goztep",0,3],["2025-08-10","Eyupspor","Konyaspor",1,4],["2025-08-11","Trabzonspor","Kocaelispor",1,0],["2025-08-15","Galatasaray","Karagumruk",3,0],["2025-08-16","Kocaelispor","Samsunspor",0,1],["2025-08-16","Alanyaspor","Rizespor",0,0],["2025-08-16","Goztep","Fenerbahce",0,0],["2025-08-17","Genclerbirligi","Antalyaspor",0,1],["2025-08-17","Konyaspor","Gaziantep",3,0],["2025-08-17","Besiktas","Eyupspor",2,1],["2025-08-17","Buyuksehyr","Kayserispor",1,1],["2025-08-18","Kasimpasa","Trabzonspor",0,1],["2025-08-22","Karagumruk","Goztep",0,2],["2025-08-23","Fenerbahce","Kocaelispor",3,1],["2025-08-23","Gaziantep","Genclerbirligi",2,1],["2025-08-24","Trabzonspor","Antalyaspor",1,0],["2025-08-24","Kayserispor","Galatasaray",0,4],["2025-08-25","Eyupspor","Alanyaspor",2,1],["2025-08-29","Goztep","Konyaspor",1,1],["2025-08-30","Kasimpasa","Gaziantep",2,3],["2025-08-30","Kocaelispor","Kayserispor",1,1],["2025-08-30","Antalyaspor","Karagumruk",1,2],["2025-08-30","Galatasaray","Rizespor",3,1],["2025-08-31","Buyuksehyr","Eyupspor",0,0],["2025-08-31","Genclerbirligi","Fenerbahce",1,3],["2025-08-31","Alanyaspor","Besiktas",2,0],["2025-08-31","Trabzonspor","Samsunspor",1,1],["2025-09-13","Eyupspor","Galatasaray",0,2],["2025-09-13","Karagumruk","Kasimpasa",0,1],["2025-09-13","Samsunspor","Antalyaspor",1,2],["2025-09-13","Besiktas","Buyuksehyr",2,1],["2025-09-13","Konyaspor","Alanyaspor",1,2],["2025-09-14","Kayserispor","Goztep",1,1],["2025-09-14","Fenerbahce","Trabzonspor",1,0],["2025-09-14","Gaziantep","Kocaelispor",2,0],["2025-09-15","Rizespor","Genclerbirligi",1,0],["2025-09-17","Fenerbahce","Alanyaspor",2,2],["2025-09-17","Karagumruk","Buyuksehyr",0,2],["2025-09-17","Samsunspor","Kasimpasa",0,0],["2025-09-19","Goztep","Besiktas",3,0],["2025-09-20","Genclerbirligi","Eyupspor",1,0],["2025-09-20","Antalyaspor","Kayserispor",1,1],["2025-09-20","Trabzonspor","Gaziantep",1,1],["2025-09-21","Buyuksehyr","Alanyaspor",1,1],["2025-09-21","Kocaelispor","Rizespor",1,1],["2025-09-21","Kasimpasa","Fenerbahce",1,1],["2025-09-21","Samsunspor","Karagumruk",3,2],["2025-09-22","Galatasaray","Konyaspor",3,1],["2025-09-24","Kayserispor","Besiktas",0,4],["2025-09-26","Alanyaspor","Galatasaray",0,1],["2025-09-27","Eyupspor","Goztep",0,0],["2025-09-27","Gaziantep","Samsunspor",2,2],["2025-09-27","Karagumruk","Trabzonspor",3,4],["2025-09-28","Konyaspor","Buyuksehyr",2,1],["2025-09-28","Rizespor","Kasimpasa",1,2],["2025-09-28","Fenerbahce","Antalyaspor",2,0],["2025-09-28","Kayserispor","Genclerbirligi",1,1],["2025-09-29","Besiktas","Kocaelispor",3,1],["2025-10-03","Antalyaspor","Rizespor",2,5],["2025-10-03","Trabzonspor","Kayserispor",4,0],["2025-10-04","Genclerbirligi","Alanyaspor",2,2],["2025-10-04","Kocaelispor","Eyupspor",1,0],["2025-10-04","Galatasaray","Besiktas",1,1],["2025-10-05","Kasimpasa","Konyaspor",1,1],["2025-10-05","Karagumruk","Gaziantep",0,2],["2025-10-05","Goztep","Buyuksehyr",1,0],["2025-10-05","Samsunspor","Fenerbahce",0,0],["2025-10-18","Konyaspor","Kocaelispor",2,3],["2025-10-18","Besiktas","Genclerbirligi",1,2],["2025-10-18","Rizespor","Trabzonspor",1,2],["2025-10-18","Buyuksehyr","Galatasaray",1,2],["2025-10-19","Kayserispor","Samsunspor",1,3],["2025-10-19","Alanyaspor","Goztep",1,0],["2025-10-19","Gaziantep","Antalyaspor",3,2],["2025-10-19","Fenerbahce","Karagumruk",2,1],["2025-10-20","Eyupspor","Kasimpasa",2,0],["2025-10-22","Konyaspor","Besiktas",0,2],["2025-10-22","Rizespor","Buyuksehyr",0,0],["2025-10-24","Karagumruk","Kayserispor",2,2],["2025-10-25","Kocaelispor","Alanyaspor",2,0],["2025-10-25","Trabzonspor","Eyupspor",2,0],["2025-10-26","Antalyaspor","Buyuksehyr",0,4],["2025-10-26","Galatasaray","Goztep",3,1],["2025-10-26","Genclerbirligi","Konyaspor",1,2],["2025-10-26","Kasimpasa","Besiktas",1,1],["2025-10-27","Gaziantep","Fenerbahce",0,4],["2025-10-27","Samsunspor","Rizespor",1,1],["2025-10-31","Buyuksehyr","Kocaelispor",1,0],["2025-11-01","Goztep","Genclerbirligi",1,0],["2025-11-01","Galatasaray","Trabzonspor",0,0],["2025-11-02","Konyaspor","Samsunspor",1,3],["2025-11-02","Kayserispor","Kasimpasa",3,2],["2025-11-02","Besiktas","Fenerbahce",2,3],["2025-11-03","Alanyaspor","Gaziantep",0,0],["2025-11-03","Eyupspor","Antalyaspor",0,1],["2025-11-03","Rizespor","Karagumruk",1,0],["2025-11-07","Genclerbirligi","Buyuksehyr",2,1],["2025-11-08","Gaziantep","Rizespor",2,2],["2025-11-08","Trabzonspor","Alanyaspor",1,1],["2025-11-08","Antalyaspor","Besiktas",1,3],["2025-11-08","Kasimpasa","Goztep",0,2],["2025-11-09","Karagumruk","Konyaspor",2,0],["2025-11-09","Kocaelispor","Galatasaray",1,0],["2025-11-09","Fenerbahce","Kayserispor",4,2],["2025-11-09","Samsunspor","Eyupspor",1,0],["2025-11-22","Kayserispor","Gaziantep",0,3],["2025-11-22","Eyupspor","Karagumruk",1,1],["2025-11-22","Galatasaray","Genclerbirligi",3,2],["2025-11-23","Goztep","Kocaelispor",0,0],["2025-11-23","Alanyaspor","Kasimpasa",1,2],["2025-11-23","Besiktas","Samsunspor",1,1],["2025-11-23","Rizespor","Fenerbahce",2,5],["2025-11-24","Buyuksehyr","Trabzonspor",3,4],["2025-11-24","Konyaspor","Antalyaspor",0,0],["2025-11-28","Kocaelispor","Genclerbirligi",1,0],["2025-11-29","Rizespor","Kayserispor",0,1],["2025-11-29","Gaziantep","Eyupspor",1,2],["2025-11-29","Kasimpasa","Buyuksehyr",1,3],["2025-11-29","Trabzonspor","Konyaspor",3,1],["2025-11-30","Antalyaspor","Goztep",1,2],["2025-11-30","Karagumruk","Besiktas",0,2],["2025-12-01","Fenerbahce","Galatasaray",1,1],["2025-12-01","Samsunspor","Alanyaspor",1,1],["2025-12-05","Galatasaray","Samsunspor",3,2],["2025-12-06","Eyupspor","Kayserispor",1,1],["2025-12-06","Konyaspor","Rizespor",1,1],["2025-12-06","Buyuksehyr","Fenerbahce",1,1],["2025-12-07","Genclerbirligi","Karagumruk",3,0],["2025-12-07","Kocaelispor","Kasimpasa",0,0],["2025-12-07","Goztep","Trabzonspor",1,2],["2025-12-08","Alanyaspor","Antalyaspor",0,0],["2025-12-08","Besiktas","Gaziantep",2,2],["2025-12-12","Kasimpasa","Genclerbirligi",0,0],["2025-12-13","Rizespor","Eyupspor",3,0],["2025-12-13","Kayserispor","Alanyaspor",0,0],["2025-12-13","Antalyaspor","Galatasaray",1,4],["2025-12-14","Gaziantep","Goztep",0,1],["2025-12-14","Karagumruk","Kocaelispor",1,1],["2025-12-14","Samsunspor","Buyuksehyr",0,2],["2025-12-14","Trabzonspor","Besiktas",3,3],["2025-12-15","Fenerbahce","Konyaspor",4,0],["2025-12-19","Kocaelispor","Antalyaspor",2,1],["2025-12-20","Konyaspor","Kayserispor",1,1],["2025-12-20","Eyupspor","Fenerbahce",0,3],["2025-12-20","Besiktas","Rizespor",1,0],["2025-12-21","Alanyaspor","Karagumruk",2,0],["2025-12-21","Galatasaray","Kasimpasa",3,0],["2025-12-21","Goztep","Samsunspor",2,0],["2025-12-22","Buyuksehyr","Gaziantep",5,1],["2025-12-22","Genclerbirligi","Trabzonspor",4,3],["2026-01-17","Buyuksehyr","Karagumruk",2,1],["2026-01-17","Galatasaray","Gaziantep",1,1],["2026-01-18","Kasimpasa","Antalyaspor",0,0],["2026-01-18","Genclerbirligi","Samsunspor",1,1],["2026-01-18","Kocaelispor","Trabzonspor",1,2],["2026-01-18","Alanyaspor","Fenerbahce",2,3],["2026-01-19","Konyaspor","Eyupspor",1,1],["2026-01-19","Besiktas","Kayserispor",1,0],["2026-01-19","Goztep","Rizespor",3,1],["2026-01-23","Trabzonspor","Kasimpasa",2,1],["2026-01-24","Kayserispor","Buyuksehyr",0,3],["2026-01-24","Samsunspor","Kocaelispor",0,0],["2026-01-24","Karagumruk","Galatasaray",1,3],["2026-01-25","Gaziantep","Konyaspor",1,1],["2026-01-25","Antalyaspor","Genclerbirligi",2,1],["2026-01-25","Rizespor","Alanyaspor",1,1],["2026-01-25","Fenerbahce","Goztep",1,1],["2026-01-26","Eyupspor","Besiktas",2,2],["2026-01-30","Antalyaspor","Trabzonspor",1,1],["2026-01-30","Kasimpasa","Samsunspor",0,1],["2026-01-31","Alanyaspor","Eyupspor",1,3],["2026-01-31","Buyuksehyr","Rizespor",2,2],["2026-01-31","Besiktas","Konyaspor",2,1],["2026-01-31","Goztep","Karagumruk",2,1],["2026-02-01","Genclerbirligi","Gaziantep",2,1],["2026-02-01","Galatasaray","Kayserispor",4,0],["2026-02-02","Kocaelispor","Fenerbahce",0,2],["2026-02-07","Karagumruk","Antalyaspor",1,0],["2026-02-07","Samsunspor","Trabzonspor",0,3],["2026-02-08","Eyupspor","Buyuksehyr",1,2],["2026-02-08","Konyaspor","Goztep",0,0],["2026-02-08","Rizespor","Galatasaray",0,3],["2026-02-08","Besiktas","Alanyaspor",2,2],["2026-02-09","Kayserispor","Kocaelispor",1,2],["2026-02-09","Fenerbahce","Genclerbirligi",3,1],["2026-02-09","Gaziantep","Kasimpasa",2,1],["2026-02-13","Antalyaspor","Samsunspor",3,1],["2026-02-13","Galatasaray","Eyupspor",5,1],["2026-02-14","Genclerbirligi","Rizespor",2,2],["2026-02-14","Alanyaspor","Konyaspor",2,1],["2026-02-14","Trabzonspor","Fenerbahce",2,3],["2026-02-15","Kocaelispor","Gaziantep",3,0],["2026-02-15","Goztep","Kayserispor",0,0],["2026-02-15","Buyuksehyr","Besiktas",2,3],["2026-02-16","Kasimpasa","Karagumruk",3,2],["2026-02-20","Rizespor","Kocaelispor",2,0],["2026-02-21","Eyupspor","Genclerbirligi",1,0],["2026-02-21","Alanyaspor","Buyuksehyr",1,2],["2026-02-21","Konyaspor","Galatasaray",2,0],["2026-02-22","Kayserispor","Antalyaspor",1,0],["2026-02-22","Gaziantep","Trabzonspor",1,2],["2026-02-22","Besiktas","Goztep",4,0],["2026-02-22","Karagumruk","Samsunspor",0,0],["2026-02-23","Fenerbahce","Kasimpasa",1,1],["2026-02-27","Buyuksehyr","Konyaspor",2,0],["2026-02-27","Trabzonspor","Karagumruk",3,1],["2026-02-28","Kasimpasa","Rizespor",0,3],["2026-02-28","Kocaelispor","Besiktas",0,1],["2026-02-28","Galatasaray","Alanyaspor",3,1],["2026-02-28","Goztep","Eyupspor",0,0],["2026-03-01","Genclerbirligi","Kayserispor",0,0],["2026-03-01","Antalyaspor","Fenerbahce",2,2],["2026-03-01","Samsunspor","Gaziantep",0,0],["2026-03-07","Buyuksehyr","Goztep",2,1],["2026-03-07","Besiktas","Galatasaray",0,1],["2026-03-08","Gaziantep","Karagumruk",1,1],["2026-03-08","Rizespor","Antalyaspor",1,0],["2026-03-08","Konyaspor","Kasimpasa",1,1],["2026-03-08","Fenerbahce","Samsunspor",3,2],["2026-03-09","Eyupspor","Kocaelispor",0,1],["2026-03-09","Alanyaspor","Genclerbirligi",0,0],["2026-03-09","Kayserispor","Trabzonspor",1,3],["2026-03-13","Antalyaspor","Gaziantep",1,4],["2026-03-13","Karagumruk","Fenerbahce",2,0],["2026-03-14","Kocaelispor","Konyaspor",1,2],["2026-03-14","Galatasaray","Buyuksehyr",3,0],["2026-03-14","Goztep","Alanyaspor",2,2],["2026-03-14","Trabzonspor","Rizespor",1,0],["2026-03-15","Kasimpasa","Eyupspor",1,0],["2026-03-15","Genclerbirligi","Besiktas",0,2],["2026-03-15","Samsunspor","Kayserispor",2,1],["2026-03-17","Fenerbahce","Gaziantep",4,1],["2026-03-18","Alanyaspor","Kocaelispor",5,0],["2026-03-18","Buyuksehyr","Antalyaspor",0,0],["2026-03-18","Eyupspor","Trabzonspor",0,1],["2026-03-19","Kayserispor","Karagumruk",1,0],["2026-03-19","Besiktas","Kasimpasa",2,1],["2026-03-19","Konyaspor","Genclerbirligi",1,0],["2026-04-04","Genclerbirligi","Goztep",0,2],["2026-04-04","Kasimpasa","Kayserispor",2,0],["2026-04-04","Gaziantep","Alanyaspor",1,1],["2026-04-04","Trabzonspor","Galatasaray",2,1],["2026-04-05","Karagumruk","Rizespor",2,1],["2026-04-05","Samsunspor","Konyaspor",2,2],["2026-04-05","Antalyaspor","Eyupspor",3,0],["2026-04-05","Fenerbahce","Besiktas",1,0],["2026-04-06","Kocaelispor","Buyuksehyr",0,0],["2026-04-08","Goztep","Galatasaray",1,3],["2026-04-09","Rizespor","Samsunspor",4,1],["2026-04-10","Besiktas","Antalyaspor",4,2],["2026-04-11","Buyuksehyr","Genclerbirligi",3,0],["2026-04-11","Alanyaspor","Trabzonspor",1,1],["2026-04-11","Kayserispor","Fenerbahce",0,4],["2026-04-12","Konyaspor","Karagumruk",3,0],["2026-04-12","Goztep","Kasimpasa",3,3],["2026-04-12","Galatasaray","Kocaelispor",1,1],["2026-04-13","Eyupspor","Samsunspor",1,2],["2026-04-13","Rizespor","Gaziantep",2,1],["2026-04-17","Antalyaspor","Konyaspor",0,2],["2026-04-17","Fenerbahce","Rizespor",2,2],["2026-04-18","Karagumruk","Eyupspor",1,2],["2026-04-18","Kocaelispor","Goztep",1,1],["2026-04-18","Genclerbirligi","Galatasaray",1,2],["2026-04-19","Kasimpasa","Alanyaspor",1,0],["2026-04-19","Samsunspor","Besiktas",2,1],["2026-04-19","Trabzonspor","Buyuksehyr",1,1],["2026-04-20","Gaziantep","Kayserispor",3,0],["2026-04-24","Buyuksehyr","Kasimpasa",4,0],["2026-04-25","Eyupspor","Gaziantep",3,0],["2026-04-25","Kayserispor","Rizespor",2,0],["2026-04-25","Goztep","Antalyaspor",2,0],["2026-04-26","Genclerbirligi","Kocaelispor",1,0],["2026-04-26","Galatasaray","Fenerbahce",3,0],["2026-04-27","Alanyaspor","Samsunspor",2,3],["2026-04-27","Besiktas","Karagumruk",0,0],["2026-04-27","Konyaspor","Trabzonspor",2,1],["2026-05-01","Rizespor","Konyaspor",3,2],["2026-05-01","Gaziantep","Besiktas",0,2],["2026-05-02","Fenerbahce","Buyuksehyr",3,1],["2026-05-02","Samsunspor","Galatasaray",4,1],["2026-05-02","Trabzonspor","Goztep",1,1],["2026-05-03","Antalyaspor","Alanyaspor",0,0],["2026-05-03","Karagumruk","Genclerbirligi",1,0],["2026-05-03","Kasimpasa","Kocaelispor",1,1],["2026-05-03","Kayserispor","Eyupspor",1,1],["2026-05-09","Alanyaspor","Kayserispor",3,1],["2026-05-09","Besiktas","Trabzonspor",1,2],["2026-05-09","Buyuksehyr","Samsunspor",3,0],["2026-05-09","Eyupspor","Rizespor",4,0],["2026-05-09","Galatasaray","Antalyaspor",4,2],["2026-05-09","Genclerbirligi","Kasimpasa",3,2],["2026-05-09","Goztep","Gaziantep",2,1],["2026-05-09","Kocaelispor","Karagumruk",0,1],["2026-05-09","Konyaspor","Fenerbahce",0,3],["2026-05-15","Rizespor","Besiktas",2,2],["2026-05-16","Karagumruk","Alanyaspor",2,1],["2026-05-16","Gaziantep","Buyuksehyr",1,2],["2026-05-16","Samsunspor","Goztep",3,0],["2026-05-17","Kayserispor","Konyaspor",2,1],["2026-05-17","Antalyaspor","Kocaelispor",1,0],["2026-05-17","Fenerbahce","Eyupspor",3,3],["2026-05-17","Kasimpasa","Galatasaray",1,0],["2026-05-17","Trabzonspor","Genclerbirligi",0,3]];
const TR = { extra: {}, fuente: "", err: "", at: 0 };
const TR_NOM = [[/galatasaray/, "Galatasaray"], [/fenerbahce/, "Fenerbahce"], [/besiktas/, "Besiktas"], [/trabzon/, "Trabzonspor"],
  [/basaksehir|buyuksehyr|buyuksehir/, "Buyuksehyr"], [/kasimpasa/, "Kasimpasa"], [/antalya/, "Antalyaspor"], [/alanya/, "Alanyaspor"],
  [/konya/, "Konyaspor"], [/kayseri/, "Kayserispor"], [/sivas/, "Sivasspor"], [/gaziantep/, "Gaziantep"], [/samsun/, "Samsunspor"],
  [/rize/, "Rizespor"], [/goztep/, "Goztep"], [/eyup/, "Eyupspor"], [/bodrum/, "Bodrumspor"], [/hatay/, "Hatayspor"],
  [/adana demir|ad\.? ?demir/, "Ad. Demirspor"], [/ankaragucu/, "Ankaragucu"], [/karagumruk/, "Karagumruk"], [/pendik/, "Pendikspor"],
  [/^istanbulspor|\bistanbulspor/, "Istanbulspor"], [/kocaeli/, "Kocaelispor"], [/genclerbirligi/, "Genclerbirligi"],
  [/umraniye/, "Umraniyespor"], [/giresun/, "Giresunspor"], [/erzurum/, "Erzurumspor"], [/amed/, "Amedspor"], [/bandirma/, "Bandirmaspor"],
  [/igdir/, "Igdir"], [/manisa/, "Manisa"], [/sakarya/, "Sakaryaspor"], [/erokspor|esenler/, "Erokspor"], [/corum/, "Corum"], [/keciorengucu/, "Keciorengucu"]];
function trNom(n) {
  const t = String(n || "").toLowerCase().replace(/ı/g, "i").replace(/İ/g, "i").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9. ]/g, " ");
  for (const [re, c] of TR_NOM) if (re.test(t)) return c;
  return String(n || "?").trim();
}
function trPartido(d, st, hn, an, hg, ag) {
  const h = trNom(hn), a = trNom(an), dia = String(d).slice(0, 10);
  const ih = "tr:" + h, ia = "tr:" + a;
  FUT.teams[ih] = h; FUT.teams[ia] = a;
  const fin = st === "FINISHED";
  return { id: "tr_" + dia + "_" + h.replace(/[\s.]/g, "") + "_" + a.replace(/[\s.]/g, ""), d, c: "TSL", h: ih, a: ia, st,
    hg: fin && hg != null && hg !== "" ? +hg : null, ag: fin && ag != null && ag !== "" ? +ag : null, stg: "" };
}
async function trCargar() {
  for (const [d, h, a, hg, ag] of TR_HIST) { const m = trPartido(d + "T16:00:00Z", "FINISHED", h, a, hg, ag); FUT.matches.set(m.id, m); }
  try { const x = await futRedis(["GET", "fut:tr"]); TR.extra = x ? JSON.parse(x) : {}; } catch (e) { TR.extra = {}; }
  for (const id in TR.extra) { const m = TR.extra[id]; FUT.matches.set(m.id, m); if (m.h) FUT.teams[m.h] = m.h.slice(3); if (m.a) FUT.teams[m.a] = m.a.slice(3); }
}
// Lee un partido de ESPN (sirve para Grecia y Turquía)
function espnPartido(e, armar) {
  const c = (e.competitions && e.competitions[0]) || {}, cs = c.competitors || [];
  const H = cs.find(x => x.homeAway === "home"), A = cs.find(x => x.homeAway === "away"); if (!H || !A) return null;
  const t = (e.status && e.status.type) || (c.status && c.status.type) || {};
  const nm = String(t.name || "") + " " + String(t.description || "");
  const st = /postpon|cancel|suspend|abandon/i.test(nm) ? "POSTPONED" : t.completed ? "FINISHED" : t.state === "in" ? "IN_PLAY" : "TIMED";
  const g = x => (x.score && typeof x.score === "object" ? x.score.value : x.score);
  const nom = x => (x.team && (x.team.displayName || x.team.shortDisplayName || x.team.name)) || "?";
  return armar(e.date, st, nom(H), nom(A), g(H), g(A));
}
async function trVentana(desde, hasta) {
  let lista = null;
  try { lista = (await cpEspnRaw("tur.1", desde, hasta)).map(e => espnPartido(e, trPartido)).filter(Boolean); TR.fuente = "espn"; TR.err = ""; }
  catch (e) { TR.err = "espn: " + e.message; }
  TR.at = Date.now();
  if (!lista) throw new Error(TR.err || "turquia");
  let cambio = false;
  for (const m of lista) if (m.st === "FINISHED" && m.hg != null && !TR.extra[m.id]) { TR.extra[m.id] = m; cambio = true; }
  if (cambio) {
    const ks = Object.keys(TR.extra).sort((x, y) => (TR.extra[x].d < TR.extra[y].d ? -1 : 1));
    ks.slice(0, Math.max(0, ks.length - 500)).forEach(k => delete TR.extra[k]);
    await futRedis(["SET", "fut:tr", JSON.stringify(TR.extra)]);
  }
  return lista;
}

// ===================== 🇸🇦 ARABIA SAUDITA (ESPN ksa.1, sin clave) =====================
// Partidos de ahora: ESPN. Historial: la primera vez baja la temporada pasada y la actual (1 sola vez, en segundo plano) y lo guarda en Redis "fut:ksa".
const KSA = { extra: {}, fuente: "", err: "", at: 0, hist: 0, ocupado: false };
function ksaPartido(d, st, hn, an, hg, ag) {
  const h = String(hn || "?").trim(), a = String(an || "?").trim(), dia = String(d).slice(0, 10);
  const ih = "ksa:" + h, ia = "ksa:" + a;
  FUT.teams[ih] = h; FUT.teams[ia] = a;
  const fin = st === "FINISHED";
  return { id: "ksa_" + dia + "_" + h.replace(/\s/g, "") + "_" + a.replace(/\s/g, ""), d, c: "SPL", h: ih, a: ia, st,
    hg: fin && hg != null && hg !== "" ? +hg : null, ag: fin && ag != null && ag !== "" ? +ag : null, stg: "" };
}
async function ksaCargar() {
  try { const x = await futRedis(["GET", "fut:ksa"]); KSA.extra = x ? JSON.parse(x) : {}; } catch (e) { KSA.extra = {}; }
  try { KSA.hist = +(await futRedis(["GET", "fut:ksah"])) || 0; } catch (e) { KSA.hist = 0; }
  for (const id in KSA.extra) { const m = KSA.extra[id]; FUT.matches.set(m.id, m); if (m.h) FUT.teams[m.h] = m.h.slice(4); if (m.a) FUT.teams[m.a] = m.a.slice(4); }
}
async function ksaGuardar() {
  const ks = Object.keys(KSA.extra).sort((x, y) => (KSA.extra[x].d < KSA.extra[y].d ? -1 : 1));
  ks.slice(0, Math.max(0, ks.length - 700)).forEach(k => delete KSA.extra[k]);
  await futRedis(["SET", "fut:ksa", JSON.stringify(KSA.extra)]);
}
async function ksaHistorial() {
  if (KSA.ocupado) return; KSA.ocupado = true;
  try {
    const hoy = hoyVE(); let n = 0;
    for (let d = "2025-08-01"; d <= hoy; d = futSumDias(d, 31)) {
      const h = futSumDias(d, 30) < hoy ? futSumDias(d, 30) : hoy;
      const lista = (await cpEspnRaw("ksa.1", d, h)).map(e => espnPartido(e, ksaPartido)).filter(Boolean);
      for (const m of lista) if (m.st === "FINISHED" && m.hg != null && m.ag != null && !KSA.extra[m.id]) { KSA.extra[m.id] = m; FUT.matches.set(m.id, m); n++; }
      await new Promise(r => setTimeout(r, 300));
    }
    if (n) { await ksaGuardar(); futModelo(); }
    KSA.hist = Date.now(); await futRedis(["SET", "fut:ksah", String(KSA.hist)]);
  } catch (e) { KSA.err = "historial: " + (e.message || e); }
  finally { KSA.ocupado = false; }
}
async function ksaVentana(desde, hasta) {
  let lista = null;
  try { lista = (await cpEspnRaw("ksa.1", desde, hasta)).map(e => espnPartido(e, ksaPartido)).filter(Boolean); KSA.fuente = "espn"; KSA.err = ""; }
  catch (e) { KSA.err = "espn: " + e.message; }
  KSA.at = Date.now();
  if (!lista) throw new Error(KSA.err || "arabia");
  let cambio = false;
  for (const m of lista) if (m.st === "FINISHED" && m.hg != null && !KSA.extra[m.id]) { KSA.extra[m.id] = m; cambio = true; }
  if (cambio) await ksaGuardar();
  if (!KSA.hist && !KSA.ocupado) ksaHistorial().catch(() => {});
  return lista;
}

// ===================== 🌏 JAPÓN, AUSTRALIA, CHINA, COREA, COLOMBIA, ARGENTINA Y MÉXICO (ESPN, sin clave) =====================
// 17-dic-2026. Igual que Arabia Saudita: partidos de ahora desde ESPN; la primera vez baja el historial (1 sola vez por liga, en segundo plano) y lo guarda en Redis "fut:asia:<LIGA>".
// Cada liga entra al modelo con su propia base de goles y su propio punto de partida (FUT_PRIOR). Si ESPN falla, las demás ligas siguen igual.
const ASIA = {
  JPN: { s: "jpn.1", pre: "jpn", desde: "2025-02-01" }, AUS: { s: "aus.1", pre: "aus", desde: "2025-08-01" },
  CHN: { s: "chn.1", pre: "chn", desde: "2025-02-01" }, KOR: { s: "kor.1", pre: "kor", desde: "2025-02-01" },
  COL: { s: "col.1", pre: "col", desde: "2025-07-01" }, ARG: { s: "arg.1", pre: "arg", desde: "2025-07-01" }, MEX: { s: "mex.1", pre: "mex", desde: "2025-07-01" } };   // 17-dic-2026: se agregaron Colombia, Argentina y México
const ASI = {}; for (const k in ASIA) ASI[k] = { extra: {}, fuente: "", err: "", at: 0, hist: 0, ocupado: false };
function asiaArma(code) {
  const pre = ASIA[code].pre;
  return (d, st, hn, an, hg, ag) => {
    const h = String(hn || "?").trim(), a = String(an || "?").trim(), dia = String(d).slice(0, 10);
    const ih = pre + ":" + h, ia = pre + ":" + a;
    FUT.teams[ih] = h; FUT.teams[ia] = a;
    const fin = st === "FINISHED";
    return { id: pre + "_" + dia + "_" + h.replace(/\s/g, "") + "_" + a.replace(/\s/g, ""), d, c: code, h: ih, a: ia, st,
      hg: fin && hg != null && hg !== "" ? +hg : null, ag: fin && ag != null && ag !== "" ? +ag : null, stg: "" };
  };
}
async function asiaCargar() {
  for (const code in ASIA) {
    const S = ASI[code];
    try { const x = await futRedis(["GET", "fut:asia:" + code]); S.extra = x ? JSON.parse(x) : {}; } catch (e) { S.extra = {}; }
    try { S.hist = +(await futRedis(["GET", "fut:asiah:" + code])) || 0; } catch (e) { S.hist = 0; }
    for (const id in S.extra) { const m = S.extra[id]; FUT.matches.set(m.id, m); if (m.h) FUT.teams[m.h] = m.h.slice(m.h.indexOf(":") + 1); if (m.a) FUT.teams[m.a] = m.a.slice(m.a.indexOf(":") + 1); }
  }
}
async function asiaGuardar(code) {
  const S = ASI[code], ks = Object.keys(S.extra).sort((x, y) => (S.extra[x].d < S.extra[y].d ? -1 : 1));
  ks.slice(0, Math.max(0, ks.length - 900)).forEach(k => delete S.extra[k]);
  await futRedis(["SET", "fut:asia:" + code, JSON.stringify(S.extra)]);
}
async function asiaHistorial(code) {
  const S = ASI[code]; if (S.ocupado) return; S.ocupado = true;
  try {
    const hoy = hoyVE(); let n = 0; const arma = asiaArma(code);
    for (let d = ASIA[code].desde; d <= hoy; d = futSumDias(d, 31)) {
      const h = futSumDias(d, 30) < hoy ? futSumDias(d, 30) : hoy;
      const lista = (await cpEspnRaw(ASIA[code].s, d, h)).map(e => espnPartido(e, arma)).filter(Boolean);
      for (const m of lista) if (m.st === "FINISHED" && m.hg != null && m.ag != null && !S.extra[m.id]) { S.extra[m.id] = m; FUT.matches.set(m.id, m); n++; }
      await new Promise(r => setTimeout(r, 300));
    }
    if (n) { await asiaGuardar(code); futModelo(); }
    S.hist = Date.now(); await futRedis(["SET", "fut:asiah:" + code, String(S.hist)]);
  } catch (e) { S.err = "historial: " + (e.message || e); }
  finally { S.ocupado = false; }
}
async function asiaVentana(code, desde, hasta) {
  const S = ASI[code]; let lista = null;
  try { lista = (await cpEspnRaw(ASIA[code].s, desde, hasta)).map(e => espnPartido(e, asiaArma(code))).filter(Boolean); S.fuente = "espn"; S.err = ""; }
  catch (e) { S.err = "espn: " + e.message; }
  S.at = Date.now();
  if (!lista) throw new Error(S.err || code);
  let cambio = false;
  for (const m of lista) if (m.st === "FINISHED" && m.hg != null && !S.extra[m.id]) { S.extra[m.id] = m; cambio = true; }
  if (cambio) await asiaGuardar(code);
  if (!S.hist && !S.ocupado) asiaHistorial(code).catch(() => {});
  return lista;
}

// Modelo: fuerza de ataque y defensa de cada equipo (Poisson), igual que en la prueba
function futModelo() {
  const todos = [...FUT.matches.values()];
  const pais = {};
  for (const m of todos) if (m.c !== "CL" && !COPAS[m.c] && m.h && m.a) { pais[m.h] = pais[m.h] || m.c; pais[m.a] = pais[m.a] || m.c; }
  const ms = todos.filter(m => m.st === "FINISHED" && !COPAS[m.c] && m.hg != null && m.ag != null && m.h && m.a)   // las copas no entrenan (así las ligas quedan igual)
   .sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
  const ca = { ...FUT_PRIOR }, cd = { ...FUT_PRIOR }, att = {}, dfn = {}, base = {}, ha = {};
  const P = t => pais[t] || "OTRO";
  const ini = t => { if (!(t in att)) { att[t] = ca[P(t)] || 0; dfn[t] = cd[P(t)] || 0; } };
  for (const m of ms) {
    ini(m.h); ini(m.a);
    if (!(m.c in base)) { base[m.c] = Math.log(1.35); ha[m.c] = 0.25; }
    const neutral = m.stg === "FINAL";
    const lh = Math.exp(base[m.c] + (neutral ? 0 : ha[m.c]) + att[m.h] - dfn[m.a]), la = Math.exp(base[m.c] + att[m.a] - dfn[m.h]);
    const eh = m.hg - lh, ea = m.ag - la;
    const lr = m.c === "CL" ? FUT_LR : FUT_LR_LIGA;
    att[m.h] += lr * eh; dfn[m.a] -= lr * eh; att[m.a] += lr * ea; dfn[m.h] -= lr * ea;
    const ph = P(m.h), pa = P(m.a);
    ca[ph] += FUT_LRC * eh; cd[pa] -= FUT_LRC * eh; ca[pa] += FUT_LRC * ea; cd[ph] -= FUT_LRC * ea;
    base[m.c] += 0.005 * (eh + ea) / 2; ha[m.c] += 0.003 * (eh - ea) / 2;
  }
  FUT.model = { att, dfn, base, ha, ca, cd, pais, n: ms.length };
  try { if (Object.keys(FX.rows).length) fxMapear(); } catch (e) {}
}

function futProbs(lh, la) {
  const f = [1]; for (let i = 1; i <= 10; i++) f[i] = f[i - 1] * i;
  const ph = [], pa = [];
  for (let i = 0; i <= 10; i++) { ph[i] = Math.exp(-lh) * lh ** i / f[i]; pa[i] = Math.exp(-la) * la ** i / f[i]; }
  let p1 = 0, px = 0, p2 = 0, ov = 0, tot = 0;
  for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
    const p = ph[i] * pa[j]; tot += p;
    if (i > j) p1 += p; else if (i === j) px += p; else p2 += p;
    if (i + j >= 3) ov += p;
  }
  return [p1 / tot, px / tot, p2 / tot, ov / tot];
}

// ===================== 📊 TARJETAS · CÓRNERS · FALTAS =====================
// Promedios de cada equipo sacados de football-data.co.uk (CSV públicos con córners, amarillas y faltas).
// Probado con 9.000 partidos: faltas ~74 %, tarjetas ~67 %, córners ~57 % (solo cuando los números son claros).
const FX_DIV = { PL: "E0", PD: "SP1", SA: "I1", BL1: "D1", FL1: "F1", DED: "N1", PPL: "P1", TSL: "T1", ELC: "E1" };
const FX_LIN = { tj: [4.5, 0.7, 67], co: [9.5, 1.0, 57], fa: [24.5, 2.0, 74] };   // línea, margen, % de acierto en la prueba
const FX = { rows: {}, map: {}, at: 0, ocupado: false, err: "" };
function fxTemp(off) { const d = new Date(); let y = d.getUTCFullYear(); if (d.getUTCMonth() < 6) y--; y -= off; return String(y % 100).padStart(2, "0") + String((y + 1) % 100).padStart(2, "0"); }
function fxParse(txt) {
  const L = txt.replace(/^﻿/, "").split(/\r?\n/).filter(Boolean); if (L.length < 2) return [];
  const H = L[0].split(","), ix = k => H.indexOf(k), need = ["Date", "HomeTeam", "AwayTeam", "FTHG", "FTAG", "HC", "AC", "HY", "AY", "HF", "AF"].map(ix);
  if (need.some(i => i < 0)) return [];
  const out = [];
  for (const l of L.slice(1)) {
    const c = l.split(","), v = need.map(i => c[i]);
    if (v.slice(3).some(x => x === "" || x == null || isNaN(+x))) continue;
    const [dd, mm, yy] = v[0].split("/"); const y4 = yy.length === 2 ? "20" + yy : yy;
    out.push({ d: y4 + "-" + mm.padStart(2, "0") + "-" + dd.padStart(2, "0"), h: v[1], a: v[2], hg: +v[3], ag: +v[4], hc: +v[5], ac: +v[6], hy: +v[7], ay: +v[8], hf: +v[9], af: +v[10] });
  }
  return out.sort((x, y) => (x.d < y.d ? -1 : 1));
}
async function fxCargar() {
  if (FX.ocupado || (FX.at && Date.now() - FX.at < 12 * 3600000)) return;
  FX.ocupado = true;
  try {
    if (!FX.at) { const g = await futRedis(["GET", "fut:fx"]); if (g) { const j = JSON.parse(g); if (Date.now() - j.at < 12 * 3600000) { FX.rows = j.rows; FX.at = j.at; fxMapear(); return; } } }
    for (const comp in FX_DIV) {
      let filas = [];
      for (const off of [1, 0]) {
        try { const r = await fetch("https://www.football-data.co.uk/mmz4281/" + fxTemp(off) + "/" + FX_DIV[comp] + ".csv", { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
          if (r.ok) filas = filas.concat(fxParse(await r.text())); else soltar(r); } catch (e) { FX.err = comp + ": " + e.message; }
      }
      if (filas.length) FX.rows[comp] = filas.slice(-900);
    }
    FX.at = Date.now();
    await futRedis(["SET", "fut:fx", JSON.stringify({ at: FX.at, rows: FX.rows })]);
    fxMapear();
  } finally { FX.ocupado = false; }
}
// Une los equipos del CSV con los de football-data.org buscando los mismos partidos (fecha y resultado)
function fxMapear() {
  const votos = {};
  const fin = [...FUT.matches.values()].filter(m => m.st === "FINISHED" && m.hg != null && FX_DIV[m.c]);
  const idx = {}; for (const m of fin) { const k = m.c + "|" + m.hg + "-" + m.ag; (idx[k] = idx[k] || []).push(m); }
  for (const comp in FX.rows) for (const r of FX.rows[comp]) {
    const cand = (idx[comp + "|" + r.hg + "-" + r.ag] || []).filter(m => Math.abs(new Date(m.d.slice(0, 10) + "T12:00:00Z") - new Date(r.d + "T12:00:00Z")) <= 86400000);
    if (cand.length !== 1) continue;
    const m = cand[0];
    for (const [id, nm] of [[m.h, r.h], [m.a, r.a]]) { const k = comp + "|" + id; votos[k] = votos[k] || {}; votos[k][nm] = (votos[k][nm] || 0) + 1; }
  }
  FX.map = {};
  for (const k in votos) { const [nm, n] = Object.entries(votos[k]).sort((x, y) => y[1] - x[1])[0]; if (n >= 2) FX.map[k] = nm; }
}
function fxExtra(m) {
  const filas = FX.rows[m.c]; if (!filas) return null;
  const nh = FX.map[m.c + "|" + m.h], na = FX.map[m.c + "|" + m.a]; if (!nh || !na) return null;
  const hc = filas.filter(r => r.h === nh).slice(-12), ac = filas.filter(r => r.a === na).slice(-12);
  if (hc.length < 6 || ac.length < 6) return null;
  const pr = (L, f) => L.reduce((s, r) => s + f(r), 0) / L.length;
  const esp = {
    tj: (pr(hc, r => r.hy) + pr(ac, r => r.hy)) / 2 + (pr(ac, r => r.ay) + pr(hc, r => r.ay)) / 2,
    co: (pr(hc, r => r.hc) + pr(ac, r => r.hc)) / 2 + (pr(ac, r => r.ac) + pr(hc, r => r.ac)) / 2,
    fa: (pr(hc, r => r.hf) + pr(ac, r => r.hf)) / 2 + (pr(ac, r => r.af) + pr(hc, r => r.af)) / 2,
  };
  const out = {};
  for (const k in FX_LIN) { const [lin, mg, pc] = FX_LIN[k], e = esp[k];
    out[k] = e > lin + mg ? { l: "+" + lin, p: pc } : e < lin - mg ? { l: "-" + lin, p: pc } : null; }
  return out;
}
function futPred(m) {
  const M = FUT.model; if (!M) return null;
  const cp = COPAS[m.c], bc = cp ? cp.liga : m.c;   // 🏆 copa: usa la fuerza de liga de cada equipo y la base de goles de su liga
  const P = t => M.pais[t] || (cp ? (String(t).startsWith("cup:") ? "COPA" : cp.liga) : m.c !== "CL" ? m.c : "OTRO");
  const A = t => (t in M.att ? M.att[t] : (M.ca[P(t)] || 0)), D = t => (t in M.dfn ? M.dfn[t] : (M.cd[P(t)] || 0));
  const b = bc in M.base ? M.base[bc] : Math.log(1.35), h = bc in M.ha ? M.ha[bc] : 0.25;
  const neutral = m.stg === "FINAL";
  const lh = Math.min(5, Math.exp(b + (neutral ? 0 : h) + A(m.h) - D(m.a))), la = Math.min(5, Math.exp(b + A(m.a) - D(m.h)));
  const [p1, px, p2, ov] = futProbs(lh, la);
  const pr = { "1": p1, "X": px, "2": p2 };
  const top = Object.keys(pr).reduce((x, y) => (pr[y] > pr[x] ? y : x));
  const low = Object.keys(pr).reduce((x, y) => (pr[y] < pr[x] ? y : x));
  let k, kp;
  if (pr[top] >= 0.6) { k = top; kp = pr[top]; } else { k = low === "2" ? "1X" : low === "1" ? "X2" : "12"; kp = 1 - pr[low]; }
  const g = m.c === "CIT" ? "=" : ov >= 0.55 ? "+" : ov <= 0.45 ? "-" : "=";   // 17-dic-2026: Coppa Italia sin altas/bajas (prueba: 50 %, como una moneda)
  const r = n => Math.round(n * 100);
  let x = null; try { x = fxExtra(m); } catch (e) {}
  const u = cp && (String(m.h).startsWith("cup:") || String(m.a).startsWith("cup:")) ? 1 : 0;   // hay un equipo de división baja sin datos
  return { p: [r(p1), r(px), r(p2)], o: r(ov), k, kp: r(kp), g, x, u };
}
function futAcierto(pr, hg, ag, et) {
  if (!pr || hg == null || ag == null) return null;
  if (et) return { r: pr.k.includes("X"), g: null };   // copa decidida en prórroga o penales: a los 90' fue empate (los goles de los 90' no se saben)
  const res = hg > ag ? "1" : hg === ag ? "X" : "2";
  return { r: pr.k.includes(res), g: pr.g === "=" ? null : ((hg + ag >= 3) === (pr.g === "+")) };
}
function futSumDias(f, n) { const d = new Date(f + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// ===================== 🏆 COPAS (ESPN, sin clave) =====================
// Copa del Rey, Coppa Italia, FA Cup, Copa de la Liga inglesa, Copa de Alemania y Copa de Francia.
// Cada equipo de liga usa la fuerza que el bot ya conoce de su liga; los de división baja (sin datos) usan FUT_PRIOR.COPA.
// Las copas NO entrenan el modelo: los pronósticos de las ligas quedan exactamente igual.
const COPAS = {
  CDR: { s: "esp.copa_del_rey", liga: "PD" }, CIT: { s: "ita.coppa_italia", liga: "SA" },
  FAC: { s: "eng.fa", liga: "PL" }, EFL: { s: "eng.league_cup", liga: "PL" },
  DFB: { s: "ger.dfb_pokal", liga: "BL1" }, CDF: { s: "fra.coupe_de_france", liga: "FL1" } };
const CP_PANEL = true;   // 17-dic-2026: prendido (prueba /api/copas: 1.391 partidos, ganador 76,6 % contra 73,9 % de las ligas). Para apagar: false
const COPA = { e400: {}, win: {}, at: {}, err: {}, map: {}, sinDatos: {}, hist: null, histOcupado: false, histProg: "", prueba: null };
const CP_QUITA = new Set(["fc", "cf", "ac", "sc", "ss", "as", "afc", "rc", "rcd", "cd", "ud", "sd", "ca", "club", "de", "del", "la", "el", "le", "the", "1", "vfb", "vfl", "tsg", "sv", "fk", "sk", "ogc", "stade", "olympique", "ec", "calcio", "ssc", "bc", "acf", "cfc", "1907", "1909", "1910", "1846", "1901", "1913", "04", "05", "29", "y", "and", "balompie", "football", "futbol", "hotspur"]);
const CP_ALIAS = { cologne: "koln", munich: "munchen", rennes: "rennais", brest: "brestois", milano: "milan", internazionale: "inter", wolves: "wolverhampton", spurs: "tottenham", man: "manchester", utd: "united", atleti: "atletico", nottm: "nottingham", gladbach: "monchengladbach", mgladbach: "monchengladbach", leverkusen: "leverkusen", hellas: "verona", bilbao: "athletic", betis: "betis", olympiacos: "olympiakos" };
function cpTok(n) {
  return String(n || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ß/g, "ss").replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/).filter(Boolean).map(w => CP_ALIAS[w] || w).filter(w => !CP_QUITA.has(w));
}
// Busca el equipo de liga que corresponde al nombre de ESPN: todas las palabras del nombre de ESPN deben estar en el nombre del equipo
function cpMapear(nom, liga) {
  const k = liga + "|" + nom; if (k in COPA.map) return COPA.map[k];
  const M = FUT.model, e = [...new Set(cpTok(nom))];
  let mejor = null, mv = -1, emp = false;
  if (M && e.length) for (const id in M.pais) {
    if (M.pais[id] !== liga) continue;
    let v = -1;   // cada nombre (corto y completo) por separado: el que no tenga palabras sobrantes gana
    for (const nm of [FUT.teams[id], FUT.full[id]]) { const t = new Set(cpTok(nm)); if (t.size && e.every(w => t.has(w))) v = Math.max(v, 100 - (t.size - e.length)); }
    if (v < 0) continue;
    if (v > mv) { mv = v; mejor = id; emp = false; } else if (v === mv && mejor !== id) emp = true;
  }
  const r = mejor && !emp ? mejor : null;
  if (M && M.n > 50) COPA.map[k] = r;
  return r;
}
// ESPN a veces responde 400 con rangos largos: se prueba el mes, luego por semanas y al final día por día
async function cpEspnRaw(slug, desde, hasta) {
  const base = "https://site.api.espn.com/apis/site/v2/sports/soccer/" + slug + "/scoreboard";
  const f = d => d.replace(/-/g, "");
  try { return (await grJson(base + "?limit=300&dates=" + f(desde) + (hasta !== desde ? "-" + f(hasta) : ""))).events || []; }
  catch (e) {
    if (!/http_400/.test(String(e.message))) throw e;
    const dias = Math.round((new Date(hasta + "T12:00:00Z") - new Date(desde + "T12:00:00Z")) / 864e5);
    if (dias <= 0) { try { return (await grJson(base + "?dates=" + f(desde))).events || []; } catch (e2) { if (/http_400/.test(String(e2.message))) { COPA.e400[slug] = (COPA.e400[slug] || 0) + 1; return []; } throw e2; } }
    const paso = dias > 7 ? 6 : 0, ev = [];
    for (let d = desde; d <= hasta; d = futSumDias(d, paso + 1)) {
      const h = paso ? (futSumDias(d, paso) < hasta ? futSumDias(d, paso) : hasta) : d;
      (await cpEspnRaw(slug, d, h)).forEach(x => ev.push(x));
      await new Promise(r => setTimeout(r, 250));
    }
    return ev;
  }
}
async function cpEspn(slug, desde, hasta) {
  const evs = await cpEspnRaw(slug, desde, hasta), vistos = new Set();
  const out = [];
  for (const e of evs) { if (vistos.has(e.id)) continue; vistos.add(e.id);
    const c = (e.competitions && e.competitions[0]) || {}, cs = c.competitors || [];
    const H = cs.find(x => x.homeAway === "home"), A = cs.find(x => x.homeAway === "away"); if (!H || !A) continue;
    const t = (e.status && e.status.type) || (c.status && c.status.type) || {};
    const nm = String(t.name || "") + " " + String(t.description || "") + " " + String(t.detail || "") + " " + String(t.shortDetail || "");
    const st = /postpon|cancel|suspend|abandon/i.test(nm) ? "POSTPONED" : t.completed ? "FINISHED" : t.state === "in" ? "IN_PLAY" : "TIMED";
    const g = x => { const v = x.score && typeof x.score === "object" ? x.score.value : x.score; return v == null || v === "" ? null : +v; };
    const nom = x => (x.team && (x.team.displayName || x.team.shortDisplayName || x.team.name)) || "?";
    const et = st === "FINISHED" && (/aet|extra time|penalt|pens\b|final_pen|shootout/i.test(nm) || H.shootoutScore != null || A.shootoutScore != null) ? 1 : 0;
    out.push({ id: String(e.id), d: e.date, st, hn: nom(H), an: nom(A), hg: g(H), ag: g(A), et, neu: c.neutralSite ? 1 : 0 });
  }
  return out;
}
function cpPartido(code, x) {
  const liga = COPAS[code].liga;
  const id = t => { const r = cpMapear(t, liga); if (r) return r; const k = "cup:" + t; FUT.teams[k] = t; return k; };
  const fin = x.st === "FINISHED" && x.hg != null && x.ag != null;
  const m = { id: "cp_" + code + "_" + x.id, d: x.d, c: code, h: id(x.hn), a: id(x.an), st: fin ? "FINISHED" : x.st === "FINISHED" ? "TIMED" : x.st,
    hg: fin ? x.hg : null, ag: fin ? x.ag : null, stg: x.neu ? "FINAL" : "" };
  if (fin && x.et) m.et = 1;
  return m;
}
// Ventana de partidos de copa (cada 25 min por copa; si una falla, las demás siguen)
async function cpVentana(desde, hasta) {
  const lista = [];
  for (const code in COPAS) {
    try {
      if (!COPA.at[code] || Date.now() - COPA.at[code] > 25 * 60000 || !COPA.win[code]) {
        COPA.win[code] = (await cpEspn(COPAS[code].s, desde, hasta)).map(x => cpPartido(code, x));
        COPA.at[code] = Date.now(); COPA.err[code] = "";
      }
    } catch (e) { COPA.err[code] = String(e.message || e); }
    (COPA.win[code] || []).forEach(m => lista.push(m));
  }
  return lista;
}

// 🧪 Prueba con temporadas pasadas: /api/copas
// Baja las copas desde agosto 2024 (lo que cubren las ligas guardadas) y pronostica cada partido solo con lo que había ANTES.
async function cpHistorial() {
  if (COPA.histOcupado) return; COPA.histOcupado = true;
  try {
    for (const k in COPAS) COPA.err[k] = "";
    const H = (await bbLeer("copas-hist")) || { meses: {}, p: {} };
    const hoy = hoyVE(); let n = 0;
    const meses = []; for (let d = new Date("2024-08-01T12:00:00Z"); d.toISOString().slice(0, 7) <= hoy.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) meses.push(d.toISOString().slice(0, 7));
    for (const code in COPAS) for (const mes of meses) {
      const k = code + ":" + mes, reciente = mes >= futSumDias(hoy, -40).slice(0, 7);
      if (H.meses[k] && !reciente) continue;
      const fin = new Date(mes + "-01T12:00:00Z"); fin.setUTCMonth(fin.getUTCMonth() + 1); fin.setUTCDate(0);
      COPA.histProg = code + " " + mes;
      try { const L = await cpEspn(COPAS[code].s, mes + "-01", fin.toISOString().slice(0, 10)); L.forEach(x => { if (x.st === "FINISHED" && x.hg != null) H.p[code + "_" + x.id] = Object.assign({ c: code }, x); }); H.meses[k] = 1; }
      catch (e) { COPA.err[code] = String(e.message || e); }
      if (++n % 10 === 0) await bbGuardar("copas-hist", H);
      await new Promise(r => setTimeout(r, 400));
    }
    await bbGuardar("copas-hist", H);
    COPA.histFin = Date.now(); COPA.hist = H; COPA.histProg = Object.values(COPA.err).some(Boolean) ? "con errores" : "listo";
  } finally { COPA.histOcupado = false; }
}
function cpPrueba() {
  const M = FUT.model; if (!M || !COPA.hist) return null;
  const cups = Object.values(COPA.hist.p).map(x => cpPartido(x.c, x)).filter(m => m.st === "FINISHED");
  const liga = [...FUT.matches.values()].filter(m => m.st === "FINISHED" && !COPAS[m.c] && m.hg != null && m.ag != null && m.h && m.a);
  const todos = liga.map(m => [m, 0]).concat(cups.map(m => [m, 1])).sort((x, y) => (x[0].d < y[0].d ? -1 : x[0].d > y[0].d ? 1 : x[1] - y[1]));
  const desde = "2024-10-01";   // primeros 2 meses: el modelo todavía está aprendiendo
  const PRI = [-0.3, -0.5, -0.7, -0.9];
  const R = {}; const nuevo = () => ({ n: 0, ok: 0, ns: 0, oks: 0, ng: 0, okg: 0 });
  const suma = (o, pr, m) => { const a = futAcierto(pr, m.hg, m.ag, m.et); if (!a) return; o.n++; if (a.r) o.ok++; if (pr.k.length === 1) { o.ns++; if (a.r) o.oks++; } if (a.g != null) { o.ng++; if (a.g) o.okg++; } };
  PRI.forEach(p => R[p] = { todas: nuevo(), conocidos: nuevo(), conDivBaja: nuevo(), porCopa: {} });
  const ligaRef = nuevo();
  const ca = { ...FUT_PRIOR }, cd = { ...FUT_PRIOR }, att = {}, dfn = {}, base = {}, ha = {};
  const P = t => M.pais[t] || "OTRO";
  const ini = t => { if (!(t in att)) { att[t] = ca[P(t)] || 0; dfn[t] = cd[P(t)] || 0; } };
  const viejo = FUT.model;
  for (const [m, esC] of todos) {
    if (m.d.slice(0, 10) >= desde) {
      if (esC) {
        for (const p of PRI) {
          FUT.model = { att, dfn, base, ha, ca: Object.assign({}, ca, { COPA: p }), cd: Object.assign({}, cd, { COPA: p }), pais: M.pais, n: 999 };
          const pr = futPred(m); if (!pr) continue; pr.x = null;
          const r = R[p]; suma(r.todas, pr, m); suma(pr.u ? r.conDivBaja : r.conocidos, pr, m);
          suma(r.porCopa[m.c] = r.porCopa[m.c] || nuevo(), pr, m);
        }
        FUT.model = viejo;
      } else if (m.c !== "CL") {
        FUT.model = { att, dfn, base, ha, ca, cd, pais: M.pais, n: 999 };
        const pr = futPred(m); FUT.model = viejo; if (pr) suma(ligaRef, pr, m);
      }
    }
    if (esC) continue;
    ini(m.h); ini(m.a);
    if (!(m.c in base)) { base[m.c] = Math.log(1.35); ha[m.c] = 0.25; }
    const neutral = m.stg === "FINAL";
    const lh = Math.exp(base[m.c] + (neutral ? 0 : ha[m.c]) + att[m.h] - dfn[m.a]), la = Math.exp(base[m.c] + att[m.a] - dfn[m.h]);
    const eh = m.hg - lh, ea = m.ag - la;
    const lr = m.c === "CL" ? FUT_LR : FUT_LR_LIGA;
    att[m.h] += lr * eh; dfn[m.a] -= lr * eh; att[m.a] += lr * ea; dfn[m.h] -= lr * ea;
    const ph = P(m.h), pa = P(m.a);
    ca[ph] += FUT_LRC * eh; cd[pa] -= FUT_LRC * eh; ca[pa] += FUT_LRC * ea; cd[ph] -= FUT_LRC * ea;
    base[m.c] += 0.005 * (eh + ea) / 2; ha[m.c] += 0.003 * (eh - ea) / 2;
  }
  FUT.model = viejo;
  const pc = o => Object.assign({}, o, { pct: o.n ? Math.round(o.ok / o.n * 1000) / 10 : null, pctSeguro: o.ns ? Math.round(o.oks / o.ns * 1000) / 10 : null, pctGoles: o.ng ? Math.round(o.okg / o.ng * 1000) / 10 : null });
  const out = { ligasMismoPeriodo: pc(ligaRef), prior: {} };
  for (const p of PRI) { const r = R[p]; out.prior[p] = { todas: pc(r.todas), conocidos: pc(r.conocidos), conDivBaja: pc(r.conDivBaja), porCopa: Object.fromEntries(Object.entries(r.porCopa).map(([k, v]) => [k, pc(v)])) }; }
  // Revisión de nombres: cuáles se unieron con un equipo de liga y cuáles quedaron como "división baja"
  const un = {}, sin = {};
  for (const x of Object.values(COPA.hist.p)) for (const nm of [x.hn, x.an]) {
    const r = cpMapear(nm, COPAS[x.c].liga), k = x.c + " · " + nm;
    if (r) un[k] = FUT.full[r] || FUT.teams[r]; else sin[k] = (sin[k] || 0) + 1;
  }
  out.partidosCopa = cups.length; out.unidos = un;
  out.sinDatosMasVistos = Object.entries(sin).sort((a, b) => b[1] - a[1]).slice(0, 60);
  return out;
}
async function cpRespuesta() {
  await futCargar();
  if (!FUT.model || FUT.model.n < 50) return { ok: false, motivo: "El modelo de fútbol todavía se está preparando. Abre la pestaña ⚽ y vuelve a intentar en unos minutos." };
  if (!COPA.hist) COPA.hist = await bbLeer("copas-hist");
  if ((!COPA.hist || (COPA.histProg !== "listo" && !(COPA.histProg === "con errores" && Date.now() - (COPA.histFin || 0) < 10 * 60000))) && !COPA.histOcupado) cpHistorial().catch(e => { COPA.histProg = "error: " + (e.message || e); });
  if (COPA.histOcupado) return { ok: true, preparando: true, progreso: COPA.histProg, errores: COPA.err, nota: "Bajando las copas de ESPN. Vuelve a abrir este link en 2 o 3 minutos." };
  return Object.assign({ ok: true, errores: COPA.err, diasConError400: COPA.e400, estado: COPA.histProg }, cpPrueba() || {});
}

// Partidos de 3 días atrás a 4 días adelante (1 sola consulta)
async function futVentana() {
  const hoy = hoyVE();
  const j = await fd("/matches?dateFrom=" + futSumDias(hoy, -3) + "&dateTo=" + futSumDias(hoy, 4));
  let nuevos = false;
  const lista = [];
  try {   // 🇬🇷 Grecia: si falla, las demás ligas siguen igual
    const prevGr = (FUT.win || []).filter(m => m.c === "GSL");
    let gr = prevGr;
    if (!GR.at || Date.now() - GR.at > 25 * 60000 || !prevGr.length) gr = await grVentana(futSumDias(hoy, -3), futSumDias(hoy, 4));
    for (const c of gr) {
      const prev = FUT.matches.get(c.id);
      if (c.st === "FINISHED" && (!prev || prev.st !== "FINISHED" || prev.hg !== c.hg || prev.ag !== c.ag)) nuevos = true;
      FUT.matches.set(c.id, c); lista.push(c);
    }
  } catch (e) { GR.err = String(e.message || e); const v = (FUT.win || []).filter(m => m.c === "GSL"); v.forEach(c => lista.push(c)); }
  try {   // 🇹🇷 Turquía (ESPN): si falla, las demás ligas siguen igual
    const prevTr = (FUT.win || []).filter(m => m.c === "TSL");
    let tr = prevTr;
    if (!TR.at || Date.now() - TR.at > 25 * 60000 || !prevTr.length) tr = await trVentana(futSumDias(hoy, -3), futSumDias(hoy, 4));
    for (const c of tr) {
      const prev = FUT.matches.get(c.id);
      if (c.st === "FINISHED" && (!prev || prev.st !== "FINISHED" || prev.hg !== c.hg || prev.ag !== c.ag)) nuevos = true;
      FUT.matches.set(c.id, c); lista.push(c);
    }
  } catch (e) { TR.err = String(e.message || e); const v = (FUT.win || []).filter(m => m.c === "TSL"); v.forEach(c => lista.push(c)); }
  try {   // 🇸🇦 Arabia Saudita (ESPN): si falla, las demás ligas siguen igual
    const prevK = (FUT.win || []).filter(m => m.c === "SPL");
    let kk = prevK;
    if (!KSA.at || Date.now() - KSA.at > 25 * 60000 || !prevK.length) kk = await ksaVentana(futSumDias(hoy, -3), futSumDias(hoy, 4));
    for (const c of kk) {
      const prev = FUT.matches.get(c.id);
      if (c.st === "FINISHED" && (!prev || prev.st !== "FINISHED" || prev.hg !== c.hg || prev.ag !== c.ag)) nuevos = true;
      FUT.matches.set(c.id, c); lista.push(c);
    }
  } catch (e) { KSA.err = String(e.message || e); const v = (FUT.win || []).filter(m => m.c === "SPL"); v.forEach(c => lista.push(c)); }
  for (const code in ASIA) try {   // 🌏 Japón, Australia, China y Corea (ESPN): si una falla, las demás ligas siguen igual
    const S = ASI[code]; const prev0 = (FUT.win || []).filter(m => m.c === code);
    let kk = prev0;
    if (!S.at || Date.now() - S.at > 25 * 60000) kk = await asiaVentana(code, futSumDias(hoy, -3), futSumDias(hoy, 4));
    for (const c of kk) {
      const prev = FUT.matches.get(c.id);
      if (c.st === "FINISHED" && (!prev || prev.st !== "FINISHED" || prev.hg !== c.hg || prev.ag !== c.ag)) nuevos = true;
      FUT.matches.set(c.id, c); lista.push(c);
    }
  } catch (e) { ASI[code].err = String(e.message || e); (FUT.win || []).filter(m => m.c === code).forEach(c => lista.push(c)); }
  if (CP_PANEL) try {   // 🏆 copas (ESPN): si fallan, las ligas siguen igual
    for (const c of await cpVentana(futSumDias(hoy, -3), futSumDias(hoy, 4))) { FUT.matches.set(c.id, c); lista.push(c); }
  } catch (e) {}
  for (const m of (j.matches || [])) {
    const comp = m.competition && m.competition.code;
    if (!FUT_COMPS[comp]) continue;
    const c = futCompacta(m, comp);
    const prev = FUT.matches.get(c.id);
    if (c.st === "FINISHED" && (!prev || prev.st !== "FINISHED")) nuevos = true;
    FUT.matches.set(c.id, c); lista.push(c);
  }
  if (nuevos) futModelo();
  const ahora = Date.now();
  for (const m of lista) {
    const empezo = new Date(m.d).getTime() <= ahora || !/^(SCHEDULED|TIMED)$/.test(m.st);
    if (!empezo) { const p = futPred(m); if (p) FUT.preds[m.id] = Object.assign(p, { t: m.d }); }   // se congela al empezar el partido
    if (m.st === "FINISHED" && FUT.preds[m.id]) { FUT.preds[m.id].res = [m.hg, m.ag]; if (m.et) FUT.preds[m.id].et = 1; }
  }
  for (const id in FUT.preds) if (ahora - new Date(FUT.preds[id].t).getTime() > 10 * 86400000) delete FUT.preds[id];
  FUT.win = lista; FUT.winAt = ahora;
  await futRedis(["SET", "fut:preds", JSON.stringify(FUT.preds)]);
  await futRedis(["SET", "fut:teams", JSON.stringify(FUT.teams)]);
}

async function futRespuesta() {
  if (!FD_KEY) return { ok: false, motivo: "sin_clave" };
  await futCargar();
  try { await fxCargar(); } catch (e) { FX.err = String(e.message || e); }
  if (!FUT.win || Date.now() - FUT.winAt > 30 * 60000) {
    try { await futVentana(); } catch (e) { FUT.err = String(e.message || e); if (!FUT.win) return { ok: false, motivo: "error", error: FUT.err }; }
  }
  if ((!FUT.builtAt || Date.now() - FUT.builtAt > 12 * 3600000) && !FUT.ocupado) futTemporadas().catch(e => { FUT.err = String(e.message || e); });
  const T = id => FUT.teams[id] || "?";
  const partidos = FUT.win.map(m => {
    const pr = FUT.preds[m.id] || null;
    return { id: m.id, c: m.c, t: m.d, st: m.st, h: T(m.h), a: T(m.a), pr: pr ? { p: pr.p, o: pr.o, k: pr.k, kp: pr.kp, g: pr.g, x: pr.x || null, u: pr.u || 0 } : null,
      res: m.st === "FINISHED" ? [m.hg, m.ag] : null, et: m.et || 0, ac: m.st === "FINISHED" ? futAcierto(pr, m.hg, m.ag, m.et) : null };
  }).sort((x, y) => (x.t < y.t ? -1 : x.t > y.t ? 1 : 0));
  // Cuántas acertó el bot en los últimos 7 días (pronóstico hecho antes del partido)
  let n = 0, ok = 0, ns = 0, oks = 0, ng = 0, okg = 0;
  for (const id in FUT.preds) {
    const p = FUT.preds[id]; if (!p.res || Date.now() - new Date(p.t).getTime() > 7 * 86400000) continue;
    const a = futAcierto(p, p.res[0], p.res[1], p.et); n++; if (a.r || a.g) ok++;   // acierta si dio el resultado O la alta/baja
    if (p.k.length === 1) { ns++; if (a.r) oks++; }
    if (a.g != null) { ng++; if (a.g) okg++; }
  }
  return { ok: true, at: FUT.winAt, comps: FUT_COMPS, gr: { fuente: GR.fuente, err: GR.err }, tr: { fuente: TR.fuente, err: TR.err }, ksa: { fuente: KSA.fuente, err: KSA.err, hist: KSA.hist }, asia: Object.fromEntries(Object.keys(ASI).map(k => [k, { fuente: ASI[k].fuente, err: ASI[k].err, hist: ASI[k].hist }])), preparando: !FUT.model || FUT.model.n < 50, stats: { n, ok, ns, oks, ng, okg }, partidos };
}

async function futTalVez() { await futCargar(); if (FD_KEY && Date.now() - FUT.builtAt > 12 * 3600000) await futTemporadas(); }

// ===================== ⚾ BÉISBOL (LVBP y MLB) =====================
// LVBP: API-Baseball de api-sports.io (misma cuenta que API-Football: usa BASEBALL_KEY o, si no está, API_FOOTBALL_KEY).
// MLB: ESPN (sin clave). Modelo: carreras de cada equipo (ataque y pitcheo/defensa) que aprende juego a juego.
// La prueba se hace con el mismo modelo: cada juego se predice solo con lo que había ANTES de jugarse.
const BB_KEY = process.env.BASEBALL_KEY || process.env.API_FOOTBALL_KEY || "";
const BB_LIGAS = { lvbp: "LVBP · Venezuela", mlb: "MLB", nhl: "NHL", nba: "NBA", nfl: "NFL" };
// Ajustes por liga: f5 = parte de las carreras/goles en el tramo corto (béisbol: 5 entradas; hockey: 60 minutos),
// rs = qué tan dispersos son los marcadores (hockey casi Poisson), np = cuántos periodos cuenta el tramo corto.
const BB_PAR = { lvbp: { f5: 0.55, rs: [4, 7] }, mlb: { f5: 0.55, rs: [4, 7] }, nhl: { f5: 0.96, rs: [12, 40], ot: 0.5, hfm: 0.5 },
  nba: { f5: 0.5, rs: [12, 14, 16], hfm: 0.5, tipo: "norm", lrs: [0.04, 0.08, 0.15] },
  nfl: { f5: 0.5, rs: [11, 13, 15], hfm: 0.5, tipo: "norm", lrs: [0.05, 0.1, 0.2] } };   // 🏈 NFL: margen con curva normal (~13 puntos de desviación)   // NBA: puntos con curva normal; rs = desviación del margen   // hockey: el tiempo extra/penales es casi moneda al aire
const BB_GRUPO = { beisbol: ["lvbp", "mlb"], hockey: ["nhl"], nba: ["nba"], nfl: ["nfl"] };
const BB = { g: { lvbp: [], mlb: [], nhl: [], nba: [], nfl: [] }, espnDia: {}, liga: null, err: {}, fuente: {}, at: 0, ocupado: false, cargado: false, req: { dia: "", n: 0 }, mod: {}, resp: null, respAt: 0 };
const bbDia = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
async function bbApi(path) {
  const d = hoyVE(); if (BB.req.dia !== d) BB.req = { dia: d, n: 0 };
  if (BB.req.n >= 90) throw new Error("limite_diario");
  BB.req.n++;
  const j = await grJson("https://v1.baseball.api-sports.io" + path, { "x-apisports-key": BB_KEY });
  const e = j.errors; if (e && (Array.isArray(e) ? e.length : Object.keys(e).length)) throw new Error("api: " + JSON.stringify(e).slice(0, 160));
  return j.response || [];
}
function bbIn5(o) { const I = (o && o.innings) || {}; let t = 0; for (let i = 1; i <= 5; i++) { const v = I[i] != null ? I[i] : I[String(i)]; if (v == null || v === "") return null; t += +v || 0; } return t; }
function bbDeApi(x) {
  const s = (x.status && x.status.short) || "NS";
  const st = s === "FT" ? "FT" : /^(POST|CANC|ABD|INTR|AWD)$/.test(s) ? "PST" : /^(IN\d|LIVE)/.test(s) ? "LIVE" : "NS";
  const sc = x.scores || {}, hs = sc.home || {}, as = sc.away || {};
  return { id: "a" + x.id, lg: "lvbp", t: x.date, st, h: x.teams.home.name, a: x.teams.away.name,
    hr: hs.total == null ? null : +hs.total, ar: as.total == null ? null : +as.total, h5: bbIn5(hs), a5: bbIn5(as) };
}
async function bbLvbpLiga() {
  if (BB.liga && Date.now() - BB.liga.at < 7 * 86400000) return BB.liga;
  try { const g = JSON.parse(await redis(["GET", "beis:lvbp:liga"]) || "null"); if (g && Date.now() - g.at < 7 * 86400000) return (BB.liga = g); } catch (e) {}
  const r = await bbApi("/leagues?country=Venezuela");
  const L = r.find(x => /lvbp|profesional/i.test(x.name || "")) || r.find(x => !/lmbp|menor/i.test(x.name || "")) || r[0];
  if (!L) throw new Error("no_liga");
  BB.liga = { id: L.id, nombre: L.name, temps: (L.seasons || []).map(s => ({ s: s.season, ini: s.start, fin: s.end, act: !!s.current })), at: Date.now() };
  try { await redis(["SET", "beis:lvbp:liga", JSON.stringify(BB.liga)]); } catch (e) {}
  return BB.liga;
}
// ⚾ LVBP sin clave: TheSportsDB (clave pública gratis "123", máx. ~30 consultas por minuto y 5 juegos por día por liga;
// la LVBP juega 4 por día, así que alcanza). Se pide día por día; los días viejos quedan guardados en Upstash.
const TSDB_LVBP = 5112;
const bbEspera = (ms) => new Promise(r => setTimeout(r, ms));
function bbDeTsdb(x) {
  const ts = x.strTimestamp ? (/[zZ]|[+-]\d\d:?\d\d$/.test(x.strTimestamp) ? x.strTimestamp : x.strTimestamp + "Z") : (x.dateEvent + "T" + (x.strTime || "23:00:00") + "Z");
  const hs = x.intHomeScore, as = x.intAwayScore, est = String(x.strStatus || "");
  const fin = hs != null && hs !== "" && as != null && as !== "" && !/not ?started|^ns$|postp|cancel/i.test(est);
  const st = /postp|cancel|abandon/i.test(est) ? "PST" : fin ? "FT" : /live|inning|^in/i.test(est) ? "LIVE" : "NS";
  return { id: "t" + x.idEvent, lg: "lvbp", t: new Date(ts).toISOString(), st, h: x.strHomeTeam, a: x.strAwayTeam,
    hr: st === "FT" ? +hs : null, ar: st === "FT" ? +as : null, h5: null, a5: null };
}
// TheSportsDB gratis limita las peticiones seguidas (error 429). Se va despacio, si da 429 espera 65 s
// y reintenta; el avance se guarda cada 15 días, así nada se pierde y la próxima corrida sigue donde quedó.
async function bbTsdbDia(d) {
  for (let i = 0; ; i++) {
    try {
      const j = await grJson("https://www.thesportsdb.com/api/v1/json/123/eventsday.php?d=" + d + "&l=" + TSDB_LVBP);
      await bbEspera(4000);
      return (j.events || []).filter(x => !x.idLeague || +x.idLeague === TSDB_LVBP).map(bbDeTsdb);
    } catch (e) {
      if (!/http_429/.test(e.message) || i >= 2) throw e;
      await bbEspera(65000);
    }
  }
}
async function bbLvbpTsdb() {
  const hoy = hoyVE(), y = +hoy.slice(0, 4), mes = +hoy.slice(5, 7), act = mes >= 9 ? y : y - 1;
  const Ss = {}, errs = [];
  let pedidas = 0, parar = false;
  const junta = () => { const todo = []; for (const ini in Ss) for (const d in Ss[ini].dias) for (const r of Ss[ini].dias[d]) todo.push({ id: r[0], lg: "lvbp", t: r[1], st: r[2], h: r[3], a: r[4], hr: r[5], ar: r[6], h5: null, a5: null }); if (todo.length) BB.g.lvbp = todo; };
  for (const ini of [act - 2, act - 1, act]) { try { Ss[ini] = JSON.parse(await redis(["GET", "beis:tsdb:" + ini]) || "null"); } catch (e) {} if (!Ss[ini]) Ss[ini] = { dias: {} }; }
  junta();
  for (const ini of [act, act - 1, act - 2]) {   // primero la temporada actual (octubre a principios de febrero)
    if (parar) break;
    const S = Ss[ini], k = "beis:tsdb:" + ini; let sinGuardar = 0;
    const guarda = async () => { if (sinGuardar) { try { await redis(["SET", k, JSON.stringify(S)]); } catch (e) {} sinGuardar = 0; junta(); } };
    for (let d = ini + "-10-01"; d <= (ini + 1) + "-02-10" && d <= bbSum(hoy, 2); d = bbSum(d, 1)) {
      const reciente = d >= bbSum(hoy, -2);
      if (S.dias[d] && !reciente) continue;
      if (pedidas >= 250) { parar = true; break; }   // tope por corrida; la siguiente (en 45 min) sigue
      try { S.dias[d] = (await bbTsdbDia(d)).map(g => [g.id, g.t, g.st, g.h, g.a, g.hr, g.ar]); pedidas++; sinGuardar++; }
      catch (e) { errs.push(d + ": " + e.message); parar = true; break; }
      if (sinGuardar >= 15) await guarda();
    }
    await guarda();
  }
  let falta = 0;
  for (const ini in Ss) for (let d = ini + "-10-01"; d <= (+ini + 1) + "-02-10" && d <= hoy; d = bbSum(d, 1)) if (!Ss[ini].dias[d]) falta++;
  BB.fuente.lvbp = "thesportsdb";
  BB.err.lvbp = errs.slice(0, 2).join(" · ") + (falta ? (errs.length ? " · " : "") + "faltan " + falta + " días por bajar" : "");
}
async function bbLvbp() {
  if (!BB_KEY) return bbLvbpTsdb();
  const L = await bbLvbpLiga(), hoy = hoyVE();
  const T = L.temps.slice().sort((a, b) => (a.ini < b.ini ? -1 : 1));
  const act = T.find(t => t.act) || T.filter(t => t.ini <= hoy).pop();
  const viejas = T.filter(t => act && t.ini < act.ini).slice(-3);
  let todo = [], errs = [];
  for (const t of viejas) {   // temporadas pasadas: se bajan una sola vez y quedan guardadas
    const k = "beis:g:lvbp:" + t.s; let g = null;
    try { g = JSON.parse(await redis(["GET", k]) || "null"); } catch (e) {}
    if (!g) { try { g = (await bbApi("/games?league=" + L.id + "&season=" + t.s)).map(bbDeApi).filter(x => x.st === "FT"); if (g.length) await redis(["SET", k, JSON.stringify(g)]); } catch (e) { errs.push(t.s + ": " + e.message); g = []; } }
    todo = todo.concat(g);
  }
  if (act) { try { todo = todo.concat((await bbApi("/games?league=" + L.id + "&season=" + act.s)).map(bbDeApi)); } catch (e) { errs.push(act.s + ": " + e.message); } }
  if (todo.length) BB.g.lvbp = todo;
  BB.fuente.lvbp = "api-baseball"; BB.err.lvbp = errs.join(" · ");
}
function bbDeEspn(ev, lg, np) {
  lg = lg || "mlb"; np = np || 5;
  const c = ev.competitions && ev.competitions[0]; if (!c) return null;
  const H = c.competitors.find(x => x.homeAway === "home"), A = c.competitors.find(x => x.homeAway === "away"); if (!H || !A) return null;
  const ty = ev.status && ev.status.type || {}, nm = String(ty.name || "");
  const st = ty.completed ? "FT" : /POSTPONED|CANCELED|SUSPENDED/.test(nm) ? "PST" : ty.state === "in" ? "LIVE" : "NS";
  const r5 = (x) => { const ls = x.linescores || []; if (ls.length < np) return null; let t = 0; for (let i = 0; i < np; i++) t += +((ls[i] && ls[i].value) || 0); return t; };
  return { id: "e" + ev.id, lg, t: ev.date, st, h: H.team.displayName, a: A.team.displayName,
    hr: st === "FT" ? +H.score : null, ar: st === "FT" ? +A.score : null, h5: st === "FT" ? r5(H) : null, a5: st === "FT" ? r5(A) : null, ty: ev.season && ev.season.type };
}
// ESPN: primero pide el rango de días; si ESPN no lo acepta (error 400), pide día por día.
// Un día sin juegos (fuera de temporada) a veces da 400: eso cuenta como "sin juegos", no como error.
async function bbEspnDia(d, dep) {
  try { const j = await grJson("https://site.api.espn.com/apis/site/v2/sports/" + dep + "/scoreboard?dates=" + d.replace(/-/g, "")); return j.events || []; }
  catch (e) { if (/http_40[04]/.test(e.message)) return []; throw e; }
}
async function bbEspn(desde, hasta, dep, lg, np) {
  dep = dep || "baseball/mlb"; lg = lg || "mlb"; np = np || 5;
  let ev = null;
  if (!BB.espnDia[dep]) {
    try { const j = await grJson("https://site.api.espn.com/apis/site/v2/sports/" + dep + "/scoreboard?limit=300&dates=" + desde.replace(/-/g, "") + "-" + hasta.replace(/-/g, "")); ev = j.events || []; }
    catch (e) { if (!/http_400/.test(e.message)) throw e; BB.espnDia[dep] = true; }
  }
  if (!ev) { ev = []; for (let d = desde; d <= hasta; d = bbSum(d, 1)) (await bbEspnDia(d, dep)).forEach(x => ev.push(x)); }
  return ev.map(x => bbDeEspn(x, lg, np)).filter(x => x && x.ty !== 1);   // sin pretemporada
}
function bbSum(f, n) { const d = new Date(f + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// 💾 2-dic-2026: los juegos de MLB/NHL/NBA ya no se guardan en Upstash (eran mucho peso y dejaban sin espacio a los códigos).
// Se guardan en un archivo del servidor; si Render se reinicia se vuelven a bajar de ESPN (gratis, sin clave).
const BB_DIR = require("path").join(require("os").tmpdir(), "bot-beis");
async function bbLeer(k) { try { return JSON.parse(await require("fs").promises.readFile(require("path").join(BB_DIR, k.replace(/[^a-z0-9_-]/gi, "_") + ".json"), "utf8")); } catch (e) { return null; } }
async function bbGuardar(k, v) { try { await require("fs").promises.mkdir(BB_DIR, { recursive: true }); await require("fs").promises.writeFile(require("path").join(BB_DIR, k.replace(/[^a-z0-9_-]/gi, "_") + ".json"), JSON.stringify(v)); } catch (e) {} }
async function bbMlb() {
  const hoy = hoyVE(), y = +hoy.slice(0, 4);
  let todo = [], errs = [];
  for (const yy of [y - 2, y - 1, y]) {   // cada temporada se baja por pedazos una sola vez (las pasadas quedan guardadas)
    const k = "beis:g:mlb:" + yy; let g = await bbLeer(k);
    const fin = yy + "-11-10", cerrada = hoy > fin;
    if (!g || (!cerrada && g.at && Date.now() - g.at > 20 * 3600000)) {
      if (yy === y && hoy < yy + "-03-15") { g = { at: Date.now(), g: [] }; }
      else {
        const lista = []; let ok = true;
        for (let d = yy + "-03-15"; d <= fin && d <= bbSum(hoy, 3); d = bbSum(d, 10)) {
          try { (await bbEspn(d, bbSum(d, 9))).filter(x => x.st === "FT").forEach(x => lista.push(x)); } catch (e) { ok = false; errs.push(yy + " " + d + ": " + e.message); break; }
        }
        g = { at: Date.now(), g: lista };
        if (ok && lista.length) await bbGuardar(k, g);
      }
    }
    todo = todo.concat(g.g || []);
  }
  try { const v = await bbEspn(bbSum(hoy, -2), bbSum(hoy, 3)); const ids = new Set(v.map(x => x.id)); todo = todo.filter(x => !ids.has(x.id)).concat(v); } catch (e) { errs.push("ventana: " + e.message); }
  BB.g.mlb = todo; BB.fuente.mlb = "espn"; BB.err.mlb = errs.join(" · ");
}
// 🏒 NHL y 🏀 NBA (ESPN, sin clave). Temporada de octubre a junio; las pasadas se guardan una vez en Redis.
// h5/a5 = tramo corto: hockey = goles en los 3 periodos (60 minutos); NBA = puntos del 1.er tiempo (2 cuartos).
async function bbEspnLiga(lg, dep, np, md0) {
  const hoy = hoyVE(), y = +hoy.slice(0, 4), mes = +hoy.slice(5, 7), act = mes >= 8 ? y : y - 1;
  let todo = [], errs = [];
  for (const ini of [act - 2, act - 1, act]) {
    const k = "beis:g:" + lg + ":" + ini; let g = await bbLeer(k);
    const fin = (ini + 1) + "-06-30", cerrada = hoy > fin;
    if (!g || (!cerrada && g.at && Date.now() - g.at > 20 * 3600000)) {
      const lista = []; let ok = true;
      for (let d = ini + "-" + md0; d <= fin && d <= bbSum(hoy, 3); d = bbSum(d, 10)) {
        try { (await bbEspn(d, bbSum(d, 9), dep, lg, np)).filter(x => x.st === "FT").forEach(x => lista.push(x)); } catch (e) { ok = false; errs.push(ini + " " + d + ": " + e.message); break; }
      }
      g = { at: Date.now(), g: lista };
      if (ok && lista.length) await bbGuardar(k, g);
      if (lista.length) { todo = todo.concat(lista); BB.g[lg] = todo.slice(); }
      continue;
    }
    todo = todo.concat(g.g || []);
  }
  try { const v = await bbEspn(bbSum(hoy, -2), bbSum(hoy, 3), dep, lg, np); const ids = new Set(v.map(x => x.id)); todo = todo.filter(x => !ids.has(x.id)).concat(v); } catch (e) { errs.push("ventana: " + e.message); }
  BB.g[lg] = todo; BB.fuente[lg] = "espn"; BB.err[lg] = errs.join(" · ");
}
const bbNhl = () => bbEspnLiga("nhl", "hockey/nhl", 3, "09-25");
const bbNba = () => bbEspnLiga("nba", "basketball/nba", 2, "10-01");
const bbNfl = () => bbEspnLiga("nfl", "football/nfl", 2, "09-01");   // 🏈 temporada de septiembre a febrero; tramo corto = 1.er tiempo (2 cuartos)
// --- Modelo: carreras con distribución binomial negativa (en béisbol las carreras varían más que los goles)
function bbNB(l, r) { const p = r / (r + l), out = []; let pr = Math.pow(p, r); for (let k = 0; k <= 30; k++) { out.push(pr); pr = pr * (k + r) / (k + 1) * (1 - p); } return out; }
// NBA: margen y total con curva normal (r = desviación del margen; el total varía ~1,45 veces más).
function bbFi(x) { const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2); return x >= 0 ? (1 + y) / 2 : (1 - y) / 2; }
function bbProbsN(lh, la, sd, f5m) {
  const m = lh - la, T = lh + la, sdt = sd * 1.45, pH = bbFi(m / sd);
  const lin = Math.round(T - 0.5) + 0.5, ov = 1 - bbFi((lin - T) / sdt);
  const am = Math.abs(m), rll = Math.max(1.5, Math.round(am - 0.5) + 0.5), pc = bbFi((am - rll) / sd);
  const mh = m * f5m, sh = sd * 0.72, f5h = 1 - bbFi((0.5 - mh) / sh), f5a = bbFi((-0.5 - mh) / sh);
  return { pH, lin, ov, rll, rlh: m >= 0 ? pc : 0, rla: m < 0 ? pc : 0, f5: [f5h, 1 - f5h - f5a, f5a] };
}
function bbProbs(lh, la, r, f5m, otm, tipo) {
  if (tipo === "norm") return bbProbsN(lh, la, r, f5m);
  f5m = f5m || 0.55; otm = otm == null ? 1 : otm;
  const H = bbNB(lh, r), A = bbNB(la, r); let ph = 0, pe = 0, pa = 0, rlh = 0, rla = 0;
  const lin = Math.round(lh + la - 0.5) + 0.5; let ov = 0;
  for (let i = 0; i <= 30; i++) for (let j = 0; j <= 30; j++) { const q = H[i] * A[j];
    if (i > j) ph += q; else if (i < j) pa += q; else pe += q;
    if (i - j >= 2) rlh += q; if (j - i >= 2) rla += q; if (i + j > lin) ov += q; }
  const w = 0.5 + (lh / (lh + la) - 0.5) * otm, pH = ph + pe * w;   // si empatan, en extra innings gana más el que anota más
  const H5 = bbNB(lh * f5m, r), A5 = bbNB(la * f5m, r); let f5h = 0, f5e = 0, f5a = 0;
  for (let i = 0; i <= 30; i++) for (let j = 0; j <= 30; j++) { const q = H5[i] * A5[j]; if (i > j) f5h += q; else if (i < j) f5a += q; else f5e += q; }
  return { pH, lin, ov, rll: 1.5, rlh, rla, f5: [f5h, f5e, f5a] };
}
function bbJugar(lista, lr, r, guardar, f5m, par) {
  par = par || {}; const otm = par.ot == null ? 1 : par.ot, hfm = par.hfm || 1;
  const G = lista.filter(x => x.st === "FT" && x.hr != null && x.ar != null).sort((a, b) => (a.t < b.t ? -1 : 1));
  const att = {}, def = {}, n = {}; let mu = G.length ? G.slice(0, 60).reduce((s, g) => s + g.hr + g.ar, 0) / (2 * Math.min(60, G.length)) : 4.5, hf = 0.04, prev = null, ll = 0, nl = 0;
  const S = { n: 0, w: 0, n60: 0, w60: 0, tot: 0, totOk: 0, rl: 0, rlOk: 0, f5: 0, f5Ok: 0 }, preds = {};
  for (const g of G) {
    const t = new Date(g.t).getTime();
    if (prev && t - prev > 60 * 86400000) { for (const k in att) { att[k] *= 0.6; def[k] *= 0.6; n[k] = Math.min(n[k], 15); } }   // temporada nueva: se acerca al promedio
    prev = t;
    const ah = att[g.h] || 0, aa = att[g.a] || 0, dh = def[g.h] || 0, da = def[g.a] || 0;
    const lh = mu * Math.exp(ah - da + hf), la = mu * Math.exp(aa - dh - hf);
    if ((n[g.h] || 0) >= 10 && (n[g.a] || 0) >= 10) {
      const P = bbProbs(lh, la, r, f5m, otm, par.tipo), hw = g.hr > g.ar ? 1 : 0;
      ll += -Math.log(Math.max(1e-6, hw ? P.pH : 1 - P.pH)); nl++;
      if (guardar) {
        const fav = P.pH >= 0.5, pf = fav ? P.pH : 1 - P.pH, okW = fav ? hw === 1 : hw === 0;
        S.n++; if (okW) S.w++; if (pf >= 0.6) { S.n60++; if (okW) S.w60++; }
        if (g.hr + g.ar !== P.lin) { S.tot++; if ((P.ov >= 0.5) === (g.hr + g.ar > P.lin)) S.totOk++; }
        const pc = fav ? P.rlh : P.rla, cub = fav ? g.hr - g.ar > P.rll : g.ar - g.hr > P.rll; S.rl++; if ((pc >= 0.5) === cub) S.rlOk++;
        if (g.h5 != null && g.a5 != null) { const f = P.f5, k = f[0] >= f[1] && f[0] >= f[2] ? 0 : f[2] >= f[1] ? 2 : 1, real = g.h5 > g.a5 ? 0 : g.h5 < g.a5 ? 2 : 1; S.f5++; if (k === real) S.f5Ok++; }
        preds[g.id] = { lh, la };
      }
    }
    const eh = (g.hr - lh) / (lh + 1), ea = (g.ar - la) / (la + 1);   // error sin sesgo (con log las carreras se subestimaban)
    att[g.h] = ah + lr * eh; def[g.a] = da - lr * eh; att[g.a] = aa + lr * ea; def[g.h] = dh - lr * ea;
    n[g.h] = (n[g.h] || 0) + 1; n[g.a] = (n[g.a] || 0) + 1;
    mu = mu * 0.99 + 0.01 * (g.hr + g.ar) / 2; hf = hf * 0.995 + 0.005 * hfm * Math.log((g.hr + 0.5) / (g.ar + 0.5));
  }
  return { ll: nl ? ll / nl : 9, S, preds, st: { att, def, n, mu, hf } };
}
function bbModelo(lg) {
  const L = BB.g[lg] || []; if (L.filter(x => x.st === "FT").length < 60) { BB.mod[lg] = null; return; }
  let best = null;
  for (const lr of ((BB_PAR[lg] || {}).lrs || [0.02, 0.035, 0.05])) for (const r of (BB_PAR[lg] || BB_PAR.mlb).rs) { const o = bbJugar(L, lr, r, false, (BB_PAR[lg] || BB_PAR.mlb).f5, BB_PAR[lg]); if (!best || o.ll < best.ll) best = { lr, r, ll: o.ll }; }
  const o = bbJugar(L, best.lr, best.r, true, (BB_PAR[lg] || BB_PAR.mlb).f5, BB_PAR[lg]);
  BB.mod[lg] = { lr: best.lr, r: best.r, prueba: o.S, preds: o.preds, st: o.st, n: L.length };
}
function bbPred(lg, g) {
  const M = BB.mod[lg]; if (!M) return null;
  const S = M.st, pre = M.preds[g.id];
  let lh, la;
  if (pre) { lh = pre.lh; la = pre.la; }
  else { if ((S.n[g.h] || 0) < 5 || (S.n[g.a] || 0) < 5) return null;
    lh = S.mu * Math.exp((S.att[g.h] || 0) - (S.def[g.a] || 0) + S.hf); la = S.mu * Math.exp((S.att[g.a] || 0) - (S.def[g.h] || 0) - S.hf); }
  const P = bbProbs(lh, la, M.r, (BB_PAR[lg] || BB_PAR.mlb).f5, (BB_PAR[lg] || {}).ot, (BB_PAR[lg] || {}).tipo), pc = x => Math.round(x * 100);
  const fav = P.pH >= 0.5;
  return { ph: pc(P.pH), pa: 100 - pc(P.pH), xh: Math.round(lh * 10) / 10, xa: Math.round(la * 10) / 10,
    tot: { l: P.lin, o: pc(P.ov) }, rl: { f: fav ? "h" : "a", p: pc(fav ? P.rlh : P.rla), l: P.rll }, f5: P.f5.map(pc) };
}
function bbAcierto(pr, g) {
  if (!pr || g.hr == null) return null;
  const w = (pr.ph >= 50) === (g.hr > g.ar), t = g.hr + g.ar === pr.tot.l ? null : (pr.tot.o >= 50) === (g.hr + g.ar > pr.tot.l);
  return { w, t };
}
async function bbCargar() {
  if (BB.ocupado) return; BB.ocupado = true;
  try {
    const modela = (lg) => { try { bbModelo(lg); } catch (e) { BB.err[lg] = (BB.err[lg] ? BB.err[lg] + " · " : "") + "modelo: " + e.message; } BB.at = Date.now(); BB.resp = {}; };
    // La LVBP (fuente gratis, lenta) corre aparte para no frenar a la MLB.
    const lv = bbLvbp().catch(e => { BB.err.lvbp = String(e.message || e); }).then(() => modela("lvbp"));
    try { await bbMlb(); } catch (e) { BB.err.mlb = String(e.message || e); }
    modela("mlb");
    try { await bbNhl(); } catch (e) { BB.err.nhl = String(e.message || e); }
    modela("nhl");
    try { await bbNba(); } catch (e) { BB.err.nba = String(e.message || e); }
    modela("nba");
    try { await bbNfl(); } catch (e) { BB.err.nfl = String(e.message || e); }
    modela("nfl"); if (BB.g.lvbp && BB.g.lvbp.length) modela("lvbp");
    BB.cargado = true;
    await lv;
  } finally { BB.ocupado = false; }
}
async function bbRespuesta(grupo) {
  const LG = BB_GRUPO[grupo || "beisbol"] || BB_GRUPO.beisbol;
  if (!BB.cargado) { const p = bbCargar().catch(() => {}); await Promise.race([p, new Promise(r => setTimeout(r, 25000))]);
    if (!BB.cargado) return { ok: true, preparando: true, ligas: {}, stats: {}, juegos: [] }; }
  else if (Date.now() - BB.at > 80 * 60000) bbCargar().catch(() => {});
  const ck = grupo || "beisbol"; if (!BB.resp || BB.resp.ok) BB.resp = {}; if (BB.resp[ck] && BB.resp[ck].at === BB.at) return BB.resp[ck];
  const hoy = hoyVE(), desde = bbSum(hoy, -2), hasta = bbSum(hoy, 3);
  const juegos = [], stats = {}, ligas = {};
  for (const lg of LG) {
    const M = BB.mod[lg], L = BB.g[lg] || [];
    ligas[lg] = { nombre: BB_LIGAS[lg], n: L.length, fuente: BB.fuente[lg] || "", err: BB.err[lg] || "", lista: !!M, prueba: M ? M.prueba : null };
    let n = 0, ok = 0, nt = 0, okt = 0;
    for (const g of L) { const d = bbDia(g.t); if (d < desde || d > hasta || g.st === "PST") continue;
      const pr = bbPred(lg, g), ac = g.st === "FT" ? bbAcierto(pr, g) : null;
      if (ac) { n++; if (ac.w) ok++; if (ac.t != null) { nt++; if (ac.t) okt++; } }
      juegos.push({ id: g.id, lg, t: g.t, st: g.st, h: g.h, a: g.a, res: g.st === "FT" ? [g.hr, g.ar] : null, pr, ac }); }
    stats[lg] = { n, ok, nt, okt };
  }
  juegos.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  if (!BB.resp || BB.resp.ok) BB.resp = {};
  BB.resp[ck] = { ok: true, at: BB.at, ligas, stats, juegos };
  return BB.resp[ck];
}

// ✈️ Aviator (1win): la extensión de Chrome manda las rondas que lee en pantalla y el panel las muestra. Variable en Render: AVIATOR_CLAVE
const AVI_CLAVE = process.env.AVIATOR_CLAVE || "", AVI_MAX = 10000, AVI_SOLAPE = 6;
const AVI = { v: [], c: [], s: 0, ult: 0, cargado: false, sucio: false };   // s = donde empieza la sesión actual (desde que se entró a jugar en 1win)
async function aviCargar() {
  if (AVI.cargado) return;
  try { const s = await redis(["GET", "avi:r"]); AVI.cargado = true;
    if (s && !AVI.v.length) { const j = JSON.parse(s); AVI.v = (j.v || []).map(Number).filter((x) => x >= 1); AVI.c = (j.c || []).map(Number); AVI.s = Math.max(0, +j.s || 0); AVI.ult = +j.ult || 0; } } catch (e) {}
}
function aviFusionar(snap) {   // snap = rondas leídas en pantalla, la más reciente primero
  snap = (Array.isArray(snap) ? snap : []).slice(0, 60).map(Number).filter((x) => x >= 1 && x <= 1e6).map((x) => Math.round(x * 100) / 100);
  if (snap.length < 8) return { nuevas: 0, n: 0 };
  const L = AVI.v;   // en orden: la última es la más reciente
  let nuevas = snap.slice(), hueco = false;
  if (L.length) {
    hueco = true;
    for (let s = 0; s < snap.length; s++) {
      const m = Math.min(L.length, snap.length - s);
      if (m < Math.min(AVI_SOLAPE, L.length)) break;
      let ok = true; for (let i = 0; i < m; i++) if (snap[s + i] !== L[L.length - 1 - i]) { ok = false; break; }
      if (ok) { nuevas = snap.slice(0, s); hueco = false; break; }
    }
  }
  if (!nuevas.length) return { nuevas: 0, n: snap.length };
  if (hueco && L.length) { AVI.c.push(L.length); if (AVI.c.length > 100) AVI.c.shift(); }
  for (let i = nuevas.length - 1; i >= 0; i--) L.push(nuevas[i]);
  if (L.length > AVI_MAX) { const q = L.length - AVI_MAX; L.splice(0, q); AVI.c = AVI.c.map((i) => i - q).filter((i) => i > 0); AVI.s = Math.max(0, AVI.s - q); }
  AVI.ult = Date.now(); AVI.sucio = true;
  return { nuevas: nuevas.length, hueco, n: snap.length };
}
async function aviGuardar(forzar) {
  if (!AVI.sucio && !forzar) return;
  AVI.sucio = false;
  try { await redis(["SET", "avi:r", JSON.stringify({ v: AVI.v, c: AVI.c, s: AVI.s, ult: AVI.ult })]); } catch (e) { AVI.sucio = true; }
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  try {
    if (req.method === "OPTIONS") return enviar(res, 204, "");
    if (u.pathname === "/" || u.pathname === "/salud") return enviar(res, 200, { ok: true, hoy: hoyVE(), loterias: Object.keys(FUENTES), codigos: !!(R_URL && R_TOK) });

    // Códigos de un solo dispositivo
    // ✈️ Aviator: leer (público) y recibir de la extensión (con clave)
    if (u.pathname === "/api/aviator" && req.method === "GET") {
      await aviCargar();
      const n = Math.min(300, Math.max(18, parseInt(u.searchParams.get("n"), 10) || 60));
      const ini = Math.max(AVI.s, AVI.v.length - n), corte = AVI.v.length - Math.max(AVI.s, AVI.c.length ? AVI.c[AVI.c.length - 1] : 0);   // solo se muestra desde que se entró a jugar; corte = rondas seguidas desde el último hueco de lectura
      return enviar(res, 200, { ok: true, v: AVI.v.slice(ini), ult: AVI.ult, ahora: Date.now(), total: AVI.v.length, corte, sesion: AVI.v.length - AVI.s });
    }
    if (u.pathname === "/api/aviator/ingresar" && req.method === "POST") {
      if (!AVI_CLAVE) return enviar(res, 503, { ok: false, motivo: "sin_clave" });
      const a = Buffer.from(String(req.headers["x-clave"] || "")), b = Buffer.from(AVI_CLAVE);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return enviar(res, 401, { ok: false, motivo: "clave" });
      const cuerpo = await leerCuerpo(req); await aviCargar();
      const r = aviFusionar(cuerpo.snap);
      if (cuerpo.nuevo === true && r.n >= 8) { AVI.s = Math.max(0, AVI.v.length - r.n); AVI.sucio = true; }   // la extensión avisa que se acaba de entrar al juego: el conteo del panel empieza aquí
      return enviar(res, 200, { ok: true, ...r, total: AVI.v.length, sesion: AVI.v.length - AVI.s });
    }
    if (u.pathname === "/api/salud") {   // revisión rápida: ¿responde Upstash (donde están los códigos)?
      const t0 = Date.now(); try { const r = await redis(["PING"]); return enviar(res, 200, { ok: true, upstash: r, ms: Date.now() - t0 }); }
      catch (e) { return enviar(res, 200, { ok: false, upstash: "falla", error: String(e.message || e).slice(0, 200), ms: Date.now() - t0 }); }
    }
    if (u.pathname === "/api/codigo" && req.method === "POST") {
      const b = await leerCuerpo(req);
      try { return enviar(res, 200, await usarCodigo(b)); }
      catch (e) { return enviar(res, 503, { ok: false, motivo: String(e.message) === "no_config" ? "no_config" : "error" }); }
    }
    if (u.pathname === "/api/referidos/grupo" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await refGrupo(b)); } catch (e) { return enviar(res, 200, { ok: false }); } }
    if (u.pathname === "/api/referidos/estado" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await refEstado(b)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error" }); } }
    if (u.pathname === "/api/regalo/estado") { try { return enviar(res, 200, await regaloEstado()); } catch (e) { return enviar(res, 503, { ok: false }); } }
    if (u.pathname === "/api/regalo" && req.method === "POST") {
      const b = await leerCuerpo(req), ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
      try { return enviar(res, 200, await abrirRegalo(b, ip)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error" }); }
    }
    if (u.pathname === "/api/demo" && req.method === "POST") {
      const b = await leerCuerpo(req);
      try { return enviar(res, 200, await usarDemo(b)); }
      catch (e) { return enviar(res, 503, { ok: false, motivo: String(e.message) === "no_config" ? "no_config" : "error" }); }
    }
    if (u.pathname === "/api/avisos/clave") { try { return enviar(res, 200, { ok: true, pub: (await vapid()).pub }); } catch (e) { return enviar(res, 503, { ok: false }); } }
    if (u.pathname === "/api/avisos/ultimos") { try { let ver = null, msg = null, trd = null; try { const v = await redis(["GET", "aviso:ver"]); if (v) ver = JSON.parse(v); const m = await redis(["GET", "aviso:msg"]); if (m) msg = JSON.parse(m); const t = await redis(["GET", "trd:ult"]); if (t) trd = JSON.parse(t); } catch (e) {} return enviar(res, 200, { ok: true, ultimos: await ultimos(), ver, msg, trd }); } catch (e) { return enviar(res, 503, { ok: false }); } }
    if (u.pathname === "/api/trading/sub" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await trdSuscribir(b)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error" }); } }
    if (u.pathname === "/api/trading/probar" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await trdProbar(b)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error" }); } }
    if (u.pathname === "/api/trading/historial") { try { const l = await redis(["LRANGE", "trd:hist", "0", "-1"]); const h = (l || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean).map((x) => Object.assign({ fecha: new Date(x.ts - 4 * 3600e3).toISOString().replace("T", " ").slice(0, 16) + " (Caracas)", señal: x.alza ? "COMPRA/dentro" : "VENTA/fuera" }, x)); return enviar(res, 200, { ok: true, total: h.length, historial: h }); } catch (e) { return enviar(res, 503, { ok: false }); } }
    if (u.pathname === "/api/trading/prueba") { try { const d = await TRD.diagnostico(); let sig = null; try { const s = await redis(["GET", "trd:sig"]); if (s) sig = JSON.parse(s); } catch (e) {} return enviar(res, 200, { ok: true, fuentes: d, algunaFunciona: d.some((x) => x.ok), señales: sig, ultimaRevision: TRD_ULT }); } catch (e) { return enviar(res, 503, { ok: false, error: String(e.message || e) }); } }
    if (u.pathname === "/api/avisos/sub" && req.method === "POST") {
      const b = await leerCuerpo(req);
      try { return enviar(res, 200, await suscribir(b)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error" }); }
    }
    if (u.pathname === "/api/tripletas") { const lot = u.searchParams.get("lot"); if (!["activo", "granjita"].includes(lot)) return enviar(res, 400, { ok: false, motivo: "loteria" });
      try { return enviar(res, 200, await tripletas(lot)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/juegos/puntaje" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await jgPuntaje(b)); } catch (e) { return enviar(res, 503, { ok: false, error: "No se pudo guardar" }); } }
    if (u.pathname === "/api/juegos/duelo/crear" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await duCrear(b)); } catch (e) { return enviar(res, 503, { ok: false, error: "No se pudo crear el reto" }); } }
    if (u.pathname === "/api/juegos/duelo/unirse" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await duUnirse(b)); } catch (e) { return enviar(res, 503, { ok: false, error: "No se pudo entrar al reto" }); } }
    if (u.pathname === "/api/juegos/duelo/jugada" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await duJugada(b)); } catch (e) { return enviar(res, 503, { ok: false, error: "No se pudo jugar" }); } }
    if (u.pathname === "/api/juegos/duelo/estado") { try { return enviar(res, 200, await duEstado(u.searchParams.get("cod"), u.searchParams.get("hash"))); } catch (e) { return enviar(res, 503, { ok: false, error: "error" }); } }
    if (u.pathname === "/api/juegos/ranking") { try { return enviar(res, 200, await jgRanking(u.searchParams.get("juego"), u.searchParams.get("periodo"), u.searchParams.get("hash"))); } catch (e) { return enviar(res, 503, { ok: false, error: "error" }); } }
    if (u.pathname === "/api/parejas") {
      const lot = u.searchParams.get("lot"); if (!FUENTES[lot]) return enviar(res, 400, { ok: false, motivo: "loteria" });
      try { return enviar(res, 200, await parejas(lot)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error" }); }
    }
    if (u.pathname === "/api/historial") {
      const lot = u.searchParams.get("lot");
      if (!FUENTES[lot]) return enviar(res, 400, { ok: false, motivo: "loteria" });
      const nd = Math.min(HIST_MAX, Math.max(1, parseInt(u.searchParams.get("dias"), 10) || HIST_DIAS));
      try { return enviar(res, 200, await historial(lot, nd)); } catch (e) { return enviar(res, 503, { ok: false, motivo: String(e.message) === "no_config" ? "no_config" : "error" }); }
    }
    if (u.pathname === "/api/chat") { try { const r = await chatLeer(Object.fromEntries(u.searchParams)); r.borrados = (CHAT.borrados || []).filter((x) => x.sala === r.sala).map((x) => x.id); return enviar(res, 200, r); } catch (e) { return enviar(res, 503, { ok: false }); } }
    if (u.pathname === "/api/chat/enviar" && req.method === "POST") { const b = await leerCuerpo(req); try { return enviar(res, 200, await chatEnviar(b)); } catch (e) { return enviar(res, 503, { ok: false, error: "No se pudo enviar, intenta otra vez" }); } }
    if (u.pathname === "/api/nfl") { try { return enviar(res, 200, await bbRespuesta("nfl")); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/nba") { try { return enviar(res, 200, await bbRespuesta("nba")); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/hockey") { try { return enviar(res, 200, await bbRespuesta("hockey")); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/beisbol") { try { return enviar(res, 200, await bbRespuesta()); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/triples-extra") { try { return enviar(res, 200, await tpExtraRespuesta(u.searchParams)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/chance") { try { return enviar(res, 200, await tzRespuesta("chance")); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/tachira") { try { return enviar(res, 200, await tzRespuesta("tachira")); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/zulia") { try { return enviar(res, 200, await tzRespuesta()); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/triples") { try { return enviar(res, 200, await tpRespuesta(u.searchParams)); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/copas") { try { return enviar(res, 200, await cpRespuesta()); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error", error: String(e.message || e) }); } }
    if (u.pathname === "/api/deportes/historial") { try { const lg = u.searchParams.get("lg") || "nhl"; if (!BB.g[lg]) return enviar(res, 400, { ok: false, error: "liga: lvbp, mlb, nhl, nba o nfl" }); if (!BB.cargado) { const p = bbCargar().catch(() => {}); await Promise.race([p, new Promise(r => setTimeout(r, 25000))]); } const L = (BB.g[lg] || []).filter(g => g.st === "FT"); const M = BB.mod[lg]; return enviar(res, 200, { ok: true, lg, total: L.length, juegos: L, modelo: M ? { lr: M.lr, r: M.r, prueba: M.prueba } : null, err: BB.err[lg] || "" }); } catch (e) { return enviar(res, 503, { ok: false, error: String(e.message || e) }); } }   // 18-dic: historial de béisbol/hockey/NBA/NFL para revisar los modelos
    if (u.pathname === "/api/tiempos") {   // 18-dic: qué página publicó primero cada sorteo (adelanto_seg > 0 = el respaldo lo vio antes que lotoven)
      const dia = u.searchParams.get("dia") || hoyVE(), filas = [];
      for (const [k, o] of RELOJ) { const [lot, d, hora] = k.split("|"); if (d !== dia) continue; const lv = o.lotoven || null;
        filas.push({ lot, hora, lotoven: lv ? hmsVE(lv) : null, otras: Object.entries(o).filter(([f]) => f !== "lotoven").map(([f, t]) => ({ fuente: f, vio: hmsVE(t), adelanto_seg: lv ? Math.round((lv - t) / 1000) : null })) }); }
      filas.sort((a, b) => (a.lot + a.hora < b.lot + b.hora ? -1 : 1));
      const ad = filas.flatMap((f) => f.otras.map((o) => o.adelanto_seg)).filter((x) => x != null);
      const porLot = {}; for (const f of filas) { const x = porLot[f.lot] = porLot[f.lot] || { sorteos: 0, con_respaldo: 0, adelantos: [] }; x.sorteos++; for (const o of f.otras) if (o.adelanto_seg != null) { x.con_respaldo++; x.adelantos.push(o.adelanto_seg); } }
      for (const l in porLot) { const a = porLot[l].adelantos; porLot[l] = { sorteos: porLot[l].sorteos, con_respaldo: porLot[l].con_respaldo, promedio_adelanto_seg: a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null }; }
      return enviar(res, 200, { ok: true, dia, desde_reinicio: true, resumen: { sorteos: filas.length, comparables: ad.length, promedio_adelanto_seg: ad.length ? Math.round(ad.reduce((x, y) => x + y, 0) / ad.length) : null, por_loteria: porLot }, filas });
    }
    if (u.pathname === "/api/futbol/historial") { try { await futCargar(); const T = id => FUT.teams[id] || FUT.full[id] || String(id); const partidos = [...FUT.matches.values()].filter(m => m.st === "FINISHED" && m.hg != null).map(m => ({ f: m.d, liga: m.c, local: T(m.h), visita: T(m.a), gl: m.hg, gv: m.ag })).sort((x, y) => (x.f < y.f ? -1 : 1)); return enviar(res, 200, { ok: true, total: partidos.length, partidos, pronosticos: FUT.preds }); } catch (e) { return enviar(res, 503, { ok: false, error: String(e.message || e) }); } }   // 18-dic: historial de fútbol para revisar el modelo
    if (u.pathname === "/api/futbol") { try { return enviar(res, 200, await futRespuesta()); } catch (e) { return enviar(res, 503, { ok: false, motivo: "error" }); } }
    if (u.pathname === "/api/mem") {   // 25-dic: mide cuánta memoria usa cada parte (solo lectura, no cambia nada)
      const mb = (n) => +(n / 1048576).toFixed(1), pesoMap = (m) => { let t = 0; try { m.forEach((v) => { t += JSON.stringify(v).length * 2; }); } catch (_) {} return mb(t); };
      const mu = process.memoryUsage(); let hraw = 0; try { HRAW.forEach((v) => { (v.vals || []).forEach((x) => { hraw += x ? String(x).length * 2 : 0; }); }); } catch (_) {}
      const fs = require("fs"); let proc = {}, hijos = [], mapas = [];   // 26-dic: detalle de memoria nativa (solo lectura, solo en Linux)
      try { const t = fs.readFileSync("/proc/self/status", "utf8"); for (const k of ["VmRSS", "RssAnon", "RssFile", "RssShmem", "VmHWM"]) { const m = t.match(new RegExp("^" + k + ":\\s+(\\d+) kB", "m")); if (m) proc[k + "_MB"] = +(m[1] / 1024).toFixed(1); } } catch (_) {}
      try { for (const d of fs.readdirSync("/proc")) { if (!/^\d+$/.test(d) || +d === process.pid) continue; try { const t = fs.readFileSync("/proc/" + d + "/status", "utf8"), nm = (t.match(/^Name:\s+(.+)$/m) || [])[1], rs = (t.match(/^VmRSS:\s+(\d+) kB/m) || [])[1]; if (rs && +rs > 5000) hijos.push({ pid: +d, nombre: nm, MB: +(rs / 1024).toFixed(1) }); } catch (_) {} } } catch (_) {}
      if (u.searchParams.get("mapas")) { try { const t = fs.readFileSync("/proc/self/smaps", "utf8").split("\n"); let cur = ""; const acc = {}; for (const ln of t) { if (/^[0-9a-f]+-[0-9a-f]+ /.test(ln)) cur = ln.split(/\s+/).slice(1, 6).join(" ").slice(0, 80) + " " + ln.split(" ")[0].length; else { const m = ln.match(/^Rss:\s+(\d+) kB/); if (m && cur) acc[cur] = (acc[cur] || 0) + +m[1]; } } mapas = Object.entries(acc).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => ({ mapa: k, MB: +(v / 1024).toFixed(1) })); } catch (_) {} }
      return enviar(res, 200, { ok: true, proceso: proc, otrosProcesos: hijos, mapas, historia: MEMH, totalMB: mb(mu.rss), heapUsadoMB: mb(mu.heapUsed), heapTotalMB: mb(mu.heapTotal), externoMB: mb(mu.external), buffersMB: mb(mu.arrayBuffers || 0),
        cachesMB: { HISTCACHE: pesoMap(HISTCACHE), HRAW: mb(hraw), VALID_MEM: pesoMap(VALID_MEM), ADIA_MEM: pesoMap(ADIA_MEM), GD_MEM: pesoMap(GD_MEM), ULT_MEM: pesoMap(ULT_MEM), M2_res: mb(JSON.stringify(M2.res).length * 2) },
        entradas: { HISTCACHE: HISTCACHE.size, HRAW: HRAW.size }, nota: "totalMB es lo que cuenta Render (límite 512). Medido en este momento." });
    }
    if (u.pathname === "/api/redis/uso") return enviar(res, 200, { ok: true, desde: new Date(RUSO.desde).toISOString(), total: RUSO.total, top: Object.entries(RUSO.tipos).sort((x, y) => y[1] - x[1]).slice(0, 30), porHora: RUSO.horas, nota: "Comandos que este servidor hizo a Upstash desde que arrancó. Horas en hora de Venezuela." });
    if (u.pathname === "/api/modelo2/estado") return enviar(res, 200, { ok: true, corriendo: M2.corriendo, paso: M2.paso, cola: M2.cola, error: M2.error || "", listas: Object.keys(M2.res), apagado: process.env.M2_OFF === "1" });
    if (u.pathname === "/api/modelo2") { try { return enviar(res, 200, await m2Respuesta(u.searchParams.get("lot"))); } catch (e) { return enviar(res, 503, { ok: false, error: String(e.message || e) }); } }
    if (u.pathname === "/api/modelo") { try { const m = await mlCargar(); return enviar(res, 200, m ? { ok: true, ...m } : { ok: false, motivo: "sin_modelo" }); } catch (e) { return enviar(res, 503, { ok: false }); } }
    // ⭐ Animal del día fijo para todos los aparatos: el primero que lo calcula lo guarda (SET NX) y los demás leen ese mismo
    if (u.pathname === "/api/adia") {
      try {
        const LOTS_OK = ["activo", "granjita", "inter", "ruleta", "guacharo", "chaima", "selva", "monje", "guacharito", "granjamil"];
        const post = req.method === "POST"; const b = post ? await leerCuerpo(req) : {};
        const lot = String(post ? b.lot : u.searchParams.get("lot") || ""), d = String(post ? b.d : u.searchParams.get("d") || "");
        if (!LOTS_OK.includes(lot) || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return enviar(res, 400, { ok: false, motivo: "datos" });
        const hoyC = new Date().toLocaleDateString("en-CA", { timeZone: ZONA }), dif = Math.abs(Date.parse(d + "T12:00:00Z") - Date.parse(hoyC + "T12:00:00Z")) / 86400000;
        if (!(dif <= 1)) return enviar(res, 400, { ok: false, motivo: "fecha" });
        const key = "adia:" + lot + ":" + d;
        if (post) { const n = String(b.n == null ? "" : b.n); if (!/^\d{1,3}$/.test(n)) return enviar(res, 400, { ok: false, motivo: "animal" }); await redis(["SET", key, n, "NX", "EX", "172800"]);
          const x = String(b.x == null ? "" : b.x); if (/^\d{1,3}-\d{1,3}$/.test(x)) await redis(["SET", "adia3:" + lot + ":" + d, x, "NX", "EX", "172800"]); // 17-dic: los 2 animales extra del día (3 animales del día)
          const tt = String(b.t == null ? "" : b.t); if (/^\d{1,3}-\d{1,3}-\d{1,3}$/.test(tt)) await redis(["SET", "adia6:" + lot + ":" + d, tt, "NX", "EX", "172800"]); } // 21-dic: favoritos 4, 5 y 6 (2ª tripleta del día)
        const mc = ADIA_MEM.get(key); if (mc && mc.n && mc.x && mc.t) return enviar(res, 200, { ok: true, n: mc.n, x: mc.x, t: mc.t });   // 24-dic: una vez guardados no cambian (SET NX): se sirven de memoria
        const [v, vx, vt] = await redis(["MGET", key, "adia3:" + lot + ":" + d, "adia6:" + lot + ":" + d]); ADIA_MEM.set(key, { n: v, x: vx, t: vt }); if (ADIA_MEM.size > 400) ADIA_MEM.clear(); return enviar(res, 200, { ok: true, n: v || null, x: vx || null, t: vt || null });
      } catch (e) { return enviar(res, 503, { ok: false, motivo: String(e.message) === "no_config" ? "no_config" : "error" }); }
    }
    if (u.pathname === "/api/modelob/estado") { const b = await mlbCargar().catch(() => null), A = await mlCargar().catch(() => null); return enviar(res, 200, { ok: true, corriendo: MLB.corriendo, paso: MLB.paso, error: MLB.error || "", intentos: MLB.intentos || 0, ultimo: MLB.ultimo || null, modeloA: A ? Object.keys(A.modelos || {}) : null, fechaA: A ? A.fecha : null, modeloB: b ? Object.keys(b.modelos || {}) : null, fechaB: b ? b.fecha : null }); }
    if (u.pathname === "/api/modelob") { try { const b = await mlbCargar(); return enviar(res, 200, b ? { ok: true, fecha: b.fecha, t: b.t, modelos: b.modelos } : { ok: false, motivo: "sin_modelo" }); } catch (e) { return enviar(res, 503, { ok: false }); } }
    if (u.pathname === "/api/modelo/prueba") { try { const m = await mlbMarcador(); return u.searchParams.get("ver") ? enviar(res, 200, mlbHtml(m), "text/html; charset=utf-8") : enviar(res, 200, m); } catch (e) { return enviar(res, 503, { ok: false, error: String(e.message || e) }); } }
    if (u.pathname === "/api/modelo/estado") { const m = await mlCargar().catch(() => null); return enviar(res, 200, { ok: true, corriendo: ML.corriendo, paso: ML.paso, error: ML.error, fecha: m ? m.fecha : null, metricas: m ? m.metricas : null, descartados: m ? m.descartados : null }); }
    if (u.pathname === "/api/historial/estado") return enviar(res, 200, { ok: true, corriendo: HIST.corriendo, hechos: HIST.hechos, faltan: HIST.faltan, errores: HIST.errores, ultimo: HIST.ultimo });
    if (u.pathname === "/admin") return enviar(res, 200, ADMIN_HTML, "text/html; charset=utf-8");
    if (u.pathname.startsWith("/admin/api/")) {
      if (!CLAVE || req.headers["x-clave"] !== CLAVE) return enviar(res, 401, { error: "Clave incorrecta" });
      if (u.pathname === "/admin/api/modelo-entrenar" && req.method === "POST") { mlReentrenar(true); return enviar(res, 200, { ok: true, mensaje: "Entrenando; mira /api/modelo/estado" }); }
      if (u.pathname === "/admin/api/lista") return enviar(res, 200, await listaCodigos());
      if (u.pathname === "/admin/api/generar" && req.method === "POST") { const b = await leerCuerpo(req); return enviar(res, 200, { ok: true, codigos: await generarCodigos(b.n, b.dias), dias: DIAS_OK.includes(+b.dias) ? +b.dias : DIAS }); }
      if (u.pathname === "/admin/api/avisar-mensaje" && req.method === "POST") { const b = await leerCuerpo(req); return enviar(res, 200, await avisarMensaje(b)); }
      if (u.pathname === "/admin/api/chat-lista") return enviar(res, 200, await chatAdminLista());
      if (u.pathname === "/admin/api/chat-enviar" && req.method === "POST") { const b = await leerCuerpo(req); return enviar(res, 200, await chatAdminEnviar(b)); }
      if (u.pathname === "/admin/api/chat-borrar" && req.method === "POST") { const b = await leerCuerpo(req); return enviar(res, 200, await chatAdminBorrar(b)); }
      if (u.pathname === "/admin/api/chat-mudo" && req.method === "POST") { const b = await leerCuerpo(req); return enviar(res, 200, await chatAdminMudo(b)); }
      if (u.pathname === "/admin/api/avisar-version" && req.method === "POST") { return enviar(res, 200, await avisarVersion()); }
      if (u.pathname === "/admin/api/regalar" && req.method === "POST") { const b = await leerCuerpo(req); return enviar(res, 200, await regalarDias(b)); }
      if (u.pathname === "/admin/api/referidos") return enviar(res, 200, await refAdminLista());
      if (u.pathname === "/admin/api/referidos-dar" && req.method === "POST") { const b = await leerCuerpo(req); return enviar(res, 200, await refAdminDar(b)); }
      if (u.pathname === "/admin/api/agregar" && req.method === "POST") { const b = await leerCuerpo(req); return enviar(res, 200, await agregarALista(b.texto)); }
      if (u.pathname === "/admin/api/liberar" && req.method === "POST") {
        const b = await leerCuerpo(req), key = "cod:" + String(b.hash || "");
        const v = await redis(["GET", key]); if (!v) return enviar(res, 404, { error: "No existe" });
        const rec = JSON.parse(v); rec.dev = null; await redis(["SET", key, JSON.stringify(rec)]);
        return enviar(res, 200, { ok: true });
      }
      if (u.pathname === "/admin/api/eliminar" && req.method === "POST") {
        const b = await leerCuerpo(req); let hash = String(b.hash || ""), codigo = "";
        if (!hash && b.codigo) { codigo = normCodeS(b.codigo); hash = cyrb53S(codigo); }
        if (!(await existeCodigo(hash))) return enviar(res, 404, { error: "Ese código no existe" });
        if (!codigo) { const v = await redis(["GET", "cod:" + hash]); if (v) codigo = JSON.parse(v).codigo || ""; }
        if (!codigo) { const g = await redis(["GET", "gen:" + hash]); if (g) codigo = JSON.parse(g).codigo || ""; }
        await redis(["SET", "anu:" + hash, JSON.stringify({ t: Date.now(), codigo })]); VALID_MEM.clear();
        return enviar(res, 200, { ok: true });
      }
      if (u.pathname === "/admin/api/restaurar" && req.method === "POST") {
        const b = await leerCuerpo(req); await redis(["DEL", "anu:" + String(b.hash || "")]); VALID_MEM.clear();
        return enviar(res, 200, { ok: true });
      }
    }

    // /api/todo?lot=activo  -> estadísticas y resultados juntos
    if (u.pathname === "/api/todo") {
      const lot = u.searchParams.get("lot") || "activo";
      const [e, r] = await Promise.allSettled([datos(lot, "estadisticas"), datos(lot, "resultados")]);
      return enviar(res, 200, {
        lot, hoy: hoyVE(),
        estadisticas: e.status === "fulfilled" ? e.value : { activo: false, error: String(e.reason && e.reason.message || e.reason) },
        resultados: r.status === "fulfilled" ? r.value : { activo: false, error: String(r.reason && r.reason.message || r.reason) },
      });
    }

    // /api/mega/diagnostico y /api/granjamil/diagnostico -> qué ve el servidor en cada página (19/20-dic)
    { const md = u.pathname.match(/^\/api\/(mega|granjamil)\/diagnostico$/);
    if (md) {
      const lot = md[1], out = { ok: true, lot, hoy: hoyVE(), hora: horaVE(), fuentes: [] };
      if (lot === "mega") { try { const p = await datosLotoven("mega", "resultados"); out.lotoven = { total: p.total, ultima: p.datos && p.datos.length ? p.datos[p.datos.length - 1].hora : null, mensaje: p.mensaje || null }; out.atrasado = atrasado(p); } catch (e) { out.lotoven = { error: String(e.message || e) }; } }
      for (const f of MEGA_ALT) {
        const o = { fuente: f.fuente };
        try { const html = await leer(f.url, true, true), tx = aTexto(html); o.bytes = html.length; o.otroDia = esDeOtroDia(tx.split("\n").slice(0, 400).join(" ")); const sec = seccionDe(html, lot); o.seccion = sec ? sec.length : 0; if (sec) { const r = resultadosDeHtml(sec, lot, f.fuente); o.total = r.total; o.mensaje = r.mensaje || null; o.horas = (r.datos || []).map((x) => x.hora + "=" + x.num).join(" "); if (!r.total) o.muestra = sec.replace(/\s+/g, " ").slice(0, 700); } }
        catch (e) { o.error = String(e.message || e); }
        out.fuentes.push(o);
      }
      try { const d = await datos(lot, "resultados"); out.final = { fuente: d.fuente || "lotoven", total: d.total }; } catch (e) { out.final = { error: String(e.message || e) }; }
      return enviar(res, 200, out);
    } }


    // /prueba -> página para revisar qué está leyendo el servidor
    if (u.pathname === "/prueba") {
      let html = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;background:#0b1020;color:#e8f1ff;padding:14px"><h2>Prueba del servidor · ${hoyVE()}</h2>`;
      for (const lot of Object.keys(FUENTES)) {
        html += `<h3 style="color:#2ef2ff">${FUENTES[lot].nombre}</h3>`;
        for (const que of ["estadisticas", "resultados", "respaldo 1 (elgrandatero)", "respaldo 2 (loteriadehoy)"]) {
          try {
            const d = que.startsWith("respaldo 1") ? await respaldoGD(lot) : que.startsWith("respaldo 2") ? await respaldoLDH(lot) : await datosLotoven(lot, que);
            if (!d.activo) { html += `<p>${que}: <i>sin enlace</i></p>`; continue; }
            const muestra = que === "estadisticas"
              ? Object.entries(d.datos).slice(0, 6).map(([n, v]) => `${n} ${v.nombre} · ${v.fecha}`).join("<br>")
              : d.datos.map(x => `${x.hora} → ${x.num} ${x.nombre}`).join("<br>");
            html += `<p><b>${que === "resultados" ? "resultados (lotoven)" : que}</b>: ${d.total} encontrados ${d.total ? "✅" : "⚠️"}${d.mensaje ? " · " + d.mensaje : ""}<br><small>${muestra || "nada"}</small></p>`;
          } catch (e) { html += `<p><b>${que}</b>: ❌ ${String(e.message || e)}</p>`; }
        }
      }
      return enviar(res, 200, html + "</body>", "text/html; charset=utf-8");
    }
    enviar(res, 404, { error: "No encontrado" });
  } catch (e) {
    enviar(res, 500, { error: String(e.message || e) });
  }
});

const PORT = process.env.PORT || 10000;
if (require.main === module) {
  server.listen(PORT, () => console.log("Servidor de resultados listo en el puerto " + PORT));
  setTimeout(vigilar, 20000); setInterval(vigilar, 60000);   // 18-dic: cada 1 minuto (antes 2)
  setTimeout(() => trdVigilar().catch(() => {}), 40000); setInterval(() => trdVigilar().catch(() => {}), 10 * 60000);   // 📈 Trading
  setInterval(() => aviGuardar().catch(() => {}), 3 * 60000); process.once("SIGTERM", () => { aviGuardar(true).finally(() => process.exit(0)); });   // ✈️ Aviator
  setInterval(() => { const hh = +horaVE().split(":")[0]; if (hh >= 9 && hh <= 20) { if (hh >= 12) tzActualizar("zulia").catch(() => {}); tzActualizar("chance").catch(() => {}); } }, 15 * 60000);   // 🎟️ Triple Zulia y Táchira
  setTimeout(() => mlbCiclo().catch((e) => { MLB.error = "ciclo: " + String(e && e.message || e); }), 5 * 60000); setInterval(() => mlbCiclo().catch(() => {}), 10 * 60000);   // 🧪 Modelo B (modo prueba)
  setTimeout(() => mlReentrenar(false).catch(() => {}), 10 * 60000); setInterval(() => mlReentrenar(false).catch(() => {}), 12 * 3600000);   // 🧠 reentrena cada 30 días
  setTimeout(() => m2Revisar().catch(() => {}), 100000); setInterval(() => m2Revisar().catch(() => {}), 4 * 60000);   // 🧪 Modelo nuevo (en prueba)
  setTimeout(completarHistorial, 60000); setInterval(completarHistorial, 6 * 3600000);
  setTimeout(() => bbCargar().catch(() => {}), 120000); setInterval(() => bbCargar().catch(() => {}), 90 * 60000);
  // limpia de Upstash los juegos viejos de MLB/NHL/NBA (ahora van en archivo): libera espacio para los códigos
  setTimeout(async () => { try { const y = +hoyVE().slice(0, 4); const ks = []; for (let a = y - 3; a <= y; a++) ks.push("beis:g:mlb:" + a, "beis:g:nhl:" + a, "beis:g:nba:" + a); await redis(["DEL", ...ks]); } catch (e) {} }, 30000);
  if (FD_KEY) { setTimeout(() => futTalVez().catch(() => {}), 90000); setInterval(() => futTalVez().catch(() => {}), 3 * 3600000); }
}

module.exports = { aviFusionar, AVI, tripletas, tzRespuesta, tzListas, tpParse, tpPrueba, trCargar, trNom, TR, FUT, COPA, COPAS, cpMapear, cpPrueba, cpPartido, cpEspn, cpRespuesta, futModelo, futPred, futAcierto, BB, bbNhl, bbNba, BB_PAR, bbDeTsdb, bbModelo, bbCargar, bbRespuesta, bbProbs, bbJugar, bbDeApi, bbDeEspn, FX, fxParse, fxMapear, fxExtra, datos, datosRespaldo, respaldoGD, respaldoLDH, datosLotoven, atrasado, futRespuesta, futModelo, futPred, futVentana, futTemporadas, FUT, futAcierto, bajarDia, historial, completarHistorial, HIST, parseEstadisticas, parseResultados, aTexto, hoyVE, horaVE, vigilar, empujar, suscribir, ultimos, enviarAvisos };
