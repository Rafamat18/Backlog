// Negozio 3D del backlog: una sala esplorabile in prima persona con i giochi in attesa sugli scaffali.
// Si apre da openShop3D() in index.html, che passa i giochi già pronti (copertine, prezzi, misure delle custodie).
import * as THREE from './vendor/three/three.module.js';

const ROOM = { w: 14, d: 18, h: 3.6 };          // metri (la profondità si adatta al numero di giochi)
const UNIT_W = 2, UNIT_H = 2.15, UNIT_D = .42;  // modulo di scaffale
const ROWS = [.42, .86, 1.3, 1.74];             // altezza dei ripiani usati
const ROW_PREF = [2, 1, 3, 0];                 // prima i ripiani all'altezza degli occhi
const SCALE = 1.55;                             // custodie un po' più grandi del vero, per leggerle da lontano
const EYE = 1.62;

let state = null;

export async function openShop(api) {
  if (state) closeShop();
  const root = document.createElement('section');
  root.id = 'shop3d'; root.className = 'shop3d';
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Negozio 3D del backlog');
  root.innerHTML = `
    <canvas></canvas>
    <div class="sh-top">
      <button class="sh-x" data-sh="close" aria-label="Esci dal negozio">‹ Esci</button>
      <div class="sh-title"><b>${esc(api.title)}</b><small>${esc(api.subtitle)}</small></div>
    </div>
    <div class="sh-aisles" role="group" aria-label="Vai al reparto"></div>
    <div class="sh-hint">Trascina per guardarti intorno · usa la levetta o tocca il pavimento per camminare · tocca un gioco</div>
    <div class="sh-stick" aria-hidden="true"><i></i></div>
    <div class="sh-card" hidden></div>
    <div class="sh-load"><span></span><small>Sto sistemando gli scaffali…</small></div>`;
  document.body.append(root);
  requestAnimationFrame(() => root.classList.add('open'));

  const canvas = root.querySelector('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1b1a20');
  scene.fog = new THREE.Fog('#1b1a20', 18, 30);
  const camera = new THREE.PerspectiveCamera(62, 1, .05, 60);

  planRoom(api.games);
  state = { api, root, renderer, scene, camera, boxes: [], floor: null, colliders: [], aisles: [], disposables: [],
    yaw: 0, pitch: -.05, pos: new THREE.Vector3(0, EYE, ROOM.d / 2 - 1.4), vel: new THREE.Vector3(), target: null,
    keys: {}, stick: null, selected: null, raf: 0, last: performance.now(), dirty: true, loaded: 0 };

  buildRoom();
  layoutShelves(api.games);
  buildAisleChips();
  bindInput();
  resize();
  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', onVis);
  loop();
  loadTextures(api.games).then(() => root.querySelector('.sh-load')?.classList.add('done'));
  setTimeout(() => root.querySelector('.sh-hint')?.classList.add('fade'), 5000);
}

export function closeShop() {
  const s = state; if (!s) return;
  state = null;
  cancelAnimationFrame(s.raf);
  removeEventListener('resize', resize);
  removeEventListener('keydown', onKey); removeEventListener('keyup', onKey);
  document.removeEventListener('visibilitychange', onVis);
  s.root.classList.remove('open');
  setTimeout(() => {
    s.scene.traverse(o => { o.geometry?.dispose?.(); [].concat(o.material || []).forEach(m => { m.map?.dispose?.(); m.dispose?.(); }); });
    s.disposables.forEach(d => d.dispose?.());
    s.renderer.dispose(); s.renderer.forceContextLoss?.();
    s.root.remove();
  }, 380);
  s.api.onClose?.();
}

// quanti moduli servono: la sala è più corta se i giochi sono pochi
function groupsOf(games) {
  const groups = [];
  for (const g of games) { let gr = groups.find(x => x.plat === g.platform); if (!gr) groups.push(gr = { plat: g.platform, name: g.platName, items: [] }); gr.items.push(g); }
  return groups.sort((a, b) => b.items.length - a.items.length);
}
const perRow = g => Math.max(1, Math.floor((UNIT_W - .14 + .05) / (g.dims.w * SCALE + .05)));
function unitsFor(gr) { const pr = perRow(gr.items[0]); return Math.ceil(gr.items.length / (pr * ROWS.length)); }
function planRoom(games) {
  const U = groupsOf(games).reduce((n, gr) => n + unitsFor(gr), 0);
  // fondo (4 moduli) + pareti laterali; oltre servono anche le isole
  ROOM.d = U <= 4 ? 9 : U <= 8 ? 11 : U <= 14 ? 14 : 18;
}

