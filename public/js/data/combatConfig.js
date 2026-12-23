/**
 * COMBAT_CONFIG — Centralized Thresholds, Multipliers & Constants for Slice 2
 *
 * Covers Turn-Based / Arbitrated Autopilot combat modes, Arbiter Aggro & 4/4
 * Heraldic quorum scaling, stacked global run status effects, and derived
 * hidden/revealed stance modifiers (never mutating historical runner ledgers).
 *
 * Reads shared invariants from PROGRESSION_CONFIG when available without
 * modifying Slice 1 files. Zero-build compatible (browser <script> & Node CJS).
 */
(function (root, factory) {
  let progressionConfig = null;
  if (typeof module !== 'undefined' && module.exports) {
    progressionConfig = require('./progressionConfig').PROGRESSION_CONFIG;
  } else if (root && root.PROGRESSION_CONFIG) {
    progressionConfig = root.PROGRESSION_CONFIG;
  } else if (root && root.Variance && root.Variance.PROGRESSION_CONFIG) {
    progressionConfig = root.Variance.PROGRESSION_CONFIG;
  }

  const exported = factory(progressionConfig);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.COMBAT_CONFIG = exported.COMBAT_CONFIG;
    root.Variance = root.Variance || {};
    root.Variance.COMBAT_CONFIG = exported.COMBAT_CONFIG;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PROGRESSION_CONFIG) {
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

  const sharedInvariants = (PROGRESSION_CONFIG && PROGRESSION_CONFIG.invariants) || {};
  const sharedArbitration = sharedInvariants.arbitration || {};
  const sharedUnmendedStance =
    (sharedInvariants.stanceModifiers && sharedInvariants.stanceModifiers.unmended) || {};

  const COMBAT_CONFIG = deepFreeze({
    modes: {
      TURN_BASED: 'TURN_BASED',
      ARBITRATED_AUTOPILOT: 'ARBITRATED_AUTOPILOT',
    },

    runStatus: {
      ACTIVE: 'ACTIVE',
      COMPLETED_SUCCESS: 'COMPLETED_SUCCESS',
      COMPLETED_DEFEAT: 'COMPLETED_DEFEAT',
      ABORTED: 'ABORTED',
    },

    combat: {
      defaultTotalEncounters: 12,
      minEncounters: 1,
      autopilotEncountersPerStep: 1,
      allowMidRunExitFromAutopilot: false,
      maxEventHistory: 128,
    },

    arbitration: {
      // Sourced from PROGRESSION_CONFIG.invariants.arbitration when loaded
      hqMeterIncrement:
        sharedArbitration.hqMeterIncrement !== undefined
          ? sharedArbitration.hqMeterIncrement
          : 1,
      payoutMultiplier:
        sharedArbitration.payoutMultiplier !== undefined
          ? sharedArbitration.payoutMultiplier
          : 1.0,
      requiresFullQuorum: true,
    },

    squad: {
      maxSize: 4,
      quorumSize:
        sharedArbitration.quorumSize !== undefined
          ? sharedArbitration.quorumSize
          : 4,
      silasEntityId: 'silas',
      unmendedEntityId: 'unmended',
      heraldicStanceId: 'heraldic',
      unmendedStanceId: 'unmended',
      neutralStanceId: 'neutral',
      hiddenStancePublicLabel: 'HIDDEN',
    },

    aggro: {
      minMeter: 0,
      maxEventHistory: 128,
      triggerThreshold:
        sharedArbitration.aggroTriggerThreshold !== undefined
          ? sharedArbitration.aggroTriggerThreshold
          : 100,
      // Base aggro added per qualifying action when Silas is present (1 aligned member)
      baseGainPerAction: 10,
      // Linear multiplier per stance-aligned active squadmate
      perAlignedMemberMultiplier: 1.0,
      // 4/4 Heraldic quorum doubles aggro accumulation rate
      quorumRateMultiplier:
        sharedArbitration.quorumRateMultiplier !== undefined
          ? sharedArbitration.quorumRateMultiplier
          : 2.0,
      // Optional seeded variance on aggro roll (0 = exact linear scaling)
      gainVarianceRatio: 0.0,
      // Hard reset to minMeter on trigger so a single spike never multi-chains unexpectedly
      preserveOverflowOnReset: false,
      // Number of aggro triggers required while at 4/4 quorum to unlock the final Arbitration trigger
      arbitrationTriggerCount:
        sharedArbitration.arbitrationTriggerCount !== undefined
          ? sharedArbitration.arbitrationTriggerCount
          : 3,
      // Duplicate effect policy: 'stack_up_to_cap' | 'unique_only'
      duplicateEffectPolicy: 'stack_up_to_cap',
      // Global run status effects drawn via seeded RNG whenever the meter triggers
      globalStatusEffects: [
        {
          id: 'SIGNAL_AUDIT_STATIC',
          name: 'Signal Audit Static',
          weight: 30,
          maxStacks: 3,
          modifiers: { enemyAccuracyBonus: 0.05, tpCostMultiplierDelta: 0.10 },
        },
        {
          id: 'SHOWROOM_SCRUTINY',
          name: 'Showroom Scrutiny',
          weight: 30,
          maxStacks: 3,
          modifiers: { enemyDamageBonus: 0.08, auditXpBonus: 0.05 },
        },
        {
          id: 'PROTOCOL_DRAG',
          name: 'Protocol Drag',
          weight: 20,
          maxStacks: 2,
          modifiers: { squadInitiativePenalty: 0.06, enemyDefenseBonus: 0.05 },
        },
        {
          id: 'HERALDIC_RESONANCE',
          name: 'Heraldic Resonance',
          weight: 20,
          maxStacks: 2,
          modifiers: { critVarianceDelta: 0.05, aggroLeakBonus: 0.05 },
        },
      ],
    },

    // Derived combat modifiers only — NEVER retroactively mutate historical HP/TP/Attribute ledgers.
    // Unmended and Silas start with hidden stances and active baseline math until milestone reveal.
    stanceModifiers: {
      unmended: {
        stanceId: 'unmended',
        startsHidden: true,
        baseline: {
          damageVarianceRatio:
            sharedUnmendedStance.varianceRatio !== undefined
              ? sharedUnmendedStance.varianceRatio
              : 0.10,
          damageFloorRatio: 0.90,
          critChanceBonus: 0.05,
          aggroMultiplier: 0.75,
        },
        revealed: {
          damageVarianceRatio:
            sharedUnmendedStance.varianceRatio !== undefined
              ? sharedUnmendedStance.varianceRatio
              : 0.10,
          damageFloorRatio: 0.90,
          critChanceBonus: 0.08,
          aggroMultiplier: 0.70,
        },
      },
      silas: {
        stanceId: 'heraldic',
        startsHidden: true,
        baseline: {
          damageVarianceRatio: 0.0,
          damageFloorRatio: 1.00,
          critChanceBonus: 0.05,
          aggroMultiplier: 1.20,
        },
        revealed: {
          damageVarianceRatio: 0.0,
          damageFloorRatio: 1.05,
          critChanceBonus: 0.08,
          aggroMultiplier: 1.20,
        },
      },
      default: {
        stanceId: 'neutral',
        startsHidden: false,
        baseline: {
          damageVarianceRatio: 0.0,
          damageFloorRatio: 1.00,
          critChanceBonus: 0.0,
          aggroMultiplier: 1.00,
        },
        revealed: {
          damageVarianceRatio: 0.0,
          damageFloorRatio: 1.00,
          critChanceBonus: 0.0,
          aggroMultiplier: 1.00,
        },
      },
    },
  });

  return { COMBAT_CONFIG: COMBAT_CONFIG };
});
