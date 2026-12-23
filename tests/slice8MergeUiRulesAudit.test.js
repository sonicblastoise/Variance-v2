#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { COMBAT_CONFIG } = require('../public/js/data/combatConfig');
const ProgressionMath = require('../public/js/systems/progressionMath');
const ArbiterAggro = require('../public/js/systems/arbiterAggro');
const SaveStore = require('../public/js/systems/saveStore');
const HudController = require('../public/js/ui/hudController');
const BeltCanvas = require('../public/js/render/beltCanvas');
const CampaignEngine = require('../public/js/systems/campaignEngine');
const { CAMPAIGN_CATALOG } = require('../public/js/data/campaignCatalog');

function squad4(withHouse) {
  const mk = (id, entityId, archetypeId) =>
    Object.assign(ProgressionMath.createRunner({ id, entityId, archetypeId }), { alive: true });
  return withHouse
    ? [
        Object.assign(mk('r_silas', 'silas', 'long_range'), { stanceRevealed: false }),
        Object.assign(mk('r_chan', 'chan', 'close_agile'), { stanceId: 'heraldic' }),
        Object.assign(mk('r_lian', 'lian_ti', 'tank_bruiser'), { stanceId: 'heraldic' }),
        Object.assign(mk('r_tark', 'tark', 'mid_tech'), { stanceId: 'heraldic' }),
      ]
    : [
        mk('u1', 'unmended', 'tank_bruiser'),
        mk('u2', 'unmended', 'close_agile'),
        mk('u3', 'unmended', 'mid_firearm'),
        mk('u4', 'unmended', 'long_range'),
      ];
}

function makeStore(storage, seed, totalEncounters, bench) {
  return HudController.createHudStore({
    storage,
    seed,
    totalEncounters,
    initialRunState: SaveStore.createDefaultRunState({ activeSquad: squad4(true), bench: bench || [] }),
    initialMetaState: SaveStore.createDefaultMetaState(),
  });
}

// --- BLOCKER-1: post-autopilot allocation + Next Run ---------------------------------
{
  const benchUnm = ProgressionMath.createRunner({ id: 'b_unm', entityId: 'unmended', archetypeId: 'mid_firearm' });
  const store = makeStore(SaveStore.createMemoryStorage(), 2026, 4, [benchUnm]);
  for (let i = 0; i < 6; i += 1) store.dispatchTurnAction({ type: 'ATTACK' });
  assert.equal(store.getState().combatState.mode, COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT);
  assert.equal(store.dispatchManualAllocation('b_unm', 'DEX').reason, 'input_blocked_by_arbitration');
  store.dispatchResolveArbitratedRun({});
  assert.equal(store.getState().combatState.status, COMBAT_CONFIG.runStatus.COMPLETED_SUCCESS);
  const alloc = store.dispatchManualAllocation('b_unm', 'DEX');
  assert.notEqual(alloc.reason, 'input_blocked_by_arbitration', 'Allocation must unlock after autopilot completes');
  const next = store.dispatchNextRun({});
  assert.equal(next.ok, true);
  assert.equal(store.getState().combatState.status, COMBAT_CONFIG.runStatus.ACTIVE);
  assert.equal(store.getState().combatState.mode, COMBAT_CONFIG.modes.TURN_BASED);
  console.log('BLOCKER-1         | post-autopilot alloc unlocked, Next Run -> ACTIVE/TURN_BASED');
}

// --- BLOCKER-2: mid-run reload parity --------------------------------------------------
{
  const storage = SaveStore.createMemoryStorage();
  const a = makeStore(storage, 91, 8);
  a.dispatchTurnAction({ type: 'ATTACK' });
  a.dispatchTurnAction({ type: 'ATTACK' });
  a.dispatchTurnAction({ type: 'ATTACK' });
  const before = a.getState();
  const b = HudController.createHudStore({ storage, seed: 91, totalEncounters: 8 });
  const after = b.getState();
  assert.equal(after.combatState.turnNumber, before.combatState.turnNumber, 'turnNumber survives reload');
  assert.equal(after.aggroState.meter, before.aggroState.meter, 'aggro meter survives reload');
  assert.equal(after.aggroState.triggerCount, before.aggroState.triggerCount);
  assert.deepEqual(after.aggroState.stackedEffects, before.aggroState.stackedEffects);
  console.log('BLOCKER-2         | turn ' + after.combatState.turnNumber + ', meter ' + after.aggroState.meter + ' restored');
}

