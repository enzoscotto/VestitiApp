// Vestiti: wardrobe, garment page and settings.
import * as D from './db.js';
import * as Sync from './sync.js';
import { loadPhoto, photoBlob, release } from './image.js';
import { recognize, getLabels, modelSize } from './recognizer.js';
import { el, icon, capoEditor, capoTitle, resolve, seasonsOf, SEASONS } from './capo.js';

const $ = id => document.getElementById(id), app = $('app');
const PATH = {
  back: 'M14.5 5.5 8 12l6.5 6.5', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
function glyph(d) { const s = icon('plus'); s.firstChild.setAttribute('d', PATH[d] ?? d); s.classList.add('ic'); return s; }
const plus = () => { const s = icon('plus'); s.classList.add('ic'); return s; };
const button = (textContent, onclick, className = 'quiet') => el('button', { type: 'button', textContent, onclick, className });
const go = hash => { location.hash = hash; };

let toastTimer;
function toast(text, ms = 4000) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => { $('toast').hidden = true; }, ms);
}

/* ---- Photos ---- */
const urls = new Map();
/** Address of a photo for <img>; mini: small copy for the grid, made once. */
async function photoUrl(id, mini = false) {
  const key = mini ? id + '-mini' : id;
  if (urls.has(key)) return urls.get(key);
  let rec = await D.getPhoto(key);
  if (!rec) {
    const blob = (mini && (await D.getPhoto(id))?.blob) || await Sync.fetchPhoto(id);
    if (!blob) return '';
    if (mini) {
      const { canvas } = await loadPhoto(blob);
      rec = { blob: await photoBlob(canvas, 360) };
      release(canvas);
      await D.putPhoto(key, rec.blob, true);
    } else rec = { blob };
  }
  const url = URL.createObjectURL(rec.blob);
  urls.set(key, url);
  return url;
}
const picture = (id, alt, mini) => { const i = el('img', { alt, draggable: false }); photoUrl(id, mini).then(u => { if (u) i.src = u; }, () => {}); return i; };
const cover = it => it.drawing?.use ? it.drawing.photo : it.photos[0].id;

/* ---- New garments ---- */
const UNKNOWN = { category: [{ name: 'Maglietta', p: 0 }], pattern: [{ name: 'Tinta unita', p: 0 }], style: [{ name: 'Casual', p: 0 }] };
let working = false;

/** Every photo is saved at once; the recognition comes after and can be interrupted. */
async function addPhotos(files) {
  const made = [], failed = [];
  for (const file of files) {
    toast(`Salvo la foto ${made.length + failed.length + 1} di ${files.length}…`, 0);
    try {
      const { canvas } = await loadPhoto(file), id = D.uid(), photo = `${id}-0`;
      await D.putPhoto(photo, await photoBlob(canvas, 1024));
      release(canvas);
      const it = {
        id, createdAt: new Date().toISOString(), photos: [{ id: photo, detail: false, colors: [], shades: [] }],
        auto: UNKNOWN, text: '', manual: {}, confirmed: false, neverAsk: false, pending: true, tries: 0,
      };
      await D.saveItem(it, { quiet: true });
      made.push(it);
    } catch (e) { failed.push(e.message); }
  }
  toast(failed.length ? `Foto non salvate: ${failed.length}. ${failed[0]}` : '', failed.length ? 6000 : 1);
  render();
  await processPending();
  if (made.length === 1 && D.item(made[0].id) && !location.hash.includes('capo/')) go(`#/capo/${made[0].id}`);
}

