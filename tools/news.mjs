// Notizie sui videogiochi: legge i feed RSS/Atom delle principali testate (italiane e internazionali),
// tiene le ultime 72 ore, raggruppa la stessa notizia data da più testate (più testate = più importante)
// e scrive news.json per l'app. Nessuna dipendenza esterna.
import { writeFile } from 'node:fs/promises';

const FEEDS = [
  // italiano
  ['Multiplayer.it', 'it', 'https://multiplayer.it/feed/rss/homepage/'],
  ['Everyeye.it', 'it', 'https://www.everyeye.it/feed_news_rss.asp'],
  ['IGN Italia', 'it', 'https://it.ign.com/feed.xml'],
  ['Eurogamer.it', 'it', 'https://www.eurogamer.it/feed'],
  ['SpazioGames', 'it', 'https://www.spaziogames.it/feed'],
  ['Game Division', 'it', 'https://www.gamedivision.it/feed/'],
  // Final Round: l'indirizzo del feed si prova in più forme e, se serve, si cerca nella pagina iniziale
  ['Final Round', 'it', ['https://www.finalround.it/rss', 'https://www.finalround.it/feed', 'https://www.finalround.it/rss.xml', 'https://www.finalround.it/feed.xml', 'https://www.finalround.it/']],
  ['Nintendo Life', 'en', 'https://www.nintendolife.com/feeds/latest'],
  ['Push Square', 'en', 'https://www.pushsquare.com/feeds/latest'],
  ['Pure Xbox', 'en', 'https://www.purexbox.com/feeds/latest'],
  ['VGC', 'en', 'https://www.videogameschronicle.com/feed/'],
  ['Eurogamer', 'en', 'https://www.eurogamer.net/feed'],
  ['IGN', 'en', 'https://feeds.feedburner.com/ign/games-all'],
  ['PC Gamer', 'en', 'https://www.pcgamer.com/rss/'],
  ['Gematsu', 'en', 'https://www.gematsu.com/feed'],
  ['The Verge', 'en', 'https://www.theverge.com/rss/games/index.xml'],
  ['Rock Paper Shotgun', 'en', 'https://www.rockpapershotgun.com/feed'],
  ['GamesRadar+', 'en', 'https://www.gamesradar.com/feeds/all/'],
];
const MAX_AGE = 72 * 3600e3, PER_FEED = 40;
// feed che contengono già solo videogiochi (la sezione nell'indirizzo non conta, es. The Verge mette i giochi sotto /entertainment/)
const GAMES_FEEDS = new Set(['The Verge', 'IGN', 'Gematsu', 'Nintendo Life', 'Push Square', 'Pure Xbox']);

const dec = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&hellip;/g, '…')
  .replace(/&rsquo;|&lsquo;/g, '’').replace(/&ldquo;|&rdquo;/g, '"').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&egrave;/g, 'è').replace(/&agrave;/g, 'à').replace(/&ograve;/g, 'ò').replace(/&ugrave;/g, 'ù').replace(/&igrave;/g, 'ì').replace(/&eacute;/g, 'é')
  .replace(/&amp;/g, '&');
