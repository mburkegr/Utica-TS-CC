# Utica Deal Model: TypeScript Engine Validation Summary

Date: 2026-09-18
Reference model: `mburkegr/Utica-Model-V7` at commit `92cad9a54028b39e06eafa69acf87ac78db5ecb3` (unmodified)
Golden fixtures: `utica_fixtures/` (harness 1.0.0; primary environment pandas 2.2.3, replicated bit-identically under pandas 3.0.2)
Engine: `ts-engine/engine/*.ts`, 16 modules, no UI dependencies

## 1. Overall result

Every module reconciles to the Python reference within the documented tolerances (`TOLERANCES.md`).
Across the full suite, 426 comparison units were run: 410 passed, and the 16 that report as failed are
the two `flowbackDelay = 0` diagnostic cases (C09a, C09b) at levels L06 and above, where the divergence
is intentional and documented (section 5). No golden-parity unit failed.

| Module | Fixture level | Units | Max abs diff | Max rel diff | Notes |
|---|---|---|---|---|---|
| prepare | L00 | 42/42 | 0 | 0 | acquisition override removed |
| pricing | L03 | 37/37 | 0 | 0 | deck shift also covered by the C11 oil/gas grids |
| ngl | L02 | 46/46 | 0 | 0 | $70 calibration base preserved |
| ownership | L01 | 23/23 | 0 | 0 | |
| well / production | L04 | 23/23 | 0 | 0 | full curve, shut-in identical (286, 328, 1) |
| layers (Dale, carry, scaling) | L05 | 23/23 | 0 | 0 | |
| calendar, legacy parity switch | L06 | 18/18 | 0 | 0 | `calendarMonths = 360` |
| calendar, full life vs C07-FL | L06 | 3/3 | 0 | 0 | |
| promote schedule | L07 | 11/11 | 8.4e-9 | 1.5e-15 | cumulative-sum rounding only |
| promote applied | L08 | 18/18 | 8.4e-9 | 1.5e-15 | |
| promote, full life vs C07-FL | L07/L08 | 4/4 | 8.4e-9 | 1.5e-15 | |
| rollup, legacy parity | L09 | 11/11 | 8.4e-9 | 1.5e-15 | |
| returns (IRR, MOIC, payback, standalone) | L10 | 11/11 | 6.7e-10 | 2.9e-9 | tolerance IRR 1e-8, MOIC 1e-9 |
| rollup / returns, full life vs C07-FL | L09/L10 | 2/2 | 8.4e-9 | 2.5e-9 | |
| sensitivities: bases, axes, isolation | L12 | 6/6 | 0 | 0 | base inputs byte-identical after all runs |
| sensitivities: two-way grids (1,176 cells) | L12 | 30/30 | 6.4e-10 | 9.8e-10 | 13 grids C11, 2 grids C12 |
| sensitivities: scenario matrix (189 points) | L12 | 1/1 | 2.5e-10 | 6.0e-10 | labels corrected to +/- $50/ft |
| reporting: legacy period overlap | L11 | 24/24 | 4.6e-13 | 1.1e-12 | Q4 26..Q4 27 and 2026..2033 |
| reporting: dynamic-period suite | L11 | 50/50 | 9.1e-13 | 1.1e-12 | new behavior, tested separately |
| reporting: EUR / ft | L11 | 23/23 | 6.8e-13 | 1.2e-15 | |
| regression: flowbackDelay = 0 | n/a | 24/24 checks | | | permanent guard |

## 2. Golden parity cases (class G)

