/**
 * progressionMath.js — Pure, Seeded-RNG Progression Math Layer
 *
 * Zero DOM/canvas imports. Every coefficient, clamp, boundary, and modifier
 * is sourced from PROGRESSION_CONFIG. All randomness flows through an explicit
 * seeded RNG function parameter.
 *
 * Zero-build compatible: loads via classic <script> tags after progressionConfig.js
 * (exposing globalThis.ProgressionMath & globalThis.Variance.ProgressionMath)
 * and via CommonJS require() in Node.
 */
(function (root, factory) {
  let defaultConfig = null;
  if (typeof module !== 'undefined' && module.exports) {
    defaultConfig = require('../data/progressionConfig').PROGRESSION_CONFIG;
  } else if (root && root.PROGRESSION_CONFIG) {
    defaultConfig = root.PROGRESSION_CONFIG;
  } else if (root && root.Variance && root.Variance.PROGRESSION_CONFIG) {
    defaultConfig = root.Variance.PROGRESSION_CONFIG;
  }

  const exported = factory(defaultConfig);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.ProgressionMath = exported;
    root.Variance = root.Variance || {};
    root.Variance.ProgressionMath = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DEFAULT_CONFIG) {
  'use strict';

  function resolveConfig(config) {
    const cfg = config || DEFAULT_CONFIG;
    if (!cfg) {
      throw new Error('PROGRESSION_CONFIG is required (load progressionConfig.js first).');
    }
    return cfg;
  }

  function resolveRoleProfile(roleProfile, config) {
    if (typeof roleProfile === 'string') {
      const profile = config.archetypes[roleProfile];
      if (!profile) {
        throw new Error('Unknown archetype id: ' + roleProfile);
      }
      return profile;
    }
    if (!roleProfile || typeof roleProfile !== 'object') {
      throw new TypeError('roleProfile must be an archetype object or valid archetype id.');
    }
    return roleProfile;
  }

  function resolveEntityMod(entityMod, config) {
    if (typeof entityMod === 'string') {
      const entity = config.entities[entityMod];
      if (!entity) {
        throw new Error('Unknown entity id: ' + entityMod);
      }
      return entity;
    }
    if (!entityMod || typeof entityMod !== 'object') {
      throw new TypeError('entityMod must be an entity modifier object or valid entity id.');
    }
    return entityMod;
  }

  /**
   * Deterministic Mulberry32 PRNG returning floats in [0, 1).
   * @param {number} seed
   * @returns {function(): number}
   */
  function createSeededRng(seed) {
    let state = (Number(seed) >>> 0);
    return function nextRandom() {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Evaluates the shared XP polynomial at level L (1..99).
   * - L < lpBoundaryLevel (1..41, i.e., 1->2 through 41->42): preWall curve
   * - L >= lpBoundaryLevel (42..99, i.e., 42->43+ and Lv 99 enemy anchor): postWall curve
   * @param {number} level
   * @param {object} [config]
   * @returns {number}
   */
  function xpCurveAtLevel(level, config) {
    const cfg = resolveConfig(config);
    if (!Number.isInteger(level) || level < cfg.levels.minLevel) {
      throw new RangeError('level must be an integer >= ' + cfg.levels.minLevel + ', got: ' + level);
    }
    const coeffs = level < cfg.levels.lpBoundaryLevel
      ? cfg.xpCurve.preWall
      : cfg.xpCurve.postWall;
    const raw =
      coeffs.cubic * Math.pow(level, 3) +
      coeffs.quadratic * Math.pow(level, 2) +
      coeffs.linear * level;
    return Math.round(raw);
  }

  /**
   * XP required to advance from `level` to `level + 1`.
   * Returns 0 at or above maxLevel (cap reached).
   * @param {number} level
   * @param {object} [config]
   * @returns {number}
   */
  function xpToNextLevel(level, config) {
    const cfg = resolveConfig(config);
    if (!Number.isInteger(level) || level < cfg.levels.minLevel) {
      throw new RangeError('level must be an integer >= ' + cfg.levels.minLevel + ', got: ' + level);
    }
    if (level >= cfg.levels.maxLevel) {
      return 0;
    }
    return xpCurveAtLevel(level, cfg);
  }

  /**
   * Cumulative XP required from Lv 1 to reach `targetLevel`.
   * @param {number} targetLevel
   * @param {object} [config]
   * @returns {number}
   */
  function cumulativeXpForLevel(targetLevel, config) {
    const cfg = resolveConfig(config);
    if (!Number.isInteger(targetLevel) || targetLevel < cfg.levels.minLevel || targetLevel > cfg.levels.maxLevel) {
      throw new RangeError(
        'targetLevel must be an integer in [' + cfg.levels.minLevel + ', ' + cfg.levels.maxLevel + '], got: ' + targetLevel
      );
    }
    let total = 0;
    for (let lvl = cfg.levels.minLevel; lvl < targetLevel; lvl += 1) {
      total += xpToNextLevel(lvl, cfg);
    }
    return total;
  }

  /**
   * Resolves DeltaMod(EnemyLv - RunnerLv) clamped to config bounds.
   * @param {number} delta
   * @param {object} [config]
   * @returns {number}
   */
  function getDeltaMod(delta, config) {
    const cfg = resolveConfig(config);
    const bands = cfg.encounterXp.deltaModBands;
    let multiplier = cfg.encounterXp.deltaModClamp.min;

    for (let i = 0; i < bands.length; i += 1) {
      const band = bands[i];
      if (delta >= band.minDelta && delta <= band.maxDelta) {
        multiplier = band.multiplier;
        break;
      }
    }

    return Math.min(
      cfg.encounterXp.deltaModClamp.max,
      Math.max(cfg.encounterXp.deltaModClamp.min, multiplier)
    );
  }

  /**
   * Resolves TierMod(T_quest), clamping T5+ to maxDefinedTier.
   * @param {number} questTier
   * @param {object} [config]
   * @returns {number}
   */
  function getTierMod(questTier, config) {
    const cfg = resolveConfig(config);
    const tier = Math.min(
      cfg.encounterXp.maxDefinedTier,
      Math.max(cfg.encounterXp.minDefinedTier, Math.floor(Number(questTier) || cfg.encounterXp.minDefinedTier))
    );
    return cfg.encounterXp.tierMod[tier];
  }

  function normalizeEnemyType(enemyType, config) {
    const fractions = config.encounterXp.baseEnemyFraction;
    if (Object.prototype.hasOwnProperty.call(fractions, enemyType)) {
      return enemyType;
    }
    const aliases = {
      floor_boss: 'floorBoss',
      run_boss: 'runBoss',
    };
    const mapped = aliases[enemyType];
    if (mapped && Object.prototype.hasOwnProperty.call(fractions, mapped)) {
      return mapped;
    }
    throw new Error('Unknown enemyType: ' + enemyType);
  }

  /**
   * Calculates encounter XP reward and bench share breakdown.
   * Formula: XP = round(BaseEnemyXP * DeltaMod(EnemyLv - RunnerLv) * TierMod(T_quest) * AuditMod)
   *
   * @param {object} params
   * @param {number} params.enemyLevel
   * @param {number} params.runnerLevel
   * @param {string} [params.enemyType='standard'] - 'standard' | 'elite' | 'floorBoss' | 'runBoss'
   * @param {number} [params.questTier=1]
   * @param {number} [params.auditMod]
   * @param {boolean} [params.isBenched=false]
   * @param {object} [config]
   * @returns {object}
   */
  function calculateEncounterXp(params, config) {
    const cfg = resolveConfig(config);
    if (!params || typeof params !== 'object') {
      throw new TypeError('calculateEncounterXp requires a params object.');
    }

    const enemyLevel = params.enemyLevel;
    const runnerLevel = params.runnerLevel;
    if (!Number.isInteger(enemyLevel) || enemyLevel < cfg.levels.minLevel) {
      throw new RangeError('enemyLevel must be an integer >= ' + cfg.levels.minLevel);
    }
    if (!Number.isInteger(runnerLevel) || runnerLevel < cfg.levels.minLevel) {
      throw new RangeError('runnerLevel must be an integer >= ' + cfg.levels.minLevel);
    }

    const enemyTypeKey = normalizeEnemyType(params.enemyType || 'standard', cfg);
    const questTier = params.questTier !== undefined ? params.questTier : cfg.encounterXp.minDefinedTier;
    const auditMod = params.auditMod !== undefined ? Number(params.auditMod) : cfg.encounterXp.defaultAuditMod;
    const isBenched = Boolean(params.isBenched);

    const enemyXpCurve = xpCurveAtLevel(enemyLevel, cfg);
    const baseEnemyFraction = cfg.encounterXp.baseEnemyFraction[enemyTypeKey];
    const baseEnemyXp = enemyXpCurve * baseEnemyFraction;
    const delta = enemyLevel - runnerLevel;
    const deltaMod = getDeltaMod(delta, cfg);
    const tierMod = getTierMod(questTier, cfg);
    const benchShare = cfg.encounterXp.benchShare;

    const activeXp = Math.round(baseEnemyXp * deltaMod * tierMod * auditMod);
    const benchXp = Math.round(activeXp * benchShare);
    const xp = isBenched ? benchXp : activeXp;

    return {
      xp: xp,
      activeXp: activeXp,
      benchXp: benchXp,
      baseEnemyXp: baseEnemyXp,
      enemyType: enemyTypeKey,
      delta: delta,
      deltaMod: deltaMod,
      tierMod: tierMod,
      auditMod: auditMod,
      benchShare: benchShare,
      isBenched: isBenched,
    };
  }

  /**
   * LP gained upon reaching `newLevel`.
   * Lv <= 42 grants 2 LP; Lv 43..99 grants 1 LP.
   * @param {number} newLevel
   * @param {object} [config]
   * @returns {number}
   */
  function getLpGainForLevel(newLevel, config) {
    const cfg = resolveConfig(config);
    return newLevel <= cfg.levels.lpBoundaryLevel
      ? cfg.levels.lpPerLevelPreBoundary
      : cfg.levels.lpPerLevelPostBoundary;
  }

  /**
   * Returns the effective cap for a given attribute on a given entity.
   * @param {string} stat
   * @param {object} entityMod
   * @param {object} [config]
   * @returns {number}
   */
  function getStatCap(stat, entityMod, config) {
    const cfg = resolveConfig(config);
    if (
      entityMod &&
      entityMod.statCaps &&
      Object.prototype.hasOwnProperty.call(entityMod.statCaps, stat) &&
      entityMod.statCaps[stat] !== null &&
      entityMod.statCaps[stat] !== undefined
    ) {
      return entityMod.statCaps[stat];
    }
    return cfg.growth.defaultStatCap !== null && cfg.growth.defaultStatCap !== undefined
      ? cfg.growth.defaultStatCap
      : Infinity;
  }

  /**
   * Computes effective weighted-bucket weights for a House runner, applying
   * entity bucket bias, minimum floor, and the 2-miss pity rule (2x weight).
   *
   * @param {object} roleProfile
   * @param {object} entityMod
   * @param {object} missStreak
   * @param {object} [config]
   * @returns {object}
   */
  function getEffectiveBucketWeights(roleProfile, entityMod, missStreak, config) {
    const cfg = resolveConfig(config);
    const weights = {};
    const biasMap = (entityMod && entityMod.bucketBias) || {};
    const streaks = missStreak || {};

    for (let i = 0; i < cfg.attributes.length; i += 1) {
      const stat = cfg.attributes[i];
      const baseWeight = roleProfile.bucketWeights[stat] || 0;
      const bias = biasMap[stat] || 0;
      let weight = Math.max(cfg.growth.minBucketWeight, baseWeight + bias);
      if ((streaks[stat] || 0) >= cfg.growth.pityMissThreshold) {
        weight *= cfg.growth.pityWeightMultiplier;
      }
      weights[stat] = weight;
    }

    return weights;
  }

  function pickWeightedStat(eligibleStats, weights, rng) {
    let totalWeight = 0;
    for (let i = 0; i < eligibleStats.length; i += 1) {
      totalWeight += weights[eligibleStats[i]];
    }
    if (totalWeight <= 0) {
      return eligibleStats[0];
    }

    const roll = rng() * totalWeight;
    let cumulative = 0;
    for (let i = 0; i < eligibleStats.length; i += 1) {
      const stat = eligibleStats[i];
      cumulative += weights[stat];
      if (roll < cumulative) {
        return stat;
      }
    }
    return eligibleStats[eligibleStats.length - 1];
  }

  function createZeroStatMap(attributes) {
    const map = {};
    for (let i = 0; i < attributes.length; i += 1) {
      map[attributes[i]] = 0;
    }
    return map;
  }

  function cloneRunner(runner, attributes) {
    const attrs = {};
    const missStreak = {};
    for (let i = 0; i < attributes.length; i += 1) {
      const stat = attributes[i];
      attrs[stat] = (runner.attributes && runner.attributes[stat]) || 0;
      missStreak[stat] = (runner.bucketMissStreak && runner.bucketMissStreak[stat]) || 0;
    }

    return {
      id: runner.id || null,
      name: runner.name || null,
      archetypeId: runner.archetypeId || null,
      entityId: runner.entityId || null,
      level: runner.level,
      xp: runner.xp || 0,
      maxHp: runner.maxHp,
      maxTp: runner.maxTp,
      lp: runner.lp || 0,
      attributes: attrs,
      attrTicksCompleted: runner.attrTicksCompleted || 0,
      pendingManualPoints: runner.pendingManualPoints || 0,
      manualAllocationQueue: Array.isArray(runner.manualAllocationQueue)
        ? runner.manualAllocationQueue.slice()
        : [],
      bucketMissStreak: missStreak,
    };
  }

  /**
   * Creates a clean Lv 1 runner ledger from an archetype and entity modifier.
   *
   * @param {object} options
   * @param {string|object} options.roleProfile
   * @param {string|object} options.entityMod
   * @param {string} [options.id]
   * @param {string} [options.name]
   * @param {string[]} [options.manualAllocationQueue]
   * @param {object} [config]
   * @returns {object}
   */
  function createRunner(options, config) {
    const cfg = resolveConfig(config);
    const roleProfile = resolveRoleProfile(options.roleProfile || options.archetypeId, cfg);
    const entityMod = resolveEntityMod(options.entityMod || options.entityId, cfg);

    const baseAttrs = {};
    for (let i = 0; i < cfg.attributes.length; i += 1) {
      const stat = cfg.attributes[i];
      const cap = getStatCap(stat, entityMod, cfg);
      baseAttrs[stat] = Math.min(roleProfile.baseAttributes[stat], cap);
    }

    return {
      id: options.id || (entityMod.id + '_' + roleProfile.id),
      name: options.name || (entityMod.name + ' (' + roleProfile.name + ')'),
      archetypeId: roleProfile.id,
      entityId: entityMod.id,
      level: cfg.levels.minLevel,
      xp: 0,
      maxHp: roleProfile.baseHp,
      maxTp: roleProfile.baseTp,
      lp: 0,
      attributes: baseAttrs,
      attrTicksCompleted: 0,
      pendingManualPoints: 0,
      manualAllocationQueue: Array.isArray(options.manualAllocationQueue)
        ? options.manualAllocationQueue.slice()
        : [],
      bucketMissStreak: createZeroStatMap(cfg.attributes),
    };
  }

  /**
   * Pure helper to spend 1 queued manual attribute point on a stat,
   * enforcing entity stat caps (e.g., Unmended's INT cap).
   *
   * @param {object} runner
   * @param {string} stat
   * @param {object|string} entityMod
   * @param {object} [config]
   * @returns {object}
   */
  function applyManualAllocation(runner, stat, entityMod, config) {
    const cfg = resolveConfig(config);
    const entity = resolveEntityMod(entityMod, cfg);
    const nextRunner = cloneRunner(runner, cfg.attributes);

    if (cfg.attributes.indexOf(stat) === -1) {
      throw new Error('Unknown attribute: ' + stat);
    }
    if (nextRunner.pendingManualPoints <= 0) {
      return { runner: nextRunner, applied: false, reason: 'no_pending_points' };
    }

    const cap = getStatCap(stat, entity, cfg);
    if (nextRunner.attributes[stat] >= cap) {
      return { runner: nextRunner, applied: false, reason: 'stat_capped', cap: cap };
    }

    nextRunner.attributes[stat] += 1;
    nextRunner.pendingManualPoints -= 1;

    return { runner: nextRunner, applied: true, stat: stat, newValue: nextRunner.attributes[stat] };
  }

  /**
   * Pure single-level progression transition (L -> L+1).
   *
   * Handles:
   * - HP roll with entity HP/lv multiplier and +/-10% seeded variance
   * - TP gain every 2 levels gained from Lv 1 (Lv 3, 5, 7, ..., 99) with entity TP/2lv multiplier
   * - LP gain with Lv 42 boundary (2 LP/lvl up to Lv 42, 1 LP/lvl for Lv 43..99)
   * - 3-level attribute ticks (Lv 3, 6, ..., 42 = #14, ..., 99 = #33):
   *   - Unmended: 5 fixed origin/role points + 2 manual points queued (drained FIFO if
   *     runner.manualAllocationQueue has entries, respecting stat caps such as INT cap)
   *   - House agents: 5 guaranteed role points + 2 weighted-bucket draws without duplicate
   *     stat in the same tick and 2x weight after 2 consecutive tick misses
   *
   * Never mutates the input `runner` object.
   *
   * @param {object} runner
   * @param {object|string} roleProfile
   * @param {object|string} entityMod
   * @param {function(): number} rng - Explicit seeded RNG returning [0, 1)
   * @param {object} [config]
   * @returns {object}
   */
  function applyLevelUp(runner, roleProfile, entityMod, rng, config) {
    const cfg = resolveConfig(config);
    if (!runner || typeof runner !== 'object') {
      throw new TypeError('applyLevelUp requires a runner object.');
    }
    if (typeof rng !== 'function') {
      throw new TypeError('applyLevelUp requires an explicit seeded rng function.');
    }

    const role = resolveRoleProfile(roleProfile, cfg);
    const entity = resolveEntityMod(entityMod, cfg);
    const nextRunner = cloneRunner(runner, cfg.attributes);

    if (nextRunner.level >= cfg.levels.maxLevel) {
      return {
        runner: nextRunner,
        leveledUp: false,
        capped: true,
        fromLevel: runner.level,
        toLevel: runner.level,
        gains: {
          hp: 0,
          hpVarianceFactor: 1,
          tp: 0,
          lp: 0,
          isAttrTick: false,
          attrTickNumber: null,
          attributes: createZeroStatMap(cfg.attributes),
          guaranteedApplied: {},
          bucketDrawn: [],
          effectiveWeightsUsed: null,
          manualPointsQueued: 0,
          manualApplied: [],
          overflowToManual: 0,
        },
      };
    }

    const fromLevel = nextRunner.level;
    const newLevel = fromLevel + 1;
    nextRunner.level = newLevel;

    // 1. HP gain with +/-10% seeded variance
    const hpRoll = rng();
    const varianceFactor = 1 + (hpRoll * 2 - 1) * cfg.growth.hpVarianceRatio;
    const hpGain = Math.max(
      cfg.growth.minHpGain,
      Math.round(role.hpPerLevel * entity.hpMultiplier * varianceFactor)
    );
    nextRunner.maxHp += hpGain;

    // 2. TP gain every 2 levels gained from Lv 1 (Lv 3, 5, 7, ..., 99)
    const isTpTick =
      newLevel > cfg.growth.tpStartLevel &&
      (newLevel - cfg.growth.tpStartLevel) % cfg.growth.tpIntervalLevels === 0;
    const tpGain = isTpTick
      ? Math.max(cfg.growth.minTpGain, Math.round(role.tpPer2Levels * entity.tpMultiplier))
      : 0;
    nextRunner.maxTp += tpGain;

    // 3. LP gain with Lv 42 boundary
    const lpGain = getLpGainForLevel(newLevel, cfg);
    nextRunner.lp += lpGain;

    // 4. 3-level attribute tick
    const isAttrTick =
      newLevel > cfg.growth.attrTickStartLevel &&
      (newLevel - cfg.growth.attrTickStartLevel) % cfg.growth.attrTickIntervalLevels === 0;

    const attributeGains = createZeroStatMap(cfg.attributes);
    const guaranteedApplied = {};
    const bucketDrawn = [];
    const manualApplied = [];
    let effectiveWeightsUsed = null;
    let manualPointsQueued = 0;
    let overflowToManual = 0;

    if (isAttrTick) {
      nextRunner.attrTicksCompleted += 1;
      let guaranteedOverflow = 0;

      // Apply 5 guaranteed / fixed origin role points respecting entity stat caps
      const guaranteedKeys = Object.keys(role.guaranteedPoints);
      for (let i = 0; i < guaranteedKeys.length; i += 1) {
        const stat = guaranteedKeys[i];
        const pts = role.guaranteedPoints[stat] || 0;
        if (pts <= 0) {
          continue;
        }
        const cap = getStatCap(stat, entity, cfg);
        const headroom = Math.max(0, cap - nextRunner.attributes[stat]);
        const applied = Math.min(pts, headroom);
        const overflow = pts - applied;

        if (applied > 0) {
          nextRunner.attributes[stat] += applied;
          attributeGains[stat] += applied;
          guaranteedApplied[stat] = applied;
        }
        if (overflow > 0) {
          guaranteedOverflow += overflow;
        }
      }

      if (entity.allocationMode === 'manual') {
        // Unmended: 5 fixed origin + 2 manual pts (+ any cap overflow preserved as manual pts)
        overflowToManual = guaranteedOverflow;
        manualPointsQueued = cfg.growth.manualPointsPerTick + overflowToManual;
        nextRunner.pendingManualPoints += manualPointsQueued;

        // Drain FIFO manual allocation queue if caller/player pre-queued picks
        while (nextRunner.pendingManualPoints > 0 && nextRunner.manualAllocationQueue.length > 0) {
          const queuedStat = nextRunner.manualAllocationQueue.shift();
          if (cfg.attributes.indexOf(queuedStat) === -1) {
            continue;
          }
          const cap = getStatCap(queuedStat, entity, cfg);
          if (nextRunner.attributes[queuedStat] >= cap) {
            // Skip capped stat entry (e.g., Unmended INT cap) without losing the manual point
            continue;
          }
          nextRunner.attributes[queuedStat] += 1;
          attributeGains[queuedStat] += 1;
          nextRunner.pendingManualPoints -= 1;
          manualApplied.push(queuedStat);
        }
      } else {
        // House agents: 2 weighted-bucket draws (no duplicate stat per tick, 2-miss pity rule)
        effectiveWeightsUsed = getEffectiveBucketWeights(
          role,
          entity,
          nextRunner.bucketMissStreak,
          cfg
        );
        const totalDraws = cfg.growth.bucketDrawsPerTick + guaranteedOverflow;
        const drawnSet = {};

        for (let drawIdx = 0; drawIdx < totalDraws; drawIdx += 1) {
          const eligible = [];
          for (let j = 0; j < cfg.attributes.length; j += 1) {
            const stat = cfg.attributes[j];
            const cap = getStatCap(stat, entity, cfg);
            const alreadyDrawn = Boolean(drawnSet[stat]);
            const duplicateBlocked = !cfg.growth.allowDuplicateBucketDrawPerTick && alreadyDrawn;
            if (nextRunner.attributes[stat] < cap && !duplicateBlocked) {
              eligible.push(stat);
            }
          }

          if (eligible.length === 0) {
            break;
          }

          const picked = pickWeightedStat(eligible, effectiveWeightsUsed, rng);
          nextRunner.attributes[picked] += 1;
          attributeGains[picked] += 1;
          drawnSet[picked] = true;
          bucketDrawn.push(picked);
        }

        // Update consecutive tick miss streaks for pity tracking
        for (let k = 0; k < cfg.attributes.length; k += 1) {
          const stat = cfg.attributes[k];
          if (drawnSet[stat]) {
            nextRunner.bucketMissStreak[stat] = 0;
          } else {
            nextRunner.bucketMissStreak[stat] = (nextRunner.bucketMissStreak[stat] || 0) + 1;
          }
        }
      }
    }

    return {
      runner: nextRunner,
      leveledUp: true,
      capped: false,
      fromLevel: fromLevel,
      toLevel: newLevel,
      gains: {
        hp: hpGain,
        hpVarianceFactor: varianceFactor,
        tp: tpGain,
        lp: lpGain,
        isAttrTick: isAttrTick,
        attrTickNumber: isAttrTick ? nextRunner.attrTicksCompleted : null,
        attributes: attributeGains,
        guaranteedApplied: guaranteedApplied,
        bucketDrawn: bucketDrawn,
        effectiveWeightsUsed: effectiveWeightsUsed,
        manualPointsQueued: manualPointsQueued,
        manualApplied: manualApplied,
        overflowToManual: overflowToManual,
      },
    };
  }

  return {
    createSeededRng: createSeededRng,
    xpCurveAtLevel: xpCurveAtLevel,
    xpToNextLevel: xpToNextLevel,
    cumulativeXpForLevel: cumulativeXpForLevel,
    getDeltaMod: getDeltaMod,
    getTierMod: getTierMod,
    calculateEncounterXp: calculateEncounterXp,
    getLpGainForLevel: getLpGainForLevel,
    getStatCap: getStatCap,
    getEffectiveBucketWeights: getEffectiveBucketWeights,
    createRunner: createRunner,
    applyManualAllocation: applyManualAllocation,
    applyLevelUp: applyLevelUp,
  };
});