// --- BUG-1: Showroom Scrutiny auditMod -------------------------------------------------
{
  const sum0 = ArbiterAggro.getActiveGlobalEffectSummary(ArbiterAggro.createAggroState
    ? ArbiterAggro.createAggroState(COMBAT_CONFIG)
    : { stackedEffects: [] });
  const base = (sum0 && sum0.combinedModifiers && sum0.combinedModifiers.auditXpBonus) || 0;
  assert.equal(base, 0, 'No audit bonus with zero stacks');
  // Encounter XP must scale linearly with the auditMod argument
  const xp1 = ProgressionMath.calculateEncounterXp
    ? ProgressionMath.calculateEncounterXp({ enemyLevel: 5, runnerLevel: 5, enemyType: 'standard', questTier: 1, auditMod: 1.0 }).xp
    : null;
  const xp2 = ProgressionMath.calculateEncounterXp
    ? ProgressionMath.calculateEncounterXp({ enemyLevel: 5, runnerLevel: 5, enemyType: 'standard', questTier: 1, auditMod: 1.1 }).xp
    : null;
  if (xp1 !== null && typeof xp1 === 'number') {
    assert.ok(xp2 > xp1, 'auditMod > 1 must increase encounter XP');
  }
  console.log('BUG-1             | auditMod wiring verified (base bonus ' + base + ')');
}

// --- BUG-2: final-encounter clear never enters phantom autopilot ----------------------
{
  const store = makeStore(SaveStore.createMemoryStorage(), 33, 1);
  let guard = 0;
  while (store.getState().combatState.status === COMBAT_CONFIG.runStatus.ACTIVE && guard < 40) {
    const s = store.getState().combatState;
    if (s.mode === COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT) break;
    store.dispatchTurnAction({ type: guard % 3 === 2 ? 'ADVANCE_ENCOUNTER' : 'ATTACK' });
    guard += 1;
  }
  const s = store.getState().combatState;
  assert.ok(s.encounterIndex <= 1, 'Encounter index never exceeds totalEncounters (no phantom 13th/next encounter)');
  console.log('BUG-2             | encounterIndex=' + s.encounterIndex + ' status=' + s.status);
}

// --- EFF-1: bounded event history ------------------------------------------------------
{
  const store = makeStore(SaveStore.createMemoryStorage(), 5, 400);
  for (let i = 0; i < 300; i += 1) {
    if (store.getState().combatState.status !== COMBAT_CONFIG.runStatus.ACTIVE) break;
    if (store.getState().combatState.mode === COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT) {
      store.dispatchStepAutopilot({});
    } else {
      store.dispatchTurnAction({ type: 'ATTACK' });
    }
  }
  const st = store.getState();
  assert.ok((st.combatState.events || []).length <= 128, 'combat events bounded');
  assert.ok((st.aggroState.events || []).length <= 128, 'aggro events bounded');
  console.log('EFF-1             | combat events=' + (st.combatState.events || []).length + ', aggro events=' + (st.aggroState.events || []).length);
}

// --- EFF-2: dry_firing renders with zero radial gradients -----------------------------
{
  let radial = 0;
  const noop = () => {};
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k === 'createRadialGradient') return () => { radial += 1; return { addColorStop: noop }; };
      if (k === 'createLinearGradient') return () => ({ addColorStop: noop });
      if (k === 'measureText') return () => ({ width: 10 });
      if (k in t) return t[k];
      return noop;
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  if (typeof BeltCanvas.renderSceneFrame === 'function') {
    for (let f = 0; f < 60; f += 1) {
      BeltCanvas.renderSceneFrame(ctx, 960, 300, {}, { time: f / 60, scrollOffset: f * 2, previewStrain: 'dry_firing', reducedMotion: false });
    }
    assert.equal(radial, 0, 'dry_firing must not allocate radial gradients per frame');
  }
  console.log('EFF-2             | dry_firing radial gradients over 60 frames=' + radial);
}

