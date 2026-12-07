// Daily puzzles built from Wikidata (public domain, CC0).
// Each prompt is a SPARQL pattern that binds ?item; every English label (and alias) of a matching
// item is an accepted answer. Rarity comes from how many Wikipedia editions cover the item
// (its sitelink count): the best-known answers float, the least-known sink.
import { TIERS, normalize } from '../public/rules.mjs';

const UA = 'OpenKrillion/1.0 (https://krillion.rossmackenzie.co.uk/about)';
const ENDPOINT = 'https://query.wikidata.org/sparql';
const one = (id, family, text, where, opts = {}) => ({ id, family, text, where, ...opts });
const each = (family, text, where, params, opts = {}) => params.map(([q, name]) => one(`${family}-${q}`, family, text.replace('{}', name), where.replaceAll('{}', `wd:${q}`), opts));

const CONTINENTS = [['Q46', 'Europe'], ['Q15', 'Africa'], ['Q48', 'Asia'], ['Q18', 'South America'], ['Q49', 'North America']];
const SOVEREIGN = '?country wdt:P31 wd:Q3624078 . FILTER NOT EXISTS { ?country wdt:P576 [] }';

// Options: minLinks (minimum Wikipedia editions), human (people only), released (published works only),
// open (no closed/dissolved items), strip (regex removed from the displayed name, full name still accepted),
// exclude (regex of labels to drop).
const HUMAN = { human: true }, WORK = { released: true };
export const PROMPTS = [
  ...each('countries', 'Name a country in {}', `?item wdt:P31 wd:Q3624078 ; wdt:P30 {} .`, CONTINENTS, { open: true }),
  ...each('capitals', 'Name the capital city of a country in {}', `${SOVEREIGN} ?country wdt:P30 {} ; wdt:P36 ?item .`, CONTINENTS),
  ...each('cities', 'Name a city in {} with over 100,000 people', `?item wdt:P17 {} ; wdt:P31/wdt:P279* wd:Q515 ; wdt:P1082 ?pop . FILTER(?pop > 100000)`,
    [['Q145', 'the United Kingdom'], ['Q30', 'the United States'], ['Q142', 'France'], ['Q183', 'Germany'], ['Q38', 'Italy'], ['Q29', 'Spain'], ['Q17', 'Japan'], ['Q155', 'Brazil'], ['Q16', 'Canada'], ['Q408', 'Australia'], ['Q96', 'Mexico'], ['Q668', 'India']],
    { minLinks: 15, open: true, exclude: '(Métropole|Metropolis|^Greater |County Borough|–|-ku$| City$| city$)' }),
  one('us-states', 'us-states', 'Name a US state', '?item wdt:P31 wd:Q35657 .'),
  one('english-counties', 'english-counties', 'Name a ceremonial county of England', '?item wdt:P31 wd:Q180673 .', { open: true }),
  one('london-boroughs', 'london-boroughs', 'Name a London borough', '?item wdt:P31 wd:Q211690 .', { strip: '^(London Borough of|Royal Borough of) ' }),
  one('tube', 'tube', 'Name a London Underground station', '?item wdt:P31/wdt:P279* wd:Q928830 ; wdt:P16 wd:Q20075 . FILTER NOT EXISTS { ?item wdt:P3999 [] }', { open: true, strip: ' (tube|Underground) station$' }),
  one('uk-rivers', 'uk-rivers', 'Name a river in the United Kingdom', '?item wdt:P31 wd:Q4022 ; wdt:P17 wd:Q145 .', { minLinks: 8, strip: '^River ' }),
  ...each('heritage', 'Name a UNESCO World Heritage Site in {}', '?item wdt:P1435 wd:Q9259 ; wdt:P17 {} .',
    [['Q145', 'the United Kingdom'], ['Q38', 'Italy'], ['Q142', 'France'], ['Q29', 'Spain'], ['Q148', 'China']], { minLinks: 12 }),
  one('elements', 'elements', 'Name a chemical element', '?item wdt:P31 wd:Q11344 ; wdt:P1086 ?z . FILTER(?z <= 118)'),
  one('constellations', 'constellations', 'Name a constellation', '?item wdt:P31 wd:Q8928 .', { minLinks: 30 }),
  ...each('moons', 'Name a moon of {}', '?item wdt:P397 {} ; wdt:P31/wdt:P279* wd:Q2537 .', [['Q193', 'Saturn'], ['Q319', 'Jupiter']], { exclude: '^S/\\d{4}' }),
  one('dog-breeds', 'dog-breeds', 'Name a dog breed', '?item wdt:P31 wd:Q39367 .', { minLinks: 8 }),
  one('cat-breeds', 'cat-breeds', 'Name a cat breed', '?item wdt:P31 wd:Q43577 .', { minLinks: 6, exclude: '^Mixed', strip: ' cat$' }),
  one('horse-breeds', 'horse-breeds', 'Name a horse breed', '?item wdt:P31 wd:Q1160573 .', { minLinks: 8 }),
  one('cheeses', 'cheeses', 'Name a cheese', '?item wdt:P31/wdt:P279* wd:Q10943 .', { minLinks: 8, strip: ' (cheese|PDO)$' }),
  one('french-cheeses', 'cheeses', 'Name a French cheese', '?item wdt:P31/wdt:P279* wd:Q10943 ; wdt:P495 wd:Q142 .', { strip: ' (cheese|PDO)$' }),
  one('cocktails', 'cocktails', 'Name a cocktail', '?item wdt:P31/wdt:P279* wd:Q134768 .', { minLinks: 4 }),
  one('pasta', 'pasta', 'Name a type of pasta', '?item wdt:P279+ wd:Q178 .', { minLinks: 8 }),
  one('programming', 'programming', 'Name a programming language', '?item wdt:P31 wd:Q9143 .', { minLinks: 12 }),
  one('greek-gods', 'gods', 'Name a Greek god or goddess', '?item wdt:P31/wdt:P279* wd:Q22989102 .', { minLinks: 12 }),
  one('board-games', 'games', 'Name a board game', '?item wdt:P31 wd:Q131436 .', { minLinks: 8 }),
  one('card-games', 'games', 'Name a card game', '?item wdt:P31/wdt:P279* wd:Q142714 .', { minLinks: 8 }),
  one('martial-arts', 'martial-arts', 'Name a martial art', '?item wdt:P31/wdt:P279* wd:Q11417 .', { minLinks: 4 }),
  ...each('films', 'Name a film directed by {}', '?item wdt:P57 {} ; wdt:P31/wdt:P279* wd:Q11424 .',
    [['Q8877', 'Steven Spielberg'], ['Q7374', 'Alfred Hitchcock'], ['Q2001', 'Stanley Kubrick'], ['Q41148', 'Martin Scorsese'], ['Q8006', 'Akira Kurosawa'], ['Q56094', 'Francis Ford Coppola'], ['Q56005', 'Ridley Scott'], ['Q56008', 'Tim Burton'], ['Q25089', 'Woody Allen'], ['Q43203', 'Clint Eastwood'], ['Q55400', 'Hayao Miyazaki']],
    { ...WORK, minLinks: 3 }),
  ...each('songs', 'Name a song by {}', '?item wdt:P175 {} ; wdt:P31 ?kind . VALUES ?kind { wd:Q7366 wd:Q105543609 wd:Q134556 }',
    [['Q1299', 'the Beatles'], ['Q15862', 'Queen'], ['Q1744', 'Madonna'], ['Q2831', 'Michael Jackson'], ['Q2808', 'Elton John'], ['Q5383', 'David Bowie'], ['Q26876', 'Taylor Swift'], ['Q11036', 'the Rolling Stones'], ['Q36153', 'Beyoncé'], ['Q303', 'Elvis Presley'], ['Q392', 'Bob Dylan'], ['Q7542', 'Prince']]),
  ...each('albums', 'Name a studio album by {}', '?item wdt:P175 {} ; wdt:P31 wd:Q482994 ; wdt:P7937 wd:Q208569 .',
    [['Q1299', 'the Beatles'], ['Q15862', 'Queen'], ['Q5383', 'David Bowie'], ['Q26876', 'Taylor Swift'], ['Q11036', 'the Rolling Stones'], ['Q392', 'Bob Dylan']], { ...WORK, exclude: "(Anniversary|Edition|Taylor's Version|\\(Live|Live from| Live$)" }),
  ...each('books', 'Name a book by {}', '?item wdt:P50 {} ; wdt:P31 ?kind . VALUES ?kind { wd:Q7725634 wd:Q8261 wd:Q47461344 wd:Q571 }',
    [['Q5686', 'Charles Dickens'], ['Q36322', 'Jane Austen'], ['Q39829', 'Stephen King'], ['Q35064', 'Agatha Christie'], ['Q46248', 'Terry Pratchett'], ['Q33977', 'Jules Verne'], ['Q82104', 'Ian Fleming'], ['Q42511', 'H. G. Wells'], ['Q25161', 'Roald Dahl']], { minLinks: 2 }),
  one('bond-films', 'series', 'Name a James Bond film', '?item wdt:P179 wd:Q2484680 .', WORK),
  one('mcu-films', 'series', 'Name a Marvel Cinematic Universe film', '?item wdt:P179 wd:Q642878 ; wdt:P31/wdt:P279* wd:Q11424 .', WORK),
  one('pixar', 'studios', 'Name a Pixar film', '?item wdt:P272 wd:Q127552 ; wdt:P31/wdt:P279* wd:Q11424 .', { ...WORK, minLinks: 15 }),
  one('disney', 'studios', 'Name a Walt Disney Animation Studios film', '?item wdt:P272 wd:Q1047410 ; wdt:P31/wdt:P279* wd:Q11424 .', { ...WORK, minLinks: 15 }),
  one('simpsons', 'characters', 'Name a character from The Simpsons', '?item wdt:P1441 wd:Q886 ; wdt:P31/wdt:P279* wd:Q95074 .'),
  one('harry-potter', 'characters', 'Name a Harry Potter character', '?item wdt:P1441/wdt:P179 wd:Q8337 ; wdt:P31/wdt:P279* wd:Q95074 .', { minLinks: 2 }),
  ...each('office', 'Name a {}', '?item wdt:P39 {} .',
    [['Q14211', 'Prime Minister of the United Kingdom'], ['Q11696', 'President of the United States'], ['Q842606', 'Roman emperor']], HUMAN),
  ...each('nobel', 'Name a winner of the {}', '?item wdt:P166 {} .',
    [['Q37922', 'Nobel Prize in Literature'], ['Q38104', 'Nobel Prize in Physics'], ['Q44585', 'Nobel Prize in Chemistry']], HUMAN),
  one('nobel-Q35637', 'nobel', 'Name a winner of the Nobel Peace Prize', '?item wdt:P166 wd:Q35637 .'),
  one('best-picture', 'oscars', 'Name a film that won the Oscar for Best Picture', '?item wdt:P166 wd:Q102427 ; wdt:P31/wdt:P279* wd:Q11424 .'),
  ...each('oscars', 'Name a winner of the Oscar for {}', '?item wdt:P166 {} .', [['Q103916', 'Best Actor'], ['Q103618', 'Best Actress']], HUMAN),
  one('ballon-dor', 'football', 'Name a winner of the Ballon d’Or', '?item wdt:P166 wd:Q166177 .', HUMAN),
];

