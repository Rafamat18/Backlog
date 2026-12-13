// Prezzi in euro (Italia) per l'app, salvati come file statici in prices/.
// - Steam: API pubblica appdetails con cc=it (prezzi italiani in euro), per tutti i giochi con ID Steam su Wikidata
// - GOG: catalogo pubblico con countryCode=IT e currencyCode=EUR
// - GG.deals (facoltativo): prezzo minimo ufficiale e dei keyshop, se il segreto GGDEALS_KEY è impostato
import fs from 'node:fs';

const UA = 'backlog-app-prices/1.0 (+https://github.com/Rafamat18/Backlog)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const tkey = s => fold(s).replace(/^the /, '');
const tshard = k => (k.slice(0, 2) + '__').slice(0, 2).replace(/[^a-z0-9]/g, '_');
const idShard = id => String(id % 100).padStart(2, '0');
const cents = v => v == null || v === '' ? null : Math.round(parseFloat(String(v).replace(',', '.')) * 100);

async function getJSON(url, opts = {}, tries = 5) {
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) } });
      if (r.status === 429 || r.status >= 500) { const ra = +r.headers.get('retry-after') || 0; await sleep(ra ? ra * 1000 + 500 : 15000 * (t + 1)); continue; }
      if (!r.ok) return { _status: r.status, _body: (await r.text()).slice(0, 200) };
      return await r.json();
    } catch (e) { await sleep(5000 * (t + 1)); }
  }
  return null;
}
function writeShards(dir, map) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [sk, obj] of Object.entries(map)) fs.writeFileSync(`${dir}/${sk}.json`, JSON.stringify(obj));
}

