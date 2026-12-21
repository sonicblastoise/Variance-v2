#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { PROGRESSION_CONFIG } = require('../public/js/data/progressionConfig');
const { COMBAT_CONFIG } = require('../public/js/data/combatConfig');
const ProgressionMath = require('../public/js/systems/progressionMath');
const ArbiterAggro = require('../public/js/systems/arbiterAggro');
const CombatStateMachine = require('../public/js/systems/combatStateMachine');

const { createSeededRng, createRunner, applyLevelUp, calculateEncounterXp } = ProgressionMath;
const {
  getDerivedCombatModifiers,
  revealRunnerStance,
  evaluateSquadQuorum,
  createArbiterAggroState,
  accumulateArbiterAggro,
  getActiveGlobalEffectSummary,
} = ArbiterAggro;
const {
  createCombatState,
  canTransitionMode,
  transitionCombatMode,
  submitPlayerAction,
  resolveArbitratedRun,
  resetForNextRun,
} = CombatStateMachine;

function snapshotLedger(runner) {
  return {
    level: runner.level,
    xp: runner.xp,
    maxHp: runner.maxHp,
    maxTp: runner.maxTp,
    lp: runner.lp,
    attributes: Object.assign({}, runner.attributes),
    attrTicksCompleted: runner.attrTicksCompleted,
    pendingManualPoints: runner.pendingManualPoints,
  };
}

function makeSquad(alignedCount, includeSilas) {
  const squad = [];
  if (includeSilas) {
    squad.push(
      Object.assign(
        createRunner({ id: 'r_silas', entityId: 'silas', archetypeId: 'long_range' }),
        { stanceRevealed: false, alive: true }
      )
    );
  }
  const extraAlignedNeeded = Math.max(0, alignedCount - (includeSilas ? 1 : 0));
  const pool = [
    { id: 'r_chan', entityId: 'chan', archetypeId: 'close_agile' },
    { id: 'r_lianti', entityId: 'lian_ti', archetypeId: 'tank_bruiser' },
    { id: 'r_tark', entityId: 'tark', archetypeId: 'mid_tech' },
    { id: 'r_unmended', entityId: 'unmended', archetypeId: 'mid_firearm' },
  ];

  let idx = 0;
  while (squad.length < COMBAT_CONFIG.squad.maxSize && idx < pool.length) {
    const spec = pool[idx];
    const aligned = idx < extraAlignedNeeded;
    const runner = createRunner(spec);
    squad.push(
      Object.assign(runner, {
        stanceId: aligned ? COMBAT_CONFIG.squad.heraldicStanceId : COMBAT_CONFIG.squad.neutralStanceId,
        stanceRevealed: spec.entityId === 'unmended' ? false : true,
        alive: true,
      })
    );
    idx += 1;
  }
  return squad;
}

function simulateSquadAggro(label, alignedCount, actions, seed, includeSilas) {
  const squad = makeSquad(alignedCount, includeSilas !== false);
  const rng = createSeededRng(seed);
  let state = createArbiterAggroState({ runId: 'sim_' + label });
  let gainsPerAction = [];
  let triggerTurns = [];

  for (let turn = 1; turn <= actions; turn += 1) {
    const res = accumulateArbiterAggro(state, squad, { turnNumber: turn }, rng);
    gainsPerAction.push(res.gain);
    if (res.triggered) {
      triggerTurns.push(turn);
    }
    state = res.state;
  }

  return {
    label: label,
    squad: squad,
    state: state,
    gainPerAction: gainsPerAction[0],
    triggerTurns: triggerTurns,
    summary: getActiveGlobalEffectSummary(state),
  };
}