// ---------------------------------------------------------------- stanza
function buildRoom() {
  const { scene } = state;
  const W = ROOM.w, D = ROOM.d, H = ROOM.h;

  // pavimento a piastrelle bianche e nere un po' consumate, da vecchio negozio di videogiochi
  const floorTex = canvasTex(512, 512, (c, w, h) => {
    const n = 8, s = w / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const dark = (x + y) % 2;
      c.fillStyle = dark ? '#2a2a30' : '#e9e6df'; c.fillRect(x * s, y * s, s, s);
      c.fillStyle = dark ? 'rgba(255,255,255,.03)' : 'rgba(0,0,0,.05)';
      for (let k = 0; k < 40; k++) c.fillRect(x * s + Math.random() * s, y * s + Math.random() * s, 2, 2);
    }
    c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 2;
    for (let i = 0; i <= n; i++) { c.beginPath(); c.moveTo(i * s, 0); c.lineTo(i * s, h); c.moveTo(0, i * s); c.lineTo(w, i * s); c.stroke(); }
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(W / 2.4, D / 2.4);
  floorTex.anisotropy = state.renderer.capabilities.getMaxAnisotropy();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: floorTex, roughness: .55, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2; floor.name = 'floor';
  scene.add(floor); state.floor = floor;

  // pareti: intonaco scuro sopra, fascia colorata e battiscopa
  const wallTex = canvasTex(256, 512, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#454c72'); g.addColorStop(.62, '#4a5280'); g.addColorStop(.63, '#e3402f'); g.addColorStop(.67, '#e3402f'); g.addColorStop(.672, '#1f2236'); g.addColorStop(.96, '#1f2236'); g.addColorStop(.962, '#111'); g.addColorStop(1, '#111');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  wallTex.wrapS = THREE.RepeatWrapping;
  const wallMat = (len) => { const t = wallTex.clone(); t.needsUpdate = true; t.repeat.set(len / 2, 1); state.disposables.push(t); return new THREE.MeshStandardMaterial({ map: t, roughness: .9 }); };
  const wall = (len, x, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(len, H), wallMat(len)); m.position.set(x, H / 2, z); m.rotation.y = ry; scene.add(m); };
  wall(W, 0, -D / 2, 0); wall(W, 0, D / 2, Math.PI); wall(D, -W / 2, 0, Math.PI / 2); wall(D, W / 2, 0, -Math.PI / 2);

  // soffitto con pannelli luminosi
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: '#d9d8d4', roughness: 1 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.y = H; scene.add(ceil);
  const panelMat = new THREE.MeshBasicMaterial({ color: '#fffaf0' });
  for (let x = -4; x <= 4; x += 4) for (let z = -D / 2 + 2; z <= D / 2 - 1.5; z += 3) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.2, .6), panelMat); p.rotation.x = Math.PI / 2; p.position.set(x, H - .01, z); scene.add(p);
  }

  // luci
  scene.add(new THREE.HemisphereLight('#fff6e8', '#3a3340', 1.15));
  scene.add(new THREE.AmbientLight('#ffffff', .35));
  const sun = new THREE.DirectionalLight('#fff4e0', .7); sun.position.set(3, 6, 4); scene.add(sun);
  for (const [x, z] of [[-4, -D / 2 + 3], [4, -D / 2 + 3], [-4, D / 2 - 4], [4, D / 2 - 4], [0, 0]]) { const l = new THREE.PointLight('#fff1dc', 7, 9, 1.6); l.position.set(x, H - .3, z); scene.add(l); }

  // insegna al neon sul fondo
  const sign = canvasTex(1024, 256, (c, w, h) => {
    c.fillStyle = '#0d0d14'; roundRect(c, 6, 6, w - 12, h - 12, 26); c.fill();
    c.font = '900 118px -apple-system, "Helvetica Neue", Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = '#ff3d6e'; c.shadowBlur = 34; c.fillStyle = '#ffd1dd'; c.fillText('BACKLOG', w / 2 - 120, h / 2 + 6);
    c.shadowColor = '#33d6ff'; c.fillStyle = '#d6f6ff'; c.font = '800 70px -apple-system, "Helvetica Neue", Arial, sans-serif'; c.fillText('GAMES', w / 2 + 300, h / 2 + 8);
  });
  const signM = new THREE.Mesh(new THREE.PlaneGeometry(3.2, .8), new THREE.MeshBasicMaterial({ map: sign, transparent: true }));
  signM.position.set(0, 3.05, -D / 2 + .02); scene.add(signM);
  const glow = new THREE.PointLight('#ff4f7d', 4, 5, 2); glow.position.set(0, 2.7, -D / 2 + .6); scene.add(glow);

  // bancone della cassa vicino all'ingresso, con registratore e tappetino
  const counterMat = new THREE.MeshStandardMaterial({ color: '#c8352a', roughness: .5 });
  const topMat = new THREE.MeshStandardMaterial({ color: '#e8e4dc', roughness: .35 });
  const cx = W / 2 - 2.2, cz = D / 2 - 3.2;
  addBox(1.1, 1, 2.4, counterMat, cx, .5, cz);
  addBox(1.2, .05, 2.5, topMat, cx, 1.025, cz);
  addBox(.42, .26, .38, new THREE.MeshStandardMaterial({ color: '#2b2b30', roughness: .4 }), cx, 1.18, cz - .6);
  addBox(.36, .2, .03, new THREE.MeshStandardMaterial({ color: '#0f1d14', emissive: '#1f7a3e', emissiveIntensity: .9 }), cx - .05, 1.36, cz - .6).rotation.y = -Math.PI / 2;
  state.colliders.push(box2(cx, cz, .7, 1.35));
  const cashSign = canvasTex(512, 128, (c, w, h) => { c.fillStyle = '#ffd23f'; roundRect(c, 0, 0, w, h, 20); c.fill(); c.fillStyle = '#1a1a1a'; c.font = '900 64px -apple-system, Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('CASSA', w / 2, h / 2 + 4); });
  const cs = new THREE.Mesh(new THREE.PlaneGeometry(1, .25), new THREE.MeshBasicMaterial({ map: cashSign }));
  cs.position.set(cx - .56, .75, cz); cs.rotation.y = -Math.PI / 2; scene.add(cs);

  // tappeto d'ingresso
  const rug = canvasTex(512, 256, (c, w, h) => { c.fillStyle = '#3b1f4a'; c.fillRect(0, 0, w, h); c.strokeStyle = '#ffd23f'; c.lineWidth = 10; c.strokeRect(18, 18, w - 36, h - 36); c.fillStyle = '#ffd23f'; c.font = '900 52px -apple-system, Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('PRESS START', w / 2, h / 2 + 2); });
  const rugM = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.5), new THREE.MeshStandardMaterial({ map: rug, roughness: 1 }));
  rugM.rotation.x = -Math.PI / 2; rugM.position.set(0, .004, D / 2 - 1.1); scene.add(rugM);
}

function addBox(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); state.scene.add(m); return m;
}
const box2 = (x, z, hw, hd) => ({ x0: x - hw, x1: x + hw, z0: z - hd, z1: z + hd });