| Case | Purpose | Python IRR | Engine IRR (legacy switch) | Status |
|---|---|---|---|---|
| C01 | Baseline single well | 13.0696% | 13.0696% | pass, all levels |
| C02 | File pricing, ethane recovery, distinct switch dates | 15.1907% | 15.1907% | pass |
| C03 | Ownership/scaling variants, dry gas, % severance | 8.6394% | 8.6394% | pass |
| C04 | Economic limit, curve-exhaustion trigger (m286) | 38.6593% | 38.6593% | pass |
| C05 | Slot-level Granite carry, mixed slots | 19.6028% | 19.6028% | pass |
| C06 | Dale + carry, payout reached (ordering rule) | 5.0442% | 5.0442% | pass |
| C07 | Pooled payout group, staggered spuds, late spud | 20.7263% | 20.7263% | pass |
| C08 | Dale never reaches payout; decline-driven limit (m328) | -7.3192% | -7.3192% | pass (no exception path) |
| C09a | Spud before effective, flowbackDelay = 0 | -3.5667% | see section 5 | golden L00..L05 only |
| C10 | Zero curve, IRR failure path | null / MOIC 0.0 | null / MOIC 0.0 | pass |
| C11 | Heterogeneous deal, full sensitivity engine, scenario matrix | 35.6452% | 35.6452% | pass |
| C12 | Deal-level D&C, bid and carry overrides | 19.3574% | 19.3574% | pass |

## 3. Phase 2 reference (class P2)

C07-FL (monkeypatched 600-month Python calendar) is the target for the engine's default full-life
behavior. Engine calculation horizon 2026-10 to 2058-07 (382 months); economic calendar end 2058-07;
fixture rows beyond the horizon verified all-zero. IRR 20.7274% vs Python 20.7274% (diff 3e-17);
MOIC 1.81303 vs 1.81303. Recovered tail cash flow $22,306 across all three slots.

## 4. Intentional divergences from the Python reference (approved)

1. **No 360-month master-calendar cutoff.** Default horizon is the latest slot's full type curve;
   production ends at shut-in or curve month 360; the reported frame ends at the last nonzero month.
   The Python cutoff also removed the final `flowbackDelay` months of every well. `calendarMonths`
   exists only as a parity switch for tests.
2. **Acquisition-cost override removed.** Acquisition is always net acres x $/acre.
3. **`flowbackDelay = 0` handled explicitly.** One aligned row per month; D&C, first-month production
   and acquisition each booked once (regression test `regression_flowback_zero.ts`).
4. **Dale never-payout path returns a normal schedule** (all flags false, null dates), reconciled to
   the pandas 2.2.3 fixture; the pandas 3 exception is not reproduced.
5. **Scenario matrix labels** state the computed +/- $50/ft D&C cases.
6. **Reporting periods are dynamic**: 8 quarters from the quarter containing the model start; annual
   through economic life. Legacy hard-coded columns are reproduced exactly where they overlap.
7. **Payback is full life**; charts accept a display window that is a pure filter.
8. **Explicit labels**: raw (pre-shrink) vs residue (post-shrink) gas; theoretical (pre-recovery) vs
   recovered (post-recovery) NGL volumes; recovered NGL per ft added as a derived audit metric.
9. `nglDiff`, `slot_promote` and alias columns do not exist in the engine.

## 5. Diagnostic cases (class X) and the divergence they document

| Case | Python behavior | Engine behavior | Effect |
|---|---|---|---|
| C09a (flowback 0, spud 2026-07 before effective) | Spud month appears 4 times after the left join and the index-price re-merge; spud-month D&C and first-month production doubled in the rollup | One row; each booked once | Python IRR -3.57% is an artifact; engine +15.71% |
| C09b (flowback 0, spud = effective) | As above, plus acquisition booked twice | Acquisition booked once | Python IRR -6.12% is an artifact; engine +15.44% |

Both cases are golden for L00 through L05 (well-level economics are unaffected) and diagnostic from
L06 onward. They cannot fail the primary parity suite.

## 6. Known Python reference-model bugs (not fixed; reference left unmodified)

1. pandas 3.0.x crash in `build_promote_schedule` when Dale is enabled and no payout group reaches
   its hurdle (empty datetime `Series.map`). `requirements.txt` does not pin pandas.
2. `flowbackDelay = 0` duplicates the spud month (2 x 2 = 4 rows) via `align_to_financial_calendar`
   and the index-price re-merge in `build_all_slot_financials`.
3. Scenario-matrix legend text shows D&C +/- $100/ft while the computation uses +/- $50/ft.
4. The 360-month calendar cutoff truncates the final `flowbackDelay` months of every well.
5. `model.py` lines 1490 and 1492 emit pandas 2.2 downcasting FutureWarnings (behavior changes in pandas 3).
6. Deal Summary "$/Acre Bid" ignores the acquisition override while "Acquisition Cost" honors it
   (moot in the engine; override removed).