function runSlice2Tests() {
  // ---------------------------------------------------------------------------
  // 1. Aggro scaling across 0/4 (no Silas), 1/4, 3/4, and 4/4 aligned squads
  // ---------------------------------------------------------------------------
  const noSilas = simulateSquadAggro('0/4_no_silas', 3, 5, 1001, false);
  assert.equal(noSilas.gainPerAction, 0, 'No Silas => zero Arbiter aggro gain');
  assert.equal(noSilas.state.triggerCount, 0);
  assert.equal(noSilas.state.arbitrationTriggered, false);

  const oneOfFour = simulateSquadAggro('1/4', 1, 30, 1001, true);
  const threeOfFour = simulateSquadAggro('3/4', 3, 12, 1001, true);
  const fourOfFour = simulateSquadAggro('4/4', 4, 6, 1001, true);

  // Linear scaling (1/4 -> 12, 3/4 -> 36 = 3x) & 4/4 quorum doubling (96 = 4x * 2 = 8x)
  assert.equal(oneOfFour.gainPerAction, 12);
  assert.equal(threeOfFour.gainPerAction, 36);
  assert.equal(threeOfFour.gainPerAction, oneOfFour.gainPerAction * 3, '3/4 must be exact 3x of 1/4');
  assert.equal(fourOfFour.gainPerAction, 96);
  assert.equal(fourOfFour.gainPerAction, oneOfFour.gainPerAction * 8, '4/4 must double 4x rate -> 8x of 1/4');

  // Trigger & reset checks: 1/4 and 3/4 stack effects and reset meter, NEVER unlock Arbitration
  assert.equal(oneOfFour.state.triggerCount, 3, '1/4 triggers every 9 actions (27 -> 3 triggers)');
  assert.equal(oneOfFour.state.arbitrationUnlocked, false);
  assert.equal(oneOfFour.state.arbitrationTriggered, false);

  assert.equal(threeOfFour.state.triggerCount, 4, '3/4 triggers every 3 actions (12 -> 4 triggers)');
  assert.equal(threeOfFour.state.meter, 0, 'Meter resets to 0 on trigger');
  assert.equal(threeOfFour.state.arbitrationUnlocked, false);
  assert.equal(threeOfFour.state.arbitrationTriggered, false);

  // 4/4 quorum triggers every 2 actions (6 -> 3 triggers) and unlocks Arbitration on trigger #3
  assert.equal(fourOfFour.state.triggerCount, 3);
  assert.equal(fourOfFour.state.meter, 0);
  assert.equal(fourOfFour.state.arbitrationUnlocked, true);
  assert.equal(fourOfFour.state.arbitrationTriggered, true);
  assert.ok(
    fourOfFour.state.events.some((e) => e.type === 'ARBITRATION_TRIGGER_UNLOCKED'),
    '4/4 must emit ARBITRATION_TRIGGER_UNLOCKED on final trigger'
  );

  // Explicit seeded RNG required + determinism
  assert.throws(
    () => accumulateArbiterAggro(createArbiterAggroState(), fourOfFour.squad, {}),
    TypeError,
    'accumulateArbiterAggro must require explicit seeded rng'
  );
  const fourOfFourRepeat = simulateSquadAggro('4/4', 4, 6, 1001, true);
  assert.deepEqual(fourOfFour.state, fourOfFourRepeat.state, 'Identical seeds must match identically');

  // ---------------------------------------------------------------------------
  // 2. Duplicate global effect stacking & pool cap handling
  // ---------------------------------------------------------------------------
  let capState = createArbiterAggroState({ runId: 'cap_check' });
  const capSquad = makeSquad(4, true);
  const capRng = createSeededRng(4242);
  // Total maxStacks across catalog = 3 + 3 + 2 + 2 = 10; trigger 12 times
  for (let i = 1; i <= 24; i += 1) {
    capState = accumulateArbiterAggro(capState, capSquad, { turnNumber: i }, capRng).state;
  }
  const capSummary = getActiveGlobalEffectSummary(capState);
  assert.equal(capSummary.totalStacks, 10, 'Stacks must saturate at catalog sum of maxStacks (10)');
  assert.ok(
    capState.events.some((e) => e.type === 'GLOBAL_STATUS_POOL_CAPPED'),
    'Must emit GLOBAL_STATUS_POOL_CAPPED cleanly once all effects hit maxStacks'
  );
  // Verify deterministic stacking order (firstAppliedTrigger strictly ascending)
  for (let i = 1; i < capSummary.orderedEffects.length; i += 1) {
    assert.ok(
      capSummary.orderedEffects[i - 1].firstAppliedTrigger <
        capSummary.orderedEffects[i].firstAppliedTrigger,
      'Stacked effects must remain ordered by firstAppliedTrigger'
    );
  }

  // ---------------------------------------------------------------------------
  // 3. Mid-run quorum loss edge case (4/4 -> 3/4 before trigger #3)
  // ---------------------------------------------------------------------------
  const quorumSquad = makeSquad(4, true);
  const qRng = createSeededRng(909);
  let qState = createArbiterAggroState({ runId: 'quorum_loss_test' });
  // 4 actions at 4/4 => 2 triggers (1 short of Arbitration trigger #3)
  for (let t = 1; t <= 4; t += 1) {
    qState = accumulateArbiterAggro(qState, quorumSquad, { turnNumber: t }, qRng).state;
  }
  assert.equal(qState.triggerCount, 2);
  assert.equal(qState.arbitrationUnlocked, true);
  assert.equal(qState.arbitrationTriggered, false);

  // KO member #4 -> drops to 3/4 mid-run
  const degradedSquad = quorumSquad.map((m, i) => (i === 3 ? Object.assign({}, m, { alive: false }) : m));
  let resLoss = null;
  for (let t = 5; t <= 7; t += 1) {
    resLoss = accumulateArbiterAggro(qState, degradedSquad, { turnNumber: t }, qRng);
    qState = resLoss.state;
  }
  assert.equal(qState.triggerCount, 3, 'Trigger #3 still fires at 3/4');
  assert.equal(qState.arbitrationUnlocked, false, 'Quorum loss revokes arbitrationUnlocked');
  assert.equal(qState.arbitrationTriggered, false, 'Trigger #3 at 3/4 must NOT unlock Arbitration');
  assert.ok(qState.events.some((e) => e.type === 'QUORUM_LOST'), 'Must emit QUORUM_LOST');

  // ---------------------------------------------------------------------------
  // 4. Mock TURN_BASED -> ARBITRATED_AUTOPILOT transition & full payout completion
  // ---------------------------------------------------------------------------
  let combat = createCombatState({ runId: 'run_arb_01', totalEncounters: 5 });
  assert.equal(combat.mode, COMBAT_CONFIG.modes.TURN_BASED);
  assert.equal(combat.awaitingPlayerInput, true);

  // Early transition before Arbitration triggers must be rejected
  const earlyReject = transitionCombatMode(
    combat,
    COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT,
    { aggroState: oneOfFour.state }
  );
  assert.equal(earlyReject.ok, false);
  assert.equal(earlyReject.reason, 'arbitration_not_triggered');
  assert.equal(earlyReject.state.mode, COMBAT_CONFIG.modes.TURN_BASED);

  // Advance 2 player-gated TURN_BASED actions (completing 2 encounters)
  let act1 = submitPlayerAction(combat, { actorId: 'r_silas', type: 'ATTACK', completesEncounter: true });
  assert.equal(act1.ok, true);
  let act2 = submitPlayerAction(act1.state, { actorId: 'r_chan', type: 'SKILL', completesEncounter: true });
  assert.equal(act2.ok, true);
  combat = act2.state;
  assert.equal(combat.turnNumber, 2);
  assert.equal(combat.encounterIndex, 2);

  // Transition TURN_BASED -> ARBITRATED_AUTOPILOT using the 4/4 triggered aggro state
  assert.equal(
    canTransitionMode(combat, COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT, { aggroState: fourOfFour.state }).allowed,
    true
  );
  const toAuto = transitionCombatMode(
    combat,
    COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT,
    { aggroState: fourOfFour.state }
  );
  assert.equal(toAuto.ok, true);
  assert.equal(toAuto.mode, COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT);
  assert.equal(toAuto.state.awaitingPlayerInput, false);
  assert.equal(toAuto.events[0].type, 'MODE_TRANSITION');
  combat = toAuto.state;

  // Player input must be strictly blocked during ARBITRATED_AUTOPILOT
  const blockedInput = submitPlayerAction(combat, { actorId: 'r_silas', type: 'ATTACK' });
  assert.equal(blockedInput.ok, false);
  assert.equal(blockedInput.reason, 'input_blocked_by_arbitration');

  // Mid-run exit back to TURN_BASED must be blocked until completion
  const midExit = transitionCombatMode(combat, COMBAT_CONFIG.modes.TURN_BASED);
  assert.equal(midExit.ok, false);
  assert.equal(midExit.reason, 'arbitration_locked_until_completion');

  // Resolve remaining 3 encounters deterministically with Slice 1 XP calculation
  const remainingEncounters = [
    { enemyLevel: 12, runnerLevel: 12, enemyType: 'standard', questTier: 2 },
    { enemyLevel: 13, runnerLevel: 12, enemyType: 'elite', questTier: 2 },
    { enemyLevel: 14, runnerLevel: 12, enemyType: 'floorBoss', questTier: 2 },
  ];
  const expectedActiveXp = remainingEncounters.reduce(
    (sum, p) => sum + calculateEncounterXp(p).activeXp,
    0
  );
  const expectedBenchXp = remainingEncounters.reduce(
    (sum, p) => sum + calculateEncounterXp(p).benchXp,
    0
  );

  const resolved = resolveArbitratedRun(combat, {
    baseLoot: 1200,
    remainingEncounterXpParams: remainingEncounters,
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.stepsExecuted, 3);
  assert.equal(resolved.state.status, COMBAT_CONFIG.runStatus.COMPLETED_SUCCESS);
  assert.equal(resolved.payout.fullPayout, true);
  assert.equal(resolved.payout.payoutMultiplier, 1.0);
  assert.equal(resolved.payout.lootAwarded, 1200);
  assert.equal(resolved.payout.activeXpAwarded, expectedActiveXp);
  assert.equal(resolved.payout.benchXpAwarded, expectedBenchXp);
  assert.equal(resolved.hqAssimilationDelta, 1);
  assert.ok(
    resolved.events.some((e) => e.type === 'RUN_COMPLETED_ARBITRATED'),
    'Must emit RUN_COMPLETED_ARBITRATED completion signal'
  );

  // Between-run reset returns cleanly to TURN_BASED
  const nextRun = resetForNextRun(resolved.state, { runId: 'run_arb_02', totalEncounters: 6 });
  assert.equal(nextRun.ok, true);
  assert.equal(nextRun.state.mode, COMBAT_CONFIG.modes.TURN_BASED);
  assert.equal(nextRun.state.status, COMBAT_CONFIG.runStatus.ACTIVE);
  assert.equal(nextRun.state.awaitingPlayerInput, true);
  assert.equal(nextRun.events[0].type, 'MODE_TRANSITION');
  assert.equal(nextRun.events[0].from, COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT);
  assert.equal(nextRun.events[0].to, COMBAT_CONFIG.modes.TURN_BASED);

  // ---------------------------------------------------------------------------
  // 5. Ledger integrity across stance reveal & aggro/effect events
  // ---------------------------------------------------------------------------
  const lvRng = createSeededRng(555);
  let unmended = createRunner({ id: 'u1', entityId: 'unmended', archetypeId: 'mid_firearm' });
  let silas = createRunner({ id: 's1', entityId: 'silas', archetypeId: 'long_range' });
  for (let i = 0; i < 9; i += 1) {
    unmended = applyLevelUp(unmended, 'mid_firearm', 'unmended', lvRng).runner;
    silas = applyLevelUp(silas, 'long_range', 'silas', lvRng).runner;
  }
  // Both start hidden with active baseline math
  unmended = Object.assign({}, unmended, { stanceRevealed: false });
  silas = Object.assign({}, silas, { stanceRevealed: false });

  const unmendedLedgerBefore = snapshotLedger(unmended);
  const silasLedgerBefore = snapshotLedger(silas);

  const uHiddenMods = getDerivedCombatModifiers(unmended);
  const sHiddenMods = getDerivedCombatModifiers(silas);
  assert.equal(uHiddenMods.publicStanceLabel, 'HIDDEN');
  assert.equal(uHiddenMods.damageVarianceRatio, 0.10, 'Unmended baseline variance active while hidden');
  assert.equal(sHiddenMods.publicStanceLabel, 'HIDDEN');
  assert.equal(sHiddenMods.aggroMultiplier, 1.20, 'Silas baseline aggro mult active while hidden');

  // Run aggro triggers while hidden, then reveal both stances, then run more aggro triggers
  const mixedSquad = [
    silas,
    unmended,
    Object.assign(createRunner({ id: 'c1', entityId: 'chan', archetypeId: 'close_agile' }), {
      stanceId: 'heraldic',
      alive: true,
    }),
    Object.assign(createRunner({ id: 't1', entityId: 'tark', archetypeId: 'mid_tech' }), {
      stanceId: 'heraldic',
      alive: true,
    }),
  ];
  let aggro = createArbiterAggroState({ runId: 'ledger_check' });
  const ledgerRng = createSeededRng(7777);
  for (let i = 1; i <= 5; i += 1) {
    aggro = accumulateArbiterAggro(aggro, mixedSquad, { turnNumber: i }, ledgerRng).state;
  }

  const uReveal = revealRunnerStance(unmended);
  const sReveal = revealRunnerStance(silas);
  assert.equal(uReveal.revealed, true);
  assert.equal(uReveal.modifiersAfter.publicStanceLabel, 'unmended');
  assert.equal(sReveal.revealed, true);
  assert.equal(sReveal.modifiersAfter.publicStanceLabel, 'heraldic');
  assert.equal(sReveal.modifiersAfter.damageFloorRatio, 1.05);

  const revealedSquad = [sReveal.runner, uReveal.runner, mixedSquad[2], mixedSquad[3]];
  for (let i = 6; i <= 10; i += 1) {
    aggro = accumulateArbiterAggro(aggro, revealedSquad, { turnNumber: i }, ledgerRng).state;
  }

  // Assert historical HP/TP/LP/Attribute ledgers are strictly unchanged
  assert.deepEqual(snapshotLedger(unmended), unmendedLedgerBefore, 'Original Unmended ledger unchanged');
  assert.deepEqual(snapshotLedger(uReveal.runner), unmendedLedgerBefore, 'Revealed Unmended ledger unchanged');
  assert.deepEqual(snapshotLedger(silas), silasLedgerBefore, 'Original Silas ledger unchanged');
  assert.deepEqual(snapshotLedger(sReveal.runner), silasLedgerBefore, 'Revealed Silas ledger unchanged');

  // Print concise verification report
  console.log('=== Slice 2: Arbiter Aggro & Quorum Verification ===');
  for (const sim of [oneOfFour, threeOfFour, fourOfFour]) {
    console.log(
      sim.label.padEnd(6) +
        ' | gain/act: ' + String(sim.gainPerAction).padStart(3) +
        ' | triggers: ' + sim.state.triggerCount +
        ' (turns ' + sim.triggerTurns.join(',') + ')' +
        ' | meter: ' + sim.state.meter +
        ' | arbUnlocked: ' + String(sim.state.arbitrationUnlocked).padEnd(5) +
        ' | arbTriggered: ' + sim.state.arbitrationTriggered +
        ' | stacks: ' + sim.summary.totalStacks
    );
  }
  console.log('');
  console.log('=== Slice 2: TURN_BASED -> ARBITRATED_AUTOPILOT Verification ===');
  console.log(
    'Transition: ' + toAuto.previousMode + ' -> ' + toAuto.mode +
      ' | Outcome: ' + resolved.state.status +
      ' | Full Payout: ' + resolved.payout.fullPayout +
      ' (loot=' + resolved.payout.lootAwarded +
      ', activeXP=' + resolved.payout.activeXpAwarded +
      ', benchXP=' + resolved.payout.benchXpAwarded + ')' +
      ' | HQ Delta: +' + resolved.hqAssimilationDelta
  );
  console.log('');
  console.log('=== Slice 2: Ledger Integrity After Stance Reveal & Aggro ===');
  console.log(
    'Unmended Lv ' + uReveal.runner.level +
      ' | HP ' + uReveal.runner.maxHp +
      ' TP ' + uReveal.runner.maxTp +
      ' LP ' + uReveal.runner.lp +
      ' | stance: ' + uHiddenMods.publicStanceLabel + ' -> ' + uReveal.modifiersAfter.publicStanceLabel +
      ' | ledger intact: true'
  );
  console.log(
    'Silas    Lv ' + sReveal.runner.level +
      ' | HP ' + sReveal.runner.maxHp +
      ' TP ' + sReveal.runner.maxTp +
      ' LP ' + sReveal.runner.lp +
      ' | stance: ' + sHiddenMods.publicStanceLabel + ' -> ' + sReveal.modifiersAfter.publicStanceLabel +
      ' | ledger intact: true'
  );
  console.log('');
  console.log('All Slice 2 combat state machine & Arbiter aggro assertions passed.');
}

runSlice2Tests();
