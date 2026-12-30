// Dati per la sezione Cerca: classifiche di tendenza, giochi per genere e saghe complete, presi da IGDB (Twitch).
// Scrive file statici in explore/, letti dall'app senza chiavi.
import { mkdir, writeFile, rm } from 'node:fs/promises';

const id = process.env.TWITCH_CLIENT_ID, secret = process.env.TWITCH_CLIENT_SECRET;
if (!id || !secret) { console.log('Mancano TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET'); process.exit(0); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tr = await fetch(`https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}&grant_type=client_credentials`, { method: 'POST' });
if (!tr.ok) throw new Error('Twitch ha rifiutato le credenziali: ' + tr.status);
const token = (await tr.json()).access_token;
async function q(endpoint, body) {
  for (let a = 0; a < 8; a++) {
    const r = await fetch('https://api.igdb.com/v4/' + endpoint, { method: 'POST', body, headers: { 'Client-ID': id, Authorization: 'Bearer ' + token, Accept: 'application/json' } });
    if (r.status === 429) { await sleep(1000 * (a + 1)); continue; }
    if (!r.ok) throw new Error(`${endpoint} ${r.status}: ${await r.text()}`);
    await sleep(270);
    return r.json();
  }
  throw new Error('Troppe richieste a ' + endpoint);
}
// piattaforme IGDB → chiavi dell'app
const PLAT = { 6: 'pc', 14: 'mac', 3: 'linux', 167: 'ps5', 48: 'ps4', 9: 'ps3', 8: 'ps2', 7: 'ps1', 38: 'psp', 46: 'vita', 169: 'xsx', 49: 'xone', 12: 'x360', 11: 'xbox',
  130: 'switch', 508: 'switch2', 41: 'wiiu', 5: 'wii', 21: 'gc', 4: 'n64', 19: 'snes', 18: 'nes', 24: 'gba', 33: 'gb', 22: 'gbc', 20: 'ds', 37: 'n3ds',
  29: 'md', 32: 'saturn', 23: 'dc', 35: 'gg', 64: 'sms', 34: 'android', 39: 'ios' };
const GF = 'name,slug,cover.image_id,first_release_date,platforms,total_rating_count,total_rating,version_parent,parent_game';
const row = g => ({ n: g.name, s: g.slug, c: g.cover?.image_id || '', y: g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : 0,
  p: [...new Set((g.platforms || []).map(x => PLAT[x]).filter(Boolean))], r: g.total_rating_count || 0, v: g.total_rating ? Math.round(g.total_rating) : 0 });
const isMain = g => !g.version_parent && !g.parent_game;
const now = Date.now() / 1000;
await rm('explore', { recursive: true, force: true });
await mkdir('explore/sagas', { recursive: true });

// ---------- tendenze ----------
const types = await q('popularity_types', 'fields id,name,popularity_source; limit 100;');
console.log('Tipi di popolarità:', types.map(t => `${t.id}:${t.name}(${t.popularity_source})`).join(', '));
const pick = re => types.find(t => re.test(t.name));
const charts = [
  ['playing', 'Più giocati adesso', pick(/24hr peak|peak players/i) || pick(/^playing$/i), true],
  ['hot', 'Di cui si parla di più', pick(/^visits$/i), true, 15],
  ['wanted', 'I più attesi', pick(/most wishlisted upcoming|want to play/i), false]
];
const trending = [];
for (const [key, title, type, released, minRev = 0] of charts) {
  if (!type) continue;
  // per "i più attesi" se ne leggono di più: la classifica di IGDB contiene anche molti giochi già usciti, che si scartano
  const prim = [];
  for (let off = 0; off < (released ? 300 : 1500); off += 500) {
    const part = await q('popularity_primitives', `fields game_id,value; where popularity_type = ${type.id}; sort value desc; limit ${released ? 300 : 500}; offset ${off};`);
    prim.push(...part); if (part.length < 300) break;
  }
  const ids = [...new Set(prim.map(p => p.game_id))];
  if (!ids.length) continue;
  const gs = [];
  for (let k = 0; k < ids.length; k += 400) gs.push(...await q('games', `fields ${GF},release_dates.date,game_status,themes; where id = (${ids.slice(k, k + 400).join(',')}); limit 400;`));
  const byId = new Map(gs.map(g => [g.id, g]));
  // "più attesi": solo giochi non ancora usciti su nessuna piattaforma (né in accesso anticipato) e senza recensioni
  const out = g => (g.release_dates || []).some(r => r.date && r.date <= now) || (g.first_release_date && g.first_release_date <= now) || [4, 6].includes(g.game_status) || (g.total_rating_count || 0) >= 3;
  const list = ids.map(i => byId.get(i)).filter(g => g && isMain(g) && g.cover && !(g.themes || []).includes(42) && (g.total_rating_count || 0) >= minRev && (released ? g.first_release_date && g.first_release_date < now : !out(g))).slice(0, 30).map(g => released ? row(g) : { ...row(g), d: g.first_release_date || 0 });
  trending.push({ key, title, games: list });
  console.log(title, list.length);
}

// ---------- calendario delle uscite ----------
// dal mese scorso a un anno da oggi; restano solo i giochi "importanti": molto seguiti prima dell'uscita
// (hypes), tra i più attesi, o già con abbastanza recensioni
const calendar = [];
try {
  const d0 = new Date(); const from = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() - 1, 1) / 1000, to = Math.floor(now + 400 * 86400);
  const wanted = new Set((trending.find(c => c.key === 'wanted')?.games || []).map(x => x.s));
  const seen = new Set();
  for (let off = 0; off < 2000; off += 500) {
    const gs = await q('games', `fields ${GF},hypes,release_dates.date,release_dates.date_format,release_dates.category,release_dates.platform; where first_release_date >= ${from} & first_release_date < ${to} & (hypes >= 4 | total_rating_count >= 4) & version_parent = null & parent_game = null; sort first_release_date asc; limit 500; offset ${off};`);
    for (const g of gs) {
      if (seen.has(g.id) || !g.cover) continue; seen.add(g.id);
      const h = g.hypes || 0;
      if (h < 8 && !wanted.has(g.slug) && (g.total_rating_count || 0) < 8) continue;
      // precisione della data: giorno esatto, solo mese, oppure solo anno/trimestre (scartata: non sta in un calendario)
      const rd = (g.release_dates || []).filter(r => r.date).sort((a, b) => a.date - b.date);
      const first = rd.find(r => r.date === g.first_release_date) || rd[0];
      const fmt = first ? (first.date_format ?? first.category ?? 0) : 0;
      if (fmt >= 2) continue;
      const plats = [...new Set(rd.filter(r => r.date === g.first_release_date).map(r => PLAT[r.platform]).filter(Boolean))];
      calendar.push({ ...row(g), d: g.first_release_date, m: fmt === 1 ? 1 : 0, h, fp: plats });
    }
    if (gs.length < 500) break;
  }
  calendar.sort((a, b) => a.d - b.d || b.h - a.h);
  console.log('Calendario:', calendar.length);
} catch (e) { console.log('Calendario non riuscito:', e.message); }