## 7. Methodology items preserved and flagged for later review

- MOIC on the deal-level netted monthly series (same-month capex and inflows offset).
- Economic-limit test has no look-ahead: a single negative month shuts the well in permanently, so a
  deck price dip can end a well early in file-pricing mode.
- Type-curve library ends at month 360 with most curves still economic; curve extension is a possible
  Phase 3 with its own methodology decision.
- Promote schedule fields merge onto any slot sharing a payout-group name (validation deferred).

## 8. How to re-run

```
cd ts-engine && npm install && npx tsc && npx tsx tests/run_all.ts
```
`FIXTURE_ROOT` (default `/mnt/user-data/outputs/utica_fixtures`) points the tests at the fixture set.

## 9. Price decks: the validation deck is frozen (added 2026-10-07)

The price deck is an *input* to the engine, not part of it, so refreshing prices must not be able to
change what reconciliation proves. There are two decks:

| File | Read by | Changes when |
|---|---|---|
| `data/validation_price_deck.json` | the reconciliation suite (`tests/adapters.ts`, `reconcile_pricing`, `reconcile_well`) | never, unless the Python golden fixtures are regenerated |
| `data/price_file_library.json` | the app (`ui/main.tsx`, bundled into `dist/index.html`) | every price refresh |

The validation deck is the deck the Python golden fixtures in `fixtures/utica_fixtures.zip` were
generated from: the L03 price series in each case is that deck run through the Python reference. Point
the suite at any other deck and every file-pricing comparison fails for a reason that has nothing to do
with the engine. `tests/price_deck.test.ts` pins its sha256 and asserts the three reconciliation modules
still read it, so the split cannot be undone by accident.

Refreshing prices is therefore a data change with no bearing on section 1's result. It touches
`data/source/price_deck.csv` (the tracked rows), the generated `data/price_file_library.json`, and
`dist/index.html`. If the Python fixtures are ever regenerated from a newer workbook, replace the
validation deck and the pinned hash in the same commit.

**Type curves, frozen the same way (added 2026-12-01).** The type-curve library is also an input. When
the live library was replaced by the December 2026 workbook (36 curves, numbered to the GIS Type Curve
Areas, replacing 67), the previous library became `data/validation_type_curve_library.json`, the library
the golden fixtures were generated from:

| File | Read by | Changes when |
|---|---|---|
| `data/validation_type_curve_library.json` | the reconciliation suite (`tests/adapters.ts`, `reconcile_well`) | never, unless the Python golden fixtures are regenerated |
| `data/type_curve_library.json` | the app (`ui/main.tsx`), built from `data/source/type_curves.csv` | every type-curve refresh |

`tests/type_curve_library.test.ts` pins the frozen file's sha256 and asserts the split, as the price-deck
test does. The app's "Load validation case C11" button was removed at the same time: its curves are not in
the live library, and validation lives in this suite.


## 10. Cost carry: an owner-approved second carry structure (added 2026-12-01)

The owner approved adding a cost carry beside the original carry, with the
original kept and clearly labelled. Each slot now has a carry type:

- **WI given up (earning / farmout)**, the original and the Python reference's
  method. D&C is paid at our full post-Dale WI; from production month 1 our WI
  is reduced by the carry %. This is unchanged, and a slot with no carry type
  (saved drafts, every Python fixture) uses it, so C05, C06 and C12 still
  reconcile exactly with no new divergence.
- **Cost carry** (new; the default for new slots). Our WI stays at net acres /
  unit acres x % unitized for the life of the deal, so revenue, LOE and taxes
  are unchanged. We also pay the carry % of the seller's D&C share, where the
  seller's WI is its retained net acres / unit acres x % unitized. That D&C is a
  separate line (`slotSellerCarryCapex`, "D&C Seller Carry Paid by Us" in the
  monthly CSV) and is not scaled by the Dale back-in.

Terms are the standard ones only: a straight, non-recoupable carry on D&C for
every well in the slot, with no cap. Dale is untouched: its initial interest,
first-well carry and back-in work as before.

