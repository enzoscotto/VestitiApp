// Copy of data and photos on a private GitHub repository, and exchange with the PC that redraws the garments.
// The phone writes dati/armadio.json and foto/; the PC writes only disegni/. So they never touch the same file.
import * as D from './db.js';

const API = 'https://api.github.com', DATA = 'dati/armadio.json';
export const status = { text: '', busy: false, conflict: false, error: false };
let listener = () => {}, timer = null, running = null, again = false;
export const onStatus = f => { listener = f; };
const say = (text, more = {}) => { Object.assign(status, { text, busy: false, error: false, conflict: false }, more); listener(); };
export const config = () => D.state.meta.sync || null;

function explain(code) {
  if (code === 401) return 'Token non valido o scaduto';
  if (code === 403) return 'GitHub rifiuta: controlla i permessi del token';
  if (code === 404) return 'Repository non trovato: controlla il nome e i permessi del token';
  return `GitHub risponde con errore ${code}`;
}
async function api(c, path, { raw, ok404, ...init } = {}) {
  const r = await fetch(`${API}/repos/${c.repo}${path}`, {
    cache: 'no-store', ...init,
    headers: { Authorization: `Bearer ${c.token}`, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (ok404 && r.status === 404) return null;
  if (!r.ok) throw Object.assign(new Error(explain(r.status)), { code: r.status });
  return r;
}
const list = async (c, dir) => { const r = await api(c, `/contents/${dir}`, { ok404: true }); return r ? r.json() : []; };
const base64 = blob => new Promise((ok, no) => {
  const f = new FileReader();
  f.onload = () => ok(f.result.slice(f.result.indexOf(',') + 1)); f.onerror = () => no(f.error);
  f.readAsDataURL(blob);
});
async function put(c, path, blob, sha, message) {
  const body = JSON.stringify({ message, content: await base64(blob), ...(sha && { sha }) });
  // The PC may be writing in the same moment: GitHub then answers 409 and it is enough to try again.
  for (let i = 0; ; i++) {
    try { return await (await api(c, `/contents/${path}`, { method: 'PUT', body })).json(); }
    catch (e) { if (e.code !== 409 || i > 2) throw e; await new Promise(r => setTimeout(r, 700 * (i + 1))); }
  }
}

/** Checks repository and token without changing anything. Refuses public repositories: photos must stay private. */
export async function probe(repo, token) {
  const c = { repo: repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/(\.git|\/)$/, ''), token: token.trim() };
  if (!/^[\w.-]+\/[\w.-]+$/.test(c.repo)) throw new Error('Scrivi il repository come utente/nome');
  if (!c.token) throw new Error('Incolla il token');
  const info = await (await api(c, '')).json();
  if (!info.private) throw new Error('Questo repository è pubblico: le tue foto sarebbero visibili a tutti');
  const file = (await list(c, 'dati')).find(f => f.path === DATA);
  return { c, items: file ? (await (await api(c, `/contents/${DATA}`, { raw: true })).json()).items : null, sha: file?.sha ?? null };
}
export async function connect(c, sha) {
  await D.setMeta('syncSha', sha); await D.setMeta('sync', c);
}
export async function disconnect() { await D.setMeta('sync', null); await D.setMeta('syncSha', null); say(''); }

export function schedule(ms = 1500) {
  D.setMeta('dirty', true);
  if (config()) { clearTimeout(timer); timer = setTimeout(run, ms); }
}

/** Sends what changed and receives new drawings. One run at a time. */
export function run() {
  if (!config()) return Promise.resolve();
  if (running) { again = true; return running; }
  clearTimeout(timer);
  return running = work().finally(() => { running = null; if (again) { again = false; schedule(300); } });
}
async function work() {
  const c = config();
  if (!navigator.onLine) return say('Senza rete: aggiorno appena torna.');
  if (status.conflict) return;
  try {
    if (D.state.meta.dirty) {
      say('Copia su GitHub…', { busy: true });
      await D.setMeta('dirty', false);
      try {
        for (const it of D.state.items) for (const p of it.photos) {
          const rec = await D.getPhoto(p.id);
          if (!rec || rec.sent) continue;
          await put(c, `foto/${p.id}.jpg`, rec.blob, null, 'Aggiunge una foto').catch(e => { if (e.code !== 422) throw e; }); // 422: it is already there
          await D.putPhoto(p.id, rec.blob, true);
        }
        const data = new Blob([JSON.stringify({ version: 1, items: D.state.items }, null, 1)]);
        const r = await put(c, DATA, data, D.state.meta.syncSha, 'Aggiorna l’armadio');
        await D.setMeta('syncSha', r.content.sha);
      } catch (e) { await D.setMeta('dirty', true); throw e; }
    }
    const got = await receive(c);
    await D.setMeta('lastSync', new Date().toISOString());
    say('', { got });
  } catch (e) {
    if (e.code === 409 || e.code === 422) return say('Su GitHub ci sono dati diversi da quelli del telefono.', { conflict: true, error: true });
    say(e.code ? e.message : 'GitHub non raggiungibile: riprovo più tardi.', { error: true });
  }
}

export const waiting = () => D.state.items.filter(i => i.request && i.request.state === 'attesa');
/** Drawings ready on GitHub: disegni/<garment>-<request>.json, with the image next to it when it went well. */
async function receive(c) {
  const open = waiting();
  if (!open.length) return 0;
  const names = new Set((await list(c, 'disegni')).map(f => f.name));
  let got = 0;
  for (const it of open) {
    const name = `${it.id}-${it.request.id}`;
    if (!names.has(name + '.json')) continue;
    const res = await (await api(c, `/contents/disegni/${name}.json`, { raw: true })).json();
    if (res.ok) {
      const blob = await (await api(c, `/contents/disegni/${name}.jpg`, { raw: true })).blob();
      await D.putPhoto(name, new Blob([blob], { type: 'image/jpeg' }), true);
      it.drawing = { photo: name, use: true };
      it.request.state = 'fatto';
    } else Object.assign(it.request, { state: 'errore', error: String(res.error || 'Errore sul PC').slice(0, 200) });
    await D.saveItem(it, { quiet: true });
    D.setMeta('dirty', true); got++;
  }
  if (got) again = true;
  return got;
}

/** A photo that is on GitHub but not on this phone (after a new installation). */
export async function fetchPhoto(id) {
  const c = config();
  if (!c || !navigator.onLine) return null;
  for (const dir of ['foto', 'disegni']) {
    const r = await api(c, `/contents/${dir}/${id}.jpg`, { raw: true, ok404: true }).catch(() => null);
    if (r) { const blob = new Blob([await r.blob()], { type: 'image/jpeg' }); await D.putPhoto(id, blob, true); return blob; }
  }
  return null;
}
export async function solve(useGitHub) {
  const c = config(), { items, sha } = await probe(c.repo, c.token);
  if (useGitHub && items) { await D.replaceItems(items); await D.setMeta('dirty', false); }
  else await D.setMeta('dirty', true);
  await D.setMeta('syncSha', sha);
  say('');
  return run();
}
