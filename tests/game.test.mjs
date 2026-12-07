import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.mjs';
import { PROMPTS, toPrompt, promptsFor, buildPuzzle } from '../src/wikidata.mjs';
import { DEMO } from '../src/demo.mjs';
import { SITE } from '../src/config.mjs';
import { documents, aiLinks } from '../src/docs.mjs';
import { etDate, resetAt, normalize, matchAnswer, TIERS } from '../public/rules.mjs';
import { homePage } from '../src/html.mjs';

function database(){
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../migrations/0002_pause.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../migrations/0003_population_estimates.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../migrations/0004_drop_population_estimates.sql',import.meta.url),'utf8'));
  const prepare=sql=>({
    bind(...args){
      const s=db.prepare(sql);
      return {
        async first(){return s.get(...args)||null},
        async all(){return {results:s.all(...args)}},
        async run(){const r=s.run(...args);return {success:true,meta:{changes:Number(r.changes)}}},
      };
    },
    async first(){return db.prepare(sql).get()||null},
  });
  return{prepare,async batch(statements){db.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}},close:()=>db.close()};
}
function service(){const env={DB:database(),BUCKET:{put:async()=>{},get:async()=>null},LOCAL_DEVELOPMENT:'true',REFERENCE_SYNC:'false',ASSETS:{fetch:async()=>new Response('not found',{status:404})}};let cookie='';return{env,async call(path,data,extra={}){const r=await worker.fetch(new Request('http://localhost:3051'+path,{...(data===undefined?{}:{method:'POST',body:JSON.stringify(data),headers:{'Content-Type':'application/json','Cookie':cookie,...extra}}),...(data===undefined?{headers:{Cookie:cookie,...extra}}:{})}),env,{});if(r.headers.get('Set-Cookie'))cookie=r.headers.get('Set-Cookie').split(';')[0];return{status:r.status,body:await r.json()}},cookie:()=>cookie};}