// ---------------------------------------------------------------- scaffali
// Percorso dei moduli: parete sinistra (dall'ingresso al fondo), parete di fondo, parete destra (dal fondo all'ingresso),
// poi isole centrali a due facce. Ogni modulo ha una posizione, un orientamento e la direzione verso la sala.
function slotPath() {
  const W = ROOM.w, D = ROOM.d, out = [];
  const inset = UNIT_D / 2 + .02;
  // parete di fondo, quella che si vede entrando: dal centro verso i lati
  const backXs = [];
  for (let x = -W / 2 + 1.1 + UNIT_W / 2; x <= W / 2 - 1.1 - UNIT_W / 2 + .01; x += UNIT_W) backXs.push(x);
  backXs.sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
  for (const x of backXs) out.push({ x, z: -D / 2 + inset, ry: 0 });
  // pareti laterali, alternando sinistra e destra dal fondo verso l'ingresso
  for (let z = -D / 2 + 1.3 + UNIT_W / 2; z <= D / 2 - 2.6 - UNIT_W / 2 + .01; z += UNIT_W) {
    out.push({ x: -W / 2 + inset, z, ry: Math.PI / 2 });
    if (z <= D / 2 - 5 - UNIT_W / 2) out.push({ x: W / 2 - inset, z, ry: -Math.PI / 2 });   // a destra c'è la cassa
  }
  // isole centrali (due facce ciascuna)
  for (const z of [-D / 2 + 4, -D / 2 + 6.6, -D / 2 + 9.2].filter(z => z < D / 2 - 4)) for (const x of [-2.2, 2.2]) { out.push({ x, z: z - .23, ry: Math.PI, island: true }); out.push({ x, z: z + .23, ry: 0, island: true }); }
  return out;
}

