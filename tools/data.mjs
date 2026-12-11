// Costruisce i dati statici dell'app senza chiavi:
//  - times/  tempi di gioco di HowLongToBeat dalla raccolta PlayMyData (Zenodo, CC BY 4.0)
//  - art/    copertine, schermate del titolo e di gioco da libretro-thumbnails (RetroArch)
import { mkdir, writeFile, rm } from 'node:fs/promises';

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const key = s => fold(s).replace(/^the /, '');
const shard = k => (k.slice(0, 2) + '__').slice(0, 2).replace(/[^a-z0-9]/g, '_');
const half = x => Math.round(x * 2) / 2;

// ---------- CSV (RFC 4180) ----------
function* csvRows(text) {
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      yield row; row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); yield row; }
}

async function buildTimes() {
  const files = ['PC', 'PlayStation', 'Nintendo', 'Xbox'];
  const seen = new Set(), out = Object.create(null), byGenre = Object.create(null);
  let n = 0, sample = null;
  for (const f of files) {
    const urls = [`https://huggingface.co/datasets/claudioDsi94/PlayMyData/resolve/main/all_games_${f}.csv`,
                  `https://zenodo.org/records/10797761/files/all_games_${f}.csv?download=1`];
    let r = null;
    for (const u of urls) {
      try { r = await fetch(u, { headers: { 'User-Agent': 'backlog-app-data/1.0 (+https://github.com/Rafamat18/Backlog)' } }); } catch (e) { r = null; }
      if (r && r.ok) break;
      console.log('Download fallito', f, u, r && r.status);
      r = null;
    }
    if (!r) continue;
    const text = await r.text();
    let head = null;
    for (const row of csvRows(text)) {
      if (!head) { head = Object.fromEntries(row.map((h, i) => [h.trim(), i])); console.log(f, Object.keys(head).join(',')); continue; }
      const get = h => row[head[h]];
      const id = get('id'), name = get('name');
      if (!id || !name || seen.has(id)) continue;
      const main = +get('main') || 0, extra = +get('extra') || 0, comp = +get('completionist') || 0;
      if (!(main > 0 || extra > 0 || comp > 0)) continue;
      if ((+get('people_polled') || 0) < 5) continue;
      seen.add(id);
      const raw = String(get('first_release_date') || '').trim();
      const ts = +raw;
      const year = ts > 1e8 ? new Date(ts * 1000).getUTCFullYear() : (raw.match(/(19|20)\d\d/) || [0])[0] * 1 || 0;
      const polled = +get('people_polled') || 0;
      const k = key(name);
      ((out[shard(k)] ||= Object.create(null))[k] ||= []).push([year, half(main), half(extra), half(comp), polled]);
      n++;
      if (!sample && /emerald/i.test(name)) sample = [name, main, extra, comp, polled];
      if (polled >= 3) for (const gid of ['all', ...String(get('genres') || '').match(/\d+/g) || []]) (byGenre[gid] ||= []).push([main, extra, comp]);
    }
  }
  try {
    const extra = JSON.parse(await (await import('node:fs/promises')).readFile('tools/times-extra.json', 'utf8'));
    for (const [name, v] of Object.entries(extra)) {
      if (name.startsWith('_')) continue;
      const k = key(name);
      ((out[shard(k)] ||= Object.create(null))[k] ||= []).unshift(v); n++;
    }
  } catch (e) { console.log('Nessun file di tempi aggiuntivi', e.message); }
  console.log('Giochi con tempi:', n, 'esempio:', sample);
  if (!n) return false;
  await rm('times', { recursive: true, force: true });
  await mkdir('times', { recursive: true });
  for (const [k, v] of Object.entries(out)) await writeFile(`times/${k}.json`, JSON.stringify(v));
  const med = a => { const s = a.filter(x => x > 0).sort((x, y) => x - y); if (!s.length) return 0; const m = s.length >> 1; return half(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };
  const gm = {};
  for (const [gid, rows] of Object.entries(byGenre)) if (rows.length >= 20) gm[gid] = [med(rows.map(r => r[0])), med(rows.map(r => r[1])), med(rows.map(r => r[2])), rows.length];
  await writeFile('times/genres.json', JSON.stringify(gm));
  console.log('Mediane per genere:', JSON.stringify(gm).slice(0, 300));
  await writeFile('times/meta.json', JSON.stringify({ updated: new Date().toISOString(), games: n, source: 'PlayMyData (Zenodo 10797761, CC BY 4.0) - HowLongToBeat' }));
  return true;
}

// ---------- libretro-thumbnails ----------
const SYSTEMS = {
  nes: 'Nintendo_-_Nintendo_Entertainment_System', snes: 'Nintendo_-_Super_Nintendo_Entertainment_System', n64: 'Nintendo_-_Nintendo_64',
  gb: 'Nintendo_-_Game_Boy', gbc: 'Nintendo_-_Game_Boy_Color', gba: 'Nintendo_-_Game_Boy_Advance', ds: 'Nintendo_-_Nintendo_DS',
  n3ds: 'Nintendo_-_Nintendo_3DS', gc: 'Nintendo_-_GameCube', wii: 'Nintendo_-_Wii', wiiu: 'Nintendo_-_Wii_U', switch: 'Nintendo_-_Switch',
  ps1: 'Sony_-_PlayStation', ps2: 'Sony_-_PlayStation_2', ps3: 'Sony_-_PlayStation_3', psp: 'Sony_-_PlayStation_Portable', vita: 'Sony_-_PlayStation_Vita',
  md: 'Sega_-_Mega_Drive_-_Genesis', sms: 'Sega_-_Master_System_-_Mark_III', gg: 'Sega_-_Game_Gear', dc: 'Sega_-_Dreamcast', saturn: 'Sega_-_Saturn',
  xbox: 'Microsoft_-_Xbox', x360: 'Microsoft_-_Xbox_360'
};
const gh = async path => {
  const r = await fetch('https://api.github.com' + path, { headers: { Accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}) } });
  if (!r.ok) throw new Error(path + ' ' + r.status);
  return r.json();
};
const BAD = /\((beta|proto|prototype|demo|sample|kiosk|pirate|unl|hack|aftermarket|program)[^)]*\)|\[(b|h|t|f)[^\]]*\]/i;
function titleKey(file) {
  let base = file.replace(/\.(png|jpg)$/i, '').replace(/\s*\([^)]*\)/g, '').replace(/\s*\[[^\]]*\]/g, '').trim();
  base = base.split(' - ').map(p => p.replace(/^(.*), (The|A|An)$/i, '$2 $1')).join(' ');
  return key(base).replace(/ version$/, '');
}
function region(file) {
  const alt = /\((Alt|Alternate)[^)]*\)/i.test(file) ? 0.5 : 0;
  return regionBase(file) - alt;
}
function regionBase(file) {
  if (/\((?:[^)]*\b)?(Europe|Italy)\b/i.test(file) || /\bIt\b/.test(file)) return 4;
  if (/\(World\)/i.test(file)) return 3;
  if (/\((?:[^)]*\b)?USA\b/i.test(file)) return 2;
  if (/\((?:[^)]*\b)?Japan\b/i.test(file)) return 1;
  return 1.5;
}
async function buildArt() {
  await rm('art', { recursive: true, force: true });
  await mkdir('art', { recursive: true });
  const meta = {};
  for (const [plat, repo] of Object.entries(SYSTEMS)) {
    try {
      const info = await gh(`/repos/libretro-thumbnails/${repo}`);
      const branch = info.default_branch;
      const root = await gh(`/repos/libretro-thumbnails/${repo}/git/trees/${branch}`);
      const items = {};
      ['Named_Boxarts', 'Named_Titles', 'Named_Snaps'].forEach((f, idx) => items[f] = idx);
      const best = Object.create(null);
      for (const folder of ['Named_Boxarts', 'Named_Titles', 'Named_Snaps']) {
        const ent = root.tree.find(t => t.path === folder && t.type === 'tree');
        if (!ent) continue;
        const tree = await gh(`/repos/libretro-thumbnails/${repo}/git/trees/${ent.sha}`);
        const col = ['Named_Boxarts', 'Named_Titles', 'Named_Snaps'].indexOf(folder);
        for (const t of tree.tree) {
          if (t.type !== 'blob' || t.mode === '120000' || !/\.png$/i.test(t.path) || BAD.test(t.path)) continue;
          const k = titleKey(t.path); if (!k) continue;
          const sc = region(t.path);
          const row = (best[k] ||= [['', 0], ['', 0], ['', 0]]);
          if (sc > row[col][1]) row[col] = [t.path, sc];
        }
      }
      const out = Object.create(null);
      for (const [k, r] of Object.entries(best)) out[k] = r.map(x => x[0]);
      await writeFile(`art/${plat}.json`, JSON.stringify({ repo, branch, items: out }));
      meta[plat] = Object.keys(out).length;
      console.log(plat, repo, meta[plat]);
    } catch (e) { console.log('Salto', plat, repo, e.message); }
  }
  await writeFile('art/meta.json', JSON.stringify({ updated: new Date().toISOString(), systems: meta, source: 'libretro-thumbnails' }));
}

await buildTimes().catch(e => console.log('Tempi non aggiornati:', e.message));
await buildArt();