// ---------- ID Steam da Wikidata ----------
async function steamIds() {
  // con il numero di Wikipedia che parlano del gioco, per dare la precedenza ai più conosciuti
  const q = `SELECT ?s (MAX(?n) AS ?pop) WHERE { ?i wdt:P1733 ?s . OPTIONAL { ?i wikibase:sitelinks ?n } } GROUP BY ?s`;
  const d = await getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } });
  const rows = (d?.results?.bindings || []).map(b => [+b.s.value, +(b.pop?.value || 0)]).filter(([n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const ids = [...new Set(rows.map(r => r[0]))];
  console.log('ID Steam da Wikidata:', ids.length);
  return ids;
}

// ---------- Steam (Italia, euro) ----------
async function steamPrices(ids) {
  const out = {}; let n = 0, calls = 0;
  const run = async batch => {
    const url = `https://store.steampowered.com/api/appdetails?appids=${batch.join(',')}&cc=it&l=italian&filters=price_overview`;
    const d = await getJSON(url); calls++;
    if (!d || d._status) {
      if (batch.length > 10) { const h = batch.length >> 1; await run(batch.slice(0, h)); await sleep(1500); await run(batch.slice(h)); }
      return;
    }
    for (const [id, v] of Object.entries(d)) {
      const p = v?.success && v.data && !Array.isArray(v.data) ? v.data.price_overview : null;
      if (!p || p.currency !== 'EUR') continue;
      (out[idShard(+id)] ||= {})[id] = [p.final, p.initial, p.discount_percent || 0];
      n++;
    }
  };
  const done = [];
  for (let i = 0; i < ids.length; i += 100) {
    if (typeof DEADLINE !== 'undefined' && Date.now() > DEADLINE) { console.log('Steam: tempo finito, mi fermo a', i); break; }
    await run(ids.slice(i, i + 100)); done.push(...ids.slice(i, i + 100));
    await sleep(1600);
    if (i % 5000 === 0) console.log('Steam', i, '/', ids.length, '→', n);
  }
  console.log('Steam: prezzi', n, 'chiamate', calls);
  return { map: out, n, done };
}

// ---------- GOG (Italia, euro) ----------
async function gogPrices() {
  const out = {}; let n = 0;
  for (let page = 1; page <= 400; page++) {
    const d = await getJSON(`https://catalog.gog.com/v1/catalog?limit=48&page=${page}&countryCode=IT&locale=it-IT&currencyCode=EUR`);
    const list = d?.products || [];
    if (page === 1) console.log('GOG esempio:', d?._status || '', d?._body || '', JSON.stringify(list[0] || d).slice(0, 1500));
    if (!list.length) break;
    for (const p of list) {
      const pr = p.price || {};
      const fin = cents(pr.finalMoney?.amount ?? pr.final?.replace(/[^\d.,]/g, ''));
      const base = cents(pr.baseMoney?.amount ?? pr.base?.replace(/[^\d.,]/g, ''));
      if (fin == null || (pr.finalMoney?.currency && pr.finalMoney.currency !== 'EUR')) continue;
      const k = tkey(p.title); if (!k) continue;
      const disc = Math.abs(parseInt(String(pr.discount || '').replace(/[^\d-]/g, '')) || 0);
      (out[tshard(k)] ||= {})[k] = [fin, base ?? fin, disc, p.slug || ''];
      n++;
    }
    if (page >= (d.pages || 0)) break;
    await sleep(400);
  }
  console.log('GOG: prezzi', n);
  return { map: out, n };
}

// ---------- GG.deals (facoltativo: negozi ufficiali + keyshop, Italia) ----------
async function ggPrices(ids, key) {
  const out = {}; let n = 0, doneN = 0;
  for (let i = 0; i < ids.length; i += 100, doneN = i) {
    if (Date.now() > T0 + 70 * 60e3) { console.log('GG.deals: tempo finito, mi fermo a', i); break; }
    const d = await getJSON(`https://api.gg.deals/v1/prices/by-steam-app-id/?ids=${ids.slice(i, i + 100).join(',')}&key=${encodeURIComponent(key)}&region=it`);
    if (d?._status) { console.log('GG.deals errore', d._status, d._body); if (d._status === 400 || d._status === 401 || d._status === 403) break; }
    for (const [id, r] of Object.entries(d?.data || {})) {
      if (!r?.prices) continue;
      const p = r.prices;
      if (p.currency && p.currency !== 'EUR') continue;
      (out[idShard(+id)] ||= {})[id] = [cents(p.currentRetail), cents(p.currentKeyshops), cents(p.historicalRetail), cents(p.historicalKeyshops), r.url || ''];
      n++;
    }
    await sleep(1100);
  }
  console.log('GG.deals: prezzi', n);
  return { map: out, n, done: Math.min(ids.length, doneN) };
}

// Ordine pensato per finire sempre in tempo: prima GG.deals (keyshop), poi GOG, poi Steam a rotazione
// (ogni notte un terzo dei giochi; gli altri tengono il prezzo della notte prima), con un tetto di tempo.
const T0 = Date.now(), DEADLINE = T0 + 150 * 60e3;
const ids = await steamIds();
const meta = { updated: new Date().toISOString(), region: 'IT', currency: 'EUR' };
const readShards = dir => { const o = {}; if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) o[f.slice(0, -5)] = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')); return o; };
const oldSteam = readShards('prices/steam');
const priced = new Set(Object.values(oldSteam).flatMap(o => Object.keys(o).map(Number)));
const oldMeta = fs.existsSync('prices/meta.json') ? JSON.parse(fs.readFileSync('prices/meta.json', 'utf8')) : {};
if (process.env.GGDEALS_KEY && ids.length) {
  // GG.deals risponde piano: ogni notte i 3000 giochi più conosciuti, poi si prosegue da dove ci si era fermati la notte prima
  const TOP = 3000, cur = oldMeta.ggCursor && oldMeta.ggCursor < ids.length ? oldMeta.ggCursor : TOP;
  const rest = [...ids.slice(cur), ...ids.slice(TOP, cur)];
  const order = [...ids.slice(0, TOP), ...rest];
  const gg = await ggPrices(order, process.env.GGDEALS_KEY);
  const merged = readShards('prices/gg');
  for (const [sk, obj] of Object.entries(gg.map)) Object.assign(merged[sk] ||= {}, obj);
  const n = Object.values(merged).reduce((a, o) => a + Object.keys(o).length, 0);
  if (n > 100) { writeShards('prices/gg', merged); meta.gg = n; meta.ggAt = meta.updated; }
  const reached = Math.max(0, (gg.done || 0) - TOP);
  meta.ggCursor = TOP + ((cur - TOP + reached) % Math.max(1, ids.length - TOP));
  console.log('GG.deals: aggiornati', gg.n, '· totale', n, '· prossima notte da', meta.ggCursor);
}
// GOG: il catalogo pubblico risponde vuoto alle richieste dai server di GitHub, quindi per ora è spento (l'app mostra il link a GOG)
if (process.env.GOG_ON) { const g = await gogPrices(); if (g.n > 500) { writeShards('prices/gog', g.map); meta.gog = g.n; meta.gogAt = meta.updated; } }
if (ids.length) {
  const slice = Math.floor(Date.now() / 864e5) % 3;
  const todo = Object.keys(oldSteam).length ? ids.filter(i => i % 3 === slice) : ids;
  const s = await steamPrices(todo);
  const merged = oldSteam;
  const done = new Set(s.done || todo);
  for (const id of done) { const sh = merged[idShard(id)]; if (sh) delete sh[id]; }
  for (const [sk, obj] of Object.entries(s.map)) Object.assign(merged[sk] ||= {}, obj);
  const n = Object.values(merged).reduce((a, o) => a + Object.keys(o).length, 0);
  if (n > 1000) { writeShards('prices/steam', merged); meta.steam = n; meta.steamAt = meta.updated; }
  console.log('Steam: aggiornati', s.n, 'di', todo.length, '· totale', n);
}
fs.mkdirSync('prices', { recursive: true });
fs.writeFileSync('prices/meta.json', JSON.stringify({ ...oldMeta, ...meta }));
console.log(meta, 'minuti:', Math.round((Date.now() - T0) / 60000));
