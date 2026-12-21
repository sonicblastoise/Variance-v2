#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { NAMES_DATA } = require('../public/js/data/names');
const ProgressionMath = require('../public/js/systems/progressionMath');
const FlavorGenerator = require('../public/js/systems/flavorGenerator');
const SaveStore = require('../public/js/systems/saveStore');
const HudController = require('../public/js/ui/hudController');

const { createSeededRng, createRunner } = ProgressionMath;
const {
  countWords,
  getClassLabel,
  getGlyphInfo,
  getMajorityRegisterLabel,
  clipLowerTierName,
  generateRunnerName,
  generateSiteName,
  generateItem,
  generateStrainCallout,
  getRunnerPresentation,
} = FlavorGenerator;

function runSlice5Tests() {
  // ---------------------------------------------------------------------------
  // 1. Data integrity: glyphs, register labels, 96 surnames, 5x5 matrix & 6 excluded seats
  // ---------------------------------------------------------------------------
  const requiredGlyphs = ['Ф', 'Б', 'П', 'Ж', 'Ц', 'Ш', 'Щ', 'Д', 'Ъ', 'ИЗБ'];
  for (const g of requiredGlyphs) {
    const info = getGlyphInfo(g);
    assert.ok(info && info.code === g, 'Missing required glyph: ' + g);
  }

  assert.equal(getMajorityRegisterLabel('silas').label, 'Unmended');
  assert.equal(getMajorityRegisterLabel('lian_ti').label, 'Bioslag');
  assert.equal(getMajorityRegisterLabel('tark').label, 'Offspecs');
  assert.equal(getMajorityRegisterLabel('chan').label, 'Misc');

  let surnameCount = 0;
  for (const sector of Object.values(NAMES_DATA.surnamePools)) {
    for (const list of Object.values(sector)) {
      surnameCount += list.length;
    }
  }
  assert.equal(surnameCount, 96, 'Expected 4 sectors x 4 cultures x 6 = 96 Unmended surnames');

  // Verify 5x5 matrix labels and all 6 excluded seats
  assert.equal(getClassLabel('tank_bruiser', 'unmended').label, 'Block Jock');
  assert.equal(getClassLabel('close_agile', 'chan').label, 'Auditor');
  assert.equal(getClassLabel('mid_tech', 'tark').label, 'Technicant/Vicar');
  assert.equal(getClassLabel('tank_bruiser', 'lian_ti').label, 'Strongarm');
  assert.equal(getClassLabel('long_range', 'silas').label, 'Harbinger');

  const excludedPairs = [
    ['tank_bruiser', 'chan'],
    ['mid_tech', 'chan'],
    ['close_agile', 'tark'],
    ['long_range', 'tark'],
    ['mid_firearm', 'lian_ti'],
    ['long_range', 'lian_ti'],
  ];
  for (const [arch, ent] of excludedPairs) {
    const res = getClassLabel(arch, ent);
    assert.equal(res.excluded, true, arch + ' x ' + ent + ' must be excluded');
    assert.equal(res.label, null);
  }

  // Particle clipping check
  assert.equal(clipLowerTierName('van der Moretti de la Cruz'), 'der Moretti la Cruz');
  assert.equal(clipLowerTierName('Ahmad bin Yusof'), 'Ahmad Yusof');
  assert.equal(clipLowerTierName('Siti binti Rahman'), 'Siti Rahman');

  // Explicit RNG enforcement
  assert.throws(() => generateRunnerName({ entityId: 'unmended' }), TypeError);
  assert.throws(() => generateSiteName({ kind: 'dungeon' }), TypeError);
  assert.throws(() => generateItem({ entityId: 'chan' }), TypeError);
  assert.throws(() => generateStrainCallout({ speakerEntityId: 'chan' }), TypeError);

  // ---------------------------------------------------------------------------
  // 2. Sample seeded outputs: 4-runner squad names
  // ---------------------------------------------------------------------------
  const squadRng = createSeededRng(5050);
  const squadSpecs = [
    { entityId: 'unmended', archetypeId: 'tank_bruiser' },
    { entityId: 'chan', archetypeId: 'close_agile' },
    { entityId: 'lian_ti', archetypeId: 'mid_tech' },
    { entityId: 'silas', archetypeId: 'long_range' },
  ];
  const squadNames = squadSpecs.map((spec) => generateRunnerName(spec, squadRng));

  // Determinism check
  const squadRngRepeat = createSeededRng(5050);
  const squadNamesRepeat = squadSpecs.map((spec) => generateRunnerName(spec, squadRngRepeat));
  assert.deepEqual(squadNames, squadNamesRepeat, 'Runner name generation must be deterministic');
  assert.notEqual(
    squadNames[0].originSector,
    squadNames[0].driftSector,
    'Unmended Trade-Drift Pairing must pair cross-sector trade noun'
  );

  // ---------------------------------------------------------------------------
  // 3. 1 Dungeon + 1 Showroom Clone site name (plus Mezzanine & Arbiter checks)
  // ---------------------------------------------------------------------------
  const siteRng = createSeededRng(6060);
  const dungeonSite = generateSiteName({ kind: 'dungeon' }, siteRng);
  const showroomSite = generateSiteName({ kind: 'showroom_clone', cycleNumber: 2 }, siteRng);
  const mezzanineSite = generateSiteName({ kind: 'mezzanine' }, siteRng);
  const arbiterSite = generateSiteName({ kind: 'arbiter' }, siteRng);

  assert.equal(dungeonSite.kind, 'dungeon');
  assert.ok(NAMES_DATA.sites.dungeons.includes(dungeonSite.baseName));
  assert.equal(showroomSite.kind, 'showroom_clone');
  assert.ok(showroomSite.name.includes('Showroom Clone #2'));
  assert.ok(NAMES_DATA.sites.mezzanine.includes(mezzanineSite.baseName));
  assert.ok(NAMES_DATA.sites.arbiter.includes(arbiterSite.baseName));

  // ---------------------------------------------------------------------------
  // 4. 3 Item descriptors (asserting 5-12 word counts) + Chan item with/without LT tag
  // ---------------------------------------------------------------------------
  const itemRng = createSeededRng(7070);
  const sampleItems = [
    generateItem({ entityId: 'unmended', category: 'weapon' }, itemRng),
    generateItem({ entityId: 'tark', category: 'weapon' }, itemRng),
    generateItem({ entityId: 'silas', category: 'weapon' }, itemRng),
  ];

  for (const item of sampleItems) {
    const wc = countWords(item.descriptor);
    assert.equal(wc, item.wordCount);
    assert.ok(
      wc >= 5 && wc <= 12,
      'Item descriptor must be 5-12 words, got ' + wc + ': ' + item.descriptor
    );
  }

  const chanStandard = generateItem(
    { entityId: 'chan', category: 'weapon', forceLtVariance: false },
    createSeededRng(8080)
  );
  const chanLtMilled = generateItem(
    { entityId: 'chan', category: 'weapon', forceLtVariance: true },
    createSeededRng(8080)
  );
  assert.equal(chanStandard.hasLtVariance, false);
  assert.equal(chanStandard.ltFootnote, null);
  assert.ok(chanStandard.wordCount >= 5 && chanStandard.wordCount <= 12);

  assert.equal(chanLtMilled.hasLtVariance, true);
  assert.ok(chanLtMilled.ltFootnote && chanLtMilled.ltFootnote.startsWith('LT-'));
  assert.ok(chanLtMilled.label.includes('[LT-Milled]'));
  assert.ok(
    chanLtMilled.wordCount >= 5 && chanLtMilled.wordCount <= 12,
    'Chan LT-milled descriptor must remain 5-12 words, got ' + chanLtMilled.wordCount
  );

  // Stress-check 100 random items across all 5 entities to guarantee 5-12 word invariant
  const stressRng = createSeededRng(9999);
  const entities = ['unmended', 'chan', 'tark', 'lian_ti', 'silas'];
  for (let i = 0; i < 100; i += 1) {
    const it = generateItem(
      { entityId: entities[i % entities.length], category: i % 3 === 0 ? 'tool' : 'weapon' },
      stressRng
    );
    assert.ok(it.wordCount >= 5 && it.wordCount <= 12, 'Out-of-range word count: ' + it.descriptor);
  }

  // ---------------------------------------------------------------------------
  // 5. All 6 Strain Lexicon callouts + HUD read-only integration check
  // ---------------------------------------------------------------------------
  const strainKeys = ['weeping', 'hammering', 'creep', 'cavitation', 'galling', 'dry_firing'];
  const calloutRng = createSeededRng(31415);
  const sampleCallouts = strainKeys.map((key, idx) =>
    generateStrainCallout({ speakerEntityId: entities[idx % entities.length], strainKey: key }, calloutRng)
  );
  for (let i = 0; i < strainKeys.length; i += 1) {
    assert.equal(sampleCallouts[i].strainKey, strainKeys[i]);
    assert.ok(sampleCallouts[i].line.length > 0);
  }

  // Verify HUD hookup surfaces site, runner presentation, and strain callouts without mutating ledgers
  const storage = SaveStore.createMemoryStorage();
  const baseRunner = Object.assign(
    createRunner({ id: 'neophyte_1', name: 'Neophyte Unmended #1', entityId: 'unmended', archetypeId: 'tank_bruiser' }),
    { alive: true, stanceRevealed: false }
  );
  const runnerSnapBefore = JSON.stringify(baseRunner);
  const pres = getRunnerPresentation(baseRunner, createSeededRng(1234));
  assert.equal(JSON.stringify(baseRunner), runnerSnapBefore, 'getRunnerPresentation must not mutate runner');
  assert.equal(pres.classLabel, 'Block Jock');
  assert.equal(pres.primaryStamp, 'Ж');

  const store = HudController.createHudStore({
    storage: storage,
    seed: 2026,
    initialRunState: SaveStore.createDefaultRunState({ activeSquad: [baseRunner] }),
    initialMetaState: SaveStore.createDefaultMetaState(),
  });
  const initSnap = store.getState();
  assert.ok(initSnap.presentation.site && initSnap.presentation.site.kind === 'dungeon');
  assert.equal(initSnap.presentation.runnerPresentations.neophyte_1.classLabel, 'Block Jock');

  const turnRes = store.dispatchTurnAction({ type: 'ATTACK' });
  assert.equal(turnRes.ok, true);
  assert.ok(turnRes.state.presentation.lastCallout, 'Turn action emits read-only strain callout');
  assert.ok(
    turnRes.events.some((e) => e.type === 'STRAIN_CALLOUT'),
    'STRAIN_CALLOUT emitted into HUD event log'
  );
  assert.deepEqual(
    turnRes.state.runState.activeSquad[0].attributes,
    baseRunner.attributes,
    'Flavor callouts must never mutate runner attribute ledgers'
  );

  // Print requested sample seeded outputs
  console.log('=== Slice 5: Sample Seeded 4-Runner Squad Names ===');
  for (const r of squadNames) {
    console.log(
      '[' + r.stamps.join('/') + '] ' +
      r.displayName.padEnd(28) +
      ' | entity=' + r.entityId.padEnd(8) +
      ' | class=' + String(r.classLabel).padEnd(16) +
      ' | register=' + r.registerLabel
    );
  }
  console.log('');
  console.log('=== Slice 5: Sample Sites ===');
  console.log('Dungeon        | [' + dungeonSite.stamp + '] ' + dungeonSite.name);
  console.log('Showroom Clone | [' + showroomSite.stamp + '] ' + showroomSite.name);
  console.log('');
  console.log('=== Slice 5: 3 Sample Item Descriptors (5-12 words) ===');
  for (const item of sampleItems) {
    console.log(
      '[' + item.stamp + '] ' + item.label + ' (' + item.wordCount + 'w): ' + item.descriptor
    );
  }
  console.log('');
  console.log('=== Slice 5: Chan Gear With / Without LT Variance Tag ===');
  console.log(
    'Standard  | [' + chanStandard.stamp + '] ' + chanStandard.label +
    ' (' + chanStandard.wordCount + 'w): ' + chanStandard.descriptor
  );
  console.log(
    'LT-Milled | [' + chanLtMilled.stamp + '] ' + chanLtMilled.label +
    ' (' + chanLtMilled.wordCount + 'w): ' + chanLtMilled.descriptor
  );
  console.log('');
  console.log('=== Slice 5: Sample Strain Callout ===');
  console.log(sampleCallouts[0].speakerName + ' -> ' + sampleCallouts[0].line);
  console.log('');
  console.log('All Slice 5 procedural naming & Ledger-Punk copy assertions passed.');
}

runSlice5Tests();
