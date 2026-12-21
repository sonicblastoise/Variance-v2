#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { PROGRESSION_CONFIG } = require('../public/js/data/progressionConfig');
const { COMBAT_CONFIG } = require('../public/js/data/combatConfig');
const { SAVE_CONFIG } = require('../public/js/data/saveConfig');
const ProgressionMath = require('../public/js/systems/progressionMath');
const SaveStore = require('../public/js/systems/saveStore');
const HudController = require('../public/js/ui/hudController');
const BeltCanvas = require('../public/js/render/beltCanvas');

function make4Of4Squad() {
  return [
    Object.assign(
      ProgressionMath.createRunner({ id: 'r_silas', entityId: 'silas', archetypeId: 'long_range' }),
      { stanceRevealed: false, alive: true }
    ),
    Object.assign(
      ProgressionMath.createRunner({ id: 'r_chan', entityId: 'chan', archetypeId: 'close_agile' }),
      { stanceId: 'heraldic', alive: true }
    ),
    Object.assign(
      ProgressionMath.createRunner({ id: 'r_lian', entityId: 'lian_ti', archetypeId: 'tank_bruiser' }),
      { stanceId: 'heraldic', alive: true }
    ),
    Object.assign(
      ProgressionMath.createRunner({ id: 'r_tark', entityId: 'tark', archetypeId: 'mid_tech' }),
      { stanceId: 'heraldic', alive: true }
    ),
  ];
}

function createMockDocWithCreateCounter() {
  let createCount = 0;
  const byId = Object.create(null);

  function makeEl(tag, id) {
    const attrs = Object.create(null);
    const listeners = Object.create(null);
    return {
      tagName: String(tag || 'div').toUpperCase(),
      id: id || '',
      className: '',
      textContent: '',
      hidden: false,
      disabled: false,
      type: '',
      max: 100,
      value: 0,
      children: [],
      get firstChild() {
        return this.children.length > 0 ? this.children[0] : null;
      },
      appendChild(c) {
        this.children.push(c);
        return c;
      },
      removeChild(c) {
        const idx = this.children.indexOf(c);
        if (idx >= 0) this.children.splice(idx, 1);
        return c;
      },
      setAttribute(k, v) {
        attrs[k] = String(v);
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
      },
      addEventListener(t, fn) {
        listeners[t] = listeners[t] || [];
        listeners[t].push(fn);
      },
      removeEventListener(t, fn) {
        if (!listeners[t]) return;
        const idx = listeners[t].indexOf(fn);
        if (idx >= 0) listeners[t].splice(idx, 1);
      },
    };
  }

  const ids = [
    'hud-root', 'hud-cycle-meta', 'hud-arbitration-banner', 'hud-live-announcer',
    'hud-mode-badge', 'hud-turn-readout', 'hud-turn-controls',
    'btn-action-attack', 'btn-action-skill', 'btn-action-defend', 'btn-action-advance',
    'hud-autopilot-controls', 'btn-autopilot-step', 'btn-autopilot-resolve',
    'hud-quorum-badge', 'hud-aggro-text', 'hud-aggro-meter',
    'hud-global-effects-summary', 'hud-global-effects',
    'hud-squad-list', 'hud-manual-alloc',
    'btn-save-state', 'btn-cycle-reset', 'btn-legacy-start', 'btn-clean-slate',
    'hud-save-status', 'hud-event-log',
  ];
  for (const id of ids) {
    byId[id] = makeEl('div', id);
  }

  return {
    getElementById(id) {
      return byId[id] || null;
    },
    createElement(tag) {
      createCount += 1;
      return makeEl(tag, '');
    },
    getCreateCount() {
      return createCount;
    },
    resetCreateCount() {
      createCount = 0;
    },
  };
}

function createCountingMockCanvas2d() {
  let gradientCalls = 0;
  let measureCalls = 0;
  const noop = function () {};
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    save: noop,
    restore: noop,
    clearRect: noop,
    translate: noop,
    setTransform: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
    createLinearGradient() {
      gradientCalls += 1;
      return { addColorStop: noop };
    },
    createRadialGradient() {
      return { addColorStop: noop };
    },
    measureText(text) {
      measureCalls += 1;
      return { width: String(text).length * 6 };
    },
    getStats() {
      return { gradientCalls, measureCalls };
    },
  };
}