Worked check (`tests/carry_cost.test.ts`, the owner's example): 640-acre unit,
we buy 80 of the seller's 160 net acres. Our WI is 12.5%, the seller keeps
12.5%. A 100% carry gives a 25% D&C share (D&C dollars 2.0x uncarried); a 50%
carry gives 18.75% (1.5x). Revenue, LOE, taxes and net volumes match the
uncarried run exactly.

The deal-level carry override (used by the Carry vs. D&C sensitivity) keeps
each slot's carry type; on a cost-carry slot it moves the result only when
seller net acres are entered.

## 11. Sensitivity additions (2026-12-02)

Two additions to `engine/sensitivities.ts`. Neither changes a formula, and the
reference behaviour the Python fixtures check is untouched:
`reconcile_sensitivities` still passes every case.

- **NRI vs. $/Acre Bid** (`nri_main`), listed after % Unitized. Columns run
  from the deal's net-acre-weighted lease NRI -5% to +5% in 1% steps, 11
  columns (NRI points; -10% to +10% in 2.5% steps until 2026-12-21, owner
  request),
  each adding the same change to every slot's own NRI (held to 0-100%), the
  same delta rule as TC risk and NGL yield. No Python counterpart.
- **Carry vs. D&C on its own.** The table can carry its own structure
  (`SensitivityToggles.carrySensType`, `carrySensSellerMultiple`). When set,
  every slot uses that carry type, and for a cost carry a slot with no seller
  net acres assumes the seller keeps that multiple of the slot's net acres.
  Without it (the default for engine callers, and what the fixtures run) each
  slot keeps its own carry type, as before. The app sets it (cost carry,
  1.00x by default) because new slots default to cost carry with no seller
  acres, which left the table flat at every carry level.
  `tests/sensitivity_nri_carry.test.ts` reproduces the flat table and checks
  that a table cell equals the same carry entered on the deal by hand.
- **Each slot's own carry type (`carrySensType: "own"`, the app's default
  from 2026-12-15, owner request).** A single structure for every slot made
  the table disagree with Run Model on a deal mixing cost and WI-given-up
  carries (the owner's 28% vs 23%). "own" applies the table's carry the way
  Run Model applies the deal's: only to slots with carry on, each at its own
  carry type (every slot, if none has carry on, so a new deal's table is not
  flat); slots with carry off are not carried; a cost slot with no seller net
  acres uses the multiple. It sets each slot's carry directly rather than the
  deal-level override, which would switch carry on for every slot. The carry
  value tables follow: each carried slot's own stream (seller-carry D&C or
  operating cash flow), summed by month. `tests/carry_value.test.ts`: on a
  deal of one cost slot, one WI-given-up slot and one with carry off, the
  table at 30% gives Run Model's IRR at $1/acre exactly (24.87%; WI given up
  on every slot gives 19.69%); the value stream x 20% is what a real 20% run
  costs month by month; and it is the two carried slots' streams added.
  Carrying every slot, or ignoring slot types, or valuing the carry-off slot,
  each fails a check.

## 12. Carry value per net acre (added 2026-12-03)

`engine/carryValue.ts` reports what a carry is worth as a $/acre bid at chosen
discount rates, and the carry worth a given $/acre. It reads existing engine
runs and changes no result: IRR, MOIC and every reconciled figure are untouched.

The owner chose the value by structure, following the Pinon Sundown workbook:
- **WI given up:** PV of the operating cash flow (revenue less severance/ad
  valorem and LOE, no capex) on the WI the carried party gets from first
  production, the workbook's "PV Offer". Computed as carry % x the operating
  profit of the same deal with no carry.
- **Cost carry:** PV of the D&C we pay on the seller's share.

Both are linear in the carry %. `tests/carry_value.test.ts` proves it against
full runs rather than assuming it: a real 20% WI-given-up run loses exactly 20%
of the uncarried operating profit each month, and a real 20% cost carry carries
exactly 20% of the 100% D&C. Discounting matches Excel XNPV (days / 365 from the
effective date, first-of-month dates). `tests/ui_carry_value.test.tsx` rebuilds a
one-well PV25 by hand and matches the table. Per-acre figures divide by the
included slots' total net acres, as the workbook does. With a Dale back-in on,
the carried party's share is taken from the no-carry deal, so it ignores any
shift in payout timing the carry itself would cause.

