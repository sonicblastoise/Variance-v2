# PROGRESSION_MATH.md — Single Numeric Source of Truth

## Shared XP Formula (1–99)
- **Lv 1–42 (2 LP/lvl):** `round(0.5 * L^3 + 8 * L^2 + 60 * L)`
- **Lv 43–99 (1 LP/lvl):** `round(1.2 * L^3 + 12 * L^2 + 80 * L)`

## Encounter XP Reward Formula
`XP = round(BaseEnemyXP * DeltaMod(EnemyLv - RunnerLv) * TierMod(T_quest) * AuditMod)`
- **BaseEnemyXP** (fraction of `XP_to_Next(EnemyLv)`): Standard `0.08`, Elite `0.16`, Floor Boss `0.40`, Run Boss `0.85`.
- **DeltaMod** (clamped `0.10–1.75`): `+6↑: 1.75` | `+3..+5: 1.35` | `-1..+2: 1.00` | `-2..-4: 0.65` | `-5..-7: 0.30` | `-8↓: 0.10`.
- **TierMod:** T1 `1.00` | T2 `1.10` | T3 `1.20` | T4 `1.35` | T5+ `1.50`.
- **Bench Share:** Inactive roster earns `0.60` of post-multiplier XP.

## Entity Modifiers (Applied to Base Class Growth)
- **Unmended:** `1.15x HP/lv`, `1.00x TP/2lv`, lowest `INT` cap. Allocation: `5 fixed origin + 2 manual pts` per 3-level tick.
- **Chan:** `1.00x HP/lv`, `0.75x TP/2lv`, `+AGI` bucket bias.
- **Lian-Ti:** `1.10x HP/lv`, `1.00x TP/2lv`, `+STR/+DEF`, `-AGI/-DEX` bucket bias.
- **Tark:** `0.85x HP/lv`, `1.00x TP/2lv`, `+INT/+DEX`, `-DEF/-HP` bucket bias.
- **Silas:** `0.90x HP/lv`, `1.20x TP/2lv`, `+DEX/+INT`, `-HP/-STR` bucket bias.

## Weighted Bucket Rules (Auto-Allocated House Agents, 7 pts / 3-level tick)
- `5 guaranteed` role points + `2 weighted-bucket draws` (no duplicate stat in the same tick; double a stat's weight after 2 consecutive misses).
- Base Lv 1 Attributes sum to `45` per archetype; HP rolls carry `±10%` variance.

### Archetype Baseline (`STR / DEF / AGI / DEX / INT`)
| Archetype | Base HP / +Lv | Base TP / +2Lv | Lv 1 Base | Guaranteed (Sum 5) | Bucket Weights (2 draws) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Tank / Bruiser** | 135 / +21 | 18 / +4 | `13/13/6/7/6` | `STR+2, DEF+2, DEX+1` | DEF 35 · STR 30 · AGI 15 · DEX 10 · INT 10 |
| **2. Close Agile** | 112 / +16 | 24 / +5 | `10/8/13/9/5` | `STR+1, AGI+2, DEX+2` | AGI 35 · DEX 25 · STR 25 · DEF 10 · INT 5 |
| **3. Mid Firearm** | 105 / +15 | 22 / +4 | `10/8/9/12/6` | `STR+1, DEF+1, AGI+1, DEX+2` | DEX 35 · AGI 25 · STR 20 · DEF 10 · INT 10 |
| **4. Mid Tech / "Magic"** | 92 / +12 | 32 / +6 | `5/6/9/11/14` | `AGI+1, DEX+2, INT+2` | INT 40 · DEX 25 · AGI 20 · DEF 10 · STR 5 |
| **5. Long-Range** | 95 / +13 | 22 / +4 | `8/6/9/14/8` | `STR+1, AGI+1, DEX+2, INT+1` | DEX 40 · INT 20 · AGI 20 · STR 15 · DEF 5 |

## Sample Checkpoints (XP Required for *Next* Level)
| Level (`L → L+1`) | XP to Next | Cumulative XP | Target Encounters | Approx. Runs *(~12 enc.)* | Canon / Build Milestone |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1 → 2** | 69 | 69 | ~1.5 | 0.1 | +HP, +2 LP |
| **2 → 3** | 156 | 225 | ~2 | 0.2 | +HP, +2 LP, +TP |
| **3 → 4** | 266 | 491 | ~2.5 | 0.2 | +HP, +2 LP, **Attr Tick #1** |
| **10 → 11** | 1,900 | 8,318 | ~4.5 | 0.4 | Tier 2 Contract entry |
| **15 → 16** | 4,388 | 24,520 | ~6 | 0.5 | +HP, +2 LP, **Attr Tick #5** |
| **30 → 31** | 22,500 | 212,000 | ~11 | 0.9 | ~1 full run / level |
| **41 → 42** | 50,375 | 614,000 | ~13 | 1.1 | Climax (**Attr #14**) |
| **42 → 43** | 113,448 | 727,448 | ~22 | 1.8 | **LP 2 → 1; Ц wall** |
| **65 → 66** | 385,430 | 6,210,000 | ~36 | 3.0 | +HP, +1 LP |
| **98 → 99** | 1,252,440 | 32,800,000 | ~55+ | 4.5+ | Cap (**Attr #33**) |