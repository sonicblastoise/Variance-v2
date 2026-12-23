/**
 * saveStore.js — Versioned Persistence Layer (Strict runState / metaState Separation)
 *
 * Separates:
 * - runState  (variance_v2.runState):  active squad, bench, HP/TP/LP/Attribute ledgers,
 *                                      unequipped stash, current run/floor state
 * - metaState (variance_v2.metaState): hidden HQ Assimilation meter, Showroom Clone records,
 *                                      assimilated enemy templates, mothballed/deprecated
 *                                      stash, cycle counter, schema version
 *
 * Zero DOM/canvas imports. Accepts an injected Web Storage-like adapter for
 * headless testing (plus provides createMemoryStorage()).
 *
 * Zero-build compatible: loads via classic <script> tags after saveConfig.js
 * (exposing globalThis.SaveStore & globalThis.Variance.SaveStore) and via
 * CommonJS require() in Node.
 */
(function (root, factory) {
  let defaultConfig = null;
  if (typeof module !== 'undefined' && module.exports) {
    defaultConfig = require('../data/saveConfig').SAVE_CONFIG;
  } else if (root && root.SAVE_CONFIG) {
    defaultConfig = root.SAVE_CONFIG;
  } else if (root && root.Variance && root.Variance.SAVE_CONFIG) {
    defaultConfig = root.Variance.SAVE_CONFIG;
  }

  const exported = factory(defaultConfig);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.SaveStore = exported;
    root.Variance = root.Variance || {};
    root.Variance.SaveStore = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DEFAULT_CONFIG) {
  'use strict';

  function resolveConfig(config) {
    const cfg = config || DEFAULT_CONFIG;
    if (!cfg) {
      throw new Error('SAVE_CONFIG is required (load saveConfig.js first).');
    }
    return cfg;
  }

  function deepClone(value) {
    if (value === null || value === undefined || typeof value !== 'object') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(deepClone);
    }
    const copy = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      copy[keys[i]] = deepClone(value[keys[i]]);
    }
    return copy;
  }

  /**
   * Pure in-memory Web Storage adapter for headless tests and non-browser runtimes.
   * @param {object} [initialEntries]
   * @returns {object}
   */
  function createMemoryStorage(initialEntries) {
    const map = Object.create(null);
    if (initialEntries && typeof initialEntries === 'object') {
      const keys = Object.keys(initialEntries);
      for (let i = 0; i < keys.length; i += 1) {
        map[keys[i]] = String(initialEntries[keys[i]]);
      }
    }

    return {
      getItem: function (key) {
        return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
      },
      setItem: function (key, value) {
        map[key] = String(value);
      },
      removeItem: function (key) {
        delete map[key];
      },
      clear: function () {
        const ks = Object.keys(map);
        for (let i = 0; i < ks.length; i += 1) {
          delete map[ks[i]];
        }
      },
      keys: function () {
        return Object.keys(map);
      },
    };
  }

  function resolveStorage(injectedStorage) {
    if (injectedStorage) {
      if (
        typeof injectedStorage.getItem !== 'function' ||
        typeof injectedStorage.setItem !== 'function' ||
        typeof injectedStorage.removeItem !== 'function'
      ) {
        throw new TypeError('storage adapter must implement getItem, setItem, and removeItem.');
      }
      return injectedStorage;
    }
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
    throw new Error(
      'No storage adapter available. Pass { storage } explicitly in headless environments.'
    );
  }

  /**
   * Default runState factory (active squad, bench, ledgers, unequipped stash, current run).
   * @param {object} [overrides]
   * @param {object} [config]
   * @returns {object}
   */
  function createDefaultRunState(overrides, config) {
    const cfg = resolveConfig(config);
    const base = {
      schemaVersion: cfg.schemaVersion,
      cycleNumber: 1,
      startMode: cfg.startModes.CLEAN_SLATE,
      activeSquad: [],
      bench: [],
      unequippedStash: [],
      currentRun: {
        runId: null,
        floor: 1,
        encounterIndex: 0,
        turnNumber: 0,
        combatMode: cfg.cycleReset.defaultCombatMode,
        status: 'IDLE',
        aggroSnapshot: null,
        arbitratedPlan: null,
        payout: null,
      },
    };

    if (!overrides || typeof overrides !== 'object') {
      return base;
    }

    const merged = Object.assign({}, base, deepClone(overrides));
    merged.schemaVersion = cfg.schemaVersion;
    merged.currentRun = Object.assign({}, base.currentRun, deepClone(overrides.currentRun || {}));
    return merged;
  }

  /**
   * Default metaState factory (hidden HQ Assimilation meter, Showroom Clones,
   * assimilated enemy templates, mothballed/deprecated stash, cycle counter).
   * @param {object} [overrides]
   * @param {object} [config]
   * @returns {object}
   */
  function createDefaultMetaState(overrides, config) {
    const cfg = resolveConfig(config);
    const base = {
      schemaVersion: cfg.schemaVersion,
      cycleCount: 1,
      hqStatus: cfg.hqStatus.STANDARD,
      hqAssimilationMeter: cfg.hqAssimilation.meterMin,
      hqAssimilationThreshold: cfg.hqAssimilation.meterThreshold,
      showroomClones: [],
      assimilatedEnemyTemplates: [],
      mothballedStash: [],
    };

    if (!overrides || typeof overrides !== 'object') {
      return base;
    }

    const merged = Object.assign({}, base, deepClone(overrides));
    merged.schemaVersion = cfg.schemaVersion;
    return merged;
  }

  function unwrapEnvelope(raw) {
    if (
      raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      raw.data &&
      typeof raw.data === 'object' &&
      !Array.isArray(raw.data)
    ) {
      const unwrapped = deepClone(raw.data);
      if (raw.schemaVersion !== undefined && unwrapped.schemaVersion === undefined) {
        unwrapped.schemaVersion = raw.schemaVersion;
      }
      return unwrapped;
    }
    return raw;
  }

  function parseSchemaVersion(rawObj) {
    const rawVersion = rawObj.schemaVersion !== undefined
      ? rawObj.schemaVersion
      : rawObj.version;
    if (rawVersion === undefined || rawVersion === null || rawVersion === '') {
      return { present: false, version: 0 };
    }
    const parsed = Number(rawVersion);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { present: false, version: null };
    }
    return { present: true, version: parsed };
  }

  /**
   * Schema-versioned migration shim for runState with safe fallback defaults.
   * Handles missing, stale (v0 / unversioned), malformed, and future versions.
   *
   * @param {any} rawState
   * @param {object} [config]
   * @returns {object}
   */
  function migrateRunState(rawState, config) {
    const cfg = resolveConfig(config);
    const targetVersion = cfg.schemaVersion;
    const warnings = [];

    if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) {
      warnings.push('runState_missing_or_invalid_using_defaults');
      return {
        state: createDefaultRunState(null, cfg),
        migrated: true,
        fallbackUsed: true,
        fromVersion: null,
        toVersion: targetVersion,
        warnings: warnings,
      };
    }

    const source = unwrapEnvelope(rawState);
    const versionInfo = parseSchemaVersion(source);

    if (versionInfo.version === null) {
      warnings.push('runState_corrupt_schema_version_using_defaults');
      return {
        state: createDefaultRunState(null, cfg),
        migrated: true,
        fallbackUsed: true,
        fromVersion: null,
        toVersion: targetVersion,
        warnings: warnings,
      };
    }

    if (versionInfo.version > targetVersion) {
      warnings.push('runState_future_schema_version_' + versionInfo.version + '_using_defaults');
      return {
        state: createDefaultRunState(null, cfg),
        migrated: true,
        fallbackUsed: true,
        fromVersion: versionInfo.version,
        toVersion: targetVersion,
        warnings: warnings,
      };
    }

    const defaults = createDefaultRunState(null, cfg);
    const working = deepClone(source);
    let migrated = false;

    if (!versionInfo.present) {
      warnings.push('runState_missing_schema_version_migrated_from_v0');
      migrated = true;
    } else if (versionInfo.version < targetVersion) {
      warnings.push('runState_migrated_v' + versionInfo.version + '_to_v' + targetVersion);
      migrated = true;
    }

    // v0 -> v1 field normalization (preserving runner HP/TP/LP/Attribute ledgers intact)
    if (versionInfo.version < 1) {
      if (!Array.isArray(working.activeSquad) && Array.isArray(working.party)) {
        working.activeSquad = working.party;
      }
      if (!Array.isArray(working.unequippedStash) && Array.isArray(working.stash)) {
        working.unequippedStash = working.stash;
      }
      if (working.cycleNumber === undefined && working.cycle !== undefined) {
        working.cycleNumber = working.cycle;
      }
    }

    const activeSquad = Array.isArray(working.activeSquad) ? working.activeSquad : defaults.activeSquad;
    const bench = Array.isArray(working.bench) ? working.bench : defaults.bench;
    const unequippedStash = Array.isArray(working.unequippedStash)
      ? working.unequippedStash
      : defaults.unequippedStash;
    const cycleNumber =
      Number.isInteger(Number(working.cycleNumber)) && Number(working.cycleNumber) >= 1
        ? Number(working.cycleNumber)
        : defaults.cycleNumber;
    const startMode =
      working.startMode === cfg.startModes.LEGACY_START ||
      working.startMode === cfg.startModes.CLEAN_SLATE
        ? working.startMode
        : defaults.startMode;

    const rawRun = working.currentRun && typeof working.currentRun === 'object'
      ? working.currentRun
      : {};
    const currentRun = {
      runId: rawRun.runId !== undefined ? rawRun.runId : defaults.currentRun.runId,
      floor:
        Number.isInteger(Number(rawRun.floor)) && Number(rawRun.floor) >= 1
          ? Number(rawRun.floor)
          : defaults.currentRun.floor,
      encounterIndex:
        Number.isInteger(Number(rawRun.encounterIndex)) && Number(rawRun.encounterIndex) >= 0
          ? Number(rawRun.encounterIndex)
          : defaults.currentRun.encounterIndex,
      turnNumber:
        Number.isInteger(Number(rawRun.turnNumber)) && Number(rawRun.turnNumber) >= 0
          ? Number(rawRun.turnNumber)
          : defaults.currentRun.turnNumber,
      combatMode:
        typeof rawRun.combatMode === 'string' && rawRun.combatMode.length > 0
          ? rawRun.combatMode
          : defaults.currentRun.combatMode,
      status:
        typeof rawRun.status === 'string' && rawRun.status.length > 0
          ? rawRun.status
          : defaults.currentRun.status,
      aggroSnapshot:
        rawRun.aggroSnapshot &&
        typeof rawRun.aggroSnapshot === 'object' &&
        !Array.isArray(rawRun.aggroSnapshot)
          ? deepClone(rawRun.aggroSnapshot)
          : null,
      arbitratedPlan:
        rawRun.arbitratedPlan &&
        typeof rawRun.arbitratedPlan === 'object' &&
        !Array.isArray(rawRun.arbitratedPlan)
          ? deepClone(rawRun.arbitratedPlan)
          : null,
      payout:
        rawRun.payout &&
        typeof rawRun.payout === 'object' &&
        !Array.isArray(rawRun.payout)
          ? deepClone(rawRun.payout)
          : null,
    };

    const normalized = {
      schemaVersion: targetVersion,
      cycleNumber: cycleNumber,
      startMode: startMode,
      activeSquad: activeSquad,
      bench: bench,
      unequippedStash: unequippedStash,
      currentRun: currentRun,
    };
    if (
      working.campaign &&
      typeof working.campaign === 'object' &&
      !Array.isArray(working.campaign)
    ) {
      normalized.campaign = deepClone(working.campaign);
    }

    return {
      state: normalized,
      migrated: migrated,
      fallbackUsed: false,
      fromVersion: versionInfo.present ? versionInfo.version : 0,
      toVersion: targetVersion,
      warnings: warnings,
    };
  }

  /**
   * Schema-versioned migration shim for metaState with safe fallback defaults.
   * Handles missing, stale (v0 / unversioned), malformed, and future versions.
   *
   * @param {any} rawState
   * @param {object} [config]
   * @returns {object}
   */
  function migrateMetaState(rawState, config) {
    const cfg = resolveConfig(config);
    const targetVersion = cfg.schemaVersion;
    const warnings = [];

    if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) {
      warnings.push('metaState_missing_or_invalid_using_defaults');
      return {
        state: createDefaultMetaState(null, cfg),
        migrated: true,
        fallbackUsed: true,
        fromVersion: null,
        toVersion: targetVersion,
        warnings: warnings,
      };
    }

    const source = unwrapEnvelope(rawState);
    const versionInfo = parseSchemaVersion(source);

    if (versionInfo.version === null) {
      warnings.push('metaState_corrupt_schema_version_using_defaults');
      return {
        state: createDefaultMetaState(null, cfg),
        migrated: true,
        fallbackUsed: true,
        fromVersion: null,
        toVersion: targetVersion,
        warnings: warnings,
      };
    }

    if (versionInfo.version > targetVersion) {
      warnings.push('metaState_future_schema_version_' + versionInfo.version + '_using_defaults');
      return {
        state: createDefaultMetaState(null, cfg),
        migrated: true,
        fallbackUsed: true,
        fromVersion: versionInfo.version,
        toVersion: targetVersion,
        warnings: warnings,
      };
    }

    const defaults = createDefaultMetaState(null, cfg);
    const working = deepClone(source);
    let migrated = false;

    if (!versionInfo.present) {
      warnings.push('metaState_missing_schema_version_migrated_from_v0');
      migrated = true;
    } else if (versionInfo.version < targetVersion) {
      warnings.push('metaState_migrated_v' + versionInfo.version + '_to_v' + targetVersion);
      migrated = true;
    }

    // v0 -> v1 legacy field mapping
    if (versionInfo.version < 1) {
      if (working.hqAssimilationMeter === undefined && working.hqMeter !== undefined) {
        working.hqAssimilationMeter = working.hqMeter;
      }
      if (
        !Array.isArray(working.assimilatedEnemyTemplates) &&
        Array.isArray(working.enemyPool)
      ) {
        working.assimilatedEnemyTemplates = working.enemyPool;
      }
      if (!Array.isArray(working.mothballedStash) && Array.isArray(working.deprecatedStash)) {
        working.mothballedStash = working.deprecatedStash;
      }
      if (working.cycleCount === undefined && working.cycle !== undefined) {
        working.cycleCount = working.cycle;
      }
    }

    const cycleCount =
      Number.isInteger(Number(working.cycleCount)) && Number(working.cycleCount) >= 1
        ? Number(working.cycleCount)
        : defaults.cycleCount;
    const hqStatus =
      working.hqStatus === cfg.hqStatus.SHOWROOM_CLONE ||
      working.hqStatus === cfg.hqStatus.STANDARD
        ? working.hqStatus
        : defaults.hqStatus;
    const rawMeter = Number(working.hqAssimilationMeter);
    const hqAssimilationMeter =
      Number.isFinite(rawMeter) && rawMeter >= cfg.hqAssimilation.meterMin
        ? rawMeter
        : defaults.hqAssimilationMeter;
    const rawThreshold = Number(working.hqAssimilationThreshold);
    const hqAssimilationThreshold =
      Number.isFinite(rawThreshold) && rawThreshold > 0
        ? rawThreshold
        : defaults.hqAssimilationThreshold;

    const normalized = {
      schemaVersion: targetVersion,
      cycleCount: cycleCount,
      hqStatus: hqStatus,
      hqAssimilationMeter: hqAssimilationMeter,
      hqAssimilationThreshold: hqAssimilationThreshold,
      showroomClones: Array.isArray(working.showroomClones)
        ? working.showroomClones
        : defaults.showroomClones,
      assimilatedEnemyTemplates: Array.isArray(working.assimilatedEnemyTemplates)
        ? working.assimilatedEnemyTemplates
        : defaults.assimilatedEnemyTemplates,
      mothballedStash: Array.isArray(working.mothballedStash)
        ? working.mothballedStash
        : defaults.mothballedStash,
    };

    return {
      state: normalized,
      migrated: migrated,
      fallbackUsed: false,
      fromVersion: versionInfo.present ? versionInfo.version : 0,
      toVersion: targetVersion,
      warnings: warnings,
    };
  }

  function safeParseJson(rawString) {
    if (rawString === null || rawString === undefined) {
      return { ok: true, value: null, error: null };
    }
    try {
      return { ok: true, value: JSON.parse(rawString), error: null };
    } catch (err) {
      return { ok: false, value: null, error: err.message || 'json_parse_error' };
    }
  }

  /**
   * Saves runState and/or metaState to separate storage keys.
   * Each slice can be persisted independently without touching the other.
   *
   * @param {object} payload - { runState?, metaState? }
   * @param {object} [options] - { storage?, now? }
   * @param {object} [config]
   * @returns {object}
   */
  function saveState(payload, options, config) {
    const cfg = resolveConfig(config);
    if (!payload || typeof payload !== 'object') {
      throw new TypeError('saveState requires a payload object ({ runState?, metaState? }).');
    }

    const opts = options || {};
    const storage = resolveStorage(opts.storage);
    const savedKeys = [];
    let savedRunState = null;
    let savedMetaState = null;

    if (payload.runState !== undefined) {
      const normalizedRun = migrateRunState(payload.runState, cfg).state;
      storage.setItem(cfg.storageKeys.runState, JSON.stringify(normalizedRun));
      savedKeys.push(cfg.storageKeys.runState);
      savedRunState = normalizedRun;
    }

    if (payload.metaState !== undefined) {
      const normalizedMeta = migrateMetaState(payload.metaState, cfg).state;
      storage.setItem(cfg.storageKeys.metaState, JSON.stringify(normalizedMeta));
      savedKeys.push(cfg.storageKeys.metaState);
      savedMetaState = normalizedMeta;
    }

    return {
      ok: true,
      savedKeys: savedKeys,
      runState: savedRunState,
      metaState: savedMetaState,
      savedAt: opts.now !== undefined ? opts.now : null,
    };
  }

  /**
   * Loads and migrates runState and metaState independently from separate storage keys.
   * Safely falls back to defaults on missing keys, stale schemas, or corrupt JSON.
   *
   * @param {object} [options] - { storage? }
   * @param {object} [config]
   * @returns {object}
   */
  function loadState(options, config) {
    const cfg = resolveConfig(config);
    const opts = options || {};
    const storage = resolveStorage(opts.storage);

    const rawRunText = storage.getItem(cfg.storageKeys.runState);
    const rawMetaText = storage.getItem(cfg.storageKeys.metaState);

    const parsedRun = safeParseJson(rawRunText);
    const parsedMeta = safeParseJson(rawMetaText);

    const runMigration = parsedRun.ok
      ? migrateRunState(parsedRun.value, cfg)
      : {
          state: createDefaultRunState(null, cfg),
          migrated: true,
          fallbackUsed: true,
          fromVersion: null,
          toVersion: cfg.schemaVersion,
          warnings: ['runState_corrupt_json_using_defaults'],
        };

    const metaMigration = parsedMeta.ok
      ? migrateMetaState(parsedMeta.value, cfg)
      : {
          state: createDefaultMetaState(null, cfg),
          migrated: true,
          fallbackUsed: true,
          fromVersion: null,
          toVersion: cfg.schemaVersion,
          warnings: ['metaState_corrupt_json_using_defaults'],
        };

    return {
      runState: runMigration.state,
      metaState: metaMigration.state,
      storageKeys: {
        runState: cfg.storageKeys.runState,
        metaState: cfg.storageKeys.metaState,
      },
      migration: {
        runState: {
          migrated: runMigration.migrated,
          fallbackUsed: runMigration.fallbackUsed,
          fromVersion: runMigration.fromVersion,
          toVersion: runMigration.toVersion,
          warnings: runMigration.warnings,
        },
        metaState: {
          migrated: metaMigration.migrated,
          fallbackUsed: metaMigration.fallbackUsed,
          fromVersion: metaMigration.fromVersion,
          toVersion: metaMigration.toVersion,
          warnings: metaMigration.warnings,
        },
      },
    };
  }

  /**
   * Clears runState and/or metaState keys from storage.
   *
   * @param {object} [options] - { storage?, clearRun=true, clearMeta=true }
   * @param {object} [config]
   * @returns {object}
   */
  function clearState(options, config) {
    const cfg = resolveConfig(config);
    const opts = options || {};
    const storage = resolveStorage(opts.storage);
    const clearRun = opts.clearRun !== false;
    const clearMeta = opts.clearMeta !== false;
    const removedKeys = [];

    if (clearRun) {
      storage.removeItem(cfg.storageKeys.runState);
      removedKeys.push(cfg.storageKeys.runState);
    }
    if (clearMeta) {
      storage.removeItem(cfg.storageKeys.metaState);
      removedKeys.push(cfg.storageKeys.metaState);
    }

    return { ok: true, removedKeys: removedKeys };
  }

  return {
    createMemoryStorage: createMemoryStorage,
    createDefaultRunState: createDefaultRunState,
    createDefaultMetaState: createDefaultMetaState,
    migrateRunState: migrateRunState,
    migrateMetaState: migrateMetaState,
    saveState: saveState,
    loadState: loadState,
    clearState: clearState,
  };
});
