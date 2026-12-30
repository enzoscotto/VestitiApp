// A garment: what the app understood, what the user says, and the card to correct it.
// Priority: changes made by hand, then the description, then the close-ups, then the general photo.
import { parseDescription } from './describe.js';
import { PALETTE, groupShades, matchColors, nameOfHex, hexToRgb, rgbToHex, relight } from './color.js';

const MAX_COLORS = 4;
const PATTERN_TEXT = {
  'Tinta unita': '', Righe: ' a righe', Quadri: ' a quadri', Fiori: ' a fiori', Pois: ' a pois', Animalier: ' animalier',
  Mimetico: ' mimetico', 'Stampa o logo': ' con stampa', Astratto: ' fantasia',
};
export const PATTERNS = PATTERN_TEXT;
export const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

const ICON = {
  yes: 'M4 12.5l5 5L20 6.5', no: 'M6 6l12 12M18 6L6 18', minus: 'M5 12h14', plus: 'M5 12h14M12 5v14',
  aim: 'M12 3v5M12 16v5M3 12h5M16 12h5',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute('d', ICON[name]); s.append(p);
  return s;
}

/** Colors seen in the close-ups; null without close-ups. */
function detailColors(r) {
  const details = r.photos.map((p, photo) => ({ ...p, photo })).filter(p => p.detail);
  if (!details.length) return null;
  const shades = details.flatMap(p => p.shades.map(s => ({ ...s, share: s.share / details.length, photo: p.photo })));
  return { shades, colors: groupShades(shades).filter((c, i) => !i || c.share > 0.15).slice(0, 3) };
}

/** Everything the card shows, computed from the record. */
export function resolve(r) {
  const said = parseDescription(r.text), close = detailColors(r), first = r.photos[0];
  const shades = close?.shades ?? first.shades.map(s => ({ ...s, photo: 0 }));
  const seen = close?.colors ?? first.colors.map(c => ({ ...c, photo: 0 }));
  const closePattern = r.photos.map(p => p.pattern).filter(Boolean).sort((a, b) => b.p - a.p)[0];
  return {
    said, shades, detail: close?.colors ?? null,
    category: r.manual.category ?? said.category ?? r.auto.category[0].name,
    pattern: r.manual.pattern ?? said.pattern ?? closePattern?.name ?? r.auto.pattern[0].name,
    colors: r.manual.colors ?? (said.colors.length ? matchColors(said.colors, shades).map(c => ({ ...c, fixed: true })) : seen),
  };
}
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a.at(-1);
const names = colors => list(colors.map(c => c.name.toLowerCase()));

/** Converts the results of the first version of this page, so that no judgment is lost. */
export function upgrade(r) {
  if (r.photos || !r.categoria) return r;
  const hex = c => rgbToHex((c.match(/\d+/g) ?? [128, 128, 128]).map(Number));
  const color = { name: r.color.main, hex: hex(r.color.swatch), share: 1, x: 0.5, y: 0.5 };
  const others = r.color.others.map(name => ({ name, hex: PALETTE[name], share: 0.3, x: 0.5, y: 0.5 }));
  const { categoria, fantasia, stile, color: _, ok, ...rest } = r;
  const judged = ok.categoria !== undefined && ok.colore !== undefined;
  return {
    ...rest, auto: { category: categoria, pattern: fantasia, style: stile }, text: '', manual: {},
    photos: [{ detail: false, shades: [color, ...others], colors: [color, ...others] }],
    confirmed: judged, ...(judged && { ok: { category: ok.categoria, color: ok.colore } }),
  };
}

/** Was the app right by itself? Compared with what the user confirmed. */
export function judge(r) {
  const v = resolve(r), has = c => v.colors.some(x => x.name === c?.name);
  return {
    category: r.ok?.category ?? r.auto.category[0].name === v.category,
    color: r.ok?.color ?? has(r.photos[0].colors[0]),
    detail: v.detail && has(v.detail[0]),
    byHand: !!r.manual.colors,
  };
}