// ---------- generi ----------
const genres = await q('genres', 'fields id,name,slug; limit 100;');
const IT = { 'Adventure': 'Avventura', 'Role-playing (RPG)': 'Gioco di ruolo', 'Shooter': 'Sparatutto', 'Platform': 'Platform', 'Racing': 'Corse', 'Fighting': 'Picchiaduro',
  'Sport': 'Sport', 'Strategy': 'Strategia', 'Puzzle': 'Rompicapo', 'Simulator': 'Simulazione', 'Indie': 'Indie', 'Arcade': 'Arcade', "Hack and slash/Beat 'em up": 'Hack and slash',
  'Visual Novel': 'Visual novel', 'Tactical': 'Tattico', 'Point-and-click': 'Punta e clicca', 'Music': 'Musicale', 'Real Time Strategy (RTS)': 'Strategia in tempo reale',
  'Turn-based strategy (TBS)': 'Strategia a turni', 'MOBA': 'MOBA', 'Card & Board Game': 'Carte e da tavolo', 'Quiz/Trivia': 'Quiz', 'Pinball': 'Flipper' };
const genreOut = [];
for (const g of genres) {
  const gs = await q('games', `fields ${GF}; where genres = (${g.id}) & total_rating_count > 15 & version_parent = null & parent_game = null & cover != null; sort total_rating_count desc; limit 60;`);
  if (gs.length < 6) continue;
  genreOut.push({ id: g.id, name: IT[g.name] || g.name, games: gs.map(row) });
}
genreOut.sort((a, b) => b.games.reduce((s, x) => s + x.r, 0) - a.games.reduce((s, x) => s + x.r, 0));
console.log('Generi:', genreOut.length);