async function processPending() {
  if (working) return;
  working = true;
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  let it, problem = null;
  while ((it = [...D.state.items].reverse().find(i => i.pending))) {
    const left = D.state.items.filter(i => i.pending).length;
    // If Safari closes the page while recognizing the same photo twice, that garment is filled in by hand.
    it.tries++;
    if (it.tries > 2) { Object.assign(it, { pending: false, byHand: true }); await D.saveItem(it, { quiet: true }); continue; }
    await D.saveItem(it, { quiet: true });
    toast(left > 1 ? `Riconosco i capi: ne mancano ${left}` : 'Riconosco il capo…', 0);
    try {
      const { canvas } = await loadPhoto((await D.getPhoto(it.photos[0].id)).blob);
      const r = await recognize(canvas, { onProgress: p => toast(`Preparo il riconoscimento, ${modelSize} MB solo la prima volta: ${Math.round(p * 100)}%`, 0) });
      release(canvas);
      Object.assign(it.photos[0], { colors: r.colors, shades: r.shades });
      if (r.auto) it.auto = r.auto; else { it.byHand = true; problem = r.error; }
    } catch (e) { it.byHand = true; problem = e.message; it.photos[0].colors = it.photos[0].shades = [{ name: 'Grigio', hex: '#8a8a8c', share: 1, x: 0.5, y: 0.5 }]; }
    it.pending = false;
    if (D.item(it.id)) await D.saveItem(it);
    render();
  }
  lock?.release();
  working = false;
  toast(problem ? `Riconoscimento non riuscito: ${problem}. Puoi compilare a mano.` : '', problem ? 8000 : 1);
}

/** Close-up added from the garment page. */
async function addDetail(it, file) {
  try {
    toast('Leggo il dettaglio…', 0);
    const { canvas } = await loadPhoto(file), id = `${it.id}-${D.uid()}`;
    await D.putPhoto(id, await photoBlob(canvas, 1024));
    const r = await recognize(canvas, { detail: true });
    release(canvas);
    it.photos.push({ id, detail: true, colors: r.colors, shades: r.shades, ...(r.auto && { pattern: r.auto.pattern[0] }) });
    await D.saveItem(it);
    toast('Dettaglio aggiunto', 2000);
    return true;
  } catch (e) { toast(`Dettaglio non aggiunto: ${e.message}`); return false; }
}

/* ---- Drawing made by the PC ---- */
async function askDrawing(it, note = '') {
  const v = resolve(it);
  it.request = {
    id: D.uid(), at: new Date().toISOString(), state: 'attesa', category: v.category, pattern: v.pattern,
    colors: v.colors.map(({ name, hex }) => ({ name, hex })), text: it.text, note,
    told: !!(it.text || it.manual.colors || it.manual.pattern), photos: it.photos.map(p => p.id),
  };
  await D.saveItem(it);
}
function drawingState(it) {
  if (it.request?.state === 'attesa') return Sync.config() ? 'In attesa del PC' : 'Da ridisegnare';
  if (it.request?.state === 'errore') return 'Disegno non riuscito';
  return '';
}

/* ---- Wardrobe ---- */
const GROUPS = {
  Sopra: ['Maglietta', 'Canotta', 'Polo', 'Camicia', 'Top o blusa', 'Maglione', 'Felpa', 'Cardigan'],
  Giacche: ['Blazer', 'Giacca', 'Piumino', 'Cappotto', 'Gilet'],
  Sotto: ['Jeans', 'Pantaloni', 'Pantaloni sportivi', 'Pantaloncini', 'Gonna'],
  Interi: ['Vestito', 'Tuta intera'], Scarpe: ['Sneakers', 'Scarpe eleganti', 'Stivali', 'Sandali'],
};
let filter = 'Tutti', homeScroll = 0;

