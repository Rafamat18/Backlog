// Voti di Metacritic (critica e utenti) dai dati di Wikidata: proprietà "punteggio delle recensioni" (P444) con
// "recensito da" Metacritic (Q150248), più l'identificativo della pagina su Metacritic (P1712).
// Esce in meta/<2 lettere del Q-id>.json: { Q123: { c: 0-100, u: 0-10, n: n. piattaforme, m: "game/slug", p: { Qpiatt: [c, u] } } }
import { writeFile, mkdir, rm } from 'node:fs/promises';
const UA = 'BacklogApp/1.0 (https://github.com/Rafamat18/Backlog; voti Metacritic per app personale)';
async function sparql(q) {
  for (let t = 0; t < 4; t++) {
    const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json' } });
    if (r.ok) return (await r.json()).results.bindings;
    console.log('SPARQL', r.status, 'riprovo'); await new Promise(s => setTimeout(s, 15000 * (t + 1)));
  }
  throw new Error('Wikidata non risponde');
}
const Q = u => u.replace('http://www.wikidata.org/entity/', '');
const out = {};
const num = s => { const m = String(s).match(/([\d.,]+)\s*\/\s*(\d+)/); if (!m) return null; return { v: +m[1].replace(',', '.'), of: +m[2] }; };
// per non superare il tempo massimo di Wikidata si divide per l'ultima cifra del Q-id
for (let d = 0; d < 10; d++) {
  const rows = await sparql(`SELECT ?item ?score ?plat ?date WHERE {
    ?item p:P444 ?st . ?st ps:P444 ?score ; pq:P447 wd:Q150248 .
    FILTER(STRENDS(STR(?item), "${d}"))
    OPTIONAL { ?st pq:P400 ?plat } OPTIONAL { ?st pq:P585 ?date } }`);
  for (const b of rows) {
    const q = Q(b.item.value), s = num(b.score.value); if (!s) continue;
    const e = out[q] ||= { p: {} };
    const pk = b.plat ? Q(b.plat.value) : '_';
    const slot = e.p[pk] ||= [0, 0];
    if (s.of === 100) slot[0] = Math.max(slot[0], Math.round(s.v));
    else if (s.of === 10) slot[1] = Math.max(slot[1], Math.round(s.v * 10) / 10);
  }
  console.log('cifra', d, 'righe', rows.length, 'giochi', Object.keys(out).length);
}
const ids = await sparql(`SELECT ?item ?mc WHERE { ?item wdt:P1712 ?mc . ?item wdt:P31 wd:Q7889 }`);
for (const b of ids) { const q = Q(b.item.value); (out[q] ||= { p: {} }).m = b.mc.value; }
console.log('Pagine Metacritic:', ids.length, ids.slice(0, 5).map(b => b.mc.value));
// voto generale: quello della piattaforma con più recensioni non è noto, quindi il più alto tra le piattaforme
const shards = {};
let withC = 0, withU = 0;
for (const [q, e] of Object.entries(out)) {
  const vals = Object.values(e.p);
  const c = Math.max(0, ...vals.map(v => v[0])), u = Math.max(0, ...vals.map(v => v[1]));
  if (c) withC++; if (u) withU++;
  const rec = { c, u };
  if (e.m) rec.m = e.m;
  const pl = Object.entries(e.p).filter(([k]) => k !== '_');
  if (pl.length > 1) rec.p = Object.fromEntries(pl);
  if (!c && !u && !e.m) continue;
  (shards[q.slice(1, 3).padEnd(2, '_')] ||= {})[q] = rec;
}
console.log('Con voto critica:', withC, 'con voto utenti:', withU);
await rm('meta', { recursive: true, force: true });
await mkdir('meta', { recursive: true });
for (const [k, v] of Object.entries(shards)) await writeFile(`meta/${k}.json`, JSON.stringify(v));
await writeFile('meta/info.json', JSON.stringify({ updated: new Date().toISOString(), games: Object.keys(out).length, critic: withC, user: withU }));
