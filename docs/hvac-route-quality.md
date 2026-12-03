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

## Step 3: accessories and priced fixes (approved by the user, 23 November: "Build A and B")

What exists: insulation is automatic and priced on runs of GI + NBR only (25 mm on supply, 19 mm on return). New runs
are bare GI by default (`defaultConstruction`), and so are all the user's saved drawings: none of their ducts is
insulated, and no cost in these documents holds any. (This plan first said insulation was automatic. It was wrong.)
Access doors, sound attenuators and volume dampers are manual inline parts; Auto route places none, and their costs
are in the unit's breakdown. A fire damper's access door is priced with it, but no door is drawn beside it. No unit
carries sound power data (the maker data of the roadmap's phase 3), so no silencer can be justified by a calculation.
The assistant offers "raise the slab" and "lower the ceiling" without a cost.

**A. Slab against ceiling, priced.** Two editable placeholder rates in the settings: raising a roof slab (per m2 of the
rooms under it, per 100 mm) and re-hanging a ceiling (per m2). Each of the assistant's fixes says "about X", and the
recommended one is the cheapest of those that pass their test on the copy. Placeholder rates are said as such; the
structural effect of raising a slab is not priced.

### A as built (24 November)

- **The rates** (`ductSettings`: `econSlabRaisePerM2` 8, `econCeilingPerM2` 20; Properties, Systems, Ducts, under
  Economics: "Raising a slab, per 100 mm" and "Re-hanging a ceiling"). Both are placeholders, in the drawing's
  currency, and change no duct design (`DUCT_NON_DESIGN_SETTINGS`: editing one leaves a preview current). A drawing
  saved before them has their defaults.
- **What is priced** (`putRight/fixCosts.ts`): a slab or roof by the plan area inside its walls (no projection, no
  overhang, not the roof's slope) and how far it goes up; a ceiling by its own area. The ducts are the test run's own
  installed cost. Nothing else has a rate: a fix that adds an outdoor unit, a pump or diffusers says no cost.
- **The card says** "About USD 37,100 in all: ceiling 25,700, ducts 11,400 · placeholder rates" under the fix and
  under the other option, to three figures, and "(structure not priced)" beside a slab or roof. How it is worked out
  is on hover. "placeholder rates" goes once every rate in it is the project's own. A change keeps its quantities and
  the rates are read when shown: an edited rate changes the card at once, and which way it recommends. After Accept
  the list of changes says the same cost.
- **Which is recommended** (`putRight/ceilingWays.ts`): the cheaper to build is tried first. Once both are tried:
  fewer things left open first, then fewer errors, then none with faults before one without, then the cheaper in all.
  Where the cheaper one leaves something open, the card waits for the other before recommending either.
- **One rule the plan did not have:** a ceiling that would come under 2,400 mm (`LOWEST_ROOM_MM`) is not recommended
  over a slab that can go up, whatever it saves; it is the other option, and the card says how high the room would
  be. Building codes ask 2.3 to 2.5 m of an occupied room, so recommending one lower on cost alone is wrong advice:
  the user's open space with its diffusers flush (the hall of 21 November's case) would have been recommended a
  2,100 mm ceiling. 2,400 is practice, not the project's code: it is a constant, to be a setting if the project needs
  another.
- **A defect found and mended:** two units short of void under one slab raised it twice (a probe: 750 mm where 400 mm
  does), and two under one ceiling lowered it twice (to 1,850 mm where 2,200 mm does). A slab, roof or ceiling now
  moves once a round, by what the one shortest of void needs, for all of them (`applyPutRightFixes`).
- **Where lowering is possible and raising is not** (no slab or roof gives that soffit), lowering is now tried: it was
  not offered at all before.
- **Tests:** `fixCosts.test.ts` (areas, rates, text, order, which is tried first, once a round for two units),
  `otherOption.test.ts` (the user's open space as it is, where the slab is recommended and the cheaper ceiling is the
  other option; the same room 1 m higher, where the ceiling is recommended until its rate is edited).

**B. Accessories, each with its reason and cost.**
- Access doors: a door beside each fire damper placed by Auto route (where the fire-damper policy puts one), by the
  planner's own inline rule, so it is drawn and in the bill of materials.
- Silencers: advice only, with its cost (the user's choice, 23 November), since there is no sound data to size one by.
- Insulation: the review's line says what is there and what it costs; where the ducts are bare, that they are, why they
  may want it, and what it would cost. The default construction stays the user's choice.

Checks as for steps 1 and 2: tests failing first, the golden master unchanged (the prices the app shows are kept out
of its fingerprint where they need to be), the user's drawings, and the app's pictures.

### B as built (25 November)

Each designed unit's card in the Auto route review ("Ducts by unit") has a list, Accessories: what, why, and "about
USD X", with "placeholder rates" until the project's own are in. Amber is advice: nothing of it is in the drawing.

- **Access doors** (`fireDamperDoors.ts`, `fireDamperDoorPlacement.ts`). Beside each fire damper of the runs Auto route
  lays, on the damper's own straight: against its sleeve, else a whole piece of duct away (300 mm and more), no more
  than 600 mm off (`FIRE_DAMPER_DOOR_REACH_MM`: an arm's reach, practice), the unit's side of the wall first.
  - A spot is taken only where the run stays as sound: no more of any issue of its plan or of its supports, and no new
    piece of duct too short to make. A piece that would be left too short goes into the door's section (a door item's
    `lengthMm`, new; moved by hand, the door takes its own length again).
  - Where no such spot is, no door is drawn: the card says "to set by hand" and the schedule lists and prices it, as
    before. (Seen in the app: 230 and 120 mm of duct beside a damper in a 200 x 200 duct, whose door needs 250.)
  - **Once, not twice:** a door drawn beside its damper is priced and listed as the duct's accessory, and no longer
    with the damper. This holds for doors set by hand too (they were counted twice).
  - Only where the project's fire-damper policy puts dampers in. None of the user's saved drawings has one ("none"),
    so nothing changes in them.
- **Silencers** (`ductAccessories.ts`): said where the rooms are quiet, with the pressure and the cost, and never
  placed. Quiet is the criteria's RC 35 or less for any unit, and RC 40 (open-plan office, corridor) for a packaged
  unit or an air handler: practice. 900 mm, else 600, in the main before its first branch; "None fits" where no
  straight there is free. Its pressure is a coefficient's estimate (`FITTING_LOSS_COEFFICIENTS`), compared with what
  the fan has left. No criteria set: nothing said.
- **Insulation:** what the ducts carry, by service; where they are bare, why they may want it and what it would take
  (not in the unit's cost), and where to set it (Properties, Systems, Ducts, "New runs").
- **Kept out of the golden master's fingerprint:** `accessories`, like `routeFaults`.
- **Tests:** `fireDamperDoors.test.ts` (which door serves which damper, once in the price and the list, where it goes
  and where it does not), `ductAccessories.test.ts` (end to end through Auto route, and each line's words). Each of 23
  faults put in on purpose, one at a time, is noticed by one of them.
- **In the app:** a damper in a partition (the door drawn, in plan and in 3D; and the case with no room for one), and
  the user's hall of 22 November: "Insulation, supply: none ... 246 m2 ... about USD 4,430" beside installed USD
  10,167, and a silencer of 900 mm in its 950 x 400 main at about 39 Pa of the 327 Pa its fan has left, about USD 773.

## Step 4: nearby diffusers share a branch (the user, 2 December 2026)

**Asked:** the user's room of 1 December (one MHI FDUM140, 9 supply diffusers in staggered rows, 31.2 x 21.3 m) came
out as a straight trunk with a take-off for every diffuser: 9 branches of 5–12 m, 86 m of rigid duct. "Is it the
optimum?", then: "if there are diffusers somewhat near and if common duct can served for atleast two maintianing
possible flexible duct for each diffuer or minimum duct part from those branch duct is managable. please revise the auto
route engine". Plan: `plans/duct-layout-shared-branches.md`.

**Why it came out so:** the exact tree router takes 8 terminals; with 9 it routes in groups, rows across the collar's
axis, and the staggered rows put one diffuser left and one right of the trunk in every group, so no branch can serve a
column. Its 3 x 16 repair rounds found no tree. The whole-layout search (step 2), which lays exactly what was asked, ran
only above 16 terminals (this record's own "Where" said above the exact limit). So the cheapest clean plain trunk won.

**What changed:**
- **Every service of two or more terminals has its whole layout searched** (wherever a constant-friction basis sizes it),
  judged by the same rule. It takes seconds, and it always has its turn: the tree router and the zoned designs stop a
  tenth of the unit's time (30 s at most) before its limit, and where sizing what they found takes the rest, the search
  has 20 s of its own, as the tidy pass has (the room at 60 s a unit kept its plain trunk without it: the first of a
  rectangular unit's two designs has 65 % of the time); a third of the time per unit where that is less, so a project
  that asks for a quick answer still runs out of time and put-right offers more (found by the suite: at 1 s a unit
  the search laid the rooftop room in its 20 s). A diffuser hangs on a branch by its own flexible runout
  (a spin-in collar and damper, flex within the project's limit), by a short rigid stub and flex, or at the branch's
  end; how many branches and who shares which are chosen by the programme. Price decides between sharing and not.
- **Rectangular throughout, as the tree router hangs them** (`routerTakeOffs`, for a service of 16 or fewer, where the
  search stands in for the router's tree): with the project's square-to-round branch ends (the default), no round side
  collar on a rectangular branch: each diffuser on a short rigid stub (a shoe, its square-to-round, then flex) or at a
  branch's end; with end-cap branch ends, each on a round side collar of a capped branch, no square-to-round. Found by
  the suite (`ductSystemShape.test.ts`): the search had put spin-in collars on the rectangular branches of a system
  rectangular throughout. A large service's search keeps its ways as it had them (the halls, approved so).
- **Never dearer where today's search lays well:** for a service of up to 16 terminals, a searched layout stands in
  for an offered route only where it costs less over its life, whatever that route's faults (`standInRule`'s
  `cheaperOnly`). Found by the golden master: in the two-unit office, insulated, a split trunk with one runout 10 mm
  over the flex limit (1.51 m) was replaced by a faultless layout at a quarter more (2,154 → 2,668). A large service's
  faulty route may still be replaced dearer, as approved for the halls.
- **The fan, judged on the whole design:** where the return is still to be laid, a searched supply may draw no more
  than today's. One refused for that alone (free of faults, cheaper over its life) is kept beside today's, and the whole
  design, both services against the unit's fan, chooses (`StandIn.withoutFan`, `pickAutoDuctDesigns`).
- **Take-offs checked as they will be built** (`LayoutModel.hookFits`): the search assumed one typical branch width, so
  in rectangular every main across the collar failed when built (a Ø300 spin-in needs a branch 350 high; on the only
  section that took it the runout bent at 255–295 mm, under its 302). Each flexible stub is now checked by the builder's
  own rule (`SizingModel.stubRunoutFits`) from the section its stretch will have, each rigid stub for its take-off and
  its straight; where a branch's own sections refuse one, the branch as tall as its take-offs need is tried too (a
  spin-in's neck and 50 mm, a rigid stub's own height: the cheapest section from there up), and the cheaper kept. The
  straight before a branch's end holds the fitting down to the neck from the section that reaches it (a taller one's is
  longer, and its reducer dearer) and, where no reducer fits there, from the stretch before's.
- **Found by the saved drawings, put right before it was committed:** the taller branch was first made as tall as the
  main (600 × 600 for a 2,124 m³/h branch in the 18 November RTU hall). So priced, it lost to short rigid stubs, which
  could not be built (the builder sizes them flatter, and the fitting down to the neck had no straight). Both builds of
  the main across the collar failed at the same diffuser, and the hall fell back to its zoned design: 34,841 → 42,641,
  23 → 80 faults. Room 2 of 18 November lost its supply's search the same way.
- **A plain trunk kept because nothing better was built says so** (`DU_AUTO_PLAIN_TRUNK`, in the unit's notes).

**The room** (as the app runs it, the drawing's own time a unit; asked rectangular throughout, it is laid with a
rectangular main and round branches, before and after, as its note says): the unit 9,525 → 8,516 (−11 %), its one
fault gone; supply rigid duct 86 → 45 m (flex 7.3 → 9.1 m), a main across the unit with 6 branches, every diffuser on
its own runout; 45 Pa of the fan's 100; 220 s (was 249 s). With 600 s a unit, rectangular throughout, the supply alone
came out 7,435 → 4,839 (−35 %).

**The golden master** (12 cases; ducts' life-cycle cost a unit, before → after): ducted-3x3, mixed-3x3-c6 and
mixed-2x3-c4 1,948 → 1,700 a unit (−13 %), ducted-1x11 5,358 → 5,170, building-as-drawn DU-3 1,681 → 1,544,
building-put-right DU-2 −13 % and DU-3 −2 %, its insulated twin DU-3 −2 %; no unit dearer, no fault more; the
cassettes and the 5 + 5 unit unchanged; mixed-2x3-c4-insulated changes only by the plain-trunk note. Before the
`cheaperOnly` rule, two insulated units came out a quarter dearer (above). The router's take-off rule changed none of
the twelve. Recorded again for the eight that change.

**The saved drawings** (22, as the app runs them; first cost a unit, before → after): the room 9,525 → 8,516;
building-as-drawn DU-1 and the close-out hall 3,781 → 3,492, DU-3 1,750 → 1,577; building-put-right DU-3 2,046 →
1,985, its faults 16 → 12 (since the router's take-offs, the same layout at the same price is laid with a rectangular
main and round branches, as its note says: it had been called rectangular throughout with round side collars on its
rectangular branches); room 2 of 18 November 18,439 → 18,380. Three within 1 %: the RTU hall 34,841 → 35,180,
the same main across the collar (the search builds its two best and keeps the cheaper, and a build lands within some
5 % of its model: the base's own two came out 36,789 and 34,841), TJM 12,629 → 12,655 with a fault fewer, and the
hall of 22 November 14,763 → 14,774. The rest unchanged, no fault more anywhere; all 22: 344,000 → 342,495.
Before the taller branch was put right (above), the RTU hall came out 42,641 and room 2 19,735.

**What the pipes do with it** (not changed here, said to the user): the refrigerant router lays its pairs round the
ducts proposed before it, and in 2 of the 12 cases it took another way round the new ducts: building-put-right 165 →
170 m, bends 66 → 116, risers 18 → 32 (cost index 259 → 323); mixed-2x3-c4 99.5 → 85.0 m, bends 62 → 87, risers 16 → 25
(185 → 203). In building-put-right-insulated it came out a little better, elsewhere the same. The duct choice does not
weigh the pipes; a joint check would route the pairs round both duct sets and keep the cheaper whole.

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
