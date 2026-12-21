/**
 * SAVE_CONFIG — Centralized Persistence Keys, Schema Version & Cycle Reset Constants
 *
 * Reads shared invariants from PROGRESSION_CONFIG and COMBAT_CONFIG when loaded
 * without modifying Slice 1 or Slice 2 files. Zero-build compatible (browser
 * <script> tags and Node CommonJS).
 */
(function (root, factory) {
  let progressionConfig = null;
  let combatConfig = null;

  if (typeof module !== 'undefined' && module.exports) {
    progressionConfig = require('./progressionConfig').PROGRESSION_CONFIG;
    combatConfig = require('./combatConfig').COMBAT_CONFIG;
  } else if (root) {
    progressionConfig =
      root.PROGRESSION_CONFIG ||
      (root.Variance && root.Variance.PROGRESSION_CONFIG) ||
      null;
    combatConfig =
      root.COMBAT_CONFIG ||
      (root.Variance && root.Variance.COMBAT_CONFIG) ||
      null;
  }

  const exported = factory(progressionConfig, combatConfig);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.SAVE_CONFIG = exported.SAVE_CONFIG;
    root.Variance = root.Variance || {};
    root.Variance.SAVE_CONFIG = exported.SAVE_CONFIG;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PROGRESSION_CONFIG, COMBAT_CONFIG) {
  'use strict';

  function deepFreeze(obj) {
    if (obj === null || typeof obj !== 'object') {
      return obj;
    }
    Object.keys(obj).forEach(function (key) {
      deepFreeze(obj[key]);
    });
    return Object.freeze(obj);
  }

  const progInvariants = (PROGRESSION_CONFIG && PROGRESSION_CONFIG.invariants) || {};
  const combatArb = (COMBAT_CONFIG && COMBAT_CONFIG.arbitration) || {};
  const combatModes = (COMBAT_CONFIG && COMBAT_CONFIG.modes) || {};
  const combatSquad = (COMBAT_CONFIG && COMBAT_CONFIG.squad) || {};

  const SAVE_CONFIG = deepFreeze({
    schemaVersion: 1,

    // Strictly separate localStorage keys so Legacy Start and Clean Slate stay isolated
    storageKeys: {
      runState: 'variance_v2.runState',
      metaState: 'variance_v2.metaState',
    },

    startModes: {
      CLEAN_SLATE: 'CLEAN_SLATE',
      LEGACY_START: 'LEGACY_START',
    },

    hqStatus: {
      STANDARD: 'STANDARD_HQ',
      SHOWROOM_CLONE: 'SHOWROOM_CLONE',
    },

    hqAssimilation: {
      meterMin: 0,
      meterThreshold:
        progInvariants.arbitration && progInvariants.arbitration.hqMeterThreshold !== undefined
          ? progInvariants.arbitration.hqMeterThreshold
          : 5,
      incrementPerArbitration:
        combatArb.hqMeterIncrement !== undefined
          ? combatArb.hqMeterIncrement
          : progInvariants.arbitration && progInvariants.arbitration.hqMeterIncrement !== undefined
            ? progInvariants.arbitration.hqMeterIncrement
            : 1,
    },

    cycleReset: {
      // 25% Unmended bench survival chance from RESTART_INVARIANTS.md / PROGRESSION_CONFIG
      unmendedBenchSurvivalChance:
        progInvariants.unmendedBenchSurvivalChance !== undefined
          ? progInvariants.unmendedBenchSurvivalChance
          : 0.25,
      unmendedEntityId: combatSquad.unmendedEntityId || 'unmended',
      defaultCombatMode: combatModes.TURN_BASED || 'TURN_BASED',
      maxActiveSquadSize: combatSquad.maxSize || 4,
      assimilatedFaction: 'HOUSE_ARBITER',
      gearMothballStatus: 'MOTHBALLED_DEPRECATED',
      assimilatedTemplatePrefix: 'assimilated',
      showroomClonePrefix: 'showroom_cycle',
      neophyteFallback: {
        minStartingSquadSize: 4,
        namePrefix: 'Neophyte',
        archetypeRotation: ['tank_bruiser', 'close_agile', 'mid_firearm', 'long_range'],
      },
    },
  });

  return { SAVE_CONFIG: SAVE_CONFIG };
});
