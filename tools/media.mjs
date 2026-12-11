// Indicizza le immagini REALI di scatole, coste, cartucce e dischi dal LaunchBox Games Database.
// Le immagini restano sui server di LaunchBox (images.launchbox-app.com): qui salviamo solo i nomi dei file.
import { createReadStream } from 'node:fs';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import readline from 'node:readline';

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const key = s => fold(s).replace(/^the /, '');
const shard = k => (k.slice(0, 2) + '__').slice(0, 2).replace(/[^a-z0-9]/g, '_');

const PLAT = [
  [/^windows$|^ms-dos$/i, 'pc'], [/mac os/i, 'mac'], [/^linux$/i, 'linux'],
  [/playstation 5/i, 'ps5'], [/playstation 4/i, 'ps4'], [/playstation 3/i, 'ps3'], [/playstation 2/i, 'ps2'], [/playstation vita/i, 'vita'], [/^sony psp$/i, 'psp'], [/^sony playstation$/i, 'ps1'],
  [/xbox series/i, 'xsx'], [/xbox one/i, 'xone'], [/xbox 360/i, 'x360'], [/^microsoft xbox$/i, 'xbox'],
  [/nintendo switch/i, 'switch'], [/wii u/i, 'wiiu'], [/^nintendo wii$/i, 'wii'], [/gamecube/i, 'gc'], [/nintendo 64$/i, 'n64'],
  [/^super nintendo entertainment system$/i, 'snes'], [/^nintendo entertainment system$/i, 'nes'],
  [/game boy advance/i, 'gba'], [/game boy color/i, 'gbc'], [/^nintendo game boy$/i, 'gb'], [/nintendo 3ds$/i, 'n3ds'], [/^nintendo ds$/i, 'ds'],
  [/genesis|mega drive/i, 'md'], [/dreamcast/i, 'dc'], [/sega saturn/i, 'saturn'], [/master system/i, 'sms'], [/game gear/i, 'gg'],
  [/apple ios/i, 'ios'], [/^android$/i, 'android']
];
const TYPES = { 'Box - Front': 'f', 'Box - Back': 'b', 'Box - Spine': 's', 'Box - 3D': 'd3', 'Cart - Front': 'c', 'Cart - Back': 'cb', 'Disc': 'd' };
const REG = r => ({ italy: 7, europe: 6, 'united kingdom': 5, world: 4, '': 3, 'north america': 2, 'united states': 2, japan: 1 })[String(r || '').toLowerCase()] ?? 1.5;

const games = new Map();   // id -> { plat, names:Set }
const images = new Map();  // id -> { type: [file, score] }
const unknownPlat = new Map();

const rl = readline.createInterface({ input: createReadStream('Metadata.xml', 'utf8'), crlfDelay: Infinity });
let cur = null, tag = null;
const val = (line, t) => { const m = line.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'") : null; };
let nImg = 0;
for await (const line of rl) {
  const t = line.trim();
  if (t === '<Game>' || t === '<GameAlternateName>' || t === '<GameImage>') { tag = t.slice(1, -1); cur = {}; continue; }
  if (t === '</Game>' && cur) {
    const p = PLAT.find(([re]) => re.test(cur.Platform || ''));
    if (p && cur.DatabaseID) games.set(cur.DatabaseID, { plat: p[1], names: new Set([cur.Name]) });
    else if (cur.Platform) unknownPlat.set(cur.Platform, (unknownPlat.get(cur.Platform) || 0) + 1);
    cur = null; tag = null; continue;
  }
  if (t === '</GameAlternateName>' && cur) {
    const g = games.get(cur.DatabaseID); if (g && cur.AlternateName) g.names.add(cur.AlternateName);
    cur = null; tag = null; continue;
  }
  if (t === '</GameImage>' && cur) {
    nImg++;
    const ty = TYPES[cur.Type];
    if (ty && cur.DatabaseID && cur.FileName) {
      const row = images.get(cur.DatabaseID) || {};
      const sc = REG(cur.Region);
      if (!row[ty] || sc > row[ty][1]) row[ty] = [cur.FileName, sc];
      images.set(cur.DatabaseID, row);
    }
    cur = null; tag = null; continue;
  }
  if (cur) for (const f of ['Name', 'DatabaseID', 'Platform', 'AlternateName', 'FileName', 'Type', 'Region']) { const v = val(t, f); if (v !== null) cur[f] = v; }
}
console.log('Giochi:', games.size, 'Immagini lette:', nImg, 'Giochi con immagini utili:', images.size);
console.log('Piattaforme non usate (prime 15):', [...unknownPlat].sort((a, b) => b[1] - a[1]).slice(0, 15).map(x => x.join(':')).join(', '));
if (!images.size) { console.log('Nessuna immagine nel Metadata.xml: indice non aggiornato.'); process.exit(0); }

const out = {};
let n = 0;
for (const [id, g] of games) {
  const img = images.get(id); if (!img) continue;
  const rec = {}; for (const [k, v] of Object.entries(img)) rec[k] = v[0];
  for (const name of g.names) {
    const k = key(name); if (!k) continue;
    const bucket = ((out[g.plat] ||= Object.create(null))[shard(k)] ||= Object.create(null));
    if (!bucket[k] || Object.keys(rec).length > Object.keys(bucket[k]).length) bucket[k] = rec;
  }
  n++;
}
await rm('media', { recursive: true, force: true });
for (const [plat, shards] of Object.entries(out)) {
  await mkdir(`media/${plat}`, { recursive: true });
  for (const [s, v] of Object.entries(shards)) await writeFile(`media/${plat}/${s}.json`, JSON.stringify(v));
}
await writeFile('media/meta.json', JSON.stringify({ updated: new Date().toISOString(), games: n, base: 'https://images.launchbox-app.com/', source: 'LaunchBox Games Database' }));
console.log('Indicizzati', n, 'giochi su', Object.keys(out).length, 'piattaforme');

// Verifica che le immagini siano raggiungibili all'indirizzo usato dall'app
for (const f of ['613fb154-9850-4d58-9885-eab2d13153b5.jpg', 'r2_869dff91-9f2d-441b-a3e9-128ac9980713.png']) {
  try {
    const r = await fetch('https://images.launchbox-app.com/' + f, { method: 'HEAD' });
    console.log('Controllo immagine', f, r.status, r.headers.get('content-type'), 'CORS:', r.headers.get('access-control-allow-origin'));
  } catch (e) { console.log('Controllo immagine fallito', f, e.message); }
}
