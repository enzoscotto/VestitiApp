// Fase 0: prova dei modelli sul telefono. Un modello alla volta, una foto alla volta.
import { MODELS, CACHE, modelUrl } from './models.js';
import { loadPhoto, pixels, garmentInput, outfitInput, thumbnail, photoBlob, release } from './image.js';
import { dominantColor } from './color.js';
import { decodeLabels, classify, detectPieces } from './recognize.js';
import { el, icon, capoCard, upgrade, judge, reportLine } from './capo.js';
import { putPhoto, getPhoto, deletePhoto, clearPhotos } from './photos.js';

const $ = id => document.getElementById(id);
const read = (k, d) => { try { return JSON.parse(localStorage.getItem('vestiti-prova-' + k)) ?? d; } catch { return d; } };
const save = (k, v) => {
  try { localStorage.setItem('vestiti-prova-' + k, JSON.stringify(v)); }
  catch { showError('Memoria per i risultati piena: copia il riepilogo e azzera i risultati.'); }
};
const secs = ms => (ms / 1000).toLocaleString('it-IT', { maximumFractionDigits: ms < 10000 ? 1 : 0 }) + ' s';

const VARIANTS = {
  cpu: { q8: 'Media (q8)', q4: 'Leggera (q4)' },
  gpu: { q4f16: 'Leggera (q4f16)', q4: 'Media (q4)' },
};
const BUILDS = { semplice: 'processore', jspi: 'scheda grafica', asyncify: 'scheda grafica, versione instabile su iPhone' };
const settings = read('impostazioni', { mode: 'capi', engine: 'cpu', dtype: 'q8' });
if (!VARIANTS[settings.engine]?.[settings.dtype]) Object.assign(settings, { engine: 'cpu', dtype: 'q8' });
const results = read('risultati', { capi: [], outfit: [] });
results.capi = results.capi.map(upgrade);
const closures = read('chiusure', []);
const streak = read('fila', { capi: 0, outfit: 0 });
const loads = read('caricamenti', []);

let worker = null, ready = null, busy = false, stopped = false, labels = null, lastWork = 0;

/* ---- Chiusure improvvise ----
   Mentre un modello è in memoria resta un segno. Se alla riapertura il segno c'è ancora e la pagina era in vista,
   Safari l'ha chiusa da solo: quasi sempre per troppa memoria. */
let phase = null;
const mark = p => { phase = p; writeMark(); };
const writeMark = () => {
  if (phase && document.visibilityState === 'visible') save('sessione', { phase, mode: settings.mode, engine: settings.engine, dtype: settings.dtype, at: Date.now(), lastWork });
  else localStorage.removeItem('vestiti-prova-sessione');
};
{
  const s = read('sessione', null);
  localStorage.removeItem('vestiti-prova-sessione');
  if (s) {
    const idle = s.phase === 'attesa' && s.lastWork ? Math.round((s.at - s.lastWork) / 1000) : null;
    closures.push({ ...s, idle, after: streak[s.mode] });
    streak[s.mode] = 0;
    save('chiusure', closures); save('fila', streak);
    $('crash').hidden = false;
    $('crash').textContent = `La pagina si è chiusa da sola ${idle === null ? 'durante: ' + s.phase : `circa ${idle} secondi dopo l'ultima analisi`}. I risultati di prima sono salvati qui sotto.`;
  }
}
addEventListener('pagehide', () => { localStorage.removeItem('vestiti-prova-sessione'); });
document.addEventListener('visibilitychange', writeMark);
setInterval(() => { if (phase) { writeMark(); if (!busy) renderScore(); } }, 2000);

/* ---- Modello ---- */
function call(msg, transfer = []) {
  return new Promise((resolve, reject) => {
    const w = worker;
    w.onerror = e => reject(new Error(e.message || 'Il motore del modello non si è avviato'));
    w.onmessage = ({ data }) => {
      if (data.type === 'progress') return onProgress(data);
      data.type === 'done' ? resolve(data) : reject(new Error(data.message));
    };
    w.postMessage(msg, transfer);
  });
}

function onProgress({ loaded, total }) {
  if (!total) return;
  $('bar').hidden = false;
  $('bar').value = loaded / total;
  $('status').textContent = loaded < total
    ? `${ready?.cached ? 'Lettura' : 'Scaricamento'} del modello: ${Math.round(loaded / 1e6)} di ${Math.round(total / 1e6)} MB`
    : 'Avvio del modello…';
}

function unload() {
  worker?.terminate();
  worker = null; ready = null; lastWork = 0;
  mark(null);
}

