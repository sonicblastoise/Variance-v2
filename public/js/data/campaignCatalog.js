/**
 * campaignCatalog.js — Canonical 19-Class, 11-Proficiency, 8x8 Board & Slag->Diamond Data Catalog
 *
 * Pure static data & deterministic memoized 8x8 board definitions.
 * Zero DOM/canvas imports. Sources tier multipliers and archetype/entity IDs
 * directly from PROGRESSION_CONFIG (zero duplicate or conflicting progression math).
 *
 * Zero-build compatible: browser classic <script> & Node CommonJS.
 */
(function (root, factory) {
  let progressionConfig = null;
  if (typeof module !== 'undefined' && module.exports) {
    progressionConfig = require('./progressionConfig').PROGRESSION_CONFIG;
  } else if (root) {
    progressionConfig =
      root.PROGRESSION_CONFIG ||
      (root.Variance && root.Variance.PROGRESSION_CONFIG) ||
      null;
  }

  const exported = factory(progressionConfig);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.CAMPAIGN_CATALOG = exported.CAMPAIGN_CATALOG;
    root.getLicenseBoardForClass = exported.getLicenseBoardForClass;
    root.Variance = root.Variance || {};
    root.Variance.CAMPAIGN_CATALOG = exported.CAMPAIGN_CATALOG;
    root.Variance.CampaignCatalog = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PROGRESSION_CONFIG) {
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

  const tierModMap =
    (PROGRESSION_CONFIG &&
      PROGRESSION_CONFIG.encounterXp &&
      PROGRESSION_CONFIG.encounterXp.tierMod) || {
      1: 1.0,
      2: 1.1,
      3: 1.2,
      4: 1.35,
      5: 1.5,
    };

  const TIERS = [
    { tier: 1, name: 'Slag', code: 'T1', baseLv: 1, tierMod: tierModMap[1], accent: '#c45b2c' },
    { tier: 2, name: 'Copper', code: 'T2', baseLv: 4, tierMod: tierModMap[2], accent: '#b87333' },
    { tier: 3, name: 'Carbon', code: 'T3', baseLv: 7, tierMod: tierModMap[3], accent: '#e8d46b' },
    { tier: 4, name: 'Silicon', code: 'T4', baseLv: 10, tierMod: tierModMap[4], accent: '#7fd4ec' },
    { tier: 5, name: 'Diamond', code: 'T5', baseLv: 13, tierMod: tierModMap[5], accent: '#edf3f7' },
  ];

  const BANDS = ['CLOSE', 'MID', 'LONG'];

  const ARCHETYPE_BANDS = {
    tank_bruiser: 'CLOSE',
    close_agile: 'CLOSE',
    mid_firearm: 'MID',
    mid_tech: 'MID',
    long_range: 'LONG',
  };

  // 11 Weapon Proficiency Categories (Design Bible Section 5)
  const WEAPON_PROFS = {
    sharp_light: {
      id: 'sharp_light',
      name: 'Sharp Light',
      band: 'CLOSE',
      dmgType: 'Sharp',
      critMult: 2.2,
      evaBonus: 0.12,
      onCrit: 'weeping',
      rule: 'Close -> Close | 2.2x Crit, +12% Eva, Crit -> Weeping',
    },
    sharp_heavy: {
      id: 'sharp_heavy',
      name: 'Sharp Heavy',
      band: 'CLOSE',
      dmgType: 'Sharp',
      critMult: 2.0,
      pierce: 0.25,
      rule: 'Close -> Close | 2.0x Crit, 25% Armor Pierce',
    },
    sharp_reach: {
      id: 'sharp_reach',
      name: 'Sharp Reach',
      band: 'CLOSE',
      dmgType: 'Sharp',
      critMult: 1.7,
      reach: true,
      rule: 'Reach: Close -> Close/Mid, Mid -> Close',
    },
    blunt_light: {
      id: 'blunt_light',
      name: 'Blunt Light',
      band: 'CLOSE',
      dmgType: 'Blunt',
      critMult: 1.4,
      onHit: 'hammering',
      onHitChance: 0.35,
      rule: 'Close -> Close | Steady spread, 35% Hammering',
    },
    blunt_heavy: {
      id: 'blunt_heavy',
      name: 'Blunt Heavy',
      band: 'CLOSE',
      dmgType: 'Blunt',
      critMult: 1.4,
      knockback: true,
      onHit: 'galling',
      onHitChance: 0.45,
      rule: 'Close -> Close | Knockback +1 Band & Galling',
    },
    blunt_brawl: {
      id: 'blunt_brawl',
      name: 'Blunt Brawl',
      band: 'CLOSE',
      dmgType: 'Blunt',
      critMult: 1.4,
      hits: 2,
      hitMult: 0.58,
      shatters: true,
      rule: 'Close -> Close | 2x Strikes, Shatters Seals/Shields',
    },
    ranged_sidearm: {
      id: 'ranged_sidearm',
      name: 'Ranged Sidearm',
      band: 'MID',
      dmgType: 'Blunt',
      critMult: 1.5,
      rule: 'Close/Mid -> Close/Mid (+10%); Long -> Close (-25%)',
    },
    ranged_rifle: {
      id: 'ranged_rifle',
      name: 'Ranged Rifle',
      band: 'MID',
      dmgType: 'Blunt',
      critMult: 1.6,
      rule: 'Optimal Mid (+10%, hits any); Close -25%; Long 90%',
    },
    ranged_long: {
      id: 'ranged_long',
      name: 'Ranged Long',
      band: 'LONG',
      dmgType: 'Blunt',
      critMult: 1.8,
      rule: 'Optimal Long (+25%, +20% Pierce); Close -40%',
    },
    lt_grid: {
      id: 'lt_grid',
      name: 'LT Grid Tool',
      band: 'MID',
      dmgType: 'Blunt',
      critMult: 1.5,
      onHit: 'weeping',
      onHitChance: 1.0,
      detonateBonus: 0.15,
      rule: 'Close/Mid -> Close/Mid | Applies Weeping & +15%/stack',
    },
    tark_tech: {
      id: 'tark_tech',
      name: 'Tark Tech',
      band: 'MID',
      dmgType: 'Sharp',
      critMult: 1.5,
      onHit: 'creep',
      onHitChance: 1.0,
      stripsBuff: true,
      rule: 'Close/Mid -> Any | Applies Ц Clock & Strips Buffs',
    },
  };

  const WEAPON_TEMPLATES = [
    { key: 'u_shiv', name: 'Slag-Pit Shiv', prof: 'sharp_light', entityId: 'unmended', minD: 12, maxD: 26, acc: 84, modSlots: 2, price: 60, tier: 1, desc: 'Ground pallet strap wrapped in shop friction tape.' },
    { key: 'u_cleaver', name: 'Scrap-Iron Cleaver', prof: 'sharp_heavy', entityId: 'unmended', minD: 14, maxD: 30, acc: 82, modSlots: 2, price: 70, tier: 1, desc: 'Heavy shear plate cut from an assembly blade.' },
    { key: 'u_pole', name: 'Rebar Pole-Blade', prof: 'sharp_reach', entityId: 'unmended', minD: 14, maxD: 27, acc: 83, modSlots: 2, price: 75, tier: 1, desc: 'Welded shears on steel conduit reaching across bands.' },
    { key: 'u_wrench', name: 'Dock-Foreman Wrench', prof: 'blunt_light', entityId: 'unmended', minD: 16, maxD: 22, acc: 87, modSlots: 2, price: 60, tier: 1, desc: 'Cast utility wrench balanced for reliable floor stagger.' },
    { key: 'u_ram', name: 'Cheater-Pipe Ram', prof: 'blunt_heavy', entityId: 'unmended', minD: 18, maxD: 25, acc: 85, modSlots: 2, price: 70, tier: 1, desc: 'Weighted conduit ram built to shove hostiles back.' },
    { key: 'u_knucks', name: 'Rivet-Plate Knuckles', prof: 'blunt_brawl', entityId: 'unmended', minD: 16, maxD: 23, acc: 88, modSlots: 2, price: 65, tier: 1, desc: 'Double-tap clevis knuckles cracking quarantine seals.' },
    { key: 'u_pistol', name: 'Salvaged Zip-Pistol', prof: 'ranged_sidearm', entityId: 'unmended', minD: 14, maxD: 24, acc: 83, modSlots: 2, price: 75, tier: 1, desc: 'Smoothbore workshop sidearm defaulting to blunt impact.' },
    { key: 'u_carbine', name: 'Bore-Drifted Carbine', prof: 'ranged_rifle', entityId: 'unmended', minD: 15, maxD: 27, acc: 82, modSlots: 2, price: 85, tier: 1, desc: 'Serviceable floor carbine with open rails for LT mods.' },
    { key: 'u_long', name: 'Scrap Long-Slugger', prof: 'ranged_long', entityId: 'unmended', minD: 18, maxD: 32, acc: 80, modSlots: 2, price: 95, tier: 1, desc: 'Extended hydraulic barrel holding sightlines from long band.' },
    // House Chan
    { key: 'c_waki', name: 'Wakizashi Knife', prof: 'sharp_light', entityId: 'chan', minD: 20, maxD: 28, acc: 94, modSlots: 0, price: 135, tier: 2, desc: 'Matte-black Creche blade tuned for zero-noise dispatch.' },
    { key: 'c_cane', name: 'Stamp Cane', prof: 'sharp_reach', entityId: 'chan', minD: 20, maxD: 27, acc: 94, modSlots: 0, price: 135, tier: 2, desc: 'Weighted piano-black cane bearing a recessed Ъ die.' },
    { key: 'c_marker', name: 'Marker Sidearm', prof: 'ranged_sidearm', entityId: 'chan', minD: 21, maxD: 26, acc: 95, modSlots: 0, price: 130, tier: 2, desc: 'Standardized 92FS-pattern sidearm verified under Ф.' },
    { key: 'c_ballpoint', name: 'Ballpoint Carbine', prof: 'ranged_rifle', entityId: 'chan', minD: 23, maxD: 29, acc: 94, modSlots: 0, price: 160, tier: 3, desc: 'Compact AUG-pattern bullpup suppressing drift Ш.' },
    { key: 'c_laserpoint', name: 'Laserpoint Rifle', prof: 'ranged_long', entityId: 'chan', minD: 27, maxD: 34, acc: 96, modSlots: 0, price: 195, tier: 3, desc: 'High-pressure XM7-pattern rifle logged under Д.' },
    // House Tark
    { key: 't_bulwark', name: 'Quarantine Bulwark', prof: 'blunt_heavy', entityId: 'tark', minD: 22, maxD: 27, acc: 95, modSlots: 0, price: 145, tier: 2, desc: 'Tamper-sealed obsidian barrier shield and ram.' },
    { key: 't_staff', name: 'Telemetry Staff', prof: 'tark_tech', entityId: 'tark', minD: 21, maxD: 27, acc: 95, modSlots: 0, price: 145, tier: 2, desc: 'Diagnostic quarantine probe enforcing ten-year Ц clocks.' },
    { key: 't_stampgun', name: 'Stamp Gun', prof: 'ranged_sidearm', entityId: 'tark', minD: 22, maxD: 27, acc: 96, modSlots: 0, price: 145, tier: 2, desc: 'Vicar sidearm locked to binary pass/fail tolerances.' },
    { key: 't_cadence', name: 'Cadence Rifle', prof: 'ranged_rifle', entityId: 'tark', minD: 24, maxD: 30, acc: 96, modSlots: 0, price: 170, tier: 3, desc: 'Regulated burst rifle eliminating compliance drift.' },
    { key: 't_rail', name: 'Exclusion Rail', prof: 'ranged_long', entityId: 'tark', minD: 29, maxD: 35, acc: 97, modSlots: 0, price: 210, tier: 4, desc: 'Zero-drift electromagnetic quarantine lance.' },
    // House Lian-Ti
    { key: 'lt_rivet', name: 'Return-Main Breaker', prof: 'blunt_heavy', entityId: 'lian_ti', minD: 23, maxD: 30, acc: 89, modSlots: 1, price: 145, tier: 2, desc: 'Pressurized utility-trunk driver venting live steam.' },
    { key: 'lt_knife', name: 'Torch-Knife', prof: 'sharp_light', entityId: 'lian_ti', minD: 22, maxD: 31, acc: 88, modSlots: 1, price: 145, tier: 2, desc: 'Brazed brass blade singing over return-main exhaust.' },
    { key: 'lt_steam', name: 'Steamthrower', prof: 'lt_grid', entityId: 'lian_ti', minD: 21, maxD: 29, acc: 90, modSlots: 1, price: 165, tier: 3, desc: 'Hand-milled copper manifold flooding lanes with weeping steam.' },
    // House Silas
    { key: 's_mace', name: 'Flanged Mace', prof: 'blunt_light', entityId: 'silas', minD: 24, maxD: 29, acc: 94, modSlots: 0, price: 150, tier: 2, desc: 'Gilded cathedral head anchoring proportion in impact.' },
    { key: 's_saber', name: 'Ceremonial Saber', prof: 'sharp_heavy', entityId: 'silas', minD: 24, maxD: 30, acc: 95, modSlots: 0, price: 155, tier: 2, desc: 'Bird-carved dueling blade bearing charter filigree.' },
    { key: 's_revolver', name: 'Dueling Revolver', prof: 'ranged_sidearm', entityId: 'silas', minD: 23, maxD: 28, acc: 95, modSlots: 0, price: 150, tier: 2, desc: 'Victorian scroll-work sidearm of embossed walnut.' },
    { key: 's_martini', name: 'Martini Carbine', prof: 'ranged_rifle', entityId: 'silas', minD: 25, maxD: 31, acc: 95, modSlots: 0, price: 175, tier: 3, desc: 'Breech-loading charter carbine inlaid with silver thread.' },
    { key: 's_long', name: 'Long-Glass Rifle', prof: 'ranged_long', entityId: 'silas', minD: 30, maxD: 36, acc: 97, modSlots: 0, price: 215, tier: 4, desc: 'Cathedral overwatch rifle stamped with the Spiked-Discus.' },
  ];

  const MOD_TEMPLATES = [
    { key: 'm_spire', name: 'Spire-Rifled Liner', price: 55, effect: 'sharp_conv', desc: 'Shifts Blunt weapon profile to Sharp (+20% Crit DMG).' },
    { key: 'm_heat', name: 'Heat-Tuned Coil', price: 60, effect: 'hotload', desc: '+6 Max DMG and inflicts Weeping on strike.' },
    { key: 'm_shear', name: 'Shear-Pinned Rig', price: 60, effect: 'galling', desc: '+4 Min DMG and inflicts Galling on strike.' },
    { key: 'm_weep', name: 'Weep-Vented Bore', price: 50, effect: 'acc_up', desc: '+15 Accuracy on attached weapon.' },
    { key: 'm_brazed', name: 'Brazed-Core Frame', price: 65, effect: 'creep', desc: '+4 Min/Max DMG and inflicts Creep.' },
  ];

  const TOOL_TEMPLATES = [
    { key: 'u_earplug', name: 'Hand-Shim Ear-Plug', entityId: 'unmended', oneUse: true, price: 40, effect: 'tp_restore', desc: '1-Use: Restores +16 TP & clears 1 Strain.' },
    { key: 'u_telband', name: 'Off-Book Patch Reel', entityId: 'unmended', oneUse: true, price: 45, effect: 'squad_shield', desc: '1-Use: Grants +28 Shield across squad.' },
    { key: 'u_jumper', name: 'Hot-Wired Jumper', entityId: 'unmended', oneUse: true, price: 45, effect: 'shock', desc: '1-Use: 36 DMG + Weeping & Creep.' },
    { key: 'u_charter', name: 'Torn Charter Scrap', entityId: 'unmended', oneUse: true, price: 50, effect: 'squad_heal', desc: '1-Use: Restores +30 HP across squad.' },
    { key: 'h_chan_stamp', name: 'Black Gel Pen (Ъ)', entityId: 'chan', oneUse: false, price: 115, effect: 'chan_stamp', desc: 'Chan (0 Heal): Squad +25% ATK & inflicts Galling.' },
    { key: 'h_tark_gauge', name: 'Go/No-Go Gauge', entityId: 'tark', oneUse: false, price: 115, effect: 'squad_shield', desc: 'Tark: +28 Shield tolerance seal to squad.' },
    { key: 'h_lt_pin', name: 'Sacrificial Shear Pin', entityId: 'lian_ti', oneUse: false, price: 120, effect: 'shock', desc: 'Lian-Ti: 34 DMG + Weeping & Galling.' },
    { key: 'h_silas_writ', name: 'Spiked-Discus Emblem', entityId: 'silas', oneUse: false, price: 130, effect: 'squad_heal', desc: 'Silas: Restores +28 HP & marks Writ.' },
  ];

  // 57 Bespoke Skills (3 per Canonical Class)
  const SKILLS = {
    bj_shoulder: { id: 'bj_shoulder', name: 'Shoulder Check', tp: 10, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 1.25, knockback: true, desc: 'Close slam, Knockback +1 band.' },
    bj_guard: { id: 'bj_guard', name: 'Welded Guard', tp: 10, scope: 'self', shield: 32, taunt: true, desc: '+32 Shield & front-line brace.' },
    bj_cleave: { id: 'bj_cleave', name: 'Scrap Cleave', tp: 14, scope: 'all_close', from: ['CLOSE'], to: ['CLOSE'], mult: 1.15, desc: 'Cleaves all Close hostiles.' },

    sc_gutrip: { id: 'sc_gutrip', name: 'Rusted Gut-Rip', tp: 10, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 1.2, strains: ['weeping', 'weeping'], desc: 'Close slash inflicting 2x Weeping.' },
    sc_duck: { id: 'sc_duck', name: 'Duck & Weave', tp: 10, scope: 'enemy', from: ['CLOSE', 'MID'], to: ['CLOSE'], mult: 1.05, selfShift: true, evaBuff: true, desc: 'Strike + Band Shift + Evasion.' },
    sc_ambush: { id: 'sc_ambush', name: 'Jagged Ambush', tp: 14, scope: 'enemy', from: ['CLOSE', 'MID'], to: ['CLOSE'], mult: 1.45, lungeClose: true, critBonus: 0.2, desc: 'Lunge to Close with +20% Crit.' },

    sp_volley: { id: 'sp_volley', name: 'Suppressing Volley', tp: 12, scope: 'all_mid', from: ['MID'], to: ['MID'], mult: 1.0, strains: ['hammering'], desc: 'Sweeps all Mid hostiles + Hammering.' },
    sp_snap: { id: 'sp_snap', name: 'Snap-Shot', tp: 8, scope: 'enemy', from: ['CLOSE', 'MID'], to: ['CLOSE', 'MID'], mult: 1.15, desc: 'Fast low-cost Close/Mid shot.' },
    sp_hollow: { id: 'sp_hollow', name: 'Hollow-Point Burst', tp: 14, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 0.75, hits: 2, desc: '2-round rapid burst from Mid.' },

    tk_arc: { id: 'tk_arc', name: 'Arc-Weld Short', tp: 10, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID'], mult: 1.1, strains: ['galling'], stripShield: true, desc: 'Inflicts Galling & strips Shield.' },
    tk_overclk: { id: 'tk_overclk', name: 'Overclock Patch', tp: 10, scope: 'ally_squad', atkBuff: true, selfStrain: 'weeping', desc: 'Squad +25% DMG (+1 self Weeping).' },
    tk_det: { id: 'tk_det', name: 'Scrap Detonator', tp: 14, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.1, bonusPerDebuff: 0.25, desc: '+25% DMG per active Strain.' },

    lg_snipe: { id: 'lg_snipe', name: 'Bolt-Action Snipe', tp: 12, scope: 'enemy', from: ['LONG'], to: ['MID', 'LONG'], mult: 1.4, pierce: 0.3, desc: 'Long precision shot, 30% Pierce.' },
    lg_knee: { id: 'lg_knee', name: 'Kneecap Shot', tp: 10, scope: 'enemy', from: ['LONG', 'MID'], to: ['CLOSE', 'MID'], mult: 1.15, pin: true, desc: 'Pins target range band.' },
    lg_nest: { id: 'lg_nest', name: 'Overwatch Nest', tp: 10, scope: 'self', critBuff: true, desc: 'Self +25% Crit focus.' },

    au_audit: { id: 'au_audit', name: 'Audit Strike', tp: 10, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 1.25, stripShield: true, desc: 'Close ledger cut stripping shields.' },
    au_filter: { id: 'au_filter', name: 'Щ-Filter Focus', tp: 10, scope: 'ally_squad', cleanse: true, evaBuff: true, desc: 'Sweeps Strain to Щ + Evasion (0 Heal).' },
    au_lock: { id: 'au_lock', name: 'Ъ Hard-Lock Slash', tp: 14, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 1.5, strains: ['galling'], desc: 'Heavy Sharp cut locking Galling.' },

    cb_pmark: { id: 'cb_pmark', name: 'П-Mark Burst', tp: 10, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID'], mult: 1.15, strains: ['weeping'], desc: 'Meters П leakage mark.' },
    cb_boff: { id: 'cb_boff', name: 'Б-Offspec Tag', tp: 10, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.05, strains: ['cavitation'], desc: 'Tags target Б Offspec.' },
    cb_tripl: { id: 'cb_tripl', name: 'Triplicate Ledger', tp: 14, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.15, bonusPerDebuff: 0.3, desc: '+30% DMG per logged Strain.' },

    ys_zero: { id: 'ys_zero', name: 'Zero-Noise Shot', tp: 10, scope: 'enemy', from: ['LONG'], to: ['MID', 'LONG'], mult: 1.3, scaleCalc: true, desc: 'Scales with stationary Calc.' },
    ys_triang: { id: 'ys_triang', name: 'Spatial Triangulation', tp: 10, scope: 'enemy', from: ['LONG', 'MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 0.9, addCalc: 2, strains: ['weeping'], desc: '+2 Calc stacks & П mark.' },
    ys_recon: { id: 'ys_recon', name: 'Final Reconciliation', tp: 14, scope: 'enemy', from: ['LONG'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.4, consumeCalc: true, pierce: 0.35, desc: 'Consumes Calc for 35% Pierce execute.' },

    dn_wall: { id: 'dn_wall', name: 'Exclusion Wall', tp: 10, scope: 'self', restoreSeal: true, shield: 28, taunt: true, desc: 'Restores Quarantine Seal +28 Shield.' },
    dn_bash: { id: 'dn_bash', name: 'Go/No-Go Bash', tp: 10, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 1.2, knockback: true, strains: ['galling'], desc: 'Knockback +1 band & Galling.' },
    dn_purge: { id: 'dn_purge', name: 'Telemetry Purge', tp: 14, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE', 'MID'], mult: 1.2, bonusIfDebuffed: 0.35, desc: '+35% DMG against Strained targets.' },

    ef_exec: { id: 'ef_exec', name: 'Cadence Execution', tp: 12, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.25, bonusIfDebuffed: 0.35, desc: '+35% DMG vs Offspec/Strained.' },
    ef_lock: { id: 'ef_lock', name: 'Tolerance Lock', tp: 10, scope: 'enemy', from: ['MID'], to: ['MID', 'LONG'], mult: 1.1, pin: true, strains: ['creep'], desc: 'Pins band & adds Ц Clock Creep.' },
    ef_volley: { id: 'ef_volley', name: 'Calibrated Volley', tp: 14, scope: 'all_mid', from: ['MID'], to: ['MID'], mult: 1.15, desc: 'Zero-drift volley across Mid.' },

    tv_lockout: { id: 'tv_lockout', name: 'Fault Lockout', tp: 12, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.0, strains: ['galling', 'creep'], desc: 'Locks skills (Galling) + Ц Creep.' },
    tv_strip: { id: 'tv_strip', name: 'Telemetry Tolerance', tp: 10, scope: 'ally_squad', atkBuff: true, critBuff: true, desc: 'Squad tolerance buff (+ATK/+Crit).' },
    tv_decree: { id: 'tv_decree', name: 'Obsolescence Decree', tp: 14, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.15, detonateClock: true, desc: 'Accelerates Ц Creep into Dry-Firing.' },

    sa_cleave: { id: 'sa_cleave', name: 'Boiler Cleave', tp: 12, scope: 'all_close', from: ['CLOSE'], to: ['CLOSE'], mult: 1.15, strains: ['hammering'], desc: 'Close cleave + Hammering.' },
    sa_vent: { id: 'sa_vent', name: 'Pressure Vent', tp: 14, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE', 'MID'], mult: 1.3, knockback: true, consumeSelfStrain: true, desc: 'Vents own Strain into knockback blast.' },
    sa_brace: { id: 'sa_brace', name: 'Cast-Iron Brace', tp: 10, scope: 'self', shield: 34, desc: '+34 Shield cast-iron stance.' },

    pw_snap: { id: 'pw_snap', name: 'Shear-Pin Snap', tp: 10, scope: 'self', cleanse: true, selfShift: true, evaBuff: true, desc: 'Blows shear pin to cleanse & shift.' },
    pw_flank: { id: 'pw_flank', name: 'Wrench Flank', tp: 10, scope: 'enemy', from: ['CLOSE', 'MID'], to: ['CLOSE'], mult: 1.2, lungeClose: true, strains: ['galling', 'galling'], desc: 'Lunge Close + 2x Galling.' },
    pw_rupture: { id: 'pw_rupture', name: 'Steam-Line Rupture', tp: 14, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 1.15, detonateStrain: true, desc: 'Consumes all Strain stacks for burst.' },

    dw_siphon: { id: 'dw_siphon', name: 'Thermal Siphon', tp: 10, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.05, transferStrain: true, strains: ['cavitation'], desc: 'Transfers squad Strain + Cavitation.' },
    dw_vent: { id: 'dw_vent', name: 'Return-Main Vent', tp: 12, scope: 'all_close_mid', from: ['MID'], to: ['CLOSE', 'MID'], mult: 0.95, strains: ['weeping', 'weeping'], desc: 'Floods Close/Mid with 2x Weeping.' },
    dw_collapse: { id: 'dw_collapse', name: 'Cavitation Collapse', tp: 15, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.15, detonateStrain: true, desc: 'Detonates all Strain stacks.' },

    go_banner: { id: 'go_banner', name: 'Banner Guard', tp: 10, scope: 'self', shield: 32, taunt: true, squadShield: 14, desc: '+32 Shield & +14 Squad Shield.' },
    go_maul: { id: 'go_maul', name: 'Cathedral Sweep', tp: 12, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 1.3, knockback: true, desc: 'Heavy Close sweep + Knockback.' },
    go_oath: { id: 'go_oath', name: 'Oath of Permanence', tp: 12, scope: 'self', heal: 35, cleanse: true, desc: 'Restores +35 HP & cleanses Strain.' },

    ar_carve: { id: 'ar_carve', name: 'Emblem Carve', tp: 10, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 1.2, writ: true, desc: 'Carves Emblem Writ (+25% DMG taken).' },
    ar_flourish: { id: 'ar_flourish', name: 'Dueling Flourish', tp: 12, scope: 'enemy', from: ['CLOSE'], to: ['CLOSE'], mult: 0.78, hits: 2, desc: '2-hit dueling combo.' },
    ar_riposte: { id: 'ar_riposte', name: 'Heirloom Riposte', tp: 10, scope: 'self', shield: 20, evaBuff: true, desc: '+20 Shield & Evasion.' },

    st_whistle: { id: 'st_whistle', name: 'Cadence Whistle', tp: 14, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.0, extraSquadVolley: true, desc: 'Triggers coordinated squad volley.' },
    st_order: { id: 'st_order', name: 'Volley of Order', tp: 12, scope: 'enemy', from: ['MID'], to: ['CLOSE', 'MID'], mult: 1.35, desc: 'Punishes encroaching Close/Mid foes.' },
    st_rally: { id: 'st_rally', name: 'Charter Rally', tp: 12, scope: 'ally_squad', heal: 22, cleanse: true, desc: 'Squad +22 HP & Strain cleanse.' },

    in_litany: { id: 'in_litany', name: 'Litany of Mending', tp: 12, scope: 'ally_squad', heal: 36, cleanse: true, desc: 'Squad +36 HP & Strain cleanse.' },
    in_link: { id: 'in_link', name: 'Silver-Thread Link', tp: 12, scope: 'ally_squad', heal: 24, leechBuff: true, desc: 'Squad +24 HP & Leech link.' },
    in_sanct: { id: 'in_sanct', name: 'Sanctuary Seal', tp: 10, scope: 'ally_squad', squadShield: 26, restoreTp: 10, desc: 'Squad +26 Shield & +10 TP.' },

    hb_writ: { id: 'hb_writ', name: 'Charter Writ', tp: 10, scope: 'enemy', from: ['LONG'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.15, writ: true, desc: 'Marks enemy with Charter Writ.' },
    hb_exec: { id: 'hb_exec', name: 'Long-Glass Execution', tp: 14, scope: 'enemy', from: ['LONG'], to: ['MID', 'LONG'], mult: 1.5, pierce: 0.35, bonusIfWrit: 0.4, desc: '35% Pierce; +40% vs Writ target.' },
    hb_toll: { id: 'hb_toll', name: 'Toll of Ash', tp: 14, scope: 'enemy', from: ['LONG'], to: ['CLOSE', 'MID', 'LONG'], mult: 1.35, healOnKill: 28, desc: 'Squad +28 HP Second Wind on kill.' },
  };

  // All 19 Canonical Classes mapped strictly to PROGRESSION_CONFIG entityId & archetypeId
  const CLASSES_19 = {
    'Block Jock': { entityId: 'unmended', archetypeId: 'tank_bruiser', startProf: 'blunt_heavy', defWep: 'u_ram', passive: 'Scrap Brace (+15% DEF in Close)', skills: ['bj_shoulder', 'bj_guard', 'bj_cleave'], extraProfs: ['blunt_light', 'blunt_brawl', 'sharp_heavy'] },
    'Scrapper': { entityId: 'unmended', archetypeId: 'close_agile', startProf: 'sharp_light', defWep: 'u_shiv', passive: 'Alley Flank (+15% Crit vs Weeping/Hammering)', skills: ['sc_gutrip', 'sc_duck', 'sc_ambush'], extraProfs: ['sharp_heavy', 'sharp_reach', 'blunt_brawl'] },
    'Spotshot': { entityId: 'unmended', archetypeId: 'mid_firearm', startProf: 'ranged_rifle', defWep: 'u_carbine', passive: 'Street Cadence (+10% ACC in Mid)', skills: ['sp_volley', 'sp_snap', 'sp_hollow'], extraProfs: ['ranged_sidearm', 'ranged_long', 'sharp_light'] },
    'Tinkerer': { entityId: 'unmended', archetypeId: 'mid_tech', startProf: 'blunt_light', defWep: 'u_wrench', passive: 'Jury-Rigged (+25% Salvaged Tool effect)', skills: ['tk_arc', 'tk_overclk', 'tk_det'], extraProfs: ['ranged_sidearm', 'lt_grid', 'tark_tech'] },
    'Longgun': { entityId: 'unmended', archetypeId: 'long_range', startProf: 'ranged_long', defWep: 'u_long', passive: 'Roofline Sight (+15% DMG in Long)', skills: ['lg_snipe', 'lg_knee', 'lg_nest'], extraProfs: ['ranged_rifle', 'ranged_sidearm', 'sharp_reach'] },

    'Auditor': { entityId: 'chan', archetypeId: 'close_agile', startProf: 'sharp_light', defWep: 'c_waki', passive: 'Flat-Line Counter (Hammering-Immune)', skills: ['au_audit', 'au_filter', 'au_lock'], extraProfs: ['sharp_reach', 'ranged_sidearm', 'blunt_light'] },
    'Carbon': { entityId: 'chan', archetypeId: 'mid_firearm', startProf: 'ranged_rifle', defWep: 'c_ballpoint', passive: 'Metered Cadence (Applies П Weeping)', skills: ['cb_pmark', 'cb_boff', 'cb_tripl'], extraProfs: ['ranged_sidearm', 'ranged_long', 'sharp_light'] },
    'Yuanshi': { entityId: 'chan', archetypeId: 'long_range', startProf: 'ranged_long', defWep: 'c_laserpoint', passive: 'Pre-Verbal Calc (+12% DMG/turn in Long)', skills: ['ys_zero', 'ys_triang', 'ys_recon'], extraProfs: ['ranged_rifle', 'ranged_sidearm', 'sharp_reach'] },

    'Denier': { entityId: 'tark', archetypeId: 'tank_bruiser', startProf: 'blunt_heavy', defWep: 't_bulwark', passive: 'Quarantine Seal (35% DR while Sealed)', skills: ['dn_wall', 'dn_bash', 'dn_purge'], extraProfs: ['tark_tech', 'blunt_light', 'ranged_sidearm'] },
    'Enforcer': { entityId: 'tark', archetypeId: 'mid_firearm', startProf: 'ranged_rifle', defWep: 't_cadence', passive: 'Zero-Drift Spec (Guaranteed Crit vs Strained in Mid)', skills: ['ef_exec', 'ef_lock', 'ef_volley'], extraProfs: ['ranged_sidearm', 'ranged_long', 'tark_tech'] },
    'Technicant/Vicar': { entityId: 'tark', archetypeId: 'mid_tech', startProf: 'tark_tech', defWep: 't_staff', passive: '10-Year Clock (Strikes add Ц Creep)', skills: ['tv_lockout', 'tv_strip', 'tv_decree'], extraProfs: ['ranged_sidearm', 'ranged_rifle', 'blunt_light'] },

    'Strongarm': { entityId: 'lian_ti', archetypeId: 'tank_bruiser', startProf: 'blunt_heavy', defWep: 'lt_rivet', passive: 'Living Furnace (+8% DMG per own Strain)', skills: ['sa_cleave', 'sa_vent', 'sa_brace'], extraProfs: ['blunt_brawl', 'lt_grid', 'sharp_heavy'] },
    'Pipeworker': { entityId: 'lian_ti', archetypeId: 'close_agile', startProf: 'sharp_light', defWep: 'lt_knife', passive: 'Workaround Ж (Rapid pin reset)', skills: ['pw_snap', 'pw_flank', 'pw_rupture'], extraProfs: ['lt_grid', 'blunt_light', 'sharp_reach'] },
    'Dowser': { entityId: 'lian_ti', archetypeId: 'mid_tech', startProf: 'lt_grid', defWep: 'lt_steam', passive: 'Acoustic Listening (Strikes add Weeping)', skills: ['dw_siphon', 'dw_vent', 'dw_collapse'], extraProfs: ['blunt_light', 'ranged_sidearm', 'sharp_light'] },

    'Goliath': { entityId: 'silas', archetypeId: 'tank_bruiser', startProf: 'blunt_light', defWep: 's_mace', passive: 'Charter Stand (Second Wind <30% HP)', skills: ['go_banner', 'go_maul', 'go_oath'], extraProfs: ['blunt_heavy', 'sharp_heavy', 'sharp_reach'] },
    'Artisan': { entityId: 'silas', archetypeId: 'close_agile', startProf: 'sharp_heavy', defWep: 's_saber', passive: 'Pattern-Book Combo (+18% consecutive hit DMG)', skills: ['ar_carve', 'ar_flourish', 'ar_riposte'], extraProfs: ['sharp_light', 'sharp_reach', 'ranged_sidearm'] },
    'Standard': { entityId: 'silas', archetypeId: 'mid_firearm', startProf: 'ranged_rifle', defWep: 's_martini', passive: 'Formation Anchor (+10% DMG to bandmates)', skills: ['st_whistle', 'st_order', 'st_rally'], extraProfs: ['ranged_sidearm', 'ranged_long', 'sharp_reach'] },
    'Ingenue': { entityId: 'silas', archetypeId: 'mid_tech', startProf: 'ranged_sidearm', defWep: 's_revolver', passive: 'Unjaded Resonance (+25% Mending)', skills: ['in_litany', 'in_link', 'in_sanct'], extraProfs: ['sharp_light', 'ranged_rifle', 'tark_tech'] },
    'Harbinger': { entityId: 'silas', archetypeId: 'long_range', startProf: 'ranged_long', defWep: 's_long', passive: 'Omen Sightline (+20% DMG vs Marked from Long)', skills: ['hb_writ', 'hb_exec', 'hb_toll'], extraProfs: ['ranged_rifle', 'ranged_sidearm', 'sharp_heavy'] },
  };

  const BOARD_STAT_NODES = [
    { label: '+2 STR', type: 'stat', stat: 'STR', val: 2, lp: 1 },
    { label: '+2 DEF', type: 'stat', stat: 'DEF', val: 2, lp: 1 },
    { label: '+2 AGI', type: 'stat', stat: 'AGI', val: 2, lp: 1 },
    { label: '+2 DEX', type: 'stat', stat: 'DEX', val: 2, lp: 1 },
    { label: '+2 INT', type: 'stat', stat: 'INT', val: 2, lp: 1 },
    { label: '+20 HP', type: 'hp', val: 20, lp: 1 },
    { label: '+6 TP', type: 'tp', val: 6, lp: 1 },
    { label: '+5% CRT', type: 'crit', val: 0.05, lp: 2 },
    { label: 'STRN RES', type: 'res', val: 1, lp: 2 },
  ];

  // Memoized 8x8 License Boards (zero per-render regeneration)
  const boardCache = Object.create(null);

  function getLicenseBoardForClass(clsName) {
    const resolvedName = CLASSES_19[clsName] ? clsName : 'Block Jock';
    if (boardCache[resolvedName]) {
      return boardCache[resolvedName];
    }

    const c = CLASSES_19[resolvedName];
    const sk2 = SKILLS[c.skills[1]];
    const sk3 = SKILLS[c.skills[2]];
    const profs = c.extraProfs;

    let seed = 17;
    for (let i = 0; i < resolvedName.length; i += 1) {
      seed = (seed * 37 + resolvedName.charCodeAt(i)) % 9973;
    }
    function nextBoardRand() {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    }

    const archOffsetMap = {
      tank_bruiser: 0,
      close_agile: 1,
      mid_firearm: 2,
      mid_tech: 3,
      long_range: 4,
    };
    const archOffset = archOffsetMap[c.archetypeId] || 0;
    const sk2Coord = [[2, 3], [3, 4], [4, 3], [3, 2], [2, 3]][archOffset];
    const sk3Coord = [[4, 4], [2, 2], [2, 4], [4, 2], [5, 3]][archOffset];
    const profCoords = [[1, 3], [3, 5], [5, 3]];
    const traitCoords = [[1, 1], [6, 6], [0, 7], [7, 0]];
    const traitNames = ['BAND MASTERY', 'KEYSTONE APEX', 'STRAIN HARDEN', 'LEVERAGE CORE'];

    const tiles = [];
    const byKey = Object.create(null);

    for (let r = 0; r < 8; r += 1) {
      for (let col = 0; col < 8; col += 1) {
        const key = r + ',' + col;
        let tile;
        if (r === 3 && col === 3) {
          tile = {
            r: r,
            col: col,
            key: key,
            kind: 'origin',
            icon: '★',
            label: 'ORIGIN',
            fullLabel: 'Origin: ' + resolvedName,
            lp: 0,
            desc:
              'Starting license (' +
              WEAPON_PROFS[c.startProf].name +
              ' & ' +
              SKILLS[c.skills[0]].name +
              ').',
          };
        } else if (r === sk2Coord[0] && col === sk2Coord[1]) {
          tile = {
            r: r,
            col: col,
            key: key,
            kind: 'skill',
            icon: '⚡',
            skillId: sk2.id,
            label: sk2.name.slice(0, 7),
            fullLabel: 'Skill: ' + sk2.name,
            lp: 2,
            desc: sk2.name + ' (' + sk2.tp + '): ' + sk2.desc,
          };
        } else if (r === sk3Coord[0] && col === sk3Coord[1]) {
          tile = {
            r: r,
            col: col,
            key: key,
            kind: 'skill',
            icon: '⚡',
            skillId: sk3.id,
            label: sk3.name.slice(0, 7),
            fullLabel: 'Skill: ' + sk3.name,
            lp: 3,
            desc: sk3.name + ' (' + sk3.tp + '): ' + sk3.desc,
          };
        } else {
          let pIdx = -1;
          for (let p = 0; p < profCoords.length; p += 1) {
            if (profCoords[p][0] === r && profCoords[p][1] === col) {
              pIdx = p;
              break;
            }
          }
          let tIdx = -1;
          for (let t = 0; t < traitCoords.length; t += 1) {
            if (traitCoords[t][0] === r && traitCoords[t][1] === col) {
              tIdx = t;
              break;
            }
          }

          if (pIdx !== -1 && profs[pIdx]) {
            const prKey = profs[pIdx];
            const pr = WEAPON_PROFS[prKey];
            tile = {
              r: r,
              col: col,
              key: key,
              kind: 'prof',
              icon: '⚔',
              prof: prKey,
              label: pr.name.split(' ')[0].slice(0, 6),
              fullLabel: 'Proficiency: ' + pr.name,
              lp: 2,
              desc: 'Equips ' + pr.name + ' (+10% Mastery). ' + pr.rule,
            };
          } else if (tIdx !== -1) {
            tile = {
              r: r,
              col: col,
              key: key,
              kind: 'trait',
              icon: '◆',
              label: traitNames[tIdx].slice(0, 7),
              fullLabel: 'Keystone: ' + traitNames[tIdx],
              lp: 3,
              desc: 'Derived Board Keystone: +30 HP, +8 TP, +3 All Attributes, +8% Crit.',
            };
          } else {
            const st = BOARD_STAT_NODES[Math.floor(nextBoardRand() * BOARD_STAT_NODES.length)];
            tile = {
              r: r,
              col: col,
              key: key,
              kind: 'passive',
              icon: '·',
              label: st.label,
              type: st.type,
              stat: st.stat || null,
              val: st.val,
              lp: st.lp,
              fullLabel: 'Node: ' + st.label,
              desc: 'Derived board bonus: ' + st.label + ' (preserves base ledger).',
            };
          }
        }
        Object.freeze(tile);
        tiles.push(tile);
        byKey[key] = tile;
      }
    }

    const board = Object.freeze({
      clsName: resolvedName,
      tiles: Object.freeze(tiles),
      byKey: Object.freeze(byKey),
    });
    boardCache[resolvedName] = board;
    return board;
  }

  const CAMPAIGN_CATALOG = deepFreeze({
    TIERS: TIERS,
    BANDS: BANDS,
    ARCHETYPE_BANDS: ARCHETYPE_BANDS,
    WEAPON_PROFS: WEAPON_PROFS,
    WEAPON_TEMPLATES: WEAPON_TEMPLATES,
    MOD_TEMPLATES: MOD_TEMPLATES,
    TOOL_TEMPLATES: TOOL_TEMPLATES,
    SKILLS: SKILLS,
    CLASSES_19: CLASSES_19,
    economy: {
      startingCredits: 220,
      startingScrap: 120,
      startingBonusLp: 0,
      patchSquadCost: 40,
      refreshRecruitsCost: 35,
      refreshMarketCost: 40,
      refurbishScrapCost: 40,
      sellRefundRatio: 0.5,
      tierWinsToPromote: 1,
    },
  });

  return {
    CAMPAIGN_CATALOG: CAMPAIGN_CATALOG,
    getLicenseBoardForClass: getLicenseBoardForClass,
  };
});
