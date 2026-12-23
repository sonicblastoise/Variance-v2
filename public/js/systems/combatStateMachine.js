/**
 * combatStateMachine.js — Pure Turn-Based <-> Arbitrated Autopilot State Machine
 *
 * Strict mode switch:
 * - TURN_BASED: Player input strictly gates actions; completely decoupled from
 *   requestAnimationFrame or frame delta time.
 * - ARBITRATED_AUTOPILOT: Deterministic AI drives the remaining run to completion
 *   as a guaranteed success with full payout and hidden HQ Assimilation increment.
 *
 * Zero DOM/canvas imports. Imports Slice 1 ProgressionMath cleanly (read-only)
 * to compute encounter XP payouts when encounter specs are supplied.
 *
 * Zero-build compatible: loads via classic <script> tags after combatConfig.js
 * and progressionMath.js (exposing globalThis.CombatStateMachine &
 * globalThis.Variance.CombatStateMachine) and via CommonJS require() in Node.
 */
(function (root, factory) {
  let defaultConfig = null;
  let progressionMath = null;

  if (typeof module !== 'undefined' && module.exports) {
    defaultConfig = require('../data/combatConfig').COMBAT_CONFIG;
    progressionMath = require('./progressionMath');
  } else if (root) {
    defaultConfig =
      root.COMBAT_CONFIG ||
      (root.Variance && root.Variance.COMBAT_CONFIG) ||
      null;
    progressionMath =
      root.ProgressionMath ||
      (root.Variance && root.Variance.ProgressionMath) ||
      null;
  }

  const exported = factory(defaultConfig, progressionMath);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.CombatStateMachine = exported;
    root.Variance = root.Variance || {};
    root.Variance.CombatStateMachine = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DEFAULT_CONFIG, PROGRESSION_MATH) {
  'use strict';

  function resolveConfig(config) {
    const cfg = config || DEFAULT_CONFIG;
    if (!cfg) {
      throw new Error('COMBAT_CONFIG is required (load combatConfig.js first).');
    }
    return cfg;
  }

  function cloneCombatState(state) {
    return {
      runId: state.runId,
      mode: state.mode,
      status: state.status,
      turnNumber: state.turnNumber,
      encounterIndex: state.encounterIndex,
      totalEncounters: state.totalEncounters,
      awaitingPlayerInput: Boolean(state.awaitingPlayerInput),
      arbitration: {
        triggered: Boolean(state.arbitration && state.arbitration.triggered),
        triggeredAtTurn: state.arbitration ? state.arbitration.triggeredAtTurn : null,
        payoutMultiplier: state.arbitration ? state.arbitration.payoutMultiplier : 1.0,
        hqMeterDelta: state.arbitration ? state.arbitration.hqMeterDelta : 0,
      },
      payout: state.payout ? Object.assign({}, state.payout) : null,
      events: Array.isArray(state.events) ? state.events.slice() : [],
    };
  }

  function appendBoundedEvents(existingEvents, newEvents, cfg) {
    const maxHistory = (cfg && cfg.combat && cfg.combat.maxEventHistory) || 128;
    const merged = (Array.isArray(existingEvents) ? existingEvents : []).concat(newEvents || []);
    return merged.length > maxHistory
      ? merged.slice(merged.length - maxHistory)
      : merged;
  }

  /**
   * Checks whether `mode` is one of the strict combat modes.
   * @param {string} mode
   * @param {object} [config]
   * @returns {boolean}
   */
  function isValidCombatMode(mode, config) {
    const cfg = resolveConfig(config);
    return (
      mode === cfg.modes.TURN_BASED ||
      mode === cfg.modes.ARBITRATED_AUTOPILOT
    );
  }

  /**
   * Creates a fresh run combat state initialized strictly in TURN_BASED mode.
   *
   * @param {object} [options]
   * @param {string} [options.runId]
   * @param {number} [options.encounterIndex=0]
   * @param {number} [options.totalEncounters]
   * @param {object} [config]
   * @returns {object}
   */
  function createCombatState(options, config) {
    const cfg = resolveConfig(config);
    const opts = options || {};
    const totalEncounters = Math.max(
      cfg.combat.minEncounters,
      Number.isInteger(opts.totalEncounters)
        ? opts.totalEncounters
        : cfg.combat.defaultTotalEncounters
    );
    const encounterIndex = Math.max(
      0,
      Math.min(
        totalEncounters,
        Number.isInteger(opts.encounterIndex) ? opts.encounterIndex : 0
      )
    );

    const initEvent = {
      type: 'RUN_INITIALIZED',
      runId: opts.runId || 'run_default',
      mode: cfg.modes.TURN_BASED,
      encounterIndex: encounterIndex,
      totalEncounters: totalEncounters,
    };

    return {
      runId: opts.runId || 'run_default',
      mode: cfg.modes.TURN_BASED,
      status: cfg.runStatus.ACTIVE,
      turnNumber: 0,
      encounterIndex: encounterIndex,
      totalEncounters: totalEncounters,
      awaitingPlayerInput: true,
      arbitration: {
        triggered: false,
        triggeredAtTurn: null,
        payoutMultiplier: cfg.arbitration.payoutMultiplier,
        hqMeterDelta: 0,
      },
      payout: null,
      events: [initEvent],
    };
  }

  /**
   * Validates whether a combat state may transition to `targetMode`.
   *
   * Rules:
   * - Only TURN_BASED and ARBITRATED_AUTOPILOT are valid modes.
   * - Run must be ACTIVE and targetMode must differ from current mode.
   * - TURN_BASED -> ARBITRATED_AUTOPILOT requires Arbitration to be triggered
   *   (and 4/4 quorum active when requiresFullQuorum is enabled).
   * - ARBITRATED_AUTOPILOT -> TURN_BASED is disallowed mid-run while ACTIVE
   *   (AI drives remaining run deterministically to completion); use
   *   resetForNextRun() between completed runs to return to TURN_BASED.
   *
   * @param {object} combatState
   * @param {string} targetMode
   * @param {object} [context]
   * @param {object} [context.aggroState]
   * @param {boolean} [context.arbitrationTriggered]
   * @param {boolean} [context.quorumActive]
   * @param {object} [config]
   * @returns {{ allowed: boolean, reason: string | null }}
   */
  function canTransitionMode(combatState, targetMode, context, config) {
    const cfg = resolveConfig(config);
    if (!combatState || typeof combatState !== 'object') {
      return { allowed: false, reason: 'invalid_state' };
    }
    if (!isValidCombatMode(targetMode, cfg)) {
      return { allowed: false, reason: 'invalid_target_mode' };
    }
    if (combatState.status !== cfg.runStatus.ACTIVE) {
      return { allowed: false, reason: 'run_not_active' };
    }
    if (combatState.mode === targetMode) {
      return { allowed: false, reason: 'already_in_target_mode' };
    }

    const ctx = context || {};

    if (
      combatState.mode === cfg.modes.TURN_BASED &&
      targetMode === cfg.modes.ARBITRATED_AUTOPILOT
    ) {
      const aggroState = ctx.aggroState || null;
      const arbitrationTriggered = aggroState
        ? Boolean(aggroState.arbitrationTriggered)
        : Boolean(ctx.arbitrationTriggered);

      if (!arbitrationTriggered) {
        return { allowed: false, reason: 'arbitration_not_triggered' };
      }

      if (cfg.arbitration.requiresFullQuorum) {
        const quorumActive = aggroState
          ? Boolean(
              aggroState.arbitrationUnlocked &&
                aggroState.lastQuorumSnapshot &&
                aggroState.lastQuorumSnapshot.quorumActive
            )
          : ctx.quorumActive !== undefined
            ? Boolean(ctx.quorumActive)
            : false;

        if (!quorumActive) {
          return { allowed: false, reason: 'full_quorum_required' };
        }
      }

      return { allowed: true, reason: null };
    }

    if (
      combatState.mode === cfg.modes.ARBITRATED_AUTOPILOT &&
      targetMode === cfg.modes.TURN_BASED
    ) {
      if (!cfg.combat.allowMidRunExitFromAutopilot) {
        return { allowed: false, reason: 'arbitration_locked_until_completion' };
      }
      return { allowed: true, reason: null };
    }

    return { allowed: false, reason: 'unsupported_transition' };
  }

  /**
   * Pure mode transition helper with explicit validation and event emission.
   * Never mutates the input `combatState`.
   *
   * @param {object} combatState
   * @param {string} targetMode
   * @param {object} [context]
   * @param {object} [config]
   * @returns {object}
   */
  function transitionCombatMode(combatState, targetMode, context, config) {
    const cfg = resolveConfig(config);
    if (!combatState || typeof combatState !== 'object') {
      throw new TypeError('transitionCombatMode requires a combatState object.');
    }

    const check = canTransitionMode(combatState, targetMode, context, cfg);
    const nextState = cloneCombatState(combatState);

    if (!check.allowed) {
      const rejectEvent = {
        type: 'MODE_TRANSITION_REJECTED',
        from: combatState.mode,
        to: targetMode,
        reason: check.reason,
        turnNumber: combatState.turnNumber,
      };
      nextState.events = appendBoundedEvents(nextState.events, [rejectEvent], cfg);
      return {
        ok: false,
        transitioned: false,
        reason: check.reason,
        previousMode: combatState.mode,
        mode: nextState.mode,
        state: nextState,
        events: [rejectEvent],
      };
    }

    const previousMode = nextState.mode;
    nextState.mode = targetMode;

    if (targetMode === cfg.modes.ARBITRATED_AUTOPILOT) {
      nextState.awaitingPlayerInput = false;
      nextState.arbitration.triggered = true;
      nextState.arbitration.triggeredAtTurn = nextState.turnNumber;
      nextState.arbitration.payoutMultiplier = cfg.arbitration.payoutMultiplier;
    } else {
      nextState.awaitingPlayerInput = nextState.status === cfg.runStatus.ACTIVE;
    }

    const transitionEvent = {
      type: 'MODE_TRANSITION',
      from: previousMode,
      to: targetMode,
      turnNumber: nextState.turnNumber,
      encounterIndex: nextState.encounterIndex,
      reason:
        targetMode === cfg.modes.ARBITRATED_AUTOPILOT
          ? 'ARBITRATION_TRIGGERED'
          : 'MANUAL_MODE_RESTORED',
    };
    nextState.events = appendBoundedEvents(nextState.events, [transitionEvent], cfg);

    return {
      ok: true,
      transitioned: true,
      reason: null,
      previousMode: previousMode,
      mode: nextState.mode,
      state: nextState,
      events: [transitionEvent],
    };
  }

  /**
   * Advances one player-gated turn strictly in TURN_BASED mode.
   * Rejects input while in ARBITRATED_AUTOPILOT or when the run is not ACTIVE.
   * Decoupled from animation frame timing (takes no deltaTime).
   *
   * @param {object} combatState
   * @param {object} action
   * @param {string} action.actorId
   * @param {string} action.type
   * @param {boolean} [action.completesEncounter=false]
   * @param {object} [config]
   * @returns {object}
   */
  function submitPlayerAction(combatState, action, config) {
    const cfg = resolveConfig(config);
    if (!combatState || typeof combatState !== 'object') {
      throw new TypeError('submitPlayerAction requires a combatState object.');
    }

    const nextState = cloneCombatState(combatState);

    if (nextState.status !== cfg.runStatus.ACTIVE) {
      const evt = {
        type: 'PLAYER_ACTION_REJECTED',
        reason: 'run_not_active',
        turnNumber: nextState.turnNumber,
      };
      nextState.events = appendBoundedEvents(nextState.events, [evt], cfg);
      return { ok: false, reason: 'run_not_active', state: nextState, events: [evt] };
    }

    if (nextState.mode !== cfg.modes.TURN_BASED) {
      const evt = {
        type: 'PLAYER_ACTION_REJECTED',
        reason: 'input_blocked_by_arbitration',
        mode: nextState.mode,
        turnNumber: nextState.turnNumber,
      };
      nextState.events = appendBoundedEvents(nextState.events, [evt], cfg);
      return {
        ok: false,
        reason: 'input_blocked_by_arbitration',
        state: nextState,
        events: [evt],
      };
    }

    if (!action || typeof action !== 'object' || !action.type || !action.actorId) {
      const evt = {
        type: 'PLAYER_ACTION_REJECTED',
        reason: 'invalid_action_payload',
        turnNumber: nextState.turnNumber,
      };
      nextState.events = appendBoundedEvents(nextState.events, [evt], cfg);
      return {
        ok: false,
        reason: 'invalid_action_payload',
        state: nextState,
        events: [evt],
      };
    }

    nextState.turnNumber += 1;
    if (action.completesEncounter) {
      nextState.encounterIndex = Math.min(
        nextState.totalEncounters,
        nextState.encounterIndex + 1
      );
    }

    const acceptedEvent = {
      type: 'PLAYER_ACTION_ACCEPTED',
      turnNumber: nextState.turnNumber,
      encounterIndex: nextState.encounterIndex,
      actorId: action.actorId,
      actionType: action.type,
    };
    nextState.events = appendBoundedEvents(nextState.events, [acceptedEvent], cfg);

    return {
      ok: true,
      reason: null,
      state: nextState,
      events: [acceptedEvent],
    };
  }

  function buildArbitratedPayout(combatState, runContext, cfg) {
    const ctx = runContext || {};
    const payoutMultiplier = cfg.arbitration.payoutMultiplier;
    const baseLoot = ctx.baseLoot !== undefined ? Number(ctx.baseLoot) : 0;
    const lootAwarded = Math.round(baseLoot * payoutMultiplier);

    let totalActiveXp = 0;
    let totalBenchXp = 0;

    if (
      Array.isArray(ctx.remainingEncounterXpParams) &&
      PROGRESSION_MATH &&
      typeof PROGRESSION_MATH.calculateEncounterXp === 'function'
    ) {
      for (let i = 0; i < ctx.remainingEncounterXpParams.length; i += 1) {
        const reward = PROGRESSION_MATH.calculateEncounterXp(
          ctx.remainingEncounterXpParams[i]
        );
        totalActiveXp += Math.round(reward.activeXp * payoutMultiplier);
        totalBenchXp += Math.round(reward.benchXp * payoutMultiplier);
      }
    } else if (ctx.baseXp !== undefined) {
      totalActiveXp = Math.round(Number(ctx.baseXp) * payoutMultiplier);
    }

    return {
      fullPayout: payoutMultiplier >= 1.0,
      payoutMultiplier: payoutMultiplier,
      lootAwarded: lootAwarded,
      activeXpAwarded: totalActiveXp,
      benchXpAwarded: totalBenchXp,
      hqAssimilationDelta: cfg.arbitration.hqMeterIncrement,
      completedEncounters: combatState.totalEncounters,
    };
  }

  /**
   * Executes one deterministic AI step while in ARBITRATED_AUTOPILOT mode.
   * Completes the run as COMPLETED_SUCCESS with full payout and HQ meter
   * increment once encounterIndex reaches totalEncounters.
   *
   * @param {object} combatState
   * @param {object} [stepContext]
   * @param {object} [config]
   * @returns {object}
   */
  function stepArbitratedAutopilot(combatState, stepContext, config) {
    const cfg = resolveConfig(config);
    if (!combatState || typeof combatState !== 'object') {
      throw new TypeError('stepArbitratedAutopilot requires a combatState object.');
    }

    const nextState = cloneCombatState(combatState);
    if (nextState.status !== cfg.runStatus.ACTIVE) {
      return { ok: false, reason: 'run_not_active', completed: false, state: nextState, events: [] };
    }
    if (nextState.mode !== cfg.modes.ARBITRATED_AUTOPILOT) {
      return {
        ok: false,
        reason: 'not_in_arbitrated_autopilot',
        completed: false,
        state: nextState,
        events: [],
      };
    }

    nextState.turnNumber += 1;
    nextState.encounterIndex = Math.min(
      nextState.totalEncounters,
      nextState.encounterIndex + cfg.combat.autopilotEncountersPerStep
    );

    const stepEvents = [
      {
        type: 'AUTOPILOT_STEP',
        turnNumber: nextState.turnNumber,
        encounterIndex: nextState.encounterIndex,
        totalEncounters: nextState.totalEncounters,
      },
    ];

    let completed = false;
    if (nextState.encounterIndex >= nextState.totalEncounters) {
      completed = true;
      nextState.status = cfg.runStatus.COMPLETED_SUCCESS;
      nextState.awaitingPlayerInput = false;
      nextState.arbitration.hqMeterDelta = cfg.arbitration.hqMeterIncrement;
      nextState.payout = buildArbitratedPayout(nextState, stepContext, cfg);

      stepEvents.push({
        type: 'RUN_COMPLETED_ARBITRATED',
        runId: nextState.runId,
        outcome: nextState.status,
        turnNumber: nextState.turnNumber,
        fullPayout: nextState.payout.fullPayout,
        payoutMultiplier: nextState.payout.payoutMultiplier,
        lootAwarded: nextState.payout.lootAwarded,
        activeXpAwarded: nextState.payout.activeXpAwarded,
        benchXpAwarded: nextState.payout.benchXpAwarded,
        hqAssimilationDelta: nextState.arbitration.hqMeterDelta,
      });
    }

    nextState.events = appendBoundedEvents(nextState.events, stepEvents, cfg);

    return {
      ok: true,
      reason: null,
      completed: completed,
      state: nextState,
      payout: nextState.payout,
      hqAssimilationDelta: nextState.arbitration.hqMeterDelta,
      events: stepEvents,
    };
  }

  /**
   * Deterministically drives an active ARBITRATED_AUTOPILOT run all the way
   * to COMPLETED_SUCCESS, returning full payout and HQ assimilation delta.
   *
   * @param {object} combatState
   * @param {object} [runContext]
   * @param {object} [config]
   * @returns {object}
   */
  function resolveArbitratedRun(combatState, runContext, config) {
    const cfg = resolveConfig(config);
    if (!combatState || typeof combatState !== 'object') {
      throw new TypeError('resolveArbitratedRun requires a combatState object.');
    }
    if (combatState.mode !== cfg.modes.ARBITRATED_AUTOPILOT) {
      return {
        ok: false,
        reason: 'not_in_arbitrated_autopilot',
        stepsExecuted: 0,
        state: cloneCombatState(combatState),
        payout: null,
        hqAssimilationDelta: 0,
        events: [],
      };
    }

    let current = cloneCombatState(combatState);
    const maxSteps = Math.max(1, current.totalEncounters - current.encounterIndex + 1);
    const collectedEvents = [];
    let stepsExecuted = 0;

    while (current.status === cfg.runStatus.ACTIVE && stepsExecuted < maxSteps) {
      const stepRes = stepArbitratedAutopilot(current, runContext, cfg);
      if (!stepRes.ok) {
        return {
          ok: false,
          reason: stepRes.reason,
          stepsExecuted: stepsExecuted,
          state: stepRes.state,
          payout: null,
          hqAssimilationDelta: 0,
          events: collectedEvents,
        };
      }
      current = stepRes.state;
      stepsExecuted += 1;
      for (let i = 0; i < stepRes.events.length; i += 1) {
        collectedEvents.push(stepRes.events[i]);
      }
    }

    return {
      ok: current.status === cfg.runStatus.COMPLETED_SUCCESS,
      reason: null,
      stepsExecuted: stepsExecuted,
      state: current,
      payout: current.payout,
      hqAssimilationDelta: current.arbitration.hqMeterDelta,
      events: collectedEvents,
    };
  }

  /**
   * Completes a TURN_BASED run with either COMPLETED_SUCCESS or COMPLETED_DEFEAT.
   *
   * @param {object} combatState
   * @param {string} outcome
   * @param {object} [rewardContext]
   * @param {object} [config]
   * @returns {object}
   */
  function completeTurnBasedRun(combatState, outcome, rewardContext, config) {
    const cfg = resolveConfig(config);
    const nextState = cloneCombatState(combatState);

    if (nextState.status !== cfg.runStatus.ACTIVE) {
      return { ok: false, reason: 'run_not_active', state: nextState, events: [] };
    }
    if (nextState.mode !== cfg.modes.TURN_BASED) {
      return { ok: false, reason: 'not_in_turn_based', state: nextState, events: [] };
    }
    if (
      outcome !== cfg.runStatus.COMPLETED_SUCCESS &&
      outcome !== cfg.runStatus.COMPLETED_DEFEAT &&
      outcome !== cfg.runStatus.ABORTED
    ) {
      return { ok: false, reason: 'invalid_outcome', state: nextState, events: [] };
    }

    const ctx = rewardContext || {};
    nextState.status = outcome;
    nextState.awaitingPlayerInput = false;
    nextState.payout = {
      fullPayout: outcome === cfg.runStatus.COMPLETED_SUCCESS,
      payoutMultiplier: outcome === cfg.runStatus.COMPLETED_SUCCESS ? 1.0 : 0.0,
      lootAwarded:
        outcome === cfg.runStatus.COMPLETED_SUCCESS && ctx.baseLoot !== undefined
          ? Math.round(Number(ctx.baseLoot))
          : 0,
      activeXpAwarded: ctx.activeXpAwarded || 0,
      benchXpAwarded: ctx.benchXpAwarded || 0,
      hqAssimilationDelta: 0,
      completedEncounters: nextState.encounterIndex,
    };

    const doneEvent = {
      type: 'RUN_COMPLETED',
      runId: nextState.runId,
      mode: nextState.mode,
      outcome: outcome,
      turnNumber: nextState.turnNumber,
      hqAssimilationDelta: 0,
    };
    nextState.events = appendBoundedEvents(nextState.events, [doneEvent], cfg);

    return { ok: true, reason: null, state: nextState, events: [doneEvent] };
  }

  /**
   * Resets a completed run back to TURN_BASED for the next run (handling the
   * between-run ARBITRATED_AUTOPILOT -> TURN_BASED lifecycle reset).
   *
   * @param {object} completedState
   * @param {object} [nextRunOptions]
   * @param {object} [config]
   * @returns {object}
   */
  function resetForNextRun(completedState, nextRunOptions, config) {
    const cfg = resolveConfig(config);
    if (!completedState || typeof completedState !== 'object') {
      throw new TypeError('resetForNextRun requires a completed combatState object.');
    }
    if (completedState.status === cfg.runStatus.ACTIVE) {
      return {
        ok: false,
        reason: 'cannot_reset_active_run',
        state: cloneCombatState(completedState),
        events: [],
      };
    }

    const fresh = createCombatState(nextRunOptions, cfg);
    const resetEvents = [];

    if (completedState.mode === cfg.modes.ARBITRATED_AUTOPILOT) {
      resetEvents.push({
        type: 'MODE_TRANSITION',
        from: cfg.modes.ARBITRATED_AUTOPILOT,
        to: cfg.modes.TURN_BASED,
        reason: 'NEW_RUN_RESET',
        previousRunId: completedState.runId,
        nextRunId: fresh.runId,
      });
    }

    fresh.events = resetEvents.concat(fresh.events);

    return {
      ok: true,
      reason: null,
      state: fresh,
      events: fresh.events.slice(),
    };
  }

  return {
    isValidCombatMode: isValidCombatMode,
    createCombatState: createCombatState,
    canTransitionMode: canTransitionMode,
    transitionCombatMode: transitionCombatMode,
    submitPlayerAction: submitPlayerAction,
    stepArbitratedAutopilot: stepArbitratedAutopilot,
    resolveArbitratedRun: resolveArbitratedRun,
    completeTurnBasedRun: completeTurnBasedRun,
    resetForNextRun: resetForNextRun,
  };
});