function home() {
  const items = D.state.items, group = it => Object.keys(GROUPS).find(g => GROUPS[g].includes(resolve(it).category));
  const todo = items.filter(i => !i.confirmed);
  const tabs = ['Tutti', ...(todo.length ? ['Da controllare'] : []), ...Object.keys(GROUPS).filter(g => items.some(i => i.confirmed && group(i) === g))];
  if (!tabs.includes(filter)) filter = 'Tutti';
  const shown = filter === 'Tutti' ? items : filter === 'Da controllare' ? todo : items.filter(i => i.confirmed && group(i) === filter);
  const count = items.length === 1 ? '1 capo' : `${items.length} capi`;
  const chips = el('div', { className: 'chips' }, ...tabs.map(t => {
    const b = button(t === 'Da controllare' ? `${t} ${todo.length}` : t, () => { filter = t; render(); }, '');
    b.setAttribute('aria-pressed', t === filter);
    return b;
  }));
  const s = Sync.status;
  const line = s.text || (!Sync.config() && items.length ? 'I capi sono solo su questo telefono.' : '');
  return [
    el('header', { className: 'top' }, el('div', {}, el('h1', { textContent: 'Armadio' }), el('p', { textContent: items.length ? count : 'Ancora vuoto' })),
      el('div', { className: 'acts' },
        el('button', { type: 'button', className: 'square', ariaLabel: 'Impostazioni', onclick: () => go('#/impostazioni') }, glyph('gear')),
        el('button', { type: 'button', className: 'square dark', ariaLabel: 'Aggiungi capi', onclick: () => $('files').click() }, plus()))),
    ...(line ? [el('button', { type: 'button', className: 'syncline' + (s.error ? ' bad' : ''), textContent: line, onclick: () => go('#/impostazioni') })] : []),
    ...(items.length ? [chips, el('div', { className: 'grid' }, ...shown.map(tile))] : [empty()]),
  ];
}
function tile(it) {
  const img = picture(cover(it), '', true);
  const state = it.pending ? 'Riconoscimento…' : !it.confirmed ? 'Da controllare' : drawingState(it);
  return el('button', { type: 'button', className: 'tile' + (it.drawing?.use ? ' drawn' : ''), onclick: () => go(`#/capo/${it.id}`) },
    el('span', { className: 'ph' }, img), el('b', { textContent: it.pending ? 'Nuovo capo' : capoTitle(it) }),
    ...(state ? [el('small', { textContent: state })] : [el('small', { className: 'tones' }, ...resolve(it).colors.map(c => { const i = el('i'); i.style.background = c.hex; return i; }))]));
}
function empty() {
  const box = el('div', { className: 'empty' }, el('h2', { textContent: 'Aggiungi il primo capo' }),
    el('p', { textContent: 'Fotografa un capo steso o appeso, intero e con buona luce. Puoi anche scegliere molte foto insieme, una per capo.' }),
    button('Scegli le foto', () => $('files').click(), 'primary'));
  const old = trial();
  if (old.length) box.append(el('p', { textContent: old.length === 1 ? 'Nella prova hai già confermato 1 capo.' : `Nella prova hai già confermato ${old.length} capi.` }), button('Portali nell’armadio', importTrial));
  return box;
}

/* ---- Garments confirmed in the test page ---- */
function trial() {
  try { return JSON.parse(localStorage.getItem('vestiti-prova-risultati')).capi.filter(r => r.confirmed && r.photos?.every(p => p.id)); } catch { return []; }
}
async function importTrial() {
  const { getPhoto } = await import('./photos.js');
  let n = 0;
  for (const r of trial().reverse()) {
    const blobs = await Promise.all(r.photos.map(p => getPhoto(p.id).catch(() => null)));
    if (blobs.some(b => !b)) continue;
    const id = D.uid();
    const photos = r.photos.map((p, i) => ({ ...p, id: `${id}-${i}` }));
    for (const [i, p] of photos.entries()) await D.putPhoto(p.id, blobs[i]);
    const it = { id, createdAt: new Date(Date.now() + n).toISOString(), photos, auto: r.auto, text: r.text, manual: r.manual, confirmed: true, neverAsk: false };
    await askDrawing(it); n++;
  }
  toast(n ? `Capi aggiunti: ${n}` : 'Le foto della prova non ci sono più');
  render();
}

