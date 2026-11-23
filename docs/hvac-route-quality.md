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

### As built, and where it differs from that design

**How exact it is:** both dynamic programmes are exact for what they are given (proven against every possibility
counted out, `layoutProgramme.test.ts`). What they are given is pruned: up to 11 mains a height, two heights, a 100 mm
lattice, a few ways for each diffuser on a branch. So a layout is the best of those, never "the best possible".

**It learns from what it builds**, as the tree router's feasibility rounds do. The model can't foresee all the builder
does (final widths, fittings' room, neighbouring runouts), so the cheapest is built first. Where a fault is found at
a diffuser, that main is solved again without that place and takes its turn at its new price. The limit is 12 builds a
service, 8 of one kind of main. Once one may stand in, only those that could still come out cheaper are built. Each is
planned, checked and priced once, after its final sizing (`uncheckedSizes`).

**Doubling back that no layout avoids is no layout's fault** (`forcedDoublingBack`). A side-discharge packaged unit's
connection leaves its collar, runs back to its drop and turns back under the unit (850 mm on the second room of
18 November). Every path starts with it, and a path's most-away only grows as it goes on. So where the connection
alone goes over the drawing's 600 mm, whichever side the spigot is turned to, every layout has that fault. The
drawing's checks still show it, and the review still counts it.

**Inside the room** (`layoutBounds.ts`): found in the app's picture on 22 November, after every number had passed. A
wall stops a duct only up to its top, and the second room's walls are 2,700 high under ducts at 2,905. Today's route
ran 900 mm outside the building there, the first searched layout 646 mm, and no check said so. So:
- every searched duct, fitting and runout stays inside the one room that holds the service's terminals and entry;
- a layout as built that leaves it has a fault, and so has today's, for the choice;
- a service that spans rooms, or has walls and no room round it, isn't searched. It keeps today's route.

**The fan:** a layout stands in only within what the fan has left. Where the return is still to be laid on the same
fan, it may draw no more than today's.

**One design instead of two:** rectangular throughout is not also designed as a rectangular main with round branches
where the search laid every service of it. What that comparison guards against (branches winding round to their
spigots) the search doesn't make, and winding is a fault it refuses.

**The same answer, sooner:** the duct clash check (`findDuctClashes`) asks whether two pieces meet before whether their
contact is allowed.

**The progress bar** is told where a unit's second design will most likely not be made (`widenWorkRange`), and a piece
that skipped it teaches no pace.

**Files:** the design's two, with `duct/optimizer/layoutProgramme.ts` and `duct/optimizer/layoutBounds.ts`. Changed besides: `duct/ductAutoLayout.ts`,
`duct/optimizer/ductOptimizer.ts`, `duct/ductVolumes.ts`, `duct/ductAutoRoute.ts` (the layout's name in the review),
`autoRouteWork.ts`, and the check catalogue.

### Measured

The seven saved drawings with a service over 16 terminals (the only ones the search can change), ducts only, each
through Auto route as it was at 700346c and as built. Costs are at the placeholder rates; times are one run each.

| Drawing | Faults | First cost | Sheet | Fan | Time |
|---|---|---|---|---|---|
| The hall of 22 November | 31 → 0 | 14,476 → 10,167 | 280 → 198 m² | 143 → 92 Pa | 12 → 14 s |
| Second room of 18 November | 120 → 46 | 16,185 → 13,200 | 288 → 236 m² | 234 → 146 Pa | 131 → 82 s |
| TJM room | 56, as before | as before | as before | as before | 89 → 87 s |
| Open Space | 54, as before | as before | as before | as before | 67 → 63 s |
| RTU-50 | 54, as before | as before | as before | as before | 67 → 62 s |
| IntelliPak hall | blocked, as before | as before | not laid | as before | 39 → 34 s |
| Third room (void too shallow) | blocked, as before | not laid | not laid | not laid | 0.6 s |

No fault code went up in any of them. The second room's 46 left are 38 necks over their limit (what was placed) and
the 8 doublings back its connection forces. Outside the building: that room's 8 runs by up to 900 mm → none; none in
the other six, before or after.

The zoned designs' test hall of 24 diffusers was "verified clean" and broke the drawing's own checks 39 times. The
search lays it with none, for 3,386 in place of 6,280 and 53 m² of sheet in place of 97.

The progress bar, replayed over those runs but the third room's 0.6 seconds (points off the true share of the time,
averaged over the six, in the last measurement): 20.4 → 20.5 at worst, 8.8 → 8.9 on average, so as near as before. The
hall's is much nearer (worst 18 → 10). The IntelliPak hall's is further off, by 4 and by 9 points in two measurements:
the faster clash check moved its time between the stages the bar knows.

The golden master's nine answers are unchanged, so it was not recorded again.

**Tests:** `duct/optimizer/layoutProgramme.test.ts` (against every possibility counted out), `layoutChoice.test.ts`
(what may stand in, and forced doubling back), `layoutSearch.test.ts` (the hall; the time running out while searching
and while building), `layoutBounds.test.ts` (the room limit), `zonedDesign.test.ts` (the hall of 24, with the search
and without, and inside low walls: 485 mm outside before the limit), `routeFaults.test.ts` (the faulty route kept by
finding no layout), `autoRouteWork.test.ts` (the widened part).

## Step 2b: fewer faults where none is possible (the user, 23 November)

In TJM, Open Space and RTU-50 no layout reaches every diffuser without doubling back: diffusers stand behind the unit.
The rule "no fault" left today's route there. Asked, the user chose "Allow fewer faults": a searched layout stands in
for today's where it has fewer faults in all, none of a kind more, no error, and costs less over its life, with the
extra search time kept to a few seconds.

- **The search** (`allowDoublingBack`): only where the first search finds no layout and today's has faults. A
  diffuser that doubles back is allowed, weighing more than any layout costs, so the fewest of them come first and the
  cheapest of those. It is kept small by count: the deepest height only, the axis main and one main across the
  collar, branches of 8 at most, 5 ways a diffuser. It reuses what the first search worked out (`worked`).
- **The rule** (`standInRule`): returns the faults of a layout that may stand in, or null. A layout free of faults is
  judged as before, and always wins over one with faults.
- **What is built**: 2 builds at most where doubling back was searched, and 2 more once one with fewer faults is
  found. (The first search's layouts are still built as before, until one has no fault: cutting those short too, as
  first written, gave the second room one fault more than step 2 had, which the room's census showed.) Its doublings
  back are warnings (`withToleratedDoublingBack`), as today's large services' are.
- **Said:** the review names the layout as before, and the unit's card says "Not free of faults: 11, where the route it
  replaces had 32" (`DU_AUTO_LAYOUT_FEWER`). The drawing's checks show each fault, as for any route.
- **Not in a rectangular design's second pass** (round branches, `searchFewerFaults: false`): that is weighed only
  where the first is no good.

Measured on the saved drawings, ducts only, 700346c against this (placeholder rates): TJM 56 faults -> 35, 11,756 ->
8,763, sheet 219 -> 165 m2; RTU-50 54 -> 21, 32,000 -> 25,457, sheet 644 -> 512 m2; Open Space 54, as before. No other
room changes. Their extra search and builds take about 2, 9 and 7 seconds (the runs are 1-2 minutes). No duct is
outside the building.

**Tests:** `layoutChoice.test.ts` (fewer in all, none of a kind more, cheaper, no error; none where today's has no
fault), `perimeterRoom.test.ts` (the TJM room: the zoned mains that turn with the search finding nothing, and the whole
layout with fewer faults in its place, no clash, no error).

## Still open

- **Open Space keeps today's route.** Its search's layouts with fewer faults all had one fault of a kind today's has
  none of (a runout bent tight), so by the rule none may stand in.
- **The engine's other layouts may leave the building** where its walls end below the ducts (a duct in the void passes
  over a wall, an outside wall too), and no design check says so. Only the searched layouts are kept inside.
- The review's advice for a doubling back that a connection forces ("move the diffuser, or let its duct come from the
  side it faces") cannot mend it: only the unit's place or way round can.
- The search lays one service after the other, the supply first. "Never more faults" holds for each service by the
  rule; for a whole unit it is measured on the saved drawings, not proven.
- A searched layout resized in the Auto duct card can grow a sliver of straight on an all-flexible stub again
  (`withStubsAtCollars` runs in the search only). The other layouts do so already.
- The hanger rule finds no seat on many short branches, even in a system of three diffusers. Whether the rule is
  stricter than SMACNA S4.1 (a branch's intersection may be held by the main's hanger) is not judged here.
- A single indoor unit on a larger outdoor unit needs reducers at its connection. Auto route neither makes nor counts
  them (they show as faults).
- The run-only rules (neck step, void depth, trunk squeezed, fan pressure, airflow sum) are said before Apply only.
