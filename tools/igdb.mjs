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
const vidScore = n => { n = (n || '').toLowerCase();
  if (/review|let'?s play|walkthrough|speedrun|comparison|interview|developer diary|dev diary|behind the scenes|commercial|tv spot|livestream|stream/.test(n)) return -1;
  return /launch trailer/.test(n) ? 7 : /^(official )?trailer$|official trailer/.test(n) ? 6 : /release (date )?trailer|story trailer|reveal trailer|final trailer/.test(n) ? 5 : /announce/.test(n) ? 4 : /gameplay trailer/.test(n) ? 3 : /trailer/.test(n) ? 2 : /teaser/.test(n) ? 1 : 0; };
const vids = new Map();
try {
  for (const v of await all('game_videos', 'game,video_id,name')) {
    if (!v.video_id || !/^[\w-]{11}$/.test(v.video_id)) continue;
    const sc = vidScore(v.name); if (sc < 0) continue;
    const cur = vids.get(v.game); if (!cur || sc > cur[1]) vids.set(v.game, [v.video_id, sc]);
  }
} catch (e) { console.log('Video non riusciti:', e.message); }
console.log('Trailer:', vids.size);

// tutti i giochi con copertina, più quelli senza copertina ma con i tempi di gioco
const games = (await all('games', 'slug,cover.image_id,total_rating_count,first_release_date')).filter(g => g.cover || ttb.has(g.id));
console.log('Giochi salvati:', games.length);

const shards = {};
const key = slug => { const k = slug.slice(0, 2).replace(/[^a-z0-9]/g, '_'); return k.length === 2 ? k : (k + '_').slice(0, 2); };
for (const g of games) {
  if (!g.slug) continue;
  const t = ttb.get(g.id) || [0, 0, 0, 0];
  const year = g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : 0;
  const row = [g.cover?.image_id || '', ...t, g.total_rating_count || 0, year];
  if (vids.has(g.id)) row.push(vids.get(g.id)[0]);
  (shards[key(g.slug)] ||= {})[g.slug] = row;
}
await rm('igdb', { recursive: true, force: true });
await mkdir('igdb', { recursive: true });
for (const [k, v] of Object.entries(shards)) await writeFile(`igdb/${k}.json`, JSON.stringify(v));
await writeFile('igdb/meta.json', JSON.stringify({ updated: new Date().toISOString(), games: games.length, timeToBeat: ttb.size }));
console.log('Fatto:', Object.keys(shards).length, 'file');