function layoutShelves(games) {
  const { scene } = state;
  const wood = new THREE.MeshStandardMaterial({ color: '#d9cdb6', roughness: .75 });
  const metal = new THREE.MeshStandardMaterial({ color: '#3a3d48', roughness: .4, metalness: .6 });
  const back = new THREE.MeshStandardMaterial({ color: '#f1eee7', roughness: .95 });

  // gruppi per piattaforma, ogni gruppo riempie moduli interi (così ogni reparto ha la sua insegna)
  const groups = groupsOf(games);

  const path = slotPath();
  let si = 0;
  const usedIslands = new Set();
  for (const gr of groups) {
    let k = 0, first = true;
    while (k < gr.items.length && si < path.length) {
      const slot = path[si++];
      const unit = new THREE.Group(); unit.position.set(slot.x, 0, slot.z); unit.rotation.y = slot.ry; scene.add(unit);
      if (slot.island) usedIslands.add(`${slot.x}:${Math.round(slot.z)}`);
      // struttura del modulo
      unit.add(mesh(new THREE.BoxGeometry(UNIT_W, UNIT_H, .03), back, 0, UNIT_H / 2, -UNIT_D / 2 + .015));
      for (const sx of [-UNIT_W / 2 + .02, UNIT_W / 2 - .02]) unit.add(mesh(new THREE.BoxGeometry(.04, UNIT_H, UNIT_D), metal, sx, UNIT_H / 2, 0));
      unit.add(mesh(new THREE.BoxGeometry(UNIT_W, .12, UNIT_D), metal, 0, .06, 0));
      for (const y of ROWS) unit.add(mesh(new THREE.BoxGeometry(UNIT_W - .06, .025, UNIT_D - .04), wood, 0, y - .0125, .01));
      // insegna del reparto sopra il modulo (solo il primo di ogni gruppo, gli altri hanno una fascia colorata)
      const head = canvasTex(512, 96, (c, w, h) => {
        c.fillStyle = platColor(gr.plat); c.fillRect(0, 0, w, h);
        c.fillStyle = '#fff'; c.font = `900 ${first ? 52 : 40}px -apple-system, "Helvetica Neue", Arial`; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText((first ? gr.name : gr.name).toUpperCase(), w / 2, h / 2 + 3);
      });
      unit.add(mesh(new THREE.PlaneGeometry(UNIT_W, .38), new THREE.MeshBasicMaterial({ map: head }), 0, UNIT_H + .19, -UNIT_D / 2 + .06));
      if (first) state.aisles.push({ name: gr.name, plat: gr.plat, slot, n: gr.items.length });
      first = false;
      // giochi sui ripiani, di fronte, con il cartellino del prezzo: divisi in parti uguali, prima all'altezza degli occhi
      const pr = perRow(gr.items[k]), here = Math.min(gr.items.length - k, pr * ROWS.length);
      const nRows = Math.ceil(here / pr), each = Math.ceil(here / nRows);
      for (const ri of ROW_PREF.slice(0, nRows).sort((a, b) => b - a)) {
        const y = ROWS[ri];
        const row = gr.items.slice(k, k + each); k += row.length;
        if (!row.length) break;
        const used = row.reduce((a, g) => a + g.dims.w * SCALE + .05, 0);
        let x = -used / 2 + .025;
        for (const g of row) {
          const bw = g.dims.w * SCALE, bh = g.dims.h * SCALE, bd = Math.max(.012, g.dims.d * SCALE);
          const side = new THREE.MeshStandardMaterial({ color: g.dims.c || '#222', roughness: .45 });
          const front = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: .4, map: fallbackTex(g) });
          const bx = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), [side, side, side, side, front, side]);
          // appoggiate quasi dritte, leggermente inclinate all'indietro
          bx.position.set(x + bw / 2, y + bh / 2 + .002, -.02);
          bx.rotation.x = -.06;
          bx.userData = { g, front, home: bx.position.clone(), homeRot: bx.rotation.clone() };
          unit.add(bx); state.boxes.push(bx);
          const tag = priceTag(g);
          tag.position.set(x + bw / 2, y - .05, UNIT_D / 2 - .005);
          unit.add(tag);
          x += bw + .05;
        }
      }
      if (slot.island) state.colliders.push(box2(slot.x, slot.z + (slot.ry === 0 ? -.23 : .23), UNIT_W / 2 + .05, .5));
    }
  }
  // isole non usate: tavoli espositivi con poster al posto degli scaffali vuoti
  for (let n = si; n < path.length; n++) {
    const slot = path[n];
    if (slot.island) continue;
    const poster = canvasTex(256, 360, (c, w, h) => {
      const hue = (n * 47) % 360; const g = c.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, `hsl(${hue} 70% 55%)`); g.addColorStop(1, `hsl(${(hue + 60) % 360} 70% 35%)`);
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.fillStyle = 'rgba(255,255,255,.92)'; c.font = '900 34px -apple-system, Arial'; c.textAlign = 'center';
      c.fillText(['PROSSIMAMENTE', 'NUOVI ARRIVI', 'USATO GARANTITO', 'RETRO CORNER'][n % 4], w / 2, h - 40);
      c.globalAlpha = .25; for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(Math.random() * w, Math.random() * h * .7, 30 + Math.random() * 60, 0, 7); c.fill(); }
    });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(.9, 1.26), new THREE.MeshStandardMaterial({ map: poster, roughness: .6 }));
    const g = new THREE.Group(); g.position.set(slot.x, 1.55, slot.z); g.rotation.y = slot.ry; g.add(p); p.position.z = -UNIT_D / 2 + .02; scene.add(g);
  }
  // isole usate: collisioni già aggiunte; quelle vuote non esistono, la sala resta libera
}

