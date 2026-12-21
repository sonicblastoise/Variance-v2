#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { PROGRESSION_CONFIG } = require('../public/js/data/progressionConfig');
const ProgressionMath = require('../public/js/systems/progressionMath');

const {
  createSeededRng,
  xpCurveAtLevel,
  xpToNextLevel,
  cumulativeXpForLevel,
  getDeltaMod,
  getTierMod,
  calculateEncounterXp,
  getLpGainForLevel,
  getEffectiveBucketWeights,
  createRunner,
  applyManualAllocation,
  applyLevelUp,
} = ProgressionMath;

function sumValues(obj) {
  return Object.values(obj).reduce((acc, v) => acc + v, 0);
}

function runAssertions() {
  // 1. Config invariants: Lv 1 base attributes sum to 45, guaranteed to 5, bucket weights to 100
  for (const archetype of Object.values(PROGRESSION_CONFIG.archetypes)) {
    assert.equal(
      sumValues(archetype.baseAttributes),
      PROGRESSION_CONFIG.growth.baseAttributeSum,
      archetype.id + ' base attributes must sum to 45'
    );
    assert.equal(
      sumValues(archetype.guaranteedPoints),
      PROGRESSION_CONFIG.growth.guaranteedPointsPerTick,
      archetype.id + ' guaranteed points must sum to 5'
    );
    assert.equal(
      sumValues(archetype.bucketWeights),
      100,
      archetype.id + ' bucket weights must sum to 100'
    );
  }

  // 2. Shared XP formula checkpoints & Lv 42 boundary
  assert.equal(xpToNextLevel(1), 69);
  assert.equal(xpToNextLevel(2), 156);
  assert.equal(xpToNextLevel(3), 266);
  assert.equal(xpToNextLevel(10), 1900);
  assert.equal(xpToNextLevel(15), 4388);
  assert.equal(xpToNextLevel(20), 8400);
  assert.equal(xpToNextLevel(30), 22500);
  assert.equal(xpToNextLevel(41), 50369);   // 41 -> 42 (pre-wall)
  assert.equal(xpToNextLevel(42), 113434);  // 42 -> 43 (post-wall, Ц wall)
  assert.equal(xpToNextLevel(43), 121036);  // 43 -> 44 (post-wall)
  assert.equal(xpToNextLevel(98), 1252518); // 98 -> 99 (final level-up)
  assert.equal(xpToNextLevel(99), 0);       // Lv 99 cap
  assert.equal(xpCurveAtLevel(99), 1289891); // Lv 99 enemy XP anchor

  assert.equal(getLpGainForLevel(2), 2);
  assert.equal(getLpGainForLevel(42), 2);
  assert.equal(getLpGainForLevel(43), 1);
  assert.equal(getLpGainForLevel(99), 1);

  // 3. Encounter XP formula: BaseEnemyXP, DeltaMod bands/clamps, TierMod, AuditMod, Bench Share
  assert.equal(getDeltaMod(10), 1.75);
  assert.equal(getDeltaMod(6), 1.75);
  assert.equal(getDeltaMod(5), 1.35);
  assert.equal(getDeltaMod(3), 1.35);
  assert.equal(getDeltaMod(2), 1.00);
  assert.equal(getDeltaMod(-1), 1.00);
  assert.equal(getDeltaMod(-2), 0.65);
  assert.equal(getDeltaMod(-4), 0.65);
  assert.equal(getDeltaMod(-5), 0.30);
  assert.equal(getDeltaMod(-7), 0.30);
  assert.equal(getDeltaMod(-8), 0.10);
  assert.equal(getDeltaMod(-25), 0.10);

  assert.equal(getTierMod(1), 1.00);
  assert.equal(getTierMod(2), 1.10);
  assert.equal(getTierMod(3), 1.20);
  assert.equal(getTierMod(4), 1.35);
  assert.equal(getTierMod(5), 1.50);
  assert.equal(getTierMod(9), 1.50);

  const encStd = calculateEncounterXp({
    enemyLevel: 10,
    runnerLevel: 10,
    enemyType: 'standard',
    questTier: 2,
    auditMod: 1.0,
  });
  // 1900 * 0.08 * 1.00 * 1.10 * 1.00 = 167.2 -> 167; bench = round(167 * 0.60) = 100
  assert.equal(encStd.activeXp, 167);
  assert.equal(encStd.benchXp, 100);
  assert.equal(encStd.xp, 167);

  const encBenchedBoss = calculateEncounterXp({
    enemyLevel: 42,
    runnerLevel: 36, // delta = +6 -> 1.75
    enemyType: 'runBoss',
    questTier: 5,    // 1.50
    auditMod: 1.25,
    isBenched: true,
  });
  // 113434 * 0.85 * 1.75 * 1.50 * 1.25 = 316374.515625 -> 316375; bench = round(316375 * 0.60) = 189825
  assert.equal(encBenchedBoss.activeXp, 316375);
  assert.equal(encBenchedBoss.benchXp, 189825);
  assert.equal(encBenchedBoss.xp, 189825);

  const encLv99 = calculateEncounterXp({
    enemyLevel: 99,
    runnerLevel: 95,
    enemyType: 'elite',
    questTier: 5,
  });
  assert.ok(encLv99.xp > 0, 'Lv 99 enemy must still award positive XP');

  // 4. Explicit RNG enforcement, immutability, determinism
  const freshChan = createRunner({ archetypeId: 'close_agile', entityId: 'chan' });
  assert.throws(
    () => applyLevelUp(freshChan, 'close_agile', 'chan'),
    TypeError,
    'applyLevelUp must require explicit seeded rng'
  );

  const snapBefore = JSON.stringify(freshChan);
  const runA = applyLevelUp(freshChan, 'close_agile', 'chan', createSeededRng(1337));
  const runB = applyLevelUp(freshChan, 'close_agile', 'chan', createSeededRng(1337));
  assert.equal(JSON.stringify(freshChan), snapBefore, 'applyLevelUp must not mutate input runner');
  assert.deepEqual(runA, runB, 'identical seeds must produce identical level-up results');

  // 5. Weighted-bucket 2-miss pity rule + no duplicate stat per tick
  const baseWeights = getEffectiveBucketWeights(
    PROGRESSION_CONFIG.archetypes.tank_bruiser,
    PROGRESSION_CONFIG.entities.lian_ti,
    { STR: 0, DEF: 0, AGI: 0, DEX: 0, INT: 0 }
  );
  const pityWeights = getEffectiveBucketWeights(
    PROGRESSION_CONFIG.archetypes.tank_bruiser,
    PROGRESSION_CONFIG.entities.lian_ti,
    { STR: 0, DEF: 1, AGI: 2, DEX: 3, INT: 0 }
  );
  assert.equal(pityWeights.DEF, baseWeights.DEF, '1 miss must not trigger pity');
  assert.equal(pityWeights.AGI, baseWeights.AGI * 2, '2 consecutive misses must double weight');
  assert.equal(pityWeights.DEX, baseWeights.DEX * 2, '3 consecutive misses must keep 2x weight');

  let houseRunner = createRunner({ archetypeId: 'long_range', entityId: 'silas' });
  const houseRng = createSeededRng(2026);
  for (let lvl = 1; lvl < 99; lvl += 1) {
    const res = applyLevelUp(houseRunner, 'long_range', 'silas', houseRng);
    if (res.gains.isAttrTick) {
      assert.equal(res.gains.bucketDrawn.length, 2, 'House tick must make 2 weighted-bucket draws');
      assert.notEqual(
        res.gains.bucketDrawn[0],
        res.gains.bucketDrawn[1],
        'House tick must never draw duplicate stats in the same tick'
      );
      for (const drawnStat of res.gains.bucketDrawn) {
        assert.equal(
          res.runner.bucketMissStreak[drawnStat],
          0,
          'Drawn stat must reset consecutive miss streak to 0'
        );
      }
    }
    houseRunner = res.runner;
  }
  assert.equal(houseRunner.level, 99);
  assert.equal(houseRunner.attrTicksCompleted, 33, 'Lv 1->99 must complete 33 attribute ticks');
  assert.equal(houseRunner.lp, 41 * 2 + 57 * 1, 'Lv 1->99 LP must equal 41*2 + 57*1 = 139');
  assert.equal(sumValues(houseRunner.attributes), 45 + 33 * 7, 'Lv 99 attr total must equal 276');

  const cappedRes = applyLevelUp(houseRunner, 'long_range', 'silas', houseRng);
  assert.equal(cappedRes.leveledUp, false);
  assert.equal(cappedRes.capped, true);

  // 6. Unmended manual queue + INT cap enforcement
  let unmendedNoQueue = createRunner({ archetypeId: 'mid_tech', entityId: 'unmended' });
  const unmendedRng = createSeededRng(777);
  for (let i = 0; i < 41; i += 1) {
    unmendedNoQueue = applyLevelUp(unmendedNoQueue, 'mid_tech', 'unmended', unmendedRng).runner;
  }
  assert.equal(unmendedNoQueue.level, 42);
  assert.equal(unmendedNoQueue.attrTicksCompleted, 14);
  assert.equal(
    unmendedNoQueue.attributes.INT,
    PROGRESSION_CONFIG.entities.unmended.statCaps.INT,
    'Unmended INT must never exceed its low INT cap'
  );
  // Base 45 + 14 ticks * 7 = 143 total points distributed between attributes and pendingManualPoints
  assert.equal(
    sumValues(unmendedNoQueue.attributes) + unmendedNoQueue.pendingManualPoints,
    45 + 14 * 7,
    'Capped guaranteed INT overflow must convert to pendingManualPoints (zero points lost)'
  );

  const spentInt = applyManualAllocation(unmendedNoQueue, 'INT', 'unmended');
  assert.equal(spentInt.applied, false);
  assert.equal(spentInt.reason, 'stat_capped');

  const spentDex = applyManualAllocation(unmendedNoQueue, 'DEX', 'unmended');
  assert.equal(spentDex.applied, true);
  assert.equal(spentDex.runner.attributes.DEX, unmendedNoQueue.attributes.DEX + 1);
  assert.equal(spentDex.runner.pendingManualPoints, unmendedNoQueue.pendingManualPoints - 1);
}

