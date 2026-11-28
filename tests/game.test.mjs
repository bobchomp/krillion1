import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker, { validateReference, estimateDistribution } from '../src/worker.mjs';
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
test('reference import validates date, question identity and tier whitelist',()=>{
  const date='2026-10-17';const today={date,dayNumber:94,prompts:DEMO.prompts.map(({id,text})=>({id,text}))},reveal={date,prompts:structuredClone(DEMO.prompts)};
  assert.equal(validateReference(today,reveal,date).prompts.length,7);
  assert.throws(()=>validateReference(today,{...reveal,date:'2026-10-18'},date));
  reveal.prompts[0].text='Different question';assert.throws(()=>validateReference(today,reveal,date));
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

test('answer popularity is converted into a 0-700 score distribution', () => {
  const puzzle = { prompts: [
    { id: 'p1', answers: [{ answer: 'Lion', tier: 'plankton' }, { answer: 'Ibex', tier: 'rare', aliases: ['Alpine ibex'] }] },
    { id: 'p2', answers: [{ answer: 'Gnocchi', tier: 'plankton' }] },
  ] };
  const e = estimateDistribution(puzzle, { prompts: { p1: { lion: 2, 'Alpine ibex': 1, Ibex: 1, 'Not an answer': 50 }, p2: { Gnocchi: 7 } } });
  assert.equal(e.answers, 7);
  assert.equal(e.scores.length, 141);
  assert.equal(e.scores[4], 0.5);   // 10 + 10
  assert.equal(e.scores[14], 0.5);  // 60 + 10
  assert.throws(() => estimateDistribution(puzzle, { prompts: { p1: { Lion: 1 } } }));
});

test('review uses a labelled krillion.io estimate until the day has its own players, and caches it hourly', async () => {
  const realNow = Date.now, realFetch = globalThis.fetch;
  const playDay = async (iso, popularity) => {
    const fixed = Date.parse(iso); Date.now = () => fixed;
    const date = etDate(fixed), s = service(); s.env.REFERENCE_SYNC = 'true';
    await s.env.DB.prepare('INSERT INTO puzzles(date,day_number,source,content) VALUES(?,?,?,?)').bind(date, 500, 'Reference snapshot from krillion.io', JSON.stringify({ ...DEMO, date, dayNumber: 500, source: 'Reference snapshot from krillion.io' })).run();
    const calls = [];
    globalThis.fetch = async url => { calls.push(String(url)); return popularity ? Response.json({ date, asOf: new Date(fixed).toISOString(), prompts: popularity }) : new Response('blocked', { status: 403 }); };
    const { body: game } = await s.call('/api/start', {});
    for (let i = 0; i < 7; i++) {
      await s.call('/api/answer', { runId: game.runId, round: i, answer: DEMO.prompts[i].answers.find(a => a.tier === 'krillion').answer, confirm: true });
      if (i < 6) await s.call('/api/next', { runId: game.runId });
    }
    return { s, game, calls, review: () => s.call('/api/review?run=' + game.runId) };
  };
  try {
    const popularity = Object.fromEntries(DEMO.prompts.map(p => [p.id, { [p.answers.find(a => a.tier === 'plankton').answer]: 1000 }]));
    const day = await playDay('2030-03-14T18:00:00Z', popularity);
    const first = await day.review();
    assert.equal(first.status, 200);
    assert.equal(first.body.estimate.answers, 1000);
    assert.equal(first.body.betterThan, 99);
    assert.ok(Math.abs(first.body.dist[7] - 1) < 1e-6);
    assert.match(day.calls[0], /^https:\/\/krillion\.io\/api\/answer-popularity\?date=2030-03-14$/);
    await day.review();
    assert.equal(day.calls.length, 1, 'a fresh estimate is reused within the hour');
    day.s.env.DB.close();

    const blocked = await playDay('2030-03-15T18:00:00Z', null);
    const fallback = await blocked.review();
    assert.equal(fallback.status, 200);
    assert.equal(fallback.body.estimate, undefined);
    assert.equal(fallback.body.betterThan, null);
    blocked.s.env.DB.close();
  } finally { Date.now = realNow; globalThis.fetch = realFetch; }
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

test('oversized reference days are stored in R2, matched quickly and reviewed in capped slices', async () => {
  const realNow = Date.now, realFetch = globalThis.fetch;
  const fixed = Date.parse('2030-06-01T18:00:00Z'); Date.now = () => fixed;
  try {
    const date = etDate(fixed), big = structuredClone(DEMO.prompts);
    for (let n = 0; n < 30000; n++) big[1].answers.push({ answer: `Creature number ${n}`, tier: 'schooler', aliases: [`creature ${n} with a deliberately long alias to inflate the stored size`] });
    const today = { date, dayNumber: 600, prompts: big.map(({ id, text }) => ({ id, text })) }, reveal = { date, prompts: big };
    globalThis.fetch = async url => String(url).includes('/api/today') ? Response.json(today) : String(url).includes('/api/reveal') ? Response.json(reveal) : new Response('no', { status: 404 });
    const s = service(), objects = new Map();
    s.env.REFERENCE_SYNC = 'true';
    s.env.BUCKET = { put: async (k, v) => { objects.set(k, v); }, get: async k => objects.has(k) ? { json: async () => JSON.parse(objects.get(k)) } : null };
    const { body: puzzle } = await s.call('/api/today');
    assert.equal(puzzle.sample, false);
    const row = await s.env.DB.prepare('SELECT content FROM puzzles WHERE date=?').bind(date).first();
    assert.ok(row.content.length < 5000, 'D1 keeps only questions and a pointer');
    assert.equal(JSON.parse(row.content).stored, 'r2');
    assert.ok(objects.get(`puzzles/${date}.json`).length > 1500000);
    const { body: game } = await s.call('/api/start', {});
    for (let i = 0; i < 7; i++) {
      const answer = i === 1 ? 'Creature number 29999' : big[i].answers[0].answer;
      const r = await s.call('/api/answer', { runId: game.runId, round: i, answer, confirm: true });
      assert.equal(r.status, 200);
      if (i === 1) assert.equal(r.body.result.answer, 'Creature number 29999');
      if (i < 6) await s.call('/api/next', { runId: game.runId });
    }
    const review = await s.call('/api/review?run=' + game.runId);
    const sheet = review.body.prompts[1];
    assert.equal(sheet.total, 30006);
    assert.ok(sheet.answers.length <= 400 * 6 + 1);
    assert.ok(sheet.answers.some(a => a.answer === 'Creature number 29999'), "the player's own answer is always listed");
    assert.ok(sheet.answers.every(a => !a.aliases), 'aliases are not sent');
    const search = await s.call(`/api/review?run=${game.runId}&prompt=1&q=${encodeURIComponent('number 2999')}`);
    assert.equal(search.body.total, 11);
    assert.ok(search.body.answers.every(a => a.answer.includes('number 2999')));
    s.env.DB.close();
  } finally { Date.now = realNow; globalThis.fetch = realFetch; }
});