function mesh(geo, mat, x, y, z) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; }

const PLAT_COL = { pc: '#30343f', ps5: '#1b4c9e', ps4: '#1d5fc4', ps3: '#2a2a2e', ps2: '#20232a', ps1: '#6b6f78', psp: '#4b5563', vita: '#1f5fc8', switch: '#e60012', switch2: '#c4000f', ds: '#7a7f8a', n3ds: '#c81f2c', gba: '#4b3b8f', gbc: '#6b4fa8', gb: '#5b6b3a', n64: '#2c7a3a', wii: '#3aa0d8', wiiu: '#1192d4', gc: '#5a4aa0', x360: '#118a11', xone: '#118a11', xsx: '#0e7a0e', xbox: '#1c6b1c', nes: '#b52a2a', snes: '#5b4fa0' };
const platColor = k => PLAT_COL[k] || '#3a3f4f';

function priceTag(g) {
  const p = g.price;
  const tex = canvasTex(256, 112, (c, w, h) => {
    c.fillStyle = p ? (p.sale ? '#ff3b30' : '#ffd23f') : '#d8d6d0'; roundRect(c, 2, 2, w - 4, h - 4, 14); c.fill();
    c.fillStyle = p?.sale ? '#fff' : '#141414'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `900 ${p ? 58 : 36}px -apple-system, "Helvetica Neue", Arial`;
    c.fillText(p ? p.txt : 'Prezzo n.d.', w / 2, h / 2 - (p?.sub ? 10 : 0));
    if (p?.sub) { c.font = '700 22px -apple-system, Arial'; c.fillText(p.sub, w / 2, h - 18); }
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(.2, .087), new THREE.MeshBasicMaterial({ map: tex }));
  return m;
}

// ---------------------------------------------------------------- copertine
function fallbackTex(g) {
  const tex = canvasTex(256, 360, (c, w, h) => {
    const hue = g.tint?.h ?? 220;
    const gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, `hsl(${hue} 45% 42%)`); gr.addColorStop(1, `hsl(${hue} 50% 18%)`);
    c.fillStyle = gr; c.fillRect(0, 0, w, h);
    c.fillStyle = platColor(g.platform); c.fillRect(0, 0, w, 40);
    c.fillStyle = '#fff'; c.font = '800 20px -apple-system, Arial'; c.textAlign = 'center'; c.fillText(g.platName.toUpperCase(), w / 2, 27);
    c.font = '800 30px -apple-system, Arial'; wrap(c, g.name, w / 2, h / 2, w - 30, 34);
  });
  return tex;
}
async function loadTextures(games) {
  const loader = new THREE.ImageLoader(); loader.setCrossOrigin('anonymous');
  const byUid = new Map(); state.boxes.forEach(b => byUid.set(b.userData.g.uid, b));
  let i = 0; const total = games.length;
  const bar = state.root.querySelector('.sh-load span');
  const one = async g => {
    for (const url of g.covers) {
      try {
        const img = await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('tempo')), 9000); loader.load(url, im => { clearTimeout(t); res(im); }, undefined, e => { clearTimeout(t); rej(e); }); });
        if (!state) return;
        const b = byUid.get(g.uid); if (!b) return;
        const tex = new THREE.Texture(img); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.needsUpdate = true;
        fitCover(tex, img, g.dims.w / g.dims.h);
        const old = b.userData.front.map; b.userData.front.map = tex; b.userData.front.needsUpdate = true; old?.dispose();
        state.dirty = true;
        return;
      } catch {}
    }
  };
  const queue = games.slice();
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length && state) { await one(queue.shift()); i++; if (bar) bar.style.width = Math.round(i / total * 100) + '%'; }
  }));
}
// ritaglia la copertina sul formato della custodia senza deformarla
function fitCover(tex, img, ratio) {
  const r = img.width / img.height;
  if (Math.abs(r - ratio) < .04) return;
  if (r > ratio) { const s = ratio / r; tex.repeat.set(s, 1); tex.offset.set((1 - s) / 2, 0); }
  else { const s = r / ratio; tex.repeat.set(1, s); tex.offset.set(0, (1 - s) / 2); }
}