function padRight(str, len) {
  return String(str).padEnd(len, ' ');
}

function padLeft(str, len) {
  return String(str).padStart(len, ' ');
}

function fmtNum(n) {
  return Number(n).toLocaleString('en-US');
}

function printXpCheckpoints() {
  const checkpoints = [1, 10, 20, 41, 42, 43, 99];
  console.log('=== XP Checkpoints (Shared Curve & Lv 42 Boundary) ===');
  console.log(
    padRight('Level', 10) +
    padLeft('XP to Next', 14) +
    padLeft('Cumul. XP (to Lv)', 20) +
    padLeft('LP on Next', 13) +
    '   Note'
  );
  console.log('-'.repeat(78));

  for (const lvl of checkpoints) {
    const isCap = lvl >= PROGRESSION_CONFIG.levels.maxLevel;
    const toNext = xpToNextLevel(lvl);
    const cumul = cumulativeXpForLevel(lvl);
    const lpNext = isCap ? 0 : getLpGainForLevel(lvl + 1);
    let note = '';
    if (lvl === 1) note = 'Start (Lv 1 -> 2)';
    else if (lvl === 41) note = 'Last pre-wall level (41 -> 42: +2 LP, Attr #14)';
    else if (lvl === 42) note = 'LP 2 -> 1; post-wall jump (42 -> 43)';
    else if (lvl === 43) note = 'Post-wall (1 LP/lvl)';
    else if (lvl === 99) note = 'Cap (98 -> 99 was ' + fmtNum(xpToNextLevel(98)) + ' XP; Attr #33)';

    console.log(
      padRight('Lv ' + lvl, 10) +
      padLeft(isCap ? '0 (CAP)' : fmtNum(toNext), 14) +
      padLeft(fmtNum(cumul), 20) +
      padLeft(isCap ? '-' : '+' + lpNext + ' LP', 13) +
      '   ' + note
    );
  }
  console.log('');
}