export function reportLine(r) {
  const v = resolve(r);
  return [
    `foto: ${r.auto.category[0].name} ${Math.round(r.auto.category[0].p * 100)}%, ${r.photos[0].colors.map(c => c.name).join('+')}`,
    v.detail && `dettagli (${r.photos.length - 1}): ${v.detail.map(c => c.name).join('+')}`,
    r.text && `descrizione: "${r.text}"`,
    `finale: ${v.category}${PATTERN_TEXT[v.pattern] ?? ''}, ${v.colors.map(c => `${c.name} ${c.hex}`).join('+')}${r.manual.colors ? ' (a mano)' : ''}`,
    r.confirmed ? r.ok ? `giudizio precedente: categoria ${r.ok.category ? 'ok' : 'NO'}, colore ${r.ok.color ? 'ok' : 'NO'}` : 'confermato' : 'da confermare',
  ].filter(Boolean).join('; ');
}

/**
 * @param {object} r record of the garment, changed in place
 * @param {{labels:{category:string[],pattern:string[]}, photoUrl:(r,i)=>Promise<string>, addDetail:(r,file)=>Promise<boolean>,
 *   changed:()=>void, remove:(r)=>void}} app
 */
export function capoCard(r, app) {
  const title = el('span', { className: 'title' }), sub = el('span', { className: 'small' }), dots = el('span', { className: 'dots' });
  const head = el('summary', {}, el('img', { src: r.thumb, alt: '' }), el('span', { className: 'sum' }, title, dots, sub));
  const card = el('details', { className: 'capo' }, head);
  card.setAttribute('name', 'capo');

  function paintHead() {
    const v = resolve(r);
    title.textContent = v.category + (PATTERN_TEXT[v.pattern] ?? '');
    dots.replaceChildren(...v.colors.map(c => { const s = el('i'); s.style.background = c.hex; return s; }), names(v.colors) || 'nessun colore');
    sub.textContent = r.confirmed ? 'Confermato' : 'Da controllare';
  }
  paintHead();
  let body = null;
  card.addEventListener('toggle', () => {
    if (card.open && !body) card.append(body = capoEditor(r, {
      ...app,
      changed() { app.changed(); paintHead(); },
      confirmed() { card.open = false; head.scrollIntoView({ block: 'nearest' }); },
      remove(x) { app.remove(x); card.remove(); },
    }));
  });
  return card;
}

/**
 * Photos, description, type, pattern and colors of a garment, all editable.
 * @param {object} app as in capoCard, plus confirmed(): called after the user confirms
 */