// ---------- saghe (collections di IGDB) ----------
// oltre ai capitoli principali entrano remake, remaster, versioni ampliate, porting, espansioni autonome e
// raccolte (se contengono almeno due giochi della saga): affiancano gli originali, non li sostituiscono
const SF = GF + ',game_type,remakes,remasters,bundles,expanded_games,standalone_expansions,ports';
const gtOf = g => g.game_type ?? 0;
const KIND = { 3: 'raccolta', 4: 'espansione', 8: 'remake', 9: 'remaster', 10: 'versione ampliata' };
const sagaRaw = [];
let last = 0;
for (;;) {
  const cs = await q('collections', `fields name,slug,games.${SF.split(',').join(',games.')}; where id > ${last}; sort id asc; limit 200;`);
  if (!cs.length) break;
  last = cs[cs.length - 1].id;
  for (const c of cs) {
    const all = (c.games || []).filter(g => g.name);
    const main = all.filter(g => isMain(g) && [0, 8, 9, 10, 4].includes(gtOf(g)) && (g.first_release_date || g.total_rating_count));
    if (main.filter(g => gtOf(g) === 0).length < 2 && main.length < 2) continue;
    const pop = main.reduce((s, g) => s + (g.total_rating_count || 0), 0);
    if (pop < 40) continue;
    // remake, remaster ecc. dentro la collection anche se hanno un "genitore" (sono versioni di un altro gioco)
    const extra = all.filter(g => !main.includes(g) && [4, 8, 9, 10].includes(gtOf(g)) && (g.first_release_date || g.total_rating_count));
    sagaRaw.push({ name: c.name, slug: c.slug, pop, games: [...main, ...extra] });
  }
}
// i rifacimenti non sempre stanno nella collection: si seguono i collegamenti dei giochi della saga
const want = new Set(), bundleCount = new Map();
for (const s of sagaRaw) {
  const have = new Set(s.games.map(g => g.id));
  for (const g of s.games) {
    for (const k of ['remakes', 'remasters', 'expanded_games', 'standalone_expansions']) for (const x of g[k] || []) if (!have.has(x)) want.add(x);
    for (const x of g.bundles || []) { const key = s.slug + ':' + x; bundleCount.set(key, (bundleCount.get(key) || 0) + 1); }
  }
}
for (const [key, n] of bundleCount) if (n >= 2) want.add(+key.split(':').pop());
const extraById = new Map(), ids = [...want];
for (let k = 0; k < ids.length; k += 500) {
  const gs = await q('games', `fields ${SF}; where id = (${ids.slice(k, k + 500).join(',')}); limit 500;`);
  for (const g of gs) if (g.name && (g.first_release_date || g.total_rating_count)) extraById.set(g.id, g);
}
console.log('Rifacimenti e raccolte collegati:', extraById.size);
const sagas = [];
for (const s of sagaRaw) {
  const have = new Map(s.games.map(g => [g.id, g]));
  for (const g of s.games) {
    for (const k of ['remakes', 'remasters', 'expanded_games', 'standalone_expansions']) for (const x of g[k] || []) { const e = extraById.get(x); if (e && !have.has(x)) have.set(x, e); }
    for (const x of g.bundles || []) { const e = extraById.get(x); if (e && !have.has(x) && (bundleCount.get(s.slug + ':' + x) || 0) >= 2) have.set(x, e); }
  }
  // i semplici porting no (stesso gioco su un'altra console); le raccolte solo se qualcuno le ha votate (niente pacchetti regionali sconosciuti)
  const rows = [...have.values()].filter(g => gtOf(g) !== 11 && (gtOf(g) !== 3 || (g.total_rating_count || 0) > 0)).map(g => { const r = row(g), kd = KIND[gtOf(g)]; return kd ? { ...r, k: kd } : r; });
  sagas.push({ name: s.name, slug: s.slug, pop: s.pop, games: rows.sort((a, b) => (a.y || 9999) - (b.y || 9999) || (a.k ? 1 : 0) - (b.k ? 1 : 0)) });
}
sagas.sort((a, b) => b.pop - a.pop);
console.log('Saghe:', sagas.length);
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const tkey = s => fold(s).replace(/^the /, '');
const tshard = k => (k.slice(0, 2) + '__').slice(0, 2).replace(/[^a-z0-9]/g, '_');
const sh = {};
for (const s of sagas) { const k = tkey(s.name); if (!k) continue; const o = (sh[tshard(k)] ||= {}); if (!o[k] || o[k].pop < s.pop) o[k] = s; }
for (const [k, o] of Object.entries(sh)) await writeFile(`explore/sagas/${k}.json`, JSON.stringify(o));


