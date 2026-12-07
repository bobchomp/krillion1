import { SITE } from './config.mjs';
import { documents } from './docs.mjs';
import { homePage, infoPage, adminPage } from './html.mjs';
import { DEMO } from './demo.mjs';
import { buildPuzzle } from './wikidata.mjs';
import { TIERS, matchAnswer, etDate, resetAt, ROUND_MS, PREVIEW_MS } from '../public/rules.mjs';

const cache = new Map();
const json = (data, status = 200, extra = {}) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...extra } });
const fail = (message, status = 400) => json({ error: message }, status);
const playerId = request => request.headers.get('Cookie')?.match(/(?:^|;\s*)ok_player=([a-f0-9-]{36})/)?.[1];
function headers(response, additional = {}) {
  const h = new Headers(response.headers);
  for (const [k, v] of Object.entries({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'X-Frame-Options': 'SAMEORIGIN', ...additional })) h.set(k, v);
  return new Response(response.body, { status: response.status, headers: h });
}
const dayNumberFor = date => Math.floor((Date.parse(date) - Date.parse('2026-07-16')) / 86400000) + 1;
// Builds the day's puzzle from Wikidata. Concurrent callers in one isolate share a single build.
const building = new Map();
async function syncPuzzle(env, date = etDate()) {
  if (!building.has(date)) building.set(date, (async () => {
    const puzzle = await buildPuzzle(date, dayNumberFor(date));
    await storePuzzle(env, puzzle);
    cache.set(date, puzzle);
    return puzzle;
  })().finally(() => building.delete(date)));
  return building.get(date);
}
// D1 rejects values over about 2 MB, and some generated days can carry more accepted answers than that.
// Large puzzles are kept whole in R2 and D1 holds only the questions plus a pointer.
const D1_CONTENT_LIMIT = 1500000;
async function storePuzzle(env, puzzle) {
  const full = JSON.stringify(puzzle);
  let content = full;
  if (new TextEncoder().encode(full).length > D1_CONTENT_LIMIT) {
    if (!env.BUCKET) throw new Error('Puzzle is too large for D1 and no R2 bucket is bound');
    content = JSON.stringify({ date: puzzle.date, dayNumber: puzzle.dayNumber, source: puzzle.source, stored: 'r2', prompts: puzzle.prompts.map(({ id, text }) => ({ id, text })) });
  }
  // Write R2 first so a D1 row never points at a missing object.
  if (env.BUCKET) await env.BUCKET.put(`puzzles/${puzzle.date}.json`, full, { httpMetadata: { contentType: 'application/json' } });
  await env.DB.prepare('INSERT INTO puzzles(date,day_number,source,content) VALUES(?,?,?,?) ON CONFLICT(date) DO UPDATE SET day_number=excluded.day_number, source=excluded.source, content=excluded.content, updated_at=CURRENT_TIMESTAMP').bind(puzzle.date, puzzle.dayNumber, puzzle.source, content).run();
}
// The answer sheet lists up to REVIEW_PER_TIER answers per tier (plus the player's own); aliases are never sent.
const REVIEW_PER_TIER = 400, sheets = new WeakMap(), byScore = (a, b) => b.score - a.score || a.answer.localeCompare(b.answer);
function reviewSheet(puzzle) {
  let sheet = sheets.get(puzzle);
  if (sheet) return sheet;
  sheet = puzzle.prompts.map(p => {
    const all = p.answers.map(a => ({ answer: a.answer, tier: a.tier, ...(a.quip ? { quip: a.quip } : {}), score: TIERS[a.tier].score })).sort(byScore), counts = {};
    return { id: p.id, text: p.text, total: all.length, all, answers: all.filter(a => (counts[a.tier] = (counts[a.tier] || 0) + 1) <= REVIEW_PER_TIER) };
  });
  sheets.set(puzzle, sheet);
  return sheet;
}
// Private usage summary from the game's own records (daily dives only; hidden ?practice test runs are excluded).
async function usageStats(env, days = 30) {
  const dayAgo = n => etDate(Date.now() - n * 86400000), since = dayAgo(days - 1);
  const daily = (await env.DB.prepare("SELECT r.date, COUNT(*) AS players, SUM(r.completed) AS finished, ROUND(AVG(CASE WHEN r.completed=1 THEN s.score END)) AS averageScore FROM runs r LEFT JOIN (SELECT run_id, SUM(score) AS score FROM answers GROUP BY run_id) s ON s.run_id=r.id WHERE r.mode='daily' AND r.date>=? GROUP BY r.date ORDER BY r.date DESC").bind(since).all()).results;
  const firsts = (await env.DB.prepare("SELECT first AS date, COUNT(*) AS n FROM (SELECT player, MIN(date) AS first FROM runs WHERE mode='daily' GROUP BY player) WHERE first>=? GROUP BY first").bind(since).all()).results;
  const newBy = Object.fromEntries(firsts.map(r => [r.date, r.n]));
  const distinct = async from => (await env.DB.prepare("SELECT COUNT(DISTINCT player) AS n FROM runs WHERE mode='daily' AND date>=?").bind(from).first()).n;
  return {
    today: etDate(),
    totals: { allTime: await distinct('0000-00-00'), last7Days: await distinct(dayAgo(6)), last30Days: await distinct(since) },
    days: daily.map(d => ({ date: d.date, players: d.players, finished: d.finished || 0, averageScore: d.averageScore ?? null, newPlayers: newBy[d.date] || 0, returningPlayers: d.players - (newBy[d.date] || 0) })),
  };
}
async function puzzleFor(env, date) {
  if (cache.has(date)) return cache.get(date);
  const row = await env.DB.prepare('SELECT content FROM puzzles WHERE date=?').bind(date).first();
  let p = null;
  if (row) {
    p = JSON.parse(row.content);
    if (p.stored === 'r2') {
      const object = await env.BUCKET?.get(`puzzles/${date}.json`);
      p = object ? await object.json() : null;
      if (!p) console.warn('Puzzle content missing from R2 for', date);
    }
    // Only real puzzles are kept in memory: a cached sample would outlive a later sync in other isolates.
    if (p && !p.sample) { cache.set(date, p); return p; }
    if (p && !retryBuild(env, date)) return p;
  }
  if (env.REFERENCE_SYNC === 'true' && date === etDate()) {
    lastBuildAttempt.set(date, Date.now());
    try { return await syncPuzzle(env, date); } catch (e) { console.warn('Puzzle synchronization failed:', e.message); }
  }
  return p?.sample ? p : { ...DEMO, date, dayNumber: dayNumberFor(date), sample: true };
}
// While today is on the sample bank, try building the real puzzle again at most every 30 minutes per isolate.
const lastBuildAttempt = new Map(), RETRY_MS = 30 * 60 * 1000;
const retryBuild = (env, date) => env.REFERENCE_SYNC === 'true' && date === etDate() && Date.now() - (lastBuildAttempt.get(date) || 0) >= RETRY_MS;
async function saveSample(env, puzzle) {
  if (puzzle.sample) await env.DB.prepare('INSERT OR IGNORE INTO puzzles(date,day_number,source,content) VALUES(?,?,?,?)').bind(puzzle.date, puzzle.dayNumber, puzzle.source, JSON.stringify(puzzle)).run();
}
function promptDTO(puzzle) {
  return { date: puzzle.date, dayNumber: puzzle.dayNumber, sample: !!puzzle.sample, source: puzzle.source, resetsAt: resetAt(puzzle.date), prompts: puzzle.prompts.map(({ id, text }) => ({ id, text })) };
}
async function state(env, run) {
  const results = (await env.DB.prepare('SELECT round,raw_answer AS rawAnswer,answer,tier,score FROM answers WHERE run_id=? ORDER BY round').bind(run.id).all()).results;
  const puzzle = await puzzleFor(env, run.date);
  return { ...promptDTO(puzzle), runId: run.id, mode: run.mode, round: run.next_round, roundStart: run.round_start, pausedAt: run.paused_at || null, serverNow: Date.now(), completed: !!run.completed, results, score: results.reduce((s, r) => s + r.score, 0) };
}
async function ownRun(env, id, player) {
  if (!/^[a-f0-9-]{36}$/.test(id || '')) return null;
  return env.DB.prepare('SELECT * FROM runs WHERE id=? AND player=?').bind(id, player || '').first();
}
async function limit(env, request, player) {
  const window = Math.floor(Date.now() / 60000);
  const raw = `${player || ''}|${request.headers.get('CF-Connecting-IP') || 'local'}|${window}`;
  const key = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))].map(x => x.toString(16).padStart(2, '0')).join('');
  const count = await env.DB.prepare('INSERT INTO rate_limits(key,window,count) VALUES(?,?,1) ON CONFLICT(key,window) DO UPDATE SET count=count+1 RETURNING count').bind(key, window).first();
  if (count.count === 1) await env.DB.prepare('DELETE FROM rate_limits WHERE window<?').bind(window - 5).run();
  return count.count <= 100;
}
async function api(request, env, url) {
  const date = etDate(), path = url.pathname, player = playerId(request);
  if (request.method === 'GET' && path === '/api/today') return json(promptDTO(await puzzleFor(env, date)));
  if (request.method === 'GET' && path === '/api/health') return json({ ok: true, name: SITE.name, database: !!(await env.DB.prepare('SELECT 1 AS ok').first()), storage: !!env.BUCKET });
  if (request.method === 'GET' && path === '/api/state') {
    const run = await ownRun(env, url.searchParams.get('run'), player);
    return run ? json(await state(env, run)) : fail('Dive not found on this browser.', 404);
  }
  if (request.method === 'GET' && path === '/api/review') {
    const run = await ownRun(env, url.searchParams.get('run'), player);
    if (!run?.completed) return fail('Finish your dive before opening the answer sheet.', 403);
    const puzzle = await puzzleFor(env, run.date);
    if (url.searchParams.has('q')) {
      const sheet = reviewSheet(puzzle)[Number(url.searchParams.get('prompt'))], q = url.searchParams.get('q').trim().toLowerCase().slice(0, 80);
      if (!sheet || !q) return fail('Invalid search.');
      const matches = sheet.all.filter(a => a.answer.toLowerCase().includes(q));
      return json({ total: matches.length, answers: matches.slice(0, 300) });
    }
    const population = (await env.DB.prepare("SELECT r.id,SUM(a.score) AS score FROM runs r JOIN answers a ON a.run_id=r.id WHERE r.date=? AND r.mode='daily' AND r.completed=1 GROUP BY r.id").bind(run.date).all()).results;
    const own = await state(env, run);
    const others = population.filter(p => p.id !== run.id);
    const dist = Array.from({ length: 71 }, () => 0);
    const prompts = reviewSheet(puzzle).map((p, i) => {
      const mine = own.results.find(r => r.round === i)?.answer, extra = mine && !p.answers.some(a => a.answer === mine) ? p.all.find(a => a.answer === mine) : null;
      return { id: p.id, text: p.text, total: p.total, answers: extra ? [...p.answers, extra].sort(byScore) : p.answers };
    });
    others.forEach(p => dist[Math.min(70, Math.floor(p.score / 10))]++);
    return json({ prompts, population: others.length, betterThan: others.length >= 5 ? Math.round(others.filter(p => p.score < own.score).length / others.length * 100) : null, dist });
  }
  if (request.method === 'GET' && path === '/api/admin/stats') {
    if (!env.ADMIN_TOKEN || request.headers.get('Authorization') !== `Bearer ${env.ADMIN_TOKEN}`) return fail('Not found.', 404);
    return json(await usageStats(env));
  }
  if (request.method !== 'POST') return fail('Unknown endpoint.', 404);
  if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return fail('Cross-origin requests are not accepted.', 403);
  if (Number(request.headers.get('Content-Length') || 0) > 8000) return fail('Request is too large.', 413);
  if (!await limit(env, request, player)) return fail('Too many requests. Take a breath and try again.', 429);
  let data; try { const raw = await request.text(); if (raw.length > 8000) return fail('Request is too large.', 413); data = JSON.parse(raw); } catch { return fail('Invalid request.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('Invalid request.');
  if (path === '/api/start') {
    const id = player || crypto.randomUUID(), mode = data.practice === true ? 'practice' : 'daily';
    const puzzle = await puzzleFor(env, date); await saveSample(env, puzzle);
    let run = mode === 'daily' ? await env.DB.prepare("SELECT * FROM runs WHERE player=? AND date=? AND mode='daily'").bind(id, date).first() : null;
    if (!run) {
      const rid = crypto.randomUUID();
      await env.DB.prepare('INSERT OR IGNORE INTO runs(id,player,date,mode,round_start,created_at) VALUES(?,?,?,?,?,?)').bind(rid, id, date, mode, Date.now() + PREVIEW_MS, Date.now()).run();
      run = mode === 'daily' ? await env.DB.prepare("SELECT * FROM runs WHERE player=? AND date=? AND mode='daily'").bind(id,date).first() : await ownRun(env,rid,id);
    }
    return json(await state(env, run), 200, { 'Set-Cookie': `ok_player=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${url.protocol === 'https:' ? '; Secure' : ''}` });
  }
  if (path === '/api/pause') {
    const run = await ownRun(env,data.runId,player);
    if (!run) return fail('Dive not found.',404);
    if (data.paused === true && !run.completed && run.round_start !== null && !run.paused_at && Date.now() <= run.round_start + ROUND_MS) {
      await env.DB.prepare('UPDATE runs SET paused_at=? WHERE id=? AND paused_at IS NULL').bind(Date.now(),run.id).run();
    } else if (data.paused === false && run.paused_at) {
      await env.DB.prepare('UPDATE runs SET round_start=round_start+?-paused_at,paused_at=NULL WHERE id=? AND paused_at IS NOT NULL').bind(Date.now(),run.id).run();
    }
    return json(await state(env,await ownRun(env,run.id,player)));
  }
  if (path === '/api/next') {
    const run = await ownRun(env, data.runId, player);
    if (!run) return fail('Dive not found.',404);
    if (run.paused_at) return fail('Close the menu to resume your dive.',409);
    if (!run.completed && run.round_start === null) await env.DB.prepare('UPDATE runs SET round_start=? WHERE id=? AND round_start IS NULL AND completed=0').bind(Date.now()+PREVIEW_MS,run.id).run();
    return json(await state(env, await ownRun(env,run.id,player)));
  }
  if (path === '/api/answer') {
    const run = await ownRun(env,data.runId,player);
    if (!run) return fail('Dive not found.',404);
    if (run.paused_at) return fail('Close the menu to resume your dive.',409);
    if (run.completed || run.round_start === null || data.round !== run.next_round) return json({ state: await state(env, run), alreadyScored: true });
    if (Date.now() < run.round_start && env.LOCAL_DEVELOPMENT !== 'true') return fail('The answer window has not opened yet.',409);
    const puzzle = await puzzleFor(env,run.date), prompt = puzzle.prompts[run.next_round];
    const raw = typeof data.answer === 'string' ? data.answer.trim().slice(0,256) : '';
    const late = Date.now() > run.round_start + ROUND_MS;
    // A small network grace period applies only to the client's timed submission.
    // A late manual request cannot revive an expired answer window.
    const timely = !late || (data.timeout === true && Date.now() <= run.round_start + ROUND_MS + 1500);
    const match = raw && timely ? matchAnswer(raw,prompt.answers) : null;
    if (!match && raw && !late && !data.timeout) return json({ rejected: true, message: `“${raw}”: no echo. try again` });
    if (match?.correction && data.confirm !== true && !late && !data.timeout && data.previewCorrection !== false) return json({ correction: match.answer, original: raw });
    const result = { round: run.next_round, rawAnswer: raw || null, answer: match?.answer || null, tier: match?.tier || null, score: match ? TIERS[match.tier].score : 0, quip: match?.quip || null, promptText: prompt.text };
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO answers(run_id,round,raw_answer,answer,tier,score,created_at) SELECT id,?,?,?,?,?,? FROM runs WHERE id=? AND next_round=? AND round_start IS NOT NULL AND completed=0').bind(result.round,result.rawAnswer,result.answer,result.tier,result.score,now,run.id,result.round),
      env.DB.prepare('UPDATE runs SET next_round=?,round_start=NULL,completed=? WHERE id=? AND next_round=? AND EXISTS(SELECT 1 FROM answers WHERE run_id=? AND round=?)').bind(result.round+1,result.round===6?1:0,run.id,result.round,run.id,result.round),
    ]);
    const fresh = await state(env, await ownRun(env,run.id,player));
    const accepted = fresh.results.find(r => r.round === result.round);
    return json({ result: { ...result, ...accepted }, state: fresh });
  }
  if (path === '/api/feedback') {
    if (!player) return fail('Play a dive first.',403);
    const text = String(data.text || '').trim().slice(0,1000), kind = data.kind === 'suggestion' ? 'suggestion' : 'rating';
    if (!text) return fail('Please enter a message.');
    const existing = await env.DB.prepare('SELECT COUNT(*) AS n FROM feedback WHERE player=? AND date=?').bind(player,date).first();
    if (existing.n >= 3) return fail('Thanks — enough feedback for today.',429);
    await env.DB.prepare('INSERT INTO feedback(player,date,kind,text,created_at) VALUES(?,?,?,?,?)').bind(player,date,kind,text,Date.now()).run();
    return json({ ok:true });
  }
  if (path === '/api/admin/sync') {
    if (!env.ADMIN_TOKEN || request.headers.get('Authorization') !== `Bearer ${env.ADMIN_TOKEN}`) return fail('Not found.',404);
    const p = await syncPuzzle(env,date); return json({ date:p.date, rounds:p.prompts.length });
  }
  return fail('Unknown endpoint.',404);
}
export default {
  async fetch(request,env,ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return headers(await api(request,env,url));
      if (!['GET','HEAD'].includes(request.method)) return headers(fail('Method not allowed.',405));
      const docs = documents();
      if (docs[url.pathname]) return headers(new Response(request.method==='HEAD'?null:docs[url.pathname],{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-cache'}}));
      if (url.pathname === '/') return headers(new Response(request.method==='HEAD'?null:homePage(url.searchParams.get('lang') === 'zh' ? 'zh':'en',env),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'}}));
      if (url.pathname === '/admin') return headers(new Response(request.method==='HEAD'?null:adminPage(),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}}));
      if (['/privacy','/about','/disclaimer'].includes(url.pathname)) return headers(new Response(request.method==='HEAD'?null:infoPage(url.pathname),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, max-age=300'}}));
      if (url.pathname === '/robots.txt') return headers(new Response('User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nSitemap: https://krillion.rossmackenzie.co.uk/sitemap.xml\n',{headers:{'Content-Type':'text/plain; charset=utf-8'}}));
      if (url.pathname === '/sitemap.xml') return headers(new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+['/','/about','/privacy','/disclaimer'].map(p=>`<url><loc>${SITE.origin}${p}</loc></url>`).join('')+'</urlset>',{headers:{'Content-Type':'application/xml; charset=utf-8'}}));
      const asset = await env.ASSETS.fetch(request);
      return headers(asset, asset.ok ? { 'Cache-Control': url.pathname.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'public, max-age=300' } : {});
    } catch (e) { console.error('Request failed:',e.message); return headers(fail('The signal is temporarily lost. Please retry.',503)); }
  },
  async scheduled(event,env,ctx) {
    if (env.REFERENCE_SYNC !== 'true') return;
    // Crons fire either side of New York midnight; only build a day that has no real puzzle yet.
    ctx.waitUntil((async () => {
      const date = etDate(), row = await env.DB.prepare('SELECT content FROM puzzles WHERE date=?').bind(date).first();
      if (row && !JSON.parse(row.content).sample) return;
      await syncPuzzle(env, date);
    })().catch(e => console.error('Scheduled puzzle build failed:', e.message)));
  },
};
