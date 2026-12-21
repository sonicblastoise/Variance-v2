/**
 * NAMES_DATA — Procedural Naming Tables, Glyphs, 5x5 Class Matrix & Strain Lexicon
 *
 * Sourced strictly from Procedural Generation & Naming Tables.md and
 * Systems & Phenomenology Design Bible.md (Quick-Reference & Sections 1–5).
 *
 * Zero-build compatible: loads via classic <script> tags
 * (exposing globalThis.NAMES_DATA & globalThis.Variance.NAMES_DATA)
 * and via CommonJS require() in Node.
 */
(function (root, factory) {
  const exported = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.NAMES_DATA = exported.NAMES_DATA;
    root.Variance = root.Variance || {};
    root.Variance.NAMES_DATA = exported.NAMES_DATA;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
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

  const NAMES_DATA = deepFreeze({
    config: {
      // Tunable default probability for LT-milled variance footnote on Chan gear
      // (PROCGEN_NAMING.md specifies "low-probability roll" without an exact number)
      ltOnChanChance: 0.12,
      descriptorWordRange: { min: 5, max: 12 },
      clippedParticles: ['de', 'van', 'bin', 'binti'],
    },

    // Quick-Reference Glyphs & Stamps (Design Bible)
    glyphs: {
      'Ф': { code: 'Ф', name: 'Physical Verification', meaning: 'Counted/weighed by hand' },
      'Б': { code: 'Б', name: 'Scrap / Offspec', meaning: 'Rejected outside tolerance' },
      'П': { code: 'П', name: 'Unlogged Leakage', meaning: 'Rat glyph; off-book bleed' },
      'Ж': { code: 'Ж', name: 'Analog Workaround', meaning: 'Human improvisation' },
      'Ц': { code: 'Ц', name: 'Depreciation / 10-Year Clock', meaning: 'Lifecycle obsolescence' },
      'Ш': { code: 'Ш', name: 'Variance Drift', meaning: 'Active deviation from baseline' },
      'Щ': { code: 'Щ', name: 'Misc / Noise-Drop', meaning: 'Human static swept from working memory' },
      'Д': { code: 'Д', name: 'Inbound Stock / Debit', meaning: 'Ledger intake entry' },
      'Ъ': { code: 'Ъ', name: 'Hard Lock', meaning: 'Black gel pen only; permanent triplicate commit' },
      'ИЗБ': { code: 'ИЗБ', name: 'Unlogged Buffer Stock', meaning: 'Off-book margin buffer tracked alongside П / Ш' },
    },

    // Asymmetric Majority Register Labels by speaker entity (Design Bible Section 2)
    registerLabels: {
      silas: { label: 'Unmended', tone: 'High-register charter phrasing' },
      lian_ti: { label: 'Bioslag', tone: 'Blunt furnace-floor slang' },
      tark: { label: 'Offspecs', tone: 'Cold QA bin classification' },
      chan: { label: 'Misc', tone: 'Accounting shorthand excluded from its own line' },
      unmended: { label: 'Unmended', tone: 'Workshop self-reference' },
    },

    // Primary entity stamp associations & posture metadata (Design Bible Sections 1, 3, 5)
    entityMeta: {
      unmended: {
        name: 'The Unmended',
        primaryStamp: 'Ж',
        secondaryStamp: 'Ш',
        fixedStance: 'chaotic',
        excludedStance: 'heraldic',
        designations: ['Slag Crew', 'Workshop Hand', 'Floor Tech', 'Bench Runner'],
      },
      chan: {
        name: 'House Chan',
        primaryStamp: 'Ъ',
        secondaryStamp: 'Щ',
        fixedStance: null,
        excludedStance: null,
        designations: ['Creche', 'Carbon Rat', 'Re-Zeroed', 'Closer'],
      },
      tark: {
        name: 'House Tark',
        primaryStamp: 'Ц',
        secondaryStamp: 'Б',
        fixedStance: null,
        excludedStance: null,
        designations: ['Sealed Div.', 'Telemetry', 'QA Seal', 'Clock Warden'],
      },
      lian_ti: {
        name: 'House Lian-Ti',
        primaryStamp: 'П',
        secondaryStamp: 'Ж',
        fixedStance: null,
        excludedStance: null,
        designations: ['LT Crew', 'Return-Main', 'Steam Hand', 'Grid Crew'],
      },
      silas: {
        name: 'House Silas',
        primaryStamp: 'Ф',
        secondaryStamp: 'Ъ',
        fixedStance: 'heraldic',
        excludedStance: 'chaotic',
        designations: ['Bird', 'Charter Footman', 'Courier', 'Emblem Bearer'],
      },
    },

    // 5x5 Core Archetype Matrix (Design Bible Section 5; null = excluded seat)
    classMatrix: {
      tank_bruiser: {
        unmended: 'Block Jock',
        chan: null,
        tark: 'Denier',
        lian_ti: 'Strongarm',
        silas: 'Goliath',
      },
      close_agile: {
        unmended: 'Scrapper',
        chan: 'Auditor',
        tark: null,
        lian_ti: 'Pipeworker',
        silas: 'Artisan',
      },
      mid_firearm: {
        unmended: 'Spotshot',
        chan: 'Carbon',
        tark: 'Enforcer',
        lian_ti: null,
        silas: 'Standard',
      },
      mid_tech: {
        unmended: 'Tinkerer',
        chan: null,
        tark: 'Technicant/Vicar',
        lian_ti: 'Dowser',
        silas: 'Ingenue',
      },
      long_range: {
        unmended: 'Longgun',
        chan: 'Yuanshi',
        tark: null,
        lian_ti: null,
        silas: 'Harbinger',
      },
    },

    // Unmended Post-Collapse Surname Pools (PROCGEN_NAMING.md Section 2)
    surnamePools: {
      mercantile: {
        american: ['Crenshaw', 'Halvorsen', 'Kettle', 'Mercer', 'Wardell', 'Taggart'],
        chinese: ['Guo', 'Tan', 'Xie', 'Shen', 'He', 'Qiao'],
        malaysian: ['Lim', 'Ong', 'Tan-Yusof', 'Rahman', 'Zainal', 'Goh'],
        westernEuropean: ['Moretti', 'Delacroix', 'Vasseur', 'Brenner', 'Koster', 'Conti'],
      },
      textiles: {
        american: ['Weaver', 'Shuttle', 'Loomer', 'Spooler', 'Flax', 'Carder'],
        chinese: ['Fang', 'Jin', 'Luo', 'Su', 'Ruan', 'Pei'],
        malaysian: ['Songket', 'Sulaiman', 'Nasir', 'Hamid', 'Bakri', 'Ng'],
        westernEuropean: ['Tessari', 'Filippini', 'Tisserand', 'Bonnet', 'Weber', 'Spuler'],
      },
      heavy_grid: {
        american: ['Rivet', 'Grate', 'Sluice', 'Calder', 'Dockery', 'Flue'],
        chinese: ['Tie', 'Gang', 'Zhuang', 'Kou', 'Yan', 'Shi'],
        malaysian: ['Harun', 'Kassim', 'Aziz', 'Salleh', 'Lim-Bakar', 'Darus'],
        westernEuropean: ['Ferraro', 'Ferretti', 'Forgeron', 'Chaudron', 'Schlosser', 'Hammer'],
      },
      manufacturing: {
        american: ['Caldwell', 'Pressley', 'Gage', 'Molden', 'Padgett', 'Clapp'],
        chinese: ['Ding', 'Jiang', 'Wen', 'Cao', 'Pan', 'Du'],
        malaysian: ['Ismail', 'Osman', 'Chew', 'Lee-Ahmad', 'Tay', 'Rozali'],
        westernEuropean: ['Monti', 'Marchetti', 'Tourneur', 'Marteau', 'Dreher', 'Feiler'],
      },
    },

    // Mismatched trade nouns paired cross-sector for 250-year post-collapse Trade-Drift Pairing
    tradeDriftNouns: {
      mercantile: ['Tally', 'Margin', 'Counter', 'Voucher', 'Docket', 'Weight'],
      textiles: ['Spool', 'Shuttle', 'Bobbin', 'Loom', 'Selvage', 'Weft'],
      heavy_grid: ['Sluice', 'Flue', 'Manifold', 'Culvert', 'Rivet', 'Gasket'],
      manufacturing: ['Gauge', 'Pinion', 'Mandrel', 'Jig', 'Press', 'Die'],
    },

    // Building & Dungeon Buckets (PROCGEN_NAMING.md Section 3)
    sites: {
      dungeons: [
        'Cold-Shut Foundry',
        'Loom-Rot Works',
        'De-Rated Assembly Bay',
        'Delinquent Arcade',
        'Slag-Pits',
        'Brine-Sumps',
        'Return-Main Culverts',
        'Checksum Vaults',
      ],
      mezzanine: [
        'Margin Counter',
        'Gasket & Wax',
        'Proof-Bench',
        'Mill-Floor Annex',
        'Pattern-Loft',
        'Triplicate Exchange',
        'The Draught-Room',
        'Anchor-Yard',
      ],
      arbiter: [
        'Shear-Stations',
        'Baseline Substations',
        'Null-Granaries',
        'Tone-Wards',
        'Canon-Vaults',
        'Glass-Ledgers',
      ],
      // Pending table examples from PROCGEN_NAMING.md Section 4
      conditions: ['Locked', 'Flooded', 'Over-Clocked'],
    },

    // Weapons, Field Kits & LT-on-Chan Crossover (Design Bible Sections 3 & 5; PROCGEN_NAMING.md Section 1)
    gearPools: {
      unmended: {
        weapons: [
          { name: 'Shop Shiv', profile: 'Sharp', bucket: 'light/shivs' },
          { name: 'Plate Cleaver', profile: 'Sharp', bucket: 'heavy/cleavers' },
          { name: 'Rebar Pole-Blade', profile: 'Sharp', bucket: 'reach/pole-blades' },
          { name: 'Pipe Wrench', profile: 'Blunt', bucket: 'light/utility' },
          { name: 'Flange Ram', profile: 'Blunt', bucket: 'heavy/rams' },
          { name: 'Knuckle Clevis', profile: 'Blunt', bucket: 'brawling/hand-mounted' },
          { name: 'Bore-Drifted Carbine', profile: 'Blunt', bucket: 'ranged/unmodded' },
        ],
        tools: [
          { name: 'Hand-Shim Kit', profile: 'Utility', bucket: 'workaround' },
          { name: 'Scrap Counterweight', profile: 'Utility', bucket: 'calibration' },
          { name: 'Off-Book Patch Reel', profile: 'Utility', bucket: 'buffer' },
        ],
        descriptorClauses: [
          'Unmended workshop build with wide spread and serviceable wear parts.',
          'Field-patched alloy frame showing hand-filed tolerances and analog Ж workarounds.',
          'Off-book floor hardware keeping uneven margins alive past rated spec.',
        ],
      },
      chan: {
        weapons: [
          { name: 'Marker Sidearm', profile: 'Ranged', bucket: '92FS-style' },
          { name: 'Ballpoint Carbine', profile: 'Ranged', bucket: 'AUG-style' },
          { name: 'Laserpoint Rifle', profile: 'Ranged', bucket: 'XM7-style' },
          { name: 'Pointed Blade', profile: 'Sharp', bucket: 'close' },
          { name: 'Wakizashi Knife', profile: 'Sharp', bucket: 'close' },
          { name: 'Billy Club', profile: 'Blunt', bucket: 'close' },
          { name: 'Stamp Cane', profile: 'Blunt', bucket: 'close' },
        ],
        tools: [
          { name: 'Silicone Earplugs (Щ)', profile: 'Kit', bucket: 'filter' },
          { name: '0.5mm Tungsten Pencil', profile: 'Kit', bucket: 'tally' },
          { name: 'Black Gel Pen (Ъ)', profile: 'Kit', bucket: 'hard-lock' },
          { name: 'Titanium Briefcase', profile: 'Kit', bucket: 'low-friction' },
        ],
        descriptorClauses: [
          'Standardized Carbon-tier issue stamped for low-friction triplicate compliance.',
          'Matte-black Creche hardware tuned to sweep floor noise into Щ.',
          'Metered Chan assembly balanced for clipped, repeatable ledger-floor engagement.',
        ],
        // Low-probability LT-milled crossover footnotes (PROCGEN_NAMING.md Section 1)
        ltFootnotes: [
          'LT-04 milled; runs warm on rapid strings.',
          'LT-07 forged; hairline heat drift under sustained cadence.',
          'LT-12 reamed; slight bore creep past rated cycles.',
        ],
      },
      tark: {
        weapons: [
          { name: 'Cadence Rifle', profile: 'Ranged', bucket: 'precision' },
          { name: 'Exclusion Rail', profile: 'Ranged', bucket: 'quarantine' },
          { name: 'Stamp Gun', profile: 'Ranged', bucket: 'vicar-sidearm' },
        ],
        tools: [
          { name: 'Tamper-Banded Black Box', profile: 'Kit', bucket: 'telemetry' },
          { name: '10-Year Clock Seal', profile: 'Kit', bucket: 'lifecycle' },
          { name: 'Go/No-Go Gauge', profile: 'Kit', bucket: 'qa-bin' },
        ],
        descriptorClauses: [
          'Tamper-sealed Silicon telemetry unit enforcing strict ten-year Ц clocks.',
          'Quarantine-grade Tark housing locked to zero-drift binary pass tolerances.',
          'Calibrated black-box assembly voiding serviceability on any seal crack.',
        ],
      },
      lian_ti: {
        weapons: [
          { name: 'Steamthrower', profile: 'Thermal', bucket: 'utility-grid' },
          { name: 'Torch-Knife', profile: 'Sharp/Heat', bucket: 'close' },
          { name: 'Pressurized Maul', profile: 'Blunt', bucket: 'close' },
          { name: 'Return-Main Breaker', profile: 'Blunt/Heat', bucket: 'close' },
        ],
        tools: [
          { name: 'Braided Jumper Set', profile: 'Kit', bucket: 'grid' },
          { name: 'Hand-Milled Wear Part', profile: 'Kit', bucket: 'service' },
          { name: 'Sacrificial Shear Pin', profile: 'Kit', bucket: 'reset' },
        ],
        descriptorClauses: [
          'Hand-milled return-main hardware embracing exhaust heat and sacrificial shear pins.',
          'Heavy utility-grid rig venting raw steam pressure into sustained strain.',
          'Folk-engineered LT frame tuned to read floor pipes and bleed leakage.',
        ],
      },
      silas: {
        weapons: [
          { name: 'Dueling Revolver', profile: 'Ranged', bucket: 'victorian' },
          { name: 'Martini Carbine', profile: 'Ranged', bucket: 'victorian' },
          { name: 'Long-Glass Rifle', profile: 'Ranged', bucket: 'long-range' },
          { name: 'Gothic Dagger', profile: 'Sharp', bucket: 'close' },
          { name: 'Flanged Mace', profile: 'Blunt', bucket: 'close' },
          { name: 'Ceremonial Saber', profile: 'Sharp', bucket: 'sword' },
          { name: 'Ceremonial Rapier', profile: 'Sharp', bucket: 'sword' },
          { name: 'Zweihander', profile: 'Sharp', bucket: 'heavy-sword' },
          { name: 'Cathedral Maul', profile: 'Blunt', bucket: 'heavy' },
          { name: 'Charter Halberd', profile: 'Sharp', bucket: 'reach' },
        ],
        tools: [
          { name: 'Heraldic Charter', profile: 'Kit', bucket: 'canon' },
          { name: 'Embossed Needle Housing', profile: 'Kit', bucket: 'emblem' },
          { name: 'Embossed Thread Housing', profile: 'Kit', bucket: 'emblem' },
          { name: 'Spiked-Discus Emblem', profile: 'Kit', bucket: 'emblem' },
        ],
        descriptorClauses: [
          'Embossed cathedral craft wrapping rigid compliance in visible heraldic permanence.',
          'Hand-carved Bird workshop piece bearing sealed charter writs and poise.',
          'Baroque Silas housing balanced for formation cohesion and ceremonial weight.',
        ],
      },
    },

    // Strain Lexicon (Design Bible Section 2 — Hardware & Emotional Leaks)
    strainLexicon: {
      weeping: {
        key: 'weeping',
        term: 'Weeping',
        hardwareMeaning: 'Seal beading moisture under pressure before failure',
        emotionalMeaning: 'Low-grade emotional leak or early fatigue',
        glyph: 'П',
        callouts: {
          unmended: 'Seal is weeping around the gasket; keep a rag on the margin.',
          chan: 'Weeping logged on line four; sweep static to Щ and hold cadence.',
          tark: 'Seal weeping detected; Offspecs approaching tolerance breach.',
          lian_ti: 'Valve is weeping hot—Bioslag crew, bleed pressure before it pops.',
          silas: 'Even iron weeps before the charter bends; hold the standard.',
        },
      },
      hammering: {
        key: 'hammering',
        term: 'Hammering',
        hardwareMeaning: 'Shockwave when flow stops abruptly',
        emotionalMeaning: 'Acute panic, stagger, or sudden dread',
        glyph: 'Ш',
        callouts: {
          unmended: 'Main line is hammering—brace your stance before the kick lands.',
          chan: 'Flow arrest hammering; Misc static spikes outside Carbon band.',
          tark: 'Sudden hydraulic hammering logged; locking telemetry cartridge now.',
          lian_ti: 'Return-main hammering hard—blow a shear pin or eat the shock.',
          silas: 'The floor hammers beneath our heels; steady the Unmended line.',
        },
      },
      creep: {
        key: 'creep',
        term: 'Creep',
        hardwareMeaning: 'Slow permanent deformation under steady rated load',
        emotionalMeaning: 'Chronic burnout or cumulative strain',
        glyph: 'Ц',
        callouts: {
          unmended: 'Frame creep setting in; shim the joint and keep moving.',
          chan: 'Structural creep noted under rated load; debit margin under Д.',
          tark: 'Cumulative creep exceeding ten-year Ц clock; mark unit Б.',
          lian_ti: 'Steel is taking creep from the load—swap wear parts next lull.',
          silas: 'Long load invites quiet creep; renew our vow and second wind.',
        },
      },
      cavitation: {
        key: 'cavitation',
        term: 'Cavitation',
        hardwareMeaning: 'Vapor bubbles collapsing inside a pump, hollowing rotors',
        emotionalMeaning: 'Dissociation or internal erosion',
        glyph: 'Щ',
        callouts: {
          unmended: 'Pump is cavitating hollow; stay present and watch your sight glass.',
          chan: 'Internal cavitation in Misc column; filter earplugs to Щ.',
          tark: 'Cavitation signature confirmed; Offspec rotor integrity compromised.',
          lian_ti: 'Hear that rattle? Cavitation eating the impeller—Bioslag, choke intake.',
          silas: 'Hollow cavitation erodes the vessel from within; recall the emblem.',
        },
      },
      galling: {
        key: 'galling',
        term: 'Galling',
        hardwareMeaning: 'Dry metal surfaces cold-welding under friction',
        emotionalMeaning: 'Locked-up anger, seized joints, or stubborn grief',
        glyph: 'Ж',
        callouts: {
          unmended: 'Joints are galling dry; force an analog Ж workaround or seize up.',
          chan: 'Surface galling on floor contact; apply hard lock Ъ and step back.',
          tark: 'Dry friction galling detected; barrier seal risk elevated.',
          lian_ti: 'Bearings galling tight—grease the sleeve before it welds shut.',
          silas: 'Dry pride galls like un-oiled iron; temper the blade cleanly.',
        },
      },
      dry_firing: {
        key: 'dry_firing',
        term: 'Dry-Firing',
        hardwareMeaning: 'Running a boiler with an empty sight glass until casing warps',
        emotionalMeaning: 'Pushing past critical margins',
        glyph: 'Ъ',
        callouts: {
          unmended: 'Sight glass is empty—we are dry-firing past safe ИЗБ buffer.',
          chan: 'Unit dry-firing past margin; commit final tally in black gel Ъ.',
          tark: 'Critical dry-firing alert; accelerating Ц depreciation clock.',
          lian_ti: 'Boiler casing warping—dry-firing on empty, Bioslag, cut the throttle.',
          silas: 'Dry-firing warps the vessel; spend no breath past the charter edge.',
        },
      },
    },
  });

  return { NAMES_DATA: NAMES_DATA };
});
