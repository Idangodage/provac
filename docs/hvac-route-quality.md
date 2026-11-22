# Route quality: honest results, a whole-layout search, accessories and priced fixes

The user asked on 22 November 2026, over their routed hall of 30 diffusers: "do you think that this is the best route
considering technical aspects, all the possible accessories and cost effective/minimum sheet usage". It was not.

Their hall, rebuilt from the screenshot (`__fixtures__/usersHall.ts`) and routed by the engine as they saw it:

| | Auto route | A whole-layout search (prototype) |
|---|---|---|
| First cost (placeholder rates) | 14,476 | 10,547 |
| Sheet | 280 m² | 200 m² |
| Fan pressure | 143 Pa | 98 Pa |
| Elbows | 29 | 3 |
| The design checks' findings | 22, shown as folded notes | 0 |
| Sections off the friction rate | 9, said nowhere | 0 |

Both were judged by the app's own sizing, checker and prices (study: D:/claude-perf/route-study). The prototype was
tried on this one hall and is not proven to be the best possible.

The plan, approved by the user on 22 November ("yes", to all three):

1. **Honest results:** no "Ready" while faults or broken sizing rules remain.
2. **A whole-layout search:** used only where it beats today's route with no faults, tried on every saved hall. It is
   written in TypeScript and runs in the route's worker. The Python prototype stays as an independent benchmark.
3. **Accessories and priced fixes:** insulation, silencer, access doors, and raising the slab against lowering the
   ceiling compared by cost.

## Step 1: Ready only without faults

**What a fault is** (`routeFaultAudit.ts`, worked out in the run's worker):
- Whatever the drawing's own design checks would newly flag (error or warning) once the run is applied. It is the same
  composition the canvas shows (`checks/drawingDesignChecks.ts`, `duct/ductDesignChecks.ts`). So a duct the search
  kept "where nothing else fits" (`withZonedTolerances`, `withUnavoidableDoublingBack`) is a fault, and so is a turn
  it counted as designed (`withDesignedTurns`): the drawing flags both.
- What only the run knows, where the drawing's checks don't say that rule already: no straight for a neck's step, a
  duct deeper than its void, a main squeezed by the void, the fan's pressure short, airflows that don't add up.
- An outdoor unit of the wrong size for the system whose lines the run lays, though it stood there before.

Not faults: what the search did, data a maker has not given, how a piece is fabricated (`NOTES`).

**A new design check on the drawing** (`duct/ductRuleBreaks.ts`, 1 to 5 ms on the saved drawings): each system sized
by constant friction keeps its rule on its first run, and every section is judged by it. It also says a neck too fast
and a duct winding round. Saved drawings that break their rule now show it among their design checks. It matches the
sizer's own report (hall 9 and 9, second room 40 and 40, none on the eight others). It reads the limits the system
was designed by: the unit's criteria, else its rooms', else the project's (`unitCriteria.ts`).

**What the user sees:**
- "Routed, with 31 faults" where it said "Ready": one row a rule, with its count and what puts it right.
- Each fault marked on the plan. A hovered row shows its own, and a listed fault takes the plan to it.
- "Apply with 31 faults" (still the user's choice). The toast says it, and the design checks then show the same.
- The toolbar's chip and each unit's badge count them.
- The assistant's badge is green only for "everything routes, no faults", else "everything routes, but N faults left".

**Found while checking it, each with a test that failed first:**
- The new neck check read the project's limit only. With a unit's or a room's own criteria it flagged a neck within
  its limit, and a neck over it was no longer flagged after Apply.
- In IP, a figure with thousands separators was read by its last group, since 25 October (896facf): "9,006 m³/h"
  showed as 4 CFM, "3,550 mm" as 21.7 in. It is fixed in `units/hvacUnits.ts`, so every message that writes them.
- An outdoor unit of the wrong size, there before the run, was not a fault of the route laid on it.
- An opened row did not keep its marks on the plan without the pointer (touch, keyboard).

**Tests:** `routeFaults.test.ts` (the hall's 20, 2 and 9 before and after Apply; a fault-free route still Ready; the
outdoor unit's size), `duct/ductRuleBreaks.test.ts` (criteria both ways), `autoRouteReviewModel.test.ts`,
`units/hvacUnits.test.ts` (separators).

**App:** `route-faults.mjs` (`CASE=hall` 12 checks, `CASE=clean` 4). `route-assistant.mjs` expects the honest words
(seven cases, 56 checks).

## Step 2: the whole layout searched at once (the design, written before its code)

**Why today's loses:** it decides one thing after another by rules: the main in the nearest clear street
(`planLayout`), zones of four packed greedily (`zonesOfSide`), each take-off at its zone's median, the exact router
only inside a zone.

**The layouts searched:** a main with straight branches square to it, each diffuser on one branch by a short stub
(flexible all the way), a short rigid branch, or at the branch's end.
- The main on the collar's axis, or stepped to any clear parallel line.
- The main across the collar (a split off a straight from it), its branches along the axis.

**The search (Bellman's dynamic programming, no cap on the number of branches):**
- A state is how many diffusers each side has hung so far and where along the main that is. The main's cost between
  two take-offs is linear in their distance, so one sweep with running minima solves it. The work is about
  (one side) x (other side) x (positions) x (diffusers).
- The best of that family is found exactly on the model and its 50 to 100 mm lattice. Branches take diffusers next to
  each other along the main (they never cross). It is not a proof over every conceivable tree.
- Prices, friction and limits are the app's own (`SizingModel`, the project's basis). A runout counts only where the
  planner's own rules pass it (`flexOk`, `flexClear`, `runoutStaysOut`), and a path only where it neither meets an
  obstacle nor doubles back (`awayAndBack`).

**What is offered:**
- The best few different layouts go through what every design goes through: `optimiseService`, constant friction,
  `verifyRuns`, then the drawing's own checks.
- One replaces today's only with no layout fault, and either a lower life-cycle cost or today's having faults. So it
  can cost more than a faulty route. Faults of what was placed (necks too fast, a diffuser far from its unit) are no
  layout's and don't decide.
- Otherwise, and where the time runs out, today's answer stands exactly.

**Where:** services with more diffusers than the exact tree router takes. Smaller ones keep their exact search.

**Files:** new `duct/optimizer/layoutSearch.ts` (the search, pure) and `duct/optimizer/layoutChoice.ts` (its designs
verified and judged); `duct/ductAutoLayout.ts` calls them after the zoned designs, and nothing else changes.

**Trade-offs:** large rooms will look different from before. A few seconds more on those rooms. The return is laid
round the supply's new place. The golden master is recorded again only for the cases that change, each said why.

**Tests:** the search against brute force on small layouts. The hall: no fault, and no dearer than the prototype by
more than 2 %. Every saved drawing: never more faults. Cancel and the time allowed still hold. The Python prototype
(D:/claude-perf/route-study) stays the independent benchmark.

## Still open

- On the user's saved drawings every large room has faults: doubling back, fed from behind, hanger positions, necks.
  Saying so is step 1. Fewer of them is step 2.
- The hanger rule finds no seat on many short branches, even in a system of three diffusers. Whether the rule is
  stricter than SMACNA S4.1 (a branch's intersection may be held by the main's hanger) is not judged here.
- A single indoor unit on a larger outdoor unit needs reducers at its connection. Auto route neither makes nor counts
  them (they show as faults).
- The run-only rules (neck step, void depth, trunk squeezed, fan pressure, airflow sum) are said before Apply only.
