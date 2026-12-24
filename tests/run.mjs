#!/usr/bin/env node
/**
 * Orb Merge Run — automated tests (no browser / no deps).
 * Run: node tests/run.mjs
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const failures = [];

function assert(cond, msg) {
  if (cond) {
    passed++;
    process.stdout.write('.');
    return;
  }
  failed++;
  failures.push(msg);
  console.error('\n  ✗', msg);
}

function assertEq(a, b, msg) {
  assert(Object.is(a, b), `${msg} (got ${JSON.stringify(a)}, expected ${JSON.stringify(b)})`);
}

function section(name) {
  process.stdout.write('\n• ' + name + ' ');
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function exists(rel) {
  return fs.existsSync(path.join(root, rel));
}

function loadGame() {
  const files = [
    'js/config.js',
    'js/utils.js',
    'js/merge.js',
    'js/collision.js',
    'js/save.js',
    'js/level.js',
    'js/track.js',
  ];
  const code = files
    .map(rel => `// ---- ${rel} ----\n` + read(rel))
    .join('\n;\n');

  const exportFooter = `
    globalThis.__TEST__ = {
      GAME_VERSION, GAME_NAME, TRACK_W, TRACK_HALF, FALL_MARGIN, HIT_PAD,
      BASE_R, MAX_R, MAX_CHAIN, MAX_LEVEL, CAMPAIGN_LEVELS, COIN_MULT, THORN_DEPTH,
      TIERS, BASE_LEN, LEN_STEP, FINISH_PAD,
      levelSpeed, finishZForLevel, coinsForFinish, seedForLevel, maxThornsForLevel,
      clamp, lerp, smoothstep, mulberry32, weightedPick,
      isPowerOfTwo, nextValue, demoteValue, tierForValue, valueForTier,
      colorForValue, radiusForValue, formatValueLabel,
      dist2PointSegment, sweptCircleHit, circleHit, isOffRail, hasSupport,
      stripHit, sweptStripHit, softNudge, stepOrbMotion,
      expectedValue, pickOrbValue, endTierForLevel, maxValueAt,
      TEMPLATES, TEMPLATES_BY_ID,
      buildLevel, instantiateTemplate, trackHalfAt, pitsOf,
      sanitizeForLevel, buildTrackKeyframes, overlapsTooClose,
      injectMergeLadder, clampOrbValuesToCurve, buildBonusWalls,
      bonusEndZForLevel,
      SAVE_KEY, defaultSave, loadSave, save,
      KNOCK_SPEED, GHOST_S, NUDGE_X, BASE_LEN, FINISH_PAD, LEN_STEP,
      BONUS_WALL_MULTS, BONUS_WALL_START, BONUS_WALL_SPACING,
    };
  `;

  const sandbox = {
    console,
    Math,
    Number,
    Object,
    Array,
    JSON,
    Infinity,
    parseInt,
    performance: { now: () => Date.now() },
    localStorage: {
      _data: {},
      getItem(k) { return this._data[k] ?? null; },
      setItem(k, v) { this._data[k] = String(v); },
      removeItem(k) { delete this._data[k]; },
      clear() { this._data = {}; },
    },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(code + '\n' + exportFooter, sandbox, { timeout: 5000 });
  return sandbox.__TEST__;
}

// ---- Shell files ------------------------------------------------------------
section('shell files');
for (const f of [
  'index.html', 'css/style.css', 'js/config.js', 'js/main.js', 'js/game.js',
  'js/merge.js', 'js/collision.js', 'js/level.js', 'sw.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'apple-touch-icon.png',
]) {
  assert(exists(f), `missing ${f}`);
}

// ---- Version / SW sync ------------------------------------------------------
section('version ↔ SW cache');
const configSrc = read('js/config.js');
const swSrc = read('sw.js');
const verMatch = configSrc.match(/GAME_VERSION\s*=\s*['"]([^'"]+)['"]/);
assert(verMatch, 'GAME_VERSION present in config.js');
const ver = verMatch[1];
assert(swSrc.includes(`orb-merge-run-${ver}`), `sw CACHE includes version ${ver}`);
assert(/^\d+\.\d+\.\d{3}$/.test(ver), `version format MAJOR.MINOR.PPP (${ver})`);

// ---- Load pure logic --------------------------------------------------------
section('load pure modules');
let T;
try {
  T = loadGame();
  assert(true, 'vm load ok');
} catch (e) {
  assert(false, 'vm load failed: ' + e.message);
  console.error(e);
  process.exit(1);
}

// ---- Merge math -------------------------------------------------------------
section('merge math');
assertEq(T.nextValue(2, 2), 4, '2+2=4');
assertEq(T.nextValue(4, 4), 8, '4+4=8');
assertEq(T.nextValue(1024, 1024), 2048, '1024+1024=2048');
assertEq(T.nextValue(2048, 2048), 4096, '2048+2048=4096 allowed');
assertEq(T.nextValue(2, 4), null, 'mismatch null');
assertEq(T.nextValue(3, 3), null, 'non-power null');
assertEq(T.demoteValue(8), 4, 'demote 8→4');
assertEq(T.demoteValue(2), 2, 'demote floor 2');
assertEq(T.demoteValue(3), 2, 'demote never below 2');

assertEq(T.tierForValue(2), 0, 'tier 2→0');
assertEq(T.tierForValue(2048), 10, 'tier 2048→10');
assertEq(T.valueForTier(0), 2, 'valueForTier 0→2');
assertEq(T.valueForTier(10), 2048, 'valueForTier 10→2048');
assert(T.radiusForValue(2) === T.BASE_R, 'radius 2 = BASE_R');
assert(T.radiusForValue(2048) <= T.MAX_R, 'radius capped');
assert(T.colorForValue(2048).color === 'rainbow', '2048 rainbow');
assert(T.colorForValue(4096).color === 'rainbow', '4096 rainbow');
// labels must stay exact for post-2048 values (sprite bake uses these)
assertEq(T.formatValueLabel(2048), '2048', 'label 2048');
assertEq(T.formatValueLabel(4096), '4096', 'label 4096');
assertEq(T.formatValueLabel(8192), '8192', 'label 8192');
assertEq(T.nextValue(2048, 2048), 4096, '2048+2048=4096');

// ---- Swept collision --------------------------------------------------------
section('swept collision');
// High speed tunnel: player z=0→0.533, orb at z=0.15, radii ~0.62 each
{
  const pR = T.radiusForValue(2) + T.HIT_PAD;
  const oR = T.radiusForValue(2) + T.HIT_PAD;
  const hit = T.sweptCircleHit(0, 0, 0.533, pR, 0, 0.15, oR);
  assert(hit.hit === true, 'high-speed centerline merge hits');
}
// Far side miss
{
  const pR = 0.62, oR = 0.62;
  const hit = T.sweptCircleHit(0, 0, 1, pR, 4, 0.5, oR);
  assert(hit.hit === false, 'far lateral miss');
}
// Grazing
{
  const pR = 0.5, oR = 0.5;
  // orb at x = 1.0 exactly sumR from path x=0
  const hit = T.sweptCircleHit(0, 0, 2, pR, 1.0, 1, oR);
  assert(hit.hit === true, 'grazing dist==sumR hits');
}
// dt=1/20 worst hitch at speed 16: step 0.8
{
  const pR = T.radiusForValue(2) + T.HIT_PAD;
  const oR = pR;
  const hit = T.sweptCircleHit(0, 0, 0.8, pR, 0, 0.4, oR);
  assert(hit.hit === true, '1/20 hitch still hits');
}

// ---- Support / rail / pits --------------------------------------------------
section('support geometry');
assert(T.isOffRail(0, 5) === false, 'center on rail');
// FALL_MARGIN is 0.45 → die when |x| > 5.45
assert(T.isOffRail(5.4, 5) === false, 'inside wider margin still on');
assert(T.isOffRail(5.46, 5) === true, 'just past FALL_MARGIN off');

const pit = { type: 'pit', x0: -1.5, x1: 1.5, z0: 10, z1: 15 };
assert(T.hasSupport(0, 12, 5, [pit]) === false, 'mid pit no support');
assert(T.hasSupport(0, 9.5, 5, [pit]) === true, 'before pit ok');
assert(T.hasSupport(3, 12, 5, [pit]) === true, 'ledge beside pit ok');
assert(T.hasSupport(6, 12, 5, [pit]) === false, 'off rail no support');

// ---- Soft nudge / knock -----------------------------------------------------
section('soft nudge / knock');
{
  const player = { x: 0, targetX: 1 };
  const orb = { x: 0, ghostUntil: 0, vx: 0, vz: 0 };
  T.softNudge(player, orb, 1.0);
  assert(orb.x === 0.55, 'tie-break +1 when targetX>x');
  assert(orb.vx > 0, 'knock gives +vx');
  assert(orb.ghostUntil === 1.0 + T.GHOST_S, 'ghost set');
  const x2 = orb.x;
  const vx2 = orb.vx;
  T.softNudge(player, orb, 1.05); // still ghost
  assert(orb.x === x2, 'no re-nudge while ghost');
  assert(orb.vx === vx2, 'vx unchanged while ghost');
}
{
  const player = { x: 0, targetX: 0 };
  const orb = { x: 2, ghostUntil: 0, vx: 0, vz: 0 };
  T.softNudge(player, orb, 0);
  assert(orb.x === 2.55, 'push away from player');
  assert(orb.vx > 0, 'lateral knock velocity');
}
// orb rolls off edge after knock
{
  const orb = {
    x: 5.2, z: 10, radius: 0.5, vx: 4, vz: 0,
    consumed: false, falling: false, rollAngle: 0,
  };
  let fell = false;
  for (let i = 0; i < 30; i++) {
    const r = T.stepOrbMotion(orb, 0.05, 5, []);
    if (r === 'fell' || orb.falling) { fell = true; break; }
  }
  assert(fell, 'knocked orb falls off rail');
}

// ---- Thorns -----------------------------------------------------------------
section('thorn strip');
{
  const thorn = { x0: 0.5, x1: 4.5, z: 10, depth: 1.2 };
  assert(T.sweptStripHit(2, 9, 11, 0.6, thorn) === true, 'strip hit');
  assert(T.sweptStripHit(-2, 9, 11, 0.6, thorn) === false, 'strip miss left');
}

// ---- Scoring ----------------------------------------------------------------
section('scoring');
assertEq(T.COIN_MULT, 1, 'COIN_MULT=1');
assert(T.coinsForFinish(1, 2, 0) > 0, 'coins positive');
assert(T.coinsForFinish(1, 2048, 10) > T.coinsForFinish(1, 2, 0), 'bigger value more coins');
assertEq(T.finishZForLevel(1), T.BASE_LEN + T.FINISH_PAD, 'finishZ L1');
assertEq(
  T.finishZForLevel(5),
  T.BASE_LEN + 4 * T.LEN_STEP + T.FINISH_PAD,
  'finishZ L5'
);
assert(T.coinsForFinish(1, 64, 5, 3) > T.coinsForFinish(1, 64, 5, 1), 'bonus mult increases payout');
assertEq(T.coinsForFinish(1, 64, 5, 2), T.coinsForFinish(1, 64, 5, 1) * 2, 'x2 doubles coins');

// ---- Level gen --------------------------------------------------------------
section('level generation');
assertEq(T.TEMPLATES.length, 20, 'exactly 20 templates');
const ids = new Set(T.TEMPLATES.map(t => t.id));
assertEq(ids.size, 20, '20 unique template ids');

const L1a = T.buildLevel(1, 10007);
const L1b = T.buildLevel(1, 10007);
assert(JSON.stringify(L1a) === JSON.stringify(L1b), 'determinism L1 seed');
assertEq(L1a.finishZ, T.finishZForLevel(1), 'finishZ match');
// L1: no pits; few late thorns only
assert(L1a.hazards.filter(h => h.type === 'pit').length === 0, 'L1 no pits');
assert(L1a.hazards.filter(h => h.type === 'thorn').length <= 3, 'L1 few thorns');
assert(L1a.orbs.some(o => o.value === 2 && o.z < 40), 'L1 early value-2');
assert(L1a.orbs.length >= 3, 'L1 has orbs');
{
  const early = L1a.orbs.filter(o => o.value === 2 && o.z < 60);
  assert(early.length >= 2, 'L1 ensureEarlyMerges (≥2 early twos)');
}
// orbs not all on center line
{
  const avgAbsX = L1a.orbs.reduce((s, o) => s + Math.abs(o.x), 0) / L1a.orbs.length;
  assert(avgAbsX >= 1.0, 'L1 orbs spread laterally (avg|x|=' + avgAbsX.toFixed(2) + ')');
  const far = L1a.orbs.filter(o => Math.abs(o.x) >= 1.6).length;
  assert(far >= 3, 'L1 has wide-lane orbs (got ' + far + ')');
}
// Crowd-runner style bonus walls AFTER finish
{
  assert(L1a.bonusWalls && L1a.bonusWalls.length === T.BONUS_WALL_MULTS.length,
    'L1 has ' + T.BONUS_WALL_MULTS.length + ' bonus walls');
  assert(L1a.bonusWalls.every(w => w.z > L1a.finishZ), 'bonus walls after finish');
  assert(L1a.bonusWalls[0].mult === 2 && L1a.bonusWalls[4].mult === 10, 'wall mults 2…10');
  assert(L1a.bonusWalls.every(w => w.need >= 4 && (w.need & (w.need - 1)) === 0),
    'wall need is power of two');
  // needs strictly increasing
  for (let i = 1; i < L1a.bonusWalls.length; i++) {
    assert(L1a.bonusWalls[i].need > L1a.bonusWalls[i - 1].need, 'wall needs increase');
  }
  assert(L1a.bonusEndZ > L1a.bonusWalls[L1a.bonusWalls.length - 1].z, 'bonusEndZ past last wall');
  // no hole-style bonus hazards
  assert(L1a.hazards.every(h => h.type !== 'bonus'), 'no bonus pit hazards');
}
// Roomier density
{
  assert(L1a.orbs.length >= 14, 'L1 has balls (got ' + L1a.orbs.length + ')');
  assert(L1a.orbs.length <= 30, 'L1 not crowded (got ' + L1a.orbs.length + ')');
  const mid = L1a.orbs.filter(o => o.z > 40 && o.z < 100).length;
  assert(mid <= 12, 'L1 mid-track not packed (got ' + mid + ')');
}
// thorn cap low
{
  const L9 = T.buildLevel(9, 9 * 10007);
  const thorns = L9.hazards.filter(h => h.type === 'thorn').length;
  assert(thorns <= 8, 'L9 thorn cap ≤8 (got ' + thorns + ')');
}

const L2 = T.buildLevel(2, 20014);
assert(L2.hazards.filter(h => h.type === 'pit').length === 0, 'L2 no pits');
assert(L2.hazards.filter(h => h.type === 'thorn').length <= 4, 'L2 few thorns');

const L3 = T.buildLevel(3, 30021);
assert(L3.hazards.filter(h => h.type === 'thorn').length <= 5, 'L3 few thorns');

for (let L = 1; L <= 12; L++) {
  const lv = T.buildLevel(L, T.seedForLevel(L));
  assert(Number.isFinite(lv.finishZ), `L${L} finishZ finite`);
  assert(lv.orbs.length > 0, `L${L} has orbs`);
  assert(lv.bonusWalls && lv.bonusWalls.length === T.BONUS_WALL_MULTS.length,
    `L${L} has bonus walls`);
  for (const h of lv.hazards) {
    if (h.type === 'pit') {
      const ledge = (h.x0 - (-T.TRACK_HALF)) + (T.TRACK_HALF - h.x1);
      assert(ledge >= 2.5 - 1e-6, `L${L} pit ledge >=2.5 (${ledge})`);
    }
  }
}

// empty eligible break — short remaining shouldn't hang
{
  const t0 = Date.now();
  T.buildLevel(1, 42);
  assert(Date.now() - t0 < 2000, 'buildLevel finishes quickly');
}

// Slow climb: L1 tops around 16, L12 around 256 — not already 4096
assertEq(T.endTierForLevel(1), 3, 'L1 endTier 3 (16)');
assertEq(T.expectedValue(1, 1), 16, 'L1 end ≈16');
assertEq(T.endTierForLevel(12), 7, 'L12 endTier 7 (256)');
assertEq(T.expectedValue(12, 1), 256, 'L12 end ≈256');
assert(T.endTierForLevel(24) >= 11, 'L24 can reach 4096 tier');
// progressive climb early
{
  const L5 = T.buildLevel(5, T.seedForLevel(5));
  const c2 = L5.orbs.filter(o => o.value === 2).length;
  const c4 = L5.orbs.filter(o => o.value === 4).length;
  const c8 = L5.orbs.filter(o => o.value === 8).length;
  assert(c2 >= 2, 'L5 has climb 2s (got ' + c2 + ')');
  assert(c4 >= 1, 'L5 has climb 4s (got ' + c4 + ')');
  assert(c8 >= 1, 'L5 has climb 8s (got ' + c8 + ')');
  assert(L5.orbs.length >= 12 && L5.orbs.length <= 40, 'L5 roomy field (got ' + L5.orbs.length + ')');
  const earlyHigh = L5.orbs.filter(o => o.z < L5.finishZ * 0.15 && o.value >= 64).length;
  assert(earlyHigh <= 2, 'L5 early track not stacked with 64+ (got ' + earlyHigh + ')');
}
// L1 ladder only through its end tier (16)
{
  const L1 = T.buildLevel(1, T.seedForLevel(1));
  for (const v of [2, 4, 8, 16]) {
    const n = L1.orbs.filter(o => o.value === v).length;
    assert(n >= 1, 'L1 ladder has ' + v + ' (got ' + n + ')');
  }
  assert(L1.orbs.every(o => o.value <= 32), 'L1 no extreme teases');
}
// Endless: high levels still build
{
  const L50 = T.buildLevel(50, T.seedForLevel(50));
  assert(L50.orbs.length > 0, 'L50 has orbs');
  assert(L50.finishZ > T.finishZForLevel(12), 'L50 longer than L12');
  assert(L50.bonusWalls.length === T.BONUS_WALL_MULTS.length, 'L50 bonus walls');
  assert(T.seedForLevel(50) !== T.seedForLevel(51), 'seeds differ by level');
}

// bonus walls helper
{
  const walls = T.buildBonusWalls(1, 210);
  assert(walls.length === 5, 'buildBonusWalls count');
  assert(walls[0].z > 210, 'first wall after finish');
  assert(walls.every((w, i) => w.mult === T.BONUS_WALL_MULTS[i]), 'mults match config');
}

// trackHalfAt half-open
{
  const keys = [
    { z0: 0, z1: 10, trackHalf: 5 },
    { z0: 10, z1: 20, trackHalf: 3.2 },
  ];
  assertEq(T.trackHalfAt(9.9, keys), 5, 'before boundary');
  assertEq(T.trackHalfAt(10, keys), 3.2, 'at boundary next wins');
}

// weightedPick empty throws
{
  let threw = false;
  try { T.weightedPick([], () => 0.5); } catch { threw = true; }
  assert(threw, 'weightedPick([]) throws');
}

section('sw cache cleanup');
{
  const src = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const current = src.match(/const CACHE = '([^']+)'/)[1];
  const kept = [current, 'arcade-hub-0.0.001', 'blockbound-1.9.164', 'bottle-sort-0.0.001', 'orb-merge-run-extra-1.0.000', 'someone-else'];
  const names = new Set(['orb-merge-run-0.0.001', ...kept]);
  const handlers = {};
  vm.runInNewContext(src, {
    self: {
      addEventListener: (type, fn) => { handlers[type] = fn; },
      clients: { claim: () => Promise.resolve() },
    },
    caches: {
      keys: () => Promise.resolve([...names]),
      delete: (k) => Promise.resolve(names.delete(k)),
    },
  });
  let done;
  handlers.activate({ waitUntil: (p) => { done = p; } });
  await done;
  assert(!names.has('orb-merge-run-0.0.001'), 'activate deletes an older cache of this game');
  for (const k of kept) assert(names.has(k), `activate keeps ${k}`);
}

// ---- Summary ----------------------------------------------------------------
console.log('\n');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
if (failures.length) {
  console.log('Failures:');
  failures.forEach(f => console.log(' -', f));
  process.exit(1);
}
console.log('All tests passed.');
process.exit(0);