// ---------------------------------------------------------------- reparti
function buildAisleChips() {
  const el = state.root.querySelector('.sh-aisles');
  el.innerHTML = state.aisles.map((a, n) => `<button data-aisle="${n}"><i style="background:${platColor(a.plat)}"></i>${esc(a.name)} <small>${a.n}</small></button>`).join('');
}
function goToAisle(n) {
  const a = state.aisles[n]; if (!a) return;
  const s = a.slot, dist = 2.3;
  // davanti al modulo, guardandolo
  const nx = Math.sin(s.ry), nz = Math.cos(s.ry);
  state.target = { pos: new THREE.Vector3(s.x + nx * dist, EYE, s.z + nz * dist), yaw: Math.atan2(nx, nz), pitch: -.12 };
}

// ---------------------------------------------------------------- input
function bindInput() {
  const { root } = state;
  const canvas = root.querySelector('canvas');
  let drag = null;
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), yaw: state.yaw, pitch: state.pitch };
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const k = 0.0042;
    state.yaw = drag.yaw + (e.clientX - drag.sx) * k;
    state.pitch = clamp(drag.pitch + (e.clientY - drag.sy) * k * .8, -1.1, .9);
    state.target = state.target && !state.target.pos ? null : state.target;
    if (state.target?.yaw !== undefined) state.target = null;
    state.dirty = true;
  });
  canvas.addEventListener('pointerup', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy), dt = performance.now() - drag.t;
    drag = null;
    if (moved < 8 && dt < 450) tap(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointercancel', () => { drag = null; });

  // levetta virtuale
  const stick = root.querySelector('.sh-stick'), knob = stick.querySelector('i');
  let sid = null, c0 = null;
  stick.addEventListener('pointerdown', e => { e.stopPropagation(); sid = e.pointerId; stick.setPointerCapture(sid); const r = stick.getBoundingClientRect(); c0 = { x: r.left + r.width / 2, y: r.top + r.height / 2, R: r.width / 2 }; move(e); });
  const move = e => {
    if (e.pointerId !== sid) return;
    let dx = e.clientX - c0.x, dy = e.clientY - c0.y; const L = Math.hypot(dx, dy), m = c0.R * .62;
    if (L > m) { dx *= m / L; dy *= m / L; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    state.stick = { x: dx / m, y: dy / m }; state.target = null;
  };
  stick.addEventListener('pointermove', move);
  const end = e => { if (e.pointerId !== sid) return; sid = null; state.stick = null; knob.style.transform = ''; };
  stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-sh]'); const a = e.target.closest('[data-aisle]');
    if (a) { goToAisle(+a.dataset.aisle); return; }
    if (!b) return;
    const act = b.dataset.sh;
    if (act === 'close') closeShop();
    if (act === 'deselect') deselect();
    if (act === 'open' && state.selected) { const uid = state.selected.userData.g.uid; closeShop(); setTimeout(() => openAfter(uid), 0); }
    if (act === 'buy' && state.selected) { const u = state.selected.userData.g.price?.url; if (u) open(u, '_blank', 'noopener'); }
  });
  addEventListener('keydown', onKey); addEventListener('keyup', onKey);
}
let openAfterFn = null;
function openAfter(uid) { openAfterFn?.(uid); }
export function onOpenGame(fn) { openAfterFn = fn; }