async function loadModel() {
  const model = MODELS[settings.mode];
  await loadLabels();
  const cached = await isCached(model, settings.dtype);
  mark('caricamento del modello');
  worker = new Worker('js/worker.js', { type: 'module' });
  ready = { cached };
  const { result, ms } = await call({ type: 'load', mode: settings.mode, engine: settings.engine, dtype: settings.dtype });
  ready = { cached, ms, build: result.build, done: true };
  loads.push({ mode: settings.mode, engine: settings.engine, dtype: settings.dtype, build: result.build, cached, ms: Math.round(ms) });
  save('caricamenti', loads.slice(-20));
  navigator.storage?.persist?.().catch(() => {});
}

async function loadLabels() {
  labels ||= decodeLabels(await fetch('data/labels.json').then(r => { if (!r.ok) throw new Error('Manca il file data/labels.json'); return r.json(); }));
}

async function isCached(model, dtype) {
  try { return !!(await (await caches.open(CACHE)).match(modelUrl(model, dtype))); } catch { return false; }
}

/* ---- Analisi ---- */
async function analyze(file) {
  const t0 = performance.now();
  const { canvas, original } = await loadPhoto(file);
  const capi = settings.mode === 'capi';
  const input = (capi ? garmentInput : outfitInput)(canvas);
  const prep = performance.now() - t0;
  const { result, ms } = await call({ type: 'run', ...input }, [input.data.buffer]);
  const t1 = performance.now();
  const color = box => { const p = pixels(canvas, 160, box); return dominantColor(p.data, p.w, p.h, { piece: !!box }); };
  const short = ({ main, swatch, others }) => ({ main, swatch, others });
  const r = { id: Date.now(), original, engine: settings.engine, dtype: settings.dtype, build: ready.build, ms: Math.round(ms) };
  if (capi) {
    const c = classify(result.embedding, labels), { colors, shades } = color(), id = `${r.id}-0`;
    await putPhoto(id, await photoBlob(canvas));
    Object.assign(r, { auto: { category: c.categoria, pattern: c.fantasia, style: c.stile }, photos: [{ id, detail: false, colors, shades }], text: '', manual: {}, confirmed: false });
  } else {
    r.ok = {};
    r.pieces = detectPieces(result.logits, result.boxes, result.queries, result.classes)
      .map(p => ({ name: p.name, score: p.score, sure: p.sure, box: p.box.map(v => +v.toFixed(3)), color: short(color(p.box)) }));
    r.missed = 0;
  }
  r.other = Math.round(prep + performance.now() - t1);
  r.thumb = thumbnail(canvas, capi ? 240 : 360);
  release(canvas);
  return r;
}

/** Close-up of a garment already in the list: gives the colors, and the pattern if the model is loaded. */
async function addDetail(r, file) {
  if (busy) return false;
  let ok = false;
  await guarded(async () => {
    $('status').textContent = 'Lettura del dettaglio…';
    const { canvas } = await loadPhoto(file);
    const p = pixels(canvas, 200), { colors, shades } = dominantColor(p.data, p.w, p.h, { detail: true });
    const photo = { id: `${r.id}-${Date.now()}`, detail: true, colors, shades };
    if (ready?.done && settings.mode === 'capi') {
      mark('analisi di un dettaglio');
      const input = garmentInput(canvas);
      const { result } = await call({ type: 'run', ...input }, [input.data.buffer]);
      photo.pattern = classify(result.embedding, labels).fantasia[0];
    }
    await putPhoto(photo.id, await photoBlob(canvas));
    release(canvas);
    r.photos.push(photo);
    save('risultati', results);
    $('status').textContent = 'Dettaglio aggiunto.';
    ok = true;
  });
  return ok;
}

/** The photo as an address for <img>. Results of the first version only have the small copy. */
const urls = new Map();
async function photoUrl(r, i) {
  const { id } = r.photos[i];
  if (!id) return r.thumb;
  if (!urls.has(id)) {
    const blob = await getPhoto(id).catch(() => null);
    if (!blob) return r.thumb;
    if (urls.size > 12) { const [k, u] = urls.entries().next().value; URL.revokeObjectURL(u); urls.delete(k); }
    urls.set(id, URL.createObjectURL(blob));
  }
  return urls.get(id);
}

async function go() {
  if (ready?.done) return $('files').click();
  await guarded(async () => {
    $('status').textContent = 'Preparazione…';
    await loadModel();
    $('status').textContent = `Modello pronto in ${secs(ready.ms)}${ready.cached ? ', era già salvato' : ''}. Gira su: ${BUILDS[ready.build]}.`;
  }, true);
}

