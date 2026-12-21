#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { SAVE_CONFIG } = require('../public/js/data/saveConfig');
const ProgressionMath = require('../public/js/systems/progressionMath');
const SaveStore = require('../public/js/systems/saveStore');
const CycleReset = require('../public/js/systems/cycleReset');

const { createSeededRng, createRunner, applyLevelUp } = ProgressionMath;
const {
  createMemoryStorage,
  createDefaultRunState,
  createDefaultMetaState,
  migrateRunState,
  migrateMetaState,
  saveState,
  loadState,
} = SaveStore;
const {
  isHqMeterFull,
  incrementHqAssimilation,
  resolveCycleReset,
  startLegacyCycle,
  startCleanSlate,
} = CycleReset;

function makeLeveledRunner(id, entityId, archetypeId, levelsToGain, gear, seed) {
  const rng = createSeededRng(seed);
  let r = createRunner({ id: id, entityId: entityId, archetypeId: archetypeId });
  for (let i = 0; i < levelsToGain; i += 1) {
    r = applyLevelUp(r, archetypeId, entityId, rng).runner;
  }
  r.equippedGear = gear || [];
  r.alive = true;
  return r;
}

function runSlice3Tests() {
  // ---------------------------------------------------------------------------
  // 1. HQ Assimilation meter fill -> Showroom Clone conversion & assimilation
  // ---------------------------------------------------------------------------
  let meta = createDefaultMetaState();
  assert.equal(meta.hqStatus, SAVE_CONFIG.hqStatus.STANDARD);
  assert.equal(isHqMeterFull(meta), false);

  for (let i = 1; i <= 4; i += 1) {
    const inc = incrementHqAssimilation(meta);
    meta = inc.metaState;
    assert.equal(inc.readyForCycleReset, false);
  }
  assert.equal(meta.hqAssimilationMeter, 4);

  // Premature resolveCycleReset before meter fills must not trigger
  const sampleRun = createDefaultRunState({
    cycleNumber: 1,
    activeSquad: [
      makeLeveledRunner('sq_silas', 'silas', 'long_range', 5, [{ id: 'w_rail_1', name: 'Rail Carbine' }], 11),
      makeLeveledRunner('sq_chan', 'chan', 'close_agile', 5, [{ id: 'w_blade_1', name: 'Mono-Edge' }], 12),
      makeLeveledRunner('sq_lian', 'lian_ti', 'tank_bruiser', 5, [{ id: 'a_plate_1', name: 'Ceramic Plate' }], 13),
      makeLeveledRunner('sq_tark', 'tark', 'mid_tech', 5, [{ id: 'w_arc_1', name: 'Arc Coil' }], 14),
    ],
    bench: [
      makeLeveledRunner('bn_house_1', 'chan', 'mid_firearm', 4, [{ id: 'w_smg_1', name: 'Pulse SMG' }], 21),
      makeLeveledRunner('bn_unm_1', 'unmended', 'tank_bruiser', 8, [{ id: 'a_vest_1', name: 'Patch Vest' }], 22),
      makeLeveledRunner('bn_unm_2', 'unmended', 'mid_firearm', 6, [{ id: 'w_rif_1', name: 'Service Rifle' }], 23),
      makeLeveledRunner('bn_unm_3', 'unmended', 'close_agile', 7, [{ id: 'w_knf_1', name: 'Scrap Knife' }], 24),
      makeLeveledRunner('bn_unm_4', 'unmended', 'long_range', 5, [{ id: 'w_bow_1', name: 'Coil Bow' }], 25),
    ],
    unequippedStash: [
      { id: 'st_mod_1', name: 'Optic Lens', rarity: 'rare' },
      { id: 'st_mod_2', name: 'Spare Battery', rarity: 'common' },
    ],
  });

  const early = resolveCycleReset(sampleRun, meta, createSeededRng(100));
  assert.equal(early.triggered, false);
  assert.equal(early.reason, 'hq_meter_not_full');

  // 5th Arbitration fills hidden HQ meter
  const fifth = incrementHqAssimilation(meta);
  meta = fifth.metaState;
  assert.equal(fifth.readyForCycleReset, true);
  assert.equal(isHqMeterFull(meta), true);

  // Explicit RNG required + immutability check
  assert.throws(
    () => resolveCycleReset(sampleRun, meta),
    TypeError,
    'resolveCycleReset must require explicit seeded rng'
  );
  const runSnapBefore = JSON.stringify(sampleRun);
  const metaSnapBefore = JSON.stringify(meta);

  const resetRes = resolveCycleReset(sampleRun, meta, createSeededRng(2026));
  const resetRepeat = resolveCycleReset(sampleRun, meta, createSeededRng(2026));
  assert.deepEqual(resetRes, resetRepeat, 'Identical seeds must produce identical cycle resets');
  assert.equal(JSON.stringify(sampleRun), runSnapBefore, 'Input runState must not be mutated');
  assert.equal(JSON.stringify(meta), metaSnapBefore, 'Input metaState must not be mutated');

  assert.equal(resetRes.triggered, true);
  assert.equal(resetRes.metaState.hqStatus, SAVE_CONFIG.hqStatus.SHOWROOM_CLONE);
  assert.equal(resetRes.metaState.showroomClones.length, 1);
  assert.equal(resetRes.metaState.hqAssimilationMeter, 0, 'HQ meter resets to 0 after conversion');
  assert.equal(resetRes.metaState.cycleCount, 2, 'Cycle counter advances 1 -> 2');

  // Active squad (4) + House bench (1) + failed benched Unmended (4 - survivors) = assimilated count
  const expectedAssimilated = 4 + 1 + (4 - resetRes.survivingUnmended.length);
  assert.equal(resetRes.assimilatedThisCycle.length, expectedAssimilated);
  assert.equal(resetRes.metaState.assimilatedEnemyTemplates.length, expectedAssimilated);

  // Verify equipped gear traveled into assimilated enemy templates
  const silasTemplate = resetRes.metaState.assimilatedEnemyTemplates.find(
    (t) => t.sourceRunnerId === 'sq_silas'
  );
  assert.ok(silasTemplate, 'Active Silas must be assimilated');
  assert.equal(silasTemplate.equippedGear[0].id, 'w_rail_1', 'Equipped gear must accompany assimilated unit');

  // Verify unequipped stash moved to mothballed/deprecated stash
  assert.equal(resetRes.metaState.mothballedStash.length, 2);
  assert.equal(resetRes.metaState.mothballedStash[0].mothballed, true);
  assert.equal(resetRes.metaState.mothballedStash[0].deprecated, true);
  assert.equal(resetRes.metaState.mothballedStash[0].status, SAVE_CONFIG.cycleReset.gearMothballStatus);

  // ---------------------------------------------------------------------------
  // 2. Fixed-seed 25% Unmended bench distribution check (N = 400)
  // ---------------------------------------------------------------------------
  const largeBench = [];
  for (let i = 0; i < 400; i += 1) {
    largeBench.push(
      createRunner({ id: 'unm_' + i, entityId: 'unmended', archetypeId: 'mid_firearm' })
    );
  }
  const distRun = createDefaultRunState({ activeSquad: [], bench: largeBench });
  const distRes = resolveCycleReset(distRun, meta, createSeededRng(2026));
  const survivalRate = distRes.survivingUnmended.length / largeBench.length;
  assert.equal(
    distRes.survivingUnmended.length + distRes.assimilatedThisCycle.length,
    400,
    'Every benched Unmended must either survive or convert to House enemy'
  );
  assert.ok(
    survivalRate >= 0.20 && survivalRate <= 0.30,
    '400-sample fixed-seed survival rate should be near 25%, got ' + (survivalRate * 100).toFixed(2) + '%'
  );

  // ---------------------------------------------------------------------------
  // 3. Legacy Start vs. Clean Slate isolation with injected memory storage
  // ---------------------------------------------------------------------------
  const storage = createMemoryStorage();
  const legacy = startLegacyCycle(
    resetRes.metaState,
    resetRes.survivingUnmended,
    { storage: storage, now: 1700000000000 }
  );

  // Storage keys must be strictly separated
  assert.ok(storage.getItem(SAVE_CONFIG.storageKeys.runState), 'runState key written');
  assert.ok(storage.getItem(SAVE_CONFIG.storageKeys.metaState), 'metaState key written');

  const loadedLegacy = loadState({ storage: storage });
  assert.equal(loadedLegacy.runState.startMode, SAVE_CONFIG.startModes.LEGACY_START);
  assert.equal(loadedLegacy.runState.cycleNumber, 2);
  assert.equal(loadedLegacy.runState.activeSquad.length, 4, 'Legacy squad filled to 4 via neophyte fallback');
  assert.equal(
    loadedLegacy.runState.activeSquad.length,
    legacy.carriedOverCount + legacy.neophytesSpawned.length
  );
  assert.equal(loadedLegacy.metaState.hqStatus, SAVE_CONFIG.hqStatus.SHOWROOM_CLONE);
  assert.equal(loadedLegacy.metaState.mothballedStash.length, 2, 'Legacy Start preserves mothballed gear');
  assert.equal(
    loadedLegacy.metaState.assimilatedEnemyTemplates.length,
    expectedAssimilated,
    'Legacy Start preserves assimilated enemy pool'
  );

  // Now run Clean Slate on the SAME storage -> must completely wipe metaState & runState
  const clean = startCleanSlate({ storage: storage, now: 1700000001000 });
  const loadedClean = loadState({ storage: storage });

  assert.equal(clean.runState.startMode, SAVE_CONFIG.startModes.CLEAN_SLATE);
  assert.equal(loadedClean.runState.startMode, SAVE_CONFIG.startModes.CLEAN_SLATE);
  assert.equal(loadedClean.runState.cycleNumber, 1);
  assert.equal(loadedClean.metaState.cycleCount, 1, 'Clean Slate resets cycleCount to 1');
  assert.equal(loadedClean.metaState.hqStatus, SAVE_CONFIG.hqStatus.STANDARD, 'Clean Slate clears Showroom Clone');
  assert.equal(loadedClean.metaState.hqAssimilationMeter, 0, 'Clean Slate clears HQ meter');
  assert.equal(loadedClean.metaState.showroomClones.length, 0, 'Clean Slate clears Showroom Clone records');
  assert.equal(loadedClean.metaState.assimilatedEnemyTemplates.length, 0, 'Clean Slate clears enemy pool');
  assert.equal(loadedClean.metaState.mothballedStash.length, 0, 'Clean Slate clears mothballed stash');

  // ---------------------------------------------------------------------------
  // 4. Schema-versioned migration shim on stale / missing / corrupt / future versions
  // ---------------------------------------------------------------------------
  const migrationStorage = createMemoryStorage({
    // Missing schemaVersion (v0 unversioned runState with legacy 'party' & 'stash' fields)
    [SAVE_CONFIG.storageKeys.runState]: JSON.stringify({
      cycle: 3,
      party: [{ id: 'legacy_u1', entityId: 'unmended', level: 12, maxHp: 310 }],
      stash: [{ id: 'old_gun', name: 'Rust Carbine' }],
    }),
    // Stale schemaVersion: 0 metaState with legacy field names
    [SAVE_CONFIG.storageKeys.metaState]: JSON.stringify({
      schemaVersion: 0,
      cycle: 3,
      hqMeter: 4,
      enemyPool: [{ templateId: 'assimilated_c1_a' }],
      deprecatedStash: [{ id: 'old_mod' }],
    }),
  });

  const migrated = loadState({ storage: migrationStorage });
  assert.equal(migrated.migration.runState.migrated, true);
  assert.equal(migrated.migration.runState.fromVersion, 0);
  assert.equal(migrated.migration.runState.toVersion, SAVE_CONFIG.schemaVersion);
  assert.equal(migrated.runState.schemaVersion, SAVE_CONFIG.schemaVersion);
  assert.equal(migrated.runState.cycleNumber, 3);
  assert.equal(migrated.runState.activeSquad[0].id, 'legacy_u1');
  assert.equal(migrated.runState.unequippedStash[0].id, 'old_gun');

  assert.equal(migrated.migration.metaState.migrated, true);
  assert.equal(migrated.migration.metaState.fromVersion, 0);
  assert.equal(migrated.metaState.schemaVersion, SAVE_CONFIG.schemaVersion);
  assert.equal(migrated.metaState.hqAssimilationMeter, 4);
  assert.equal(migrated.metaState.assimilatedEnemyTemplates.length, 1);
  assert.equal(migrated.metaState.mothballedStash.length, 1);

  // Corrupt JSON & future schema version safely fall back to defaults
  const corruptStorage = createMemoryStorage({
    [SAVE_CONFIG.storageKeys.runState]: '{not valid json',
    [SAVE_CONFIG.storageKeys.metaState]: JSON.stringify({ schemaVersion: 99, cycleCount: 999 }),
  });
  const recovered = loadState({ storage: corruptStorage });
  assert.equal(recovered.migration.runState.fallbackUsed, true);
  assert.equal(recovered.runState.schemaVersion, SAVE_CONFIG.schemaVersion);
  assert.equal(recovered.runState.activeSquad.length, 0);

  assert.equal(recovered.migration.metaState.fallbackUsed, true);
  assert.equal(recovered.metaState.schemaVersion, SAVE_CONFIG.schemaVersion);
  assert.equal(recovered.metaState.cycleCount, 1);

  // Independent slice save: saving runState alone must not alter metaState
  const isoStorage = createMemoryStorage();
  saveState({ metaState: resetRes.metaState }, { storage: isoStorage });
  saveState({ runState: createDefaultRunState({ cycleNumber: 9 }) }, { storage: isoStorage });
  const isoLoaded = loadState({ storage: isoStorage });
  assert.equal(isoLoaded.runState.cycleNumber, 9);
  assert.equal(isoLoaded.metaState.hqStatus, SAVE_CONFIG.hqStatus.SHOWROOM_CLONE);

  // ---------------------------------------------------------------------------
  // 5. Edge cases: empty bench, zero-survivor Unmended roll, duplicate template IDs
  // ---------------------------------------------------------------------------
  // 5a. Empty bench
  const emptyBenchRun = createDefaultRunState({
    activeSquad: [makeLeveledRunner('solo_1', 'silas', 'long_range', 2, [], 31)],
    bench: [],
  });
  const emptyBenchRes = resolveCycleReset(emptyBenchRun, meta, createSeededRng(1));
  assert.ok(emptyBenchRes.events.some((e) => e.type === 'CYCLE_RESET_EMPTY_BENCH'));
  assert.equal(emptyBenchRes.unmendedBenchRolls.length, 0);
  assert.equal(emptyBenchRes.survivingUnmended.length, 0);

  // 5b. Zero-survivor Unmended bench roll (deterministic high-roll rng = 0.90 >= 0.25)
  const zeroSurvRun = createDefaultRunState({
    activeSquad: [],
    bench: [
      makeLeveledRunner('u_fail_1', 'unmended', 'tank_bruiser', 3, [], 41),
      makeLeveledRunner('u_fail_2', 'unmended', 'close_agile', 3, [], 42),
    ],
  });
  const zeroSurvRes = resolveCycleReset(zeroSurvRun, meta, () => 0.90);
  assert.equal(zeroSurvRes.survivingUnmended.length, 0);
  assert.equal(zeroSurvRes.assimilatedThisCycle.length, 2, 'Both failed Unmended converted to enemies');
  assert.ok(zeroSurvRes.events.some((e) => e.type === 'UNMENDED_BENCH_ZERO_SURVIVORS'));

  const zeroSurvLegacy = startLegacyCycle(zeroSurvRes.metaState, zeroSurvRes.survivingUnmended);
  assert.equal(zeroSurvLegacy.carriedOverCount, 0);
  assert.equal(zeroSurvLegacy.neophytesSpawned.length, 4, 'Zero survivors spawns 4 Lv 1 neophyte Unmended');
  assert.equal(zeroSurvLegacy.runState.activeSquad.length, 4);
  assert.ok(zeroSurvLegacy.runState.activeSquad.every((r) => r.entityId === 'unmended' && r.level === 1));

  // 5b-ii. Partial-survivor carryover preserves exact stat ledger & equipped gear + fills rest with neophytes
  const survivorCandidate = makeLeveledRunner('u_surv_1', 'unmended', 'tank_bruiser', 8, [{ id: 'a_vest_surv', name: 'Reinforced Vest' }], 44);
  const partialRun = createDefaultRunState({
    activeSquad: [],
    bench: [survivorCandidate],
  });
  const partialRes = resolveCycleReset(partialRun, meta, () => 0.10); // 0.10 < 0.25 -> survives
  assert.equal(partialRes.survivingUnmended.length, 1);
  const partialLegacy = startLegacyCycle(partialRes.metaState, partialRes.survivingUnmended);
  assert.equal(partialLegacy.carriedOverCount, 1);
  assert.equal(partialLegacy.neophytesSpawned.length, 3);
  assert.deepEqual(partialLegacy.runState.activeSquad[0].attributes, survivorCandidate.attributes);
  assert.equal(partialLegacy.runState.activeSquad[0].maxHp, survivorCandidate.maxHp);
  assert.equal(partialLegacy.runState.activeSquad[0].equippedGear[0].id, 'a_vest_surv');

  // 5c. Duplicate assimilated template IDs (same runner id twice in one cycle)
  const dupRun = createDefaultRunState({
    activeSquad: [
      makeLeveledRunner('dup_unit', 'chan', 'close_agile', 2, [], 51),
      makeLeveledRunner('dup_unit', 'chan', 'close_agile', 2, [], 52),
    ],
    bench: [],
  });
  const dupRes = resolveCycleReset(dupRun, meta, createSeededRng(7));
  const ids = dupRes.assimilatedThisCycle.map((t) => t.templateId);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1], 'Duplicate template IDs must be disambiguated');
  assert.equal(ids[1], ids[0] + '_dup2');
  assert.ok(dupRes.events.some((e) => e.type === 'DUPLICATE_TEMPLATE_ID_DISAMBIGUATED'));

  // Print concise verification report
  console.log('=== Slice 3: Save Separation & Cycle Reset Verification ===');
  console.log(
    'Storage Keys     | runState=' + SAVE_CONFIG.storageKeys.runState +
      ' | metaState=' + SAVE_CONFIG.storageKeys.metaState
  );
  console.log(
    'Cycle 1 -> 2     | HQ=' + resetRes.metaState.hqStatus +
      ' | assimilated=' + resetRes.assimilatedThisCycle.length +
      ' | unmendedSurvivors=' + resetRes.survivingUnmended.length + '/4' +
      ' | mothballed=' + resetRes.metaState.mothballedStash.length
  );
  console.log(
    '25% Bench Roll   | seed=2026 | N=400 | survived=' + distRes.survivingUnmended.length +
      ' (' + (survivalRate * 100).toFixed(2) + '%) | converted=' + distRes.assimilatedThisCycle.length
  );
  console.log(
    'Legacy vs Clean  | Legacy(cycle=' + loadedLegacy.metaState.cycleCount +
      ', pool=' + loadedLegacy.metaState.assimilatedEnemyTemplates.length +
      ', mothballed=' + loadedLegacy.metaState.mothballedStash.length +
      ', neophytes=' + legacy.neophytesSpawned.length + ')' +
      ' | Clean(cycle=' + loadedClean.metaState.cycleCount +
      ', hq=' + loadedClean.metaState.hqStatus +
      ', pool=' + loadedClean.metaState.assimilatedEnemyTemplates.length +
      ', mothballed=' + loadedClean.metaState.mothballedStash.length + ')'
  );
  console.log(
    'Migration Shim   | v0->v1 ok (run & meta) | corrupt JSON fallback=true | future v99 fallback=true'
  );
  console.log(
    'Edge Cases       | emptyBench=ok | zeroSurvivorNeophytes=' + zeroSurvLegacy.neophytesSpawned.length +
      ' | dupTemplateIds=' + ids.join(', ')
  );
  console.log('');
  console.log('All Slice 3 save separation & cycle reset assertions passed.');
}

runSlice3Tests();