/* ---- Garment page ---- */
let editing = null;
async function garment(it) {
  const { groups } = await getLabels();
  const top = title => el('header', { className: 'top page' }, el('button', { type: 'button', className: 'square bare', ariaLabel: 'Torna all’armadio', onclick: () => go('#/') }, glyph('back')), el('h1', { textContent: title }));
  if (it.pending) return [top('Nuovo capo'), el('div', { className: 'hero' }, picture(it.photos[0].id, 'Foto del capo')), el('p', { className: 'small', textContent: 'Riconoscimento in corso…' })];
  const editor = () => capoEditor(it, {
    labels: { category: groups.categoria.map(l => l.name), pattern: groups.fantasia.map(l => l.name) },
    photoUrl: (r, i) => photoUrl(r.photos[i].id), addDetail,
    confirmText: () => it.drawing || it.request ? 'Conferma' : 'Conferma e ridisegna',
    changed: () => D.saveItem(it),
    async confirmed() {
      const first = !it.request;
      editing = null;
      if (first) await askDrawing(it);
      // With many garments to check, the next one opens by itself.
      const rest = D.state.items.filter(i => !i.confirmed && !i.pending);
      if (first && rest.length) { toast(rest.length === 1 ? 'Confermato. Ne resta 1' : `Confermato. Ne restano ${rest.length}`, 2000); go(`#/capo/${rest[0].id}`); }
      else { render(); scrollTo(0, 0); }
    },
    async remove() { await D.removeItem(it); go('#/'); },
  });
  if (!it.confirmed || editing === it.id) return [top(it.confirmed ? 'Modifica' : 'È giusto?'), editor()];

  const v = resolve(it), hero = el('div', { className: 'hero' + (it.drawing?.use ? ' drawn' : '') }, picture(cover(it), capoTitle(it)));
  const out = [top(capoTitle(it)), hero];
  if (it.drawing) {
    const pick = use => { const b = button(use ? 'Disegno' : 'Foto vera', async () => { it.drawing.use = use; await D.saveItem(it); render(); }, ''); b.setAttribute('aria-pressed', it.drawing.use === use); return b; };
    out.push(el('div', { className: 'seg' }, pick(true), pick(false)));
  }
  const note = el('textarea', { className: 'words', rows: 2, placeholder: 'Es. il colletto è bianco, i bottoni sono scuri' });
  const wait = it.request?.state === 'attesa';
  out.push(el('section', { className: 'draw' },
    ...(wait ? [el('p', { textContent: Sync.config() ? 'In attesa del PC. Il disegno arriva qui da solo quando il PC è acceso e il programma è aperto.' : 'Per ridisegnare il capo collega GitHub nelle impostazioni.' })]
      : [
        ...(it.request?.state === 'errore' ? [el('p', { className: 'notice', textContent: `Il PC non è riuscito a ridisegnarlo: ${it.request.error}` })] : []),
        el('details', { className: 'box' }, el('summary', { textContent: it.drawing ? 'Il disegno non è fedele?' : 'Ridisegna su sfondo bianco' }),
          el('label', {}, 'Cosa correggere, facoltativo', note), button(it.drawing ? 'Rifai il disegno' : 'Ridisegna', async () => { await askDrawing(it, note.value.trim()); render(); })),
      ])));
  const dots = el('span', { className: 'dots' }, ...v.colors.map(c => { const s = el('i'); s.style.background = c.hex; return s; }), v.colors.map(c => c.name).join(', '));
  const now = seasonsOf(it);
  const seasons = el('div', { className: 'toggles' }, ...SEASONS.map(s => {
    const b = button(s, async () => { const cur = seasonsOf(it), next = SEASONS.filter(x => (x === s) !== cur.includes(x)); if (next.length) { it.seasons = next; await D.saveItem(it); render(); } }, '');
    b.setAttribute('aria-pressed', now.includes(s));
    return b;
  }));
  const keep = el('input', { type: 'checkbox', checked: it.neverAsk, role: 'switch', onchange: () => { it.neverAsk = keep.checked; D.saveItem(it); } });
  out.push(
    el('dl', { className: 'facts' }, el('dt', { textContent: 'Tipo' }), el('dd', { textContent: v.category }), el('dt', { textContent: 'Fantasia' }), el('dd', { textContent: v.pattern }), el('dt', { textContent: 'Colori' }), el('dd', {}, dots)),
    el('div', { className: 'group' }, el('div', { textContent: 'Stagioni' }), seasons),
    el('label', { className: 'switch' }, el('span', { textContent: 'Non chiedermi di scartarlo' }), keep),
    button('Modifica tipo, colori e foto', () => { editing = it.id; render(); scrollTo(0, 0); }));
  return out;
}