export function capoEditor(r, app) {
  /** The photo the colors come from. */
  const source = () => resolve(r).colors.find(c => c.photo !== undefined)?.photo ?? 0;
  let shown = source(), canvas = null, wait;
  const stage = el('div', { className: 'stage' }), strip = el('div', { className: 'strip' });
  const heard = el('p', { className: 'small' }), hint = el('p', { className: 'small' }), rows = el('div', { className: 'rows' });
  const text = el('textarea', { rows: 2, value: r.text, placeholder: 'Es. camicia a righe bianche e verdi', autocapitalize: 'sentences', className: 'words' });
  const select = (key, options) => {
    const s = el('select', { onchange() { r.manual[key] = s.value; edited(); } }, ...options.map(o => el('option', { value: o, textContent: o })));
    return s;
  };
  const category = select('category', app.labels.category), pattern = select('pattern', app.labels.pattern);
  const add = el('button', { type: 'button', className: 'quiet', textContent: 'Aggiungi un colore', onclick() {
    const colors = own();
    const next = Object.keys(PALETTE).find(n => !colors.some(c => c.name === n));
    colors.push({ name: next, hex: PALETTE[next], source: 'standard' });
    r.manual.colors = colors; edited();
  } });
  const file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const f = file.files[0]; file.value = '';
    if (f && await app.addDetail(r, f)) { delete r.manual.colors; shown = source(); showPhoto(); edited(); }
  } });
  const confirmButton = el('button', { type: 'button', className: 'primary', onclick() {
    r.confirmed = true; app.changed(); paint(); app.confirmed();
  } });

  text.oninput = () => { clearTimeout(wait); wait = setTimeout(applyText, 350); };
  text.onblur = () => { clearTimeout(wait); applyText(); };
  function applyText() {
    if (text.value === r.text) return;
    // The last thing the user did wins: a new word in the description replaces an older choice made by hand.
    const before = parseDescription(r.text), now = parseDescription(text.value);
    r.text = text.value;
    for (const k of ['category', 'pattern']) if (now[k] && now[k] !== before[k]) delete r.manual[k];
    if (now.colors.length && JSON.stringify(now.colors) !== JSON.stringify(before.colors)) delete r.manual.colors;
    edited();
  }

  /** Colors as an editable copy: from now on they are the user's. */
  const own = () => resolve(r).colors.map(c => ({ ...c }));
  function edited() { r.confirmed = false; delete r.ok; app.changed(); paint(); }

  async function showPhoto() {
    canvas = null;
    const at = shown, img = el('img', { alt: at ? `Dettaglio ${at}` : 'Foto del capo', draggable: false });
    img.src = await app.photoUrl(r, at);
    await img.decode().catch(() => {});
    if (at !== shown) return;
    canvas = el('canvas', { width: img.naturalWidth, height: img.naturalHeight });
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
    stage.replaceChildren(img); paintMarkers();
  }
  /** Average of the few pixels under the marker: small, so that thin stripes do not mix. */
  function sample(x, y) {
    const { width: w, height: h } = canvas, s = Math.max(3, Math.round(Math.max(w, h) / 130));
    const { data } = canvas.getContext('2d').getImageData(Math.min(w - s, Math.max(0, Math.round(x * w - s / 2))), Math.min(h - s, Math.max(0, Math.round(y * h - s / 2))), s, s);
    const rgb = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) rgb[k] += data[i + k] / (s * s);
    return rgb;
  }
  function place(c, x, y) {
    x = Math.min(1, Math.max(0, x)); y = Math.min(1, Math.max(0, y));
    const hex = rgbToHex(relight(sample(x, y), c.gain));
    Object.assign(c, { x, y, hex, photo: shown, source: 'foto' });
    if (!c.fixed) c.name = nameOfHex(hex);
  }
  function paintMarkers() {
    stage.querySelectorAll('.mark').forEach(m => m.remove());
    if (!canvas) return;
    resolve(r).colors.forEach((c, i) => {
      if (c.photo !== shown || c.x === undefined) return;
      const m = el('button', { type: 'button', className: 'mark', ariaLabel: `Punto da cui è preso il colore ${c.name}` });
      const put = () => { m.style.left = c.x * 100 + '%'; m.style.top = c.y * 100 + '%'; m.style.setProperty('--c', c.hex); };
      const live = () => { put(); const s = rows.children[i]; if (s) { s.querySelector('input').value = c.hex; s.querySelector('select').value = c.name; } };
      const commit = () => { const colors = own(); colors[i] = c; r.manual.colors = colors; edited(); };
      put();
      let grab = null, moved = false;
      m.onpointerdown = e => { m.setPointerCapture(e.pointerId); const b = m.getBoundingClientRect(); grab = [e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2]; moved = false; m.classList.add('drag'); };
      m.onpointermove = e => {
        if (!grab) return;
        const b = stage.getBoundingClientRect();
        moved = true; place(c, (e.clientX - grab[0] - b.left) / b.width, (e.clientY - grab[1] - b.top) / b.height); live();
      };
      m.onpointerup = m.onpointercancel = () => { if (!grab) return; grab = null; m.classList.remove('drag'); if (moved) commit(); };
      m.onkeydown = e => {
        const d = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
        if (d) { e.preventDefault(); place(c, c.x + d[0], c.y + d[1]); live(); clearTimeout(m.t); m.t = setTimeout(commit, 600); }
      };
      stage.append(m);
    });
  }
  function paintStrip() {
    strip.replaceChildren(...r.photos.map((p, i) => {
      const img = el('img', { alt: '' });
      app.photoUrl(r, i).then(u => { img.src = u; });
      const b = el('button', { type: 'button', ariaLabel: i ? `Mostra il dettaglio ${i}` : 'Mostra la foto del capo', onclick() { shown = i; showPhoto(); paint(); } }, img);
      b.setAttribute('aria-pressed', i === shown);
      return b;
    }), el('button', { type: 'button', className: 'quiet more', textContent: 'Aggiungi un dettaglio', onclick: () => file.click() }));
  }
  function paint() {
    const v = resolve(r);
    const got = [v.said.category, v.said.pattern, ...v.said.colors.map(c => c.name + (c.tone ? ' ' + c.tone : ''))].filter(Boolean);
    heard.textContent = got.length ? `Dalla descrizione: ${list(got).toLowerCase()}.` : r.text.trim() ? 'Non ho riconosciuto tipo o colori in queste parole.' : 'Se scrivi tipo e colori, valgono più della foto.';
    category.value = v.category; pattern.value = v.pattern;
    const standard = v.colors.filter(c => c.source === 'standard').length;
    hint.textContent = standard ? 'Una tinta non si trova nella foto ed è indicativa: tocca il mirino e trascina il cerchio, oppure toccala per sceglierla.'  : !v.colors.some(c => c.photo === shown && c.x !== undefined) ? 'Per prendere una tinta da questa foto, tocca il mirino accanto al colore.'
      : 'Trascina i cerchi sulla foto per prendere la tinta giusta, oppure tocca una tinta per cambiarla.';
    rows.replaceChildren(...v.colors.map((c, i) => {
      const change = patch => { const colors = own(); Object.assign(colors[i], patch); r.manual.colors = colors; edited(); };
      const pick = el('input', { type: 'color', value: c.hex, ariaLabel: `Tinta di ${c.name}`, onchange: () => change({ hex: pick.value, source: 'mano', x: undefined, ...(!c.fixed && { name: nameOfHex(pick.value) }) }) });
      const name = el('select', { ariaLabel: `Nome del colore ${i + 1}`, onchange() {
        const same = nameOfHex(c.hex) === name.value;
        change({ ...(same ? {} : { x: undefined, photo: undefined, ...matchColors([{ name: name.value, tone: null }], v.shades)[0] }), name: name.value, fixed: true });
      } }, ...Object.keys(PALETTE).map(n => el('option', { value: n, textContent: n })));
      name.value = c.name;
      const aim = el('button', { type: 'button', ariaLabel: `Prendi ${c.name} dalla foto`, onclick() {
        if (!canvas) return;
        const colors = own(); place(colors[i], 0.5, 0.5); r.manual.colors = colors; edited(); stage.scrollIntoView({ block: 'nearest' });
      } }, icon('aim'));
      const del = el('button', { type: 'button', ariaLabel: `Togli ${c.name}`, disabled: v.colors.length < 2, onclick() { r.manual.colors = own().filter((_, k) => k !== i); edited(); } }, icon('no'));
      return el('div', { className: 'color' }, pick, name, aim, del);
    }));
    add.hidden = v.colors.length >= MAX_COLORS;
    confirmButton.textContent = app.confirmText?.(r) ?? (r.confirmed ? 'Confermato' : 'Conferma');
    paintStrip(); paintMarkers();
  }
  paint(); showPhoto();
  const auto = r.auto;
  return el('div', { className: 'edit' }, stage, strip, file,
    el('label', {}, 'Descrizione, facoltativa', text), heard,
    el('div', { className: 'pair' }, el('label', {}, 'Tipo', category), el('label', {}, 'Fantasia', pattern)),
    el('div', { className: 'group' }, el('div', { textContent: 'Colori' }), rows, hint, add),
    confirmButton,
    el('p', { className: 'small', textContent: r.byHand ? 'Il riconoscimento automatico non ha funzionato: scegli tu il tipo.' : `Riconosciuto dalla foto: ${auto.category.map(c => `${c.name} ${Math.round(c.p * 100)}%`).join(', ')}. Stile: ${auto.style[0].name}.${r.ms ? ` Modello ${r.ms} ms.` : ''}` }),
    el('button', { type: 'button', className: 'quiet', textContent: 'Elimina questo capo', onclick() { if (confirm('Eliminare questo capo e le sue foto?')) app.remove(r); } }));
}

/** Name shown in the wardrobe, e.g. "Camicia a righe". */
export function capoTitle(r) { const v = resolve(r); return r.name || v.category + (PATTERN_TEXT[v.pattern] ?? ''); }

const COLD = ['Autunno', 'Inverno'], WARM = ['Primavera', 'Estate'];
export const SEASONS = ['Primavera', 'Estate', 'Autunno', 'Inverno'];
const BY_CATEGORY = { Piumino: COLD, Cappotto: COLD, Maglione: COLD, Stivali: COLD, Canotta: WARM, Pantaloncini: WARM, Sandali: WARM };
/** Seasons: chosen by the user, otherwise proposed from the type. */
export const seasonsOf = r => r.seasons ?? BY_CATEGORY[resolve(r).category] ?? SEASONS;
