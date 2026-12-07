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

export const PROMPTS = [
  ...each('countries', 'Name a country in {}', `?item wdt:P31 wd:Q3624078 ; wdt:P30 {} . FILTER NOT EXISTS { ?item wdt:P576 [] }`, CONTINENTS),
  ...each('capitals', 'Name the capital city of a country in {}', `${SOVEREIGN} ?country wdt:P30 {} ; wdt:P36 ?item .`, CONTINENTS),
  ...each('cities', 'Name a city in {} with over 100,000 people', `?item wdt:P17 {} ; wdt:P31/wdt:P279* wd:Q515 ; wdt:P1082 ?pop . FILTER(?pop > 100000)`,
    [['Q145', 'the United Kingdom'], ['Q30', 'the United States'], ['Q142', 'France'], ['Q183', 'Germany'], ['Q38', 'Italy'], ['Q29', 'Spain'], ['Q17', 'Japan'], ['Q155', 'Brazil'], ['Q16', 'Canada'], ['Q408', 'Australia'], ['Q96', 'Mexico'], ['Q668', 'India']]),
  one('us-states', 'us-states', 'Name a US state', '?item wdt:P31 wd:Q35657 .'),
  one('english-counties', 'english-counties', 'Name a ceremonial county of England', '?item wdt:P31 wd:Q180673 .'),
  one('london-boroughs', 'london-boroughs', 'Name a London borough', '?item wdt:P31 wd:Q211690 .'),
  one('tube', 'tube', 'Name a London Underground station', '?item wdt:P31/wdt:P279* wd:Q928830 ; wdt:P16 wd:Q20075 .'),
  one('uk-rivers', 'uk-rivers', 'Name a river in the United Kingdom', '?item wdt:P31 wd:Q4022 ; wdt:P17 wd:Q145 .', { minLinks: 3 }),
  ...each('heritage', 'Name a UNESCO World Heritage Site in {}', '?item wdt:P1435 wd:Q9259 ; wdt:P17 {} .',
    [['Q145', 'the United Kingdom'], ['Q38', 'Italy'], ['Q142', 'France'], ['Q29', 'Spain'], ['Q148', 'China']]),
  one('elements', 'elements', 'Name a chemical element', '?item wdt:P31 wd:Q11344 ; wdt:P1086 ?z . FILTER(?z <= 118)'),
  one('constellations', 'constellations', 'Name a constellation', '?item wdt:P31 wd:Q8928 .'),
  ...each('moons', 'Name a moon of {}', '?item wdt:P397 {} ; wdt:P31/wdt:P279* wd:Q2537 .', [['Q193', 'Saturn'], ['Q319', 'Jupiter']]),
  one('dog-breeds', 'dog-breeds', 'Name a dog breed', '?item wdt:P31 wd:Q39367 .', { minLinks: 3 }),
  one('cat-breeds', 'cat-breeds', 'Name a cat breed', '?item wdt:P31 wd:Q43577 .'),
  one('horse-breeds', 'horse-breeds', 'Name a horse breed', '?item wdt:P31 wd:Q1160573 .', { minLinks: 3 }),
  one('cheeses', 'cheeses', 'Name a cheese', '?item wdt:P31/wdt:P279* wd:Q10943 .', { minLinks: 4 }),
  one('french-cheeses', 'cheeses', 'Name a French cheese', '?item wdt:P31/wdt:P279* wd:Q10943 ; wdt:P495 wd:Q142 .'),
  one('cocktails', 'cocktails', 'Name a cocktail', '?item wdt:P31/wdt:P279* wd:Q134768 .', { minLinks: 2 }),
  one('grapes', 'grapes', 'Name a grape variety used for wine', '?item wdt:P31 wd:Q10978 .', { minLinks: 3 }),
  one('pasta', 'pasta', 'Name a type of pasta', '?item wdt:P279+ wd:Q178 .'),
  one('programming', 'programming', 'Name a programming language', '?item wdt:P31 wd:Q9143 .', { minLinks: 8 }),
  one('pokemon', 'pokemon', 'Name a Pokémon', '?item wdt:P31 wd:Q3966183 .'),
  one('greek-gods', 'gods', 'Name a Greek god or goddess', '?item wdt:P31/wdt:P279* wd:Q22989102 .', { minLinks: 3 }),
  one('board-games', 'games', 'Name a board game', '?item wdt:P31 wd:Q131436 .', { minLinks: 6 }),
  one('card-games', 'games', 'Name a card game', '?item wdt:P31/wdt:P279* wd:Q142714 .', { minLinks: 4 }),
  one('martial-arts', 'martial-arts', 'Name a martial art', '?item wdt:P31/wdt:P279* wd:Q11417 .', { minLinks: 4 }),
  one('string-instruments', 'instruments', 'Name a string instrument', '?item wdt:P279+ wd:Q1798603 .', { minLinks: 4 }),
  ...each('films', 'Name a film directed by {}', '?item wdt:P57 {} ; wdt:P31/wdt:P279* wd:Q11424 .',
    [['Q8877', 'Steven Spielberg'], ['Q7374', 'Alfred Hitchcock'], ['Q2001', 'Stanley Kubrick'], ['Q41148', 'Martin Scorsese'], ['Q25191', 'Christopher Nolan'], ['Q3772', 'Quentin Tarantino'], ['Q8006', 'Akira Kurosawa'], ['Q56094', 'Francis Ford Coppola'], ['Q56005', 'Ridley Scott'], ['Q56008', 'Tim Burton'], ['Q42574', 'James Cameron'], ['Q25089', 'Woody Allen'], ['Q43203', 'Clint Eastwood'], ['Q55400', 'Hayao Miyazaki']]),
  ...each('songs', 'Name a song by {}', '?item wdt:P175 {} ; wdt:P31/wdt:P279* wd:Q7366 .',
    [['Q1299', 'the Beatles'], ['Q15862', 'Queen'], ['Q18234', 'ABBA'], ['Q1744', 'Madonna'], ['Q2831', 'Michael Jackson'], ['Q2808', 'Elton John'], ['Q5383', 'David Bowie'], ['Q26876', 'Taylor Swift'], ['Q11036', 'the Rolling Stones'], ['Q36153', 'Beyoncé'], ['Q303', 'Elvis Presley'], ['Q392', 'Bob Dylan'], ['Q7542', 'Prince']]),
  ...each('albums', 'Name an album by {}', '?item wdt:P175 {} ; wdt:P31 wd:Q482994 .',
    [['Q1299', 'the Beatles'], ['Q15862', 'Queen'], ['Q5383', 'David Bowie'], ['Q26876', 'Taylor Swift'], ['Q11036', 'the Rolling Stones'], ['Q392', 'Bob Dylan']]),
  ...each('novels', 'Name a novel by {}', '?item wdt:P50 {} ; wdt:P31/wdt:P279* wd:Q8261 .',
    [['Q5686', 'Charles Dickens'], ['Q36322', 'Jane Austen'], ['Q39829', 'Stephen King'], ['Q35064', 'Agatha Christie'], ['Q46248', 'Terry Pratchett'], ['Q33977', 'Jules Verne'], ['Q82104', 'Ian Fleming'], ['Q42511', 'H. G. Wells'], ['Q40909', 'Virginia Woolf'], ['Q25161', 'Roald Dahl']]),
  one('shakespeare', 'shakespeare', 'Name a play by William Shakespeare', '?item wdt:P50 wd:Q692 ; wdt:P31/wdt:P279* wd:Q25379 .'),
  one('bond-films', 'series', 'Name a James Bond film', '?item wdt:P179 wd:Q2484680 .'),
  one('mcu-films', 'series', 'Name a Marvel Cinematic Universe film', '?item wdt:P179 wd:Q642878 ; wdt:P31/wdt:P279* wd:Q11424 .'),
  one('pixar', 'studios', 'Name a Pixar film', '?item wdt:P272 wd:Q127552 ; wdt:P31/wdt:P279* wd:Q11424 .'),
  one('disney', 'studios', 'Name a Walt Disney Animation Studios film', '?item wdt:P272 wd:Q1047410 ; wdt:P31/wdt:P279* wd:Q11424 .'),
  one('simpsons', 'characters', 'Name a character from The Simpsons', '?item wdt:P1441 wd:Q886 ; wdt:P31/wdt:P279* wd:Q95074 .'),
  one('star-wars', 'characters', 'Name a Star Wars character', '?item wdt:P1080 wd:Q462 ; wdt:P31/wdt:P279* wd:Q95074 .', { minLinks: 2 }),
  one('harry-potter', 'characters', 'Name a Harry Potter character', '?item wdt:P1441/wdt:P179 wd:Q8337 ; wdt:P31/wdt:P279* wd:Q95074 .'),
  ...each('office', 'Name a {}', '?item wdt:P39 {} .',
    [['Q14211', 'Prime Minister of the United Kingdom'], ['Q11696', 'President of the United States'], ['Q842606', 'Roman emperor']]),
  ...each('nobel', 'Name a winner of the {}', '?item wdt:P166 {} .',
    [['Q37922', 'Nobel Prize in Literature'], ['Q38104', 'Nobel Prize in Physics'], ['Q35637', 'Nobel Peace Prize'], ['Q44585', 'Nobel Prize in Chemistry']]),
  one('best-picture', 'oscars', 'Name a film that won the Oscar for Best Picture', '?item wdt:P166 wd:Q102427 .'),
  ...each('oscars', 'Name a winner of the Oscar for {}', '?item wdt:P166 {} .', [['Q103916', 'Best Actor'], ['Q103618', 'Best Actress']]),
  one('ballon-dor', 'football', 'Name a winner of the Ballon d’Or', '?item wdt:P166 wd:Q166177 .'),
];

