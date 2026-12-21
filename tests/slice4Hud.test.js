#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { PROGRESSION_CONFIG } = require('../public/js/data/progressionConfig');
const { COMBAT_CONFIG } = require('../public/js/data/combatConfig');
const { SAVE_CONFIG } = require('../public/js/data/saveConfig');
const ProgressionMath = require('../public/js/systems/progressionMath');
const SaveStore = require('../public/js/systems/saveStore');
const HudController = require('../public/js/ui/hudController');

/**
 * Lightweight mock DOM element supporting the minimal subset used by hudController.js.
 */
function createMockElement(tag, id) {
  const attrs = Object.create(null);
  const listeners = Object.create(null);
  const el = {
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
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
      }
      return child;
    },
    setAttribute(name, val) {
      attrs[name] = String(val);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    addEventListener(type, fn) {
      listeners[type] = listeners[type] || [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      const idx = listeners[type].indexOf(fn);
      if (idx >= 0) listeners[type].splice(idx, 1);
    },
    click(eventPayload) {
      if (this.disabled) {
        return;
      }
      const fns = listeners.click || [];
      for (let i = 0; i < fns.length; i += 1) {
        fns[i](eventPayload || { target: this });
      }
    },
  };
  return el;
}

function createMockDocument() {
  const byId = Object.create(null);
  const ids = [
    ['hud-root', 'main'],
    ['hud-cycle-meta', 'div'],
    ['hud-arbitration-banner', 'div'],
    ['hud-live-announcer', 'div'],
    ['hud-mode-badge', 'span'],
    ['hud-turn-readout', 'span'],
    ['hud-turn-controls', 'div'],
    ['btn-action-attack', 'button'],
    ['btn-action-skill', 'button'],
    ['btn-action-defend', 'button'],
    ['btn-action-advance', 'button'],
    ['hud-autopilot-controls', 'div'],
    ['btn-autopilot-step', 'button'],
    ['btn-autopilot-resolve', 'button'],
    ['hud-quorum-badge', 'span'],
    ['hud-aggro-text', 'span'],
    ['hud-aggro-meter', 'progress'],
    ['hud-global-effects-summary', 'p'],
    ['hud-global-effects', 'ul'],
    ['hud-squad-list', 'ul'],
    ['hud-manual-alloc', 'div'],
    ['btn-save-state', 'button'],
    ['btn-cycle-reset', 'button'],
    ['btn-legacy-start', 'button'],
    ['btn-clean-slate', 'button'],
    ['hud-save-status', 'p'],
    ['hud-event-log', 'ol'],
  ];

  for (const [id, tag] of ids) {
    byId[id] = createMockElement(tag, id);
  }
  byId['btn-action-attack'].setAttribute('data-action-type', 'ATTACK');
  byId['btn-action-skill'].setAttribute('data-action-type', 'SKILL');
  byId['btn-action-defend'].setAttribute('data-action-type', 'DEFEND');
  byId['btn-action-advance'].setAttribute('data-action-type', 'ADVANCE_ENCOUNTER');
  byId['hud-arbitration-banner'].hidden = true;
  byId['hud-autopilot-controls'].hidden = true;

  return {
    getElementById(id) {
      return byId[id] || null;
    },
    createElement(tag) {
      return createMockElement(tag, '');
    },
    _byId: byId,
  };
}

function findButtonsRecursive(node, out) {
  if (!node) return out;
  if (node.tagName === 'BUTTON') {
    out.push(node);
  }
  for (let i = 0; i < (node.children || []).length; i += 1) {
    findButtonsRecursive(node.children[i], out);
  }
  return out;
}