function simulateLv1To42(entityId, archetypeId, seed, manualQueue) {
  const rng = createSeededRng(seed);
  let runner = createRunner({
    entityId: entityId,
    archetypeId: archetypeId,
    manualAllocationQueue: manualQueue || [],
  });

  for (let lvl = 1; lvl < 42; lvl += 1) {
    runner = applyLevelUp(runner, archetypeId, entityId, rng).runner;
  }
  return runner;
}

function printLv42EntitySamples() {
  // Showcase all 5 entities across 1 distinct archetype each (deterministic seed per pair)
  const unmendedManualQueue = [];
  for (let tick = 0; tick < 14; tick += 1) {
    // 2 manual pts per 3-level tick for Unmended (DEX + AGI focus on Mid Firearm)
    unmendedManualQueue.push('DEX', 'AGI');
  }

  const samples = [
    { entityId: 'unmended', archetypeId: 'mid_firearm', seed: 101, queue: unmendedManualQueue },
    { entityId: 'chan',     archetypeId: 'close_agile', seed: 202 },
    { entityId: 'lian_ti',  archetypeId: 'tank_bruiser', seed: 303 },
    { entityId: 'tark',     archetypeId: 'mid_tech',    seed: 404 },
    { entityId: 'silas',    archetypeId: 'long_range',  seed: 505 },
  ];

  console.log('=== Sample Lv 1 -> 42 Stat Totals (All 5 Entities x 1 Archetype Each) ===');
  console.log(
    padRight('Entity', 10) +
    padRight('Archetype', 20) +
    padLeft('HP', 6) +
    padLeft('TP', 5) +
    padLeft('LP', 5) +
    padLeft('STR', 5) +
    padLeft('DEF', 5) +
    padLeft('AGI', 5) +
    padLeft('DEX', 5) +
    padLeft('INT', 5) +
    padLeft('Sum', 6) +
    '  Mode'
  );
  console.log('-'.repeat(92));

  for (const sample of samples) {
    const entity = PROGRESSION_CONFIG.entities[sample.entityId];
    const archetype = PROGRESSION_CONFIG.archetypes[sample.archetypeId];
    const r = simulateLv1To42(sample.entityId, sample.archetypeId, sample.seed, sample.queue);
    const attrSum = sumValues(r.attributes);
    const modeLabel = entity.allocationMode === 'manual'
      ? 'manual (pend ' + r.pendingManualPoints + ')'
      : 'bucket (seed ' + sample.seed + ')';

    assert.equal(r.level, 42);
    assert.equal(r.lp, 82);
    assert.equal(r.attrTicksCompleted, 14);
    assert.equal(attrSum + r.pendingManualPoints, 143);

    console.log(
      padRight(entity.name, 10) +
      padRight(archetype.name, 20) +
      padLeft(r.maxHp, 6) +
      padLeft(r.maxTp, 5) +
      padLeft(r.lp, 5) +
      padLeft(r.attributes.STR, 5) +
      padLeft(r.attributes.DEF, 5) +
      padLeft(r.attributes.AGI, 5) +
      padLeft(r.attributes.DEX, 5) +
      padLeft(r.attributes.INT, 5) +
      padLeft(attrSum, 6) +
      '  ' + modeLabel
    );
  }
  console.log('');
}

runAssertions();
printXpCheckpoints();
printLv42EntitySamples();
console.log('All Slice 1 progression math assertions passed.');