function runAuditRegressionTests() {
  // 1. BUG-3: Centralized Arbitration & HQ thresholds in PROGRESSION_CONFIG
  const arbInv = PROGRESSION_CONFIG.invariants.arbitration;
  assert.equal(arbInv.hqMeterThreshold, SAVE_CONFIG.hqAssimilation.meterThreshold);
  assert.equal(arbInv.aggroTriggerThreshold, COMBAT_CONFIG.aggro.triggerThreshold);
  assert.equal(arbInv.arbitrationTriggerCount, COMBAT_CONFIG.aggro.arbitrationTriggerCount);
  assert.equal(arbInv.quorumSize, COMBAT_CONFIG.squad.quorumSize);
  assert.equal(arbInv.quorumRateMultiplier, COMBAT_CONFIG.aggro.quorumRateMultiplier);

  // 2. B1: Multi-step dispatchStepAutopilot vs single-click dispatchResolveArbitratedRun parity + real roster XP/level-ups
  function makeAutopilotReadyStore(seed) {
    const storage = SaveStore.createMemoryStorage();
    const benchUnm = ProgressionMath.createRunner({
      id: 'b_unm',
      entityId: 'unmended',
      archetypeId: 'mid_firearm',
    });
    const store = HudController.createHudStore({
      storage,
      seed,
      totalEncounters: 4,
      initialRunState: SaveStore.createDefaultRunState({
        activeSquad: make4Of4Squad(),
        bench: [benchUnm],
      }),
      initialMetaState: SaveStore.createDefaultMetaState(),
    });
    // 6 actions (with 1 encounter clear) -> encounterIndex=1, triggers Arbitration -> ARBITRATED_AUTOPILOT
    store.dispatchTurnAction({ type: 'ADVANCE_ENCOUNTER' });
    for (let i = 0; i < 5; i += 1) {
      store.dispatchTurnAction({ type: 'ATTACK' });
    }
    assert.equal(store.getState().combatState.mode, COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT);
    assert.equal(store.getState().combatState.encounterIndex, 1);
    return store;
  }

  const resolvedStore = makeAutopilotReadyStore(2026);
  const resSingle = resolvedStore.dispatchResolveArbitratedRun({});
  assert.equal(resSingle.ok, true);

  const steppedStore = makeAutopilotReadyStore(2026);
  let lastStep = null;
  while (steppedStore.getState().combatState.status === COMBAT_CONFIG.runStatus.ACTIVE) {
    lastStep = steppedStore.dispatchStepAutopilot({});
    assert.equal(lastStep.ok, true);
  }

  // Payouts AND actual activeSquad + bench XP/Level/LP/HP ledgers must match identically
  assert.deepEqual(lastStep.payout, resSingle.payout, 'Multi-step and single-resolve autopilot payouts must match');
  assert.ok(
    resolvedStore.getState().runState.activeSquad[0].level >= 2,
    'Active squad must actually receive encounter XP & level up from Arbitrated Autopilot'
  );
  assert.ok(
    resolvedStore.getState().runState.bench[0].xp > 0 || resolvedStore.getState().runState.bench[0].level >= 2,
    'Bench runner must actually receive 0.60x bench share XP during Arbitrated Autopilot'
  );
  assert.deepEqual(
    steppedStore.getState().runState.activeSquad,
    resolvedStore.getState().runState.activeSquad,
    'Multi-step autopilot must produce identical activeSquad ledgers as single-resolve'
  );
  assert.deepEqual(
    steppedStore.getState().runState.bench,
    resolvedStore.getState().runState.bench,
    'Multi-step autopilot must produce identical bench ledgers as single-resolve'
  );

  // 3. B2: Hidden HQ Assimilation meter & threshold never leaked numerically in HUD
  const doc = createMockDocWithCreateCounter();
  const hud = HudController.mountHud({
    root: doc,
    store: resolvedStore,
    syncRender: true,
  });
  const metaText = doc.getElementById('hud-cycle-meta').textContent;
  assert.equal(
    /Assimilation/i.test(metaText),
    false,
    '#hud-cycle-meta must not leak hidden HQ Assimilation meter/threshold: ' + metaText
  );
  assert.equal(
    resolvedStore.getState().eventLog.some((line) => /HQ \+\d|HQ_ASSIMILATION_INCREMENTED/.test(line)),
    false,
    'Event log must not leak numeric HQ Assimilation delta'
  );
  hud.destroy();

  // 4. B3: Mid-run ARBITRATED_AUTOPILOT lock and completed-run status persist across reload
  const persistStorage = SaveStore.createMemoryStorage();
  const midAutoStore = HudController.createHudStore({
    storage: persistStorage,
    seed: 77,
    totalEncounters: 4,
    initialRunState: SaveStore.createDefaultRunState({ activeSquad: make4Of4Squad() }),
    initialMetaState: SaveStore.createDefaultMetaState(),
  });
  for (let i = 0; i < 6; i += 1) {
    midAutoStore.dispatchTurnAction({ type: 'ATTACK' });
  }
  assert.equal(midAutoStore.getState().combatState.mode, COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT);

  // Reload from storage mid-autopilot -> must remain locked in ARBITRATED_AUTOPILOT
  const reloadedAuto = HudController.createHudStore({
    storage: persistStorage,
    seed: 77,
    totalEncounters: 4,
  });
  assert.equal(
    reloadedAuto.getState().combatState.mode,
    COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT,
    'Reloading mid-autopilot must not escape back to TURN_BASED'
  );
  const blockedOnReload = reloadedAuto.dispatchTurnAction({ type: 'ATTACK' });
  assert.equal(blockedOnReload.ok, false);
  assert.equal(blockedOnReload.reason, 'input_blocked_by_arbitration');

  // Complete the arbitrated run and reload again -> must stay COMPLETED_SUCCESS (not reopen ACTIVE)
  reloadedAuto.dispatchResolveArbitratedRun({});
  const reloadedCompleted = HudController.createHudStore({
    storage: persistStorage,
    seed: 77,
    totalEncounters: 4,
  });
  assert.equal(
    reloadedCompleted.getState().combatState.status,
    COMBAT_CONFIG.runStatus.COMPLETED_SUCCESS,
    'Reloading after run completion must preserve terminal run status'
  );
  assert.equal(reloadedCompleted.dispatchTurnAction({ type: 'ATTACK' }).reason, 'run_not_active');

  // 5. BUG-1: dispatchCycleReset clears assimilated roster/stash, locks active combat, and preserves 25% survivors on reload
  const resetStorage = SaveStore.createMemoryStorage();
  const veteranSurvivor = Object.assign(
    ProgressionMath.createRunner({ id: 'vet_unm', name: 'Veteran Unmended', entityId: 'unmended', archetypeId: 'tank_bruiser' }),
    { level: 9, maxHp: 310, alive: true }
  );
  const preResetStore = HudController.createHudStore({
    storage: resetStorage,
    rng: () => 0.10, // < 0.25 -> benched Unmended survives!
    initialRunState: SaveStore.createDefaultRunState({
      activeSquad: make4Of4Squad(),
      bench: [veteranSurvivor],
      unequippedStash: [{ id: 'g_1', name: 'Mothball Candidate' }],
    }),
    initialMetaState: SaveStore.createDefaultMetaState({ hqAssimilationMeter: 5 }),
  });
  const resetOut = preResetStore.dispatchCycleReset({});
  assert.equal(resetOut.ok, true);
  assert.equal(preResetStore.getState().runState.activeSquad.length, 0, 'Assimilated squad cleared from runState');
  assert.equal(preResetStore.getState().runState.unequippedStash.length, 0, 'Mothballed stash cleared from runState');
  assert.equal(preResetStore.dispatchTurnAction({ type: 'ATTACK' }).ok, false, 'Turn actions locked until Legacy/Clean start');

  // Simulate browser reload right after Cycle Reset before clicking Legacy Start
  const reloadedAfterReset = HudController.createHudStore({
    storage: resetStorage,
    seed: 101,
  });
  assert.equal(reloadedAfterReset.getState().runState.startMode, SAVE_CONFIG.startModes.LEGACY_START);
  assert.equal(reloadedAfterReset.getState().runState.activeSquad[0].id, 'vet_unm', '25% surviving Unmended preserved across reload');
  assert.equal(reloadedAfterReset.getState().runState.activeSquad[0].maxHp, 310);
  assert.equal(reloadedAfterReset.getState().metaState.mothballedStash.length, 1, 'Stash not double-mothballed');

  // 6. BUG-2: Deterministic dispatchNextRun runId & site naming (no Date.now())
  function runTwoRunsForSite(seed) {
    const st = HudController.createHudStore({
      storage: SaveStore.createMemoryStorage(),
      seed,
      totalEncounters: 1,
      initialRunState: SaveStore.createDefaultRunState({ activeSquad: make4Of4Squad() }),
      initialMetaState: SaveStore.createDefaultMetaState(),
    });
    st.dispatchTurnAction({ type: 'ADVANCE_ENCOUNTER' });
    const next = st.dispatchNextRun();
    assert.equal(next.ok, true);
    return {
      runId: next.state.combatState.runId,
      siteName: next.state.presentation.site.name,
    };
  }
  const detA = runTwoRunsForSite(4040);
  const detB = runTwoRunsForSite(4040);
  assert.equal(detA.runId, 'cycle_1_run_2');
  assert.deepEqual(detA, detB, 'dispatchNextRun must produce deterministic runId and site name');

  // 7. EFF-1..3: Hot-path DOM subtree skip & 60fps canvas gradient/measureText caching
  const effDoc = createMockDocWithCreateCounter();
  const effHud = HudController.mountHud({
    root: effDoc,
    storage: SaveStore.createMemoryStorage(),
    seed: 2026,
    totalEncounters: 12,
    syncRender: true,
  });
  effDoc.resetCreateCount();
  // Non-leveling ATTACK on starter Unmended squad (no Silas => 0 aggro triggers, no stat change, only 2 log items added)
  effHud.store.dispatchTurnAction({ type: 'ATTACK' });
  const createdOnIdleTurn = effDoc.getCreateCount();
  assert.ok(
    createdOnIdleTurn <= 6,
    'Non-leveling turn should only rebuild event log items (skipping squad/alloc/effects DOM rebuilds), created=' + createdOnIdleTurn
  );

  const mockCtx = createCountingMockCanvas2d();
  const brightSnap = Object.assign({}, effHud.store.getState(), {
    metaState: Object.assign({}, effHud.store.getState().metaState, { hqStatus: 'SHOWROOM_CLONE' }),
  });
  for (let frame = 0; frame < 120; frame += 1) {
    BeltCanvas.renderSceneFrame(mockCtx, 960, 300, brightSnap, {
      time: frame * (1 / 60),
      scrollOffset: frame * 2,
      lungeImpulse: 0,
      hammerImpulse: 0,
      reducedMotion: false,
    });
  }
  const canvasStats = mockCtx.getStats();
  assert.equal(
    canvasStats.gradientCalls,
    2,
    '120 frames at fixed height/cleanliness must allocate only 2 cached linear gradients, got ' + canvasStats.gradientCalls
  );
  assert.ok(
    canvasStats.measureCalls <= 6,
    '120 frames must cache unit tag measureText calls (<=6 unique tags), got ' + canvasStats.measureCalls
  );
  effHud.destroy();

  console.log('=== Slice 7: Audit & Efficiency Regression Suite ===');
  console.log('B1 Autopilot XP   | Step-by-step == Resolve payout (' + resSingle.payout.activeXpAwarded + ' XP) & real squad/bench level-ups applied');
  console.log('B2 Hidden Meter   | #hud-cycle-meta & event log leak 0 numeric HQ meter/threshold strings');
  console.log('B3 Reload Lock    | Mid-autopilot & completed-run states persist across browser reload');
  console.log('BUG-1..3          | Post-reset roster cleared + survivor reload ok | deterministic runId=' + detA.runId + ' | config thresholds unified');
  console.log('EFF-1..3          | Non-leveling turn DOM nodes=' + createdOnIdleTurn + ' | 120-frame gradients=' + canvasStats.gradientCalls + ', measureText=' + canvasStats.measureCalls);
  console.log('');
  console.log('All Slice 7 audit & efficiency regression assertions passed.');
}

runAuditRegressionTests();