export function sparql(prompt) {
  const minLinks = prompt.minLinks ?? 1;
  const extra = [prompt.human && '?item wdt:P31 wd:Q5 .', prompt.released && '?item wdt:P577 ?released . FILTER(?released < NOW())', prompt.open && 'FILTER NOT EXISTS { ?item wdt:P576 [] }'].filter(Boolean).join(' ');
  return `SELECT ?item ?label ?links (GROUP_CONCAT(DISTINCT ?alt; separator="|") AS ?alts) WHERE {
  ${prompt.where} ${extra}
  ?item wikibase:sitelinks ?links . FILTER(?links >= ${minLinks})
  ?item rdfs:label ?label . FILTER(LANG(?label) = "en")
  OPTIONAL { ?item skos:altLabel ?alt . FILTER(LANG(?alt) = "en") }
} GROUP BY ?item ?label ?links LIMIT 5000`;
}

export async function queryPrompt(prompt, { timeout = 25000 } = {}) {
  const response = await fetch(`${ENDPOINT}?query=${encodeURIComponent(sparql(prompt))}`, { headers: { Accept: 'application/sparql-results+json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`Wikidata ${response.status} for ${prompt.id}`);
  return (await response.json()).results.bindings.map(b => ({ label: b.label.value.charAt(0).toUpperCase() + b.label.value.slice(1), links: Number(b.links.value), aliases: b.alts?.value ? b.alts.value.split('|') : [] }));
}

// Small deterministic PRNG so a date always produces the same choices.
const seeded = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hash = text => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

export const MIN_ANSWERS = 12, MAX_FAILURES = 6;
// Turns raw Wikidata rows into a game prompt: rank by fame, cut into tiers, pick one gem.
export function toPrompt(prompt, rows, date) {
  const seen = new Set(), items = [], strip = prompt.strip && new RegExp(prompt.strip, 'i'), exclude = prompt.exclude && new RegExp(prompt.exclude);
  for (const raw of rows.sort((a, b) => b.links - a.links || a.label.localeCompare(b.label))) {
    if (exclude?.test(raw.label)) continue;
    const short = strip ? raw.label.replace(strip, '').trim() : raw.label;
    const row = short && short !== raw.label ? { ...raw, label: short, aliases: [raw.label, ...raw.aliases] } : raw;
    const key = normalize(row.label);
    if (!key || seen.has(key) || /^Q\d+$/.test(row.label)) continue;
    seen.add(key); items.push(row);
  }
  if (items.length < MIN_ANSWERS) throw new Error(`Only ${items.length} answers for ${prompt.id}`);
  const n = items.length, cut = [Math.ceil(n * .15), Math.ceil(n * .40), Math.ceil(n * .70)];
  const tierAt = i => i < cut[0] ? 'plankton' : i < cut[1] ? 'schooler' : i < cut[2] ? 'rare' : 'deepcut';
  const deep = items.map((_, i) => i).filter(i => tierAt(i) === 'deepcut');
  const gem = deep[Math.floor(seeded(hash(date + prompt.id))() * deep.length)];
  const labels = new Set(items.map(r => normalize(r.label)));
  return {
    text: prompt.text,
    answers: items.map((row, i) => {
      const tier = i === gem ? 'krillion' : tierAt(i);
      const aliases = [...new Set(row.aliases.filter(a => { const k = normalize(a); return k.length >= 2 && k !== normalize(row.label) && !labels.has(k); }))].slice(0, 12);
      return { answer: row.label, tier, ...(aliases.length ? { aliases } : {}), ...(tier === 'krillion' ? { quip: `Only ${row.links} Wikipedia edition${row.links === 1 ? '' : 's'} cover${row.links === 1 ? 's' : ''} this one.` } : {}) };
    }),
  };
}

// The library is shuffled once into a fixed rotation of seven-prompt blocks, each from seven different
// families. Day n plays block n, so no prompt repeats until the whole rotation has been used.
function rotation() {
  const random = seeded(hash('openkrillion-rotation')), pool = PROMPTS.map(p => [random(), p]).sort((a, b) => a[0] - b[0]).map(([, p]) => p), blocks = [];
  while (pool.length) {
    const block = [], families = new Set();
    for (let i = 0; i < pool.length && block.length < 7;) {
      if (families.has(pool[i].family)) { i++; continue; }
      families.add(pool[i].family); block.push(...pool.splice(i, 1));
    }
    blocks.push(block);
  }
  return blocks;
}
const ROTATION = rotation();
// Candidates for a day: its own block first, then the following blocks as spares if a prompt fails.
export function promptsFor(dayNumber) {
  const n = ROTATION.length, start = ((dayNumber % n) + n) % n;
  return Array.from({ length: n }, (_, k) => ROTATION[(start + k) % n]).flat();
}

export async function buildPuzzle(date, dayNumber, { query = queryPrompt } = {}) {
  const families = new Set(), prompts = [];
  let failures = 0;
  for (const candidate of promptsFor(dayNumber)) {
    if (prompts.length === 7) break;
    if (families.has(candidate.family)) continue;
    try { prompts.push({ id: `p${prompts.length + 1}`, ...toPrompt(candidate, await query(candidate), date) }); families.add(candidate.family); }
    catch (e) {
      console.warn('Skipping prompt', candidate.id, e.message);
      // Several failures in a row usually mean Wikidata itself is down; give up rather than try the whole library.
      if (++failures >= MAX_FAILURES) throw new Error(`Wikidata unavailable after ${failures} failed prompts`);
    }
  }
  if (prompts.length < 7) throw new Error('Not enough Wikidata prompts available');
  if (!prompts.every(p => p.answers.every(a => TIERS[a.tier]))) throw new Error('Invalid tier');
  return { date, dayNumber, source: 'Daily puzzle generated from Wikidata', prompts };
}
