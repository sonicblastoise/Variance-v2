/**
 * arbiterAggro.js — Pure, Seeded-RNG Arbiter Aggro, Quorum & Derived Stance Layer
 *
 * Zero DOM/canvas imports. Every threshold, multiplier, and effect definition
 * lives in COMBAT_CONFIG. Never mutates historical runner HP/TP/Attribute ledgers.
 *
 * Zero-build compatible: loads via classic <script> tags after combatConfig.js
 * (exposing globalThis.ArbiterAggro & globalThis.Variance.ArbiterAggro)
 * and via CommonJS require() in Node.
 */
(function (root, factory) {
  let defaultConfig = null;
  if (typeof module !== 'undefined' && module.exports) {
    defaultConfig = require('../data/combatConfig').COMBAT_CONFIG;
  } else if (root && root.COMBAT_CONFIG) {
    defaultConfig = root.COMBAT_CONFIG;
  } else if (root && root.Variance && root.Variance.COMBAT_CONFIG) {
    defaultConfig = root.Variance.COMBAT_CONFIG;
  }

  const exported = factory(defaultConfig);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.ArbiterAggro = exported;
    root.Variance = root.Variance || {};
    root.Variance.ArbiterAggro = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DEFAULT_CONFIG) {
  'use strict';

  function resolveConfig(config) {
    const cfg = config || DEFAULT_CONFIG;
    if (!cfg) {
      throw new Error('COMBAT_CONFIG is required (load combatConfig.js first).');
    }
    return cfg;
  }

  function cloneStackedEffect(effect) {
    return {
      id: effect.id,
      name: effect.name,
      stacks: effect.stacks,
      maxStacks: effect.maxStacks,
      firstAppliedTrigger: effect.firstAppliedTrigger,
      lastAppliedTrigger: effect.lastAppliedTrigger,
      modifiers: Object.assign({}, effect.modifiers),
    };
  }

  function cloneAggroState(state) {
    return {
      runId: state.runId,
      meter: state.meter,
      threshold: state.threshold,
      totalAggroAccumulated: state.totalAggroAccumulated,
      triggerCount: state.triggerCount,
      stackedEffects: Array.isArray(state.stackedEffects)
        ? state.stackedEffects.map(cloneStackedEffect)
        : [],
      arbitrationUnlocked: Boolean(state.arbitrationUnlocked),
      arbitrationTriggered: Boolean(state.arbitrationTriggered),
      lastQuorumSnapshot: state.lastQuorumSnapshot
        ? Object.assign({}, state.lastQuorumSnapshot)
        : null,
      events: Array.isArray(state.events) ? state.events.slice() : [],
    };
  }

  function cloneRunnerPreservingLedger(runner, overrides) {
    const cloned = Object.assign({}, runner, overrides || {});
    if (runner && runner.attributes) {
      cloned.attributes = Object.assign({}, runner.attributes);
    }
    if (runner && runner.bucketMissStreak) {
      cloned.bucketMissStreak = Object.assign({}, runner.bucketMissStreak);
    }
    if (runner && Array.isArray(runner.manualAllocationQueue)) {
      cloned.manualAllocationQueue = runner.manualAllocationQueue.slice();
    }
    return cloned;
  }

  /**
   * Resolves a runner's effective stance ID without mutating the runner.
   * Silas always resolves to Heraldic stance (even while hidden);
   * Unmended resolves to Unmended stance (even while hidden).
   *
   * @param {object} runner
   * @param {object} [config]
   * @returns {string}
   */
  function resolveEffectiveStanceId(runner, config) {
    const cfg = resolveConfig(config);
    if (!runner || typeof runner !== 'object') {
      return cfg.squad.neutralStanceId;
    }
    if (runner.entityId === cfg.squad.silasEntityId) {
      return cfg.squad.heraldicStanceId;
    }
    if (runner.entityId === cfg.squad.unmendedEntityId) {
      return cfg.squad.unmendedStanceId;
    }
    if (typeof runner.stanceId === 'string' && runner.stanceId.length > 0) {
      return runner.stanceId;
    }
    if (runner.alignedWithSilas === true) {
      return cfg.squad.heraldicStanceId;
    }
    return cfg.squad.neutralStanceId;
  }

  /**
   * Derives combat stance modifiers on the fly from entityId and stanceRevealed.
   * Unmended and Silas start hidden with active baseline math; revealing the
   * stance exposes the label and revealed modifier tier without mutating
   * historical HP/TP/Attribute ledgers.
   *
   * @param {object} runner
   * @param {object} [config]
   * @returns {object}
   */
  function getDerivedCombatModifiers(runner, config) {
    const cfg = resolveConfig(config);
    if (!runner || typeof runner !== 'object') {
      throw new TypeError('getDerivedCombatModifiers requires a runner object.');
    }

    const entityId = runner.entityId || 'default';
    const profile =
      cfg.stanceModifiers[entityId] || cfg.stanceModifiers.default;
    const stanceRevealed =
      runner.stanceRevealed !== undefined
        ? Boolean(runner.stanceRevealed)
        : !profile.startsHidden;
    const effectiveStanceId = resolveEffectiveStanceId(runner, cfg);
    const activeTier = stanceRevealed ? profile.revealed : profile.baseline;

    return {
      runnerId: runner.id || null,
      entityId: entityId,
      effectiveStanceId: effectiveStanceId,
      stanceRevealed: stanceRevealed,
      publicStanceLabel: stanceRevealed
        ? effectiveStanceId
        : cfg.squad.hiddenStancePublicLabel,
      damageVarianceRatio: activeTier.damageVarianceRatio,
      damageFloorRatio: activeTier.damageFloorRatio,
      critChanceBonus: activeTier.critChanceBonus,
      aggroMultiplier: activeTier.aggroMultiplier,
    };
  }

  /**
   * Pure milestone helper to reveal a runner's hidden stance.
   * Guarantees historical HP/TP/LP/Attribute ledgers remain untouched.
   *
   * @param {object} runner
   * @param {object} [config]
   * @returns {object}
   */
  function revealRunnerStance(runner, config) {
    const cfg = resolveConfig(config);
    if (!runner || typeof runner !== 'object') {
      throw new TypeError('revealRunnerStance requires a runner object.');
    }

    const before = getDerivedCombatModifiers(runner, cfg);
    const nextRunner = cloneRunnerPreservingLedger(runner, { stanceRevealed: true });
    const after = getDerivedCombatModifiers(nextRunner, cfg);
    const changed = !before.stanceRevealed && after.stanceRevealed;

    const events = changed
      ? [
          {
            type: 'STANCE_REVEALED',
            runnerId: nextRunner.id || null,
            entityId: nextRunner.entityId || null,
            revealedStanceId: after.effectiveStanceId,
          },
        ]
      : [];

    return {
      runner: nextRunner,
      revealed: changed,
      modifiersBefore: before,
      modifiersAfter: after,
      events: events,
    };
  }

  /**
   * Evaluates active squad alignment and Heraldic quorum state for Arbiter Aggro.
   * Only active (alive !== false) members up to squad.maxSize (4) participate.
   *
   * @param {object[]} squad
   * @param {object} [config]
   * @returns {object}
   */
  function evaluateSquadQuorum(squad, config) {
    const cfg = resolveConfig(config);
    if (!Array.isArray(squad)) {
      throw new TypeError('evaluateSquadQuorum requires a squad array.');
    }

    const activeSlice = squad
      .slice(0, cfg.squad.maxSize)
      .filter(function (member) {
        return member && typeof member === 'object' && member.alive !== false;
      });

    let silasMember = null;
    let alignedCount = 0;

    for (let i = 0; i < activeSlice.length; i += 1) {
      const member = activeSlice[i];
      if (member.entityId === cfg.squad.silasEntityId && !silasMember) {
        silasMember = member;
      }
      const stanceId = resolveEffectiveStanceId(member, cfg);
      if (stanceId === cfg.squad.heraldicStanceId) {
        alignedCount += 1;
      }
    }

    const silasPresent = Boolean(silasMember);
    const quorumActive =
      silasPresent && alignedCount >= cfg.squad.quorumSize;
    const silasMods = silasPresent
      ? getDerivedCombatModifiers(silasMember, cfg)
      : null;
    const silasAggroMultiplier = silasMods ? silasMods.aggroMultiplier : 0;
    const linearFactor = silasPresent
      ? alignedCount * cfg.aggro.perAlignedMemberMultiplier
      : 0;
    const quorumMultiplier = quorumActive ? cfg.aggro.quorumRateMultiplier : 1;
    const effectiveRateMultiplier = silasPresent
      ? linearFactor * silasAggroMultiplier * quorumMultiplier
      : 0;

    return {
      squadSize: Math.min(squad.length, cfg.squad.maxSize),
      activeCount: activeSlice.length,
      silasPresent: silasPresent,
      silasStanceRevealed: silasMods ? silasMods.stanceRevealed : false,
      alignedCount: alignedCount,
      quorumSize: cfg.squad.quorumSize,
      quorumActive: quorumActive,
      linearFactor: linearFactor,
      quorumMultiplier: quorumMultiplier,
      silasAggroMultiplier: silasAggroMultiplier,
      effectiveRateMultiplier: effectiveRateMultiplier,
    };
  }

  /**
   * Initializes a fresh run-scoped Arbiter Aggro state.
   *
   * @param {object} [options]
   * @param {string} [options.runId]
   * @param {object} [config]
   * @returns {object}
   */
  function createArbiterAggroState(options, config) {
    const cfg = resolveConfig(config);
    const opts = options || {};

    return {
      runId: opts.runId || 'run_default',
      meter: cfg.aggro.minMeter,
      threshold: cfg.aggro.triggerThreshold,
      totalAggroAccumulated: 0,
      triggerCount: 0,
      stackedEffects: [],
      arbitrationUnlocked: false,
      arbitrationTriggered: false,
      lastQuorumSnapshot: null,
      events: [],
    };
  }

  function findStackedEffectIndex(stackedEffects, effectId) {
    for (let i = 0; i < stackedEffects.length; i += 1) {
      if (stackedEffects[i].id === effectId) {
        return i;
      }
    }
    return -1;
  }

  function pickWeightedEffect(eligibleEffects, rng) {
    let totalWeight = 0;
    for (let i = 0; i < eligibleEffects.length; i += 1) {
      totalWeight += eligibleEffects[i].weight;
    }
    if (totalWeight <= 0) {
      return eligibleEffects[0];
    }

    const roll = rng() * totalWeight;
    let cumulative = 0;
    for (let i = 0; i < eligibleEffects.length; i += 1) {
      cumulative += eligibleEffects[i].weight;
      if (roll < cumulative) {
        return eligibleEffects[i];
      }
    }
    return eligibleEffects[eligibleEffects.length - 1];
  }

  function selectGlobalStatusEffect(stackedEffects, rng, cfg) {
    const catalog = cfg.aggro.globalStatusEffects;
    const policy = cfg.aggro.duplicateEffectPolicy;
    const eligible = [];

    for (let i = 0; i < catalog.length; i += 1) {
      const def = catalog[i];
      const existingIdx = findStackedEffectIndex(stackedEffects, def.id);
      const currentStacks = existingIdx >= 0 ? stackedEffects[existingIdx].stacks : 0;

      if (policy === 'unique_only') {
        if (currentStacks === 0) {
          eligible.push(def);
        }
      } else {
        if (currentStacks < def.maxStacks) {
          eligible.push(def);
        }
      }
    }

    if (eligible.length === 0) {
      return null;
    }
    return pickWeightedEffect(eligible, rng);
  }

  /**
   * Accumulates run-scoped Arbiter Aggro for a qualifying squad action using
   * an explicit seeded RNG parameter. Handles linear scaling when Silas is
   * present, 4/4 quorum doubling + Arbitration unlock, stacked global run
   * status effects, meter reset, and mid-run quorum loss.
   *
   * Never mutates `aggroState` or any runner in `squad`.
   *
   * @param {object} aggroState
   * @param {object[]} squad
   * @param {object} [actionOptions]
   * @param {number} [actionOptions.baseGain]
   * @param {number} [actionOptions.turnNumber]
   * @param {function(): number} rng - Explicit seeded RNG returning [0, 1)
   * @param {object} [config]
   * @returns {object}
   */
  function accumulateArbiterAggro(aggroState, squad, actionOptions, rng, config) {
    const cfg = resolveConfig(config);
    if (!aggroState || typeof aggroState !== 'object') {
      throw new TypeError('accumulateArbiterAggro requires an aggroState object.');
    }
    if (typeof rng !== 'function') {
      throw new TypeError('accumulateArbiterAggro requires an explicit seeded rng function.');
    }

    const opts = actionOptions || {};
    const nextState = cloneAggroState(aggroState);
    const stepEvents = [];
    const quorum = evaluateSquadQuorum(squad, cfg);

    // Detect mid-run quorum establish / loss transitions
    const prevQuorumActive = Boolean(
      aggroState.lastQuorumSnapshot && aggroState.lastQuorumSnapshot.quorumActive
    );
    if (!prevQuorumActive && quorum.quorumActive) {
      stepEvents.push({
        type: 'QUORUM_ESTABLISHED',
        alignedCount: quorum.alignedCount,
        quorumSize: quorum.quorumSize,
        turnNumber: opts.turnNumber !== undefined ? opts.turnNumber : null,
      });
    } else if (prevQuorumActive && !quorum.quorumActive) {
      stepEvents.push({
        type: 'QUORUM_LOST',
        alignedCount: quorum.alignedCount,
        quorumSize: quorum.quorumSize,
        silasPresent: quorum.silasPresent,
        turnNumber: opts.turnNumber !== undefined ? opts.turnNumber : null,
      });
    }

    // Arbitration capability tracks live 4/4 quorum (unless already triggered)
    nextState.arbitrationUnlocked = Boolean(quorum.quorumActive || nextState.arbitrationTriggered);
    nextState.lastQuorumSnapshot = quorum;

    const baseGain =
      opts.baseGain !== undefined ? Number(opts.baseGain) : cfg.aggro.baseGainPerAction;
    const varianceRatio = cfg.aggro.gainVarianceRatio;
    const varianceFactor =
      varianceRatio > 0 ? 1 + (rng() * 2 - 1) * varianceRatio : 1;

    const gain = quorum.silasPresent
      ? Math.max(0, Math.round(baseGain * quorum.effectiveRateMultiplier * varianceFactor))
      : 0;

    const previousMeter = nextState.meter;
    let meterAfterGain = previousMeter + gain;
    nextState.totalAggroAccumulated += gain;

    stepEvents.push({
      type: 'AGGRO_ACCUMULATED',
      gain: gain,
      previousMeter: previousMeter,
      meterAfterGain: meterAfterGain,
      threshold: nextState.threshold,
      alignedCount: quorum.alignedCount,
      silasPresent: quorum.silasPresent,
      quorumActive: quorum.quorumActive,
      effectiveRateMultiplier: quorum.effectiveRateMultiplier,
      turnNumber: opts.turnNumber !== undefined ? opts.turnNumber : null,
    });

    let triggered = false;
    let effectApplied = null;
    let arbitrationTriggeredNow = false;

    if (meterAfterGain >= nextState.threshold) {
      triggered = true;
      nextState.triggerCount += 1;

      const selectedEffect = selectGlobalStatusEffect(
        nextState.stackedEffects,
        rng,
        cfg
      );

      if (selectedEffect) {
        const existingIdx = findStackedEffectIndex(
          nextState.stackedEffects,
          selectedEffect.id
        );
        if (existingIdx >= 0) {
          const updated = nextState.stackedEffects[existingIdx];
          updated.stacks += 1;
          updated.lastAppliedTrigger = nextState.triggerCount;
          effectApplied = cloneStackedEffect(updated);
        } else {
          const added = {
            id: selectedEffect.id,
            name: selectedEffect.name,
            stacks: 1,
            maxStacks: selectedEffect.maxStacks,
            firstAppliedTrigger: nextState.triggerCount,
            lastAppliedTrigger: nextState.triggerCount,
            modifiers: Object.assign({}, selectedEffect.modifiers),
          };
          nextState.stackedEffects.push(added);
          effectApplied = cloneStackedEffect(added);
        }

        stepEvents.push({
          type: 'GLOBAL_STATUS_TRIGGERED',
          triggerIndex: nextState.triggerCount,
          effectId: effectApplied.id,
          effectName: effectApplied.name,
          stacks: effectApplied.stacks,
          maxStacks: effectApplied.maxStacks,
          isDuplicateStack: effectApplied.stacks > 1,
          turnNumber: opts.turnNumber !== undefined ? opts.turnNumber : null,
        });
      } else {
        stepEvents.push({
          type: 'GLOBAL_STATUS_POOL_CAPPED',
          triggerIndex: nextState.triggerCount,
          duplicateEffectPolicy: cfg.aggro.duplicateEffectPolicy,
          turnNumber: opts.turnNumber !== undefined ? opts.turnNumber : null,
        });
      }

      // Meter reset on trigger
      const resetMeter = cfg.aggro.preserveOverflowOnReset
        ? Math.max(cfg.aggro.minMeter, meterAfterGain - nextState.threshold)
        : cfg.aggro.minMeter;

      stepEvents.push({
        type: 'AGGRO_METER_RESET',
        triggerIndex: nextState.triggerCount,
        meterBeforeReset: meterAfterGain,
        meterAfterReset: resetMeter,
        preservedOverflow: Boolean(cfg.aggro.preserveOverflowOnReset),
        turnNumber: opts.turnNumber !== undefined ? opts.turnNumber : null,
      });
      meterAfterGain = resetMeter;

      // Unlock final Arbitration trigger only when 4/4 quorum is active
      if (
        quorum.quorumActive &&
        !nextState.arbitrationTriggered &&
        nextState.triggerCount >= cfg.aggro.arbitrationTriggerCount
      ) {
        nextState.arbitrationTriggered = true;
        nextState.arbitrationUnlocked = true;
        arbitrationTriggeredNow = true;
        stepEvents.push({
          type: 'ARBITRATION_TRIGGER_UNLOCKED',
          triggerIndex: nextState.triggerCount,
          alignedCount: quorum.alignedCount,
          stackedEffectCount: nextState.stackedEffects.length,
          turnNumber: opts.turnNumber !== undefined ? opts.turnNumber : null,
        });
      }
    }

    nextState.meter = meterAfterGain;
    const maxHistory = (cfg.aggro && cfg.aggro.maxEventHistory) || 128;
    const mergedEvents = nextState.events.concat(stepEvents);
    nextState.events = mergedEvents.length > maxHistory
      ? mergedEvents.slice(mergedEvents.length - maxHistory)
      : mergedEvents;

    return {
      state: nextState,
      gain: gain,
      triggered: triggered,
      effectApplied: effectApplied,
      arbitrationTriggeredNow: arbitrationTriggeredNow,
      quorum: quorum,
      events: stepEvents,
    };
  }

  /**
   * Aggregates all currently stacked global run status effects in deterministic
   * application order (firstAppliedTrigger ascending).
   *
   * @param {object} aggroState
   * @returns {object}
   */
  function getActiveGlobalEffectSummary(aggroState) {
    if (!aggroState || !Array.isArray(aggroState.stackedEffects)) {
      return { totalStacks: 0, distinctEffects: 0, combinedModifiers: {}, orderedEffects: [] };
    }

    const ordered = aggroState.stackedEffects
      .slice()
      .sort(function (a, b) {
        return a.firstAppliedTrigger - b.firstAppliedTrigger;
      })
      .map(cloneStackedEffect);

    let totalStacks = 0;
    const combinedModifiers = {};

    for (let i = 0; i < ordered.length; i += 1) {
      const eff = ordered[i];
      totalStacks += eff.stacks;
      const modKeys = Object.keys(eff.modifiers);
      for (let j = 0; j < modKeys.length; j += 1) {
        const key = modKeys[j];
        const prev = combinedModifiers[key] || 0;
        // Round to 6 decimal places to avoid IEEE-754 display drift
        combinedModifiers[key] = Math.round((prev + eff.modifiers[key] * eff.stacks) * 1e6) / 1e6;
      }
    }

    return {
      totalStacks: totalStacks,
      distinctEffects: ordered.length,
      combinedModifiers: combinedModifiers,
      orderedEffects: ordered,
    };
  }

  return {
    resolveEffectiveStanceId: resolveEffectiveStanceId,
    getDerivedCombatModifiers: getDerivedCombatModifiers,
    revealRunnerStance: revealRunnerStance,
    evaluateSquadQuorum: evaluateSquadQuorum,
    createArbiterAggroState: createArbiterAggroState,
    accumulateArbiterAggro: accumulateArbiterAggro,
    getActiveGlobalEffectSummary: getActiveGlobalEffectSummary,
  };
});