test('New York reset follows DST rather than device midnight',()=>{
  assert.equal(etDate(Date.parse('2026-10-17T03:59:59Z')),'2026-10-16');
  assert.equal(etDate(Date.parse('2026-10-17T04:00:00Z')),'2026-10-17');
  assert.equal(new Date(resetAt('2026-10-17')).toISOString(),'2026-10-18T04:00:00.000Z');
  assert.equal(new Date(resetAt('2026-12-17')).toISOString(),'2026-12-18T05:00:00.000Z');
});
test('answer matching normalizes accents, uses known aliases and avoids short fuzzy guesses',()=>{
  assert.equal(normalize('São Tomé & Príncipe'),'saotomeandprincipe');
  assert.equal(matchAnswer('mashed',DEMO.prompts[0].answers).answer,'Mashed potatoes');
  assert.equal(matchAnswer('Yttrum',DEMO.prompts[3].answers).correction,true);
  assert.equal(matchAnswer('xyz',DEMO.prompts[3].answers),null);
  assert.equal(matchAnswer('zzzzzzzzzz',DEMO.prompts[0].answers),null);
});
test('seven rounds are scored on server; retries cannot duplicate points; other browsers cannot read the run',async()=>{
  const s=service();let{body:game}=await s.call('/api/start',{});const id=game.runId;
  const correction=await s.call('/api/answer',{runId:id,round:0,answer:'mashed'});assert.equal(correction.body.correction,'Mashed potatoes');
  const rejected=await s.call('/api/answer',{runId:id,round:0,answer:'zzzzzzzzzz'});assert.equal(rejected.body.rejected,true);
  for(let i=0;i<7;i++){
    const answer=DEMO.prompts[i].answers.find(a=>a.tier==='krillion').answer;
    const result=await s.call('/api/answer',{runId:id,round:i,answer,confirm:true,score:99999});assert.equal(result.status,200);assert.equal(result.body.result.score,TIERS.krillion.score);game=result.body.state;
    const duplicate=await s.call('/api/answer',{runId:id,round:i,answer});assert.equal(duplicate.body.alreadyScored,true);assert.equal(duplicate.body.state.results.length,i+1);
    if(i<6){const n=await s.call('/api/next',{runId:id});assert.equal(n.body.round,i+1);}
  }
  assert.equal(game.score,700);assert.equal(game.completed,true);
  const same=await s.call('/api/start',{});assert.equal(same.body.runId,id);
  const review=await s.call('/api/review?run='+id);assert.equal(review.status,200);assert.equal(review.body.betterThan,null);assert.equal(review.body.population,0);
  const other=service();const missing=await other.call('/api/state?run='+id);assert.equal(missing.status,404);
  const csrf=await s.call('/api/start',{}, {Origin:'https://evil.example'});assert.equal(csrf.status,403);
  s.env.DB.close();other.env.DB.close();
});
test('review stays locked, pause is server-side and practice is separate',async()=>{
  const s=service();const{body:g}=await s.call('/api/start',{});
  assert.equal((await s.call('/api/review?run='+g.runId)).status,403);
  const paused=await s.call('/api/pause',{runId:g.runId,paused:true});assert.ok(paused.body.pausedAt);
  const resumed=await s.call('/api/pause',{runId:g.runId,paused:false});assert.equal(resumed.body.pausedAt,null);assert.ok(resumed.body.roundStart>=g.roundStart);
  const practice=await s.call('/api/start',{practice:true});assert.notEqual(practice.body.runId,g.runId);assert.equal(practice.body.mode,'practice');
  s.env.DB.close();
});
test('expired server windows cannot score late answers or be revived by pausing',async()=>{
  const s=service();const{body:g}=await s.call('/api/start',{});
  s.env.LOCAL_DEVELOPMENT='false';
  await s.env.DB.prepare('UPDATE runs SET round_start=? WHERE id=?').bind(Date.now()-30000,g.runId).run();
  const paused=await s.call('/api/pause',{runId:g.runId,paused:true});assert.equal(paused.body.pausedAt,null);
  const late=await s.call('/api/answer',{runId:g.runId,round:0,answer:'Pommes soufflées',confirm:true,timeout:true});
  assert.equal(late.body.result.score,0);assert.equal(late.body.state.round,1);s.env.DB.close();
});
test('four docs share product facts, full composes all three, config mutations propagate without private keys',()=>{
  const a=documents();assert.equal(Object.keys(a).length,4);
  for(const key of ['/llms.txt','/pricing.md','/models.md'])assert.ok(a['/llms-full.txt'].includes(a[key]));
  const changed=structuredClone(SITE);changed.price.amount=7;changed.price.label='Test pricing';changed.features.push('Isolated capability test');changed.secret='DO_NOT_LEAK';
  const b=documents(changed);assert.ok(b['/pricing.md'].includes('7 USD'));assert.ok(b['/models.md'].includes('Isolated capability test'));assert.ok(b['/llms-full.txt'].includes('Test pricing'));assert.ok(!JSON.stringify(b).includes('DO_NOT_LEAK'));
});
test('five AI destinations share one localized prompt, canonical docs and native link safety',()=>{
  for(const lang of SITE.languages){const links=aiLinks(lang);assert.equal(links.length,5);const q=links.map(a=>new URL(a.href).searchParams.get('q'));assert.equal(new Set(q).size,1);assert.ok(q[0].includes(SITE.origin+'/llms-full.txt'));assert.ok(q[0].includes(lang==='zh'?'用中文回答':'answer in English'));assert.equal(new URL(links.find(a=>a.name==='Google AI Mode').href).searchParams.get('udm'),'50');const html=homePage(lang);assert.ok(html.includes('noopener noreferrer nofollow'));assert.ok(html.includes('original-footer'));assert.ok(html.includes('AI &amp; Agent Docs'));}
});
test('SSR SEO exposes an expandable guide, correct canonical and no crawler-specific cloaking',()=>{
  const html=homePage();assert.ok(html.includes('<h1 aria-label="Krillion Game'));assert.ok(html.includes('<details id="guide"'));assert.ok(html.includes('https://krillion.rossmackenzie.co.uk/assets/og.png'));
  const text=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<[^>]+>/g,' '),words=text.match(/[A-Za-z]+(?:[’'-][A-Za-z]+)*/g),density=words.filter(w=>w.toLowerCase()==='krillion').length/words.length;
  assert.ok(words.length>1500);assert.ok(density>.03);assert.ok(!html.includes('googlebot'));
});
test('public docs GET and HEAD are readable UTF-8 and not SPA HTML',async()=>{
  const s=service();for(const path of Object.keys(documents()))for(const method of ['GET','HEAD']){const r=await worker.fetch(new Request('http://localhost:3051'+path,{method}),s.env,{});assert.equal(r.status,200);assert.match(r.headers.get('Content-Type'),/text\/plain; charset=utf-8/);const body=await r.text();if(method==='HEAD')assert.equal(body,'');else{assert.ok(body.startsWith('# OpenKrillion'));assert.ok(!body.includes('<!doctype html>'));}}s.env.DB.close();
});

test('scheduled sync is skipped when REFERENCE_SYNC is not enabled', async () => {
  const realFetch = globalThis.fetch; let called = false;
  globalThis.fetch = async () => { called = true; throw new Error('should not fetch'); };
  try {
    const waits = [];
    await worker.scheduled({}, { REFERENCE_SYNC: 'false' }, { waitUntil: p => waits.push(p) });
    await Promise.all(waits);
    assert.equal(called, false);
    assert.equal(waits.length, 0);
  } finally { globalThis.fetch = realFetch; }
});

test('admin stats are hidden without the token and count daily players only', async () => {
  const s = service();
  assert.equal((await s.call('/api/admin/stats')).status, 404);
  s.env.ADMIN_TOKEN = 'secret-token';
  assert.equal((await s.call('/api/admin/stats', undefined, { Authorization: 'Bearer wrong' })).status, 404);
  const { body: game } = await s.call('/api/start', {});
  for (let i = 0; i < 7; i++) {
    await s.call('/api/answer', { runId: game.runId, round: i, answer: DEMO.prompts[i].answers.find(a => a.tier === 'krillion').answer, confirm: true });
    if (i < 6) await s.call('/api/next', { runId: game.runId });
  }
  await s.call('/api/start', { practice: true });
  const stats = await s.call('/api/admin/stats', undefined, { Authorization: 'Bearer secret-token' });
  assert.equal(stats.status, 200);
  assert.deepEqual(stats.body.totals, { allTime: 1, last7Days: 1, last30Days: 1 });
  assert.deepEqual(stats.body.days[0], { date: etDate(), players: 1, finished: 1, averageScore: 700, newPlayers: 1, returningPlayers: 0 });
  s.env.DB.close();
});

test('Cloudflare Web Analytics loads only when a valid token is configured in production', () => {
  const beacon = 'static.cloudflareinsights.com/beacon.min.js';
  assert.ok(!homePage('en', {}).includes(beacon));
  assert.ok(!homePage('en', { CF_ANALYTICS_TOKEN: '0123456789abcdef0123456789abcdef', LOCAL_DEVELOPMENT: 'true' }).includes(beacon));
  assert.ok(!homePage('en', { CF_ANALYTICS_TOKEN: '"><script>alert(1)</script>' }).includes(beacon));
  assert.ok(homePage('en', { CF_ANALYTICS_TOKEN: '0123456789abcdef0123456789abcdef' }).includes(`data-cf-beacon='{"token":"0123456789abcdef0123456789abcdef"}'`));
});

// Fake Wikidata: every prompt returns `count` items, best-known first, each with one alias.
const wikidataRows = count => Response.json({ results: { bindings: Array.from({ length: count }, (_, i) => ({ label: { value: `Creature ${i}` }, links: { value: String(count - i) }, alts: { value: `beast number ${i} known by a deliberately long alternative name|c${i}` } })) } });

test('Wikidata rows become ranked tiers with one gem, deduplicated aliases and no ID-only labels', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ label: `Item ${i}`, links: 100 - i, aliases: [`Alt ${i}`, `Item ${i}`, i ? 'Item 0' : 'x'] }));
  rows.push({ label: 'Q123', links: 500, aliases: [] }, { label: 'item 0', links: 1, aliases: [] });
  const p = toPrompt({ id: 'test', text: 'Name an item' }, rows, '2030-01-01');
  assert.equal(p.answers.length, 20);
  assert.deepEqual(p.answers.slice(0, 3).map(a => a.tier), ['plankton', 'plankton', 'plankton']);
  assert.equal(p.answers[3].tier, 'schooler');
  assert.equal(p.answers.filter(a => a.tier === 'krillion').length, 1);
  assert.ok(p.answers.findIndex(a => a.tier === 'krillion') >= 14, 'the gem is one of the least-known answers');
  assert.match(p.answers.find(a => a.tier === 'krillion').quip, /^Only \d+ Wikipedia edition/);
  assert.deepEqual(p.answers[5].aliases, ['Alt 5'], 'aliases that repeat the label or name another answer are dropped');
  assert.throws(() => toPrompt({ id: 'tiny', text: 'x' }, rows.slice(0, 5), '2030-01-01'));
});

