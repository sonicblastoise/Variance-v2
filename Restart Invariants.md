# RESTART_INVARIANTS.md — Fresh Shell Architecture Rules

- **Stack:** Zero-build static web app (`public/` with ordered `<script>` tags, Firebase Hosting compatible).
- **Pure Math Layer:** XP, level-up ticks, weighted-bucket draws, damage/variance rolls, aggro math, and 25% Unmended bench survival live in pure JS modules under `public/js/systems/` with zero DOM/canvas imports and an explicit seeded RNG parameter.
- **No Magic Numbers:** All coefficients, clamps, `TierMod`, `EntityMod`, LP boundary (`42`), bench share (`0.60`), and Arbitration thresholds live in one `PROGRESSION_CONFIG` object.
- **Combat State Machine:** Strict mode switch: `TURN_BASED` (player input gates actions; decoupled from `requestAnimationFrame` delta time) ↔ `ARBITRATED_AUTOPILOT` (AI drives remaining run deterministically as a success, full payout, increments hidden HQ meter).
- **Ledger Integrity:** Hidden/revealed stance bonuses (`Unmended` ±10% variance/crit/low aggro; `Silas` floor/crit/aggro mult) are derived combat modifiers—never retroactively mutate historical HP/TP/Attribute ledgers.
- **Save Separation:** Store `metaState` (HQ assimilation meter, assimilated enemy templates, mothballed/deprecated stash) separately from `runState` so **Legacy Start** and **Clean Slate** stay clean.