## 13. Gas and NGL cost method: split fees (added 2026-12-14)

The owner approved a second way to charge gas and NGL costs, following the
"Gas & NGL production and expense flow" chart. It is a deal-level setting,
`gasCostMethod`:
- **`split_fees`** (new deals): the gas diff is basis to Henry Hub and hits
  price only, on NRI residue gas. Upstream G&P and gas LOE are charged per
  wellhead (pre-shrink) Mcf, gas transportation per residue Mcf, and NGL T&F
  (the `nglOpex` field) per recovered NGL barrel (raw gas x recovered GPM / 42,
  where recovered GPM sums content x recovery over the components). All are
  8/8ths in `engine/well.ts` and borne at WI by the ownership layers, like
  every LOE item, and all count toward the economic limit.
- **`combined_diff`**, or no method (the original): the gas diff includes
  GP&T, gas opex is per residue Mcf, NGL opex per theoretical NGL barrel, and
  the two fee fields are not used. The golden fixtures carry no method, so the
  reconciliation runs this path and no reconciled figure moves.

An archived deal saved before the split loads with `combined_diff`, because
its gas diff already includes GP&T: loading it with today's fee defaults would
count G&P and transport twice (in the test case, IRR 35.6% falls to 14.7%).
A working draft without the method also runs `combined_diff`.

`tests/gas_cost_method.test.ts` runs the chart's own example through the full
deal model (10% WI, 8% NRI, 100,000 Mcf, 20% shrink, 3.0 GPM recovered) and
matches its revenue ($33,554.29), WI expenses ($22,385.71) and operating cash
flow ($11,168.57) to the cent, then checks each fee's volume basis and that
the original method ignores the new fields. `tests/ui_gas_cost_method.test.tsx`
covers new and archived deals, the Costs & Taxes switch and a page run.

## 14. PDP valuation (added 2026-12-14)

`engine/pdp.ts` values producing wells from uploaded monthly gross volumes, at
the owner's request. It is new code beside the reconciled engine: it changes no
existing function and no reconciled result, and there is no Python reference for
it. It reuses the engine's own pricing (deck or flat, flat-start months, the
parallel price shift), the deal's default NGL profile (shrink, GPM yield, NGL as
% of WTI) and its severance and ad valorem, so a PDP well is priced and taxed as
a development slot is. Gas and NGL costs are always split fees (section 13),
on the same volumes as a split-fee slot in `engine/well.ts`, whatever gas cost
method the deal uses (see the 2026-12-15 notes below). Revenue and taxes are at
the well's NRI, LOE and fees at its WI, no capex. Months before the effective date are dropped; each well stops at its
first month of negative net operating cash flow (the engine's economic limit);
discounting is the XNPV convention of section 12.

`tests/pdp.test.ts` proves the consistency rather than assuming it: a PDP well
fed a slot's own type-curve volumes, at 100% WI and the slot's NRI and costs,
reproduces the engine's single-well operating cash flow and shut-in month for
every default-profile slot of every golden case, on split fees with G&P and
transport on every slot (about 3e-14). Planting a wrong gas severance basis in
`pdp.ts` makes the first fail by 58%; charging transport on wellhead gas makes
the second fail. The chart's example as a PDP well (10% WI, 8% NRI) matches it
to the cent. The test also works one month by hand and checks WI/NRI scaling,
history, the limit, discounting, price shifts, the PV grid and IRR at a price.

**PDP always on split fees (2026-12-15, owner request).** PDP ignores the
deal's gas cost method and always charges split fees: G&P and gas LOE on
wellhead gas, transport on residue gas, NGL T&F on recovered barrels, the gas
diff as basis only. (An earlier change the same day had moved only the NGL fee
to recovered barrels on the combined diff; this supersedes it.) Development
slots are unchanged and still follow the deal's method. The cross-check
therefore runs the engine's slot on split fees and PDP twice, on that deal and
on the same deal switched to the combined diff: both reproduce the engine's
operating cash flow (max relative difference about 3e-14) and shut-in month.
The chart example and the hand NGL-fee check ($3,428.57 on 5,714.29
recovered bbl) also hold with the deal on the combined diff. Letting PDP follow
the deal's method again fails all three.