/* ---- Settings ---- */
async function settings() {
  const c = Sync.config(), s = Sync.status;
  const out = [el('header', { className: 'top page' }, el('button', { type: 'button', className: 'square bare', ariaLabel: 'Torna all’armadio', onclick: () => go('#/') }, glyph('back')), el('h1', { textContent: 'Impostazioni' }))];
  const box = el('section', { className: 'group' }, el('h2', { textContent: 'Copia su GitHub e disegni dal PC' }));
  if (c) {
    const last = D.state.meta.lastSync;
    box.append(el('p', { className: 'small', textContent: `Collegato a ${c.repo}.${last ? ` Ultimo aggiornamento: ${new Date(last).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' })}.` : ''}` }));
    if (s.text) box.append(el('p', { className: s.error ? 'notice' : 'small', textContent: s.text }));
    if (s.conflict) box.append(
      button('Tieni i dati di questo telefono', () => confirm('I dati su GitHub vengono sostituiti con quelli del telefono. Continuare?') && Sync.solve(false).then(render)),
      button('Usa i dati di GitHub', () => confirm('I capi su questo telefono vengono sostituiti con quelli di GitHub. Continuare?') && Sync.solve(true).then(render)));
    else box.append(button('Aggiorna adesso', () => { D.setMeta('dirty', true).then(Sync.run).then(render); }));
    box.append(button('Scollega', async () => { if (confirm('Scollegare GitHub da questo telefono? I capi restano qui e su GitHub.')) { await Sync.disconnect(); render(); } }));
  } else {
    const user = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] + '/vestiti-dati' : '';
    const repo = el('input', { type: 'text', value: user, placeholder: 'tuonome/vestiti-dati', autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
    const token = el('input', { type: 'password', autocomplete: 'off', placeholder: 'github_pat_…' });
    const bad = el('p', { className: 'notice', hidden: true });
    const ok = button('Collega', async () => {
      ok.disabled = true; ok.textContent = 'Controllo…'; bad.hidden = true;
      try {
        const found = await Sync.probe(repo.value, token.value);
        if (found.items?.length && D.state.items.length && !confirm(`Su GitHub ci sono già ${found.items.length} capi e su questo telefono ${D.state.items.length}. Vuoi sostituire quelli su GitHub con quelli del telefono?`)) throw new Error('Collegamento annullato: non è cambiato nulla');
        if (found.items?.length && !D.state.items.length) { await D.replaceItems(found.items); await D.setMeta('dirty', false); } else await D.setMeta('dirty', true);
        await Sync.connect(found.c, found.sha);
        render(); Sync.run().then(render);
      } catch (e) { bad.textContent = e.message; bad.hidden = false; ok.disabled = false; ok.textContent = 'Collega'; }
    }, 'primary');
    box.append(el('p', { className: 'small', textContent: 'Serve un token di GitHub limitato al solo repository privato dei dati, con permesso di lettura e scrittura su Contents. Resta su questo telefono.' }),
      el('label', {}, 'Repository privato', repo), el('label', {}, 'Token', token), bad, ok);
  }
  const e = await navigator.storage?.estimate?.().catch(() => null);
  out.push(box, el('section', { className: 'group' }, el('h2', { textContent: 'Su questo telefono' }),
    el('p', { className: 'small', textContent: `Capi: ${D.state.items.length}.${e ? ` Spazio usato: ${Math.round(e.usage / 1e6)} MB, compreso il riconoscimento.` : ''}` }),
    el('a', { href: 'prova.html', textContent: 'Apri la pagina di prova dei modelli' })));
  return out;
}

/* ---- Navigation ---- */
let turn = 0, page = '';
async function render() {
  const mine = ++turn, hash = location.hash || '#/', id = /^#\/capo\/(.+)$/.exec(hash)?.[1], it = id && D.item(id);
  if (page === '#/' && hash !== '#/') homeScroll = scrollY;
  const view = hash === '#/impostazioni' ? await settings() : it ? await garment(it) : home();
  if (mine !== turn) return;
  const moved = page !== hash;
  if (moved && page) editing = null;
  page = hash;
  app.className = hash === '#/' ? 'home' : 'inner';
  app.replaceChildren(...view);
  if (moved) scrollTo(0, hash === '#/' ? homeScroll : 0);
}
/** Something typed must not disappear because a drawing arrived in the meantime. */
const typing = () => app.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
const quietRender = () => { if (!typing() && !app.querySelector('.edit')) render(); };

$('files').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addPhotos(f).catch(x => toast(x.message)); };
addEventListener('hashchange', render);
Sync.onStatus(quietRender);
D.onChange(() => Sync.schedule());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') Sync.run(); });
addEventListener('online', () => Sync.run());
setInterval(() => { if (document.visibilityState === 'visible' && Sync.waiting().length && !Sync.status.conflict) Sync.run(); }, 20000);

try {
  await D.load();
  render();
  navigator.storage?.persist?.().catch(() => {});
  processPending();
  Sync.run();
} catch (e) { app.append(el('p', { className: 'notice', textContent: `L’app non riesce ad aprire i dati: ${e.message}` })); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