async function analyzeAll(files) {
  await guarded(async () => {
    stopped = false;
    let done = 0;
    const failed = [];
    $('stop').hidden = false;
    for (const file of files) {
      if (stopped) break;
      $('status').textContent = `Analisi della foto ${done + failed.length + 1} di ${files.length}`;
      $('bar').hidden = false;
      $('bar').value = (done + failed.length) / files.length;
      mark(`analisi della foto ${done + failed.length + 1} di ${files.length}`);
      try {
        const r = await analyze(file);
        results[settings.mode].unshift(r);
        streak[settings.mode]++;
        save('risultati', results); save('fila', streak);
        const c = card(r);
        $('results').prepend(c);
        if (files.length === 1 && settings.mode === 'capi') c.open = true;
        renderScore();
        done++;
      } catch (e) { failed.push(`${file.name}: ${e.message}`); }
    }
    $('status').textContent = `${stopped ? 'Interrotto. ' : ''}Foto analizzate: ${done}. Lascia la pagina aperta per un minuto, poi ${settings.mode === 'capi' ? 'apri ogni capo, correggi e conferma' : 'segna giusto o sbagliato'}.`;
    if (failed.length) showError(`Foto non analizzate: ${failed.length}. ${failed.join('; ')}`);
  });
}

async function guarded(work, loading = false) {
  busy = true;
  $('error').hidden = true;
  refresh();
  // Schermo acceso durante download e analisi: il blocco automatico li interromperebbe.
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  try {
    await work();
    if (ready?.done) { lastWork = Date.now(); mark('attesa'); }
  } catch (e) {
    if (loading) unload(); else if (ready?.done) mark('attesa');
    $('status').textContent = '';
    showError(`Non riuscito: ${e.message}`);
  }
  lock?.release();
  busy = false;
  $('bar').hidden = $('stop').hidden = true;
  refresh();
}
function showError(text) { $('error').textContent = text; $('error').hidden = false; }

/* ---- Risultati ---- */
function changed() { save('risultati', results); renderScore(); }

/** Una riga con risposta e pulsanti giusto / sbagliato. */
function ask(r, key, what, content) {
  const box = el('div', { className: 'v' });
  const buttons = [[true, 'yes', 'giusto'], [false, 'no', 'sbagliato']].map(([v, i, label]) => {
    const b = el('button', { type: 'button', ariaLabel: `${what}: ${label}`, onclick() { r.ok[key] = r.ok[key] === v ? undefined : v; paint(); changed(); } }, icon(i));
    b.v = v;
    return b;
  });
  const paint = () => buttons.forEach(b => b.setAttribute('aria-pressed', r.ok[key] === b.v));
  paint();
  box.append(...buttons);
  return el('div', { className: 'ask' }, content, box);
}
const swatch = c => { const s = el('span', { className: 'swatch' }); s.style.background = c.swatch; return s; };
const pct = p => Math.round(p * 100) + '%';
const colorText = c => c.main + (c.others.length ? ` con ${c.others.join(' e ').toLowerCase()}` : '');

function card(r) {
  if (!r.pieces) return capoCard(r, {
    labels: { category: labels.groups.categoria.map(l => l.name), pattern: labels.groups.fantasia.map(l => l.name) },
    photoUrl, addDetail, changed,
    remove(x) { results.capi = results.capi.filter(y => y !== x); x.photos.forEach(p => p.id && deletePhoto(p.id).catch(() => {})); changed(); },
  });
  const photo = el('div', { className: 'photo' }, el('img', { src: r.thumb, alt: '' }));
  const info = el('div', { className: 'info' });
  if (!r.pieces.length) info.append(el('p', { textContent: 'Nessun capo trovato.' }));
  r.pieces.forEach((p, i) => {
    const f = el('i', {}, el('b', { textContent: i + 1 }));
    const [x0, y0, x1, y1] = p.box;
    Object.assign(f.style, { left: x0 * 100 + '%', top: y0 * 100 + '%', width: (x1 - x0) * 100 + '%', height: (y1 - y0) * 100 + '%' });
    photo.append(f);
    info.append(ask(r, i, `Capo ${i + 1}, ${p.name}`, el('div', {},
      el('div', { textContent: `${i + 1}. ${p.sure ? '' : 'Forse: '}${p.name}` }),
      el('p', { className: 'small' }, swatch(p.color), `${colorText(p.color)}, sicurezza ${pct(p.score)}`))));
  });
  const n = el('span', { className: 'count', textContent: r.missed });
  const step = d => () => { r.missed = Math.max(0, r.missed + d); n.textContent = r.missed; changed(); };
  info.append(el('div', { className: 'ask' }, el('div', { textContent: 'Capi non trovati' }), el('div', { className: 'v' },
    el('button', { type: 'button', ariaLabel: 'Un capo non trovato in meno', onclick: step(-1) }, icon('minus')), n,
    el('button', { type: 'button', ariaLabel: 'Un capo non trovato in più', onclick: step(1) }, icon('plus')))));
  info.append(el('p', { className: 'small', textContent: `Modello ${secs(r.ms)}, resto ${secs(r.other)}. Originale ${r.original}.` }));
  return el('article', { className: 'outfit' }, photo, info);
}

