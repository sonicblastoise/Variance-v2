/**
 * flavorGenerator.js — Pure, Seeded-RNG Procedural Naming & Ledger-Punk Copy Layer
 *
 * Zero DOM/canvas imports. Never mutates runner, runState, or metaState ledgers.
 * Every randomized helper requires an explicit seeded RNG function parameter.
 *
 * Zero-build compatible: loads via classic <script> tags after names.js
 * (exposing globalThis.FlavorGenerator & globalThis.Variance.FlavorGenerator)
 * and via CommonJS require() in Node.
 */
(function (root, factory) {
  let defaultData = null;
  if (typeof module !== 'undefined' && module.exports) {
    defaultData = require('../data/names').NAMES_DATA;
  } else if (root && root.NAMES_DATA) {
    defaultData = root.NAMES_DATA;
  } else if (root && root.Variance && root.Variance.NAMES_DATA) {
    defaultData = root.Variance.NAMES_DATA;
  }

  const exported = factory(defaultData);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.FlavorGenerator = exported;
    root.Variance = root.Variance || {};
    root.Variance.FlavorGenerator = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DEFAULT_DATA) {
  'use strict';

  function resolveData(data) {
    const d = data || DEFAULT_DATA;
    if (!d) {
      throw new Error('NAMES_DATA is required (load names.js first).');
    }
    return d;
  }

  function requireRng(rng, fnName) {
    if (typeof rng !== 'function') {
      throw new TypeError(fnName + ' requires an explicit seeded rng function.');
    }
  }

  function pickOne(list, rng) {
    if (!Array.isArray(list) || list.length === 0) {
      return null;
    }
    const idx = Math.min(list.length - 1, Math.floor(rng() * list.length));
    return list[idx];
  }

  /**
   * Counts whitespace-delimited words in a string.
   * @param {string} text
   * @returns {number}
   */
  function countWords(text) {
    if (typeof text !== 'string') {
      return 0;
    }
    const trimmed = text.trim();
    if (!trimmed) {
      return 0;
    }
    return trimmed.split(/\s+/).length;
  }

  /**
   * Looks up the 5x5 Archetype x Entity class label from Design Bible Section 5.
   * Explicitly flags excluded seats (`excluded: true`, `label: null`).
   *
   * @param {string} archetypeId
   * @param {string} entityId
   * @param {object} [data]
   * @returns {{ archetypeId: string, entityId: string, label: string | null, excluded: boolean }}
   */
  function getClassLabel(archetypeId, entityId, data) {
    const d = resolveData(data);
    const row = d.classMatrix[archetypeId];
    if (!row || !Object.prototype.hasOwnProperty.call(row, entityId)) {
      return {
        archetypeId: archetypeId || null,
        entityId: entityId || null,
        label: null,
        excluded: true,
      };
    }
    const label = row[entityId];
    return {
      archetypeId: archetypeId,
      entityId: entityId,
      label: label,
      excluded: label === null,
    };
  }

  /**
   * Returns metadata for a canonical glyph/stamp (Ф, Б, П, Ж, Ц, Ш, Щ, Д, Ъ, ИЗБ).
   *
   * @param {string} glyphCode
   * @param {object} [data]
   * @returns {object | null}
   */
  function getGlyphInfo(glyphCode, data) {
    const d = resolveData(data);
    return d.glyphs[glyphCode] || null;
  }

  /**
   * Returns the asymmetric majority register label spoken by `speakerEntityId`
   * (Unmended / Bioslag / Offspecs / Misc).
   *
   * @param {string} speakerEntityId
   * @param {object} [data]
   * @returns {{ speakerEntityId: string, label: string, tone: string }}
   */
  function getMajorityRegisterLabel(speakerEntityId, data) {
    const d = resolveData(data);
    const entry = d.registerLabels[speakerEntityId] || d.registerLabels.unmended;
    return {
      speakerEntityId: speakerEntityId || 'unmended',
      label: entry.label,
      tone: entry.tone,
    };
  }

  /**
   * Applies Clipped Compounding (PROCGEN_NAMING.md Section 1): drops lower-tier
   * honorific particles (de, van, bin, binti) cleanly.
   *
   * @param {string} rawName
   * @param {object} [data]
   * @returns {string}
   */
  function clipLowerTierName(rawName, data) {
    const d = resolveData(data);
    if (typeof rawName !== 'string') {
      return '';
    }
    const particles = d.config.clippedParticles;
    const tokens = rawName.trim().split(/\s+/).filter(function (tok) {
      return particles.indexOf(tok.toLowerCase()) === -1;
    });
    return tokens.join(' ');
  }

  /**
   * Generates a seeded runner name using Trade-Drift Pairing (surname from Sector A
   * + mismatched trade noun from Sector B) for Unmended, or House-register lineage
   * combinations for House entities. Preserves excluded-seat awareness.
   *
   * @param {object} [options]
   * @param {string} [options.entityId='unmended']
   * @param {string} [options.archetypeId='mid_firearm']
   * @param {string} [options.sector] - Optional sector override ('mercantile'|'textiles'|'heavy_grid'|'manufacturing')
   * @param {string} [options.culture] - Optional culture override ('american'|'chinese'|'malaysian'|'westernEuropean')
   * @param {boolean} [options.lowerTier=true] - Drops particles when true
   * @param {function(): number} rng - Explicit seeded RNG returning [0, 1)
   * @param {object} [data]
   * @returns {object}
   */
  function generateRunnerName(options, rng, data) {
    requireRng(rng, 'generateRunnerName');
    const d = resolveData(data);
    const opts = options || {};
    const entityId = opts.entityId || 'unmended';
    const archetypeId = opts.archetypeId || 'mid_firearm';
    const lowerTier = opts.lowerTier !== false;

    const sectorKeys = Object.keys(d.surnamePools);
    const originSector =
      opts.sector && d.surnamePools[opts.sector]
        ? opts.sector
        : pickOne(sectorKeys, rng);

    const cultureMap = d.surnamePools[originSector];
    const cultureKeys = Object.keys(cultureMap);

    // House entities bias their surname culture loosely where canon aligns,
    // while keeping full pools available (flagged as open House personal-name table).
    let preferredCulture = opts.culture && cultureMap[opts.culture] ? opts.culture : null;
    if (!preferredCulture) {
      if (entityId === 'chan') preferredCulture = 'chinese';
      else if (entityId === 'silas') preferredCulture = 'westernEuropean';
      else preferredCulture = pickOne(cultureKeys, rng);
    }

    const rawSurname = pickOne(cultureMap[preferredCulture], rng);
    const surname = lowerTier ? clipLowerTierName(rawSurname, d) : rawSurname;

    // Trade-Drift Pairing: pick a mismatched trade noun from a DIFFERENT sector
    const otherSectors = sectorKeys.filter(function (s) {
      return s !== originSector;
    });
    const driftSector = pickOne(otherSectors, rng);
    const tradeNoun = pickOne(d.tradeDriftNouns[driftSector], rng);

    const classInfo = getClassLabel(archetypeId, entityId, d);
    const meta = d.entityMeta[entityId] || d.entityMeta.unmended;
    const registerInfo = getMajorityRegisterLabel(entityId, d);

    let displayName;
    if (entityId === 'unmended') {
      displayName = surname + ' ' + tradeNoun;
    } else if (entityId === 'chan') {
      const serial = String(Math.floor(rng() * 90) + 10);
      displayName = surname + '-' + serial + ' [' + (classInfo.label || meta.designations[0]) + ']';
    } else if (entityId === 'tark') {
      const code = String(Math.floor(rng() * 9) + 1);
      displayName = (classInfo.label || 'Sealed') + ' ' + surname + '-0' + code;
    } else if (entityId === 'lian_ti') {
      displayName = 'LT-' + surname + ' ' + tradeNoun;
    } else if (entityId === 'silas') {
      displayName = (classInfo.label || 'Charter') + ' ' + surname;
    } else {
      displayName = surname + ' ' + tradeNoun;
    }

    return {
      displayName: displayName,
      surname: surname,
      tradeNoun: tradeNoun,
      originSector: originSector,
      driftSector: driftSector,
      culture: preferredCulture,
      entityId: entityId,
      archetypeId: archetypeId,
      classLabel: classInfo.label,
      excludedSeat: classInfo.excluded,
      registerLabel: registerInfo.label,
      stamps: [meta.primaryStamp, meta.secondaryStamp],
    };
  }

  /**
   * Generates a seeded building / dungeon / Mezzanine / Arbiter / Showroom Clone site name.
   *
   * @param {object} [options]
   * @param {string} [options.kind='dungeon'] - 'dungeon' | 'mezzanine' | 'arbiter' | 'showroom_clone'
   * @param {boolean} [options.includeCondition=true] - Include condition tag on dungeons
   * @param {number} [options.cycleNumber=1] - Used for Showroom Clone naming
   * @param {function(): number} rng - Explicit seeded RNG returning [0, 1)
   * @param {object} [data]
   * @returns {object}
   */
  function generateSiteName(options, rng, data) {
    requireRng(rng, 'generateSiteName');
    const d = resolveData(data);
    const opts = options || {};
    const kind = opts.kind || 'dungeon';

    if (kind === 'mezzanine') {
      const base = pickOne(d.sites.mezzanine, rng);
      return {
        kind: 'mezzanine',
        baseName: base,
        condition: null,
        stamp: 'Ф',
        name: base,
      };
    }

    if (kind === 'arbiter') {
      const base = pickOne(d.sites.arbiter, rng);
      const wing = String(Math.floor(rng() * 9) + 1);
      return {
        kind: 'arbiter',
        baseName: base,
        condition: null,
        stamp: 'Ъ',
        name: base + ' // Node 0' + wing,
      };
    }

    if (kind === 'showroom_clone') {
      const base = pickOne(d.sites.arbiter, rng);
      const cycle = Number.isInteger(opts.cycleNumber) && opts.cycleNumber >= 1
        ? opts.cycleNumber
        : 1;
      return {
        kind: 'showroom_clone',
        baseName: base,
        condition: '0.00% Stillness',
        cycleNumber: cycle,
        stamp: 'Ъ',
        name: 'Showroom Clone #' + cycle + ' — ' + base + ' [0.00% Ъ]',
      };
    }

    // Default: dungeon
    const base = pickOne(d.sites.dungeons, rng);
    const includeCondition = opts.includeCondition !== false;
    const condition = includeCondition ? pickOne(d.sites.conditions, rng) : null;
    const bayNum = String(Math.floor(rng() * 9) + 1);
    const fullName = condition
      ? condition + ' ' + base + ' (Bay 0' + bayNum + ')'
      : base + ' (Bay 0' + bayNum + ')';

    return {
      kind: 'dungeon',
      baseName: base,
      condition: condition,
      stamp: 'Ш',
      name: fullName,
    };
  }

  /**
   * Enforces the 5-12 word descriptor invariant cleanly without mangling punctuation.
   */
  function enforceDescriptorWordRange(text, range) {
    const words = text.trim().split(/\s+/);
    if (words.length > range.max) {
      let clipped = words.slice(0, range.max).join(' ');
      if (!/[.!?]$/.test(clipped)) {
        clipped += '.';
      }
      return clipped;
    }
    return text.trim();
  }

  /**
   * Generates a seeded weapon or field-kit tool label with a 5-12 word Ledger-Punk
   * descriptor, including the rare LT-milled variance footnote on Chan gear.
   *
   * @param {object} [options]
   * @param {string} [options.entityId='unmended']
   * @param {string} [options.category='weapon'] - 'weapon' | 'tool'
   * @param {boolean} [options.forceLtVariance] - Optional deterministic override for Chan LT tag
   * @param {function(): number} rng - Explicit seeded RNG returning [0, 1)
   * @param {object} [data]
   * @returns {object}
   */
  function generateItem(options, rng, data) {
    requireRng(rng, 'generateItem');
    const d = resolveData(data);
    const opts = options || {};
    const entityId = d.gearPools[opts.entityId] ? opts.entityId : 'unmended';
    const category = opts.category === 'tool' ? 'tool' : 'weapon';
    const pool = d.gearPools[entityId];
    const items = category === 'tool' ? pool.tools : pool.weapons;
    const picked = pickOne(items, rng);
    const meta = d.entityMeta[entityId] || d.entityMeta.unmended;

    let hasLtVariance = false;
    let ltFootnote = null;
    let descriptor;

    if (entityId === 'chan') {
      const roll = rng();
      hasLtVariance =
        opts.forceLtVariance !== undefined
          ? Boolean(opts.forceLtVariance)
          : roll < d.config.ltOnChanChance;

      if (hasLtVariance) {
        ltFootnote = pickOne(pool.ltFootnotes, rng);
        // Standardized Chan prefix + LT foundry/heat footnote, kept strictly within 5-12 words
        descriptor = enforceDescriptorWordRange(
          'Standardized Carbon issue; ' + ltFootnote,
          d.config.descriptorWordRange
        );
      } else {
        descriptor = enforceDescriptorWordRange(
          pickOne(pool.descriptorClauses, rng),
          d.config.descriptorWordRange
        );
      }
    } else {
      descriptor = enforceDescriptorWordRange(
        pickOne(pool.descriptorClauses, rng),
        d.config.descriptorWordRange
      );
    }

    const label = hasLtVariance
      ? picked.name + ' [LT-Milled]'
      : picked.name;

    return {
      label: label,
      baseName: picked.name,
      entityId: entityId,
      category: category,
      profile: picked.profile,
      bucket: picked.bucket,
      stamp: meta.primaryStamp,
      hasLtVariance: hasLtVariance,
      ltFootnote: ltFootnote,
      descriptor: descriptor,
      wordCount: countWords(descriptor),
    };
  }

  /**
   * Generates a compact entity-voiced combat/strain callout line from the
   * Design Bible Section 2 Strain Lexicon (weeping, hammering, creep,
   * cavitation, galling, dry_firing) without mutating any state ledger.
   *
   * @param {object} [options]
   * @param {string} [options.speakerEntityId='unmended']
   * @param {string} [options.strainKey] - Optional specific strain key; random seeded pick if omitted
   * @param {function(): number} rng - Explicit seeded RNG returning [0, 1)
   * @param {object} [data]
   * @returns {object}
   */
  function generateStrainCallout(options, rng, data) {
    requireRng(rng, 'generateStrainCallout');
    const d = resolveData(data);
    const opts = options || {};
    const speakerEntityId = d.entityMeta[opts.speakerEntityId]
      ? opts.speakerEntityId
      : 'unmended';
    const strainKeys = Object.keys(d.strainLexicon);
    const key =
      opts.strainKey && d.strainLexicon[opts.strainKey]
        ? opts.strainKey
        : pickOne(strainKeys, rng);

    const entry = d.strainLexicon[key];
    const registerInfo = getMajorityRegisterLabel(speakerEntityId, d);
    const meta = d.entityMeta[speakerEntityId];
    const text = entry.callouts[speakerEntityId] || entry.callouts.unmended;

    return {
      strainKey: entry.key,
      strainTerm: entry.term,
      speakerEntityId: speakerEntityId,
      speakerName: meta.name,
      registerLabel: registerInfo.label,
      glyph: entry.glyph,
      line: '[' + entry.glyph + ' · ' + entry.term + '] ' + text,
      rawText: text,
    };
  }

  /**
   * Pure read-only presentation projection for an existing runner object.
   * Never mutates `runner`; derives class title, primary stamp, register tag,
   * and optional procedural display name (when runner lacks a custom name or
   * uses a generic fallback name).
   *
   * @param {object} runner
   * @param {function(): number} rng
   * @param {object} [data]
   * @returns {object}
   */
  function getRunnerPresentation(runner, rng, data) {
    requireRng(rng, 'getRunnerPresentation');
    const d = resolveData(data);
    if (!runner || typeof runner !== 'object') {
      throw new TypeError('getRunnerPresentation requires a runner object.');
    }

    const entityId = runner.entityId || 'unmended';
    const archetypeId = runner.archetypeId || 'mid_firearm';
    const generated = generateRunnerName(
      { entityId: entityId, archetypeId: archetypeId },
      rng,
      d
    );
    const meta = d.entityMeta[entityId] || d.entityMeta.unmended;
    const isGenericName =
      !runner.name ||
      /^Neophyte\b/.test(runner.name) ||
      runner.name === runner.id;

    return {
      runnerId: runner.id || null,
      displayName: isGenericName ? generated.displayName : runner.name,
      generatedName: generated.displayName,
      classLabel: generated.classLabel,
      excludedSeat: generated.excludedSeat,
      primaryStamp: meta.primaryStamp,
      secondaryStamp: meta.secondaryStamp,
      registerLabel: generated.registerLabel,
    };
  }

  return {
    countWords: countWords,
    getClassLabel: getClassLabel,
    getGlyphInfo: getGlyphInfo,
    getMajorityRegisterLabel: getMajorityRegisterLabel,
    clipLowerTierName: clipLowerTierName,
    generateRunnerName: generateRunnerName,
    generateSiteName: generateSiteName,
    generateItem: generateItem,
    generateStrainCallout: generateStrainCallout,
    getRunnerPresentation: getRunnerPresentation,
  };
});