export function sparql(prompt) {
  const minLinks = prompt.minLinks ?? 1;
  return `SELECT ?item ?label ?links (GROUP_CONCAT(DISTINCT ?alt; separator="|") AS ?alts) WHERE {
  { SELECT DISTINCT ?item WHERE { ${prompt.where} } LIMIT 5000 }
  ?item wikibase:sitelinks ?links . FILTER(?links >= ${minLinks})
  ?item rdfs:label ?label . FILTER(LANG(?label) = "en")
  OPTIONAL { ?item skos:altLabel ?alt . FILTER(LANG(?alt) = "en") }
} GROUP BY ?item ?label ?links`;
}

export async function queryPrompt(prompt, { timeout = 25000 } = {}) {
  const response = await fetch(`${ENDPOINT}?query=${encodeURIComponent(sparql(prompt))}`, { headers: { Accept: 'application/sparql-results+json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`Wikidata ${response.status} for ${prompt.id}`);
  return (await response.json()).results.bindings.map(b => ({ label: b.label.value, links: Number(b.links.value), aliases: b.alts?.value ? b.alts.value.split('|') : [] }));
}

// Small deterministic PRNG so a date always produces the same choices.
const seeded = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hash = text => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

export const MIN_ANSWERS = 12;
// Turns raw Wikidata rows into a game prompt: rank by fame, cut into tiers, pick one gem.
export function toPrompt(prompt, rows, date) {
  const seen = new Set(), items = [];
  for (const row of rows.sort((a, b) => b.links - a.links || a.label.localeCompare(b.label))) {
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

// The same date always draws the same seven prompts, from seven different families.
export function promptsFor(date) {
  const random = seeded(hash(date)), order = PROMPTS.map(p => [random(), p]).sort((a, b) => a[0] - b[0]).map(([, p]) => p);
  return order;
}

export async function buildPuzzle(date, dayNumber, { query = queryPrompt } = {}) {
  const families = new Set(), prompts = [];
  for (const candidate of promptsFor(date)) {
    if (prompts.length === 7) break;
    if (families.has(candidate.family)) continue;
    try { prompts.push({ id: `p${prompts.length + 1}`, ...toPrompt(candidate, await query(candidate), date) }); families.add(candidate.family); }
    catch (e) { console.warn('Skipping prompt', candidate.id, e.message); }
  }
  if (prompts.length < 7) throw new Error('Not enough Wikidata prompts available');
  if (!prompts.every(p => p.answers.every(a => TIERS[a.tier]))) throw new Error('Invalid tier');
  return { date, dayNumber, source: 'Daily puzzle generated from Wikidata', prompts };
}
