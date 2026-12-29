// Reads garment type, colors and pattern from a short Italian description. Pure functions, no AI.

const CATEGORY = [
  ['Pantaloni sportivi', /pantalon\w* (?:della |di |da )?(?:tuta|ginnastica)|pantalon\w* sportiv\w*|jogger\w*|leggings?/],
  ['Tuta intera', /tuta intera|salopette|jumpsuit/],
  ['Pantaloni sportivi', /tuta/],
  ['Sneakers', /sneakers?|scarp\w* (?:da )?(?:ginnastica|corsa|tennis|running|sportiv\w*)/],
  ['Scarpe eleganti', /scarp\w* elegant\w*|mocassin\w*|tacchi|decollete|stringate|francesine/],
  ['Stivali', /stival\w*|anfibi\w*/],
  ['Sandali', /sandal\w*|ciabatt\w*|infradito/],
  ['Maglietta', /maglietta|magliette|t ?shirts?/],
  ['Canotta', /canott\w*/],
  ['Polo', /polo/],
  ['Top o blusa', /camicetta|camicette|blus[ae]|top/],
  ['Camicia', /camici[ae]/],
  ['Cardigan', /cardigan/],
  ['Maglione', /maglion\w*|pullover|golf|dolcevita|lupetto/],
  ['Felpa', /felp[ae]/],
  ['Blazer', /blazer/],
  ['Piumino', /piumin\w*/],
  ['Giacca', /giacc\w*|giubbott\w*|giubbin\w*|bomber|chiodo/],
  ['Cappotto', /cappott\w*|trench|impermeabile/],
  ['Gilet', /gilet|smanicat\w*/],
  ['Pantaloncini', /pantaloncin\w*|shorts?|bermuda/],
  ['Jeans', /jeans/],
  ['Pantaloni', /pantalon\w*|chinos?/],
  ['Gonna', /gonn\w*/],
  ['Vestito', /vestit[oi]|abit[oi]/],
];
const COLOR = [
  ['Blu scuro', /blu (?:molto )?scur[oi]|blu navy|navy|blu notte/],
  ['Nero', /ner[oaie]/], ['Bianco', /bianc(?:o|a|hi|he)/], ['Grigio', /grig(?:io|ia|i|ie)|antracite/],
  ['Beige', /beige|crema|panna|avorio|ecru|sabbia|cammello/], ['Marrone', /marron[ei]|cuoio|tabacco|cioccolato/],
  ['Bordeaux', /bordeaux|bordo|vinaccia|granata/], ['Rosso', /ross[oaie]/], ['Rosa', /rosa|fucsia|cipria/],
  ['Arancione', /arancion[ei]|arancio/], ['Giallo', /giall[oaie]|senape/], ['Verde', /verd[ei]|oliva|kaki|cachi|khaki|salvia/],
  ['Azzurro', /azzurr[oaie]|celest[ei]|turchese/], ['Blu', /blu/], ['Viola', /viola|lilla|lavanda|glicine/],
];
const PATTERN = [
  ['Righe', /righ[ae]|righin\w*|rigat[oaie]|strisc\w*|gessat[oaie]/], ['Quadri', /quadr[io]|quadrett\w*|scozzes[ei]|tartan/],
  ['Fiori', /fior[ei]|fiorellin\w*|floreal[ei]/], ['Pois', /pois|puntini/], ['Animalier', /animalier|leopardat\w*|zebrat\w*|pitonat\w*/],
  ['Mimetico', /mimetic\w*|camouflage/], ['Stampa o logo', /stamp[ae]|stampat\w*|log[ho]i?|scritt[ae]|disegn[oi]/], ['Tinta unita', /tinta unita|monocolore/],
];

/** Every match as a whole word, in the order it is written. Longer matches win over the ones they contain. */
function find(text, list) {
  const hits = [];
  for (const [name, re] of list)
    for (const m of text.matchAll(new RegExp(`(?<![a-z])(?:${re.source})(?![a-z])`, 'g'))) hits.push({ name, at: m.index, end: m.index + m[0].length });
  hits.sort((a, b) => a.at - b.at || b.end - a.end);
  let end = 0;
  return hits.filter(h => h.at >= end && (end = h.end));
}

/** @returns {{category:string|null, pattern:string|null, colors:{name:string, tone:string|null}[]}} */
export function parseDescription(input) {
  const text = input.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  // "giacca di jeans" is a jacket: the material does not count.
  const category = find(text.replace(/(?:di|in) (?:tela )?jeans/g, m => ' '.repeat(m.length)), CATEGORY)[0]?.name ?? null;
  const colors = [];
  for (const h of find(text, COLOR)) {
    if (colors.some(c => c.name === h.name)) continue;
    const tone = /^ (?:molto )?(chiar|scur)[oaie]/.exec(text.slice(h.end))?.[1] ?? null;
    colors.push({ name: h.name, tone: tone && (tone === 'chiar' ? 'chiaro' : 'scuro') });
  }
  return { category, pattern: find(text, PATTERN)[0]?.name ?? null, colors: colors.slice(0, 4) };
}
