/**
 * campaignOverlay.js — UI-RULES Compliant 3-Region Tactical HUD & Tier-3 Mezzanine Drawer
 *
 * Enforces UI-RULES:
 * - >= 75% unobstructed gameplay viewport; <= 3 persistent combat HUD regions.
 * - Strict 3-Tier Progressive Disclosure:
 *   - Tier 1 (Always Visible): Name, visual HP bar, visual TP bar, Active Turn indicator (no "HP:"/"TP:" labels).
 *   - Tier 2 (Hover / Select): Posture, LP, Faction stamp, Threat/Quorum indicator, Strain icons.
 *   - Tier 3 (<dialog> Inspect / Mezzanine Drawer): Full attributes, 8x8 Class License Board,
 *     Armory & LT Mods, Recruit & Dynamic Exchange, Cycle/Save controls.
 * - Zero raw formulas, internal IDs, or state flags in player-facing UI (all raw telemetry lives in F3).
 * - Active-tab-only DOM updates (zero hidden-tab innerHTML thrashing, zero rAF coupling).
 */
(function (root, factory) {
  let deps = {};
  if (typeof module !== 'undefined' && module.exports) {
    const catMod = require('../data/campaignCatalog');
    deps = {
      PROGRESSION_CONFIG: require('../data/progressionConfig').PROGRESSION_CONFIG,
      COMBAT_CONFIG: require('../data/combatConfig').COMBAT_CONFIG,
      SAVE_CONFIG: require('../data/saveConfig').SAVE_CONFIG,
      NAMES_DATA: require('../data/names').NAMES_DATA,
      CAMPAIGN_CATALOG: catMod.CAMPAIGN_CATALOG,
      getLicenseBoardForClass: catMod.getLicenseBoardForClass,
      ProgressionMath: require('../systems/progressionMath'),
      ArbiterAggro: require('../systems/arbiterAggro'),
      CycleReset: require('../systems/cycleReset'),
      CampaignEngine: require('../systems/campaignEngine'),
    };
  } else if (root) {
    const v = root.Variance || {};
    deps = {
      PROGRESSION_CONFIG: root.PROGRESSION_CONFIG || v.PROGRESSION_CONFIG,
      COMBAT_CONFIG: root.COMBAT_CONFIG || v.COMBAT_CONFIG,
      SAVE_CONFIG: root.SAVE_CONFIG || v.SAVE_CONFIG,
      NAMES_DATA: root.NAMES_DATA || v.NAMES_DATA,
      CAMPAIGN_CATALOG: root.CAMPAIGN_CATALOG || v.CAMPAIGN_CATALOG,
      getLicenseBoardForClass:
        root.getLicenseBoardForClass ||
        (v.CampaignCatalog && v.CampaignCatalog.getLicenseBoardForClass),
      ProgressionMath: root.ProgressionMath || v.ProgressionMath,
      ArbiterAggro: root.ArbiterAggro || v.ArbiterAggro,
      CycleReset: root.CycleReset || v.CycleReset,
      CampaignEngine: root.CampaignEngine || v.CampaignEngine,
    };
  }

  const exported = factory(deps);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.CampaignOverlay = exported;
    root.Variance = root.Variance || {};
    root.Variance.CampaignOverlay = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DEPS) {
  'use strict';

  const STRAIN_GLYPHS = Object.freeze({
    weeping: 'П',
    hammering: 'Ш',
    creep: 'Ц',
    cavitation: 'Щ',
    galling: 'Ж',
    dry_firing: 'Ъ',
  });

  const BAND_SHORT = Object.freeze({
    CLOSE: 'C',
    MID: 'M',
    LONG: 'L',
  });

  function createAudioController() {
    let ctx = null;
    let muted = true; // Quiet by default; user toggles audio explicitly
    function tone(freq, type, dur, vol, slide) {
      if (muted || typeof window === 'undefined') return;
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      try {
        if (!ctx) ctx = new AudioCtor();
        if (ctx.state === 'suspended') ctx.resume();
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type || 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        if (slide) osc.frequency.exponentialRampToValueAtTime(slide, t + dur);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(vol || 0.07, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      } catch (_e) {
        // Ignore autoplay restrictions cleanly
      }
    }
    return {
      isMuted: function () { return muted; },
      toggle: function () { muted = !muted; if (!muted) tone(520, 'triangle', 0.06, 0.06, 680); return muted; },
      click: function () { tone(500, 'triangle', 0.05, 0.05, 640); },
      strike: function () { tone(190, 'sawtooth', 0.11, 0.08, 70); },
      unlock: function () { tone(480, 'sine', 0.12, 0.07, 820); },
      arbiter: function () { tone(840, 'sine', 0.25, 0.08, 420); },
    };
  }

  function clearEl(el) {
    if (!el) return;
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function el(doc, tag, cls, text) {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function openModalSafe(dialogEl) {
    if (!dialogEl) return;
    if (typeof dialogEl.showModal === 'function') {
      if (!dialogEl.open) dialogEl.showModal();
    } else {
      dialogEl.setAttribute('open', '');
    }
  }

  function closeModalSafe(dialogEl) {
    if (!dialogEl) return;
    if (typeof dialogEl.close === 'function') {
      if (dialogEl.open) dialogEl.close();
    } else {
      dialogEl.removeAttribute('open');
    }
  }

  function formatPostureDisplay(publicLabel) {
    if (!publicLabel || publicLabel === 'HIDDEN') return 'Sealed';
    if (publicLabel === 'heraldic') return 'Heraldic';
    if (publicLabel === 'unmended' || publicLabel === 'chaotic') return 'Variance';
    return 'Neutral';
  }

  function mountCampaignOverlay(options) {
    const opts = options || {};
    const doc = opts.root || (typeof document !== 'undefined' ? document : null);
    const store = opts.store;
    const beltCanvas = opts.beltCanvas || null;
    if (!doc || !store) {
      throw new Error('mountCampaignOverlay requires { root, store }.');
    }

    const sfx = createAudioController();
    const ui = {
      selectedRunnerId: null,
      hoveredRunnerId: null,
      selectedTileKey: '3,3',
      drawerTab: 'ops',
      armorySub: 'weapons',
      actionPreview: 'weapon',
    };

    // Hydrate campaign state on mount via store's seeded RNG
    store.dispatchCampaignUpdate(function (ctx) {
      const hydrated = DEPS.CampaignEngine.ensureCampaignHydrated(
        ctx.runState,
        ctx.metaState,
        ctx.rng
      );
      return { ok: true, runState: hydrated };
    }, 'CAMPAIGN_HYDRATED');

    const dom = {
      // 3 Persistent Combat Regions
      topStrip: doc.getElementById('tactical-top-strip'),
      siteTitle: doc.getElementById('tac-site-title'),
      turnTrack: doc.getElementById('tac-turn-track'),
      enemyTrack: doc.getElementById('tac-enemy-track'),
      btnOpenDrawer: doc.getElementById('btn-open-mezzanine'),
      lpAlertDot: doc.getElementById('tac-lp-dot'),
      btnAudio: doc.getElementById('btn-audio-toggle'),

      squadStrip: doc.getElementById('tactical-squad-strip'),
      actionBar: doc.getElementById('tactical-action-bar'),

      // Tier 3 Mezzanine & Inspect <dialog>
      drawer: doc.getElementById('mezzanine-drawer'),
      btnCloseDrawer: doc.getElementById('btn-close-mezzanine'),
      drawerCorpTitle: doc.getElementById('drawer-corp-title'),
      drawerCurrency: doc.getElementById('drawer-currency'),
      drawerTabs: doc.getElementById('drawer-tabs'),
      drawerBody: doc.getElementById('drawer-body'),

      // Milestone & Endgame <dialog>s
      dlgMilestone: doc.getElementById('dialog-milestone'),
      btnCloseMilestone: doc.getElementById('btn-ack-milestone'),
      dlgDiamondPure: doc.getElementById('dialog-diamond-pure'),
      btnEnterTunnels: doc.getElementById('btn-enter-tunnels'),
      btnPrepTunnels: doc.getElementById('btn-prep-tunnels'),
      dlgCycleReset: doc.getElementById('dialog-cycle-reset'),
      cycleResetSummary: doc.getElementById('cycle-reset-summary'),
      btnModalLegacy: doc.getElementById('btn-modal-legacy'),
      btnModalClean: doc.getElementById('btn-modal-clean'),
      dlgTrueEnding: doc.getElementById('dialog-true-ending'),
      trueEndingSummary: doc.getElementById('true-ending-summary'),
      btnTrueContinue: doc.getElementById('btn-true-continue'),
      btnTrueNewCycle: doc.getElementById('btn-true-new-cycle'),
    };

    function getActiveActor(runState, enc) {
      const squad = (runState && runState.activeSquad) || [];
      if (!enc || !Array.isArray(enc.turnOrder) || enc.turnOrder.length === 0) {
        return squad[0] || null;
      }
      const targetId = enc.turnOrder[enc.turnCursor % enc.turnOrder.length];
      return (
        squad.find(function (r) { return r && r.id === targetId; }) ||
        squad[0] ||
        null
      );
    }

    function syncBeltCanvasPreview(snapshot) {
      if (!beltCanvas || typeof beltCanvas.setVisualPreview !== 'function') {
        return;
      }
      const camp = snapshot.runState && snapshot.runState.campaign;
      const enc = camp && camp.tacticalEncounter;
      if (!enc || !Array.isArray(enc.enemies)) {
        return;
      }
      const previewEnemies = [];
      for (let i = 0; i < enc.enemies.length; i += 1) {
        const foe = enc.enemies[i];
        if (!foe || foe.hp <= 0) continue;
        previewEnemies.push({
          entityId: foe.entityId || 'tark',
          archetypeId: foe.archetypeId || 'mid_firearm',
          posture: foe.entityId === 'unmended' ? 'chaotic' : 'heraldic',
          shortName: foe.name.slice(0, 11).toUpperCase() + ' ·' + (BAND_SHORT[foe.band] || 'M'),
          band: foe.band,
        });
      }
      const squad = snapshot.runState.activeSquad || [];
      const strainsBySlot = squad.map(function (r) {
        const st = enc.unitStates && enc.unitStates[r.id];
        return st && st.strain && st.strain.length > 0 ? st.strain[st.strain.length - 1] : null;
      });
      beltCanvas.setVisualPreview({
        enemies: previewEnemies.length > 0 ? previewEnemies : undefined,
        strainsBySlot: strainsBySlot,
      });
    }

    function executePlayerCommand(cmd) {
      const snapBefore = store.getState();
      if (
        snapBefore.combatState.mode !== DEPS.COMBAT_CONFIG.modes.TURN_BASED ||
        snapBefore.combatState.status !== DEPS.COMBAT_CONFIG.runStatus.ACTIVE
      ) {
        return;
      }

      let cmdResult = null;
      const up = store.dispatchCampaignUpdate(function (ctx) {
        const hydrated = DEPS.CampaignEngine.ensureCampaignHydrated(
          ctx.runState,
          ctx.metaState,
          ctx.rng
        );
        const effectsSummary = DEPS.ArbiterAggro.getActiveGlobalEffectSummary(ctx.aggroState);
        const res = DEPS.CampaignEngine.resolveTacticalPlayerCommand(
          hydrated,
          cmd,
          effectsSummary,
          ctx.rng
        );
        if (!res.ok) {
          return { ok: false, reason: res.reason };
        }
        cmdResult = res;
        return {
          ok: true,
          runState: res.runState,
          statusMessage: res.logLine,
        };
      }, 'TACTICAL_COMMAND');

      if (!up.ok || !cmdResult) {
        return;
      }

      sfx.strike();

      // Advance authoritative CombatStateMachine + ArbiterAggro + Slice 1 XP
      store.dispatchTurnAction({
        actorId: cmdResult.actorId,
        type: cmdResult.actionType,
        completesEncounter: cmdResult.encounterCleared,
        enemyLevel: cmdResult.enemyLevel,
        enemyType: cmdResult.enemyType,
        questTier: cmdResult.questTier,
      });

      if (cmdResult.milestoneTriggered) {
        openModalSafe(dom.dlgMilestone);
      }

      if (cmdResult.diamondOutcome === 'TRUE_ENDING_VICTORY') {
        sfx.arbiter();
        renderTrueEndingModal();
        openModalSafe(dom.dlgTrueEnding);
      } else if (cmdResult.diamondOutcome === 'PURE_TUNNELS_BREACHED') {
        sfx.arbiter();
        openModalSafe(dom.dlgDiamondPure);
      } else if (cmdResult.diamondOutcome === 'CONTAMINATED_SHOWROOM_CLAIM') {
        sfx.arbiter();
        triggerShowroomReset(true);
      } else if (store.getState().hqMeterFull) {
        triggerShowroomReset(false);
      }
    }

    function triggerShowroomReset(forceTrigger) {
      const res = store.dispatchCycleReset({ forceTrigger: Boolean(forceTrigger) });
      if (!res.ok || !res.result) return;
      if (dom.cycleResetSummary) {
        clearEl(dom.cycleResetSummary);
        const r = res.result;
        dom.cycleResetSummary.appendChild(
          el(
            doc,
            'p',
            '',
            'Assimilated to Showroom Clone archive: ' +
              r.assimilatedThisCycle.length +
              ' units · Benched Unmended survivors: ' +
              r.survivingUnmended.length +
              '/' +
              r.unmendedBenchRolls.length +
              ' · Mothballed gear: ' +
              r.mothballedThisCycle.length
          )
        );
      }
      openModalSafe(dom.dlgCycleReset);
    }

    function renderTrueEndingModal() {
      if (!dom.trueEndingSummary) return;
      const s = store.getState();
      const camp = s.runState.campaign || {};
      clearEl(dom.trueEndingSummary);
      dom.trueEndingSummary.appendChild(
        el(
          doc,
          'p',
          '',
          (camp.corpName || 'Workshop') +
            ' · Cycle ' +
            s.metaState.cycleCount +
            ' · Contracts cleared: ' +
            (camp.totalWins || 1)
        )
      );
    }

    function deployOperation(op, isTunnels) {
      store.dispatchCampaignUpdate(function (ctx) {
        const nextRun = DEPS.CampaignEngine.ensureCampaignHydrated(
          ctx.runState,
          ctx.metaState,
          ctx.rng
        );
        const targetOp = isTunnels
          ? DEPS.CampaignEngine.buildMaintenanceTunnelsOperation({
              seq: (nextRun.campaign.idSeq || 200) + 1,
            })
          : op;
        if (nextRun.activeSquad.some(function (u) { return u && u.entityId !== 'unmended'; })) {
          nextRun.campaign.everUsedHouseAgent = true;
        }
        nextRun.campaign.tacticalEncounter = DEPS.CampaignEngine.createTacticalEncounterFromOp(
          nextRun.activeSquad,
          targetOp
        );
        nextRun.currentRun = Object.assign({}, nextRun.currentRun, {
          floor: targetOp.questTier || 1,
        });
        return {
          ok: true,
          runState: nextRun,
          statusMessage: targetOp.title + ' deployed.',
        };
      }, 'OPERATION_DEPLOYED');

      const cur = store.getState();
      if (cur.combatState.status !== DEPS.COMBAT_CONFIG.runStatus.ACTIVE) {
        store.dispatchNextRun({ floor: (op && op.questTier) || 1 });
      }
      closeModalSafe(dom.drawer);
      closeModalSafe(dom.dlgDiamondPure);
    }

    // -------------------------------------------------------------------------
    // Persistent 3-Region Combat HUD Render (Strictly Tier 1 + Hover Tier 2)
    // -------------------------------------------------------------------------
    function renderPersistentHud() {
      const s = store.getState();
      const camp = s.runState.campaign;
      if (!camp) return;

      const tierInfo = DEPS.CAMPAIGN_CATALOG.TIERS[camp.tierIdx || 0];
      const enc = camp.tacticalEncounter;
      const squad = s.runState.activeSquad || [];
      const activeActor = getActiveActor(s.runState, enc);
      const isTurnBased = s.combatState.mode === DEPS.COMBAT_CONFIG.modes.TURN_BASED;
      const isAutopilot = s.combatState.mode === DEPS.COMBAT_CONFIG.modes.ARBITRATED_AUTOPILOT;
      const isRunActive = s.combatState.status === DEPS.COMBAT_CONFIG.runStatus.ACTIVE;

      if (!ui.selectedRunnerId && squad[0]) {
        ui.selectedRunnerId = squad[0].id;
      }

      // Region 1: Top Center — Site, Turn Order & Clickable Hostile Target Strip
      if (dom.siteTitle) {
        const opTitle = (enc && enc.op && enc.op.title) || (s.presentation.site && s.presentation.site.name) || 'Belt Bay';
        dom.siteTitle.textContent = '[' + tierInfo.code + '] ' + opTitle;
      }
      if (dom.lpAlertDot) {
        const hasPendingGrowth = squad.concat(s.runState.bench || []).some(function (r) {
          return r && ((r.lp || 0) > 0 || (r.pendingManualPoints || 0) > 0);
        });
        dom.lpAlertDot.hidden = !hasPendingGrowth;
      }

      if (dom.turnTrack && enc) {
        clearEl(dom.turnTrack);
        for (let i = 0; i < squad.length; i += 1) {
          const r = squad[i];
          const isAct = activeActor && activeActor.id === r.id && isRunActive;
          const chip = el(
            doc,
            'span',
            'turn-pip' + (isAct ? ' is-active' : ''),
            (isAct ? '▶ ' : '') + (r.name || r.cls).split(' ')[0]
          );
          dom.turnTrack.appendChild(chip);
        }
      }

      if (dom.enemyTrack && enc) {
        clearEl(dom.enemyTrack);
        const actorState = activeActor && enc.unitStates && enc.unitStates[activeActor.id];
        const actorView = activeActor
          ? Object.assign({}, activeActor, { band: (actorState && actorState.band) || activeActor.band })
          : null;
        const validIndices =
          actorView && isTurnBased && isRunActive
            ? DEPS.CampaignEngine.getValidTargetIndices(actorView, enc.enemies, ui.actionPreview)
            : [];

        for (let ei = 0; ei < enc.enemies.length; ei += 1) {
          const foe = enc.enemies[ei];
          if (!foe || foe.hp <= 0) continue;
          const inRange = validIndices.indexOf(ei) !== -1;
          const isSel = enc.selectedTarget === ei;
          const btn = el(
            doc,
            'button',
            'foe-pill' + (isSel ? ' is-selected' : '') + (!inRange && isTurnBased && isRunActive ? ' is-out-of-range' : '')
          );
          btn.type = 'button';
          const topRow = el(doc, 'span', 'foe-pill__head');
          topRow.appendChild(el(doc, 'span', 'foe-pill__name', foe.name));
          topRow.appendChild(el(doc, 'span', 'foe-pill__band', BAND_SHORT[foe.band] || 'M'));
          btn.appendChild(topRow);

          const bar = el(doc, 'span', 'meter-track meter-track--foe');
          const fill = el(doc, 'span', 'meter-fill meter-fill--hp');
          fill.style.width = Math.max(0, Math.min(100, Math.round((foe.hp / Math.max(1, foe.maxHp)) * 100))) + '%';
          bar.appendChild(fill);
          btn.appendChild(bar);

          if (foe.strain && foe.strain.length > 0) {
            const icons = foe.strain
              .slice(-3)
              .map(function (sk) { return STRAIN_GLYPHS[sk] || '·'; })
              .join('');
            btn.appendChild(el(doc, 'span', 'foe-pill__strains', (foe.writ ? '✦' : '') + icons));
          } else if (foe.writ) {
            btn.appendChild(el(doc, 'span', 'foe-pill__strains', '✦'));
          }

          (function (targetIdx) {
            btn.addEventListener('click', function () {
              sfx.click();
              store.dispatchCampaignUpdate(function (ctx) {
                const nr = Object.assign({}, ctx.runState);
                if (nr.campaign && nr.campaign.tacticalEncounter) {
                  nr.campaign = Object.assign({}, nr.campaign, {
                    tacticalEncounter: Object.assign({}, nr.campaign.tacticalEncounter, {
                      selectedTarget: targetIdx,
                    }),
                  });
                }
                return { ok: true, runState: nr };
              }, 'TARGET_SELECTED');
            });
          })(ei);
          dom.enemyTrack.appendChild(btn);
        }
      }

      // Region 2: Bottom Left — Tier 1 Squad Mini-Cards + Tier 2 Hover/Select Disclosure
      if (dom.squadStrip) {
        clearEl(dom.squadStrip);
        const presentations = (s.presentation && s.presentation.runnerPresentations) || {};
        for (let i = 0; i < squad.length; i += 1) {
          const r = squad[i];
          const eff = DEPS.CampaignEngine.getEffectiveRunnerStats(r);
          const uState = (enc && enc.unitStates && enc.unitStates[r.id]) || { band: r.band || 'MID', strain: [], shield: 0 };
          const isAct = activeActor && activeActor.id === r.id && isRunActive;
          const isExpanded = ui.hoveredRunnerId === r.id || ui.selectedRunnerId === r.id;
          const pres = (r.id && presentations[r.id]) || {};

          const row = el(
            doc,
            'div',
            'unit-mini' + (isAct ? ' is-active-turn' : '') + (isExpanded ? ' is-selected' : '')
          );
          row.tabIndex = 0;

          // Tier 1: Active Turn indicator, Name, HP bar, TP bar (zero "HP:"/"TP:" text labels)
          const t1 = el(doc, 'div', 'unit-mini__t1');
          const nameWrap = el(doc, 'div', 'unit-mini__title');
          nameWrap.appendChild(el(doc, 'span', 'unit-mini__turn-ind', isAct ? '▶' : '·'));
          nameWrap.appendChild(el(doc, 'span', 'unit-mini__name', r.name || pres.displayName || r.cls));
          nameWrap.appendChild(el(doc, 'span', 'unit-mini__band', BAND_SHORT[uState.band] || 'M'));
          t1.appendChild(nameWrap);

          const bars = el(doc, 'div', 'unit-mini__bars');
          const hpTrack = el(doc, 'span', 'meter-track');
          const hpFill = el(doc, 'span', 'meter-fill meter-fill--hp');
          hpFill.style.width = Math.round((eff.hp / Math.max(1, eff.maxHp)) * 100) + '%';
          hpTrack.appendChild(hpFill);

          const tpTrack = el(doc, 'span', 'meter-track meter-track--tp');
          const tpFill = el(doc, 'span', 'meter-fill meter-fill--tp');
          tpFill.style.width = Math.round((eff.tp / Math.max(1, eff.maxTp)) * 100) + '%';
          tpTrack.appendChild(tpFill);

          bars.appendChild(hpTrack);
          bars.appendChild(tpTrack);
          t1.appendChild(bars);
          row.appendChild(t1);

          // Tier 2 (Hover / Focus / Selected ONLY): Posture, LP, Faction stamp, Threat, Status icons
          const t2 = el(doc, 'div', 'unit-mini__t2');
          t2.appendChild(el(doc, 'span', 't2-chip', pres.primaryStamp || 'Ж'));
          t2.appendChild(el(doc, 'span', 't2-chip', formatPostureDisplay(eff.stanceMods.publicStanceLabel)));
          t2.appendChild(el(doc, 'span', 't2-chip', (r.lp || 0) + ' LP'));
          if (s.quorum && s.quorum.silasPresent) {
            t2.appendChild(el(doc, 'span', 't2-chip', s.quorum.quorumActive ? '◈◈' : '◈'));
          }
          if (uState.strain && uState.strain.length > 0) {
            const sIcons = uState.strain
              .map(function (sk) { return STRAIN_GLYPHS[sk] || '·'; })
              .join(' ');
            t2.appendChild(el(doc, 'span', 't2-chip t2-chip--warn', sIcons));
          }
          row.appendChild(t2);

          (function (runnerId) {
            row.addEventListener('mouseenter', function () {
              ui.hoveredRunnerId = runnerId;
              row.classList.add('is-hovered');
            });
            row.addEventListener('mouseleave', function () {
              if (ui.hoveredRunnerId === runnerId) ui.hoveredRunnerId = null;
              row.classList.remove('is-hovered');
            });
            row.addEventListener('click', function () {
              sfx.click();
              ui.selectedRunnerId = runnerId;
              ui.drawerTab = 'squad';
              renderDrawer();
              openModalSafe(dom.drawer);
            });
          })(r.id);

          dom.squadStrip.appendChild(row);
        }
      }

      // Region 3: Bottom Right — Compact Action Bar
      if (dom.actionBar) {
        clearEl(dom.actionBar);
        if (!isRunActive) {
          const nextBtn = el(doc, 'button', 'act-btn act-btn--primary', 'Next Contract');
          nextBtn.type = 'button';
          nextBtn.disabled = squad.length === 0;
          nextBtn.addEventListener('click', function () {
            sfx.click();
            if (s.hqMeterFull) {
              triggerShowroomReset(false);
              return;
            }
            const nextOp = (camp.opsBoard && camp.opsBoard[0]) || null;
            if (nextOp) deployOperation(nextOp, false);
            else store.dispatchNextRun({});
          });
          dom.actionBar.appendChild(nextBtn);

          const hubBtn = el(doc, 'button', 'act-btn', 'Mezzanine');
          hubBtn.type = 'button';
          hubBtn.addEventListener('click', function () {
            sfx.click();
            renderDrawer();
            openModalSafe(dom.drawer);
          });
          dom.actionBar.appendChild(hubBtn);
        } else if (isAutopilot) {
          const stepBtn = el(doc, 'button', 'act-btn act-btn--arb', 'Step Autopilot');
          stepBtn.type = 'button';
          stepBtn.addEventListener('click', function () {
            sfx.arbiter();
            store.dispatchStepAutopilot({});
            if (store.getState().hqMeterFull) triggerShowroomReset(false);
          });
          const resBtn = el(doc, 'button', 'act-btn act-btn--arb', 'Resolve Run');
          resBtn.type = 'button';
          resBtn.addEventListener('click', function () {
            sfx.arbiter();
            store.dispatchResolveArbitratedRun({});
            if (store.getState().hqMeterFull) triggerShowroomReset(false);
          });
          dom.actionBar.appendChild(stepBtn);
          dom.actionBar.appendChild(resBtn);
        } else if (activeActor && enc) {
          const eff = DEPS.CampaignEngine.getEffectiveRunnerStats(activeActor);
          const uState = (enc.unitStates && enc.unitStates[activeActor.id]) || { band: activeActor.band || 'MID', strain: [] };
          const actorView = Object.assign({}, activeActor, { band: uState.band });
          const wepValid = DEPS.CampaignEngine.getValidTargetIndices(actorView, enc.enemies, 'weapon');
          const wepName = (activeActor.weapon && activeActor.weapon.name) || 'Strike';

          const btnWep = el(doc, 'button', 'act-btn' + (ui.actionPreview === 'weapon' ? ' is-selected' : ''), wepName);
          btnWep.type = 'button';
          btnWep.disabled = wepValid.length === 0;
          btnWep.addEventListener('mouseenter', function () { ui.actionPreview = 'weapon'; });
          btnWep.addEventListener('click', function () { executePlayerCommand({ kind: 'weapon' }); });
          dom.actionBar.appendChild(btnWep);

          const eqSkills = activeActor.equippedSkills || [];
          for (let si = 0; si < eqSkills.length; si += 1) {
            const sk = DEPS.CAMPAIGN_CATALOG.SKILLS[eqSkills[si]];
            if (!sk) continue;
            const skValid = DEPS.CampaignEngine.getValidTargetIndices(actorView, enc.enemies, 'sk' + si);
            const inRange = sk.scope === 'self' || sk.scope === 'ally_squad' || skValid.length > 0;
            const lockedByGalling = uState.strain && uState.strain.indexOf('galling') !== -1;
            const btnSk = el(doc, 'button', 'act-btn', sk.name + ' ·' + sk.tp);
            btnSk.type = 'button';
            btnSk.disabled = !inRange || eff.tp < sk.tp || lockedByGalling;
            (function (idx) {
              btnSk.addEventListener('mouseenter', function () { ui.actionPreview = 'sk' + idx; });
              btnSk.addEventListener('click', function () { executePlayerCommand({ kind: 'skill', skillIdx: idx }); });
            })(si);
            dom.actionBar.appendChild(btnSk);
          }

          if (activeActor.tool) {
            const btnTool = el(doc, 'button', 'act-btn', activeActor.tool.name);
            btnTool.type = 'button';
            btnTool.addEventListener('click', function () { executePlayerCommand({ kind: 'tool' }); });
            dom.actionBar.appendChild(btnTool);
          }

          const btnShift = el(doc, 'button', 'act-btn', '⇄ ' + (BAND_SHORT[uState.band] || 'M'));
          btnShift.type = 'button';
          btnShift.disabled = Boolean(uState.pinned);
          btnShift.title = 'Shift range band';
          btnShift.addEventListener('click', function () { executePlayerCommand({ kind: 'shift' }); });
          dom.actionBar.appendChild(btnShift);

          const btnGuard = el(doc, 'button', 'act-btn', 'Brace');
          btnGuard.type = 'button';
          btnGuard.addEventListener('click', function () { executePlayerCommand({ kind: 'guard' }); });
          dom.actionBar.appendChild(btnGuard);
        }
      }

      syncBeltCanvasPreview(s);
    }

    // -------------------------------------------------------------------------
    // Tier 3 (<dialog id="mezzanine-drawer">) — Active-Tab-Only Render
    // -------------------------------------------------------------------------
    function renderDrawer() {
      if (!dom.drawer || !dom.drawerBody) return;
      const s = store.getState();
      const camp = s.runState.campaign;
      if (!camp) return;

      const tierInfo = DEPS.CAMPAIGN_CATALOG.TIERS[camp.tierIdx || 0];
      if (dom.drawerCorpTitle) {
        dom.drawerCorpTitle.textContent = (camp.corpName || 'Workshop') + ' · ' + tierInfo.name + ' (' + tierInfo.code + ')';
      }
      if (dom.drawerCurrency) {
        dom.drawerCurrency.textContent = (camp.credits || 0) + '₵ · ' + (camp.scrap || 0) + ' Scrap';
      }
      if (dom.drawerTabs) {
        const tabBtns = dom.drawerTabs.querySelectorAll('[data-drawer-tab]');
        for (let i = 0; i < tabBtns.length; i += 1) {
          const isAct = tabBtns[i].getAttribute('data-drawer-tab') === ui.drawerTab;
          tabBtns[i].classList.toggle('is-active', isAct);
        }
      }

      clearEl(dom.drawerBody);

      if (ui.drawerTab === 'ops') {
        renderOpsTab(dom.drawerBody, s, camp);
      } else if (ui.drawerTab === 'squad') {
        renderSquadBoardTab(dom.drawerBody, s, camp);
      } else if (ui.drawerTab === 'armory') {
        renderArmoryTab(dom.drawerBody, s, camp);
      } else if (ui.drawerTab === 'market') {
        renderMarketTab(dom.drawerBody, s, camp);
      } else {
        renderCycleTab(dom.drawerBody, s, camp);
      }
    }

    function renderOpsTab(container, s, camp) {
      const topBar = el(doc, 'div', 'drawer-toolbar');
      const tier = DEPS.CAMPAIGN_CATALOG.TIERS[camp.tierIdx || 0];
      topBar.appendChild(
        el(
          doc,
          'span',
          'drawer-note',
          camp.tierIdx === 4
            ? 'Diamond Apex available.'
            : tier.name + ' contracts cleared: ' + Math.min(1, camp.tierWins || 0) + '/1'
        )
      );

      const patchCost = DEPS.CAMPAIGN_CATALOG.economy.patchSquadCost;
      const patchBtn = el(doc, 'button', 'hud-btn', 'Patch Roster (' + patchCost + '₵)');
      patchBtn.type = 'button';
      patchBtn.disabled = (camp.credits || 0) < patchCost;
      patchBtn.addEventListener('click', function () {
        sfx.unlock();
        store.dispatchCampaignUpdate(function (ctx) {
          const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
          if (nr.campaign.credits < patchCost) return { ok: false };
          nr.campaign.credits -= patchCost;
          nr.activeSquad.forEach(function (r) {
            const eff = DEPS.CampaignEngine.getEffectiveRunnerStats(r);
            r.currentHp = eff.maxHp;
            r.currentTp = eff.maxTp;
          });
          nr.bench.forEach(function (r) {
            const eff = DEPS.CampaignEngine.getEffectiveRunnerStats(r);
            r.currentHp = eff.maxHp;
            r.currentTp = eff.maxTp;
          });
          return { ok: true, runState: nr, statusMessage: 'Roster patched.' };
        }, 'ROSTER_PATCHED');
        renderDrawer();
      });
      topBar.appendChild(patchBtn);
      container.appendChild(topBar);

      if (camp.arbiterUnlocked) {
        const arbCard = el(doc, 'div', 'drawer-banner');
        arbCard.appendChild(el(doc, 'strong', '', 'Maintenance Tunnels Breached — Baseline Substation'));
        const arbBtn = el(doc, 'button', 'hud-btn', 'Confront The Arbiter');
        arbBtn.type = 'button';
        arbBtn.addEventListener('click', function () {
          sfx.arbiter();
          deployOperation(null, true);
        });
        arbCard.appendChild(arbBtn);
        container.appendChild(arbCard);
      }

      const grid = el(doc, 'div', 'drawer-grid-3');
      const ops = camp.opsBoard || [];
      for (let i = 0; i < ops.length; i += 1) {
        const op = ops[i];
        const card = el(doc, 'div', 'drawer-item' + (op.locked ? ' is-muted' : ''));
        card.appendChild(el(doc, 'div', 'drawer-item__title', '[' + (op.stamp || 'Ш') + '] ' + op.title));
        const foes = (op.enemies || [])
          .map(function (e) { return e.name + ' (' + (BAND_SHORT[e.band] || 'M') + ')'; })
          .join(' · ');
        card.appendChild(el(doc, 'div', 'drawer-note', 'Lv ' + op.enemyLevel + ' · ' + foes));
        card.appendChild(el(doc, 'div', 'drawer-note', '+' + op.credReward + '₵ · +' + op.scrapReward + ' Scrap'));
        const btn = el(doc, 'button', 'hud-btn', op.locked ? 'Win 1 Contract First' : 'Deploy');
        btn.type = 'button';
        btn.disabled = Boolean(op.locked);
        (function (selectedOp) {
          btn.addEventListener('click', function () {
            sfx.click();
            deployOperation(selectedOp, false);
          });
        })(op);
        card.appendChild(btn);
        grid.appendChild(card);
      }
      container.appendChild(grid);
    }

    function renderSquadBoardTab(container, s, camp) {
      const allRunners = (s.runState.activeSquad || []).concat(s.runState.bench || []);
      let selected = allRunners.find(function (r) { return r && r.id === ui.selectedRunnerId; }) || allRunners[0];
      if (!selected) return;
      ui.selectedRunnerId = selected.id;

      const split = el(doc, 'div', 'dossier-layout');

      // Left roster column
      const rosterCol = el(doc, 'div', 'dossier-roster');
      rosterCol.appendChild(el(doc, 'div', 'drawer-section-label', 'Active Squad (' + s.runState.activeSquad.length + '/4)'));
      (s.runState.activeSquad || []).forEach(function (r) {
        const b = el(
          doc,
          'button',
          'roster-btn' + (r.id === selected.id ? ' is-active' : ''),
          (r.name || r.cls) + ' · ' + (r.cls || '') + ' Lv ' + r.level + ((r.lp || 0) > 0 ? ' [' + r.lp + ' LP]' : '')
        );
        b.type = 'button';
        b.addEventListener('click', function () {
          sfx.click();
          ui.selectedRunnerId = r.id;
          ui.selectedTileKey = '3,3';
          renderDrawer();
        });
        rosterCol.appendChild(b);
      });

      rosterCol.appendChild(el(doc, 'div', 'drawer-section-label', 'Bench (60% XP)'));
      if (!s.runState.bench || s.runState.bench.length === 0) {
        rosterCol.appendChild(el(doc, 'div', 'drawer-note', 'Empty.'));
      } else {
        s.runState.bench.forEach(function (r) {
          const b = el(
            doc,
            'button',
            'roster-btn' + (r.id === selected.id ? ' is-active' : ''),
            (r.name || r.cls) + ' · ' + (r.cls || '') + ' Lv ' + r.level
          );
          b.type = 'button';
          b.addEventListener('click', function () {
            sfx.click();
            ui.selectedRunnerId = r.id;
            ui.selectedTileKey = '3,3';
            renderDrawer();
          });
          rosterCol.appendChild(b);
        });
      }
      split.appendChild(rosterCol);

      // Right dossier & 8x8 License Board
      const detail = el(doc, 'div', 'dossier-detail');
      const eff = DEPS.CampaignEngine.getEffectiveRunnerStats(selected);
      const clsName = selected.cls || 'Block Jock';
      const clsInfo = DEPS.CAMPAIGN_CATALOG.CLASSES_19[clsName];
      const isActive = (s.runState.activeSquad || []).some(function (r) { return r.id === selected.id; });
      const xpNext = DEPS.ProgressionMath.xpToNextLevel(selected.level, DEPS.PROGRESSION_CONFIG);

      const head = el(doc, 'div', 'drawer-toolbar');
      head.appendChild(
        el(
          doc,
          'div',
          '',
          selected.name + ' · ' + clsName + ' · Lv ' + selected.level + ' (' + (selected.xp || 0) + '/' + xpNext + ' XP) · ' + (selected.lp || 0) + ' LP'
        )
      );

      const controls = el(doc, 'div', 'hud-button-row');
      if (camp.milestoneReached && selected.entityId !== 'unmended' && selected.entityId !== 'silas') {
        const flipBtn = el(
          doc,
          'button',
          'hud-btn',
          'Posture: ' + formatPostureDisplay(eff.stanceMods.publicStanceLabel) + ' (Flip)'
        );
        flipBtn.type = 'button';
        flipBtn.addEventListener('click', function () {
          sfx.click();
          store.dispatchCampaignUpdate(function (ctx) {
            const nr = cloneRosterAndMap(ctx.runState, selected.id, function (r) {
              return DEPS.CampaignEngine.toggleRunnerStance(r, true).runner;
            });
            return { ok: true, runState: nr };
          }, 'POSTURE_TOGGLED');
          renderDrawer();
        });
        controls.appendChild(flipBtn);
      }

      const swapBtn = el(doc, 'button', 'hud-btn', isActive ? 'Move to Bench' : 'Deploy to Squad');
      swapBtn.type = 'button';
      swapBtn.disabled = isActive ? s.runState.activeSquad.length <= 1 : s.runState.activeSquad.length >= 4;
      swapBtn.addEventListener('click', function () {
        sfx.click();
        store.dispatchCampaignUpdate(function (ctx) {
          const nr = Object.assign({}, ctx.runState, {
            activeSquad: ctx.runState.activeSquad.slice(),
            bench: ctx.runState.bench.slice(),
          });
          if (isActive) {
            const idx = nr.activeSquad.findIndex(function (x) { return x.id === selected.id; });
            if (idx >= 0 && nr.activeSquad.length > 1) {
              nr.bench.push(nr.activeSquad.splice(idx, 1)[0]);
            }
          } else {
            const bIdx = nr.bench.findIndex(function (x) { return x.id === selected.id; });
            if (bIdx >= 0 && nr.activeSquad.length < 4) {
              nr.activeSquad.push(nr.bench.splice(bIdx, 1)[0]);
            }
          }
          return { ok: true, runState: nr };
        }, 'ROSTER_SWAPPED');
        renderDrawer();
      });
      controls.appendChild(swapBtn);
      head.appendChild(controls);
      detail.appendChild(head);

      // Tier 3 Attributes, Gear & Passive readout
      detail.appendChild(
        el(
          doc,
          'div',
          'drawer-note',
          clsInfo.passive +
            ' | STR ' + eff.STR +
            ' · DEF ' + eff.DEF +
            ' · AGI ' + eff.AGI +
            ' · DEX ' + eff.DEX +
            ' · INT ' + eff.INT +
            ' | Max ' + eff.maxHp + ' / ' + eff.maxTp
        )
      );

      // Unmended manual 3-level tick allocation buttons
      if ((selected.pendingManualPoints || 0) > 0) {
        const allocRow = el(doc, 'div', 'hud-button-row');
        allocRow.appendChild(el(doc, 'span', 'drawer-note', 'Unmended Points (' + selected.pendingManualPoints + '):'));
        const entMod = DEPS.PROGRESSION_CONFIG.entities[selected.entityId];
        DEPS.PROGRESSION_CONFIG.attributes.forEach(function (st) {
          const cap = DEPS.ProgressionMath.getStatCap(st, entMod, DEPS.PROGRESSION_CONFIG);
          const atCap = ((selected.attributes && selected.attributes[st]) || 0) >= cap;
          const b = el(doc, 'button', 'hud-btn', '+1 ' + st + (atCap ? ' (Cap)' : ''));
          b.type = 'button';
          b.disabled = atCap;
          b.addEventListener('click', function () {
            sfx.click();
            store.dispatchManualAllocation(selected.id, st);
            renderDrawer();
          });
          allocRow.appendChild(b);
        });
        detail.appendChild(allocRow);
      }

      // Memoized 8x8 Class License Board + Node Inspector
      const boardWrap = el(doc, 'div', 'board-split');
      const board = DEPS.getLicenseBoardForClass(clsName);
      const grid = el(doc, 'div', 'lb-grid');
      const selTile = board.byKey[ui.selectedTileKey] || board.byKey['3,3'];

      for (let t = 0; t < board.tiles.length; t += 1) {
        const tile = board.tiles[t];
        const unl = (selected.unlockedTiles || []).indexOf(tile.key) !== -1;
        const avail = !unl && DEPS.CampaignEngine.isTileAdjacentUnlocked(selected, tile.r, tile.col);
        const tileBtn = el(
          doc,
          'button',
          'lb-cell' +
            (unl ? ' is-unlocked kind-' + tile.kind : avail ? ' is-avail' : '') +
            (tile.key === selTile.key ? ' is-selected' : ''),
          tile.icon + ' ' + tile.label
        );
        tileBtn.type = 'button';
        (function (tKey) {
          tileBtn.addEventListener('click', function () {
            sfx.click();
            ui.selectedTileKey = tKey;
            renderDrawer();
          });
        })(tile.key);
        grid.appendChild(tileBtn);
      }
      boardWrap.appendChild(grid);

      const inspector = el(doc, 'div', 'lb-inspector');
      inspector.appendChild(el(doc, 'div', 'drawer-item__title', selTile.fullLabel + ' (' + selTile.lp + ' LP)'));
      inspector.appendChild(el(doc, 'p', 'drawer-note', selTile.desc));

      const isSelUnlocked = (selected.unlockedTiles || []).indexOf(selTile.key) !== -1;
      const isSelAvail = !isSelUnlocked && DEPS.CampaignEngine.isTileAdjacentUnlocked(selected, selTile.r, selTile.col);
      if (!isSelUnlocked) {
        const unlBtn = el(
          doc,
          'button',
          'hud-btn',
          !isSelAvail ? 'Requires Adjacent Node' : 'Unlock (' + selTile.lp + ' LP)'
        );
        unlBtn.type = 'button';
        unlBtn.disabled = !isSelAvail || (selected.lp || 0) < selTile.lp;
        unlBtn.addEventListener('click', function () {
          sfx.unlock();
          store.dispatchCampaignUpdate(function (ctx) {
            const nr = cloneRosterAndMap(ctx.runState, selected.id, function (r) {
              const res = DEPS.CampaignEngine.unlockLicenseTile(r, selTile.key);
              return res.ok ? res.runner : r;
            });
            return { ok: true, runState: nr };
          }, 'LICENSE_TILE_UNLOCKED');
          renderDrawer();
        });
        inspector.appendChild(unlBtn);
      }

      // Quick Weapon & Tool Equip (proficiency-gated)
      const compatWeps = ((camp.inventory && camp.inventory.weapons) || []).filter(function (w) {
        return (selected.unlockedProficiencies || []).indexOf(w.prof) !== -1;
      });
      inspector.appendChild(
        el(
          doc,
          'div',
          'drawer-section-label',
          'Equipped: ' + ((selected.weapon && selected.weapon.name) || 'None')
        )
      );
      compatWeps.forEach(function (w) {
        const eqBtn = el(doc, 'button', 'hud-btn', 'Equip ' + w.name + ' (' + w.minD + '-' + w.maxD + ')');
        eqBtn.type = 'button';
        eqBtn.addEventListener('click', function () {
          sfx.click();
          equipWeaponToRunner(selected.id, w.id);
          renderDrawer();
        });
        inspector.appendChild(eqBtn);
      });

      boardWrap.appendChild(inspector);
      detail.appendChild(boardWrap);
      split.appendChild(detail);
      container.appendChild(split);
    }

    function cloneRosterAndMap(runState, runnerId, fn) {
      const mapFn = function (r) { return r && r.id === runnerId ? fn(r) : r; };
      return Object.assign({}, runState, {
        activeSquad: (runState.activeSquad || []).map(mapFn),
        bench: (runState.bench || []).map(mapFn),
      });
    }

    function equipWeaponToRunner(runnerId, weaponId) {
      store.dispatchCampaignUpdate(function (ctx) {
        const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
        const weps = nr.campaign.inventory.weapons;
        const wIdx = weps.findIndex(function (w) { return w.id === weaponId; });
        if (wIdx === -1) return { ok: false };
        const picked = weps.splice(wIdx, 1)[0];
        const applyEq = function (r) {
          if (!r || r.id !== runnerId) return r;
          const nextR = Object.assign({}, r);
          if (nextR.weapon) weps.push(nextR.weapon);
          nextR.weapon = picked;
          nextR.band = DEPS.CAMPAIGN_CATALOG.WEAPON_PROFS[picked.prof].band;
          return DEPS.CampaignEngine.syncRunnerEquippedGearArray(nextR);
        };
        nr.activeSquad = nr.activeSquad.map(applyEq);
        nr.bench = nr.bench.map(applyEq);
        DEPS.CampaignEngine.syncTopLevelStash(nr);
        return { ok: true, runState: nr };
      }, 'WEAPON_EQUIPPED');
    }

    function renderArmoryTab(container, s, camp) {
      const subBar = el(doc, 'div', 'hud-button-row');
      ['weapons', 'mods', 'tools', 'mothballed'].forEach(function (sub) {
        const b = el(doc, 'button', 'hud-btn' + (ui.armorySub === sub ? ' is-active' : ''), sub.toUpperCase());
        b.type = 'button';
        b.addEventListener('click', function () {
          sfx.click();
          ui.armorySub = sub;
          renderDrawer();
        });
        subBar.appendChild(b);
      });
      container.appendChild(subBar);

      const grid = el(doc, 'div', 'drawer-grid-3');
      const allRunners = (s.runState.activeSquad || []).concat(s.runState.bench || []);

      if (ui.armorySub === 'weapons') {
        const weps = (camp.inventory && camp.inventory.weapons) || [];
        if (weps.length === 0) grid.appendChild(el(doc, 'div', 'drawer-note', 'No unequipped weapons.'));
        weps.forEach(function (w) {
          const pr = DEPS.CAMPAIGN_CATALOG.WEAPON_PROFS[w.prof];
          const card = el(doc, 'div', 'drawer-item');
          card.appendChild(el(doc, 'div', 'drawer-item__title', w.name + ' (' + w.minD + '-' + w.maxD + ')'));
          card.appendChild(el(doc, 'div', 'drawer-note', pr.name + ' · ' + pr.rule));
          const elig = allRunners.filter(function (r) {
            return (r.unlockedProficiencies || []).indexOf(w.prof) !== -1;
          });
          elig.slice(0, 2).forEach(function (r) {
            const eb = el(doc, 'button', 'hud-btn', 'Equip -> ' + (r.name || r.cls));
            eb.type = 'button';
            eb.addEventListener('click', function () {
              sfx.click();
              equipWeaponToRunner(r.id, w.id);
              renderDrawer();
            });
            card.appendChild(eb);
          });
          grid.appendChild(card);
        });
      } else if (ui.armorySub === 'mods') {
        const mods = (camp.inventory && camp.inventory.mods) || [];
        if (mods.length === 0) grid.appendChild(el(doc, 'div', 'drawer-note', 'No unattached LT mods.'));
        mods.forEach(function (m, mIdx) {
          const card = el(doc, 'div', 'drawer-item');
          card.appendChild(el(doc, 'div', 'drawer-item__title', m.name));
          card.appendChild(el(doc, 'div', 'drawer-note', m.desc));
          allRunners.forEach(function (r) {
            if (!r.weapon || (r.weapon.mods || []).length >= (r.weapon.modSlots || 0)) return;
            const ab = el(doc, 'button', 'hud-btn', 'Fit -> ' + r.weapon.name);
            ab.type = 'button';
            ab.addEventListener('click', function () {
              sfx.unlock();
              store.dispatchCampaignUpdate(function (ctx) {
                const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
                const modItem = nr.campaign.inventory.mods.splice(mIdx, 1)[0];
                if (!modItem) return { ok: false };
                nr.activeSquad.concat(nr.bench).forEach(function (u) {
                  if (u.id === r.id && u.weapon) {
                    u.weapon.mods.push(modItem);
                    if (modItem.effect === 'sharp_conv') u.weapon.dmgType = 'Sharp';
                    if (modItem.effect === 'hotload') u.weapon.maxD += 6;
                    if (modItem.effect === 'galling') u.weapon.minD += 4;
                    if (modItem.effect === 'acc_up') u.weapon.acc = Math.min(99, u.weapon.acc + 15);
                    if (modItem.effect === 'creep') { u.weapon.minD += 4; u.weapon.maxD += 4; }
                    DEPS.CampaignEngine.syncRunnerEquippedGearArray(u);
                  }
                });
                DEPS.CampaignEngine.syncTopLevelStash(nr);
                return { ok: true, runState: nr };
              }, 'MOD_ATTACHED');
              renderDrawer();
            });
            card.appendChild(ab);
          });
          grid.appendChild(card);
        });
      } else if (ui.armorySub === 'tools') {
        const tools = (camp.inventory && camp.inventory.tools) || [];
        if (tools.length === 0) grid.appendChild(el(doc, 'div', 'drawer-note', 'No unequipped tools.'));
        tools.forEach(function (t, tIdx) {
          const card = el(doc, 'div', 'drawer-item');
          card.appendChild(el(doc, 'div', 'drawer-item__title', t.name));
          card.appendChild(el(doc, 'div', 'drawer-note', t.desc));
          allRunners.slice(0, 2).forEach(function (r) {
            const tb = el(doc, 'button', 'hud-btn', 'Equip -> ' + (r.name || r.cls));
            tb.type = 'button';
            tb.addEventListener('click', function () {
              sfx.click();
              store.dispatchCampaignUpdate(function (ctx) {
                const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
                const picked = nr.campaign.inventory.tools.splice(tIdx, 1)[0];
                if (!picked) return { ok: false };
                nr.activeSquad.concat(nr.bench).forEach(function (u) {
                  if (u.id === r.id) {
                    if (u.tool) nr.campaign.inventory.tools.push(u.tool);
                    u.tool = picked;
                    DEPS.CampaignEngine.syncRunnerEquippedGearArray(u);
                  }
                });
                DEPS.CampaignEngine.syncTopLevelStash(nr);
                return { ok: true, runState: nr };
              }, 'TOOL_EQUIPPED');
              renderDrawer();
            });
            card.appendChild(tb);
          });
          grid.appendChild(card);
        });
      } else {
        const moth = s.metaState.mothballedStash || [];
        if (moth.length === 0) grid.appendChild(el(doc, 'div', 'drawer-note', 'Mothballed archive empty.'));
        const refCost = DEPS.CAMPAIGN_CATALOG.economy.refurbishScrapCost;
        moth.forEach(function (it, idx) {
          const card = el(doc, 'div', 'drawer-item');
          card.appendChild(el(doc, 'div', 'drawer-item__title', (it.name || 'Legacy Gear') + ' [Deprecated]'));
          const rb = el(doc, 'button', 'hud-btn', 'Refurbish (' + refCost + ' Scrap)');
          rb.type = 'button';
          rb.disabled = (camp.scrap || 0) < refCost;
          rb.addEventListener('click', function () {
            sfx.unlock();
            store.dispatchCampaignUpdate(function (ctx) {
              const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
              if (nr.campaign.scrap < refCost) return { ok: false };
              const nm = Object.assign({}, ctx.metaState, {
                mothballedStash: ctx.metaState.mothballedStash.slice(),
              });
              const restored = Object.assign({}, nm.mothballedStash.splice(idx, 1)[0], {
                deprecated: false,
                mothballed: false,
              });
              nr.campaign.scrap -= refCost;
              if (restored.prof) nr.campaign.inventory.weapons.push(restored);
              else if (restored.effect && restored.oneUse !== undefined) nr.campaign.inventory.tools.push(restored);
              else nr.campaign.inventory.mods.push(restored);
              DEPS.CampaignEngine.syncTopLevelStash(nr);
              return { ok: true, runState: nr, metaState: nm };
            }, 'MOTHBALL_REFURBISHED');
            renderDrawer();
          });
          card.appendChild(rb);
          grid.appendChild(card);
        });
      }
      container.appendChild(grid);
    }

    function renderMarketTab(container, s, camp) {
      const bar = el(doc, 'div', 'drawer-toolbar');
      const refRecCost = DEPS.CAMPAIGN_CATALOG.economy.refreshRecruitsCost;
      const refMktCost = DEPS.CAMPAIGN_CATALOG.economy.refreshMarketCost;

      const btnRec = el(doc, 'button', 'hud-btn', 'Rotate Contracts (' + refRecCost + '₵)');
      btnRec.type = 'button';
      btnRec.disabled = (camp.credits || 0) < refRecCost;
      btnRec.addEventListener('click', function () {
        sfx.click();
        store.dispatchCampaignUpdate(function (ctx) {
          const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
          if (nr.campaign.credits < refRecCost) return { ok: false };
          const cObj = { seq: nr.campaign.idSeq || 300 };
          nr.campaign.credits -= refRecCost;
          nr.campaign.recruitPool = DEPS.CampaignEngine.buildRecruitPool(
            nr.campaign.tierIdx,
            nr.campaign.milestoneReached,
            ctx.rng,
            cObj
          );
          nr.campaign.idSeq = cObj.seq;
          return { ok: true, runState: nr };
        }, 'RECRUITS_ROTATED');
        renderDrawer();
      });

      const btnMkt = el(doc, 'button', 'hud-btn', 'Rotate Stock (' + refMktCost + '₵)');
      btnMkt.type = 'button';
      btnMkt.disabled = (camp.credits || 0) < refMktCost;
      btnMkt.addEventListener('click', function () {
        sfx.click();
        store.dispatchCampaignUpdate(function (ctx) {
          const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
          if (nr.campaign.credits < refMktCost) return { ok: false };
          const cObj = { seq: nr.campaign.idSeq || 300 };
          nr.campaign.credits -= refMktCost;
          nr.campaign.marketCycle += 1;
          nr.campaign.marketInventory = DEPS.CampaignEngine.buildMarketStock(
            nr.campaign.tierIdx,
            nr.campaign.marketCycle,
            ctx.rng,
            cObj
          );
          nr.campaign.idSeq = cObj.seq;
          return { ok: true, runState: nr };
        }, 'MARKET_ROTATED');
        renderDrawer();
      });

      bar.appendChild(btnRec);
      bar.appendChild(btnMkt);
      container.appendChild(bar);

      container.appendChild(el(doc, 'div', 'drawer-section-label', 'Runner Contracts'));
      const recGrid = el(doc, 'div', 'drawer-grid-2');
      (camp.recruitPool || []).forEach(function (entry, idx) {
        const u = entry.runner;
        const card = el(doc, 'div', 'drawer-item');
        // Zero purity spoilers — clean faction & class presentation only
        card.appendChild(el(doc, 'div', 'drawer-item__title', u.name + ' · ' + u.cls + ' (Lv ' + u.level + ')'));
        card.appendChild(el(doc, 'div', 'drawer-note', DEPS.CAMPAIGN_CATALOG.CLASSES_19[u.cls].passive));
        const hb = el(doc, 'button', 'hud-btn', 'Hire (' + entry.cost + '₵)');
        hb.type = 'button';
        hb.disabled = (camp.credits || 0) < entry.cost;
        hb.addEventListener('click', function () {
          sfx.click();
          store.dispatchCampaignUpdate(function (ctx) {
            const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
            if (nr.campaign.credits < entry.cost) return { ok: false };
            nr.campaign.credits -= entry.cost;
            const hired = nr.campaign.recruitPool.splice(idx, 1)[0].runner;
            if (nr.activeSquad.length < 4) nr.activeSquad.push(hired);
            else nr.bench.push(hired);
            return { ok: true, runState: nr };
          }, 'RUNNER_HIRED');
          renderDrawer();
        });
        card.appendChild(hb);
        recGrid.appendChild(card);
      });
      container.appendChild(recGrid);

      container.appendChild(el(doc, 'div', 'drawer-section-label', 'Mezzanine Exchange (Cycle #' + (camp.marketCycle || 1) + ')'));
      const shopGrid = el(doc, 'div', 'drawer-grid-3');
      (camp.marketInventory || []).forEach(function (entry, idx) {
        const it = entry.item;
        const card = el(doc, 'div', 'drawer-item');
        card.appendChild(el(doc, 'div', 'drawer-item__title', it.name));
        card.appendChild(el(doc, 'div', 'drawer-note', it.desc));
        const bb = el(doc, 'button', 'hud-btn', 'Acquire (' + it.price + '₵)');
        bb.type = 'button';
        bb.disabled = (camp.credits || 0) < it.price;
        bb.addEventListener('click', function () {
          sfx.click();
          store.dispatchCampaignUpdate(function (ctx) {
            const nr = DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng);
            if (nr.campaign.credits < it.price) return { ok: false };
            nr.campaign.credits -= it.price;
            const bought = nr.campaign.marketInventory.splice(idx, 1)[0];
            if (bought.kind === 'wep') nr.campaign.inventory.weapons.push(bought.item);
            else if (bought.kind === 'mod') nr.campaign.inventory.mods.push(bought.item);
            else nr.campaign.inventory.tools.push(bought.item);
            DEPS.CampaignEngine.syncTopLevelStash(nr);
            return { ok: true, runState: nr };
          }, 'MARKET_PURCHASE');
          renderDrawer();
        });
        card.appendChild(bb);
        shopGrid.appendChild(card);
      });
      container.appendChild(shopGrid);
    }

    function renderCycleTab(container, s, camp) {
      const ladder = el(doc, 'div', 'drawer-item');
      ladder.appendChild(el(doc, 'div', 'drawer-item__title', 'Corp Progression Ladder'));
      DEPS.CAMPAIGN_CATALOG.TIERS.forEach(function (t, idx) {
        const prefix = idx < camp.tierIdx ? '✓ ' : idx === camp.tierIdx ? '▶ ' : '○ ';
        ladder.appendChild(el(doc, 'div', 'drawer-note', prefix + t.name + ' (' + t.code + ')'));
      });
      container.appendChild(ladder);

      const actRow = el(doc, 'div', 'hud-button-row');
      const saveBtn = el(doc, 'button', 'hud-btn', 'Save Ledger');
      saveBtn.type = 'button';
      saveBtn.addEventListener('click', function () {
        sfx.click();
        store.dispatchSave();
      });
      actRow.appendChild(saveBtn);

      if (s.hqMeterFull) {
        const rstBtn = el(doc, 'button', 'hud-btn', 'Execute Showroom Conversion');
        rstBtn.type = 'button';
        rstBtn.addEventListener('click', function () {
          closeModalSafe(dom.drawer);
          triggerShowroomReset(false);
        });
        actRow.appendChild(rstBtn);
      }

      const cleanBtn = el(doc, 'button', 'hud-btn hud-btn--danger', 'Clean Slate Reset');
      cleanBtn.type = 'button';
      cleanBtn.addEventListener('click', function () {
        sfx.click();
        store.dispatchCleanSlate({});
        store.dispatchCampaignUpdate(function (ctx) {
          return {
            ok: true,
            runState: DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng),
          };
        }, 'CAMPAIGN_REHYDRATED');
        renderDrawer();
      });
      actRow.appendChild(cleanBtn);
      container.appendChild(actRow);
    }

    // Wire top-level buttons & modal controls
    if (dom.btnOpenDrawer) {
      dom.btnOpenDrawer.addEventListener('click', function () {
        sfx.click();
        renderDrawer();
        openModalSafe(dom.drawer);
      });
    }
    if (dom.btnCloseDrawer) {
      dom.btnCloseDrawer.addEventListener('click', function () {
        closeModalSafe(dom.drawer);
      });
    }
    if (dom.drawerTabs) {
      dom.drawerTabs.addEventListener('click', function (e) {
        const t = e.target;
        const tab = t && t.getAttribute && t.getAttribute('data-drawer-tab');
        if (tab) {
          sfx.click();
          ui.drawerTab = tab;
          renderDrawer();
        }
      });
    }
    if (dom.btnAudio) {
      dom.btnAudio.addEventListener('click', function () {
        const muted = sfx.toggle();
        dom.btnAudio.textContent = muted ? '🔇' : '🔊';
      });
    }
    if (dom.btnCloseMilestone) {
      dom.btnCloseMilestone.addEventListener('click', function () {
        closeModalSafe(dom.dlgMilestone);
      });
    }
    if (dom.btnEnterTunnels) {
      dom.btnEnterTunnels.addEventListener('click', function () {
        deployOperation(null, true);
      });
    }
    if (dom.btnPrepTunnels) {
      dom.btnPrepTunnels.addEventListener('click', function () {
        closeModalSafe(dom.dlgDiamondPure);
        ui.drawerTab = 'ops';
        renderDrawer();
        openModalSafe(dom.drawer);
      });
    }
    if (dom.btnModalLegacy) {
      dom.btnModalLegacy.addEventListener('click', function () {
        sfx.click();
        store.dispatchLegacyStart({});
        store.dispatchCampaignUpdate(function (ctx) {
          return {
            ok: true,
            runState: DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng),
          };
        }, 'LEGACY_REHYDRATED');
        closeModalSafe(dom.dlgCycleReset);
      });
    }
    if (dom.btnModalClean) {
      dom.btnModalClean.addEventListener('click', function () {
        sfx.click();
        store.dispatchCleanSlate({});
        store.dispatchCampaignUpdate(function (ctx) {
          return {
            ok: true,
            runState: DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng),
          };
        }, 'CLEAN_REHYDRATED');
        closeModalSafe(dom.dlgCycleReset);
      });
    }
    if (dom.btnTrueContinue) {
      dom.btnTrueContinue.addEventListener('click', function () {
        closeModalSafe(dom.dlgTrueEnding);
      });
    }
    if (dom.btnTrueNewCycle) {
      dom.btnTrueNewCycle.addEventListener('click', function () {
        store.dispatchCleanSlate({});
        store.dispatchCampaignUpdate(function (ctx) {
          return {
            ok: true,
            runState: DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng),
          };
        }, 'NEW_CYCLE_REHYDRATED');
        closeModalSafe(dom.dlgTrueEnding);
      });
    }

    const unsubscribe = store.subscribe(function (payload) {
      // Automatically re-enrich if Clean Slate or Legacy Start ran from F3 debug panel
      if (payload.changeType === 'CLEAN_SLATE' || payload.changeType === 'LEGACY_START') {
        const snap = store.getState();
        if (!snap.runState.campaign) {
          store.dispatchCampaignUpdate(function (ctx) {
            return {
              ok: true,
              runState: DEPS.CampaignEngine.ensureCampaignHydrated(ctx.runState, ctx.metaState, ctx.rng),
            };
          }, 'CAMPAIGN_HYDRATED');
          return;
        }
      }
      renderPersistentHud();
      if (dom.drawer && dom.drawer.open) {
        renderDrawer();
      }
    });

    renderPersistentHud();

    return {
      renderPersistentHud: renderPersistentHud,
      renderDrawer: renderDrawer,
      destroy: function () {
        unsubscribe();
      },
    };
  }

  return {
    mountCampaignOverlay: mountCampaignOverlay,
  };
});