function score(mode) {
  const list = results[mode];
  if (mode === 'capi') {
    const seen = list.filter(r => r.confirmed).map(judge), n = k => seen.filter(j => j[k]).length;
    return { total: list.length, seen: seen.length, both: seen.filter(j => j.category && j.color).length, category: n('category'), color: n('color'), detail: n('detail'), detailed: seen.filter(j => j.detail !== null).length, byHand: n('byHand') };
  }
  // Conta solo gli outfit in cui ogni capo proposto è stato giudicato.
  const seen = list.filter(r => r.pieces.every((_, i) => r.ok[i] !== undefined) && (r.pieces.length || r.missed));
  const right = seen.reduce((s, r) => s + r.pieces.filter((_, i) => r.ok[i]).length, 0);
  const wrong = seen.reduce((s, r) => s + r.pieces.filter((_, i) => !r.ok[i]).length, 0);
  const missed = seen.reduce((s, r) => s + r.missed, 0);
  return { total: list.length, seen: seen.length, right, wrong, missed };
}
const median = a => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null;

function rows(mode) {
  const s = score(mode), list = results[mode];
  const out = [['Foto di fila senza chiusure', `${streak[mode]} (obiettivo ${mode === 'capi' ? 20 : 10})`]];
  if (mode === 'capi') out.push(
    ['Capi confermati', `${s.seen} su ${s.total}`],
    ['Tipo e colore giusti da soli', `${s.both} su ${s.seen} (obiettivo 16 su 20)`],
    ['Solo tipo', `${s.category} su ${s.seen}`], ['Solo colore, dalla foto', `${s.color} su ${s.seen}`],
    ['Solo colore, con i dettagli', `${s.detail} su ${s.detailed}`], ['Colori ritoccati a mano', `${s.byHand} su ${s.seen}`]);
  else out.push(
    ['Capi trovati bene', `${s.right} su ${s.right + s.wrong + s.missed} (obiettivo 8 su 10)`],
    ['Sbagliati, non trovati', `${s.wrong}, ${s.missed}`], ['Outfit giudicati', `${s.seen} su ${s.total}`]);
  out.push(['Tempo del modello per foto', list.length ? secs(median(list.filter(r => r.engine === list[0].engine && r.dtype === list[0].dtype).map(r => r.ms))) : '-']);
  out.push(['Chiusure improvvise', String(closures.filter(c => c.mode === mode).length)]);
  return out;
}
function renderScore() {
  const list = rows(settings.mode);
  if (lastWork && !busy) list.push(['Aperta dopo l’ultimo lavoro', `${Math.round((Date.now() - lastWork) / 1000)} s`]);
  const s = score(settings.mode);
  $('brief').textContent = settings.mode === 'capi' ? `${s.seen} confermati su ${s.total}` : `${s.seen} giudicati su ${s.total}`;
  $('score').replaceChildren(...list.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
}

function report() {
  const lines = ['Prova dei modelli', navigator.userAgent, `Installata nella Home: ${matchMedia('(display-mode: standalone)').matches ? 'sì' : 'no'}`];
  for (const mode of ['capi', 'outfit']) {
    lines.push('', mode === 'capi' ? 'CAPI SINGOLI' : 'OUTFIT', ...rows(mode).map(([k, v]) => `${k}: ${v}`));
    for (const r of results[mode]) {
      const v = k => r.ok[k] === undefined ? '?' : r.ok[k] ? 'ok' : 'NO';
      lines.push(`- ${r.engine}/${r.dtype} ${r.ms}+${r.other} ms; ` + (mode === 'capi'
        ? reportLine(r)
        : r.pieces.map((p, i) => `${p.name} ${pct(p.score)} ${v(i)}`).join(', ') + `; non trovati ${r.missed}`));
    }
  }
  lines.push('', 'CARICAMENTI', ...loads.map(l => `- ${l.mode} ${l.engine}/${l.dtype} (${l.build}) ${l.cached ? 'già salvato' : 'scaricato'} ${secs(l.ms)}`));
  lines.push('', 'CHIUSURE', ...(closures.length ? closures.map(c => `- ${c.mode} ${c.engine}/${c.dtype}, ${c.phase}${c.idle != null ? ` da ${c.idle} s` : ''}, dopo ${c.after} foto`) : ['nessuna']));
  return lines.join('\n');
}

/* ---- Interfaccia ---- */
const INTRO = {
  capi: 'Scegli una foto intera per ogni capo, anche più capi insieme. Poi apri il capo e, se serve, aggiungi un dettaglio da vicino o scrivi com’è fatto.',
  outfit: 'Divide un outfit nei singoli capi. Scegli 10 foto, di cui almeno 5 con una giacca aperta sopra una maglia.',
};
async function refresh() {
  const model = MODELS[settings.mode];
  document.querySelectorAll('[data-mode]').forEach(b => { b.setAttribute('aria-pressed', b.dataset.mode === settings.mode); b.disabled = busy; });
  $('intro').textContent = INTRO[settings.mode];
  for (const id of ['go', 'engine', 'dtype', 'wipeModels', 'wipeResults']) $(id).disabled = busy;
  $('engine').value = settings.engine;
  $('dtype').replaceChildren(...Object.entries(VARIANTS[settings.engine]).map(([v, t]) => el('option', { value: v, textContent: `${t}, ${model.sizes[v]} MB` })));
  $('dtype').value = settings.dtype;
  renderScore();
  const go = $('go');
  if (ready?.done) go.textContent = 'Scegli le foto';
  else if (busy) go.textContent = 'Caricamento…';
  else go.textContent = await isCached(model, settings.dtype) ? 'Carica il modello, già salvato' : `Scarica il modello, ${model.sizes[settings.dtype]} MB`;
  const e = await navigator.storage?.estimate?.().catch(() => null);
  $('storage').textContent = e ? `Spazio usato da questo sito: ${Math.round(e.usage / 1e6)} MB.` : '';
}
const renderResults = () => labels && $('results').replaceChildren(...results[settings.mode].map(card));

function change(patch) {
  if (busy) return;
  Object.assign(settings, patch);
  if (!VARIANTS[settings.engine][settings.dtype]) settings.dtype = Object.keys(VARIANTS[settings.engine])[0];
  save('impostazioni', settings);
  // "Di fila" vale per una sola configurazione.
  if (patch.engine || patch.dtype) { streak.capi = streak.outfit = 0; save('fila', streak); }
  unload();
  $('status').textContent = ''; $('error').hidden = true;
  refresh(); renderResults();
}
document.querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => b.dataset.mode !== settings.mode && change({ mode: b.dataset.mode }); });
$('engine').onchange = e => change({ engine: e.target.value });
$('dtype').onchange = e => change({ dtype: e.target.value });
$('go').onclick = go;
$('stop').onclick = () => { stopped = true; $('status').textContent = 'Mi fermo dopo questa foto…'; };
$('files').onchange = e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) analyzeAll(files); };
$('copy').onclick = async () => {
  const text = report();
  $('report').value = text; $('report').hidden = false;
  try { await navigator.clipboard.writeText(text); $('copy').textContent = 'Riepilogo copiato'; }
  catch { $('report').select(); $('copy').textContent = 'Copia il testo qui sotto'; }
  setTimeout(() => { $('copy').textContent = 'Copia il riepilogo'; }, 2500);
};
$('wipeResults').onclick = () => {
  if (!confirm('Cancellare tutti i risultati, i giudizi e le chiusure segnate? Le foto nella galleria restano.')) return;
  results.capi = []; results.outfit = []; clearPhotos().catch(() => {}); closures.length = loads.length = 0; streak.capi = streak.outfit = 0;
  save('risultati', results); save('chiusure', closures); save('fila', streak); save('caricamenti', loads);
  $('crash').hidden = $('report').hidden = true;
  renderScore(); renderResults();
};
$('wipeModels').onclick = async () => {
  if (!confirm('Cancellare i modelli scaricati? Andranno scaricati di nuovo.')) return;
  unload();
  await caches.delete(CACHE);
  $('status').textContent = 'Modelli cancellati.';
  refresh();
};
refresh();
loadLabels().then(renderResults, e => showError(e.message));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
