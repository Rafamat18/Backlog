// Scarica da IGDB (Twitch) copertine, popolarità e tempi di gioco ("time to beat")
// e li salva come file statici in igdb/, letti dall'app senza chiavi né server.
import { mkdir, writeFile, rm } from 'node:fs/promises';

const id = process.env.TWITCH_CLIENT_ID, secret = process.env.TWITCH_CLIENT_SECRET;
if (!id || !secret) {
  console.log('Mancano i secret TWITCH_CLIENT_ID e TWITCH_CLIENT_SECRET: nessun dato scaricato.');
  process.exit(0);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tr = await fetch(`https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}&grant_type=client_credentials`, { method: 'POST' });
if (!tr.ok) throw new Error('Twitch ha rifiutato le credenziali: ' + tr.status);
const token = (await tr.json()).access_token;

async function q(endpoint, body) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await fetch('https://api.igdb.com/v4/' + endpoint, {
      method: 'POST', body,
      headers: { 'Client-ID': id, Authorization: 'Bearer ' + token, Accept: 'application/json' }
    });
    if (r.status === 429) { await sleep(1000 * (attempt + 1)); continue; }
    if (!r.ok) throw new Error(`${endpoint} ${r.status}: ${await r.text()}`);
    await sleep(270); // limite IGDB: 4 richieste al secondo
    return r.json();
  }
  throw new Error('Troppe richieste a ' + endpoint);
}
async function all(endpoint, fields, where = '') {
  const out = [];
  let last = 0;
  for (;;) {
    const rows = await q(endpoint, `fields ${fields}; where id > ${last}${where ? ' & ' + where : ''}; sort id asc; limit 500;`);
    if (!rows.length) break;
    out.push(...rows);
    last = rows[rows.length - 1].id;
    if (out.length % 10000 < 500) console.log(endpoint, out.length);
  }
  return out;
}

const hours = s => s ? Math.round(s / 1800) / 2 : 0;
const ttb = new Map();
for (const t of await all('game_time_to_beats', 'game_id,hastily,normally,completely,count')) {
  ttb.set(t.game_id, [hours(t.hastily), hours(t.normally), hours(t.completely), t.count || 0]);
}
console.log('Tempi di gioco:', ttb.size);