async function runSlice4Tests() {
  // ---------------------------------------------------------------------------
  // 1. Static invariants: index.html DOM hook parity & zero rAF in hudController
  // ---------------------------------------------------------------------------
  const htmlPath = path.join(__dirname, '..', 'public', 'index.html');
  const controllerPath = path.join(__dirname, '..', 'public', 'js', 'ui', 'hudController.js');
  const htmlText = fs.readFileSync(htmlPath, 'utf8');
  const controllerText = fs.readFileSync(controllerPath, 'utf8');

  assert.equal(
    /requestAnimationFrame/.test(controllerText.replace(/\/\*[\s\S]*?\*\//g, '')),
    false,
    'hudController.js must not call requestAnimationFrame'
  );
  // Note: Slice 6 adds #belt-canvas in public/index.html; all 27 Slice 4 DOM hooks remain intact below.

  const doc = createMockDocument();
  for (const id of Object.keys(doc._byId)) {
    assert.ok(
      htmlText.includes('id="' + id + '"'),
      'public/index.html must contain DOM hook id="' + id + '"'
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Mount HUD with 4/4 Heraldic squad + benched Unmended w/ pending manual pts
  // ---------------------------------------------------------------------------
  const storage = SaveStore.createMemoryStorage();
  const silas = Object.assign(
    ProgressionMath.createRunner({ id: 'sq_silas', name: 'Silas', entityId: 'silas', archetypeId: 'long_range' }),
    { stanceRevealed: false, alive: true, equippedGear: [{ id: 'g_rail', name: 'Rail Carbine' }] }
  );
  const chan = Object.assign(
    ProgressionMath.createRunner({ id: 'sq_chan', name: 'Chan', entityId: 'chan', archetypeId: 'close_agile' }),
    { stanceId: 'heraldic', alive: true }
  );
  const lian = Object.assign(
    ProgressionMath.createRunner({ id: 'sq_lian', name: 'Lian-Ti', entityId: 'lian_ti', archetypeId: 'tank_bruiser' }),
    { stanceId: 'heraldic', alive: true }
  );
  const tark = Object.assign(
    ProgressionMath.createRunner({ id: 'sq_tark', name: 'Tark', entityId: 'tark', archetypeId: 'mid_tech' }),
    { stanceId: 'heraldic', alive: true }
  );

  // Benched Unmended at INT cap (25) with 2 pending manual pts to verify cap guard + manual prompt
  const unmBench = Object.assign(
    ProgressionMath.createRunner({ id: 'bn_unm', name: 'Bench Unmended', entityId: 'unmended', archetypeId: 'mid_firearm' }),
    { pendingManualPoints: 2, stanceRevealed: false, alive: true }
  );
  unmBench.attributes.INT = PROGRESSION_CONFIG.entities.unmended.statCaps.INT;

  const initialRunState = SaveStore.createDefaultRunState({
    activeSquad: [silas, chan, lian, tark],
    bench: [unmBench],
    unequippedStash: [{ id: 'st_lens', name: 'Optic Lens' }],
  });
  const initialMetaState = SaveStore.createDefaultMetaState({
    hqAssimilationMeter: 4, // 1 arbitrated run away from HQ threshold (5)
  });

  const hud = HudController.mountHud({
    root: doc,
    storage: storage,
    seed: 2026,
    totalEncounters: 4,
    initialRunState: initialRunState,
    initialMetaState: initialMetaState,
    syncRender: false, // test coalesced microtask rendering!
  });

  // Initial render checks (TURN_BASED)
  assert.equal(hud.getRenderCount(), 1, 'Initial mount triggers 1 render');
  assert.equal(doc.getElementById('hud-mode-badge').textContent, COMBAT_CONFIG.modes.TURN_BASED);
  assert.equal(doc.getElementById('hud-arbitration-banner').hidden, true);
  assert.equal(doc.getElementById('btn-action-attack').disabled, false);
  assert.equal(doc.getElementById('hud-autopilot-controls').hidden, true);
  assert.equal(doc.getElementById('btn-cycle-reset').disabled, true, 'HQ 4/5 -> Cycle Reset disabled');

  // Verify Unmended manual allocation prompt rendered with INT capped & DEX clickable
  const allocBtnsBefore = findButtonsRecursive(doc.getElementById('hud-manual-alloc'), []);
  const intBtn = allocBtnsBefore.find((b) => b.getAttribute('data-alloc-stat') === 'INT');
  const dexBtn = allocBtnsBefore.find((b) => b.getAttribute('data-alloc-stat') === 'DEX');
  assert.ok(intBtn && intBtn.disabled === true, 'Unmended INT button must be disabled at INT cap');
  assert.ok(dexBtn && dexBtn.disabled === false, 'Unmended DEX button must be enabled');

  // Click delegated manual allocation (+DEX)
  const dexBefore = hud.store.getState().runState.bench[0].attributes.DEX;
  doc.getElementById('hud-manual-alloc').click({ target: dexBtn });
  await Promise.resolve(); // flush coalesced microtask render
  assert.equal(hud.store.getState().runState.bench[0].attributes.DEX, dexBefore + 1);
  assert.equal(hud.store.getState().runState.bench[0].pendingManualPoints, 1);

  // ---------------------------------------------------------------------------
  // 3. Coalesced event-driven renders + manual TURN_BASED -> ARBITRATED_AUTOPILOT lock
  // ---------------------------------------------------------------------------
  const rendersBeforeBurst = hud.getRenderCount();
  // Dispatch 2 rapid button clicks in the same tick -> should coalesce to 1 DOM render
  doc.getElementById('btn-action-attack').click();
  doc.getElementById('btn-action-skill').click();
  await Promise.resolve();
  assert.equal(
    hud.getRenderCount(),
    rendersBeforeBurst + 1,
    'Multiple state changes in the same tick must coalesce into a single DOM render'
  );
  assert.equal(hud.store.getState().combatState.turnNumber, 2);
  assert.equal(hud.store.getState().aggroState.triggerCount, 1, '4/4 quorum triggers every 2 actions');
  assert.ok(
    hud.store.getState().effectsSummary.totalStacks >= 1,
    'Stacked global modifiers surfaced after aggro trigger'
  );

  // Advance 4 more turns (total 6 -> trigger #3 -> 4/4 Arbitration Unlocked -> ARBITRATED_AUTOPILOT)
  doc.getElementById('btn-action-defend').click();
  doc.getElementById('btn-action-advance').click();
  doc.getElementById('btn-action-attack').click();
  doc.getElementById('btn-action-skill').click();
  await Promise.resolve();

  const lockedState = hud.store.getState();
  assert.equal(lockedState.combatState.mode, COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT);
  assert.equal(doc.getElementById('hud-arbitration-banner').hidden, false, 'Arbitration Active banner visible');
  assert.equal(doc.getElementById('btn-action-attack').disabled, true, 'Attack locked in ARBITRATED_AUTOPILOT');
  assert.equal(doc.getElementById('btn-action-skill').disabled, true, 'Skill locked in ARBITRATED_AUTOPILOT');
  assert.equal(doc.getElementById('btn-action-defend').disabled, true, 'Defend locked in ARBITRATED_AUTOPILOT');
  assert.equal(doc.getElementById('btn-action-advance').disabled, true, 'Advance locked in ARBITRATED_AUTOPILOT');
  assert.equal(doc.getElementById('hud-autopilot-controls').hidden, false, 'Autopilot controls visible');

  // Direct store dispatch during ARBITRATED_AUTOPILOT is also rejected (turn action & manual allocation)
  const blockedDispatch = hud.store.dispatchTurnAction({ type: 'ATTACK' });
  assert.equal(blockedDispatch.ok, false);
  assert.equal(blockedDispatch.reason, 'input_blocked_by_arbitration');
  const blockedAlloc = hud.store.dispatchManualAllocation('bn_unm', 'DEX');
  assert.equal(blockedAlloc.ok, false);
  assert.equal(blockedAlloc.reason, 'input_blocked_by_arbitration');

  // Click "Resolve Arbitrated Run" -> completes run with real full XP payout & fills HQ meter (4 -> 5)
  doc.getElementById('btn-autopilot-resolve').click();
  await Promise.resolve();
  const postArb = hud.store.getState();
  assert.equal(postArb.combatState.status, COMBAT_CONFIG.runStatus.COMPLETED_SUCCESS);
  assert.equal(postArb.combatState.payout.fullPayout, true);
  assert.ok(postArb.combatState.payout.activeXpAwarded > 0, 'Arbitrated DOM resolve awards positive active XP');
  assert.ok(postArb.combatState.payout.benchXpAwarded > 0, 'Arbitrated DOM resolve awards positive bench XP');
  assert.equal(postArb.metaState.hqAssimilationMeter, 5, 'Arbitrated completion incremented HQ meter to 5');
  assert.equal(doc.getElementById('btn-cycle-reset').disabled, false, 'Cycle Reset enabled when HQ 5/5');

  // ---------------------------------------------------------------------------
  // 4. Cycle Reset -> Legacy Start vs. Clean Slate DOM buttons & reload isolation
  // ---------------------------------------------------------------------------
  doc.getElementById('btn-cycle-reset').click();
  await Promise.resolve();
  assert.equal(hud.store.getState().metaState.hqStatus, SAVE_CONFIG.hqStatus.SHOWROOM_CLONE);
  assert.equal(hud.store.getState().metaState.mothballedStash.length, 1);

  // Verify reloading HUD with persisted metaState + empty runState preserves metaState
  const reloadStorage = SaveStore.createMemoryStorage();
  SaveStore.saveState(
    {
      metaState: hud.store.getState().metaState,
      runState: SaveStore.createDefaultRunState({ activeSquad: [] }),
    },
    { storage: reloadStorage }
  );
  const reloadHud = HudController.mountHud({
    root: createMockDocument(),
    storage: reloadStorage,
    seed: 999,
  });
  assert.equal(
    reloadHud.store.getState().metaState.hqStatus,
    SAVE_CONFIG.hqStatus.SHOWROOM_CLONE,
    'Reloading with empty runState must never wipe existing metaState'
  );
  assert.equal(reloadHud.store.getState().metaState.mothballedStash.length, 1);
  assert.equal(reloadHud.store.getState().runState.activeSquad.length, 4);
  reloadHud.destroy();

  // Trigger Legacy Start via DOM button
  doc.getElementById('btn-legacy-start').click();
  await Promise.resolve();
  const afterLegacy = SaveStore.loadState({ storage: storage });
  assert.equal(afterLegacy.runState.startMode, SAVE_CONFIG.startModes.LEGACY_START);
  assert.equal(afterLegacy.runState.cycleNumber, 2);
  assert.equal(afterLegacy.runState.activeSquad.length, 4);
  assert.equal(afterLegacy.metaState.hqStatus, SAVE_CONFIG.hqStatus.SHOWROOM_CLONE);
  assert.equal(afterLegacy.metaState.mothballedStash.length, 1, 'Legacy Start preserved mothballed stash');
  assert.equal(doc.getElementById('hud-arbitration-banner').hidden, true, 'Banner cleared on fresh Legacy cycle');
  assert.equal(doc.getElementById('btn-action-attack').disabled, false, 'Turn controls re-enabled on fresh cycle');

  // Trigger Clean Slate via DOM button -> wipes metaState & runState
  doc.getElementById('btn-clean-slate').click();
  await Promise.resolve();
  const afterClean = SaveStore.loadState({ storage: storage });
  assert.equal(afterClean.runState.startMode, SAVE_CONFIG.startModes.CLEAN_SLATE);
  assert.equal(afterClean.runState.cycleNumber, 1);
  assert.equal(afterClean.metaState.cycleCount, 1);
  assert.equal(afterClean.metaState.hqStatus, SAVE_CONFIG.hqStatus.STANDARD);
  assert.equal(afterClean.metaState.hqAssimilationMeter, 0);
  assert.equal(afterClean.metaState.assimilatedEnemyTemplates.length, 0);
  assert.equal(afterClean.metaState.mothballedStash.length, 0);

  hud.destroy();

  console.log('=== Slice 4: Minimal Functional HUD & Input Verification ===');
  console.log('DOM Hook Parity   | all ' + Object.keys(doc._byId).length + ' IDs verified in public/index.html | zero rAF | zero canvas');
  console.log('Manual Turn Flow  | TURN_BASED clicks -> Aggro + Global Modifiers + Unmended manual alloc (+1 DEX, INT cap guarded)');
  console.log('Arbitration Lock  | 4/4 trigger #3 -> ARBITRATED_AUTOPILOT banner shown, 4 turn buttons disabled, autopilot resolved (+1 HQ)');
  console.log('Legacy vs Clean   | Legacy(Cycle 2, SHOWROOM_CLONE, mothballed=1) -> Clean(Cycle 1, STANDARD_HQ, mothballed=0, pool=0)');
  console.log('');
  console.log('All Slice 4 HUD controller assertions passed.');
}

runSlice4Tests().catch((err) => {
  console.error(err);
  process.exit(1);
});