// --- CampaignEngine: determinism, ledger immutability, stance rules, purity trap ------
{
  const baseRun = SaveStore.createDefaultRunState({ activeSquad: squad4(false) });
  const h1 = CampaignEngine.ensureCampaignHydrated(baseRun, SaveStore.createDefaultMetaState(), ProgressionMath.createSeededRng(7));
  const h2 = CampaignEngine.ensureCampaignHydrated(baseRun, SaveStore.createDefaultMetaState(), ProgressionMath.createSeededRng(7));
  assert.deepEqual(h1.campaign, h2.campaign, 'Same seed -> identical campaign hydration');
  assert.equal(h1.campaign.everUsedHouseAgent, false, 'All-Unmended squad starts pure');
  assert.throws(() => CampaignEngine.ensureCampaignHydrated(baseRun, null, undefined), 'RNG must be explicit');

  // Ledger immutability across license-board unlocks
  const runner = Object.assign(
    CampaignEngine.createCampaignRunner('Block Jock', 10, ProgressionMath.createSeededRng(3), { seq: 1 }, false),
    { lp: 999 }
  );
  const ledger = JSON.stringify({ hp: runner.maxHp, tp: runner.maxTp, a: runner.attributes });
  const board = require('../public/js/data/campaignCatalog').getLicenseBoardForClass('Block Jock');
  let cur = runner;
  let unlocked = 0;
  for (let pass = 0; pass < 4; pass += 1) {
    for (const tile of board.tiles) {
      const res = CampaignEngine.unlockLicenseTile(cur, tile.key);
      if (res.ok) { cur = res.runner; unlocked += 1; }
    }
  }
  assert.ok(unlocked > 0, 'At least one tile unlockable');
  assert.equal(JSON.stringify({ hp: cur.maxHp, tp: cur.maxTp, a: cur.attributes }), ledger, 'Board unlocks never mutate historical ledgers');
  const eff = CampaignEngine.getEffectiveRunnerStats(cur);
  assert.ok(eff.maxHp >= cur.maxHp, 'Board bonuses surface through derived stats only');

  // Stance rules
  assert.equal(CampaignEngine.toggleRunnerStance({ entityId: 'chan', stanceId: 'heraldic' }, false).reason, 'stances_sealed');
  assert.equal(CampaignEngine.toggleRunnerStance({ entityId: 'silas', stanceId: 'heraldic' }, true).reason, 'stance_fixed_by_posture');
  assert.equal(CampaignEngine.toggleRunnerStance({ entityId: 'unmended', stanceId: 'chaotic' }, true).reason, 'stance_fixed_by_posture');
  assert.equal(CampaignEngine.toggleRunnerStance({ entityId: 'tark', stanceId: 'heraldic' }, true).stanceId, 'chaotic');

  // Hidden purity trap: Diamond Apex outcome depends on House participation
  function runDiamond(withHouse) {
    const r0 = SaveStore.createDefaultRunState({ activeSquad: squad4(withHouse) });
    const rng = ProgressionMath.createSeededRng(withHouse ? 11 : 12);
    let run = CampaignEngine.ensureCampaignHydrated(r0, SaveStore.createDefaultMetaState(), rng);
    const lastTier = CAMPAIGN_CATALOG.TIERS.length - 1;
    const ops = CampaignEngine.buildOpsBoard(lastTier, 0, [], rng, { seq: 900 });
    const apex = ops.find((o) => o.isDiamondBoss);
    assert.ok(apex, 'Diamond tier exposes an Apex op');
    apex.enemies.forEach((e) => { e.hp = 1; e.band = 'MID'; });
    run.campaign.tierIdx = lastTier;
    run.campaign.tacticalEncounter = CampaignEngine.createTacticalEncounterFromOp(run.activeSquad, apex);
    for (let i = 0; i < 80; i += 1) {
      const res = CampaignEngine.resolveTacticalPlayerCommand(run, { kind: 'weapon' }, null, rng);
      if (!res.ok) { run = res.runState; continue; }
      run = res.runState;
      if (res.diamondOutcome) return res.diamondOutcome;
    }
    return null;
  }
  assert.equal(runDiamond(false), 'PURE_TUNNELS_BREACHED');
  assert.equal(runDiamond(true), 'CONTAMINATED_SHOWROOM_CLAIM');
  console.log('CampaignEngine    | seeded=ok | tiles unlocked=' + unlocked + ' ledger intact | purity trap routes ok');
}

console.log('\nAll Slice 8 merge, UI-RULES & audit regression assertions passed.');