test('days follow a fixed rotation that uses every prompt before repeating', () => {
  assert.deepEqual(promptsFor(140).map(p => p.id), promptsFor(140).map(p => p.id));
  const fortnight = Array.from({ length: 14 }, (_, d) => promptsFor(d + 1).slice(0, 7).map(p => p.id));
  for (let d = 1; d < 14; d++) assert.notDeepEqual(fortnight[d], fortnight[d - 1]);
  assert.ok(new Set(fortnight.flat()).size >= 90, 'two weeks of puzzles barely repeat');
  assert.equal(new Set(PROMPTS.map(p => p.id)).size, PROMPTS.length, 'prompt ids are unique');
});

test('a puzzle uses seven different families and skips prompts that fail', async () => {
  let calls = 0;
  const puzzle = await buildPuzzle('2030-01-01', 900, { query: async () => { if (calls++ === 0) throw new Error('timeout'); return Array.from({ length: 30 }, (_, i) => ({ label: `A${i}`, links: 30 - i, aliases: [] })); } });
  assert.equal(puzzle.prompts.length, 7);
  assert.deepEqual(puzzle.prompts.map(p => p.id), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
  const families = puzzle.prompts.map(p => PROMPTS.find(q => q.text === p.text).family);
  assert.equal(new Set(families).size, 7);
  assert.equal(calls, 8, 'one failed prompt was replaced by the next candidate');
});

test('the daily sync builds from Wikidata, stores large days in R2 and is not rebuilt by the cron', async () => {
  const realNow = Date.now, realFetch = globalThis.fetch;
  const fixed = Date.parse('2030-06-01T18:00:00Z'); Date.now = () => fixed;
  try {
    const date = etDate(fixed), requested = [];
    globalThis.fetch = async (url, init) => { requested.push({ url: String(url), ua: init?.headers?.['User-Agent'] }); return wikidataRows(3000); };
    const s = service(), objects = new Map();
    s.env.REFERENCE_SYNC = 'true';
    s.env.BUCKET = { put: async (k, v) => { objects.set(k, v); }, get: async k => objects.has(k) ? { json: async () => JSON.parse(objects.get(k)) } : null };
    const { body: puzzle } = await s.call('/api/today');
    assert.equal(puzzle.sample, false);
    assert.equal(puzzle.source, 'Daily puzzle generated from Wikidata');
    assert.equal(puzzle.prompts.length, 7);
    assert.ok(requested.every(r => r.url.startsWith('https://query.wikidata.org/sparql?query=') && /OpenKrillion/.test(r.ua)));
    const row = await s.env.DB.prepare('SELECT content FROM puzzles WHERE date=?').bind(date).first();
    assert.equal(JSON.parse(row.content).stored, 'r2', 'a 21,000-answer day is kept in R2');
    const { body: game } = await s.call('/api/start', {});
    const hit = await s.call('/api/answer', { runId: game.runId, round: 0, answer: 'Creature 2999', confirm: true });
    assert.equal(hit.body.result.answer, 'Creature 2999');
    const alias = await s.call('/api/answer', { runId: game.runId, round: 1, answer: 'c17', confirm: true });
    assert.equal(alias.status, 200);
    const before = requested.length, waits = [];
    await worker.scheduled({}, s.env, { waitUntil: p => waits.push(p) });
    await Promise.all(waits);
    assert.equal(requested.length, before, 'the cron leaves an existing day alone');
    s.env.DB.close();
  } finally { Date.now = realNow; globalThis.fetch = realFetch; }
});

test('a sample day is not cached in memory: a later sync shows at once, and the build is retried every 30 minutes', async () => {
  const realNow = Date.now, realFetch = globalThis.fetch;
  let now = Date.parse('2030-09-01T18:00:00Z'); Date.now = () => now;
  try {
    let wikidataUp = false, calls = 0;
    globalThis.fetch = async () => { calls++; return wikidataUp ? wikidataRows(40) : new Response('busy', { status: 502 }); };
    const s = service(); s.env.REFERENCE_SYNC = 'true';
    assert.equal((await s.call('/api/today')).body.sample, true, 'Wikidata down: sample served');
    await s.call('/api/start', {});
    const date = etDate(now), stored = { date, dayNumber: 1, source: 'Daily puzzle generated from Wikidata', prompts: DEMO.prompts.map(p => ({ ...p, text: 'Real: ' + p.text })) };
    // Another isolate's admin sync writes the real puzzle; this isolate must pick it up straight away.
    await s.env.DB.prepare('UPDATE puzzles SET content=? WHERE date=?').bind(JSON.stringify(stored), date).run();
    const after = (await s.call('/api/today')).body;
    assert.equal(after.sample, false);
    assert.match(after.prompts[0].text, /^Real: /);
    s.env.DB.close();

    const t = service(); t.env.REFERENCE_SYNC = 'true'; now += 86400000;
    assert.equal((await t.call('/api/today')).body.sample, true);
    await t.call('/api/start', {});
    wikidataUp = true; const before = calls;
    assert.equal((await t.call('/api/today')).body.sample, true, 'no retry within 30 minutes');
    assert.equal(calls, before);
    now += 31 * 60 * 1000;
    assert.equal((await t.call('/api/today')).body.sample, false, 'retried after 30 minutes and built the real puzzle');
    t.env.DB.close();
  } finally { Date.now = realNow; globalThis.fetch = realFetch; }
});

test('building a day gives up quickly when Wikidata is down', async () => {
  let calls = 0;
  await assert.rejects(buildPuzzle('2030-01-01', 900, { query: async () => { calls++; throw new Error('502'); } }), /Wikidata unavailable/);
  assert.equal(calls, 6);
});
