/**
 * PROGRESSION_CONFIG — Single Numeric Source of Truth
 *
 * Derived directly from PROGRESSION_MATH.md and RESTART_INVARIANTS.md.
 * Zero-build compatible: loads via classic <script> tags in browsers
 * (exposing globalThis.PROGRESSION_CONFIG & globalThis.Variance.PROGRESSION_CONFIG)
 * and via CommonJS require() in Node.
 */
(function (root, factory) {
  const exported = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.PROGRESSION_CONFIG = exported.PROGRESSION_CONFIG;
    root.Variance = root.Variance || {};
    root.Variance.PROGRESSION_CONFIG = exported.PROGRESSION_CONFIG;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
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

  const PROGRESSION_CONFIG = deepFreeze({
    attributes: ['STR', 'DEF', 'AGI', 'DEX', 'INT'],

    levels: {
      minLevel: 1,
      maxLevel: 99,
      // Lv 1->42 grants 2 LP/lvl; Lv 42->43+ (reaching Lv 43..99) drops to 1 LP/lvl.
      lpBoundaryLevel: 42,
      lpPerLevelPreBoundary: 2,
      lpPerLevelPostBoundary: 1,
    },

    xpCurve: {
      // Applied for L -> L+1 while nextLevel <= lpBoundaryLevel (L = 1..41)
      preWall: {
        cubic: 0.5,
        quadratic: 8,
        linear: 60,
      },
      // Applied for L -> L+1 once nextLevel > lpBoundaryLevel (L = 42..98; also Lv 99 enemy anchor)
      postWall: {
        cubic: 1.2,
        quadratic: 12,
        linear: 80,
      },
    },

    encounterXp: {
      // Fraction of XP_to_Next(EnemyLv)
      baseEnemyFraction: {
        standard: 0.08,
        elite: 0.16,
        floorBoss: 0.40,
        runBoss: 0.85,
      },
      deltaModClamp: {
        min: 0.10,
        max: 1.75,
      },
      // Evaluated against delta = EnemyLv - RunnerLv
      deltaModBands: [
        { minDelta: 6, maxDelta: Infinity, multiplier: 1.75 },
        { minDelta: 3, maxDelta: 5, multiplier: 1.35 },
        { minDelta: -1, maxDelta: 2, multiplier: 1.00 },
        { minDelta: -4, maxDelta: -2, multiplier: 0.65 },
        { minDelta: -7, maxDelta: -5, multiplier: 0.30 },
        { minDelta: -Infinity, maxDelta: -8, multiplier: 0.10 },
      ],
      // Quest tier multipliers; tiers >= maxDefinedTier clamp to maxDefinedTier's multiplier
      tierMod: {
        1: 1.00,
        2: 1.10,
        3: 1.20,
        4: 1.35,
        5: 1.50,
      },
      minDefinedTier: 1,
      maxDefinedTier: 5,
      defaultAuditMod: 1.00,
      // Inactive roster earns 0.60 of post-multiplier XP
      benchShare: 0.60,
    },

    growth: {
      // HP rolls carry +/-10% variance
      hpVarianceRatio: 0.10,
      minHpGain: 1,

      // +TP every 2 levels gained from Lv 1 (fires on Lv 3, 5, 7, ..., 99)
      tpIntervalLevels: 2,
      tpStartLevel: 1,
      minTpGain: 1,

      // 3-level attribute tick (fires on Lv 3, 6, ..., 42 = Tick #14, ..., 99 = Tick #33)
      attrTickIntervalLevels: 3,
      attrTickStartLevel: 0,

      // Attribute baselines and tick point budgets
      baseAttributeSum: 45,
      guaranteedPointsPerTick: 5,
      bucketDrawsPerTick: 2,
      manualPointsPerTick: 2,
      allowDuplicateBucketDrawPerTick: false,

      // Weighted bucket pity rule: double a stat's weight after 2 consecutive tick misses
      pityMissThreshold: 2,
      pityWeightMultiplier: 2,
      minBucketWeight: 1,

      // Global attribute ceiling (null = uncapped unless overridden by entity statCaps)
      defaultStatCap: null,
    },

    // Entity modifiers applied to base class growth
    entities: {
      unmended: {
        id: 'unmended',
        name: 'Unmended',
        allocationMode: 'manual',
        hpMultiplier: 1.15,
        tpMultiplier: 1.00,
        bucketBias: {},
        // Lowest INT cap among all entities
        statCaps: { INT: 25 },
      },
      chan: {
        id: 'chan',
        name: 'Chan',
        allocationMode: 'weighted_bucket',
        hpMultiplier: 1.00,
        tpMultiplier: 0.75,
        // +AGI bucket bias
        bucketBias: { AGI: 10 },
        statCaps: {},
      },
      lian_ti: {
        id: 'lian_ti',
        name: 'Lian-Ti',
        allocationMode: 'weighted_bucket',
        hpMultiplier: 1.10,
        tpMultiplier: 1.00,
        // +STR/+DEF, -AGI/-DEX bucket bias
        bucketBias: { STR: 8, DEF: 8, AGI: -6, DEX: -6 },
        statCaps: {},
      },
      tark: {
        id: 'tark',
        name: 'Tark',
        allocationMode: 'weighted_bucket',
        hpMultiplier: 0.85,
        tpMultiplier: 1.00,
        // +INT/+DEX, -DEF (-HP reflected in hpMultiplier)
        bucketBias: { INT: 8, DEX: 8, DEF: -6 },
        statCaps: {},
      },
      silas: {
        id: 'silas',
        name: 'Silas',
        allocationMode: 'weighted_bucket',
        hpMultiplier: 0.90,
        tpMultiplier: 1.20,
        // +DEX/+INT, -STR (-HP reflected in hpMultiplier)
        bucketBias: { DEX: 8, INT: 8, STR: -6 },
        statCaps: {},
      },
    },

    // Archetype baselines (STR / DEF / AGI / DEX / INT; Lv 1 sum = 45, guaranteed sum = 5)
    archetypes: {
      tank_bruiser: {
        id: 'tank_bruiser',
        name: 'Tank / Bruiser',
        baseHp: 135,
        hpPerLevel: 21,
        baseTp: 18,
        tpPer2Levels: 4,
        baseAttributes: { STR: 13, DEF: 13, AGI: 6, DEX: 7, INT: 6 },
        guaranteedPoints: { STR: 2, DEF: 2, DEX: 1 },
        bucketWeights: { DEF: 35, STR: 30, AGI: 15, DEX: 10, INT: 10 },
      },
      close_agile: {
        id: 'close_agile',
        name: 'Close Agile',
        baseHp: 112,
        hpPerLevel: 16,
        baseTp: 24,
        tpPer2Levels: 5,
        baseAttributes: { STR: 10, DEF: 8, AGI: 13, DEX: 9, INT: 5 },
        guaranteedPoints: { STR: 1, AGI: 2, DEX: 2 },
        bucketWeights: { AGI: 35, DEX: 25, STR: 25, DEF: 10, INT: 5 },
      },
      mid_firearm: {
        id: 'mid_firearm',
        name: 'Mid Firearm',
        baseHp: 105,
        hpPerLevel: 15,
        baseTp: 22,
        tpPer2Levels: 4,
        baseAttributes: { STR: 10, DEF: 8, AGI: 9, DEX: 12, INT: 6 },
        guaranteedPoints: { STR: 1, DEF: 1, AGI: 1, DEX: 2 },
        bucketWeights: { DEX: 35, AGI: 25, STR: 20, DEF: 10, INT: 10 },
      },
      mid_tech: {
        id: 'mid_tech',
        name: 'Mid Tech / "Magic"',
        baseHp: 92,
        hpPerLevel: 12,
        baseTp: 32,
        tpPer2Levels: 6,
        baseAttributes: { STR: 5, DEF: 6, AGI: 9, DEX: 11, INT: 14 },
        guaranteedPoints: { AGI: 1, DEX: 2, INT: 2 },
        bucketWeights: { INT: 40, DEX: 25, AGI: 20, DEF: 10, STR: 5 },
      },
      long_range: {
        id: 'long_range',
        name: 'Long-Range',
        baseHp: 95,
        hpPerLevel: 13,
        baseTp: 22,
        tpPer2Levels: 4,
        baseAttributes: { STR: 8, DEF: 6, AGI: 9, DEX: 14, INT: 8 },
        guaranteedPoints: { STR: 1, AGI: 1, DEX: 2, INT: 1 },
        bucketWeights: { DEX: 40, INT: 20, AGI: 20, STR: 15, DEF: 5 },
      },
    },

    // Architecture invariants from RESTART_INVARIANTS.md (no magic numbers in future slices)
    invariants: {
      unmendedBenchSurvivalChance: 0.25,
      arbitration: {
        hqMeterIncrement: 1,
        hqMeterThreshold: 5,
        payoutMultiplier: 1.0,
        aggroTriggerThreshold: 100,
        arbitrationTriggerCount: 3,
        quorumSize: 4,
        quorumRateMultiplier: 2.0,
      },
      // Derived combat stance modifiers only; never retroactively mutate historical stat ledgers
      stanceModifiers: {
        unmended: {
          varianceRatio: 0.10,
        },
      },
    },
  });

  return { PROGRESSION_CONFIG: PROGRESSION_CONFIG };
});
