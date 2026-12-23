/**
 * campaignEngine.js — Pure, Seeded-RNG 3-Band Tactical, 8x8 License Board & Slag->Diamond Engine
 *
 * Strictly adheres to RESTART_INVARIANTS.md, PROGRESSION_MATH.md, and DESIGN_BIBLE.md:
 * - Zero DOM/canvas imports; explicit seeded RNG parameter on every randomized operation.
 * - Uses ProgressionMath for all runner creation, XP rewards, and level-up ticks.
 * - Derived 8x8 License Board bonuses & stance modifiers NEVER mutate historical
 *   HP/TP/Attribute progression ledgers.
 * - Hidden Purity Trap (never spoiled in chrome): deploying any House agent marks
 *   campaign.everUsedHouseAgent = true, routing Diamond Corp victory to Showroom
 *   Clone conversion instead of Maintenance Tunnels -> The Arbiter (True Ending).
 *
 * Zero-build compatible: browser classic <script> & Node CommonJS.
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
      ProgressionMath: require('./progressionMath'),
      ArbiterAggro: require('./arbiterAggro'),
      CycleReset: require('./cycleReset'),
      FlavorGenerator: require('./flavorGenerator'),
    };
  } else if (root) {
    const v = root.Variance || {};
    const cat = root.CAMPAIGN_CATALOG || v.CAMPAIGN_CATALOG;
    deps = {
      PROGRESSION_CONFIG: root.PROGRESSION_CONFIG || v.PROGRESSION_CONFIG,
      COMBAT_CONFIG: root.COMBAT_CONFIG || v.COMBAT_CONFIG,
      SAVE_CONFIG: root.SAVE_CONFIG || v.SAVE_CONFIG,
      NAMES_DATA: root.NAMES_DATA || v.NAMES_DATA,
      CAMPAIGN_CATALOG: cat,
      getLicenseBoardForClass:
        (v.CampaignCatalog && v.CampaignCatalog.getLicenseBoardForClass) ||
        root.getLicenseBoardForClass ||
        null,
      ProgressionMath: root.ProgressionMath || v.ProgressionMath,
      ArbiterAggro: root.ArbiterAggro || v.ArbiterAggro,
      CycleReset: root.CycleReset || v.CycleReset,
      FlavorGenerator: root.FlavorGenerator || v.FlavorGenerator,
    };
  }

  const exported = factory(deps);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.CampaignEngine = exported;
    root.Variance = root.Variance || {};
    root.Variance.CampaignEngine = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DEPS) {
  'use strict';

  function requireRng(rng, fnName) {
    if (typeof rng !== 'function') {
      throw new TypeError(fnName + ' requires an explicit seeded rng function.');
    }
  }

  function pickSeeded(list, rng) {
    if (!Array.isArray(list) || list.length === 0) {
      return null;
    }
    const idx = Math.min(list.length - 1, Math.floor(rng() * list.length));
    return list[idx];
  }

  function nextDeterministicId(prefix, counterObj) {
    counterObj.seq = (counterObj.seq || 0) + 1;
    return prefix + '_' + counterObj.seq;
  }

  function cloneDeep(val) {
    if (val === null || val === undefined || typeof val !== 'object') {
      return val;
    }
    if (Array.isArray(val)) {
      return val.map(cloneDeep);
    }
    const out = {};
    const keys = Object.keys(val);
    for (let i = 0; i < keys.length; i += 1) {
      out[keys[i]] = cloneDeep(val[keys[i]]);
    }
    return out;
  }

  function resolveClassForEntityArchetype(entityId, archetypeId) {
    const classes = DEPS.CAMPAIGN_CATALOG.CLASSES_19;
    const names = Object.keys(classes);
    for (let i = 0; i < names.length; i += 1) {
      const c = classes[names[i]];
      if (c.entityId === entityId && c.archetypeId === archetypeId) {
        return names[i];
      }
    }
    for (let j = 0; j < names.length; j += 1) {
      if (classes[names[j]].entityId === entityId) {
        return names[j];
      }
    }
    return 'Block Jock';
  }

  function getBoard(clsName) {
    if (typeof DEPS.getLicenseBoardForClass === 'function') {
      return DEPS.getLicenseBoardForClass(clsName);
    }
    throw new Error('getLicenseBoardForClass unavailable; load campaignCatalog.js first.');
  }

  function makeWeapon(templateKey, tierBoost, rng, counterObj) {
    requireRng(rng, 'makeWeapon');
    const templates = DEPS.CAMPAIGN_CATALOG.WEAPON_TEMPLATES;
    let tmpl = templates[0];
    for (let i = 0; i < templates.length; i += 1) {
      if (templates[i].key === templateKey) {
        tmpl = templates[i];
        break;
      }
    }
    const prof = DEPS.CAMPAIGN_CATALOG.WEAPON_PROFS[tmpl.prof];
    const boost = Math.max(0, Math.floor(Number(tierBoost) || 0));
    const w = Object.assign({}, tmpl, {
      id: nextDeterministicId('wep', counterObj),
      mods: [],
      deprecated: false,
      dmgType: prof.dmgType,
      minD: tmpl.minD + boost * 3,
      maxD: tmpl.maxD + boost * 4,
      price: tmpl.price + boost * 30,
    });
    // Canonical LT-on-Chan low-probability crossover from PROCGEN_NAMING.md / NAMES_DATA
    const ltChance =
      (DEPS.NAMES_DATA && DEPS.NAMES_DATA.config && DEPS.NAMES_DATA.config.ltOnChanChance) || 0.12;
    if (w.entityId === 'chan' && rng() < ltChance) {
      w.maxD += 3;
      w.hasLtVariance = true;
      w.name = w.name + ' [LT-Milled]';
      w.desc = 'Standardized Carbon issue; LT-04 milled; runs warm on rapid strings.';
    }
    return w;
  }

  function makeMod(templateKey, counterObj) {
    const templates = DEPS.CAMPAIGN_CATALOG.MOD_TEMPLATES;
    let tmpl = templates[0];
    for (let i = 0; i < templates.length; i += 1) {
      if (templates[i].key === templateKey) {
        tmpl = templates[i];
        break;
      }
    }
    return Object.assign({}, tmpl, {
      id: nextDeterministicId('mod', counterObj),
    });
  }

  function makeTool(templateKey, counterObj) {
    const templates = DEPS.CAMPAIGN_CATALOG.TOOL_TEMPLATES;
    let tmpl = templates[0];
    for (let i = 0; i < templates.length; i += 1) {
      if (templates[i].key === templateKey) {
        tmpl = templates[i];
        break;
      }
    }
    return Object.assign({}, tmpl, {
      id: nextDeterministicId('tool', counterObj),
      deprecated: false,
    });
  }

  function syncRunnerEquippedGearArray(runner) {
    const list = [];
    if (runner.weapon && typeof runner.weapon === 'object') {
      list.push(cloneDeep(runner.weapon));
    }
    if (runner.tool && typeof runner.tool === 'object') {
      list.push(cloneDeep(runner.tool));
    }
    runner.equippedGear = list;
    return runner;
  }

  function createZeroBoardBonuses() {
    return {
      STR: 0,
      DEF: 0,
      AGI: 0,
      DEX: 0,
      INT: 0,
      maxHp: 0,
      maxTp: 0,
      critBonus: 0,
      strainRes: 0,
    };
  }

  /**
   * Derives combat stats without ever mutating historical runner.maxHp,
   * runner.maxTp, or runner.attributes progression ledgers.
   */
  function getEffectiveRunnerStats(runner) {
    const bonuses = (runner && runner.boardBonuses) || createZeroBoardBonuses();
    const baseAttrs = (runner && runner.attributes) || {};
    const effMaxHp = (runner.maxHp || 100) + (bonuses.maxHp || 0);
    const effMaxTp = (runner.maxTp || 18) + (bonuses.maxTp || 0);
    const curHp =
      runner.currentHp !== undefined ? Math.min(effMaxHp, Math.max(0, runner.currentHp)) : effMaxHp;
    const curTp =
      runner.currentTp !== undefined ? Math.min(effMaxTp, Math.max(0, runner.currentTp)) : effMaxTp;
    const stanceMods = DEPS.ArbiterAggro.getDerivedCombatModifiers(runner, DEPS.COMBAT_CONFIG);

    return {
      maxHp: effMaxHp,
      maxTp: effMaxTp,
      hp: curHp,
      tp: curTp,
      STR: (baseAttrs.STR || 0) + (bonuses.STR || 0),
      DEF: (baseAttrs.DEF || 0) + (bonuses.DEF || 0),
      AGI: (baseAttrs.AGI || 0) + (bonuses.AGI || 0),
      DEX: (baseAttrs.DEX || 0) + (bonuses.DEX || 0),
      INT: (baseAttrs.INT || 0) + (bonuses.INT || 0),
      critBonus: (bonuses.critBonus || 0) + (stanceMods.critChanceBonus || 0),
      strainRes: bonuses.strainRes || 0,
      stanceMods: stanceMods,
    };
  }

  /**
   * Upgrades or creates a canonical runner strictly via Slice 1 ProgressionMath.
   */
  function enrichRunnerForCampaign(baseRunner, clsName, rng, counterObj, milestoneReached) {
    requireRng(rng, 'enrichRunnerForCampaign');
    const resolvedCls =
      clsName && DEPS.CAMPAIGN_CATALOG.CLASSES_19[clsName]
        ? clsName
        : resolveClassForEntityArchetype(baseRunner.entityId, baseRunner.archetypeId);
    const clsInfo = DEPS.CAMPAIGN_CATALOG.CLASSES_19[resolvedCls];
    const r = cloneDeep(baseRunner);

    if (!r.name || /^Neophyte\b/.test(r.name) || r.name === r.id) {
      const named = DEPS.FlavorGenerator.generateRunnerName(
        { entityId: r.entityId, archetypeId: r.archetypeId },
        rng,
        DEPS.NAMES_DATA
      );
      r.name = named.displayName;
    }

    r.cls = resolvedCls;
    r.band = r.band || DEPS.CAMPAIGN_CATALOG.ARCHETYPE_BANDS[r.archetypeId] || 'MID';
    if (!r.stanceId) {
      if (r.entityId === 'silas') r.stanceId = 'heraldic';
      else if (r.entityId === 'unmended') r.stanceId = 'unmended';
      else r.stanceId = 'chaotic';
    }
    if (r.stanceRevealed === undefined) {
      r.stanceRevealed =
        r.entityId === 'unmended' || r.entityId === 'silas' ? Boolean(milestoneReached) : true;
    }
    r.alive = r.alive !== false;
    r.boardBonuses = Object.assign(createZeroBoardBonuses(), r.boardBonuses || {});
    r.unlockedTiles = Array.isArray(r.unlockedTiles) && r.unlockedTiles.length > 0
      ? r.unlockedTiles.slice()
      : ['3,3'];
    r.unlockedProficiencies = Array.isArray(r.unlockedProficiencies) && r.unlockedProficiencies.length > 0
      ? r.unlockedProficiencies.slice()
      : [clsInfo.startProf];
    r.unlockedSkills = Array.isArray(r.unlockedSkills) && r.unlockedSkills.length > 0
      ? r.unlockedSkills.slice()
      : [clsInfo.skills[0]];
    r.equippedSkills = Array.isArray(r.equippedSkills) && r.equippedSkills.length > 0
      ? r.equippedSkills.slice()
      : [clsInfo.skills[0]];
    if (!r.weapon) {
      r.weapon = makeWeapon(clsInfo.defWep, 0, rng, counterObj);
    }
    if (r.tool === undefined) {
      r.tool = null;
    }

    const eff = getEffectiveRunnerStats(r);
    if (r.currentHp === undefined) r.currentHp = eff.maxHp;
    if (r.currentTp === undefined) r.currentTp = eff.maxTp;

    return syncRunnerEquippedGearArray(r);
  }

  function createCampaignRunner(clsName, targetLevel, rng, counterObj, milestoneReached) {
    requireRng(rng, 'createCampaignRunner');
    const c = DEPS.CAMPAIGN_CATALOG.CLASSES_19[clsName] || DEPS.CAMPAIGN_CATALOG.CLASSES_19['Block Jock'];
    const id = nextDeterministicId('runner', counterObj);
    let runner = DEPS.ProgressionMath.createRunner(
      {
        id: id,
        entityId: c.entityId,
        archetypeId: c.archetypeId,
      },
      DEPS.PROGRESSION_CONFIG
    );
    const lvl = Math.max(1, Math.min(99, Math.floor(Number(targetLevel) || 1)));
    for (let l = 1; l < lvl; l += 1) {
      runner = DEPS.ProgressionMath.applyLevelUp(
        runner,
        c.archetypeId,
        c.entityId,
        rng,
        DEPS.PROGRESSION_CONFIG
      ).runner;
    }
    const enriched = enrichRunnerForCampaign(runner, clsName, rng, counterObj, milestoneReached);
    const eff = getEffectiveRunnerStats(enriched);
    enriched.currentHp = eff.maxHp;
    enriched.currentTp = eff.maxTp;
    return enriched;
  }

  function isTileAdjacentUnlocked(runner, r, col) {
    const unlocked = (runner && runner.unlockedTiles) || [];
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (let i = 0; i < dirs.length; i += 1) {
      const key = (r + dirs[i][0]) + ',' + (col + dirs[i][1]);
      if (unlocked.indexOf(key) !== -1) {
        return true;
      }
    }
    return false;
  }

  /**
   * Unlocks an 8x8 License Board tile using LP.
   * Stores derived bonuses in runner.boardBonuses so historical runner.maxHp,
   * runner.maxTp, and runner.attributes remain 100% untouched.
   */
  function unlockLicenseTile(runner, tileKey) {
    const next = cloneDeep(runner);
    const board = getBoard(next.cls || 'Block Jock');
    const tile = board.byKey[tileKey];
    if (!tile) {
      return { ok: false, reason: 'unknown_tile', runner: next };
    }
    if (next.unlockedTiles.indexOf(tile.key) !== -1) {
      return { ok: false, reason: 'already_unlocked', runner: next };
    }
    if (!isTileAdjacentUnlocked(next, tile.r, tile.col)) {
      return { ok: false, reason: 'not_adjacent', runner: next };
    }
    if ((next.lp || 0) < tile.lp) {
      return { ok: false, reason: 'insufficient_lp', runner: next };
    }

    next.lp -= tile.lp;
    next.unlockedTiles.push(tile.key);
    next.boardBonuses = Object.assign(createZeroBoardBonuses(), next.boardBonuses || {});

    if (tile.kind === 'prof' && next.unlockedProficiencies.indexOf(tile.prof) === -1) {
      next.unlockedProficiencies.push(tile.prof);
    } else if (tile.kind === 'skill' && next.unlockedSkills.indexOf(tile.skillId) === -1) {
      next.unlockedSkills.push(tile.skillId);
      if (next.equippedSkills.length < 3) {
        next.equippedSkills.push(tile.skillId);
      }
    } else if (tile.kind === 'passive') {
      if (tile.type === 'stat' && tile.stat) {
        next.boardBonuses[tile.stat] = (next.boardBonuses[tile.stat] || 0) + tile.val;
      } else if (tile.type === 'hp') {
        next.boardBonuses.maxHp += tile.val;
        next.currentHp = (next.currentHp || next.maxHp) + tile.val;
      } else if (tile.type === 'tp') {
        next.boardBonuses.maxTp += tile.val;
        next.currentTp = (next.currentTp || next.maxTp) + tile.val;
      } else if (tile.type === 'crit') {
        next.boardBonuses.critBonus = Math.round(((next.boardBonuses.critBonus || 0) + tile.val) * 1e4) / 1e4;
      } else if (tile.type === 'res') {
        next.boardBonuses.strainRes += tile.val;
      }
    } else if (tile.kind === 'trait') {
      next.boardBonuses.maxHp += 30;
      next.boardBonuses.maxTp += 8;
      next.boardBonuses.critBonus = Math.round(((next.boardBonuses.critBonus || 0) + 0.08) * 1e4) / 1e4;
      next.boardBonuses.STR += 3;
      next.boardBonuses.DEF += 3;
      next.boardBonuses.AGI += 3;
      next.boardBonuses.DEX += 3;
      next.boardBonuses.INT += 3;
      next.currentHp = (next.currentHp || next.maxHp) + 30;
      next.currentTp = (next.currentTp || next.maxTp) + 8;
    }

    return { ok: true, tile: tile, runner: next };
  }

  /**
   * Pivot Houses (Chan, Tark, Lian-Ti) toggle Heraldic <-> Chaotic after Carbon milestone.
   * Exclusions: Unmended fixed Chaotic; Silas fixed Heraldic (Design Bible Section 5).
   */
  function toggleRunnerStance(runner, milestoneReached) {
    if (!milestoneReached) {
      return { ok: false, reason: 'stances_sealed', runner: runner };
    }
    if (runner.entityId === 'unmended' || runner.entityId === 'silas') {
      return { ok: false, reason: 'stance_fixed_by_posture', runner: runner };
    }
    const next = cloneDeep(runner);
    next.stanceId = next.stanceId === 'heraldic' ? 'chaotic' : 'heraldic';
    next.alignedWithSilas = next.stanceId === 'heraldic';
    return { ok: true, runner: next, stanceId: next.stanceId };
  }

  function buildMarketStock(tierIdx, marketCycle, rng, counterObj) {
    requireRng(rng, 'buildMarketStock');
    const stock = [];
    const weps = DEPS.CAMPAIGN_CATALOG.WEAPON_TEMPLATES;
    const uWeps = weps.filter(function (w) { return w.entityId === 'unmended'; });
    const hWeps = weps.filter(function (w) { return w.entityId !== 'unmended' && w.tier <= tierIdx + 2; });

    for (let i = 0; i < 3; i += 1) {
      stock.push({ kind: 'wep', item: makeWeapon(pickSeeded(uWeps, rng).key, tierIdx, rng, counterObj) });
    }
    for (let j = 0; j < 2; j += 1) {
      stock.push({ kind: 'wep', item: makeWeapon(pickSeeded(hWeps, rng).key, Math.max(0, tierIdx - 1), rng, counterObj) });
    }
    for (let m = 0; m < 2; m += 1) {
      stock.push({ kind: 'mod', item: makeMod(pickSeeded(DEPS.CAMPAIGN_CATALOG.MOD_TEMPLATES, rng).key, counterObj) });
    }
    stock.push({ kind: 'tool', item: makeTool(pickSeeded(DEPS.CAMPAIGN_CATALOG.TOOL_TEMPLATES, rng).key, counterObj) });
    return stock;
  }

  function buildRecruitPool(tierIdx, milestoneReached, rng, counterObj) {
    requireRng(rng, 'buildRecruitPool');
    const classes = DEPS.CAMPAIGN_CATALOG.CLASSES_19;
    const allNames = Object.keys(classes);
    const uCls = allNames.filter(function (k) { return classes[k].entityId === 'unmended'; });
    const hCls = allNames.filter(function (k) { return classes[k].entityId !== 'unmended'; });
    const baseLv = DEPS.CAMPAIGN_CATALOG.TIERS[tierIdx].baseLv;

    return [
      { runner: createCampaignRunner(pickSeeded(uCls, rng), baseLv, rng, counterObj, milestoneReached), cost: 65 + baseLv * 10 },
      { runner: createCampaignRunner(pickSeeded(hCls, rng), baseLv + 1, rng, counterObj, milestoneReached), cost: 95 + baseLv * 15 },
      { runner: createCampaignRunner(pickSeeded(hCls, rng), baseLv + 1, rng, counterObj, milestoneReached), cost: 95 + baseLv * 15 },
      { runner: createCampaignRunner(pickSeeded(hCls, rng), baseLv + 1, rng, counterObj, milestoneReached), cost: 95 + baseLv * 15 },
    ];
  }

  function makeEnemySpec(clsName, level, role, counterObj) {
    const c = DEPS.CAMPAIGN_CATALOG.CLASSES_19[clsName] || DEPS.CAMPAIGN_CATALOG.CLASSES_19['Denier'];
    const arch = DEPS.PROGRESSION_CONFIG.archetypes[c.archetypeId];
    const ent = DEPS.PROGRESSION_CONFIG.entities[c.entityId];
    const hpMult = role === 'runBoss' ? 1.45 : role === 'floorBoss' ? 1.25 : role === 'elite' ? 1.12 : 1.0;
    const maxHp = Math.round((arch.baseHp + (level - 1) * arch.hpPerLevel * ent.hpMultiplier) * 0.72 * hpMult);
    return {
      id: nextDeterministicId('foe', counterObj),
      name: role === 'runBoss' || role === 'floorBoss' ? clsName + ' Prime' : clsName,
      cls: clsName,
      entityId: c.entityId,
      archetypeId: c.archetypeId,
      band: DEPS.CAMPAIGN_CATALOG.ARCHETYPE_BANDS[c.archetypeId] || 'MID',
      role: role,
      level: level,
      hp: maxHp,
      maxHp: maxHp,
      shield: c.entityId === 'tark' && c.archetypeId === 'tank_bruiser' ? 18 : 0,
      sealed: c.entityId === 'tark' && c.archetypeId === 'tank_bruiser',
      str: arch.baseAttributes.STR + (level - 1) * 2,
      def: arch.baseAttributes.DEF + (level - 1),
      agi: arch.baseAttributes.AGI + (level - 1),
      strain: [],
      writ: false,
      pinned: false,
    };
  }

  function buildOpsBoard(tierIdx, tierWins, assimilatedTemplates, rng, counterObj) {
    requireRng(rng, 'buildOpsBoard');
    const tiers = DEPS.CAMPAIGN_CATALOG.TIERS;
    const tier = tiers[tierIdx];
    const canPromote =
      tierWins >= DEPS.CAMPAIGN_CATALOG.economy.tierWinsToPromote || tierIdx === tiers.length - 1;
    const classes = DEPS.CAMPAIGN_CATALOG.CLASSES_19;
    const allCls = Object.keys(classes);
    const houseCls = allCls.filter(function (k) { return classes[k].entityId !== 'unmended'; });

    const site1 = DEPS.FlavorGenerator.generateSiteName({ kind: 'dungeon' }, rng, DEPS.NAMES_DATA);
    const site2 = DEPS.FlavorGenerator.generateSiteName({ kind: 'dungeon' }, rng, DEPS.NAMES_DATA);
    const lv1 = tier.baseLv;
    const lv2 = tier.baseLv + 1;

    const ops = [
      {
        id: nextDeterministicId('op', counterObj),
        title: site1.name,
        stamp: site1.stamp,
        kind: 'standard',
        locked: false,
        isPromo: false,
        isDiamondBoss: false,
        isMaintenanceTunnels: false,
        questTier: tier.tier,
        credReward: 95 * tier.tier,
        scrapReward: 45 * tier.tier,
        enemyLevel: lv1,
        enemies: [
          makeEnemySpec(pickSeeded(allCls, rng), lv1, 'elite', counterObj),
          makeEnemySpec(pickSeeded(allCls, rng), lv1, 'standard', counterObj),
        ],
      },
      {
        id: nextDeterministicId('op', counterObj),
        title: site2.name,
        stamp: site2.stamp,
        kind: 'standard',
        locked: false,
        isPromo: false,
        isDiamondBoss: false,
        isMaintenanceTunnels: false,
        questTier: tier.tier,
        credReward: 120 * tier.tier,
        scrapReward: 55 * tier.tier,
        enemyLevel: lv2,
        enemies: [
          makeEnemySpec(pickSeeded(allCls, rng), lv2, 'elite', counterObj),
          makeEnemySpec(pickSeeded(allCls, rng), lv2, 'standard', counterObj),
          makeEnemySpec(pickSeeded(allCls, rng), lv2, 'standard', counterObj),
        ],
      },
    ];

    // Inject an assimilated Showroom Clone into higher-tier contracts when Legacy pool exists
    if (Array.isArray(assimilatedTemplates) && assimilatedTemplates.length > 0 && tierIdx >= 1) {
      const tpl = pickSeeded(assimilatedTemplates, rng);
      if (tpl) {
        const cloneCls = resolveClassForEntityArchetype(
          tpl.originalEntityId || 'silas',
          tpl.archetypeId || 'mid_firearm'
        );
        const cloneEnemy = makeEnemySpec(cloneCls, lv2, 'elite', counterObj);
        cloneEnemy.name = 'Clone: ' + (tpl.name || cloneCls);
        cloneEnemy.entityId = 'arbiter';
        ops[1].enemies[0] = cloneEnemy;
      }
    }

    if (tierIdx === tiers.length - 1) {
      const apexSite = DEPS.FlavorGenerator.generateSiteName({ kind: 'arbiter' }, rng, DEPS.NAMES_DATA);
      ops.push({
        id: nextDeterministicId('op', counterObj),
        title: 'Diamond Apex // ' + apexSite.name,
        stamp: 'Ъ',
        kind: 'diamond_apex',
        locked: false,
        isPromo: true,
        isDiamondBoss: true,
        isMaintenanceTunnels: false,
        questTier: 5,
        credReward: 500,
        scrapReward: 200,
        enemyLevel: 15,
        enemies: [
          makeEnemySpec('Goliath', 15, 'runBoss', counterObj),
          makeEnemySpec('Enforcer', 14, 'elite', counterObj),
          makeEnemySpec('Harbinger', 14, 'elite', counterObj),
        ],
      });
    } else {
      const nextTier = tiers[tierIdx + 1];
      const pLv = tier.baseLv + 2;
      ops.push({
        id: nextDeterministicId('op', counterObj),
        title: nextTier.name + ' Charter Promotion',
        stamp: 'Ф',
        kind: 'promotion',
        locked: !canPromote,
        isPromo: true,
        isDiamondBoss: false,
        isMaintenanceTunnels: false,
        questTier: tier.tier,
        credReward: 180 * tier.tier,
        scrapReward: 90 * tier.tier,
        enemyLevel: pLv,
        enemies: [
          makeEnemySpec(pickSeeded(houseCls, rng), pLv, 'floorBoss', counterObj),
          makeEnemySpec(pickSeeded(allCls, rng), pLv - 1, 'standard', counterObj),
          makeEnemySpec(pickSeeded(allCls, rng), pLv - 1, 'standard', counterObj),
        ],
      });
    }

    return ops;
  }

  function buildMaintenanceTunnelsOperation(counterObj) {
    return {
      id: nextDeterministicId('arb_op', counterObj),
      title: 'Maintenance Tunnels // Baseline Substation',
      stamp: 'Ъ',
      kind: 'arbiter_boss',
      locked: false,
      isPromo: false,
      isDiamondBoss: false,
      isMaintenanceTunnels: true,
      questTier: 5,
      credReward: 0,
      scrapReward: 0,
      enemyLevel: 18,
      enemies: [
        {
          id: nextDeterministicId('foe', counterObj),
          name: 'The Arbiter',
          cls: 'Harbinger',
          entityId: 'arbiter',
          archetypeId: 'mid_tech',
          band: 'MID',
          role: 'runBoss',
          level: 18,
          hp: 460,
          maxHp: 460,
          shield: 30,
          sealed: false,
          str: 30,
          def: 18,
          agi: 22,
          strain: [],
          writ: false,
          pinned: false,
        },
        {
          id: nextDeterministicId('foe', counterObj),
          name: 'Showroom Clone Alpha',
          cls: 'Denier',
          entityId: 'arbiter',
          archetypeId: 'tank_bruiser',
          band: 'CLOSE',
          role: 'elite',
          level: 16,
          hp: 170,
          maxHp: 170,
          shield: 20,
          sealed: true,
          str: 22,
          def: 15,
          agi: 17,
          strain: [],
          writ: false,
          pinned: false,
        },
        {
          id: nextDeterministicId('foe', counterObj),
          name: 'Showroom Clone Beta',
          cls: 'Harbinger',
          entityId: 'arbiter',
          archetypeId: 'long_range',
          band: 'LONG',
          role: 'elite',
          level: 16,
          hp: 150,
          maxHp: 150,
          shield: 0,
          sealed: false,
          str: 24,
          def: 13,
          agi: 19,
          strain: [],
          writ: false,
          pinned: false,
        },
      ],
    };
  }

  function syncTopLevelStash(runState) {
    if (!runState.campaign || !runState.campaign.inventory) {
      return runState;
    }
    const inv = runState.campaign.inventory;
    const combined = []
      .concat(inv.weapons || [])
      .concat(inv.mods || [])
      .concat(inv.tools || []);
    runState.unequippedStash = cloneDeep(combined);
    return runState;
  }

  /**
   * Ensures runState carries an initialized, backward-compatible campaign slice
   * and enriched squad runners without breaking any Slice 1–5 ledger invariants.
   */
  function ensureCampaignHydrated(runState, metaState, rng) {
    requireRng(rng, 'ensureCampaignHydrated');
    const nextRun = cloneDeep(runState);
    const existing = nextRun.campaign || null;
    const counterObj = { seq: (existing && existing.idSeq) || 1 };

    const milestoneReached = Boolean(existing && existing.milestoneReached);
    const starterClasses = ['Block Jock', 'Scrapper', 'Spotshot', 'Longgun'];

    nextRun.activeSquad = (nextRun.activeSquad || []).map(function (r, idx) {
      const hint = r.cls || (r.entityId === 'unmended' ? starterClasses[idx % starterClasses.length] : null);
      return enrichRunnerForCampaign(r, hint, rng, counterObj, milestoneReached);
    });
    nextRun.bench = (nextRun.bench || []).map(function (r) {
      return enrichRunnerForCampaign(r, r.cls || null, rng, counterObj, milestoneReached);
    });

    if (!existing) {
      const corpGen = DEPS.FlavorGenerator.generateRunnerName(
        { entityId: 'unmended', archetypeId: 'tank_bruiser' },
        rng,
        DEPS.NAMES_DATA
      );
      if (nextRun.activeSquad[0] && !nextRun.activeSquad[0].tool) {
        nextRun.activeSquad[0].tool = makeTool('u_earplug', counterObj);
        syncRunnerEquippedGearArray(nextRun.activeSquad[0]);
      }
      if (nextRun.activeSquad[1] && !nextRun.activeSquad[1].tool) {
        nextRun.activeSquad[1].tool = makeTool('u_jumper', counterObj);
        syncRunnerEquippedGearArray(nextRun.activeSquad[1]);
      }

      const inventory = {
        weapons: [
          makeWeapon('u_pole', 0, rng, counterObj),
          makeWeapon('u_knucks', 0, rng, counterObj),
          makeWeapon('u_pistol', 0, rng, counterObj),
        ],
        mods: [makeMod('m_spire', counterObj), makeMod('m_heat', counterObj)],
        tools: [makeTool('u_telband', counterObj), makeTool('u_charter', counterObj)],
      };

      nextRun.campaign = {
        idSeq: counterObj.seq,
        corpName: corpGen.displayName,
        tierIdx: 0,
        tierWins: 0,
        totalWins: 0,
        credits: DEPS.CAMPAIGN_CATALOG.economy.startingCredits,
        scrap: DEPS.CAMPAIGN_CATALOG.economy.startingScrap,
        milestoneReached: false,
        arbiterUnlocked: false,
        trueEndingCleared: false,
        // Hidden Purity state — never surfaced as a spoiler badge in HUD
        everUsedHouseAgent: nextRun.activeSquad.some(function (u) {
          return u.entityId !== 'unmended';
        }),
        marketCycle: 1,
        inventory: inventory,
        marketInventory: buildMarketStock(0, 1, rng, counterObj),
        recruitPool: buildRecruitPool(0, false, rng, counterObj),
        opsBoard: buildOpsBoard(
          0,
          0,
          (metaState && metaState.assimilatedEnemyTemplates) || [],
          rng,
          counterObj
        ),
        tacticalEncounter: null,
      };
      nextRun.campaign.idSeq = counterObj.seq;
      syncTopLevelStash(nextRun);
    } else {
      nextRun.campaign.idSeq = counterObj.seq;
      if (!Array.isArray(nextRun.campaign.opsBoard) || nextRun.campaign.opsBoard.length === 0) {
        nextRun.campaign.opsBoard = buildOpsBoard(
          nextRun.campaign.tierIdx || 0,
          nextRun.campaign.tierWins || 0,
          (metaState && metaState.assimilatedEnemyTemplates) || [],
          rng,
          counterObj
        );
        nextRun.campaign.idSeq = counterObj.seq;
      }
    }

    if (!nextRun.campaign.tacticalEncounter && nextRun.campaign.opsBoard.length > 0) {
      nextRun.campaign.tacticalEncounter = createTacticalEncounterFromOp(
        nextRun.activeSquad,
        nextRun.campaign.opsBoard[0]
      );
    }

    return nextRun;
  }

  // ---------------------------------------------------------------------------
  // Strict 3-Band Range Targeting & Pure Seeded Tactical Resolution
  // ---------------------------------------------------------------------------

  function getBandModifier(actorBand, profKey) {
    const pr = DEPS.CAMPAIGN_CATALOG.WEAPON_PROFS[profKey];
    if (!pr) {
      return { mult: 1.0, accMod: 0, pierce: 0, tag: '100%' };
    }
    if (profKey === 'ranged_long') {
      if (actorBand === 'LONG') return { mult: 1.25, accMod: 10, pierce: 0.2, tag: '+25% · +20% Pierce' };
      if (actorBand === 'MID') return { mult: 1.0, accMod: 0, pierce: 0, tag: '100%' };
      return { mult: 0.6, accMod: -25, pierce: 0, tag: '-40% Crowded' };
    }
    if (profKey === 'ranged_rifle') {
      if (actorBand === 'MID') return { mult: 1.1, accMod: 5, pierce: 0, tag: '+10% Optimal' };
      if (actorBand === 'LONG') return { mult: 0.9, accMod: -5, pierce: 0, tag: '90% Far' };
      return { mult: 0.75, accMod: -20, pierce: 0, tag: '-25% Crowded' };
    }
    if (profKey === 'ranged_sidearm') {
      if (actorBand === 'LONG') return { mult: 0.75, accMod: -15, pierce: 0, tag: '-25% Far' };
      return { mult: 1.1, accMod: 5, pierce: 0, tag: '+10% Optimal' };
    }
    return { mult: 1.0, accMod: 0, pierce: pr.pierce || 0, tag: actorBand };
  }

  function getValidTargetIndices(actor, enemies, modeKey) {
    if (!actor || !Array.isArray(enemies)) {
      return [];
    }
    const enemyCloseAlive = enemies.some(function (e) {
      return e.hp > 0 && e.band === 'CLOSE';
    });
    const enemyMidAlive = enemies.some(function (e) {
      return e.hp > 0 && e.band === 'MID';
    });
    const valid = [];

    if (modeKey === 'weapon') {
      const prof = (actor.weapon && actor.weapon.prof) || 'blunt_heavy';
      const pr = DEPS.CAMPAIGN_CATALOG.WEAPON_PROFS[prof] || DEPS.CAMPAIGN_CATALOG.WEAPON_PROFS.blunt_heavy;
      for (let idx = 0; idx < enemies.length; idx += 1) {
        const e = enemies[idx];
        if (!e || e.hp <= 0) continue;
        if (pr.reach) {
          if (actor.band === 'CLOSE' && (e.band === 'CLOSE' || e.band === 'MID')) valid.push(idx);
          else if (actor.band === 'MID' && e.band === 'CLOSE') valid.push(idx);
        } else if (prof === 'ranged_rifle' || prof === 'ranged_long' || prof === 'tark_tech') {
          valid.push(idx);
        } else if (prof === 'ranged_sidearm' || prof === 'lt_grid') {
          if (actor.band === 'LONG' && e.band === 'CLOSE') valid.push(idx);
          else if ((actor.band === 'CLOSE' || actor.band === 'MID') && (e.band === 'CLOSE' || e.band === 'MID')) valid.push(idx);
        } else if (actor.band === 'CLOSE') {
          if (e.band === 'CLOSE') valid.push(idx);
          else if (!enemyCloseAlive && e.band === 'MID') valid.push(idx);
          else if (!enemyCloseAlive && !enemyMidAlive && e.band === 'LONG') valid.push(idx);
        }
      }
      return valid;
    }

    if (typeof modeKey === 'string' && modeKey.indexOf('sk') === 0) {
      const sIdx = Number(modeKey.slice(2));
      const skillId = actor.equippedSkills && actor.equippedSkills[sIdx];
      const sk = skillId ? DEPS.CAMPAIGN_CATALOG.SKILLS[skillId] : null;
      if (!sk) return [];
      if (sk.scope === 'self' || sk.scope === 'ally_squad') {
        for (let i = 0; i < enemies.length; i += 1) {
          if (enemies[i] && enemies[i].hp > 0) valid.push(i);
        }
        return valid;
      }
      if (sk.from && sk.from.indexOf(actor.band) === -1) {
        return [];
      }
      for (let j = 0; j < enemies.length; j += 1) {
        const foe = enemies[j];
        if (!foe || foe.hp <= 0) continue;
        if (
          !sk.to ||
          sk.to.indexOf(foe.band) !== -1 ||
          (!enemyCloseAlive && sk.to.indexOf('CLOSE') !== -1 && foe.band === 'MID') ||
          (!enemyCloseAlive && !enemyMidAlive && sk.to.indexOf('CLOSE') !== -1 && foe.band === 'LONG')
        ) {
          valid.push(j);
        }
      }
      return valid;
    }

    for (let k = 0; k < enemies.length; k += 1) {
      if (enemies[k] && enemies[k].hp > 0) valid.push(k);
    }
    return valid;
  }

  function createTacticalEncounterFromOp(activeSquad, op) {
    const unitStates = {};
    for (let i = 0; i < activeSquad.length; i += 1) {
      const r = activeSquad[i];
      unitStates[r.id] = {
        band: r.band || 'MID',
        shield: r.cls === 'Denier' ? 24 : 0,
        sealed: r.cls === 'Denier',
        charterUsed: false,
        calcStacks: 0,
        comboCount: 0,
        lastTargetIdx: -1,
        strain: [],
        atkUp: false,
        evaUp: false,
        critUp: false,
        leechUp: false,
        pinned: false,
      };
    }

    const order = activeSquad
      .filter(function (r) { return r && r.alive !== false; })
      .slice()
      .sort(function (a, b) {
        return getEffectiveRunnerStats(b).AGI - getEffectiveRunnerStats(a).AGI;
      })
      .map(function (r) { return r.id; });

    return {
      op: cloneDeep(op),
      enemies: cloneDeep(op.enemies || []),
      unitStates: unitStates,
      turnOrder: order,
      turnCursor: 0,
      selectedTarget: 0,
      lastLog: op.title + ' engaged.',
    };
  }

  function applySingleHit(attacker, attEff, attRuntime, target, isPlayerAttacker, rawDmg, hitOpts, squad, squadStates, rng) {
    let dmg = rawDmg;
    const opts = hitOpts || {};

    if (isPlayerAttacker) {
      const mods = attEff.stanceMods;
      if (mods.damageVarianceRatio > 0) {
        const roll = (rng() * 2 - 1) * mods.damageVarianceRatio;
        dmg *= Math.max(mods.damageFloorRatio || 0.9, 1 + roll);
      } else if (mods.damageFloorRatio > 1) {
        dmg *= mods.damageFloorRatio;
      }

      if (attacker.cls === 'Longgun' && attRuntime.band === 'LONG') dmg *= 1.15;
      if (attacker.cls === 'Strongarm') dmg *= 1 + attRuntime.strain.length * 0.08;
      if (attacker.cls === 'Yuanshi' && attRuntime.calcStacks) dmg *= 1 + attRuntime.calcStacks * 0.12;
      if (attacker.cls === 'Harbinger' && attRuntime.band === 'LONG' && (target.writ || target.strain.length > 0)) dmg *= 1.2;
      if (attacker.cls === 'Artisan') {
        if (attRuntime.lastTargetIdx === target.id) {
          attRuntime.comboCount = Math.min(3, attRuntime.comboCount + 1);
        } else {
          attRuntime.comboCount = 0;
          attRuntime.lastTargetIdx = target.id;
        }
        dmg *= 1 + attRuntime.comboCount * 0.18;
      }
      const hasStandardAnchor = squad.some(function (p) {
        const ps = squadStates[p.id];
        return p.alive !== false && p.cls === 'Standard' && ps && ps.band === attRuntime.band;
      });
      if (hasStandardAnchor) dmg *= 1.1;
      if (attacker.weapon && (attacker.unlockedProficiencies || []).indexOf(attacker.weapon.prof) !== -1) {
        dmg *= 1.1;
      }
      if (attRuntime.atkUp) dmg *= 1.25;
      if (attRuntime.strain.indexOf('hammering') !== -1 && attacker.cls !== 'Auditor') dmg *= 0.75;
    }

    const tgtStrains = target.strain || [];
    if (tgtStrains.indexOf('weeping') !== -1) dmg *= 1.2;
    if (tgtStrains.indexOf('cavitation') !== -1) dmg *= 1.25;
    if (target.writ) dmg *= 1.25;

    let critChance = isPlayerAttacker ? 0.12 + (attEff.critBonus || 0) + (opts.critBonus || 0) : 0.1;
    if (isPlayerAttacker && attRuntime.critUp) critChance += 0.25;
    if (isPlayerAttacker && attacker.cls === 'Scrapper' && (tgtStrains.indexOf('weeping') !== -1 || tgtStrains.indexOf('hammering') !== -1)) {
      critChance += 0.15;
    }
    if (isPlayerAttacker && attacker.cls === 'Enforcer' && attRuntime.band === 'MID' && tgtStrains.length > 0) {
      critChance = 1.0;
    }

    const isCrit = rng() < critChance;
    const critMult = opts.critMult || 1.5;
    if (isCrit) dmg *= critMult;

    let defVal = isPlayerAttacker ? (target.def || 8) : (attEff.DEF || 8);
    if (!isPlayerAttacker && target.cls === 'Block Jock' && target.band === 'CLOSE') {
      defVal *= 1.15;
    }
    const pierce = opts.pierce || 0;
    dmg = Math.max(5, dmg - defVal * 0.42 * (1 - pierce));
    if (target.sealed) dmg *= 0.65;
    dmg = Math.round(dmg);

    let rem = dmg;
    if (opts.shatters && target.shield > 0) {
      target.shield = 0;
      target.sealed = false;
    }
    if (target.shield > 0) {
      const absorbed = Math.min(target.shield, rem);
      target.shield -= absorbed;
      rem -= absorbed;
    }
    target.hp = Math.max(0, target.hp - rem);
    if (target.sealed && target.hp < target.maxHp * 0.5) {
      target.sealed = false;
    }

    return { dmg: dmg, crit: isCrit };
  }

  function knockbackEnemyBand(enemy) {
    if (enemy.band === 'CLOSE') enemy.band = 'MID';
    else if (enemy.band === 'MID') enemy.band = 'LONG';
  }

  /**
   * Executes one player-chosen tactical command on the active squad unit using seeded RNG.
   * Returns updated squad, encounter state, and whether all enemies in the encounter fell.
   */
  function resolveTacticalPlayerCommand(runState, command, globalEffectsSummary, rng) {
    requireRng(rng, 'resolveTacticalPlayerCommand');
    const nextRun = cloneDeep(runState);
    const camp = nextRun.campaign;
    const enc = camp && camp.tacticalEncounter;
    if (!enc) {
      return { ok: false, reason: 'no_active_encounter', runState: nextRun };
    }

    const livingSquad = nextRun.activeSquad.filter(function (r) {
      return r && r.alive !== false && (r.currentHp === undefined || r.currentHp > 0);
    });
    if (livingSquad.length === 0) {
      return { ok: false, reason: 'squad_defeated', runState: nextRun };
    }

    // Track hidden purity invariant on combat participation
    if (nextRun.activeSquad.some(function (r) { return r && r.entityId !== 'unmended'; })) {
      camp.everUsedHouseAgent = true;
    }

    // Pick active actor from turnOrder cursor
    let actor = null;
    for (let step = 0; step < enc.turnOrder.length; step += 1) {
      const candId = enc.turnOrder[(enc.turnCursor + step) % enc.turnOrder.length];
      const found = livingSquad.find(function (r) { return r.id === candId; });
      if (found) {
        actor = found;
        enc.turnCursor = (enc.turnOrder.indexOf(candId) + 1) % Math.max(1, enc.turnOrder.length);
        break;
      }
    }
    if (!actor) actor = livingSquad[0];

    const uState = enc.unitStates[actor.id] || {
      band: actor.band || 'MID',
      shield: 0,
      sealed: false,
      charterUsed: false,
      calcStacks: 0,
      comboCount: 0,
      lastTargetIdx: -1,
      strain: [],
      atkUp: false,
      evaUp: false,
      critUp: false,
      leechUp: false,
      pinned: false,
    };
    enc.unitStates[actor.id] = uState;

    const eff = getEffectiveRunnerStats(actor);
    actor.currentHp = eff.hp;
    actor.currentTp = eff.tp;

    if (actor.cls === 'Yuanshi' && uState.band === 'LONG') {
      uState.calcStacks = Math.min(3, (uState.calcStacks || 0) + 1);
    }
    if (uState.strain.indexOf('creep') !== -1) {
      const dot = Math.max(4, Math.round(eff.maxHp * 0.05));
      actor.currentHp = Math.max(1, actor.currentHp - dot);
    }

    const cmd = command || { kind: 'weapon' };
    const tpMult =
      1 +
      ((globalEffectsSummary &&
        globalEffectsSummary.combinedModifiers &&
        Number(globalEffectsSummary.combinedModifiers.tpCostMultiplierDelta)) ||
        0);

    let logLine = '';
    let actionCode = 'ATTACK';

    if (cmd.kind === 'shift') {
      if (uState.pinned) {
        return { ok: false, reason: 'band_pinned', runState: nextRun };
      }
      const bands = DEPS.CAMPAIGN_CATALOG.BANDS;
      const nextBand = cmd.targetBand && bands.indexOf(cmd.targetBand) !== -1
        ? cmd.targetBand
        : bands[(bands.indexOf(uState.band) + 1) % bands.length];
      uState.band = nextBand;
      actor.band = nextBand;
      actionCode = 'SHIFT_BAND';
      logLine = actor.name + ' -> ' + nextBand + ' band.';
    } else if (cmd.kind === 'guard') {
      uState.shield += 22;
      actor.currentTp = Math.min(eff.maxTp, actor.currentTp + 16);
      if (uState.strain.length > 0) uState.strain.shift();
      actionCode = 'DEFEND';
      logLine = actor.name + ' braced (+22 Shd, +16 TP).';
    } else if (cmd.kind === 'tool') {
      if (!actor.tool) {
        return { ok: false, reason: 'no_tool_equipped', runState: nextRun };
      }
      const tool = actor.tool;
      const improper = actor.entityId === 'unmended' && tool.entityId !== 'unmended';
      const bonus = actor.cls === 'Tinkerer' ? 1.25 : 1.0;
      if (tool.effect === 'tp_restore') {
        actor.currentTp = Math.min(eff.maxTp, actor.currentTp + Math.round(16 * bonus));
        if (uState.strain.length > 0) uState.strain.shift();
      } else if (tool.effect === 'squad_shield') {
        livingSquad.forEach(function (p) {
          enc.unitStates[p.id].shield += Math.round(28 * bonus);
        });
      } else if (tool.effect === 'squad_heal') {
        livingSquad.forEach(function (p) {
          const pe = getEffectiveRunnerStats(p);
          p.currentHp = Math.min(pe.maxHp, pe.hp + Math.round(28 * bonus));
        });
      } else if (tool.effect === 'shock') {
        const foe = enc.enemies.find(function (e) { return e.hp > 0; });
        if (foe) {
          foe.strain.push('weeping', 'creep');
          applySingleHit(actor, eff, uState, foe, true, Math.round((improper ? 46 : 34) * bonus), { pierce: 0.5 }, livingSquad, enc.unitStates, rng);
        }
      } else if (tool.effect === 'chan_stamp') {
        livingSquad.forEach(function (p) { enc.unitStates[p.id].atkUp = true; });
        const foe = enc.enemies.find(function (e) { return e.hp > 0; });
        if (foe) foe.strain.push('galling');
      }
      if (tool.oneUse || improper) {
        actor.tool = null;
        syncRunnerEquippedGearArray(actor);
      }
      actionCode = 'SKILL';
      logLine = actor.name + ' deployed ' + tool.name + (improper ? ' [burnt out]' : '') + '.';
    } else if (cmd.kind === 'skill') {
      const sIdx = Number(cmd.skillIdx) || 0;
      const skId = actor.equippedSkills && actor.equippedSkills[sIdx];
      const sk = skId ? DEPS.CAMPAIGN_CATALOG.SKILLS[skId] : null;
      if (!sk) return { ok: false, reason: 'missing_skill', runState: nextRun };
      const tpCost = Math.max(1, Math.round(sk.tp * tpMult));
      if (actor.currentTp < tpCost) return { ok: false, reason: 'insufficient_tp', runState: nextRun };
      if (uState.strain.indexOf('galling') !== -1) return { ok: false, reason: 'galling_lockout', runState: nextRun };

      const actorView = Object.assign({}, actor, { band: uState.band });
      const valid = getValidTargetIndices(actorView, enc.enemies, 'sk' + sIdx);
      if (valid.length === 0 && sk.scope !== 'self' && sk.scope !== 'ally_squad') {
        return { ok: false, reason: 'out_of_band_range', runState: nextRun };
      }

      actor.currentTp -= tpCost;
      actionCode = 'SKILL';
      const wep = actor.weapon || DEPS.CAMPAIGN_CATALOG.WEAPON_TEMPLATES[0];
      const baseRaw = wep.minD + rng() * (wep.maxD - wep.minD) + eff.STR * 0.75;
      const healMult = actor.cls === 'Ingenue' ? 1.25 : 1.0;

      if (sk.scope === 'self') {
        if (sk.shield) uState.shield += sk.shield;
        if (sk.squadShield) {
          livingSquad.forEach(function (p) { enc.unitStates[p.id].shield += sk.squadShield; });
        }
        if (sk.restoreSeal) uState.sealed = true;
        if (sk.heal) actor.currentHp = Math.min(eff.maxHp, actor.currentHp + Math.round(sk.heal * healMult));
        if (sk.cleanse) uState.strain = [];
        if (sk.evaBuff) uState.evaUp = true;
        if (sk.critBuff) uState.critUp = true;
        if (sk.selfShift) {
          uState.band = uState.band === 'CLOSE' ? 'MID' : 'CLOSE';
          actor.band = uState.band;
        }
        logLine = actor.name + ' -> ' + sk.name + '.';
      } else if (sk.scope === 'ally_squad') {
        livingSquad.forEach(function (p) {
          const pe = getEffectiveRunnerStats(p);
          const ps = enc.unitStates[p.id];
          if (sk.heal) p.currentHp = Math.min(pe.maxHp, (p.currentHp !== undefined ? p.currentHp : pe.maxHp) + Math.round(sk.heal * healMult));
          if (sk.squadShield) ps.shield += sk.squadShield;
          if (sk.restoreTp) p.currentTp = Math.min(pe.maxTp, (p.currentTp !== undefined ? p.currentTp : pe.maxTp) + sk.restoreTp);
          if (sk.cleanse) ps.strain = [];
          if (sk.atkBuff) ps.atkUp = true;
          if (sk.evaBuff) ps.evaUp = true;
          if (sk.critBuff) ps.critUp = true;
          if (sk.leechBuff) ps.leechUp = true;
        });
        if (sk.selfStrain) uState.strain.push(sk.selfStrain);
        logLine = actor.name + ' -> ' + sk.name + '.';
      } else {
        let targets = [];
        if (sk.scope === 'all_close') {
          targets = enc.enemies.filter(function (e) { return e.hp > 0 && e.band === 'CLOSE'; });
        } else if (sk.scope === 'all_mid') {
          targets = enc.enemies.filter(function (e) { return e.hp > 0 && e.band === 'MID'; });
        } else if (sk.scope === 'all_close_mid') {
          targets = enc.enemies.filter(function (e) { return e.hp > 0 && (e.band === 'CLOSE' || e.band === 'MID'); });
        }
        if (targets.length === 0) {
          const tIdx = valid.indexOf(enc.selectedTarget) !== -1 ? enc.selectedTarget : valid[0];
          targets = [enc.enemies[tIdx]];
        }
        if (sk.lungeClose && uState.band !== 'CLOSE') {
          uState.band = 'CLOSE';
          actor.band = 'CLOSE';
        }
        if (sk.selfShift) {
          uState.band = uState.band === 'CLOSE' ? 'MID' : 'CLOSE';
          actor.band = uState.band;
        }
        if (sk.evaBuff) uState.evaUp = true;
        if (sk.addCalc) uState.calcStacks = Math.min(3, (uState.calcStacks || 0) + sk.addCalc);

        let totalSkillDmg = 0;
        for (let ti = 0; ti < targets.length; ti += 1) {
          const tgt = targets[ti];
          let mult = sk.mult || 1.1;
          if (sk.bonusPerDebuff) mult += tgt.strain.length * sk.bonusPerDebuff;
          if (sk.bonusIfDebuffed && tgt.strain.length > 0) mult += sk.bonusIfDebuffed;
          if (sk.bonusIfWrit && tgt.writ) mult += sk.bonusIfWrit;
          if (sk.scaleCalc || sk.consumeCalc) mult += (uState.calcStacks || 0) * 0.25;
          if (sk.detonateStrain) {
            mult += tgt.strain.length * 0.35;
            tgt.strain = [];
          }
          if (sk.detonateClock) {
            const clocks = tgt.strain.filter(function (s) { return s === 'creep'; }).length;
            mult += clocks * 0.4;
            tgt.strain.push('dry_firing');
          }
          if (sk.consumeSelfStrain) {
            mult += uState.strain.length * 0.25;
            uState.strain = [];
          }
          const hits = sk.hits || 1;
          for (let h = 0; h < hits; h += 1) {
            const hit = applySingleHit(
              actor,
              eff,
              uState,
              tgt,
              true,
              baseRaw * mult,
              { pierce: sk.pierce || 0, critBonus: sk.critBonus || 0, shatters: sk.stripShield },
              livingSquad,
              enc.unitStates,
              rng
            );
            totalSkillDmg += hit.dmg;
          }
          if (sk.strains) {
            for (let si = 0; si < sk.strains.length; si += 1) tgt.strain.push(sk.strains[si]);
          }
          if (sk.writ) tgt.writ = true;
          if (sk.pin) tgt.pinned = true;
          if (sk.knockback && tgt.hp > 0) knockbackEnemyBand(tgt);
          if (sk.transferStrain) {
            livingSquad.forEach(function (p) {
              const ps = enc.unitStates[p.id];
              if (ps && ps.strain.length > 0) tgt.strain.push(ps.strain.pop());
            });
          }
          if (sk.healOnKill && tgt.hp <= 0) {
            livingSquad.forEach(function (p) {
              const pe = getEffectiveRunnerStats(p);
              p.currentHp = Math.min(pe.maxHp, (p.currentHp || pe.maxHp) + sk.healOnKill);
            });
          }
        }
        if (sk.consumeCalc) uState.calcStacks = 0;
        if (sk.extraSquadVolley && targets[0] && targets[0].hp > 0) {
          livingSquad.forEach(function (ally) {
            if (ally.id !== actor.id && targets[0].hp > 0) {
              const ae = getEffectiveRunnerStats(ally);
              applySingleHit(ally, ae, enc.unitStates[ally.id], targets[0], true, 18, {}, livingSquad, enc.unitStates, rng);
            }
          });
        }
        logLine = actor.name + ' -> ' + sk.name + ' (-' + totalSkillDmg + ').';
      }
    } else {
      // Weapon strike
      const actorView = Object.assign({}, actor, { band: uState.band });
      const valid = getValidTargetIndices(actorView, enc.enemies, 'weapon');
      if (valid.length === 0) {
        return { ok: false, reason: 'out_of_band_range', runState: nextRun };
      }
      const tgtIdx =
        cmd.targetIdx !== undefined && valid.indexOf(cmd.targetIdx) !== -1
          ? cmd.targetIdx
          : valid.indexOf(enc.selectedTarget) !== -1
            ? enc.selectedTarget
            : valid[0];
      enc.selectedTarget = tgtIdx;
      const tgt = enc.enemies[tgtIdx];
      const wep = actor.weapon || DEPS.CAMPAIGN_CATALOG.WEAPON_TEMPLATES[0];
      const pr = DEPS.CAMPAIGN_CATALOG.WEAPON_PROFS[wep.prof] || DEPS.CAMPAIGN_CATALOG.WEAPON_PROFS.blunt_heavy;
      const bm = getBandModifier(uState.band, wep.prof);
      const hits = pr.hits || 1;
      let totalDmg = 0;

      for (let h = 0; h < hits; h += 1) {
        let raw = (wep.minD + rng() * (wep.maxD - wep.minD) + eff.STR * 0.72) * bm.mult * (pr.hitMult || 1);
        if (pr.detonateBonus && tgt.strain.length > 0) {
          raw *= 1 + tgt.strain.length * pr.detonateBonus;
        }
        const res = applySingleHit(
          actor,
          eff,
          uState,
          tgt,
          true,
          raw,
          { pierce: bm.pierce, shatters: pr.shatters, critMult: pr.critMult },
          livingSquad,
          enc.unitStates,
          rng
        );
        totalDmg += res.dmg;
        if (res.crit && pr.onCrit) tgt.strain.push(pr.onCrit);
        if (pr.onHit && rng() < (pr.onHitChance || 0.4)) tgt.strain.push(pr.onHit);
        if (pr.knockback && tgt.hp > 0) knockbackEnemyBand(tgt);
      }

      if (actor.cls === 'Dowser') tgt.strain.push('weeping');
      if (actor.cls === 'Technicant/Vicar') tgt.strain.push('creep');
      if (actor.cls === 'Carbon') tgt.strain.push('weeping');
      const mods = wep.mods || [];
      for (let m = 0; m < mods.length; m += 1) {
        if (mods[m].effect === 'hotload') tgt.strain.push('weeping');
        if (mods[m].effect === 'galling') tgt.strain.push('galling');
        if (mods[m].effect === 'creep') tgt.strain.push('creep');
      }
      if (tgt.writ || uState.leechUp) {
        actor.currentHp = Math.min(eff.maxHp, actor.currentHp + Math.round(totalDmg * 0.2));
      }
      logLine = actor.name + ' -> ' + tgt.name + ' (-' + totalDmg + ').';
    }

    const encounterCleared = enc.enemies.every(function (e) { return e.hp <= 0; });

    // Deterministic enemy counter-attack when encounter continues and turn cycle wraps
    if (!encounterCleared && enc.turnCursor === 0) {
      const enemyDmgBonus =
        1 +
        ((globalEffectsSummary &&
          globalEffectsSummary.combinedModifiers &&
          Number(globalEffectsSummary.combinedModifiers.enemyDamageBonus)) ||
          0);
      const strainPool = ['weeping', 'hammering', 'creep', 'cavitation', 'galling'];
      for (let ei = 0; ei < enc.enemies.length; ei += 1) {
        const foe = enc.enemies[ei];
        if (!foe || foe.hp <= 0) continue;
        const targetsAlive = nextRun.activeSquad.filter(function (r) {
          return r && r.alive !== false && (r.currentHp === undefined || r.currentHp > 0);
        });
        if (targetsAlive.length === 0) break;
        const victim = pickSeeded(targetsAlive, rng);
        const vEff = getEffectiveRunnerStats(victim);
        const vState = enc.unitStates[victim.id];
        const rawFoe = (11 + foe.str * 1.05) * enemyDmgBonus;
        const defMit = Math.max(4, Math.round(rawFoe - vEff.DEF * 0.42));
        let rem = vState.sealed ? Math.round(defMit * 0.65) : defMit;
        if (vState.shield > 0) {
          const abs = Math.min(vState.shield, rem);
          vState.shield -= abs;
          rem -= abs;
        }
        victim.currentHp = Math.max(0, (victim.currentHp !== undefined ? victim.currentHp : vEff.maxHp) - rem);
        if (victim.cls === 'Goliath' && !vState.charterUsed && victim.currentHp > 0 && victim.currentHp < vEff.maxHp * 0.3) {
          vState.charterUsed = true;
          victim.currentHp = Math.min(vEff.maxHp, victim.currentHp + Math.round(vEff.maxHp * 0.25));
        }
        if (victim.currentHp <= 0) {
          victim.currentHp = 1; // Retreat threshold in field bay; costs patch credits between ops
        }
        if (rng() < Math.max(0.08, 0.22 - vEff.strainRes * 0.05)) {
          vState.strain.push(pickSeeded(strainPool, rng));
        }
      }
    }

    // If encounter cleared inside a multi-encounter run, respawn next wave or complete op rewards
    let milestoneTriggered = false;
    let diamondOutcome = null;
    if (encounterCleared) {
      const op = enc.op;
      camp.totalWins = (camp.totalWins || 0) + 1;
      camp.credits = (camp.credits || 0) + (op.credReward || 0);
      camp.scrap = (camp.scrap || 0) + (op.scrapReward || 0);

      const counterObj = { seq: camp.idSeq || 100 };
      if (op.isMaintenanceTunnels) {
        camp.trueEndingCleared = true;
        diamondOutcome = 'TRUE_ENDING_VICTORY';
      } else if (op.isDiamondBoss) {
        if (camp.everUsedHouseAgent) {
          diamondOutcome = 'CONTAMINATED_SHOWROOM_CLAIM';
        } else {
          camp.arbiterUnlocked = true;
          diamondOutcome = 'PURE_TUNNELS_BREACHED';
        }
      } else if (op.isPromo && camp.tierIdx < DEPS.CAMPAIGN_CATALOG.TIERS.length - 1) {
        camp.tierIdx += 1;
        camp.tierWins = 0;
        if (camp.tierIdx >= 2 && !camp.milestoneReached) {
          camp.milestoneReached = true;
          milestoneTriggered = true;
          // Reveal hidden stances strictly via ArbiterAggro.revealRunnerStance (zero ledger mutation!)
          nextRun.activeSquad = nextRun.activeSquad.map(function (r) {
            return DEPS.ArbiterAggro.revealRunnerStance(r, DEPS.COMBAT_CONFIG).runner;
          });
          nextRun.bench = nextRun.bench.map(function (r) {
            return DEPS.ArbiterAggro.revealRunnerStance(r, DEPS.COMBAT_CONFIG).runner;
          });
        }
      } else if (!op.isPromo) {
        camp.tierWins = (camp.tierWins || 0) + 1;
      }

      camp.marketCycle = (camp.marketCycle || 1) + 1;
      camp.marketInventory = buildMarketStock(camp.tierIdx, camp.marketCycle, rng, counterObj);
      camp.opsBoard = buildOpsBoard(camp.tierIdx, camp.tierWins, [], rng, counterObj);
      camp.idSeq = counterObj.seq;
      camp.tacticalEncounter = createTacticalEncounterFromOp(nextRun.activeSquad, camp.opsBoard[0]);
    } else {
      // Ensure selectedTarget still points to an alive enemy
      if (!enc.enemies[enc.selectedTarget] || enc.enemies[enc.selectedTarget].hp <= 0) {
        const firstAlive = enc.enemies.findIndex(function (e) { return e.hp > 0; });
        if (firstAlive >= 0) enc.selectedTarget = firstAlive;
      }
      enc.lastLog = logLine;
    }

    syncTopLevelStash(nextRun);

    return {
      ok: true,
      actorId: actor.id,
      actionType: actionCode,
      encounterCleared: encounterCleared,
      enemyLevel: enc.op.enemyLevel || 1,
      enemyType: enc.op.isDiamondBoss || enc.op.isMaintenanceTunnels ? 'runBoss' : enc.op.isPromo ? 'floorBoss' : 'standard',
      questTier: enc.op.questTier || (camp.tierIdx + 1),
      logLine: logLine,
      milestoneTriggered: milestoneTriggered,
      diamondOutcome: diamondOutcome,
      runState: nextRun,
    };
  }

  return {
    resolveClassForEntityArchetype: resolveClassForEntityArchetype,
    getEffectiveRunnerStats: getEffectiveRunnerStats,
    enrichRunnerForCampaign: enrichRunnerForCampaign,
    createCampaignRunner: createCampaignRunner,
    isTileAdjacentUnlocked: isTileAdjacentUnlocked,
    unlockLicenseTile: unlockLicenseTile,
    toggleRunnerStance: toggleRunnerStance,
    buildMarketStock: buildMarketStock,
    buildRecruitPool: buildRecruitPool,
    buildOpsBoard: buildOpsBoard,
    buildMaintenanceTunnelsOperation: buildMaintenanceTunnelsOperation,
    createTacticalEncounterFromOp: createTacticalEncounterFromOp,
    getBandModifier: getBandModifier,
    getValidTargetIndices: getValidTargetIndices,
    ensureCampaignHydrated: ensureCampaignHydrated,
    resolveTacticalPlayerCommand: resolveTacticalPlayerCommand,
    syncRunnerEquippedGearArray: syncRunnerEquippedGearArray,
    syncTopLevelStash: syncTopLevelStash,
  };
});
