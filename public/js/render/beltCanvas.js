/**
 * beltCanvas.js — Pure 2D Belt-Scrolling Industrial Canvas Renderer (Slice 6)
 *
 * Strictly visual layer consuming read-only state snapshots and event tags from
 * HudController.store.
 *
 * Architecture Invariants:
 * - Zero simulation math or state mutations inside requestAnimationFrame.
 * - Zero DOM reads/writes inside requestAnimationFrame (theme data attributes
 *   and canvas DPR sizing happen strictly in event-driven store/resize callbacks).
 * - Zero-build compatible: loads via classic <script> tag
 *   (exposing globalThis.BeltCanvas & globalThis.Variance.BeltCanvas)
 *   and via CommonJS require() in Node.
 */
(function (root, factory) {
  const exported = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.BeltCanvas = exported;
    root.Variance = root.Variance || {};
    root.Variance.BeltCanvas = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Faction surface-finish palettes (Design Bible & Slice 6 spec)
  const FACTION_PALETTES = Object.freeze({
    unmended: {
      primary: '#c45b2c',    // rust orange
      secondary: '#7a828a',  // raw steel
      accent: '#d4c6a8',     // faded stencil/canvas
      trim: '#3a2c24',
      stamp: 'Ж',
      label: 'UNMENDED',
    },
    chan: {
      primary: '#15171c',    // matte piano-black
      secondary: '#e8d46b',  // carbon-copy yellow
      accent: '#f5f7fa',     // stark white stamp ink
      trim: '#e6a0b4',       // carbon-copy pink
      stamp: 'Ъ',
      label: 'CHAN',
    },
    tark: {
      primary: '#1f2228',    // matte obsidian/charcoal
      secondary: '#e6b800',  // hazard-yellow seal band
      accent: '#d9383a',     // telemetry-red seal band
      trim: '#4a505c',
      stamp: 'Ц',
      label: 'TARK',
    },
    lian_ti: {
      primary: '#b87333',    // tarnished copper/brass
      secondary: '#3d3f42',  // cast iron
      accent: '#ff6b2b',     // ember-orange
      trim: '#eef3f5',       // steam-white
      stamp: 'П',
      label: 'LIAN-TI',
    },
    silas: {
      primary: '#6b1d2b',    // oxblood/burgundy
      secondary: '#d4af37',  // antique gilt
      accent: '#f0e2c4',     // charter parchment
      trim: '#4e3324',       // walnut brown
      stamp: 'Ф',
      label: 'SILAS',
    },
    arbiter: {
      primary: '#edf3f7',    // sterile chalk-white
      secondary: '#7fd4ec',  // cold cyan-silver glass
      accent: '#2c4251',     // hairline graphite
      trim: '#c6dce6',
      stamp: 'Ъ',
      label: 'ARBITER',
    },
  });

  const STRAIN_KEYS = Object.freeze([
    'weeping',
    'hammering',
    'creep',
    'cavitation',
    'galling',
    'dry_firing',
  ]);

  const STRAIN_BADGE_LABELS = Object.freeze({
    weeping: 'WEEPING',
    hammering: 'HAMMERING',
    creep: 'CREEP',
    cavitation: 'CAVITATION',
    galling: 'GALLING',
    dry_firing: 'DRY-FIRING',
  });

  const BAY_GLYPHS = Object.freeze(['Ф', 'Ж', 'Ш', 'П', 'Ц', 'Ъ']);
  const DASH_CHAOTIC = Object.freeze([6, 3]);
  const DASH_SOLID = Object.freeze([]);
  const SQUAD_X_FRACS = Object.freeze([0.09, 0.21, 0.33, 0.45]);
  const SQUAD_LANE_ORDER = Object.freeze([0.24, 0.62, 0.36, 0.80]);
  const ENEMY_X_FRACS_2 = Object.freeze([0.68, 0.84]);
  const ENEMY_X_FRACS_3 = Object.freeze([0.64, 0.77, 0.90]);
  const ENEMY_LANE_ORDER = Object.freeze([0.28, 0.68, 0.44]);

  const DEFAULT_ARBITER_ENEMIES = Object.freeze([
    Object.freeze({ entityId: 'arbiter', archetypeId: 'tank_bruiser', posture: 'heraldic', shortName: 'SLAB-01' }),
    Object.freeze({ entityId: 'arbiter', archetypeId: 'long_range', posture: 'heraldic', shortName: 'SHOWROOM' }),
  ]);

  const DEFAULT_HOUSE_ENEMIES = Object.freeze([
    Object.freeze({ entityId: 'tark', archetypeId: 'tank_bruiser', posture: 'heraldic', shortName: 'DENIER' }),
    Object.freeze({ entityId: 'chan', archetypeId: 'close_agile', posture: 'heraldic', shortName: 'AUDITOR' }),
    Object.freeze({ entityId: 'lian_ti', archetypeId: 'mid_tech', posture: 'chaotic', shortName: 'DOWSER' }),
  ]);

  const gradientCacheByCtx = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  const textWidthCacheByCtx = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  const scratchBackdropState = {
    time: 0,
    scrollOffset: 0,
    isShowroom: false,
    isAutopilot: false,
    assimilationRatio: 0,
    reducedMotion: false,
  };

  const scratchUnit = {
    entityId: 'unmended',
    archetypeId: 'mid_firearm',
    posture: 'chaotic',
    shortName: '',
    brightBackdrop: false,
  };

  function getCachedBackdropGradients(ctx, height, floorY, cleanliness) {
    const cleanBucket = Math.round(cleanliness * 100);
    let cached = gradientCacheByCtx ? gradientCacheByCtx.get(ctx) : null;
    if (
      cached &&
      cached.height === height &&
      cached.floorY === floorY &&
      cached.cleanBucket === cleanBucket
    ) {
      return cached;
    }

    const qClean = cleanBucket / 100;
    const wallTopR = Math.round(lerp(24, 234, qClean));
    const wallTopG = Math.round(lerp(27, 241, qClean));
    const wallTopB = Math.round(lerp(31, 245, qClean));
    const wallBotR = Math.round(lerp(39, 212, qClean));
    const wallBotG = Math.round(lerp(42, 228, qClean));
    const wallBotB = Math.round(lerp(46, 236, qClean));

    const wallGrad = ctx.createLinearGradient(0, 0, 0, floorY);
    wallGrad.addColorStop(0, 'rgb(' + wallTopR + ',' + wallTopG + ',' + wallTopB + ')');
    wallGrad.addColorStop(1, 'rgb(' + wallBotR + ',' + wallBotG + ',' + wallBotB + ')');

    const floorTopR = Math.round(lerp(50, 222, qClean));
    const floorTopG = Math.round(lerp(52, 234, qClean));
    const floorTopB = Math.round(lerp(54, 241, qClean));
    const floorBotR = Math.round(lerp(28, 194, qClean));
    const floorBotG = Math.round(lerp(30, 214, qClean));
    const floorBotB = Math.round(lerp(33, 225, qClean));

    const floorGrad = ctx.createLinearGradient(0, floorY, 0, height);
    floorGrad.addColorStop(0, 'rgb(' + floorTopR + ',' + floorTopG + ',' + floorTopB + ')');
    floorGrad.addColorStop(1, 'rgb(' + floorBotR + ',' + floorBotG + ',' + floorBotB + ')');

    cached = {
      height: height,
      floorY: floorY,
      cleanBucket: cleanBucket,
      wallGrad: wallGrad,
      floorGrad: floorGrad,
    };
    if (gradientCacheByCtx) {
      gradientCacheByCtx.set(ctx, cached);
    }
    return cached;
  }

  function getMeasuredTagWidth(ctx, tag) {
    if (!textWidthCacheByCtx) {
      return ctx.measureText(tag).width;
    }
    let cache = textWidthCacheByCtx.get(ctx);
    if (!cache) {
      cache = { count: 0, map: Object.create(null) };
      textWidthCacheByCtx.set(ctx, cache);
    }
    if (Object.prototype.hasOwnProperty.call(cache.map, tag)) {
      return cache.map[tag];
    }
    if (cache.count >= 128) {
      cache.count = 0;
      cache.map = Object.create(null);
    }
    const width = ctx.measureText(tag).width;
    cache.map[tag] = width;
    cache.count += 1;
    return width;
  }

  function getPalette(entityId) {
    return FACTION_PALETTES[entityId] || FACTION_PALETTES.unmended;
  }

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function resolvePostureKind(runner, fallbackEntityId) {
    const ent = (runner && runner.entityId) || fallbackEntityId || 'unmended';
    if (ent === 'silas') return 'heraldic';
    if (ent === 'unmended') return 'chaotic';
    if (runner && (runner.stanceId === 'heraldic' || runner.alignedWithSilas === true)) {
      return 'heraldic';
    }
    return 'chaotic';
  }

  function computeAssimilationStage(metaState) {
    if (!metaState) return '0';
    if (metaState.hqStatus === 'SHOWROOM_CLONE') return '3';
    const threshold = Number(metaState.hqAssimilationThreshold) || 5;
    const meter = Number(metaState.hqAssimilationMeter) || 0;
    const ratio = clamp(meter / threshold, 0, 1);
    if (ratio >= 0.8) return '3';
    if (ratio >= 0.45) return '2';
    if (ratio > 0) return '1';
    return '0';
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  /**
   * Renders the industrial belt-scroller backdrop, transitioning smoothly toward
   * sterile chalk-white / cold cyan-silver glass as HQ assimilation rises or
   * Showroom Clone / Arbitration takes over.
   */
  function drawBackdrop(ctx, width, height, visualState) {
    const t = visualState.time;
    const scroll = visualState.scrollOffset;
    const isShowroom = visualState.isShowroom;
    const isAutopilot = visualState.isAutopilot;
    const cleanliness = isShowroom ? 1 : clamp(visualState.assimilationRatio * 0.75 + (isAutopilot ? 0.35 : 0), 0, 1);

    const floorY = Math.round(height * 0.52);
    const grads = getCachedBackdropGradients(ctx, height, floorY, cleanliness);

    // 1. Upper bay wall gradient (grounded industrial charcoal -> sterile chalk-white glass)
    ctx.fillStyle = grads.wallGrad;
    ctx.fillRect(0, 0, width, floorY);

    // Overhead pipes & steel girders (parallax 0.35x)
    const baySpacing = 128;
    const bayOffset = (scroll * 0.35) % baySpacing;
    ctx.lineWidth = 1;

    // Horizontal utility pipe run
    const pipeY = Math.round(floorY * 0.22);
    ctx.fillStyle = cleanliness > 0.65 ? 'rgba(127, 212, 236, 0.28)' : 'rgba(184, 115, 51, 0.25)';
    ctx.fillRect(0, pipeY, width, 7);
    ctx.fillStyle = cleanliness > 0.65 ? 'rgba(44, 66, 81, 0.16)' : 'rgba(15, 17, 20, 0.5)';
    ctx.fillRect(0, pipeY + 7, width, 3);

    // Vertical structural stanchions & bay stamps
    const stanchionFill = cleanliness > 0.65 ? 'rgba(175, 206, 220, 0.45)' : 'rgba(18, 20, 24, 0.62)';
    const stanchionStroke = cleanliness > 0.65 ? 'rgba(127, 212, 236, 0.55)' : 'rgba(122, 130, 138, 0.32)';
    const stampFill = cleanliness > 0.65 ? 'rgba(44, 66, 81, 0.24)' : 'rgba(212, 198, 168, 0.16)';
    const stampY = Math.round(floorY * 0.62);
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (let x = -bayOffset; x < width + baySpacing; x += baySpacing) {
      const colX = Math.round(x);
      ctx.fillStyle = stanchionFill;
      ctx.fillRect(colX, 0, 12, floorY);
      ctx.strokeStyle = stanchionStroke;
      ctx.strokeRect(colX + 0.5, 0.5, 11, floorY);

      // Subtle stenciled bay stamp
      const glyphIdx = Math.abs(Math.floor((x + scroll * 0.35) / baySpacing)) % BAY_GLYPHS.length;
      ctx.fillStyle = stampFill;
      ctx.fillText(BAY_GLYPHS[glyphIdx], colX + 20, stampY);
    }

    // 2. Belt-scrolling depth floor plane
    ctx.fillStyle = grads.floorGrad;
    ctx.fillRect(0, floorY, width, height - floorY);

    // Belt edge rail + hazard stripe
    ctx.fillStyle = cleanliness > 0.65 ? '#7fd4ec' : '#c45b2c';
    ctx.fillRect(0, floorY - 3, width, 4);

    // Scrolling belt seam lines (parallax 1.0x)
    const seamSpacing = 72;
    const seamOffset = scroll % seamSpacing;
    ctx.strokeStyle = cleanliness > 0.65 ? 'rgba(44, 66, 81, 0.16)' : 'rgba(212, 198, 168, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let sx = -seamOffset; sx < width + seamSpacing; sx += seamSpacing) {
      ctx.moveTo(sx, floorY);
      ctx.lineTo(sx - 28, height);
    }
    ctx.stroke();

    // Subtle horizontal lane guides (4 belt depth lanes)
    ctx.strokeStyle = cleanliness > 0.65 ? 'rgba(127, 212, 236, 0.25)' : 'rgba(122, 130, 138, 0.15)';
    ctx.beginPath();
    for (let lane = 1; lane <= 3; lane += 1) {
      const ly = Math.round(floorY + ((height - floorY) * lane) / 4);
      ctx.moveTo(0, ly + 0.5);
      ctx.lineTo(width, ly + 0.5);
    }
    ctx.stroke();

    // Gentle ambient industrial steam wisps (fades out cleanly as Showroom stillness approaches 1.0)
    if (!visualState.reducedMotion && cleanliness < 0.85) {
      const wispAlpha = (1 - cleanliness) * 0.12;
      ctx.fillStyle = 'rgba(238, 243, 245,' + wispAlpha.toFixed(3) + ')';
      for (let i = 0; i < 4; i += 1) {
        const wx = ((i * 210 + t * 22) % (width + 120)) - 60;
        const wy = floorY - 6 - Math.sin(t * 1.1 + i) * 5;
        ctx.beginPath();
        ctx.ellipse(wx, wy, 36 + i * 6, 8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Draws posture framing around a unit's floor anchor:
   * - Heraldic: crisp symmetrical double-lined gilt/cyan frame + center plumb
   * - Chaotic / Variance: misregistered double-stamp jitter + small variance sparks
   */
  function drawPostureFrame(ctx, cx, footY, posture, palette, t, reducedMotion) {
    ctx.save();
    if (posture === 'heraldic') {
      // Symmetrical crisp double-bracket cathedral/charter framing
      ctx.strokeStyle = palette.secondary === '#d4af37' ? '#d4af37' : '#7fd4ec';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - 26, footY - 8, 52, 14);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(240, 226, 196, 0.72)';
      ctx.strokeRect(cx - 30, footY - 11, 60, 20);

      // Symmetrical corner chevrons + center plumb tick
      ctx.beginPath();
      ctx.moveTo(cx, footY - 14);
      ctx.lineTo(cx, footY - 8);
      ctx.moveTo(cx, footY + 6);
      ctx.lineTo(cx, footY + 11);
      ctx.stroke();
    } else {
      // Chaotic / Variance: misregistered offset double stamp + small sparks
      const jitterX = reducedMotion ? 1.5 : Math.sin(t * 13.7 + cx) * 2.2;
      const jitterY = reducedMotion ? -1 : Math.cos(t * 11.3 + footY) * 1.3;

      ctx.strokeStyle = 'rgba(196, 91, 44, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash(DASH_CHAOTIC);
      ctx.strokeRect(cx - 26 + jitterX, footY - 8 + jitterY, 52, 14);

      ctx.strokeStyle = 'rgba(212, 198, 168, 0.65)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - 28 - jitterX * 0.6, footY - 6 - jitterY * 0.5, 52, 14);
      ctx.setLineDash(DASH_SOLID);

      // Variance sparks rising off the floor plate
      ctx.fillStyle = '#ff8a3d';
      for (let s = 0; s < 3; s += 1) {
        const phase = (t * (reducedMotion ? 0.15 : 1.4) + s * 0.37 + cx * 0.01) % 1;
        const sx = cx - 18 + s * 18 + Math.sin(phase * 6 + s) * 4;
        const sy = footY - 6 - phase * 18;
        ctx.fillRect(sx, sy, 2.5, 2.5);
      }
    }
    ctx.restore();
  }

  /**
   * Draws a distinct silhouette per entity palette + archetype profile.
   */
  function drawUnitSilhouette(ctx, cx, footY, unit, facingDir, t, reducedMotion) {
    const palette = getPalette(unit.entityId);
    const archetype = unit.archetypeId || 'mid_firearm';
    const bob = reducedMotion ? 0 : Math.sin(t * 2.8 + cx * 0.05) * 1.4;
    const baseY = footY + bob;

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.beginPath();
    ctx.ellipse(cx, footY + 2, 20, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Posture floor framing underneath unit
    drawPostureFrame(ctx, cx, footY, unit.posture, palette, t, reducedMotion);

    ctx.save();
    ctx.translate(cx, baseY);

    // Body dimensions vary by archetype for instant silhouette readability
    const isTank = archetype === 'tank_bruiser';
    const isAgile = archetype === 'close_agile';
    const isTech = archetype === 'mid_tech';
    const isLong = archetype === 'long_range';

    const bodyW = isTank ? 28 : isAgile ? 18 : 22;
    const bodyH = isTank ? 36 : isAgile ? 30 : 34;
    const lean = isAgile ? facingDir * 3 : 0;

    // Legs
    ctx.fillStyle = palette.trim;
    ctx.fillRect(-bodyW * 0.36, -14, 6, 14);
    ctx.fillRect(bodyW * 0.36 - 6, -14, 6, 14);

    // Torso silhouette
    ctx.fillStyle = palette.primary;
    drawRoundedRect(ctx, -bodyW / 2 + lean, -14 - bodyH, bodyW, bodyH, isTank ? 3 : 5);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Faction surface-finish accents
    if (unit.entityId === 'chan') {
      // Carbon-copy yellow & pink triplicate stripe across matte piano-black coat
      ctx.fillStyle = palette.secondary;
      ctx.fillRect(-bodyW / 2 + 2 + lean, -14 - bodyH + 10, bodyW - 4, 4);
      ctx.fillStyle = palette.trim;
      ctx.fillRect(-bodyW / 2 + 2 + lean, -14 - bodyH + 15, bodyW - 4, 3);
    } else if (unit.entityId === 'tark') {
      // Hazard-yellow seal band + telemetry-red indicator dot
      ctx.fillStyle = palette.secondary;
      ctx.fillRect(-bodyW / 2 + 1 + lean, -14 - bodyH + 8, bodyW - 2, 5);
      ctx.fillStyle = palette.accent;
      ctx.fillRect(lean - 3, -14 - bodyH + 18, 6, 4);
    } else if (unit.entityId === 'lian_ti') {
      // Cast-iron boiler harness + copper shoulder pipe + ember vent
      ctx.fillStyle = palette.secondary;
      ctx.fillRect(-bodyW / 2 - 4 + lean, -14 - bodyH + 4, 6, 22);
      ctx.fillStyle = palette.accent;
      ctx.fillRect(-bodyW / 2 - 3 + lean, -14 - bodyH + 7, 4, 6);
    } else if (unit.entityId === 'silas') {
      // Antique gilt cathedral sash & embossed crest
      ctx.strokeStyle = palette.secondary;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 3 + lean, -14 - bodyH + 4);
      ctx.lineTo(bodyW / 2 - 3 + lean, -14 - 4);
      ctx.stroke();
      ctx.fillStyle = palette.secondary;
      ctx.beginPath();
      ctx.arc(lean, -14 - bodyH + 14, 4, 0, Math.PI * 2);
      ctx.fill();
    } else if (unit.entityId === 'arbiter') {
      // Crystalline geometric diamond core
      ctx.strokeStyle = palette.secondary;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -14 - bodyH + 5);
      ctx.lineTo(7, -14 - bodyH / 2);
      ctx.lineTo(0, -19);
      ctx.lineTo(-7, -14 - bodyH / 2);
      ctx.closePath();
      ctx.stroke();
    } else {
      // Unmended: raw steel patch & stencil cross-strap
      ctx.fillStyle = palette.secondary;
      ctx.fillRect(-bodyW / 2 + 2 + lean, -14 - bodyH + 6, 9, 11);
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 2 + lean, -14 - 4);
      ctx.lineTo(bodyW / 2 - 2 + lean, -14 - bodyH + 4);
      ctx.stroke();
    }

    // Head / helm
    ctx.fillStyle = unit.entityId === 'arbiter' ? palette.primary : palette.secondary;
    ctx.beginPath();
    if (unit.entityId === 'arbiter') {
      // Geometric monolith head
      ctx.rect(-7 + lean, -14 - bodyH - 14, 14, 13);
    } else {
      ctx.arc(lean, -14 - bodyH - 8, 7.5, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Weapon / archetype silhouette extension
    ctx.strokeStyle = palette.accent;
    ctx.fillStyle = palette.secondary;
    ctx.lineWidth = 2.5;
    if (isTank) {
      // Heavy front slab shield
      ctx.fillRect(facingDir * (bodyW / 2 + 1) - 3, -14 - bodyH + 4, 6, 28);
      ctx.strokeRect(facingDir * (bodyW / 2 + 1) - 3, -14 - bodyH + 4, 6, 28);
    } else if (isLong) {
      // Long-barrel overwatch rifle + sighting hairline
      ctx.beginPath();
      ctx.moveTo(lean + facingDir * 4, -14 - bodyH + 14);
      ctx.lineTo(lean + facingDir * 36, -14 - bodyH + 12);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(127, 212, 236, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lean + facingDir * 36, -14 - bodyH + 12);
      ctx.lineTo(lean + facingDir * 68, -14 - bodyH + 12);
      ctx.stroke();
    } else if (isTech) {
      // Diagnostic / dowser emitter ring
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(lean + facingDir * 16, -14 - bodyH + 12, 7, 0, Math.PI * 2);
      ctx.stroke();
    } else if (isAgile) {
      // Angled close blade / shiv
      ctx.beginPath();
      ctx.moveTo(lean + facingDir * 6, -14 - bodyH + 16);
      ctx.lineTo(lean + facingDir * 24, -14 - bodyH + 4);
      ctx.stroke();
    } else {
      // Mid-range firearm
      ctx.beginPath();
      ctx.moveTo(lean + facingDir * 5, -14 - bodyH + 15);
      ctx.lineTo(lean + facingDir * 25, -14 - bodyH + 15);
      ctx.stroke();
    }

    // Stamp & short name tag above head (high contrast against both dark bay and bright Showroom/Arbitration glass)
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    const tag = unit.shortName
      ? '[' + palette.stamp + '] ' + unit.shortName
      : '[' + palette.stamp + ']';
    const tagY = -14 - bodyH - 21;
    if (unit.brightBackdrop) {
      ctx.fillStyle = 'rgba(244, 248, 250, 0.78)';
      const tw = getMeasuredTagWidth(ctx, tag) + 8;
      ctx.fillRect(lean - tw / 2, tagY - 9, tw, 12);
      ctx.fillStyle = '#182732';
    } else {
      ctx.fillStyle = '#eef1f6';
    }
    ctx.fillText(tag, lean, tagY);

    ctx.restore();
  }

  /**
   * Draws distinct visual cues for active strain states on a unit:
   * - weeping: pressure droplets beading & falling
   * - hammering: concentric shockwave rings
   * - cavitation: offset double-image ghost silhouette jitter
   * - dry_firing: pulsing barrel/casing ember heat glow
   * - galling: locked cold-weld diagonal metal bands
   * - creep: sagging load-deformation bar across torso
   */
  function drawStrainEffect(ctx, cx, footY, strainKey, unit, facingDir, t, reducedMotion) {
    if (!strainKey) return;
    ctx.save();

    if (strainKey === 'weeping') {
      ctx.fillStyle = 'rgba(127, 212, 236, 0.85)';
      for (let i = 0; i < 4; i += 1) {
        const dropPhase = (t * (reducedMotion ? 0.2 : 1.1) + i * 0.27) % 1;
        const dx = cx - 10 + i * 7;
        const dy = footY - 42 + dropPhase * 34;
        ctx.beginPath();
        ctx.arc(dx, dy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (strainKey === 'hammering') {
      const ringPhase = (t * (reducedMotion ? 0.2 : 1.5)) % 1;
      const r1 = 16 + ringPhase * 28;
      ctx.strokeStyle = 'rgba(255, 138, 61,' + (1 - ringPhase).toFixed(2) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(cx, footY - 2, r1, r1 * 0.34, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (strainKey === 'cavitation') {
      const offset = reducedMotion ? 5 : Math.sin(t * 16) * 5.5;
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = '#7fd4ec';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - 12 + offset, footY - 50, 24, 38);
      ctx.strokeRect(cx - 12 - offset, footY - 50, 24, 38);
    } else if (strainKey === 'dry_firing') {
      const pulse = reducedMotion ? 0.75 : 0.65 + Math.sin(t * 8) * 0.25;
      const gx = cx + facingDir * 24;
      const gy = footY - 34;
      ctx.globalAlpha = pulse * 0.36;
      ctx.fillStyle = '#ff6b2b';
      ctx.beginPath();
      ctx.arc(gx, gy, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = pulse * 0.85;
      ctx.fillStyle = '#fff0b4';
      ctx.beginPath();
      ctx.arc(gx, gy, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    } else if (strainKey === 'galling') {
      ctx.strokeStyle = '#d9534f';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx - 16, footY - 40);
      ctx.lineTo(cx + 16, footY - 26);
      ctx.moveTo(cx - 16, footY - 26);
      ctx.lineTo(cx + 16, footY - 40);
      ctx.stroke();
    } else if (strainKey === 'creep') {
      ctx.strokeStyle = '#e6b800';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 18, footY - 34);
      ctx.quadraticCurveTo(cx, footY - 23, cx + 18, footY - 34);
      ctx.stroke();
    }

    // Small compact strain badge under feet
    ctx.fillStyle = 'rgba(15, 18, 22, 0.82)';
    ctx.fillRect(cx - 32, footY + 9, 64, 13);
    ctx.fillStyle = '#ffe5a3';
    ctx.font = '700 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    const badgeLabel =
      STRAIN_BADGE_LABELS[strainKey] || strainKey.replace('_', '-').toUpperCase();
    ctx.fillText(badgeLabel, cx, footY + 18.5);

    ctx.restore();
  }

  /**
   * Draws crisp, zero-friction Arbitrated Autopilot glass targeting overlay.
   */
  function drawArbitrationOverlay(ctx, width, height, t, reducedMotion) {
    ctx.save();
    ctx.strokeStyle = 'rgba(127, 212, 236, 0.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, width - 16, height - 16);

    // Symmetrical hairline scan bar (gentle sweep, <= 1 cycle/2.5s, static under reduced motion)
    if (!reducedMotion) {
      const scanX = ((t * 140) % (width - 24)) + 12;
      ctx.strokeStyle = 'rgba(127, 212, 236, 0.32)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(scanX, 10);
      ctx.lineTo(scanX, height - 10);
      ctx.stroke();
    }

    // Top-right crisp glass telemetry stamp
    const badgeW = 248;
    const badgeX = width - badgeW - 14;
    ctx.fillStyle = 'rgba(237, 243, 247, 0.92)';
    ctx.fillRect(badgeX, 14, badgeW, 22);
    ctx.strokeStyle = '#7fd4ec';
    ctx.lineWidth = 1;
    ctx.strokeRect(badgeX + 0.5, 14.5, badgeW - 1, 21);

    ctx.fillStyle = '#1b2c38';
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText('Ъ ARBITRATION ACTIVE // 0.00% AUTOPILOT', width - 22, 29);
    ctx.restore();
  }

  /**
   * Pure single-frame render entry point (callable from rAF or headless test).
   */
  function renderSceneFrame(ctx, width, height, stateSnapshot, visualState) {
    if (!ctx || width <= 0 || height <= 0) {
      return;
    }

    const s = stateSnapshot || {};
    const runState = s.runState || {};
    const metaState = s.metaState || {};
    const combatState = s.combatState || {};
    const presentation = s.presentation || {};
    const activeSquad = Array.isArray(runState.activeSquad) ? runState.activeSquad : [];
    const isAutopilot = combatState.mode === 'ARBITRATED_AUTOPILOT';
    const isShowroom = metaState.hqStatus === 'SHOWROOM_CLONE';

    const threshold = Number(metaState.hqAssimilationThreshold) || 5;
    const meter = Number(metaState.hqAssimilationMeter) || 0;
    const assimilationRatio = clamp(meter / threshold, 0, 1);

    const activeStrain =
      visualState.previewStrain ||
      (presentation.lastCallout && presentation.lastCallout.strainKey) ||
      null;

    const shakeAmp =
      !visualState.reducedMotion &&
      (visualState.hammerImpulse > 0.01 || activeStrain === 'hammering')
        ? (visualState.hammerImpulse * 4 + (activeStrain === 'hammering' ? 1.5 : 0))
        : 0;
    const shakeX = shakeAmp > 0 ? Math.sin(visualState.time * 42) * shakeAmp : 0;

    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.translate(shakeX, 0);

    scratchBackdropState.time = visualState.time;
    scratchBackdropState.scrollOffset = visualState.scrollOffset;
    scratchBackdropState.isShowroom = isShowroom;
    scratchBackdropState.isAutopilot = isAutopilot;
    scratchBackdropState.assimilationRatio = assimilationRatio;
    scratchBackdropState.reducedMotion = visualState.reducedMotion;
    drawBackdrop(ctx, width, height, scratchBackdropState);

    const cleanliness = isShowroom
      ? 1
      : clamp(assimilationRatio * 0.75 + (isAutopilot ? 0.35 : 0), 0, 1);
    const brightBackdrop = cleanliness > 0.55;
    const compactLabel = width < 520;

    const floorY = Math.round(height * 0.52);
    const laneHeight = height - floorY;

    // Subtle 3-band tactical range dividers (LONG · MID · CLOSE || CLOSE · MID · LONG)
    ctx.strokeStyle = brightBackdrop ? 'rgba(44, 66, 81, 0.24)' : 'rgba(212, 198, 168, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const centerLineX = Math.round(width * 0.52) + 0.5;
    ctx.moveTo(centerLineX, floorY);
    ctx.lineTo(centerLineX, height);
    ctx.stroke();

    if (!compactLabel) {
      ctx.fillStyle = brightBackdrop ? 'rgba(44, 66, 81, 0.55)' : 'rgba(212, 198, 168, 0.42)';
      ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('LONG', Math.round(width * 0.235), floorY + 13);
      ctx.fillText('MID', Math.round(width * 0.335), floorY + 13);
      ctx.fillText('CLOSE', Math.round(width * 0.435), floorY + 13);
      ctx.fillText('CLOSE', Math.round(width * 0.63), floorY + 13);
      ctx.fillText('MID', Math.round(width * 0.77), floorY + 13);
      ctx.fillText('LONG', Math.round(width * 0.90), floorY + 13);
    }

    // Draw up to 4 active squad runners on left half of the belt (positioned by live range band + staggered depth)
    const squadCount = Math.min(4, activeSquad.length);
    const speakerId = presentation.lastCallout && presentation.lastCallout.speakerEntityId;
    const tacticalUnitStates =
      runState.campaign &&
      runState.campaign.tacticalEncounter &&
      runState.campaign.tacticalEncounter.unitStates
        ? runState.campaign.tacticalEncounter.unitStates
        : null;

    for (let i = 0; i < squadCount; i += 1) {
      const r = activeSquad[i];
      const pres =
        presentation.runnerPresentations && r.id
          ? presentation.runnerPresentations[r.id]
          : null;
      const footY = Math.round(floorY + laneHeight * SQUAD_LANE_ORDER[i % SQUAD_LANE_ORDER.length]);
      const liveBand =
        (tacticalUnitStates && r.id && tacticalUnitStates[r.id] && tacticalUnitStates[r.id].band) ||
        r.band ||
        null;
      const bandFrac =
        liveBand === 'CLOSE'
          ? 0.42 + (i % 2) * 0.03
          : liveBand === 'MID'
            ? 0.32 + (i % 2) * 0.03
            : liveBand === 'LONG'
              ? 0.22 + (i % 2) * 0.03
              : SQUAD_X_FRACS[i % SQUAD_X_FRACS.length];
      const baseX = Math.round(width * bandFrac);
      const lunge = visualState.lungeImpulse * (i === 0 ? 16 : 6);
      const cx = baseX + lunge;

      const rawLabel = (pres && pres.displayName) || r.name || r.id || 'UNIT';
      scratchUnit.entityId = r.entityId || 'unmended';
      scratchUnit.archetypeId = r.archetypeId || 'mid_firearm';
      scratchUnit.posture = resolvePostureKind(r, r.entityId);
      scratchUnit.shortName = compactLabel
        ? ''
        : (rawLabel.length > 13 ? rawLabel.slice(0, 13) : rawLabel);
      scratchUnit.brightBackdrop = brightBackdrop;

      drawUnitSilhouette(ctx, cx, footY, scratchUnit, 1, visualState.time, visualState.reducedMotion);

      // Show active strain cue on lead/matching speaker unit (or per-slot in preview showcase)
      const unitStrain =
        (visualState.previewStrainsBySlot && visualState.previewStrainsBySlot[i]) ||
        (activeStrain && (i === 0 || speakerId === r.entityId) ? activeStrain : null);

      if (unitStrain) {
        drawStrainEffect(ctx, cx, footY, unitStrain, scratchUnit, 1, visualState.time, visualState.reducedMotion);
      }
    }

    // Draw opposing House / Showroom Clone / Arbiter silhouettes on right half of the belt
    const enemies =
      visualState.previewEnemies ||
      (isShowroom || isAutopilot ? DEFAULT_ARBITER_ENEMIES : DEFAULT_HOUSE_ENEMIES);

    const enemyXFracs = enemies.length <= 2 ? ENEMY_X_FRACS_2 : ENEMY_X_FRACS_3;
    for (let j = 0; j < enemies.length; j += 1) {
      const srcEnemy = enemies[j];
      scratchUnit.entityId = srcEnemy.entityId;
      scratchUnit.archetypeId = srcEnemy.archetypeId;
      scratchUnit.posture = srcEnemy.posture;
      scratchUnit.shortName = compactLabel ? '' : (srcEnemy.shortName || '');
      scratchUnit.brightBackdrop = brightBackdrop;

      const footY = Math.round(floorY + laneHeight * ENEMY_LANE_ORDER[j % ENEMY_LANE_ORDER.length]);
      const eBand = srcEnemy.band || null;
      const eFrac =
        eBand === 'CLOSE'
          ? 0.63 + (j % 2) * 0.03
          : eBand === 'MID'
            ? 0.76 + (j % 2) * 0.03
            : eBand === 'LONG'
              ? 0.89 - (j % 2) * 0.02
              : enemyXFracs[j % enemyXFracs.length];
      const cx = Math.round(width * eFrac);
      drawUnitSilhouette(ctx, cx, footY, scratchUnit, -1, visualState.time + j, visualState.reducedMotion);

      if (isAutopilot) {
        // Crisp cyan autopilot target lock crosshair
        ctx.strokeStyle = 'rgba(24, 96, 126, 0.78)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(cx, footY - 30, 20, 0, Math.PI * 2);
        ctx.moveTo(cx - 26, footY - 30);
        ctx.lineTo(cx + 26, footY - 30);
        ctx.stroke();
      }
    }

    // Site watermark top-left
    const siteLabel =
      (presentation.site && presentation.site.name) ||
      (isShowroom ? 'SHOWROOM CLONE ARCHIVE' : 'INDUSTRIAL BELT BAY');
    ctx.fillStyle = brightBackdrop ? 'rgba(24, 39, 50, 0.9)' : 'rgba(238, 241, 246, 0.86)';
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(siteLabel.toUpperCase(), 14, 24);

    if (isAutopilot) {
      drawArbitrationOverlay(ctx, width, height, visualState.time, visualState.reducedMotion);
    }

    ctx.restore();
  }

  /**
   * Mounts the 2D belt-scrolling canvas renderer to a <canvas> element and
   * subscribes read-only to HudController's store.
   *
   * Zero DOM reads/writes occur inside requestAnimationFrame.
   *
   * @param {object} options
   * @param {HTMLCanvasElement} options.canvas
   * @param {object} options.store - HudController.createHudStore() instance
   * @param {HTMLElement} [options.themeRoot] - Element receiving data-combat-mode / data-hq-status / data-assimilation-stage
   * @param {HTMLButtonElement} [options.pauseButton] - Optional WCAG 2.2.2 Pause/Resume button
   * @returns {object}
   */
  function mountBeltCanvas(options) {
    const opts = options || {};
    const canvas = opts.canvas;
    const store = opts.store;

    if (!canvas || typeof canvas.getContext !== 'function') {
      throw new Error('mountBeltCanvas requires a valid <canvas> element.');
    }
    if (!store || typeof store.getState !== 'function' || typeof store.subscribe !== 'function') {
      throw new Error('mountBeltCanvas requires a HudController store.');
    }

    const ctx = canvas.getContext('2d');
    const themeRoot =
      opts.themeRoot ||
      (typeof document !== 'undefined' ? document.documentElement : null);
    const pauseButton = opts.pauseButton || null;

    let latestSnapshot = store.getState();
    let cssWidth = 640;
    let cssHeight = 240;
    let rafId = null;
    let resizeRafId = null;
    let running = false;
    let pausedByUser = false;
    let destroyed = false;
    let lastTimestamp = 0;
    let framesRendered = 0;
    let fpsWindowStart = 0;
    let fpsWindowFrames = 0;
    let measuredFps = 60;

    const visualState = {
      time: 0,
      scrollOffset: 0,
      lungeImpulse: 0,
      hammerImpulse: 0,
      reducedMotion:
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      previewStrain: null,
      previewStrainsBySlot: null,
      previewEnemies: null,
    };

    // Event-driven theme attribute sync (NEVER called inside requestAnimationFrame)
    function syncThemeAttributes(snapshot) {
      if (!themeRoot || !themeRoot.setAttribute) {
        return;
      }
      const mode = (snapshot.combatState && snapshot.combatState.mode) || 'TURN_BASED';
      const hqStatus = (snapshot.metaState && snapshot.metaState.hqStatus) || 'STANDARD_HQ';
      const stage = computeAssimilationStage(snapshot.metaState);

      if (themeRoot.getAttribute('data-combat-mode') !== mode) {
        themeRoot.setAttribute('data-combat-mode', mode);
      }
      if (themeRoot.getAttribute('data-hq-status') !== hqStatus) {
        themeRoot.setAttribute('data-hq-status', hqStatus);
      }
      if (themeRoot.getAttribute('data-assimilation-stage') !== stage) {
        themeRoot.setAttribute('data-assimilation-stage', stage);
      }
    }

    // Event-driven canvas backing-store resize (NEVER called inside animation stepFrame)
    function resizeCanvas() {
      const rect =
        typeof canvas.getBoundingClientRect === 'function'
          ? canvas.getBoundingClientRect()
          : { width: canvas.width || 640, height: canvas.height || 240 };
      const dpr =
        typeof window !== 'undefined' && window.devicePixelRatio
          ? Math.min(2, window.devicePixelRatio)
          : 1;
      cssWidth = Math.max(240, Math.round(rect.width || 640));
      cssHeight = Math.max(180, Math.round(rect.height || 240));
      const targetW = Math.round(cssWidth * dpr);
      const targetH = Math.round(cssHeight * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderSceneFrame(ctx, cssWidth, cssHeight, latestSnapshot, visualState);
    }

    function stepFrame(timestamp) {
      if (destroyed || !running) {
        rafId = null;
        return;
      }

      if (lastTimestamp === 0) {
        lastTimestamp = timestamp;
        fpsWindowStart = timestamp;
      }
      const dt = clamp((timestamp - lastTimestamp) / 1000, 0, 0.05);
      lastTimestamp = timestamp;

      // Purely visual animation timers (ZERO simulation mutations, ZERO DOM touches)
      visualState.time += dt;
      const isAutopilot =
        latestSnapshot &&
        latestSnapshot.combatState &&
        latestSnapshot.combatState.mode === 'ARBITRATED_AUTOPILOT' &&
        latestSnapshot.combatState.status === 'ACTIVE';

      if (!visualState.reducedMotion) {
        const scrollSpeed = isAutopilot ? 92 : 12;
        visualState.scrollOffset += dt * scrollSpeed;
      }
      visualState.lungeImpulse = Math.max(0, visualState.lungeImpulse - dt * 3.8);
      visualState.hammerImpulse = Math.max(0, visualState.hammerImpulse - dt * 2.6);

      renderSceneFrame(ctx, cssWidth, cssHeight, latestSnapshot, visualState);

      framesRendered += 1;
      fpsWindowFrames += 1;
      const elapsed = timestamp - fpsWindowStart;
      if (elapsed >= 500) {
        measuredFps = Math.round((fpsWindowFrames * 1000) / elapsed);
        fpsWindowStart = timestamp;
        fpsWindowFrames = 0;
      }

      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(stepFrame);
      }
    }

    function start() {
      if (destroyed || running || pausedByUser) {
        return;
      }
      running = true;
      lastTimestamp = 0;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(stepFrame);
      }
    }

    function stop() {
      running = false;
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      rafId = null;
    }

    function onPauseClick() {
      pausedByUser = !pausedByUser;
      if (pausedByUser) {
        stop();
        if (pauseButton) pauseButton.textContent = 'Resume Canvas';
      } else {
        if (pauseButton) pauseButton.textContent = 'Pause Canvas';
        start();
      }
    }

    const unsubscribe = store.subscribe(function (payload) {
      latestSnapshot = payload.state;
      syncThemeAttributes(latestSnapshot);

      // Trigger purely cosmetic impulses on discrete state transitions
      if (payload.changeType === 'TURN_ACTION' || payload.changeType === 'AUTOPILOT_STEP') {
        visualState.lungeImpulse = 1.0;
        visualState.scrollOffset += 28;
      }
      if (
        Array.isArray(payload.events) &&
        payload.events.some(function (e) {
          return e.type === 'GLOBAL_STATUS_TRIGGERED' || e.type === 'ARBITRATION_TRIGGER_UNLOCKED';
        })
      ) {
        visualState.hammerImpulse = 1.0;
      }
      if (!running) {
        renderSceneFrame(ctx, cssWidth, cssHeight, latestSnapshot, visualState);
      }
    });

    const onResize = function () {
      if (typeof requestAnimationFrame !== 'function') {
        resizeCanvas();
        return;
      }
      if (resizeRafId !== null) {
        return;
      }
      resizeRafId = requestAnimationFrame(function () {
        resizeRafId = null;
        if (!destroyed) {
          resizeCanvas();
        }
      });
    };
    const onVisibilityChange = function () {
      if (destroyed) {
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) {
        stop();
      } else if (!pausedByUser) {
        start();
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', onResize);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (pauseButton && typeof pauseButton.addEventListener === 'function') {
      pauseButton.addEventListener('click', onPauseClick);
    }

    syncThemeAttributes(latestSnapshot);
    resizeCanvas();
    if (!(typeof document !== 'undefined' && document.hidden)) {
      start();
    }

    return {
      start: start,
      stop: stop,
      resize: resizeCanvas,
      renderFrame: function () {
        renderSceneFrame(ctx, cssWidth, cssHeight, latestSnapshot, visualState);
      },
      setVisualPreview: function (previewOpts) {
        const p = previewOpts || {};
        visualState.previewStrain = p.strain !== undefined ? p.strain : null;
        visualState.previewStrainsBySlot = p.strainsBySlot || null;
        visualState.previewEnemies = p.enemies || null;
        if (p.snapshot) {
          latestSnapshot = p.snapshot;
          syncThemeAttributes(latestSnapshot);
        }
        renderSceneFrame(ctx, cssWidth, cssHeight, latestSnapshot, visualState);
      },
      getFrameStats: function () {
        return {
          running: running,
          pausedByUser: pausedByUser,
          framesRendered: framesRendered,
          fps: measuredFps,
          width: cssWidth,
          height: cssHeight,
        };
      },
      destroy: function () {
        destroyed = true;
        stop();
        if (resizeRafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(resizeRafId);
          resizeRafId = null;
        }
        unsubscribe();
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('resize', onResize);
        }
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
        if (pauseButton && typeof pauseButton.removeEventListener === 'function') {
          pauseButton.removeEventListener('click', onPauseClick);
        }
      },
    };
  }

  return {
    FACTION_PALETTES: FACTION_PALETTES,
    STRAIN_KEYS: STRAIN_KEYS,
    computeAssimilationStage: computeAssimilationStage,
    renderSceneFrame: renderSceneFrame,
    mountBeltCanvas: mountBeltCanvas,
  };
});
