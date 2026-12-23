/**
 * hudController.js — Minimal Event-Driven HUD & Input Controller (Slice 4)
 *
 * Strictly wires read/dispatch calls against Slices 1–3 exported interfaces:
 * - Slice 1: PROGRESSION_CONFIG, ProgressionMath
 * - Slice 2: COMBAT_CONFIG, ArbiterAggro, CombatStateMachine
 * - Slice 3: SAVE_CONFIG, SaveStore, CycleReset
 *
 * Invariants:
 * - Zero simulation math inside DOM listeners (all transitions go through Slices 1–3).
 * - Event-driven updates subscribed to state transitions (zero requestAnimationFrame DOM mutation).
 * - Coalesced microtask rendering prevents redundant DOM writes during state bursts.
 * - Zero-build compatible: browser classic <script> & Node CommonJS.
 */
(function (root, factory) {
  let deps = {};

  if (typeof module !== 'undefined' && module.exports) {
    deps = {
      PROGRESSION_CONFIG: require('../data/progressionConfig').PROGRESSION_CONFIG,
      COMBAT_CONFIG: require('../data/combatConfig').COMBAT_CONFIG,
      SAVE_CONFIG: require('../data/saveConfig').SAVE_CONFIG,
      NAMES_DATA: require('../data/names').NAMES_DATA,
      ProgressionMath: require('../systems/progressionMath'),
      ArbiterAggro: require('../systems/arbiterAggro'),
      CombatStateMachine: require('../systems/combatStateMachine'),
      SaveStore: require('../systems/saveStore'),
      CycleReset: require('../systems/cycleReset'),
      FlavorGenerator: require('../systems/flavorGenerator'),
    };
  } else if (root) {
    const v = root.Variance || {};
    deps = {
      PROGRESSION_CONFIG: root.PROGRESSION_CONFIG || v.PROGRESSION_CONFIG,
      COMBAT_CONFIG: root.COMBAT_CONFIG || v.COMBAT_CONFIG,
      SAVE_CONFIG: root.SAVE_CONFIG || v.SAVE_CONFIG,
      NAMES_DATA: root.NAMES_DATA || v.NAMES_DATA || null,
      ProgressionMath: root.ProgressionMath || v.ProgressionMath,
      ArbiterAggro: root.ArbiterAggro || v.ArbiterAggro,
      CombatStateMachine: root.CombatStateMachine || v.CombatStateMachine,
      SaveStore: root.SaveStore || v.SaveStore,
      CycleReset: root.CycleReset || v.CycleReset,
      FlavorGenerator: root.FlavorGenerator || v.FlavorGenerator || null,
    };
  }

  const exported = factory(deps);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.HudController = exported;
    root.Variance = root.Variance || {};
    root.Variance.HudController = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DEPS) {
  'use strict';

  const MAX_LOG_ENTRIES = 20;

  function resolveDeps(overrides) {
    const d = Object.assign({}, DEPS, overrides || {});
    const required = [
      'PROGRESSION_CONFIG',
      'COMBAT_CONFIG',
      'SAVE_CONFIG',
      'ProgressionMath',
      'ArbiterAggro',
      'CombatStateMachine',
      'SaveStore',
      'CycleReset',
    ];
    for (let i = 0; i < required.length; i += 1) {
      if (!d[required[i]]) {
        throw new Error('HudController missing dependency: ' + required[i]);
      }
    }
    return d;
  }

  function cloneArray(arr) {
    return Array.isArray(arr) ? arr.slice() : [];
  }

  function hashSeed(baseSeed, key) {
    let h = (Number(baseSeed) || 2026) >>> 0;
    const str = String(key || '');
    for (let i = 0; i < str.length; i += 1) {
      h = Math.imul(h ^ str.charCodeAt(i), 2654435761) >>> 0;
    }
    return h;
  }

  function formatEventSummary(evt) {
    if (!evt || typeof evt !== 'object') {
      return String(evt);
    }
    switch (evt.type) {
      case 'PLAYER_ACTION_ACCEPTED':
        return 'Turn ' + evt.turnNumber + ': ' + evt.actionType + ' (' + evt.actorId + ')';
      case 'PLAYER_ACTION_REJECTED':
        return 'Action blocked: ' + evt.reason;
      case 'AGGRO_ACCUMULATED':
        return 'Arbiter Aggro +' + evt.gain + ' (' + evt.meterAfterGain + '/' + evt.threshold + ')';
      case 'GLOBAL_STATUS_TRIGGERED':
        return 'Global Effect: ' + evt.effectName + ' x' + evt.stacks;
      case 'AGGRO_METER_RESET':
        return 'Arbiter Aggro meter reset -> ' + evt.meterAfterReset;
      case 'ARBITRATION_TRIGGER_UNLOCKED':
        return '4/4 Quorum Arbitration Unlocked (trigger #' + evt.triggerIndex + ')';
      case 'MODE_TRANSITION':
        return 'Mode: ' + evt.from + ' -> ' + evt.to + ' (' + evt.reason + ')';
      case 'AUTOPILOT_STEP':
        return 'Autopilot cleared encounter ' + evt.encounterIndex + '/' + evt.totalEncounters;
      case 'RUN_COMPLETED_ARBITRATED':
        return 'Arbitrated Run Complete (Full Payout)';
      case 'HQ_ASSIMILATION_INCREMENTED':
        return 'HQ Telemetry Drift Recorded';
      case 'HQ_CONVERTED_TO_SHOWROOM_CLONE':
        return (
          'HQ -> Showroom Clone (' + evt.cloneId + ', assimilated=' + evt.assimilatedCount + ')'
        );
      case 'LEGACY_CYCLE_STARTED':
        return (
          'Legacy Start: Cycle ' + evt.cycleNumber +
          ' (carried=' + evt.carriedOverCount + ', neophytes=' + evt.neophytesSpawnedCount + ')'
        );
      case 'CLEAN_SLATE_STARTED':
        return 'Clean Slate: Cycle 1 (metaState & runState wiped)';
      case 'MANUAL_ALLOCATION_APPLIED':
        return 'Allocated +1 ' + evt.stat + ' to ' + evt.runnerName;
      case 'STRAIN_CALLOUT':
        return evt.line;
      case 'STATE_SAVED':
        return 'Saved ' + evt.savedKeys.join(', ');
      default:
        return evt.type || 'EVENT';
    }
  }

  function parseRunSequence(runId) {
    const match = typeof runId === 'string' ? /_run_(\d+)$/.exec(runId) : null;
    return match ? Math.max(1, parseInt(match[1], 10)) : 1;
  }

  /**
   * Creates an event-driven HUD state store wired strictly to Slices 1–3.
   * Can run completely headlessly in Node or mounted to a browser DOM via mountHud().
   *
   * @param {object} [options]
   * @param {object} [options.storage] - Web Storage adapter (defaults to localStorage or memory fallback)
   * @param {number} [options.seed=2026] - Seed for deterministic ProgressionMath.createSeededRng
   * @param {object} [options.initialRunState]
   * @param {object} [options.initialMetaState]
   * @param {number} [options.totalEncounters]
   * @param {object} [options.deps] - Optional dependency overrides for testing
   * @returns {object}
   */
  function createHudStore(options) {
    const opts = options || {};
    const d = resolveDeps(opts.deps);
    const rng =
      typeof opts.rng === 'function'
        ? opts.rng
        : d.ProgressionMath.createSeededRng(opts.seed !== undefined ? opts.seed : 2026);

    const storage =
      opts.storage ||
      (typeof globalThis !== 'undefined' && globalThis.localStorage
        ? globalThis.localStorage
        : d.SaveStore.createMemoryStorage());

    let runState;
    let metaState;

    if (opts.initialRunState || opts.initialMetaState) {
      runState = d.SaveStore.migrateRunState(
        opts.initialRunState || d.SaveStore.createDefaultRunState(),
        d.SAVE_CONFIG
      ).state;
      metaState = d.SaveStore.migrateMetaState(
        opts.initialMetaState || d.SaveStore.createDefaultMetaState(),
        d.SAVE_CONFIG
      ).state;
    } else {
      const loaded = d.SaveStore.loadState({ storage: storage }, d.SAVE_CONFIG);
      runState = loaded.runState;
      metaState = loaded.metaState;

      if (!runState.activeSquad || runState.activeSquad.length === 0) {
        const hasExistingMetaProgress =
          metaState.cycleCount > 1 ||
          metaState.hqStatus === d.SAVE_CONFIG.hqStatus.SHOWROOM_CLONE ||
          metaState.hqAssimilationMeter > d.SAVE_CONFIG.hqAssimilation.meterMin ||
          metaState.showroomClones.length > 0 ||
          metaState.assimilatedEnemyTemplates.length > 0 ||
          metaState.mothballedStash.length > 0;

        if (hasExistingMetaProgress) {
          const persistedSurvivors = Array.isArray(runState.bench)
            ? runState.bench.filter(function (r) {
                return r && r.entityId === d.SAVE_CONFIG.cycleReset.unmendedEntityId;
              })
            : [];
          const legacyHydrate = d.CycleReset.startLegacyCycle(
            metaState,
            persistedSurvivors,
            { storage: storage },
            d.SAVE_CONFIG
          );
          runState = legacyHydrate.runState;
          metaState = legacyHydrate.metaState;
        } else {
          const starter = d.CycleReset.startCleanSlate(
            { storage: storage, spawnStarterSquad: true },
            d.SAVE_CONFIG
          );
          runState = starter.runState;
          metaState = starter.metaState;
        }
      }
    }

    const totalEncounters =
      opts.totalEncounters !== undefined
        ? opts.totalEncounters
        : d.COMBAT_CONFIG.combat.defaultTotalEncounters;

    const persistedRun = runState.currentRun || {};
    let combatState = d.CombatStateMachine.createCombatState(
      {
        runId: persistedRun.runId || ('cycle_' + runState.cycleNumber + '_run_1'),
        encounterIndex: persistedRun.encounterIndex || 0,
        totalEncounters: totalEncounters,
      },
      d.COMBAT_CONFIG
    );

    if (Number.isInteger(persistedRun.turnNumber) && persistedRun.turnNumber > 0) {
      combatState = Object.assign({}, combatState, {
        turnNumber: persistedRun.turnNumber,
      });
    }
    if (persistedRun.payout && typeof persistedRun.payout === 'object') {
      combatState = Object.assign({}, combatState, {
        payout: Object.assign({}, persistedRun.payout),
      });
    }

    const persistedMode = persistedRun.combatMode;
    const persistedStatus = persistedRun.status;
    const isTerminalPersistedStatus =
      persistedStatus === d.COMBAT_CONFIG.runStatus.COMPLETED_SUCCESS ||
      persistedStatus === d.COMBAT_CONFIG.runStatus.COMPLETED_DEFEAT ||
      persistedStatus === d.COMBAT_CONFIG.runStatus.ABORTED;

    if (persistedMode === d.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT) {
      combatState = Object.assign({}, combatState, {
        mode: d.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT,
        awaitingPlayerInput: false,
        arbitration: Object.assign({}, combatState.arbitration, {
          triggered: true,
        }),
      });
    }
    if (isTerminalPersistedStatus) {
      combatState = Object.assign({}, combatState, {
        status: persistedStatus,
        awaitingPlayerInput: false,
      });
    }

    let nextRunSeq = parseRunSequence(combatState.runId);

    let aggroState = d.ArbiterAggro.createArbiterAggroState(
      { runId: combatState.runId },
      d.COMBAT_CONFIG
    );
    if (
      persistedRun.aggroSnapshot &&
      typeof persistedRun.aggroSnapshot === 'object' &&
      (!persistedRun.aggroSnapshot.runId || persistedRun.aggroSnapshot.runId === combatState.runId)
    ) {
      const snap = persistedRun.aggroSnapshot;
      aggroState = Object.assign({}, aggroState, {
        meter: Number.isFinite(Number(snap.meter)) ? Number(snap.meter) : aggroState.meter,
        threshold: Number.isFinite(Number(snap.threshold)) && Number(snap.threshold) > 0
          ? Number(snap.threshold)
          : aggroState.threshold,
        totalAggroAccumulated: Number.isFinite(Number(snap.totalAggroAccumulated))
          ? Number(snap.totalAggroAccumulated)
          : 0,
        triggerCount: Number.isInteger(Number(snap.triggerCount)) ? Number(snap.triggerCount) : 0,
        stackedEffects: Array.isArray(snap.stackedEffects)
          ? snap.stackedEffects.map(function (eff) {
              return Object.assign({}, eff, {
                modifiers: Object.assign({}, (eff && eff.modifiers) || {}),
              });
            })
          : [],
        arbitrationUnlocked: Boolean(snap.arbitrationUnlocked),
        arbitrationTriggered: Boolean(snap.arbitrationTriggered),
        lastQuorumSnapshot:
          snap.lastQuorumSnapshot && typeof snap.lastQuorumSnapshot === 'object'
            ? Object.assign({}, snap.lastQuorumSnapshot)
            : null,
      });
    }
    if (combatState.mode === d.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT) {
      aggroState = Object.assign({}, aggroState, {
        arbitrationUnlocked: true,
        arbitrationTriggered: true,
      });
    }

    const baseSeed = opts.seed !== undefined ? opts.seed : 2026;
    // Isolated presentation RNG so Slice 5 flavor copy never perturbs Slices 1–3 simulation RNG
    const flavorRng = d.ProgressionMath.createSeededRng((Number(baseSeed) ^ 0x5f3759df) >>> 0);

    // Memoization caches for derived site/runner presentation & getState() snapshots
    let cachedSiteKey = null;
    let cachedSiteValue = null;
    const runnerPresentationCache = Object.create(null);
    let cachedSnapshotRefs = null;
    let cachedDerived = null;

    function deriveSiteForCurrentState() {
      if (!d.FlavorGenerator || !d.NAMES_DATA) {
        return null;
      }
      const isShowroom = metaState.hqStatus === d.SAVE_CONFIG.hqStatus.SHOWROOM_CLONE;
      const siteKey =
        (isShowroom ? 'showroom_' : 'dungeon_') + metaState.cycleCount + '_' + combatState.runId;
      if (siteKey === cachedSiteKey) {
        return cachedSiteValue;
      }
      const siteSeed = hashSeed(baseSeed, siteKey);
      cachedSiteKey = siteKey;
      cachedSiteValue = d.FlavorGenerator.generateSiteName(
        {
          kind: isShowroom ? 'showroom_clone' : 'dungeon',
          cycleNumber: metaState.cycleCount,
        },
        d.ProgressionMath.createSeededRng(siteSeed),
        d.NAMES_DATA
      );
      return cachedSiteValue;
    }

    function deriveRunnerPresentation(runner) {
      if (!d.FlavorGenerator || !d.NAMES_DATA || !runner) {
        return null;
      }
      const cacheKey =
        (runner.id || '') +
        '|' +
        (runner.name || '') +
        '|' +
        (runner.entityId || '') +
        '|' +
        (runner.archetypeId || '');
      if (Object.prototype.hasOwnProperty.call(runnerPresentationCache, cacheKey)) {
        return runnerPresentationCache[cacheKey];
      }
      const rSeed = hashSeed(baseSeed, runner.id || (runner.entityId + '_' + runner.archetypeId));
      const pres = d.FlavorGenerator.getRunnerPresentation(
        runner,
        d.ProgressionMath.createSeededRng(rSeed),
        d.NAMES_DATA
      );
      runnerPresentationCache[cacheKey] = pres;
      return pres;
    }

    function buildStrainCalloutEvent(speakerEntityId, strainKey) {
      if (!d.FlavorGenerator || !d.NAMES_DATA) {
        return null;
      }
      const callout = d.FlavorGenerator.generateStrainCallout(
        { speakerEntityId: speakerEntityId, strainKey: strainKey },
        flavorRng,
        d.NAMES_DATA
      );
      lastCallout = callout;
      return {
        type: 'STRAIN_CALLOUT',
        strainKey: callout.strainKey,
        strainTerm: callout.strainTerm,
        speakerEntityId: callout.speakerEntityId,
        glyph: callout.glyph,
        line: callout.line,
      };
    }

    let pendingSurvivors = [];
    let eventLog = [];
    let lastStatusMessage = 'Ready.';
    let lastCallout = null;
    let arbitratedPlan =
      persistedRun.arbitratedPlan &&
      typeof persistedRun.arbitratedPlan === 'object' &&
      persistedRun.arbitratedPlan.runId === combatState.runId &&
      Array.isArray(persistedRun.arbitratedPlan.params)
        ? {
            runId: persistedRun.arbitratedPlan.runId,
            startEncounterIndex: Number(persistedRun.arbitratedPlan.startEncounterIndex) || 0,
            params: persistedRun.arbitratedPlan.params.slice(),
          }
        : null;
    let turnRunActiveXp = 0;
    let turnRunBenchXp = 0;
    const listeners = [];

    function buildAggroSnapshot() {
      return {
        runId: aggroState.runId,
        meter: aggroState.meter,
        threshold: aggroState.threshold,
        totalAggroAccumulated: aggroState.totalAggroAccumulated,
        triggerCount: aggroState.triggerCount,
        stackedEffects: Array.isArray(aggroState.stackedEffects)
          ? aggroState.stackedEffects.map(function (eff) {
              return Object.assign({}, eff, {
                modifiers: Object.assign({}, (eff && eff.modifiers) || {}),
              });
            })
          : [],
        arbitrationUnlocked: Boolean(aggroState.arbitrationUnlocked),
        arbitrationTriggered: Boolean(aggroState.arbitrationTriggered),
        lastQuorumSnapshot: aggroState.lastQuorumSnapshot
          ? Object.assign({}, aggroState.lastQuorumSnapshot)
          : null,
      };
    }

    function syncRunSnapshotFromCombat() {
      runState = Object.assign({}, runState, {
        currentRun: {
          runId: combatState.runId,
          floor: (runState.currentRun && runState.currentRun.floor) || 1,
          encounterIndex: combatState.encounterIndex,
          turnNumber: combatState.turnNumber,
          combatMode: combatState.mode,
          status: combatState.status,
          aggroSnapshot: buildAggroSnapshot(),
          arbitratedPlan: arbitratedPlan
            ? {
                runId: arbitratedPlan.runId,
                startEncounterIndex: arbitratedPlan.startEncounterIndex,
                params: arbitratedPlan.params.slice(),
              }
            : null,
          payout: combatState.payout ? Object.assign({}, combatState.payout) : null,
        },
      });
    }

    function appendEvents(newEvents) {
      if (!Array.isArray(newEvents) || newEvents.length === 0) {
        return;
      }
      for (let i = 0; i < newEvents.length; i += 1) {
        eventLog.push(formatEventSummary(newEvents[i]));
      }
      if (eventLog.length > MAX_LOG_ENTRIES) {
        eventLog = eventLog.slice(eventLog.length - MAX_LOG_ENTRIES);
      }
    }

    function getState() {
      const activeSquad = runState.activeSquad || [];
      if (
        !cachedSnapshotRefs ||
        cachedSnapshotRefs.activeSquad !== activeSquad ||
        cachedSnapshotRefs.metaState !== metaState ||
        cachedSnapshotRefs.combatState !== combatState ||
        cachedSnapshotRefs.aggroState !== aggroState
      ) {
        const quorum = d.ArbiterAggro.evaluateSquadQuorum(activeSquad, d.COMBAT_CONFIG);
        const effectsSummary = d.ArbiterAggro.getActiveGlobalEffectSummary(aggroState);
        const site = deriveSiteForCurrentState();
        const runnerPresentations = {};
        for (let i = 0; i < activeSquad.length; i += 1) {
          const r = activeSquad[i];
          if (r && r.id) {
            runnerPresentations[r.id] = deriveRunnerPresentation(r);
          }
        }
        const hqMeterFull = d.CycleReset.isHqMeterFull(metaState, d.SAVE_CONFIG);
        cachedSnapshotRefs = {
          activeSquad: activeSquad,
          metaState: metaState,
          combatState: combatState,
          aggroState: aggroState,
        };
        cachedDerived = {
          quorum: quorum,
          effectsSummary: effectsSummary,
          site: site,
          runnerPresentations: runnerPresentations,
          hqMeterFull: hqMeterFull,
        };
      }

      return {
        runState: runState,
        metaState: metaState,
        combatState: combatState,
        aggroState: aggroState,
        quorum: cachedDerived.quorum,
        effectsSummary: cachedDerived.effectsSummary,
        pendingSurvivors: cloneArray(pendingSurvivors),
        hqMeterFull: cachedDerived.hqMeterFull,
        eventLog: cloneArray(eventLog),
        lastStatusMessage: lastStatusMessage,
        presentation: {
          site: cachedDerived.site,
          lastCallout: lastCallout,
          runnerPresentations: cachedDerived.runnerPresentations,
        },
      };
    }

    function notify(changeType, events) {
      appendEvents(events);
      const snapshot = getState();
      const payload = {
        changeType: changeType,
        events: cloneArray(events),
        state: snapshot,
      };
      for (let i = 0; i < listeners.length; i += 1) {
        listeners[i](payload);
      }
      return payload;
    }

    function subscribe(listener) {
      if (typeof listener !== 'function') {
        throw new TypeError('subscribe requires a listener function.');
      }
      listeners.push(listener);
      return function unsubscribe() {
        const idx = listeners.indexOf(listener);
        if (idx >= 0) {
          listeners.splice(idx, 1);
        }
      };
    }

    function applyFlatXpAndLevels(runner, xpGain) {
      if (!runner || xpGain <= 0) {
        return runner;
      }
      let updated = Object.assign({}, runner, {
        xp: (runner.xp || 0) + xpGain,
      });

      while (
        updated.level < d.PROGRESSION_CONFIG.levels.maxLevel &&
        updated.xp >= d.ProgressionMath.xpToNextLevel(updated.level, d.PROGRESSION_CONFIG)
      ) {
        const needed = d.ProgressionMath.xpToNextLevel(updated.level, d.PROGRESSION_CONFIG);
        updated = Object.assign({}, updated, { xp: updated.xp - needed });
        const lvRes = d.ProgressionMath.applyLevelUp(
          updated,
          updated.archetypeId,
          updated.entityId,
          rng,
          d.PROGRESSION_CONFIG
        );
        // Preserve Slice 2/3 runtime fields attached to the runner
        updated = Object.assign({}, updated, lvRes.runner, {
          xp: updated.xp,
        });
      }
      return updated;
    }

    function getCurrentAuditMod() {
      const summary = d.ArbiterAggro.getActiveGlobalEffectSummary(aggroState);
      const bonus =
        (summary && summary.combinedModifiers && Number(summary.combinedModifiers.auditXpBonus)) ||
        0;
      const defaultMod =
        (d.PROGRESSION_CONFIG &&
          d.PROGRESSION_CONFIG.encounterXp &&
          d.PROGRESSION_CONFIG.encounterXp.defaultAuditMod) ||
        1.0;
      return Math.round((defaultMod + bonus) * 1e6) / 1e6;
    }

    function awardEncounterXpToRoster(enemyLevel, enemyType, questTier, payoutMultiplier, explicitAuditMod) {
      const level = enemyLevel || 1;
      const type = enemyType || 'standard';
      const tier = questTier || 1;
      const mult = payoutMultiplier !== undefined ? Number(payoutMultiplier) : 1.0;
      const auditMod = explicitAuditMod !== undefined ? Number(explicitAuditMod) : getCurrentAuditMod();
      let leadActiveAwarded = 0;
      let leadBenchAwarded = 0;

      function applyEncounterToRunner(runner, isBenched, idx) {
        const reward = d.ProgressionMath.calculateEncounterXp(
          {
            enemyLevel: level,
            runnerLevel: runner.level,
            enemyType: type,
            questTier: tier,
            auditMod: auditMod,
            isBenched: isBenched,
          },
          d.PROGRESSION_CONFIG
        );
        const awarded = Math.round(reward.xp * mult);
        if (!isBenched && idx === 0) {
          leadActiveAwarded = awarded;
          leadBenchAwarded = Math.round(reward.benchXp * mult);
        }
        return applyFlatXpAndLevels(runner, awarded);
      }

      runState = Object.assign({}, runState, {
        activeSquad: (runState.activeSquad || []).map(function (r, idx) {
          return applyEncounterToRunner(r, false, idx);
        }),
        bench: (runState.bench || []).map(function (r, idx) {
          return applyEncounterToRunner(r, true, idx);
        }),
      });
      return { activeXp: leadActiveAwarded, benchXp: leadBenchAwarded };
    }

    function applyRawXpToRoster(activeXp, benchXp) {
      const actGain = Math.max(0, Math.round(Number(activeXp) || 0));
      const benGain = Math.max(0, Math.round(Number(benchXp) || 0));
      if (actGain === 0 && benGain === 0) {
        return;
      }
      runState = Object.assign({}, runState, {
        activeSquad: (runState.activeSquad || []).map(function (r) {
          return applyFlatXpAndLevels(r, actGain);
        }),
        bench: (runState.bench || []).map(function (r) {
          return applyFlatXpAndLevels(r, benGain);
        }),
      });
    }

    function buildEncounterXpParamsRange(fromIndex, toIndex) {
      const leadLevel =
        runState.activeSquad && runState.activeSquad.length > 0
          ? Math.max(1, Math.round(runState.activeSquad[0].level || 1))
          : 1;
      const questTier = Math.max(1, (runState.currentRun && runState.currentRun.floor) || 1);
      const auditMod = getCurrentAuditMod();
      const count = Math.max(0, toIndex - fromIndex);
      const params = [];
      for (let i = 0; i < count; i += 1) {
        const encNumber = fromIndex + i + 1;
        params.push({
          enemyLevel: leadLevel,
          runnerLevel: leadLevel,
          enemyType: encNumber >= combatState.totalEncounters ? 'runBoss' : 'standard',
          questTier: questTier,
          auditMod: auditMod,
        });
      }
      return params;
    }

    function ensureArbitratedPlan() {
      if (!arbitratedPlan || arbitratedPlan.runId !== combatState.runId) {
        arbitratedPlan = {
          runId: combatState.runId,
          startEncounterIndex: combatState.encounterIndex,
          params: buildEncounterXpParamsRange(
            combatState.encounterIndex,
            combatState.totalEncounters
          ),
        };
      }
      return arbitratedPlan;
    }

    /**
     * Dispatches a player turn action strictly gated by CombatStateMachine (TURN_BASED).
     * Also updates ArbiterAggro and transitions to ARBITRATED_AUTOPILOT if 4/4 Arbitration triggers.
     */
    function dispatchTurnAction(action) {
      const act = action || {};
      const actor =
        act.actorId ||
        (runState.activeSquad && runState.activeSquad[0] && runState.activeSquad[0].id) ||
        'squad_lead';
      const actionType = act.type || 'ATTACK';
      const completesEncounter = Boolean(
        act.completesEncounter || actionType === 'ADVANCE_ENCOUNTER'
      );

      const actionRes = d.CombatStateMachine.submitPlayerAction(
        combatState,
        {
          actorId: actor,
          type: actionType,
          completesEncounter: completesEncounter,
        },
        d.COMBAT_CONFIG
      );

      combatState = actionRes.state;
      const emitted = cloneArray(actionRes.events);

      if (!actionRes.ok) {
        lastStatusMessage = 'Input blocked: ' + actionRes.reason;
        syncRunSnapshotFromCombat();
        notify('TURN_ACTION_REJECTED', emitted);
        return { ok: false, reason: actionRes.reason, state: getState(), events: emitted };
      }

      // Accumulate Arbiter aggro using explicit seeded RNG
      const aggroRes = d.ArbiterAggro.accumulateArbiterAggro(
        aggroState,
        runState.activeSquad || [],
        {
          baseGain: act.baseGain,
          turnNumber: combatState.turnNumber,
        },
        rng,
        d.COMBAT_CONFIG
      );
      aggroState = aggroRes.state;
      for (let i = 0; i < aggroRes.events.length; i += 1) {
        emitted.push(aggroRes.events[i]);
      }

      // Award encounter XP via Slice 1 ProgressionMath when clearing an encounter
      if (completesEncounter) {
        const avgLevel =
          runState.activeSquad && runState.activeSquad.length > 0
            ? Math.max(1, Math.round(runState.activeSquad[0].level))
            : 1;
        const awarded = awardEncounterXpToRoster(
          act.enemyLevel || avgLevel,
          act.enemyType || 'standard',
          act.questTier || ((runState.currentRun && runState.currentRun.floor) || 1),
          1.0,
          act.auditMod
        );
        turnRunActiveXp += awarded.activeXp;
        turnRunBenchXp += awarded.benchXp;
      }

      // Check run completion first so clearing the final encounter never enters phantom autopilot
      if (
        combatState.encounterIndex >= combatState.totalEncounters &&
        combatState.status === d.COMBAT_CONFIG.runStatus.ACTIVE
      ) {
        const completeRes = d.CombatStateMachine.completeTurnBasedRun(
          combatState,
          d.COMBAT_CONFIG.runStatus.COMPLETED_SUCCESS,
          {
            baseLoot: act.baseLoot || 0,
            activeXpAwarded: turnRunActiveXp,
            benchXpAwarded: turnRunBenchXp,
          },
          d.COMBAT_CONFIG
        );
        combatState = completeRes.state;
        for (let i = 0; i < completeRes.events.length; i += 1) {
          emitted.push(completeRes.events[i]);
        }
        lastStatusMessage = 'Turn-based run completed.';
      } else if (aggroRes.arbitrationTriggeredNow) {
        const transRes = d.CombatStateMachine.transitionCombatMode(
          combatState,
          d.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT,
          { aggroState: aggroState },
          d.COMBAT_CONFIG
        );
        combatState = transRes.state;
        arbitratedPlan = null;
        ensureArbitratedPlan();
        for (let i = 0; i < transRes.events.length; i += 1) {
          emitted.push(transRes.events[i]);
        }
        lastStatusMessage = 'Arbitration Active — AI Autopilot took over the remaining run.';
      } else {
        lastStatusMessage = 'Turn ' + combatState.turnNumber + ' (' + actionType + ') resolved.';
      }

      // Emit compact entity-voiced strain callout into event feed (read-only flavor)
      const speakerRunner =
        (runState.activeSquad || []).find(function (r) {
          return r && r.id === actor;
        }) ||
        (runState.activeSquad && runState.activeSquad[0]);
      const speakerEntityId = (speakerRunner && speakerRunner.entityId) || 'unmended';
      const strainHint = aggroRes.arbitrationTriggeredNow
        ? 'dry_firing'
        : aggroRes.triggered
          ? 'hammering'
          : undefined;
      const calloutEvt = buildStrainCalloutEvent(speakerEntityId, strainHint);
      if (calloutEvt) {
        emitted.push(calloutEvt);
      }

      syncRunSnapshotFromCombat();
      d.SaveStore.saveState({ runState: runState }, { storage: storage }, d.SAVE_CONFIG);
      notify('TURN_ACTION', emitted);
      return { ok: true, reason: null, state: getState(), events: emitted };
    }

    /**
     * Spends 1 pending manual attribute point on an Unmended runner via Slice 1.
     */
    function dispatchManualAllocation(runnerId, stat) {
      if (
        combatState.mode === d.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT &&
        combatState.status === d.COMBAT_CONFIG.runStatus.ACTIVE
      ) {
        lastStatusMessage = 'Allocation blocked: input_blocked_by_arbitration';
        notify('MANUAL_ALLOCATION_REJECTED', []);
        return { ok: false, reason: 'input_blocked_by_arbitration', state: getState() };
      }

      let appliedResult = null;
      let targetName = runnerId;

      function tryAllocateList(list) {
        return (list || []).map(function (r) {
          if (r.id !== runnerId || appliedResult) {
            return r;
          }
          targetName = r.name || r.id;
          const res = d.ProgressionMath.applyManualAllocation(
            r,
            stat,
            r.entityId,
            d.PROGRESSION_CONFIG
          );
          appliedResult = res;
          if (!res.applied) {
            return r;
          }
          return Object.assign({}, r, res.runner);
        });
      }

      const nextSquad = tryAllocateList(runState.activeSquad);
      const nextBench = appliedResult ? runState.bench : tryAllocateList(runState.bench);

      if (!appliedResult || !appliedResult.applied) {
        const reason = appliedResult ? appliedResult.reason : 'runner_not_found';
        lastStatusMessage = 'Allocation rejected: ' + reason;
        notify('MANUAL_ALLOCATION_REJECTED', []);
        return { ok: false, reason: reason, state: getState() };
      }

      runState = Object.assign({}, runState, {
        activeSquad: nextSquad,
        bench: nextBench,
      });
      d.SaveStore.saveState({ runState: runState }, { storage: storage }, d.SAVE_CONFIG);

      const evt = {
        type: 'MANUAL_ALLOCATION_APPLIED',
        runnerId: runnerId,
        runnerName: targetName,
        stat: stat,
        newValue: appliedResult.newValue,
      };
      lastStatusMessage = 'Allocated +1 ' + stat + ' to ' + targetName + '.';
      notify('MANUAL_ALLOCATION', [evt]);
      return { ok: true, reason: null, state: getState(), events: [evt] };
    }

    function buildDefaultArbitratedRunContext(inputContext, plan) {
      const ctx = Object.assign({}, inputContext || {});
      if (Array.isArray(ctx.remainingEncounterXpParams) || ctx.baseXp !== undefined) {
        return ctx;
      }
      ctx.remainingEncounterXpParams = (plan || ensureArbitratedPlan()).params;
      return ctx;
    }

    function awardArbitratedEncountersToRoster(inputContext, plan, prevEncounterIndex, nextEncounterIndex, payout, completed) {
      const payoutMult = d.COMBAT_CONFIG.arbitration.payoutMultiplier;
      const customParams = inputContext && Array.isArray(inputContext.remainingEncounterXpParams)
        ? inputContext.remainingEncounterXpParams
        : null;
      const hasCustomBaseXp =
        !customParams && inputContext && inputContext.baseXp !== undefined;

      if (customParams) {
        if (completed) {
          for (let i = 0; i < customParams.length; i += 1) {
            const p = customParams[i];
            awardEncounterXpToRoster(p.enemyLevel, p.enemyType, p.questTier, payoutMult, p.auditMod);
          }
        }
        return;
      }

      if (hasCustomBaseXp) {
        if (completed && payout) {
          const activeXp = payout.activeXpAwarded || 0;
          const benchXp =
            payout.benchXpAwarded > 0
              ? payout.benchXpAwarded
              : Math.round(activeXp * d.PROGRESSION_CONFIG.encounterXp.benchShare);
          applyRawXpToRoster(activeXp, benchXp);
        }
        return;
      }

      const clearedCount = Math.max(0, nextEncounterIndex - prevEncounterIndex);
      if (clearedCount === 0 || !plan || !Array.isArray(plan.params) || plan.params.length === 0) {
        return;
      }
      const offset = Math.max(0, prevEncounterIndex - plan.startEncounterIndex);
      for (let i = 0; i < clearedCount; i += 1) {
        const spec = plan.params[offset + i] || plan.params[plan.params.length - 1];
        if (spec) {
          awardEncounterXpToRoster(
            spec.enemyLevel,
            spec.enemyType,
            spec.questTier,
            payoutMult,
            spec.auditMod
          );
        }
      }
    }

    function applyArbitratedCompletionToMeta(hqDelta, emitted) {
      if (hqDelta > 0) {
        const incRes = d.CycleReset.incrementHqAssimilation(metaState, hqDelta, d.SAVE_CONFIG);
        metaState = incRes.metaState;
        for (let i = 0; i < incRes.events.length; i += 1) {
          emitted.push(incRes.events[i]);
        }
      }
      d.SaveStore.saveState(
        { runState: runState, metaState: metaState },
        { storage: storage },
        d.SAVE_CONFIG
      );
    }

    /**
     * Steps one deterministic AI encounter during ARBITRATED_AUTOPILOT.
     */
    function dispatchStepAutopilot(stepContext) {
      const prevEncounterIndex = combatState.encounterIndex;
      const plan =
        combatState.mode === d.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT &&
        combatState.status === d.COMBAT_CONFIG.runStatus.ACTIVE
          ? ensureArbitratedPlan()
          : null;
      const res = d.CombatStateMachine.stepArbitratedAutopilot(
        combatState,
        plan ? buildDefaultArbitratedRunContext(stepContext, plan) : (stepContext || {}),
        d.COMBAT_CONFIG
      );
      combatState = res.state;
      const emitted = cloneArray(res.events);

      if (!res.ok) {
        lastStatusMessage = 'Autopilot step rejected: ' + res.reason;
        notify('AUTOPILOT_REJECTED', emitted);
        return { ok: false, reason: res.reason, state: getState(), events: emitted };
      }

      awardArbitratedEncountersToRoster(
        stepContext,
        plan,
        prevEncounterIndex,
        combatState.encounterIndex,
        res.payout,
        res.completed
      );
      syncRunSnapshotFromCombat();

      if (res.completed) {
        arbitratedPlan = null;
        applyArbitratedCompletionToMeta(res.hqAssimilationDelta, emitted);
        lastStatusMessage =
          'Arbitrated run complete (Full Payout, XP +' +
          res.payout.activeXpAwarded +
          ').';
      } else {
        d.SaveStore.saveState({ runState: runState }, { storage: storage }, d.SAVE_CONFIG);
        lastStatusMessage =
          'Autopilot cleared encounter ' +
          combatState.encounterIndex +
          '/' +
          combatState.totalEncounters +
          '.';
      }

      notify('AUTOPILOT_STEP', emitted);
      return {
        ok: true,
        completed: res.completed,
        payout: res.payout,
        state: getState(),
        events: emitted,
      };
    }

    /**
     * Deterministically resolves all remaining encounters in ARBITRATED_AUTOPILOT.
     */
    function dispatchResolveArbitratedRun(runContext) {
      const prevEncounterIndex = combatState.encounterIndex;
      const plan =
        combatState.mode === d.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT &&
        combatState.status === d.COMBAT_CONFIG.runStatus.ACTIVE
          ? ensureArbitratedPlan()
          : null;
      const res = d.CombatStateMachine.resolveArbitratedRun(
        combatState,
        plan ? buildDefaultArbitratedRunContext(runContext, plan) : (runContext || {}),
        d.COMBAT_CONFIG
      );
      combatState = res.state;
      const emitted = cloneArray(res.events);

      if (!res.ok) {
        lastStatusMessage = 'Autopilot resolve rejected: ' + res.reason;
        notify('AUTOPILOT_REJECTED', emitted);
        return { ok: false, reason: res.reason, state: getState(), events: emitted };
      }

      awardArbitratedEncountersToRoster(
        runContext,
        plan,
        prevEncounterIndex,
        combatState.encounterIndex,
        res.payout,
        true
      );
      arbitratedPlan = null;
      syncRunSnapshotFromCombat();
      applyArbitratedCompletionToMeta(res.hqAssimilationDelta, emitted);
      lastStatusMessage =
        'Arbitrated run complete (Full Payout, XP +' +
        res.payout.activeXpAwarded +
        ').';

      notify('AUTOPILOT_RESOLVED', emitted);
      return {
        ok: true,
        payout: res.payout,
        hqAssimilationDelta: res.hqAssimilationDelta,
        state: getState(),
        events: emitted,
      };
    }

    /**
     * Triggers Cycle Reset via Slice 3 when HQ Assimilation meter is full.
     */
    function dispatchCycleReset(resetOptions) {
      const res = d.CycleReset.resolveCycleReset(
        runState,
        metaState,
        rng,
        resetOptions,
        d.SAVE_CONFIG
      );
      if (!res.triggered) {
        lastStatusMessage = 'Cycle Reset unavailable: ' + res.reason;
        notify('CYCLE_RESET_REJECTED', []);
        return { ok: false, reason: res.reason, state: getState() };
      }

      metaState = res.metaState;
      pendingSurvivors = cloneArray(res.survivingUnmended);
      arbitratedPlan = null;

      if (combatState.status === d.COMBAT_CONFIG.runStatus.ACTIVE) {
        combatState = Object.assign({}, combatState, {
          status: d.COMBAT_CONFIG.runStatus.ABORTED,
          awaitingPlayerInput: false,
        });
      }

      // Clear assimilated squad and mothballed stash from runState while persisting surviving Unmended
      runState = d.SaveStore.createDefaultRunState(
        {
          cycleNumber: metaState.cycleCount,
          startMode: runState.startMode,
          activeSquad: [],
          bench: cloneArray(res.survivingUnmended),
          unequippedStash: [],
          currentRun: {
            runId: combatState.runId,
            floor: (runState.currentRun && runState.currentRun.floor) || 1,
            encounterIndex: combatState.encounterIndex,
            combatMode: combatState.mode,
            status: combatState.status,
          },
        },
        d.SAVE_CONFIG
      );

      d.SaveStore.saveState(
        { runState: runState, metaState: metaState },
        { storage: storage },
        d.SAVE_CONFIG
      );
      lastStatusMessage =
        'HQ converted to Showroom Clone (' +
        res.showroomCloneRecord.cloneId +
        '). Choose Legacy Start or Clean Slate.';

      notify('CYCLE_RESET', res.events);
      return { ok: true, result: res, state: getState(), events: res.events };
    }

    /**
     * Wires Legacy Start against Slice 3 CycleReset + SaveStore.
     */
    function dispatchLegacyStart(legacyOptions) {
      const lOpts = Object.assign({ storage: storage }, legacyOptions || {});
      const survivors =
        lOpts.survivingUnmended !== undefined ? lOpts.survivingUnmended : pendingSurvivors;
      const res = d.CycleReset.startLegacyCycle(metaState, survivors, lOpts, d.SAVE_CONFIG);

      runState = res.runState;
      metaState = res.metaState;
      pendingSurvivors = [];
      arbitratedPlan = null;
      turnRunActiveXp = 0;
      turnRunBenchXp = 0;
      nextRunSeq = 1;

      combatState = d.CombatStateMachine.createCombatState(
        {
          runId: 'cycle_' + runState.cycleNumber + '_run_1',
          encounterIndex: 0,
          totalEncounters: totalEncounters,
        },
        d.COMBAT_CONFIG
      );
      aggroState = d.ArbiterAggro.createArbiterAggroState(
        { runId: combatState.runId },
        d.COMBAT_CONFIG
      );
      syncRunSnapshotFromCombat();
      d.SaveStore.saveState(
        { runState: runState, metaState: metaState },
        { storage: storage },
        d.SAVE_CONFIG
      );

      lastStatusMessage =
        'Legacy Start active: Cycle ' +
        runState.cycleNumber +
        ' (' +
        res.carriedOverCount +
        ' carried over, ' +
        res.neophytesSpawned.length +
        ' neophytes).';
      notify('LEGACY_START', res.events);
      return { ok: true, result: res, state: getState(), events: res.events };
    }

    /**
     * Wires Clean Slate against Slice 3 CycleReset + SaveStore (wiping metaState & runState).
     */
    function dispatchCleanSlate(cleanOptions) {
      const cOpts = Object.assign(
        { storage: storage, spawnStarterSquad: true },
        cleanOptions || {}
      );
      const res = d.CycleReset.startCleanSlate(cOpts, d.SAVE_CONFIG);

      runState = res.runState;
      metaState = res.metaState;
      pendingSurvivors = [];
      arbitratedPlan = null;
      turnRunActiveXp = 0;
      turnRunBenchXp = 0;
      nextRunSeq = 1;

      combatState = d.CombatStateMachine.createCombatState(
        {
          runId: 'cycle_1_run_1',
          encounterIndex: 0,
          totalEncounters: totalEncounters,
        },
        d.COMBAT_CONFIG
      );
      aggroState = d.ArbiterAggro.createArbiterAggroState(
        { runId: combatState.runId },
        d.COMBAT_CONFIG
      );
      syncRunSnapshotFromCombat();
      d.SaveStore.saveState(
        { runState: runState, metaState: metaState },
        { storage: storage },
        d.SAVE_CONFIG
      );

      lastStatusMessage = 'Clean Slate active: metaState and runState wiped to Cycle 1 defaults.';
      notify('CLEAN_SLATE', res.events);
      return { ok: true, result: res, state: getState(), events: res.events };
    }

    /**
     * Explicitly persists both runState and metaState via Slice 3 SaveStore.
     */
    function dispatchSave() {
      syncRunSnapshotFromCombat();
      const res = d.SaveStore.saveState(
        { runState: runState, metaState: metaState },
        { storage: storage },
        d.SAVE_CONFIG
      );
      const evt = { type: 'STATE_SAVED', savedKeys: res.savedKeys };
      lastStatusMessage = 'Saved runState and metaState.';
      notify('STATE_SAVED', [evt]);
      return { ok: true, savedKeys: res.savedKeys, state: getState() };
    }

    /**
     * Resets a completed combat run back to TURN_BASED for the next run in the same cycle.
     */
    function dispatchNextRun(nextRunOptions) {
      const nOpts = nextRunOptions || {};
      const candidateSeq = nextRunSeq + 1;
      const deterministicRunId =
        nOpts.runId || ('cycle_' + runState.cycleNumber + '_run_' + candidateSeq);
      const res = d.CombatStateMachine.resetForNextRun(
        combatState,
        Object.assign(
          {
            totalEncounters:
              nOpts.totalEncounters !== undefined ? nOpts.totalEncounters : totalEncounters,
          },
          nOpts,
          { runId: deterministicRunId }
        ),
        d.COMBAT_CONFIG
      );
      if (!res.ok) {
        lastStatusMessage = 'Cannot start next run: ' + res.reason;
        notify('NEXT_RUN_REJECTED', []);
        return { ok: false, reason: res.reason, state: getState() };
      }
      nextRunSeq = nOpts.runId ? parseRunSequence(nOpts.runId) : candidateSeq;
      arbitratedPlan = null;
      turnRunActiveXp = 0;
      turnRunBenchXp = 0;
      combatState = res.state;
      aggroState = d.ArbiterAggro.createArbiterAggroState(
        { runId: combatState.runId },
        d.COMBAT_CONFIG
      );
      if (nOpts.floor !== undefined) {
        runState = Object.assign({}, runState, {
          currentRun: Object.assign({}, runState.currentRun, { floor: nOpts.floor }),
        });
      }
      syncRunSnapshotFromCombat();
      d.SaveStore.saveState({ runState: runState }, { storage: storage }, d.SAVE_CONFIG);
      lastStatusMessage = 'Started next run in TURN_BASED mode.';
      notify('NEXT_RUN', res.events);
      return { ok: true, state: getState(), events: res.events };
    }

    /**
     * Controlled campaign state update hook for merged Mezzanine/8x8 Board/3-Band actions.
     * Keeps all mutations pure-cloned, synced with SaveStore, and broadcast to subscribers.
     */
    function dispatchCampaignUpdate(updater, changeType) {
      if (typeof updater !== 'function') {
        throw new TypeError('dispatchCampaignUpdate requires an updater function.');
      }
      const out = updater({
        runState: runState,
        metaState: metaState,
        combatState: combatState,
        aggroState: aggroState,
        rng: rng,
      });
      if (!out || out.ok === false) {
        if (out && out.statusMessage) {
          lastStatusMessage = out.statusMessage;
        }
        return { ok: false, reason: (out && out.reason) || 'rejected', state: getState() };
      }
      if (out.runState) {
        runState = out.runState;
      }
      if (out.metaState) {
        metaState = out.metaState;
      }
      if (out.combatState) {
        combatState = out.combatState;
      }
      if (out.aggroState) {
        aggroState = out.aggroState;
      }
      if (Array.isArray(out.pendingSurvivors)) {
        pendingSurvivors = cloneArray(out.pendingSurvivors);
      }
      if (out.statusMessage) {
        lastStatusMessage = out.statusMessage;
      }
      syncRunSnapshotFromCombat();
      d.SaveStore.saveState(
        { runState: runState, metaState: metaState },
        { storage: storage },
        d.SAVE_CONFIG
      );
      const events = Array.isArray(out.events) ? out.events : [];
      notify(changeType || 'CAMPAIGN_UPDATED', events);
      return { ok: true, result: out.result || null, state: getState(), events: events };
    }

    return {
      getState: getState,
      getRng: function () {
        return rng;
      },
      subscribe: subscribe,
      dispatchTurnAction: dispatchTurnAction,
      dispatchManualAllocation: dispatchManualAllocation,
      dispatchStepAutopilot: dispatchStepAutopilot,
      dispatchResolveArbitratedRun: dispatchResolveArbitratedRun,
      dispatchCycleReset: dispatchCycleReset,
      dispatchLegacyStart: dispatchLegacyStart,
      dispatchCleanSlate: dispatchCleanSlate,
      dispatchSave: dispatchSave,
      dispatchNextRun: dispatchNextRun,
      dispatchCampaignUpdate: dispatchCampaignUpdate,
    };
  }

  function clearChildren(node) {
    if (!node) {
      return;
    }
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function createEl(doc, tag, className, text) {
    const el = doc.createElement(tag);
    if (className) {
      el.className = className;
    }
    if (text !== undefined && text !== null) {
      el.textContent = String(text);
    }
    return el;
  }

  /**
   * Mounts the event-driven HUD controller to DOM hooks in public/index.html.
   * Subscribes to store transitions and coalesces renders via microtask (never rAF).
   *
   * @param {object} options
   * @param {Document} options.root - Document or mock DOM root implementing getElementById/createElement
   * @param {object} [options.store] - Optional pre-created createHudStore() instance
   * @param {boolean} [options.syncRender=false] - Render synchronously on state change (handy for tests)
   * @param {object} [options.deps]
   * @returns {object}
   */
  function mountHud(options) {
    const opts = options || {};
    const doc = opts.root || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new Error('mountHud requires a Document-like root with getElementById().');
    }

    const d = resolveDeps(opts.deps);
    const store = opts.store || createHudStore(opts);
    const syncRender = Boolean(opts.syncRender);

    const elements = {
      cycleMeta: doc.getElementById('hud-cycle-meta'),
      arbitrationBanner: doc.getElementById('hud-arbitration-banner'),
      liveAnnouncer: doc.getElementById('hud-live-announcer'),
      modeBadge: doc.getElementById('hud-mode-badge'),
      turnReadout: doc.getElementById('hud-turn-readout'),
      turnControls: doc.getElementById('hud-turn-controls'),
      btnAttack: doc.getElementById('btn-action-attack'),
      btnSkill: doc.getElementById('btn-action-skill'),
      btnDefend: doc.getElementById('btn-action-defend'),
      btnAdvance: doc.getElementById('btn-action-advance'),
      btnNextRun: doc.getElementById('btn-next-run'),
      autopilotControls: doc.getElementById('hud-autopilot-controls'),
      btnAutopilotStep: doc.getElementById('btn-autopilot-step'),
      btnAutopilotResolve: doc.getElementById('btn-autopilot-resolve'),
      quorumBadge: doc.getElementById('hud-quorum-badge'),
      aggroText: doc.getElementById('hud-aggro-text'),
      aggroMeter: doc.getElementById('hud-aggro-meter'),
      globalEffectsSummary: doc.getElementById('hud-global-effects-summary'),
      globalEffectsList: doc.getElementById('hud-global-effects'),
      squadList: doc.getElementById('hud-squad-list'),
      manualAlloc: doc.getElementById('hud-manual-alloc'),
      btnSave: doc.getElementById('btn-save-state'),
      btnCycleReset: doc.getElementById('btn-cycle-reset'),
      btnLegacyStart: doc.getElementById('btn-legacy-start'),
      btnCleanSlate: doc.getElementById('btn-clean-slate'),
      saveStatus: doc.getElementById('hud-save-status'),
      eventLog: doc.getElementById('hud-event-log'),
      debugOverlay: doc.getElementById('hud-debug-overlay'),
      btnToggleDebug: doc.getElementById('btn-toggle-debug'),
    };

    const turnButtons = [
      elements.btnAttack,
      elements.btnSkill,
      elements.btnDefend,
      elements.btnAdvance,
    ].filter(Boolean);

    let renderCount = 0;
    let renderScheduled = false;
    let destroyed = false;
    let lastEffectsSig = null;
    let lastSquadSig = null;
    let lastAllocSig = null;
    let lastLogSig = null;

    function collectPendingManualRunners(activeSquad, bench, unmendedId) {
      const pending = [];
      const lists = [activeSquad, bench];
      for (let l = 0; l < lists.length; l += 1) {
        const arr = lists[l];
        if (!Array.isArray(arr)) continue;
        for (let i = 0; i < arr.length; i += 1) {
          const r = arr[i];
          if (r && r.entityId === unmendedId && (r.pendingManualPoints || 0) > 0) {
            pending.push(r);
          }
        }
      }
      return pending;
    }

    function render() {
      if (destroyed) {
        return;
      }
      renderScheduled = false;
      renderCount += 1;

      const s = store.getState();
      const isTurnBased = s.combatState.mode === d.COMBAT_CONFIG.modes.TURN_BASED;
      const isAutopilot = s.combatState.mode === d.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT;
      const isRunActive = s.combatState.status === d.COMBAT_CONFIG.runStatus.ACTIVE;
      const isActiveAutopilot = isAutopilot && isRunActive;
      const canUseTurnInput = isTurnBased && isRunActive;

      // 1. Cycle, site & meta telemetry (hidden HQ Assimilation meter/threshold never leaked numerically)
      if (elements.cycleMeta) {
        const siteSegment =
          s.presentation && s.presentation.site
            ? ' · Site: ' + s.presentation.site.name + ' [' + s.presentation.site.stamp + ']'
            : '';
        elements.cycleMeta.textContent =
          'Cycle ' + s.metaState.cycleCount +
          ' · Mode: ' + s.runState.startMode +
          ' · HQ: ' + s.metaState.hqStatus +
          ' · Mothballed: ' + s.metaState.mothballedStash.length +
          siteSegment;
      }

      // 2. Arbitration Active banner & combat mode lock
      if (elements.arbitrationBanner) {
        elements.arbitrationBanner.hidden = !isAutopilot;
      }
      if (elements.modeBadge) {
        elements.modeBadge.textContent = s.combatState.mode;
        elements.modeBadge.className = isAutopilot ? 'hud-badge hud-badge--active' : 'hud-badge';
      }
      if (elements.turnReadout) {
        elements.turnReadout.textContent =
          'Turn ' + s.combatState.turnNumber +
          ' · Encounter ' + s.combatState.encounterIndex + '/' + s.combatState.totalEncounters +
          ' · ' + s.combatState.status;
      }

      for (let i = 0; i < turnButtons.length; i += 1) {
        turnButtons[i].disabled = !canUseTurnInput;
        turnButtons[i].setAttribute('aria-disabled', String(!canUseTurnInput));
      }

      if (elements.btnNextRun) {
        const canStartNext = !isRunActive && (s.runState.activeSquad || []).length > 0;
        elements.btnNextRun.disabled = !canStartNext;
        elements.btnNextRun.hidden = isRunActive;
      }

      if (elements.autopilotControls) {
        elements.autopilotControls.hidden = !isAutopilot;
      }
      if (elements.btnAutopilotStep) {
        elements.btnAutopilotStep.disabled = !isActiveAutopilot;
      }
      if (elements.btnAutopilotResolve) {
        elements.btnAutopilotResolve.disabled = !isActiveAutopilot;
      }

      // 3. Arbiter Aggro & Quorum telemetry
      if (elements.quorumBadge) {
        elements.quorumBadge.textContent = s.quorum.quorumActive
          ? 'Quorum ' + s.quorum.alignedCount + '/' + s.quorum.quorumSize + ' (2x · Arb Eligible)'
          : 'Quorum ' + s.quorum.alignedCount + '/' + s.quorum.quorumSize +
            (s.quorum.silasPresent ? ' (Silas Active)' : ' (No Silas)');
        elements.quorumBadge.className = s.quorum.quorumActive
          ? 'hud-badge hud-badge--active'
          : 'hud-badge';
      }
      if (elements.aggroText) {
        elements.aggroText.textContent =
          s.aggroState.meter + ' / ' + s.aggroState.threshold +
          ' · Triggers: ' + s.aggroState.triggerCount +
          (s.aggroState.arbitrationTriggered ? ' · ARBITRATION TRIGGERED' : '');
      }
      if (elements.aggroMeter) {
        elements.aggroMeter.max = s.aggroState.threshold;
        elements.aggroMeter.value = Math.min(s.aggroState.threshold, s.aggroState.meter);
      }

      // 4. Stacked global run modifiers
      if (elements.globalEffectsSummary) {
        if (s.effectsSummary.totalStacks === 0) {
          elements.globalEffectsSummary.textContent = 'No stacked global modifiers.';
        } else {
          const modPairs = Object.keys(s.effectsSummary.combinedModifiers).map(function (k) {
            return k + ': +' + s.effectsSummary.combinedModifiers[k];
          });
          elements.globalEffectsSummary.textContent =
            s.effectsSummary.totalStacks + ' total stacks (' + modPairs.join(', ') + ')';
        }
      }
      if (elements.globalEffectsList) {
        let effectsSig = '';
        for (let i = 0; i < s.effectsSummary.orderedEffects.length; i += 1) {
          const eff = s.effectsSummary.orderedEffects[i];
          effectsSig += eff.id + ':' + eff.stacks + '/' + eff.maxStacks + '|';
        }
        if (
          effectsSig !== lastEffectsSig ||
          (s.effectsSummary.orderedEffects.length > 0 && !elements.globalEffectsList.firstChild)
        ) {
          lastEffectsSig = effectsSig;
          clearChildren(elements.globalEffectsList);
          for (let i = 0; i < s.effectsSummary.orderedEffects.length; i += 1) {
            const eff = s.effectsSummary.orderedEffects[i];
            const li = createEl(
              doc,
              'li',
              'hud-card',
              eff.name + ' (x' + eff.stacks + '/' + eff.maxStacks + ')'
            );
            elements.globalEffectsList.appendChild(li);
          }
        }
      }

      // 5. Active squad HP/TP/LP & attribute ledgers (cached single-pass derived modifiers)
      if (elements.squadList) {
        const squad = s.runState.activeSquad || [];
        const presentations =
          (s.presentation && s.presentation.runnerPresentations) || {};
        const derivedBySlot = new Array(squad.length);
        let squadSig = '';
        for (let i = 0; i < squad.length; i += 1) {
          const r = squad[i];
          const mods = d.ArbiterAggro.getDerivedCombatModifiers(r, d.COMBAT_CONFIG);
          derivedBySlot[i] = mods;
          const pres = r.id ? presentations[r.id] : null;
          const attrs = r.attributes || {};
          squadSig +=
            (r.id || i) + ':' +
            (pres ? pres.displayName : (r.name || r.id)) + ':' +
            mods.publicStanceLabel + ':' +
            r.level + ':' + r.maxHp + ':' + r.maxTp + ':' + (r.lp || 0) + ':' +
            (r.pendingManualPoints || 0) + ':' +
            (attrs.STR || 0) + ',' + (attrs.DEF || 0) + ',' +
            (attrs.AGI || 0) + ',' + (attrs.DEX || 0) + ',' + (attrs.INT || 0) + '|';
        }

        if (squadSig !== lastSquadSig || !elements.squadList.firstChild) {
          lastSquadSig = squadSig;
          clearChildren(elements.squadList);
          if (squad.length === 0) {
            elements.squadList.appendChild(createEl(doc, 'li', 'hud-muted', 'No active squad.'));
          } else {
            for (let i = 0; i < squad.length; i += 1) {
              const r = squad[i];
              const mods = derivedBySlot[i];
              const pres = r.id ? presentations[r.id] : null;
              const labelName = pres ? pres.displayName : (r.name || r.id);
              const classSuffix = pres && pres.classLabel ? ' [' + pres.classLabel + ']' : '';
              const stampPrefix = pres && pres.primaryStamp ? '[' + pres.primaryStamp + '] ' : '';
              const li = createEl(doc, 'li', 'hud-card');
              const header = createEl(doc, 'div', 'hud-card-header');
              header.appendChild(
                createEl(doc, 'span', '', stampPrefix + labelName + classSuffix + ' · Lv ' + r.level)
              );
              header.appendChild(
                createEl(doc, 'span', 'hud-badge', 'Stance: ' + mods.publicStanceLabel)
              );
              li.appendChild(header);

              const attrs = r.attributes || {};
              const line1 = createEl(
                doc,
                'div',
                '',
                'HP ' + r.maxHp + ' · TP ' + r.maxTp + ' · LP ' + (r.lp || 0) +
                (r.pendingManualPoints > 0 ? ' · Manual Pts: ' + r.pendingManualPoints : '')
              );
              const line2 = createEl(
                doc,
                'div',
                'hud-muted',
                'STR ' + (attrs.STR || 0) +
                ' DEF ' + (attrs.DEF || 0) +
                ' AGI ' + (attrs.AGI || 0) +
                ' DEX ' + (attrs.DEX || 0) +
                ' INT ' + (attrs.INT || 0)
              );
              li.appendChild(line1);
              li.appendChild(line2);
              elements.squadList.appendChild(li);
            }
          }
        }
      }

      // 6. Pending Unmended manual attribute-tick allocation prompts
      if (elements.manualAlloc) {
        const pendingRunners = collectPendingManualRunners(
          s.runState.activeSquad,
          s.runState.bench,
          d.SAVE_CONFIG.cycleReset.unmendedEntityId
        );
        let allocSig = isActiveAutopilot ? 'auto|' : 'turn|';
        for (let i = 0; i < pendingRunners.length; i += 1) {
          const pr = pendingRunners[i];
          const pa = pr.attributes || {};
          allocSig +=
            (pr.id || i) + ':' + (pr.name || '') + ':' + pr.pendingManualPoints + ':' +
            (pa.STR || 0) + ',' + (pa.DEF || 0) + ',' + (pa.AGI || 0) + ',' +
            (pa.DEX || 0) + ',' + (pa.INT || 0) + '|';
        }

        if (allocSig !== lastAllocSig || !elements.manualAlloc.firstChild) {
          lastAllocSig = allocSig;
          clearChildren(elements.manualAlloc);

          if (pendingRunners.length === 0) {
            elements.manualAlloc.appendChild(
              createEl(doc, 'p', 'hud-muted', 'No pending Unmended manual attribute points.')
            );
          } else {
            for (let i = 0; i < pendingRunners.length; i += 1) {
              const runner = pendingRunners[i];
              const card = createEl(doc, 'div', 'hud-card');
              card.appendChild(
                createEl(
                  doc,
                  'div',
                  'hud-card-header',
                  (runner.name || runner.id) + ' — ' + runner.pendingManualPoints + ' pt(s) pending'
                )
              );
              const btnRow = createEl(doc, 'div', 'hud-button-row');
              const entityMod = d.PROGRESSION_CONFIG.entities[runner.entityId];
              for (let a = 0; a < d.PROGRESSION_CONFIG.attributes.length; a += 1) {
                const stat = d.PROGRESSION_CONFIG.attributes[a];
                const cap = d.ProgressionMath.getStatCap(stat, entityMod, d.PROGRESSION_CONFIG);
                const cur = (runner.attributes && runner.attributes[stat]) || 0;
                const atCap = cur >= cap;
                const btn = createEl(
                  doc,
                  'button',
                  'hud-btn',
                  '+' + stat + (atCap ? ' (CAP)' : '')
                );
                btn.type = 'button';
                btn.disabled = atCap || isActiveAutopilot;
                btn.setAttribute('data-alloc-runner', runner.id);
                btn.setAttribute('data-alloc-stat', stat);
                btn.setAttribute('aria-label', 'Allocate 1 ' + stat + ' to ' + (runner.name || runner.id));
                btnRow.appendChild(btn);
              }
              card.appendChild(btnRow);
              elements.manualAlloc.appendChild(card);
            }
          }
        }
      }

      // 7. Save / Cycle controls
      if (elements.btnCycleReset) {
        elements.btnCycleReset.disabled = !s.hqMeterFull;
      }
      if (elements.btnLegacyStart) {
        const hasLegacyEligibility =
          (s.runState.activeSquad || []).length === 0 ||
          s.pendingSurvivors.length > 0 ||
          s.metaState.cycleCount > 1 ||
          s.metaState.hqStatus === d.SAVE_CONFIG.hqStatus.SHOWROOM_CLONE ||
          s.metaState.mothballedStash.length > 0 ||
          s.metaState.assimilatedEnemyTemplates.length > 0;
        elements.btnLegacyStart.disabled = !hasLegacyEligibility;
      }
      if (elements.saveStatus) {
        elements.saveStatus.textContent = s.lastStatusMessage;
      }
      if (elements.liveAnnouncer) {
        elements.liveAnnouncer.textContent = s.lastStatusMessage;
      }

      // 8. Compact event log (in-place node reuse — 0 allocations at steady-state 20 lines)
      if (elements.eventLog) {
        const logSig = s.eventLog.join('\n');
        if (
          logSig !== lastLogSig ||
          (s.eventLog.length > 0 && !elements.eventLog.firstChild)
        ) {
          lastLogSig = logSig;
          const existingChildren = elements.eventLog.children;
          if (existingChildren && typeof existingChildren.length === 'number') {
            while (existingChildren.length > s.eventLog.length) {
              elements.eventLog.removeChild(existingChildren[existingChildren.length - 1]);
            }
            for (let i = 0; i < s.eventLog.length; i += 1) {
              if (i < existingChildren.length) {
                if (existingChildren[i].textContent !== s.eventLog[i]) {
                  existingChildren[i].textContent = s.eventLog[i];
                }
              } else {
                elements.eventLog.appendChild(createEl(doc, 'li', '', s.eventLog[i]));
              }
            }
          } else {
            clearChildren(elements.eventLog);
            for (let i = 0; i < s.eventLog.length; i += 1) {
              elements.eventLog.appendChild(createEl(doc, 'li', '', s.eventLog[i]));
            }
          }
        }
      }
    }

    function scheduleRender() {
      if (destroyed) {
        return;
      }
      if (syncRender) {
        render();
        return;
      }
      if (renderScheduled) {
        return;
      }
      renderScheduled = true;
      Promise.resolve().then(function () {
        if (!destroyed && renderScheduled) {
          render();
        }
      });
    }

    // Event listeners strictly dispatch to store (zero simulation math inside DOM listeners)
    const boundHandlers = [];
    function bindEvent(el, type, handler) {
      if (!el || typeof el.addEventListener !== 'function') {
        return;
      }
      el.addEventListener(type, handler);
      boundHandlers.push({ el: el, type: type, handler: handler });
    }
    function bindClick(el, handler) {
      bindEvent(el, 'click', handler);
    }

    function toggleDebugOverlay() {
      if (!elements.debugOverlay) {
        return false;
      }
      elements.debugOverlay.hidden = !elements.debugOverlay.hidden;
      if (elements.btnToggleDebug) {
        elements.btnToggleDebug.setAttribute(
          'aria-expanded',
          String(!elements.debugOverlay.hidden)
        );
      }
      return !elements.debugOverlay.hidden;
    }

    for (let i = 0; i < turnButtons.length; i += 1) {
      (function (btn) {
        bindClick(btn, function () {
          const actionType = btn.getAttribute('data-action-type') || 'ATTACK';
          store.dispatchTurnAction({ type: actionType });
        });
      })(turnButtons[i]);
    }

    bindClick(elements.btnNextRun, function () {
      store.dispatchNextRun({});
    });
    bindClick(elements.btnAutopilotStep, function () {
      store.dispatchStepAutopilot({});
    });
    bindClick(elements.btnAutopilotResolve, function () {
      store.dispatchResolveArbitratedRun({});
    });
    bindClick(elements.btnSave, function () {
      store.dispatchSave();
    });
    bindClick(elements.btnCycleReset, function () {
      store.dispatchCycleReset({});
    });
    bindClick(elements.btnLegacyStart, function () {
      store.dispatchLegacyStart({});
    });
    bindClick(elements.btnCleanSlate, function () {
      store.dispatchCleanSlate({});
    });
    bindClick(elements.btnToggleDebug, function () {
      toggleDebugOverlay();
    });

    // F3 key toggles separate Debug Telemetry Overlay (UI-RULES Section 4)
    const keyTarget =
      typeof doc.addEventListener === 'function'
        ? doc
        : typeof globalThis !== 'undefined' && typeof globalThis.addEventListener === 'function'
          ? globalThis
          : null;
    if (keyTarget && elements.debugOverlay) {
      bindEvent(keyTarget, 'keydown', function (e) {
        if (e && (e.key === 'F3' || e.code === 'F3')) {
          if (typeof e.preventDefault === 'function') {
            e.preventDefault();
          }
          toggleDebugOverlay();
        }
      });
    }

    // Event delegation for dynamically rendered Unmended manual allocation buttons
    bindClick(elements.manualAlloc, function (event) {
      const target = event && event.target;
      if (!target || typeof target.getAttribute !== 'function') {
        return;
      }
      const runnerId = target.getAttribute('data-alloc-runner');
      const stat = target.getAttribute('data-alloc-stat');
      if (runnerId && stat) {
        store.dispatchManualAllocation(runnerId, stat);
      }
    });

    const unsubscribe = store.subscribe(function () {
      scheduleRender();
    });

    // Initial render
    render();

    function destroy() {
      destroyed = true;
      unsubscribe();
      for (let i = 0; i < boundHandlers.length; i += 1) {
        const b = boundHandlers[i];
        if (b.el && typeof b.el.removeEventListener === 'function') {
          b.el.removeEventListener(b.type, b.handler);
        }
      }
      boundHandlers.length = 0;
    }

    return {
      store: store,
      elements: elements,
      render: render,
      toggleDebugOverlay: toggleDebugOverlay,
      getRenderCount: function () {
        return renderCount;
      },
      destroy: destroy,
    };
  }

  return {
    createHudStore: createHudStore,
    mountHud: mountHud,
  };
});
