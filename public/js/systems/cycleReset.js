/**
 * cycleReset.js — Pure, Seeded-RNG Cycle Reset, HQ Assimilation & Start Resolvers
 *
 * Triggered when the hidden HQ Assimilation meter fills:
 * - Converts HQ to a Showroom Clone record in metaState
 * - Assimilates active squad + House bench (with equipped gear) into the enemy pool
 * - Rolls the 25% survival/carryover check for benched Unmended runners
 *   (failures convert into House/Arbiter enemy entries with equipped gear)
 * - Moves unequipped stash into metaState.mothballedStash (mothballed/deprecated)
 * - Supports Legacy Start (preserves metaState + mothballed gear, spawns neophyte
 *   Unmended fallback runners as needed) and Clean Slate (wipes both metaState
 *   and runState to fresh defaults)
 *
 * Zero DOM/canvas imports. Reads Slice 1 ProgressionMath & SaveStore cleanly
 * without modifying Slice 1 or Slice 2 files.
 *
 * Zero-build compatible: loads via classic <script> tags after saveConfig.js,
 * progressionMath.js, and saveStore.js (exposing globalThis.CycleReset &
 * globalThis.Variance.CycleReset) and via CommonJS require() in Node.
 */
(function (root, factory) {
  let defaultConfig = null;
  let saveStore = null;
  let progressionMath = null;

  if (typeof module !== 'undefined' && module.exports) {
    defaultConfig = require('../data/saveConfig').SAVE_CONFIG;
    saveStore = require('./saveStore');
    progressionMath = require('./progressionMath');
  } else if (root) {
    defaultConfig =
      root.SAVE_CONFIG ||
      (root.Variance && root.Variance.SAVE_CONFIG) ||
      null;
    saveStore =
      root.SaveStore ||
      (root.Variance && root.Variance.SaveStore) ||
      null;
    progressionMath =
      root.ProgressionMath ||
      (root.Variance && root.Variance.ProgressionMath) ||
      null;
  }

  const exported = factory(defaultConfig, saveStore, progressionMath);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.CycleReset = exported;
    root.Variance = root.Variance || {};
    root.Variance.CycleReset = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (
  DEFAULT_CONFIG,
  SAVE_STORE,
  PROGRESSION_MATH
) {
  'use strict';

  function resolveConfig(config) {
    const cfg = config || DEFAULT_CONFIG;
    if (!cfg) {
      throw new Error('SAVE_CONFIG is required (load saveConfig.js first).');
    }
    return cfg;
  }

  function resolveSaveStore() {
    if (!SAVE_STORE) {
      throw new Error('SaveStore is required (load saveStore.js first).');
    }
    return SAVE_STORE;
  }

  function deepClone(value) {
    if (value === null || value === undefined || typeof value !== 'object') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(deepClone);
    }
    const copy = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      copy[keys[i]] = deepClone(value[keys[i]]);
    }
    return copy;
  }

  function getThreshold(metaState, cfg) {
    if (
      metaState &&
      Number.isFinite(Number(metaState.hqAssimilationThreshold)) &&
      Number(metaState.hqAssimilationThreshold) > 0
    ) {
      return Number(metaState.hqAssimilationThreshold);
    }
    return cfg.hqAssimilation.meterThreshold;
  }

  /**
   * Returns true when metaState's hidden HQ Assimilation meter has reached or
   * exceeded its conversion threshold.
   *
   * @param {object} metaState
   * @param {object} [config]
   * @returns {boolean}
   */
  function isHqMeterFull(metaState, config) {
    const cfg = resolveConfig(config);
    if (!metaState || typeof metaState !== 'object') {
      return false;
    }
    return Number(metaState.hqAssimilationMeter || 0) >= getThreshold(metaState, cfg);
  }

  /**
   * Pure helper incrementing the hidden HQ Assimilation meter (e.g., after an
   * Arbitrated run completes) and signaling whether a Cycle Reset is ready.
   *
   * @param {object} metaState
   * @param {number} [delta]
   * @param {object} [config]
   * @returns {object}
   */
  function incrementHqAssimilation(metaState, delta, config) {
    const cfg = resolveConfig(config);
    const store = resolveSaveStore();
    const baseMeta = metaState
      ? store.migrateMetaState(metaState, cfg).state
      : store.createDefaultMetaState(null, cfg);

    const step =
      delta !== undefined ? Number(delta) : cfg.hqAssimilation.incrementPerArbitration;
    const nextMeta = deepClone(baseMeta);
    const previousMeter = nextMeta.hqAssimilationMeter;
    nextMeta.hqAssimilationMeter = Math.max(cfg.hqAssimilation.meterMin, previousMeter + step);

    const threshold = getThreshold(nextMeta, cfg);
    const readyForCycleReset = nextMeta.hqAssimilationMeter >= threshold;
    const events = [
      {
        type: 'HQ_ASSIMILATION_INCREMENTED',
        previousMeter: previousMeter,
        newMeter: nextMeta.hqAssimilationMeter,
        threshold: threshold,
        readyForCycleReset: readyForCycleReset,
      },
    ];

    return {
      metaState: nextMeta,
      meter: nextMeta.hqAssimilationMeter,
      threshold: threshold,
      readyForCycleReset: readyForCycleReset,
      events: events,
    };
  }

  function allocateUniqueId(baseId, existingIdSet) {
    if (!existingIdSet[baseId]) {
      existingIdSet[baseId] = true;
      return { id: baseId, wasDuplicate: false };
    }
    let suffix = 2;
    while (existingIdSet[baseId + '_dup' + suffix]) {
      suffix += 1;
    }
    const uniqueId = baseId + '_dup' + suffix;
    existingIdSet[uniqueId] = true;
    return { id: uniqueId, wasDuplicate: true };
  }

  /**
   * Converts a runner (and equipped gear + stat ledger snapshot) into an
   * assimilated enemy pool template with deterministic duplicate-ID disambiguation.
   *
   * @param {object} runner
   * @param {object} metaInfo - { sourceCycle, sourceBucket, fallbackIndex }
   * @param {object} existingIdSet - mutable map used within a single resolution pass
   * @param {object} [config]
   * @returns {{ template: object, wasDuplicateId: boolean }}
   */
  function createAssimilatedEnemyTemplate(runner, metaInfo, existingIdSet, config) {
    const cfg = resolveConfig(config);
    const info = metaInfo || {};
    const cycle = info.sourceCycle || 1;
    const rawRunnerId =
      runner && runner.id
        ? String(runner.id)
        : (runner && runner.entityId ? runner.entityId : 'unknown') +
          '_' +
          (runner && runner.archetypeId ? runner.archetypeId : 'unit') +
          '_' +
          (info.fallbackIndex !== undefined ? info.fallbackIndex : 0);

    const baseTemplateId =
      cfg.cycleReset.assimilatedTemplatePrefix + '_c' + cycle + '_' + rawRunnerId;
    const idAlloc = allocateUniqueId(baseTemplateId, existingIdSet || Object.create(null));

    const equippedGear = Array.isArray(runner && runner.equippedGear)
      ? deepClone(runner.equippedGear)
      : [];
    if (equippedGear.length === 0 && runner && typeof runner === 'object') {
      if (runner.weapon && typeof runner.weapon === 'object') {
        equippedGear.push(deepClone(runner.weapon));
      }
      if (runner.tool && typeof runner.tool === 'object') {
        equippedGear.push(deepClone(runner.tool));
      }
    }

    const template = {
      templateId: idAlloc.id,
      sourceRunnerId: runner && runner.id ? runner.id : null,
      name: runner && runner.name ? runner.name : idAlloc.id,
      originalEntityId: runner && runner.entityId ? runner.entityId : null,
      archetypeId: runner && runner.archetypeId ? runner.archetypeId : null,
      faction: cfg.cycleReset.assimilatedFaction,
      sourceBucket: info.sourceBucket || 'ACTIVE_SQUAD',
      assimilatedFromCycle: cycle,
      level: runner && runner.level ? runner.level : 1,
      statsSnapshot: {
        maxHp: runner && runner.maxHp !== undefined ? runner.maxHp : 0,
        maxTp: runner && runner.maxTp !== undefined ? runner.maxTp : 0,
        lp: runner && runner.lp !== undefined ? runner.lp : 0,
        attributes: runner && runner.attributes ? deepClone(runner.attributes) : {},
      },
      equippedGear: equippedGear,
    };

    return {
      template: template,
      wasDuplicateId: idAlloc.wasDuplicate,
    };
  }

  /**
   * Tags unequipped gear items as mothballed/deprecated for metaState persistence.
   *
   * @param {object[]} items
   * @param {number} sourceCycle
   * @param {object[]} existingMothballed
   * @param {object} [config]
   * @returns {object[]}
   */
  function mothballGearItems(items, sourceCycle, existingMothballed, config) {
    const cfg = resolveConfig(config);
    const existingIds = Object.create(null);
    const existingList = Array.isArray(existingMothballed) ? existingMothballed : [];
    for (let i = 0; i < existingList.length; i += 1) {
      if (existingList[i] && existingList[i].mothballId) {
        existingIds[existingList[i].mothballId] = true;
      }
    }

    const inputItems = Array.isArray(items) ? items : [];
    const result = [];
    for (let i = 0; i < inputItems.length; i += 1) {
      const item = inputItems[i];
      if (!item || typeof item !== 'object') {
        continue;
      }
      const cloned = deepClone(item);
      const rawId = cloned.id ? String(cloned.id) : 'gear_' + i;
      const alloc = allocateUniqueId('mb_c' + sourceCycle + '_' + rawId, existingIds);
      cloned.mothballId = alloc.id;
      cloned.mothballed = true;
      cloned.deprecated = true;
      cloned.status = cfg.cycleReset.gearMothballStatus;
      cloned.mothballedFromCycle = sourceCycle;
      result.push(cloned);
    }
    return result;
  }

  /**
   * Spawns Lv 1 neophyte Unmended fallback runners using Slice 1 ProgressionMath.
   *
   * @param {number} count
   * @param {number} cycleNumber
   * @param {number} [startIndex=0]
   * @param {object} [config]
   * @returns {object[]}
   */
  function spawnNeophyteUnmendedRunners(count, cycleNumber, startIndex, config) {
    const cfg = resolveConfig(config);
    if (!PROGRESSION_MATH || typeof PROGRESSION_MATH.createRunner !== 'function') {
      throw new Error('ProgressionMath.createRunner is required (load progressionMath.js first).');
    }

    const rotation = cfg.cycleReset.neophyteFallback.archetypeRotation;
    const prefix = cfg.cycleReset.neophyteFallback.namePrefix;
    const offset = Number.isInteger(startIndex) ? startIndex : 0;
    const spawned = [];

    for (let i = 0; i < count; i += 1) {
      const slot = offset + i;
      const archetypeId = rotation[slot % rotation.length];
      const runner = PROGRESSION_MATH.createRunner({
        id: 'neophyte_c' + cycleNumber + '_' + (slot + 1),
        name: prefix + ' Unmended #' + (slot + 1),
        entityId: cfg.cycleReset.unmendedEntityId,
        archetypeId: archetypeId,
      });
      runner.stanceRevealed = false;
      runner.alive = true;
      runner.equippedGear = [];
      runner.isNeophyteFallback = true;
      spawned.push(runner);
    }

    return spawned;
  }

  /**
   * Pure, seeded-RNG cycle-end resolver triggered when metaState.hqAssimilationMeter
   * reaches or exceeds hqAssimilationThreshold.
   *
   * Never mutates input `runState` or `metaState`.
   *
   * @param {object} runState
   * @param {object} metaState
   * @param {function(): number} rng - Explicit seeded RNG returning [0, 1)
   * @param {object} [options] - { forceTrigger?: boolean }
   * @param {object} [config]
   * @returns {object}
   */
  function resolveCycleReset(runState, metaState, rng, options, config) {
    const cfg = resolveConfig(config);
    const store = resolveSaveStore();

    if (typeof rng !== 'function') {
      throw new TypeError('resolveCycleReset requires an explicit seeded rng function.');
    }

    const opts = options || {};
    const normalizedRun = store.migrateRunState(runState, cfg).state;
    const normalizedMeta = store.migrateMetaState(metaState, cfg).state;
    const threshold = getThreshold(normalizedMeta, cfg);

    if (!opts.forceTrigger && normalizedMeta.hqAssimilationMeter < threshold) {
      return {
        triggered: false,
        reason: 'hq_meter_not_full',
        meter: normalizedMeta.hqAssimilationMeter,
        threshold: threshold,
        metaState: normalizedMeta,
        showroomCloneRecord: null,
        assimilatedThisCycle: [],
        survivingUnmended: [],
        unmendedBenchRolls: [],
        mothballedThisCycle: [],
        events: [],
      };
    }

    const nextMeta = deepClone(normalizedMeta);
    const sourceCycle = nextMeta.cycleCount;
    const events = [];

    // Seed duplicate-ID tracker with all pre-existing assimilated enemy templates
    const existingTemplateIds = Object.create(null);
    for (let i = 0; i < nextMeta.assimilatedEnemyTemplates.length; i += 1) {
      const existing = nextMeta.assimilatedEnemyTemplates[i];
      if (existing && existing.templateId) {
        existingTemplateIds[existing.templateId] = true;
      }
    }

    const assimilatedThisCycle = [];
    const survivingUnmended = [];
    const unmendedBenchRolls = [];

    function pushAssimilated(runner, sourceBucket, fallbackIndex) {
      const created = createAssimilatedEnemyTemplate(
        runner,
        {
          sourceCycle: sourceCycle,
          sourceBucket: sourceBucket,
          fallbackIndex: fallbackIndex,
        },
        existingTemplateIds,
        cfg
      );
      nextMeta.assimilatedEnemyTemplates.push(created.template);
      assimilatedThisCycle.push(created.template);
      if (created.wasDuplicateId) {
        events.push({
          type: 'DUPLICATE_TEMPLATE_ID_DISAMBIGUATED',
          templateId: created.template.templateId,
          sourceRunnerId: created.template.sourceRunnerId,
          sourceCycle: sourceCycle,
        });
      }
    }

    // 1. Assimilate active squad (all active members + equipped gear)
    for (let i = 0; i < normalizedRun.activeSquad.length; i += 1) {
      const member = normalizedRun.activeSquad[i];
      if (!member || typeof member !== 'object') {
        continue;
      }
      pushAssimilated(member, 'ACTIVE_SQUAD', i);
    }

    // 2. Process bench: House bench assimilates directly; benched Unmended roll 25% survival
    const bench = normalizedRun.bench;
    if (bench.length === 0) {
      events.push({
        type: 'CYCLE_RESET_EMPTY_BENCH',
        sourceCycle: sourceCycle,
      });
    }

    const survivalChance = cfg.cycleReset.unmendedBenchSurvivalChance;
    for (let i = 0; i < bench.length; i += 1) {
      const member = bench[i];
      if (!member || typeof member !== 'object') {
        continue;
      }
      if (member.entityId === cfg.cycleReset.unmendedEntityId) {
        const roll = rng();
        const survived = roll < survivalChance;
        unmendedBenchRolls.push({
          runnerId: member.id || null,
          name: member.name || null,
          roll: roll,
          survivalChance: survivalChance,
          survived: survived,
        });

        if (survived) {
          survivingUnmended.push(deepClone(member));
        } else {
          pushAssimilated(member, 'UNMENDED_BENCH_CONVERTED', i);
        }
      } else {
        pushAssimilated(member, 'HOUSE_BENCH', i);
      }
    }

    if (unmendedBenchRolls.length > 0 && survivingUnmended.length === 0) {
      events.push({
        type: 'UNMENDED_BENCH_ZERO_SURVIVORS',
        sourceCycle: sourceCycle,
        rolledCount: unmendedBenchRolls.length,
      });
    }

    // 3. Mothball/deprecate unequipped stash (including any campaign armory buckets) into metaState
    const stashPool = Array.isArray(normalizedRun.unequippedStash)
      ? normalizedRun.unequippedStash.slice()
      : [];
    if (
      normalizedRun.campaign &&
      normalizedRun.campaign.inventory &&
      typeof normalizedRun.campaign.inventory === 'object'
    ) {
      const seenIds = Object.create(null);
      for (let s = 0; s < stashPool.length; s += 1) {
        if (stashPool[s] && stashPool[s].id) {
          seenIds[stashPool[s].id] = true;
        }
      }
      const buckets = ['weapons', 'mods', 'tools'];
      for (let b = 0; b < buckets.length; b += 1) {
        const list = normalizedRun.campaign.inventory[buckets[b]];
        if (!Array.isArray(list)) continue;
        for (let k = 0; k < list.length; k += 1) {
          const entry = list[k];
          if (entry && typeof entry === 'object' && (!entry.id || !seenIds[entry.id])) {
            if (entry.id) seenIds[entry.id] = true;
            stashPool.push(entry);
          }
        }
      }
    }
    const mothballedThisCycle = mothballGearItems(
      stashPool,
      sourceCycle,
      nextMeta.mothballedStash,
      cfg
    );
    nextMeta.mothballedStash = nextMeta.mothballedStash.concat(mothballedThisCycle);

    // 4. Convert HQ to Showroom Clone, reset HQ Assimilation meter, advance cycle counter
    const showroomCloneRecord = {
      cloneId: cfg.cycleReset.showroomClonePrefix + '_' + sourceCycle,
      sourceCycle: sourceCycle,
      convertedAtMeter: normalizedMeta.hqAssimilationMeter,
      threshold: threshold,
      assimilatedCount: assimilatedThisCycle.length,
      unmendedRolledCount: unmendedBenchRolls.length,
      unmendedSurvivorsCount: survivingUnmended.length,
      mothballedItemsCount: mothballedThisCycle.length,
    };

    nextMeta.hqStatus = cfg.hqStatus.SHOWROOM_CLONE;
    nextMeta.showroomClones.push(showroomCloneRecord);
    nextMeta.hqAssimilationMeter = cfg.hqAssimilation.meterMin;
    nextMeta.cycleCount = sourceCycle + 1;

    events.unshift({
      type: 'HQ_CONVERTED_TO_SHOWROOM_CLONE',
      cloneId: showroomCloneRecord.cloneId,
      sourceCycle: sourceCycle,
      nextCycle: nextMeta.cycleCount,
      assimilatedCount: assimilatedThisCycle.length,
      unmendedSurvivorsCount: survivingUnmended.length,
      mothballedItemsCount: mothballedThisCycle.length,
    });

    return {
      triggered: true,
      reason: null,
      meter: nextMeta.hqAssimilationMeter,
      threshold: threshold,
      metaState: nextMeta,
      showroomCloneRecord: showroomCloneRecord,
      assimilatedThisCycle: assimilatedThisCycle,
      survivingUnmended: survivingUnmended,
      unmendedBenchRolls: unmendedBenchRolls,
      mothballedThisCycle: mothballedThisCycle,
      events: events,
    };
  }

  /**
   * Starts a new cycle in LEGACY_START mode:
   * - Preserves metaState (Showroom Clones, assimilated enemy pool, mothballed stash)
   * - Carries over surviving benched Unmended runners with intact stat ledgers
   * - Spawns Lv 1 neophyte Unmended fallback runners whenever survivors < minStartingSquadSize
   *   (including the 0-survivor edge case)
   * - Optionally persists both slices if { storage } is provided.
   *
   * @param {object} metaState
   * @param {object[]} [survivingUnmended]
   * @param {object} [options] - { storage?, now? }
   * @param {object} [config]
   * @returns {object}
   */
  function startLegacyCycle(metaState, survivingUnmended, options, config) {
    const cfg = resolveConfig(config);
    const store = resolveSaveStore();
    const opts = options || {};

    const preservedMeta = store.migrateMetaState(metaState, cfg).state;
    const survivors = Array.isArray(survivingUnmended)
      ? survivingUnmended.map(deepClone)
      : [];

    const maxActive = cfg.cycleReset.maxActiveSquadSize;
    const minStarting = cfg.cycleReset.neophyteFallback.minStartingSquadSize;
    const neededNeophytes = Math.max(0, minStarting - survivors.length);
    const neophytes = neededNeophytes > 0
      ? spawnNeophyteUnmendedRunners(neededNeophytes, preservedMeta.cycleCount, 0, cfg)
      : [];

    const combinedRoster = survivors.concat(neophytes);
    const activeSquad = combinedRoster.slice(0, maxActive);
    const bench = combinedRoster.slice(maxActive);

    const nextRunState = store.createDefaultRunState(
      {
        cycleNumber: preservedMeta.cycleCount,
        startMode: cfg.startModes.LEGACY_START,
        activeSquad: activeSquad,
        bench: bench,
        unequippedStash: [],
      },
      cfg
    );

    if (opts.storage) {
      store.saveState(
        { runState: nextRunState, metaState: preservedMeta },
        { storage: opts.storage, now: opts.now },
        cfg
      );
    }

    const events = [
      {
        type: 'LEGACY_CYCLE_STARTED',
        cycleNumber: preservedMeta.cycleCount,
        carriedOverCount: survivors.length,
        neophytesSpawnedCount: neophytes.length,
        mothballedStashCount: preservedMeta.mothballedStash.length,
        assimilatedPoolCount: preservedMeta.assimilatedEnemyTemplates.length,
      },
    ];

    return {
      runState: nextRunState,
      metaState: preservedMeta,
      carriedOverCount: survivors.length,
      neophytesSpawned: neophytes,
      events: events,
    };
  }

  /**
   * Starts a brand-new CLEAN_SLATE game:
   * - Wipes BOTH metaState and runState to fresh defaults (clearing Showroom Clones,
   *   HQ Assimilation meter, assimilated enemy templates, and mothballed stash)
   * - Optionally clears and saves pristine defaults into injected { storage }.
   *
   * @param {object} [options] - { storage?, now?, spawnStarterSquad=true, initialSquad? }
   * @param {object} [config]
   * @returns {object}
   */
  function startCleanSlate(options, config) {
    const cfg = resolveConfig(config);
    const store = resolveSaveStore();
    const opts = options || {};

    const freshMeta = store.createDefaultMetaState(null, cfg);
    let activeSquad = [];

    if (Array.isArray(opts.initialSquad)) {
      activeSquad = deepClone(opts.initialSquad);
    } else if (opts.spawnStarterSquad !== false) {
      activeSquad = spawnNeophyteUnmendedRunners(
        cfg.cycleReset.neophyteFallback.minStartingSquadSize,
        1,
        0,
        cfg
      );
    }

    const freshRun = store.createDefaultRunState(
      {
        cycleNumber: 1,
        startMode: cfg.startModes.CLEAN_SLATE,
        activeSquad: activeSquad,
        bench: [],
        unequippedStash: [],
      },
      cfg
    );

    if (opts.storage) {
      store.clearState({ storage: opts.storage, clearRun: true, clearMeta: true }, cfg);
      store.saveState(
        { runState: freshRun, metaState: freshMeta },
        { storage: opts.storage, now: opts.now },
        cfg
      );
    }

    const events = [
      {
        type: 'CLEAN_SLATE_STARTED',
        cycleNumber: 1,
        metaStateCleared: true,
        activeSquadCount: activeSquad.length,
      },
    ];

    return {
      runState: freshRun,
      metaState: freshMeta,
      events: events,
    };
  }

  return {
    isHqMeterFull: isHqMeterFull,
    incrementHqAssimilation: incrementHqAssimilation,
    createAssimilatedEnemyTemplate: createAssimilatedEnemyTemplate,
    mothballGearItems: mothballGearItems,
    spawnNeophyteUnmendedRunners: spawnNeophyteUnmendedRunners,
    resolveCycleReset: resolveCycleReset,
    startLegacyCycle: startLegacyCycle,
    startCleanSlate: startCleanSlate,
  };
});