// ---------- ricerca avanzata: un file per anno con generi, temi, modalità e sviluppatore ----------
// l'app li legge per filtrare (es. indie del 2026, stealth dal 2015 al 2020) senza chiavi
await mkdir('explore/discover', { recursive: true });
try {
  const DF = GF + ',genres,themes,game_modes,hypes,involved_companies.developer,involved_companies.company.name';
  const yNow = new Date().getUTCFullYear();
  const idx = [], sugg = new Map();
  for (let y = 1980; y <= yNow + 1; y++) {
    const a = Date.UTC(y, 0, 1) / 1000, b = Date.UTC(y + 1, 0, 1) / 1000;
    const base = `where first_release_date >= ${a} & first_release_date < ${b} & version_parent = null & parent_game = null & cover != null`;
    const seen = new Map();
    const pages = y >= yNow - 6 ? 3 : y >= 2000 ? 2 : 1;
    for (let off = 0; off < pages * 500; off += 500) {
      const gs = await q('games', `fields ${DF}; ${base} & total_rating_count > 0; sort total_rating_count desc; limit 500; offset ${off};`);
      gs.forEach(g => seen.set(g.id, g)); if (gs.length < 500) break;
    }
    // giochi recenti o in arrivo: anche quelli senza voti ma seguiti (hypes), spesso gli indie
    if (y >= yNow - 3) for (let off = 0; off < 1000; off += 500) {
      const gs = await q('games', `fields ${DF}; ${base} & hypes > 0; sort hypes desc; limit 500; offset ${off};`);
      gs.forEach(g => seen.has(g.id) || seen.set(g.id, g)); if (gs.length < 500) break;
    }
    const out = [...seen.values()].filter(g => !(g.themes || []).includes(42)).map(g => {
      const r = row(g);
      const dv = (g.involved_companies || []).find(c => c.developer)?.company?.name || '';
      return { ...r, d: g.first_release_date || 0, g: g.genres || [], t: g.themes || [], m: g.game_modes || [], h: g.hypes || 0, ...(dv ? { dv } : {}) };
    }).sort((x, z) => (z.r * 3 + z.h) - (x.r * 3 + x.h));
    await writeFile(`explore/discover/${y}.json`, JSON.stringify(out));
    for (const x of out) if (!sugg.has(x.s)) sugg.set(x.s, x);
    idx.push([y, out.length]);
  }
  // suggerimenti mentre si scrive: per ogni parola del titolo (dalla terza lettera in su) il gioco finisce nel file delle sue prime due lettere
  await mkdir('explore/suggest', { recursive: true });
  const SW = new Set(['the', 'of', 'and', 'a', 'an', 'to', 'in', 'on', 'for', 'il', 'la', 'di']);
  const sg = {};
  for (const x of sugg.values()) {
    const words = [...new Set(tkey(x.n).split(' ').filter(w => w.length >= 2 && !SW.has(w)))];
    const keys = new Set(words.map(w => w.slice(0, 2)));
    const r = [x.n, x.s, x.c || '', x.y || 0, (x.r || 0) * 3 + (x.h || 0), x.p?.slice(0, 4) || []];
    for (const k of keys) (sg[k.replace(/[^a-z0-9]/g, '_')] ||= []).push(r);
  }
  for (const [k, v] of Object.entries(sg)) await writeFile(`explore/suggest/${k}.json`, JSON.stringify(v.sort((a, b) => b[4] - a[4])));
  console.log('Suggerimenti:', sugg.size);
  await writeFile('explore/discover/index.json', JSON.stringify({ updated: new Date().toISOString(), years: idx }));
  console.log('Ricerca avanzata:', idx.reduce((s, x) => s + x[1], 0), 'giochi');
} catch (e) { console.log('Ricerca avanzata non riuscita:', e.message); }