function onKey(e) {
  if (!state) return;
  if (e.type === 'keydown' && e.key === 'Escape') { if (state.selected) deselect(); else closeShop(); return; }
  state.keys[e.key.toLowerCase()] = e.type === 'keydown';
}
function onVis() { if (!state) return; if (document.hidden) cancelAnimationFrame(state.raf); else { state.last = performance.now(); loop(); } }

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function tap(x, y) {
  const r = state.renderer.domElement.getBoundingClientRect();
  ndc.set((x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, state.camera);
  const hits = ray.intersectObjects([...state.boxes, state.floor], false);
  const h = hits[0]; if (!h) return;
  if (h.object === state.floor) {
    if (state.selected) return deselect();
    const p = h.point; state.target = { pos: new THREE.Vector3(p.x, EYE, p.z) };
    return;
  }
  select(h.object);
}

function select(b) {
  if (state.selected === b) return;
  if (state.selected) putBack(state.selected);
  state.selected = b;
  b.userData.anim = 0;
  const g = b.userData.g, p = g.price;
  const card = state.root.querySelector('.sh-card');
  card.innerHTML = `<button class="sh-cx" data-sh="deselect" aria-label="Rimetti a posto">×</button>
    <div class="sh-cv">${g.covers[0] ? `<img alt="" src="${esc(g.covers[0])}" onerror="this.remove()">` : ''}</div>
    <div class="sh-ci"><small>${esc(g.platName)}${g.need ? ` · ${esc(g.need)}` : ''}</small><b>${esc(g.name)}</b>
      <p class="sh-pr">${p ? `<em class="${p.sale ? 'sale' : ''}">${esc(p.txt)}</em><span>${esc(p.where)}</span>` : '<span>Per le console non ci sono listini pubblici: trovi i negozi nella scheda.</span>'}</p>
      <div class="sh-cb"><button class="pill" data-sh="open">Apri la scheda</button>${p?.url ? '<button class="pill soft" data-sh="buy">Vai al negozio</button>' : ''}</div></div>`;
  card.hidden = false; requestAnimationFrame(() => card.classList.add('on'));
  state.dirty = true;
}
function deselect() {
  if (!state.selected) return;
  putBack(state.selected); state.selected = null;
  const card = state.root.querySelector('.sh-card'); card.classList.remove('on'); setTimeout(() => { if (!state?.selected) card.hidden = true; }, 250);
}
function putBack(b) { b.userData.anim = -1; }

// ---------------------------------------------------------------- ciclo
const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), camWorld = new THREE.Vector3();
function loop() {
  const s = state; if (!s) return;
  s.raf = requestAnimationFrame(loop);
  const now = performance.now(), dt = Math.min(.05, (now - s.last) / 1000); s.last = now;

  // movimento
  let mx = 0, mz = 0;
  if (s.stick) { mx = s.stick.x; mz = s.stick.y; }
  const k = s.keys;
  if (k.w || k.arrowup) mz -= 1; if (k.s || k.arrowdown) mz += 1; if (k.a || k.arrowleft) mx -= 1; if (k.d || k.arrowright) mx += 1;
  const speed = 2.6;
  if (mx || mz) {
    const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
    // avanti = -z ruotato di yaw
    s.vel.set((mx * cos + mz * sin) * speed, 0, (-mx * sin + mz * cos) * speed);
    s.target = null;
  } else if (s.target?.pos) {
    tmpV.copy(s.target.pos).sub(s.pos); tmpV.y = 0;
    const L = tmpV.length();
    if (L < .05) { s.vel.set(0, 0, 0); if (s.target.yaw === undefined) s.target = null; }
    else s.vel.copy(tmpV.multiplyScalar(Math.min(speed * 1.1, L * 3) / L));
    if (s.target?.yaw !== undefined) {
      let d = s.target.yaw - s.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      s.yaw += d * Math.min(1, dt * 5); s.pitch += (s.target.pitch - s.pitch) * Math.min(1, dt * 5);
      if (L < .05 && Math.abs(d) < .01) s.target = null;
    }
  } else s.vel.multiplyScalar(Math.max(0, 1 - dt * 10));
  if (s.vel.lengthSq() > 1e-5) { s.pos.addScaledVector(s.vel, dt); collide(s.pos); s.dirty = true; }

  s.camera.position.copy(s.pos);
  s.camera.rotation.set(0, 0, 0, 'YXZ');
  s.camera.rotation.y = s.yaw; s.camera.rotation.x = s.pitch;
  if (s.target || s.stick) s.dirty = true;

  // gioco preso dallo scaffale: avanza verso chi guarda e ruota un po'
  for (const b of s.boxes) {
    const u = b.userData; if (u.anim === undefined) continue;
    if (u.anim >= 0) {
      u.anim = Math.min(1, u.anim + dt * 3.2);
      const e = 1 - Math.pow(1 - u.anim, 3);
      b.position.set(u.home.x, u.home.y + .04 * e, u.home.z + .22 * e);
      b.rotation.set(u.homeRot.x * (1 - e), Math.sin(now / 900) * .18 * e, 0);
      s.dirty = true;
    } else {
      u.anim2 = (u.anim2 ?? 1) - dt * 3.5;
      const e = Math.max(0, u.anim2);
      b.position.lerpVectors(u.home, b.position, e);
      b.rotation.set(u.homeRot.x + (b.rotation.x - u.homeRot.x) * e, b.rotation.y * e, 0);
      if (e <= 0) { b.position.copy(u.home); b.rotation.copy(u.homeRot); delete u.anim; delete u.anim2; }
      s.dirty = true;
    }
  }
  if (s.selected) s.dirty = true;
  if (s.dirty) { s.renderer.render(s.scene, s.camera); s.dirty = false; }
}