// trailer su YouTube: per ogni gioco il video più adatto (trailer di lancio, ufficiale, di presentazione…)
// Si vuole il trailer ufficiale più definitivo: prima quello di lancio o con la data d'uscita, poi il trailer ufficiale,
// poi storia/gameplay; annunci, teaser e video degli eventi (Game Awards, State of Play, Direct…) solo se non c'è altro.
// A parità vince il video aggiunto più di recente su IGDB (id più alto), cioè di solito il più vicino all'uscita.
const EVENT_RE = /game awards|\btga\b|summer game fest|\bsgf\b|state of play|nintendo direct|\bdirect\b|xbox (games )?showcase|gamescom|opening night live|\bonl\b|\be3\b|ign live|playstation showcase|world premiere|premiere/;
const vidScore = n => { n = (n || '').toLowerCase();
  if (/review|let'?s play|walkthrough|speedrun|comparison|interview|developer diary|dev diary|behind the scenes|making of|commercial|tv spot|livestream|stream|reaction|analysis|gameplay demo|gameplay walkthrough|extended gameplay|\bdlc\b|expansion|season pass|update|patch|collaboration|collab/.test(n)) return -1;
  let sc = /launch trailer|launch/.test(n) ? 10 : /release date|out now|available now/.test(n) ? 9 : /^(official )?trailer$|official trailer|main trailer/.test(n) ? 8
    : /final trailer|story trailer|cinematic trailer|narrative trailer/.test(n) ? 7 : /gameplay trailer|overview trailer/.test(n) ? 6 : /accolades/.test(n) ? 5
    : /reveal|announce|teaser|first look|tease/.test(n) ? 3 : /trailer/.test(n) ? 4 : 1;
  if (EVENT_RE.test(n)) sc -= 3;
  return sc; };
const vids = new Map();
try {
  for (const v of await all('game_videos', 'game,video_id,name')) {
    if (!v.video_id || !/^[\w-]{11}$/.test(v.video_id)) continue;
    const sc = vidScore(v.name); if (sc < 0) continue;
    const cur = vids.get(v.game);
    if (!cur || sc > cur[1] || (sc === cur[1] && v.id > cur[2])) vids.set(v.game, [v.video_id, sc, v.id, v.name]);
  }
} catch (e) { console.log('Video non riusciti:', e.message); }
console.log('Trailer:', vids.size);

// tutti i giochi con copertina, più quelli senza copertina ma con i tempi di gioco
// screenshot e artwork (per la galleria senza spoiler della scheda): si tengono solo gli id delle immagini
const shotsOf = new Map();
const games = (await all('games', 'slug,cover.image_id,total_rating_count,first_release_date,aggregated_rating,aggregated_rating_count,rating,rating_count,hypes,screenshots.image_id,artworks.image_id')).filter(g => {
  const yr = g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : 0;
  if (g.slug && (g.screenshots?.length || g.artworks?.length) && (g.total_rating_count || g.hypes || yr >= 2023)) {
    // i primi screenshot caricati (id più bassi) sono di solito quelli promozionali, dell'inizio del gioco: niente spoiler
    const ss = (g.screenshots || []).filter(x => x.image_id).sort((a, b) => a.id - b.id).slice(0, 8).map(x => x.image_id);
    const aw = (g.artworks || []).filter(x => x.image_id).sort((a, b) => a.id - b.id).slice(0, 2).map(x => x.image_id);
    shotsOf.set(g.slug, aw.length ? [ss, aw] : [ss]);
  }
  delete g.screenshots; delete g.artworks;
  return g.cover || ttb.has(g.id);
});
console.log('Giochi salvati:', games.length);

const shards = {};
const key = slug => { const k = slug.slice(0, 2).replace(/[^a-z0-9]/g, '_'); return k.length === 2 ? k : (k + '_').slice(0, 2); };
for (const g of games) {
  if (!g.slug) continue;
  const t = ttb.get(g.id) || [0, 0, 0, 0];
  const year = g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : 0;
  const row = [g.cover?.image_id || '', ...t, g.total_rating_count || 0, year];
  // [7] trailer, [8] voto critica (media delle testate raccolte da IGDB, 0-100), [9] n. recensioni, [10] voto utenti IGDB (0-100), [11] n. voti
  const crit = (g.aggregated_rating_count || 0) >= 3 ? Math.round(g.aggregated_rating) : 0, usr = (g.rating_count || 0) >= 5 ? Math.round(g.rating) : 0;
  row.push(vids.get(g.id)?.[0] || '');
  if (crit || usr) row.push(crit, crit ? g.aggregated_rating_count : 0, usr, usr ? g.rating_count : 0);
  while (row.length && (row[row.length - 1] === '' || row[row.length - 1] === 0) && row.length > 7) row.pop();
  if (['elden-ring', 'hollow-knight-silksong', 'clair-obscur-expedition-33', 'mouthwashing'].includes(g.slug)) console.log('Voti', g.slug, row.slice(7));
  (shards[key(g.slug)] ||= {})[g.slug] = row;
}
await rm('igdb', { recursive: true, force: true });
await mkdir('igdb', { recursive: true });
for (const [k, v] of Object.entries(shards)) await writeFile(`igdb/${k}.json`, JSON.stringify(v));
const sshards = {};
for (const [slug, v] of shotsOf) (sshards[key(slug)] ||= {})[slug] = v;
await rm('igdbshots', { recursive: true, force: true });
await mkdir('igdbshots', { recursive: true });
for (const [k, v] of Object.entries(sshards)) await writeFile(`igdbshots/${k}.json`, JSON.stringify(v));
console.log('Gallerie di immagini:', shotsOf.size);
await writeFile('igdb/meta.json', JSON.stringify({ updated: new Date().toISOString(), games: games.length, timeToBeat: ttb.size }));
console.log('Fatto:', Object.keys(shards).length, 'file');