// ---------- software house: scheda con storia (descrizione IGDB), dati e giochi sviluppati ----------
try {
  await mkdir('explore/devs', { recursive: true });
  const CF = ['name', 'slug', 'description', 'country', 'start_date', 'logo.image_id', 'parent.name', 'websites.url', ...GF.split(',').map(f => 'developed.' + f), 'developed.game_type'].join(',');
  const devs = {}; let lastC = 0, nC = 0;
  for (;;) {
    const cs = await q('companies', `fields ${CF}; where id > ${lastC} & developed != null; sort id asc; limit 500;`);
    if (!cs.length) break;
    lastC = cs[cs.length - 1].id;
    for (const c of cs) {
      const gs = (c.developed || []).filter(g => g.name && isMain(g) && ![1, 2, 5, 6, 7, 11, 12, 13, 14].includes(g.game_type ?? 0) && (g.first_release_date || g.total_rating_count));
      const pop = gs.reduce((a, g) => a + (g.total_rating_count || 0), 0);
      if (gs.length < 2 || pop < 15) continue;
      const k = tkey(c.name); if (!k) continue;
      const d = { name: c.name, slug: c.slug, pop, ...(c.description ? { ds: c.description } : {}), ...(c.country ? { co: c.country } : {}),
        ...(c.start_date ? { fy: new Date(c.start_date * 1000).getUTCFullYear() } : {}), ...(c.logo?.image_id ? { lg: c.logo.image_id } : {}),
        ...(c.parent?.name ? { pa: c.parent.name } : {}), ...((c.websites || [])[0]?.url ? { w: c.websites[0].url } : {}),
        games: gs.map(row).sort((a, b) => (b.y || 0) - (a.y || 0)) };
      const o = (devs[tshard(k)] ||= {}); if (!o[k] || o[k].pop < pop) o[k] = d; nC++;
    }
  }
  for (const [k, o] of Object.entries(devs)) await writeFile(`explore/devs/${k}.json`, JSON.stringify(o));
  console.log('Software house:', nC);
} catch (e) { console.log('Software house non riuscite:', e.message); }

await writeFile('explore/trending.json', JSON.stringify({ updated: new Date().toISOString(), charts: trending }));
if (calendar.length) await writeFile('explore/calendar.json', JSON.stringify({ updated: new Date().toISOString(), games: calendar }));
await writeFile('explore/genres.json', JSON.stringify(genreOut));
await writeFile('explore/sagas-top.json', JSON.stringify(sagas.slice(0, 60).map(s => ({ name: s.name, n: s.games.length, games: s.games.slice(0, 4) }))));
console.log('Fatto');