function collide(p) {
  const m = .35;
  p.x = clamp(p.x, -ROOM.w / 2 + UNIT_D + m, ROOM.w / 2 - UNIT_D - m);
  p.z = clamp(p.z, -ROOM.d / 2 + UNIT_D + m, ROOM.d / 2 - m);
  for (const c of state.colliders) {
    if (p.x > c.x0 - m && p.x < c.x1 + m && p.z > c.z0 - m && p.z < c.z1 + m) {
      const dx0 = p.x - (c.x0 - m), dx1 = (c.x1 + m) - p.x, dz0 = p.z - (c.z0 - m), dz1 = (c.z1 + m) - p.z;
      const mn = Math.min(dx0, dx1, dz0, dz1);
      if (mn === dx0) p.x = c.x0 - m; else if (mn === dx1) p.x = c.x1 + m; else if (mn === dz0) p.z = c.z0 - m; else p.z = c.z1 + m;
    }
  }
}

function resize() {
  const s = state; if (!s) return;
  const w = s.root.clientWidth || innerWidth, h = s.root.clientHeight || innerHeight;
  s.renderer.setSize(w, h, false);
  s.camera.aspect = w / h; s.camera.fov = w < h ? 70 : 58; s.camera.updateProjectionMatrix();
  s.dirty = true;
}

// ---------------------------------------------------------------- utilità
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function wrap(c, text, x, y, max, lh) {
  const words = String(text).split(/\s+/), lines = []; let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (c.measureText(t).width > max && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  const L = lines.slice(0, 5); let yy = y - (L.length - 1) * lh / 2;
  for (const l of L) { c.fillText(l, x, yy); yy += lh; }
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