const strip = s => dec(dec(s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const tag = (x, n) => { const m = x.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i')); return m ? m[1] : ''; };
const attr = (x, n, a) => { const m = x.match(new RegExp(`<${n}\\s[^>]*${a}=["']([^"']+)["'][^>]*>`, 'i')); return m ? dec(m[1]) : ''; };

// Solo videogiochi: fuori anime, manga, cinema, serie TV, hardware generico e offerte.
// Si guarda la sezione del sito nell'indirizzo, le categorie del feed e il titolo.
const BAD_PATH = /\/(anime|manga|cinema|cinematv|cinema-tv|film|films|movies?|tv|serie-?tv|series|entertainment|toys-collectibles|tech|tecnologia|hardware|offerte[^/]*|deals?|[a-z-]*-deals|comics?|fumetti|lifestyle|scienza|science)\//i;
const BAD_CAT = /^(anime|manga|anime e manga|cinema|film|movies?|tv|serie tv|serie-tv|tv shows?|television|entertainment|hardware|tech|tecnologia|offerte|deals?|sconti|fumetti|comics?|toys|collectibles|lifestyle|scienza|science|smartphone|mobile)$/i;
const BAD_TITLE = /\b(anime|manga|crunchyroll|netflix|disney\+|prime video|hbo( max)?|box office|incass[oi]|al cinema|live[- ]action|serie tv|tv series|film|movie|lungometraggio|episodio \d+|black friday|cyber monday|offert[ae]|scont[oi]|deals?|coupon|gaming (mouse|keyboard|headset|monitor|chair|laptop)|mouse|tastiera|cuffie|headset|monitor|laptop|smartphone|iphone|televisor[ei]|smart tv|oled tv)\b/i;
const GAME_HINT = /\b(videogioc|gioco|giochi|game|games|gaming|gameplay|ps5|ps4|playstation|xbox|switch|nintendo|steam|pc|dlc|patch|remake|remaster|rpg|trailer)\b/i;
const skipped = [];
// hardware sì, ma solo se riguarda console, controller e portatili da gioco (non mouse, monitor, schede video…)
const CONSOLE_HW = /\b(ps5|ps4|playstation|xbox|switch|nintendo|steam deck|steam machine|controller|joy-?con|dualsense|handheld|portatile|rog ally|legion go)\b/i;
function offTopic(t, u, cats, sum, gamesFeed) {
  let path = ''; try { path = new URL(u).pathname + '/'; } catch {}
  const bp = path.match(BAD_PATH);
  if (bp && !gamesFeed && !(/hardware|tech/i.test(bp[1]) && CONSOLE_HW.test(t) && !/\b(mouse|monitor|tastiera|keyboard|headset|cuffie|gpu|cpu|laptop|nas)\b/i.test(t))) return 'sezione ' + bp[0];
  const bc = cats.find(c => BAD_CAT.test(c.trim()));
  if (bc && !cats.some(c => /videogioc|games?|gaming|ps5|xbox|nintendo|switch|pc/i.test(c))) return 'categoria ' + bc;
  // offerte con il prezzo nel titolo (LEGO, giochi da tavolo, accessori a "29,90€")
  if (/\d+(?:[.,]\d+)?\s?€|€\s?\d|\$\d+(?:\.\d\d)?\b|\b\d+% (?:di sconto|off)\b|-\d+%/.test(t)) return 'prezzo nel titolo';
  const m = t.match(BAD_TITLE);
  // "film"/"anime" nel titolo: fuori, a meno che sia chiaramente un gioco tratto da un film o un anime (es. "il gioco di …")
  if (m && !(/\b(gioco|videogioco|game)\b/i.test(t) && /^(film|movie|anime|manga)$/i.test(m[1]))) return 'titolo «' + m[1] + '»';
  return '';
}
// Tipo di articolo: n = notizia, a = approfondimento (speciali, editoriali, guide, interviste, classifiche), p = anteprima / provato, r = recensione
const PRE_PATH = /\/(anteprime|anteprima|previews?|provati|provato|hands-on)\//i;
const PRE_CAT = /^(anteprim[ae]|previews?|provat[oi]|hands[- ]on)$/i;
const PRE_TITLE = /\b(anteprima|preview|hands[- ]on|il provato|provato|abbiamo provato|ho provato|ho giocato|abbiamo giocato|we played|i played|impressions|prime impressioni|first look)\b/i;
const REV_PATH = /\/(recensioni|recensione|reviews?)\//i;
const ART_PATH = /\/(articoli|speciali|speciale|editoriali|editoriale|approfondimenti?|anteprime|anteprima|monografie|rubriche|features?|opinion|opinioni|guides?|guide|interviews?|interviste|columns?|previews?|longform|retro|talking-point)\//i;
const REV_CAT = /^(recensioni?|reviews?|review)$/i;
const ART_CAT = /^(features?|opinion|opinioni|speciali?|editoriali?|anteprim[ae]|previews?|approfondiment[oi]|guides?|guide|interviews?|interviste?|rubriche|monografie|retro|talking point|longform|column)$/i;
const REV_TITLE = /\b(recensione|review)\b(?! (bomb|score|embargo|roundup))|\brecensito\b/i;
const ART_TITLE = /^(talking point|feature|soapbox|opinion|editoriale|speciale|anteprima|preview|hands[- ]on|interview|intervista|guide|guida)\b|\b(talking point|soapbox|hands[- ]on|abbiamo provato|ho giocato|ho provato|provato|i \d+ (migliori|giochi)|the \d+ best|best .* of 20\d\d|ranked|classifica|retrospettiva|retrospective|perch[eé] |why .* (is|are|was|should)|what we'?re playing|games of the year|gioco dell'anno|most anticipated|più attesi)\b/i;
function kindOf(t, u, cats) {
  let path = ''; try { path = new URL(u).pathname + '/'; } catch {}
  if (REV_PATH.test(path) || cats.some(c => REV_CAT.test(c.trim())) || REV_TITLE.test(t)) return 'r';
  if (PRE_PATH.test(path) || cats.some(c => PRE_CAT.test(c.trim())) || PRE_TITLE.test(t)) return 'p';
  if (ART_PATH.test(path) || cats.some(c => ART_CAT.test(c.trim())) || ART_TITLE.test(t)) return 'a';
  return 'n';
}
function parse(xml, src, lang) {
  const out = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks.slice(0, PER_FEED)) {
    const t = strip(tag(b, 'title'));
    let u = strip(tag(b, 'link')) || attr(b, 'link', 'href');
    if (!u) u = strip(tag(b, 'guid'));
    const d = Date.parse(strip(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')));
    const body = tag(b, 'content:encoded') || tag(b, 'description') || tag(b, 'summary') || tag(b, 'content');
    let img = attr(b, 'media:content', 'url') || attr(b, 'media:thumbnail', 'url') || (/image/i.test(attr(b, 'enclosure', 'type')) ? attr(b, 'enclosure', 'url') : '');
    if (!img) { const m = dec(body).match(/<img[^>]+src=["']([^"']+)["']/i); if (m) img = m[1]; }
    if (img && img.startsWith('//')) img = 'https:' + img;
    const sum = strip(body).slice(0, 260);
    if (!t || !/^https?:\/\//.test(u) || !d) continue;
    const cats = (b.match(/<category[^>]*>[\s\S]*?<\/category>/gi) || []).map(c => strip(c)).concat((b.match(/<category[^>]+term=["']([^"']+)["']/gi) || []).map(c => dec(c.replace(/.*term=["']/, '').replace(/["'].*/, ''))));
    const why = offTopic(t, u, cats, sum, GAMES_FEEDS.has(src));
    if (why) { skipped.push(`${src} · ${why} · ${t}`); continue; }
    out.push({ t, u, s: src, l: lang, d, img: /^https?:\/\//.test(img) ? img : '', sum, k: kindOf(t, u, cats) });
  }
  return out;
}

// parole che contano per riconoscere la stessa notizia in testate diverse (anche tra italiano e inglese: contano i nomi)
const STOP = new Set('the and for with from that this your have will into about more than what when after over just their there here been says new news game games gaming video trailer release date review recensione nuovo nuova nuovi nuove gioco giochi della delle degli dello dalla dalle sono come anche ecco tutti tutte sulla sullo nella nelle negli prima dopo ancora fino sarà stato stata viene vengono annunciato annunciata arriva arrivano disponibile ufficiale ufficialmente update aggiornamento oggi today week settimana edition best deal deals sale sconto offerta offerte guide guida year anno 2024 2025 2026 2027 every ogni review reviews recensioni preview anteprima hands how why cosa perche quando players giocatori free gratis nintendo switch playstation xbox series steam sony microsoft console'.split(' '));
const toks = t => [...new Set(t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(w => (w.length >= 4 || /^\d+$/.test(w) || /^[ivx]{2,4}$/.test(w)) && !STOP.has(w)))];

async function get(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; BacklogNews/1.0; +https://rafamat18.github.io/Backlog/)', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(20000), redirect: 'follow' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

const now = Date.now();
let items = [];
const report = [];
// prova gli indirizzi uno dopo l'altro; da una pagina HTML prende il feed indicato in <link rel="alternate">
async function getFeed(urls) {
  let last;
  for (const u of [].concat(urls)) {
    try {
      const txt = await get(u);
      if (/<(rss|feed|rdf:RDF)[\s>]/i.test(txt.slice(0, 2000))) return txt;
      if (!Array.isArray(urls)) throw new Error('non è un feed'); // la ricerca nella pagina solo per le fonti che la chiedono
      const m = txt.match(/<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/i);
      const href = m && (m[0].match(/href=["']([^"']+)["']/i) || [])[1];
      if (href && new URL(dec(href), u).hostname.replace(/^www\./, '') === new URL(u).hostname.replace(/^www\./, '')) { const fu = new URL(dec(href), u).href; const f = await get(fu); if (/<(rss|feed|rdf:RDF)[\s>]/i.test(f.slice(0, 2000))) { console.log('feed trovato:', fu); return f; } }
      last = new Error('non è un feed');
    } catch (e) { last = e; }
  }
  throw last || new Error('nessun indirizzo');
}
await Promise.all(FEEDS.map(async ([src, lang, url]) => {
  try { const got = parse(await getFeed(url), src, lang).filter(x => now - x.d < MAX_AGE && x.d < now + 3600e3); items.push(...got); report.push(`${src}: ${got.length}`); }
  catch (e) { report.push(`${src}: ERRORE ${e.message}`); }
}));
console.log(report.sort().join('\n'));
console.log(`Scartate perché non sui videogiochi: ${skipped.length}\n` + skipped.slice(0, 80).join('\n'));

// doppioni esatti (stesso link)
const seen = new Set(); items = items.filter(x => !seen.has(x.u) && seen.add(x.u));
items.sort((a, b) => b.d - a.d);

// gruppi: una notizia entra in un gruppo solo se somiglia alla notizia che lo ha aperto (niente catene di somiglianze
// che unirebbero cose diverse), con almeno 3 parole importanti in comune e al massimo una notizia per testata
const T = items.map(x => toks(x.t));
const heads = [], group = items.map((_, i) => i);
for (let i = items.length - 1; i >= 0; i--) {
  let best = -1, bestScore = 0;
  for (const h of (items[i].k === 'n' ? heads : [])) {
    if (items[h].k !== 'n' || Math.abs(items[i].d - items[h].d) > 36 * 3600e3) continue;
    if (items.some((x, j) => group[j] === h && x.s === items[i].s)) continue;
    const a = T[i], b = new Set(T[h]); const common = a.filter(w => b.has(w)).length;
    const ratio = common / Math.max(1, Math.min(a.length, b.size));
    if (common >= 3 && ratio >= .5 && ratio > bestScore) { best = h; bestScore = ratio; }
  }
  if (best >= 0) group[i] = best; else heads.push(i);
}
const root = i => group[i];
const clusters = new Map();
items.forEach((x, i) => { const r = root(i); (clusters.get(r) || clusters.set(r, []).get(r)).push(i); });
items.forEach((x, i) => { x.c = root(i); });
// importanza: quante testate diverse ne parlano, con un calo per le ore passate
const top = [...clusters.values()].map(ix => {
  const srcs = new Set(ix.map(i => items[i].s)), newest = Math.max(...ix.map(i => items[i].d));
  const ageH = (now - newest) / 3600e3;
  return { ix, n: srcs.size, score: srcs.size * 10 - ageH * .8 };
}).filter(c => c.n >= 2).sort((a, b) => b.score - a.score).slice(0, 12)
  .map(c => ({ c: items[c.ix[0]].c, n: c.n }));

const out = { updated: new Date().toISOString(), sources: FEEDS.map(f => f[0]), top, items: items.slice(0, 400) };
await writeFile('news.json', JSON.stringify(out));
console.log('Notizie:', items.length, 'importanti:', top.length, 'tipi:', JSON.stringify(items.reduce((a, x) => (a[x.k] = (a[x.k] || 0) + 1, a), {})));
for (const x of items.filter(x => x.k !== 'n').slice(0, 40)) console.log(x.k, x.s, '·', x.t);
