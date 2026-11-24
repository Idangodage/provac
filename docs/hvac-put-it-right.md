# Put it right: one button after a failed Auto route

**Request (20 November 2026):** "after fail the auto run there should be a button and when click on that single button
you should make all the implementations and adjustment according to the rendering ducts pipes and all the things. in
there there may be move to adjust the diffuser locations, ac indoor locations, and possible adjustments."

The user chose to see the result first: the button leaves the usual Auto route preview, and **Apply** keeps everything
as one undo step. **Discard** puts the drawing back as it was.

## What it does

When an Auto route leaves something undone, "Put it right" appears in the review panel's top card, and as a chip
beside the status chips when the panel is closed. Undone means any of these:
- a duct unit without a layout
- a unit off the refrigerant
- a drain that cannot be laid
- terminals with no unit to serve them
- a check that blocks Apply

One click works in rounds:

1. **Read what was left undone** from the run just made (no run again first): `putRight/putRightProblems.ts`.
2. **Change the drawing as the run's own advice says**, every fix at once, in this order (`putRight/putRightFixes.ts`).
   Only the units with something wrong are changed. A unit that is laid keeps its advice for another day: adding
   diffusers to a unit that was already laid could break it, as the first try on the user's building showed.
   - **Raise the slab or roof** where the void is too shallow. It goes as far as the deepest main needs, and as much
     again as the terminals rise when they are seated flush in the ceiling (`soffitWithSeatedTerminals`,
     `raiseSoffitCommand`).
   - **Seat units and terminals** that hang off their place in the ceiling (`seatUnitsCommand`).
   - **Give far terminals to nearer units** (`planReassignToNearestUnits`).
   - **Turn units** whose terminals are behind their collars (`planDuctedUnitTurns` with `turnHandTurned`, then
     `unitTurnUpdates`). A unit turned by hand turns too, because the user asked for this. The turn is marked
     `orientationSetBy: 'auto-route'`, so later runs may turn it again.
   - **Add the terminals** each service needs for its unit's airflow, in rows ahead of the collar (`proposeTerminals`).
   - **Return through the ceiling** where no ducted return is laid but the supply is (`ceilingReturnChange`).
   - **Fit a condensate pump** where a pump would lift a drain that is short of fall.
3. **Lay everything again** with the options of the last run (`runAutoRouteRound`). The progress bar follows the run,
   and its words say which round it is.
4. **Keep the round if it lays more.** Fewer things undone wins, then fewer blocking problems, then more laid
   (`scoreImproves`).
   - If the whole round lays no more, it keeps the changes of the units it put right. It never keeps a change for a
     unit the round left worse.
   - It takes back the rest (`restoreDrawing`), makes only those changes again (`applyPutRightFixes` with `only`), and
     lays the drawing once more.
   - A fix is never tried twice. Each round is written to the outcome's `log`.
5. **Repeat** while there is advice left to follow. It stops at 4 rounds, or after 5 minutes. Advice can cascade: once
   the slab is up, a seated diffuser can ask for more, so a later round may raise it again.

Every change goes into the drawing as it is made, without an undo step of its own. At the end, the changes kept become
one undo step named "Put it right", and the last round's run becomes the preview. Apply adds its services to that same
step (`foldNextApplyInto`, `amendLastHistoryEntry`). Discard undoes the step and drops it, so Redo does not bring it
back. Cancel during the run puts the drawing back exactly as it was at the click, with the run it had.

**What it never touches:**
- locked items
- units with ducts, pipes or drains of their own (a turn would leave them behind)
- outdoor units, walls and rooms (walls still rise with a raised slab, as the panel's own button does)

**What it says:**
- **Review panel:** "Put it right: N changes", with one row per change. Each row says what changed and why, and
  hovering it lights the element up on the plan. If something is still not laid, the panel lists it and says why it
  stopped.
- **Plan:** a turned or moved element shows its old outline, dashed, with the way it went. Added terminals are ringed.
  Each change carries a short tag ("turned 180°", "new", "roof slab → 3550 mm", "pump fitted").

## Phase 1: today's fixes chained

**Proof:**
- **User's open space (19 Nov), void 150 mm deep.** In about 24 s in vitest it raises the roof slab to 3550 mm and
  seats the 36 diffusers. The room is laid with all 36 reached, Apply works, and one undo puts the slab, walls and
  units back.
- **User's top hall FDU224** (turned away by hand, with 2 + 2 terminals for 4,320 m³/h). It is turned 180° and gets
  6 diffusers and 5 grilles. It is laid with all 11 reached, in one round.
- **User's building as drawn (23 Oct)**, in the app from their saved scene. As drawn, one unit was left without a
  layout: DU-2, with too much air through SAD-5's neck. One click took 75 s:
  - 2 diffusers and 2 grilles added to DU-2, which then has 3 × Ø300 of each
  - all 3 duct units laid, all 7 units on the refrigerant, all 7 drained
  - Apply, then one Undo, gives the drawing as loaded; so does Discard
  - app driver: 12 of 12
- **The same building from the test fixture** (FDU224 turned away): laid in full in vitest.

**Not done:** "raise walls to the soffit" (a design-check fix) is left out. Low walls never stop a run: services pass
over them, and the check only asks for sleeves.

**Tests:**
- `putRight/putRight.test.ts`:
  - what a run left undone, and the score
  - the hall: one click, Apply as one undo step, Discard, Cancel
- `putRight/putRight.scenes.test.ts`, only with `PUT_RIGHT_SCENES=1`:
  - the open space
  - the building as drawn
- App driver: `D:\claude-tmp-vrf-check\put-right.mjs` (`CASE=room3` or `CASE=building`).

## Phase 2: moving diffusers

When the run's own advice is used up, a unit still without ducts gets its terminals moved
(`putRight/putRightMoves.ts`, `moveTerminalsForDucts`).

**Which terminals.** In this order:
- **The terminals the run names.** The duct engine now says which terminals each failed service could not reach, and
  why (`AutoRouteDuctUnit.diagnosis`, from `ductUnitDiagnosis`):
  - behind the collar
  - out of every runout's reach
  - under its main
  - too much air for its neck (a move does not help this one, so it is left alone)

  These come from `explainNoLayout` (`terminals`) and the zoned designs (`culprits`, the zone that failed last). A design
  with errors gives the points where its checks failed instead. The terminal nearest the most of those points is moved
  first, then the next one.
- **Terminals that break the placement rules where they stand.** Where the run names none ("No buildable layout",
  rectangular throughout), the suspects are terminals closer than 1.5 m ahead of the collar, behind it, or crowding a
  wall, a body or each other.

**Where to.** Places on the ceiling's 300 mm module, at most 1.5 m away (`TERMINAL_MOVE_LIMIT_MM`). The rules come from
the new `duct/terminalPlacement.ts`; the terminal proposal in `ductUnitAdvice.ts` uses the same rules:
- in the room
- 800 mm from walls
- 900 mm from the unit
- 300 mm from other bodies
- one face plus 300 mm from the service's other terminals
- at least 1.5 m ahead of the collar

They are ranked in this order:
1. out of the straight run ahead of the collar, where a main leaves it (at least 900 mm across its axis; further across
   than it was, where it lay under its main)
2. clear of the other service
3. the room's air most even (ASHRAE's ADPI; a place that turns an even room draughty is never taken)
4. the nearest

**How a place is chosen.** Each place is tried in the background worker first (`runAutoRouteTrial`): the unit's ducts
are designed alone in a scene of their own, with the other units' proposed ducts in it. The k-th best place of every
suspect is tried at once, best first, up to 3 tries per set. The first place that lays the unit goes into the drawing
through the move model, as a hand move, so anything attached follows. The full round then checks the whole drawing.

**Fallback.** If no single move does it, the failing service's terminals are laid out again: the same number of them,
in rows ahead of the collar, each taking the nearest place left (`relayTerminals`, which reuses the proposal's rows and
the air judged with no extra terminals). This is one change, and it is tried first like the moves.

**The golden master never sees the diagnosis.** `diagnosis` is volatile in its fingerprint, as `timings` is, so normal
runs compare exactly as before (9/9).

**Proof:**
- An FDUM140 with 3 diffusers in a row 4 m ahead, and a fourth 300 mm in front of the collar:
  - **Round branches:** the best design runs through the fourth diffuser.
  - **Rectangular throughout:** there is no design at all.
  - In both, one click moves only that diffuser (1.5 m, out of the collar's path) and the unit is laid.
- In the app, inside the user's own room, with the default rectangular shape:
  - "Moved SAD-5 1500 mm north-west (DU-1)", laid in 47 s
  - Apply then one Undo gives the drawing as loaded; so does Discard
  - `put-right.mjs` `CASE=office`: 11/11
- Before the rule-breaking suspects were added, the same app case fell back to the re-lay ("Laid DU-1's 4 diffusers out
  again in rows ahead of its collar") and was laid that way too.

**Tests:** `putRight/putRightMoves.test.ts`:
- both shapes
- one undo
- the re-lay keeps every rule

## Phase 3: moving indoor units

When moving terminals does not do it, a unit still left without a service (its ducts, its refrigerant or its drain)
is moved, and turned if that helps, within its room (`putRight/putRightUnitMoves.ts`, `moveUnitsForServices`).

**What it never moves:**
- a locked unit
- a rooftop or packaged unit (its curb and roof opening go with it)
- a unit with ducts, pipes or drains of its own (they would be left behind)

**Where it may stand** (the new `move/unitPlacement.ts`):
- Every place on a 300 mm grid within 3 m (`UNIT_MOVE_LIMIT_MM`), at each quarter turn.
- Its footprint, as turned, stays inside its room, 600 mm clear of the walls (service space).
- Each collar that carries ducts has its 1.5 m straight inside the room. A collar with no terminals needs none; the
  first try moved a supply-only unit 1.2 m to give an unused return collar its straight.
- Its body stays 300 mm clear of every body in its height band: units, terminals, ducts, walls.

**How the places are ranked:**
- **Its ducts failing:**
  1. the fewest of its terminals out of a duct's reach (behind their collar, under 1.5 m ahead of it, or crowding its
     body); a place that leaves more of them out than now is no place
  2. the most room round its body
  3. the nearest (a quarter turn weighs as 600 mm, a half turn as 450 mm)
- **Its pipes or drain failing:**
  1. the most room round its body (300 mm steps, up to 1.2 m)
  2. the nearest

**How a place is chosen:**
- **Ducts:** the best 4 places are tried with its ducts alone (`runAutoRouteTrial`).
- **Pipes or drains:** the best 2 are tried with the whole drawing (`runAutoRouteWholeTrial`). A place is taken only if
  the unit has nothing left undone there and the drawing as a whole lays more.
- The unit goes into the drawing where the first try lays it. A turn is marked as Auto route's.

**The refrigerant now says why each unit it left out was left out:** `AutoRouteNetworkResult.diagnosis`, the reason its
branch-kit positions failed most often. Like the duct diagnosis, the golden master's fingerprint does not see it: 9/9.

**Tests:** `putRight/putRightUnitMoves.test.ts`. The unit is hard against a wall, its collar 400 mm from it and facing
it, its diffusers behind it:
- it takes the nearest place a designer would: 300 mm south, turned 180°, its body 600 mm clear of the walls
- locked units and units with a drain of their own are left alone

**One change at a time.** When a round of several changes lays no more as a whole, and no unit came out better, each
change is tried alone (`FIX_KINDS`; moves are tried before they are made anyway). Two changes for one unit can undo
each other: on the IntelliPak hall, the roof raised for the supply main spoilt the return through the ceiling.

**What it cannot give** (`missingEquipment`):
- Refrigerant left undone in a drawing with no outdoor unit.
- Drains left undone in a drawing with no floor gully or drain point.

The button says so ("the drawing has no outdoor unit for the refrigerant: add one, then route again"), and spends no
tries moving units for it.

## Phase 4: the user's drawings

Each of the user's saved drawings (`D:/claude-perf/scenes`) went through the app's own Auto route: every service, the
toolbar's default shape (rectangular throughout). Where something was left undone, Put it right ran
(`putRight/putRight.drawings.test.ts`, only with `PUT_RIGHT_DRAWING=<name>`; results in
`D:/claude-perf/put-right-drawings.txt`). Times are vitest's, about three times the app's.

| Drawing | As drawn | Put it right |
|---|---|---|
| Building as drawn (23 Oct) | DU-2 without ducts (too much air through SAD-5's neck) | 2 diffusers and 2 grilles added to DU-2; everything laid (1 round, 156 s) |
| IntelliPak hall (18 Nov) | DU-1 without ducts (no branch reaches RG6; no crossover fits under the roof) | Round 1: raise + return through the ceiling, no better. Round 2: the raise alone, no better. Round 3: the return through the ceiling alone, laid (205 s) |
| Open space, room 3 (19 Nov, fixture) | Void 150 mm deep | Roof slab raised to 3550 mm, 36 diffusers seated, laid (Phase 1) |
| Two-unit office (16 Nov) | Both units off the refrigerant | Nothing to change: the drawing has no outdoor unit (33 s) |
| Two rooms (10 Nov), hall (17 Nov) | A drain left undone | Nothing to change: no floor gully or drain point (at once) |
| TJM room, second room, Open Space 1, RTU-50 hall | Everything laid | Not offered |

**In the app (`put-right.mjs`):**
- room 3 10/10
- building 12/12
- office 11/11 (Phase 2)

## The screen when a run fails (21 November 2026)

**Request:** "see this is not still user friendly. it is messy and many texts and user will distract with the
solution". The screenshot was a 63 × 34 m hall: DU-1 with 56 diffusers, no layout, and Put it right found nothing.

**What was wrong:**
- The plan had 56 dashed air-system tethers. They show when the unit, or one of its diffusers, is selected (the last
  diffuser placed). They hid the drawing.
- The panel said "No viable duct layout for 1 unit. Resolve duct issues…" three times (the Put it right card, Needs
  attention, the footer). The real reason was folded under "Duct layout constraint".

**What it is now:**
- **One card** (`putRight/ProblemsCard.tsx`) replaces the yellow headline, Needs attention's copies and the Put it right
  card when something is not laid:
  - "1 unit not laid out", or "2 things to put right"
  - one row per problem: its label and why in a few plain words (`putRight/plainReasons.ts`); hover lights it up, and a
    click takes the plan there
  - **Put it right**, and **Apply what is laid**
  - Details, closed
- **Where Put it right could not**, the card says "Couldn't fix it automatically", and each row adds what to do: "Add
  an outdoor unit, then route again", "Move the unit nearer the middle of its diffusers, or split them between two
  units".
- **After a fix:** the green "Ready" card, and the changes as one line each, each reason folded.
- **Shorter elsewhere:**
  - The footer keeps only its buttons.
  - The outdoor unit's capacity is one line: "FDC280KXZE1: 220 % of its capacity (allowed 50–130 %)", with the whole
    sentence on hover.
  - The totals and the far-diffusers box do not show while something is not laid (Put it right reassigns far
    diffusers itself).
- **The plan, while a review is open:**
  - The air systems show only their tags (`airSystemMarkup` `quiet`): no tethers, no rings.
  - Each unit not laid, and each diffuser its run names, has an amber ring (`putRight/ProblemPlanMarks.tsx`).

**Measured in the app** (`D:\claude-tmp-vrf-check\calm-screen.mjs`), counting the words the review shows before Details:

| Drawing | Words | Arrows during the review | Amber marks |
|---|---|---|---|
| Two-unit office | 53 (problems) / 63 (could not fix) | 0 (6 before the run) | 2 |
| Building as drawn | 67 (problem) / 108 (ready, with its totals) | 0 | 3 |

The old screen showed about 150 words.

**Tests:**
- `putRight/plainReasons.test.ts`: each cause's reason and what to do, the marks, each problem once
- `duct/ductAirSystems.test.ts`: tags only while a review is open

## Ceiling space too shallow (21 November 2026)

**Request:** the user's hall (74.8 × 43.7 m, DU-1 on the roof, 52 diffusers; ceiling 2,600 mm, slab underside 2,900 mm).
Auto route said "DU-1 · no duct route found for its 52 diffusers. Move the unit nearer its diffusers, or split them
between two units", and Put it right found nothing. The Building panel said "Units fit 0/52: SAD-1 needs 460 mm above the
ceiling face; the void has 300 mm here". With more ceiling space the ducts were laid. The user's brief: find the real
cause in the code, say why with the numbers, name what is affected, offer fixes within the engineering limits, change
nothing without approval, keep everything else as it was.

**Root cause.** Nothing reached the drawing to render: the engine returned no layout. It was a validation failure, not
a rendering one. Three holes, each reproduced on a copy of the hall (the IntelliPak hall with a 300 mm void) and on a
ducted room:
1. **Rooftop and packaged units.**
   - The connection code found "0 mm between the soffit and the terminals" and returned a bare failure
     (`duct/packagedDuctConnection.ts`; split air handlers the same, `duct/airHandlerDuctConnection.ts`).
   - The layout filed it as a missing collar (`DU_AUTO_NO_PORT`), so no void measurement was made and no "raise the
     soffit" advice.
   - The card fell back to its generic reason and wrong advice, and Put it right had nothing to act on.
2. **No duct fits at all (under 100 mm of duct height).**
   - The early void stop needed one duct that fits: `SizingModel.trunkOverCap` returns null when none does, and always
     for round systems.
   - So the search ran and blamed something else. A 200 mm void left 21 mm, and the run said "too much air through each
     terminal for their necks".
3. **Terminals and units the void cannot take.**
   - Auto route never checked them itself. The Building panel's check was only copied into "Installation checks"
     (52 identical lines, folded).
   - Where the ducts fitted but a box or the unit reached into the slab, the run showed a green "Ready".

**What changed:**
- **One ceiling-space check** (`duct/ceilingClearance.ts`, pure):
  - The ducts need the shallowest main within the trunk velocity limit: the flattest the 4 : 1 limit allows, or for a
    round system the smallest round size. Above it, the runouts' bend room (0.6 × the largest neck). Then the
    insulation on both faces and the hangers' gap under the soffit.
  - All of that sits above the ducts' floor: the terminals' spigots and a gap for a rooftop unit or air handler, or the
    collar's bottom for a ducted unit.
  - The terminals need each box plus 25 mm for its hangers (the Building panel's rule).
  - The level the soffit needs is the higher of the two, to the next 50 mm.
- **The engine** (`duct/ductAutoLayout.ts`):
  - The connection's "void takes no duct", a void that takes no duct at all (under the smallest rectangle or round
    size), and a round system whose largest round that fits would run over half as fast again as its limit now each
    stop at once with a `voidShortfall`. That is the rule rectangular systems already had: a single diffuser's branch in
    a shallow void is laid as before.
  - That shortfall carries the soffit and the level needed, the main, what sets the level, the boxes that do not fit
    and the ceiling's face.
  - Rule kept: a main up to 1.5 × its limit is still laid with a warning, so designs that laid before lay the same.
- **New Route defaults** (Ducts):
  - "Gap under the soffit, for hangers" and "Gap over the terminals' spigots", both 50 mm as before (they were
    constants).
  - Settings saved without them get those values (`ductVoidGaps`).
- **The unit's result** carries the shortfall (`AutoRouteDuctUnit.ceiling`). The run's result carries the units and
  terminals the void cannot take (`ceilingFits`, from `building/unitFit.ts`, now with `neededMm` and `availableMm`).
- **The card** (`putRight/plainReasons.ts`, `putRight/ProblemsCard.tsx`) says it in the void's numbers:
  - "DU-1 · ceiling space too shallow"
  - "Has 300 mm · needs 800 mm · 500 mm short"
  - "Its 1050×300 supply main and 36 diffusers (410 mm each)"
  - Two buttons: "Raise the roof slab to …" and "Lower the ceiling to …".
  - Where lowering is not possible, the card says why: below the door or window heads of its rooms, below the lowest
    a ceiling goes (1,800 mm), or the unit hangs above the ceiling so lowering gives its ducts nothing.
  - Each button runs Put it right with that change only (`CEILING_KINDS`): shown first, and Apply keeps it as one undo
    step.
  - Units and terminals the void cannot take where the ducts were laid: one row, "Ceiling space · 2 diffusers don't
    fit · Need up to 410 mm · has 395 mm · 15 mm short", with the same buttons. Apply stays open: the decision is the
    user's.
  - Their "Installation checks" lines are that row now; the full text is in Details.
- **Put it right** (`putRight/putRightFixes.ts`, `putRight/ceilingOptions.ts`):
  - New change kind `lower-ceiling`: `planCeilingMove` plus the ceiling move command, the terminals, units and
    services on it riding.
  - Its own default stays raising the slab or roof.
  - Both work for rooftop units, for "nothing fits" voids and for misfits, since they read the shortfall.
- **The plan** (`putRight/ProblemPlanMarks.tsx`):
  - Amber rings on the unit and on every terminal whose box does not fit.
  - Where everything is laid, an amber glow along the straights a shallow void squeezed: a main faster than its
    limit, also one line under Needs attention.

**Measured** (tests on the user's open space of 19 November, its diffusers flush in the 300 mm void as in the hall):
- The run says it in under 20 s with no search.
- The card shows the numbers above, and rings the unit and the 36 diffusers.
- Lowering the ceiling by the shortfall, as the button does it, gets the room laid.

**Tests:**
- `duct/ceilingClearance.test.ts` (12):
  - mains by airflow (400×150, 1000×250, 2050×550) and the level growing with them
  - the round main (Ø560)
  - the exact boundary (fits at the level needed, 1 mm short below it)
  - the box rule and its 5 mm tolerance
  - insulation counted twice, and the hanger gap setting
  - settings saved without the gaps
  - the engine: enough space laid as before; 99 mm said as "no duct fits there at all"; at 100 mm the deepest duct
    named with its speed; the round stop; an obstacle under the soffit gone round with no false shortfall
  - a return short while the supply fits
- `putRight/ceilingSpace.test.ts` (7):
  - the hall's case end to end, with Put it right lowering the ceiling until the room is laid
  - door heads, the lowest ceiling and a hanging unit stopping the lowering
  - misfits as one problem
  - other failures keeping their own reasons
- `putRight/plainReasons.test.ts`: the squeezed main.
- Golden master and the full suite.

**Limits:**
- A unit is laid whole: if its return cannot fit, its supply is not laid either. Other units are kept ("Apply what is
  laid").
- Ducts that were never laid have no tags, so the card names the unit's main by its size and the terminals it serves.
- No option goes past the limits: the aspect stays within 4 : 1 and the velocities within the Route defaults. A flatter
  or faster main is not offered.
- The ducts are checked against the soffit the router uses (one level). Terminals and units are checked at their own
  place (a pitched roof or beams vary it).
- Lowering a ceiling lowers all of it (every room under that ceiling part). The button's tooltip says what follows.

## Route assistant: every failed run ends in a tested fix (22 November 2026)

**Request:** "since long time i told you to make this app very user friendly way. if there is auto routing failure.
you must detect the issue and you must clearly and shortly show the issues and need to have propose solution as well.
after accept that auto routing should be work. this should be very professional and very modern way". The screenshot
showed the catch-all "DU-1 · no duct route found… move the unit nearer its diffusers": a guess, wrong for a unit
between its diffusers.

**What it is now:**
- **One card** (`putRight/RouteAssistantCard.tsx`), "Auto route can't finish yet · N problems":
  - one row per problem: an icon, the problem in a few words, the unit's tag, its numbers as chips ("Has 300 mm",
    "needs 800 mm", "500 mm short"), a gauge for a ceiling space, and what it affects
  - hover lights the problem on the plan, and a click goes there
- **The fix, tested before it is offered** (`putRight/fixTester.ts`):
  - It starts by itself the moment a run leaves something undone, with a thin bar, the time left and what it is doing.
  - Put it right's rounds run on a copy of the drawing (`tryFixesOnCopy`). Nobody sees the drawing change, and the
    preview stays on screen.
  - It stops when the user edits the drawing or runs anything. A test the drawing has moved on from says so, with
    Route again.
- **Recommended fix:**
  - The changes, said as proposals ("Raise the roof slab to 3,550 mm…").
  - What the test showed: "Tested: everything routes", or "Tested: 1 of 2 fixed" with what is still open.
  - **Accept and route** replays the same commands on the drawing as one undo step (`acceptTestedFixes`). The routes
    laid on the copy become the preview at once, with no second run, because the drawing is now what the copy was.
  - The changes are then listed under "Fix applied". Apply keeps everything; Discard takes it all back.
- **The other option:** where the slab was raised, lowering the ceiling is tested next and offered beside it, or the
  card says why not ("below the door heads at 2,100 mm"). Each says what it costs, and the cheapest that routes
  everything is the recommended one (since 24 November: hvac-route-quality.md, "Step 3").
- **Nothing found:** what the user can do, problem by problem.
- **No catch-all:**
  - Where no plain reason is known, the card says the run's own sentence, shortened, and what it tells the user to do
    (`engineWords`).
  - A collar that already has a duct says so, with Rebuild existing.
  - "Move the unit nearer its diffusers" is never a guess again.
- **Equipment the drawing lacks** (`putRight/equipmentSuggestions.ts`), as fixes tested like any other:
  - **No outdoor unit:** the smallest the library has that takes the indoor units within 130 %, outside the nearest
    outside wall, its back to it with 500 mm behind.
  - **No drain point:** a floor drain against the wall nearest the undrained units.
  - Both are shown on the plan as dashed teal ghosts ("suggested"), and moved units or diffusers as "moves here".
- **The Building panel tells the whole truth** (`building/UnitFitList.tsx`):
  - Terminals missing the void by the same figures are one line ("52 diffusers need 460 mm…").
  - The level the ducts need is said where Auto route measured it ("The ducts need more: DU-1's 2700×700 main needs
    the slab or roof's underside at 3,850 mm").
  - Otherwise the boxes' figure is said to be theirs alone.

**How:**
- `putRight/drawingWorkspace.ts`: the drawing itself, or a copy. A copy changes through the store's own pure functions
  (`hvacElementsAfterCommand`, `buildingAfterCommand`, now used by `commitHvacElementCommand` and
  `commitBuildingCommand` themselves), and keeps its commands for Accept.
- Put it right's fixes and moves take a workspace. Its rounds are one routine (`fixRounds`) for the drawing
  (`putItRight`) and for a copy (`tryFixesOnCopy`).
- `autoRouteController.ts`:
  - runs on a drawing copy (`runAutoRouteOnCopy`, and trials with a copy)
  - quiet runs: their progress goes to a listener, not the bar; the preview and the run count are left alone; any run
    of the user's stops them (`cancelQuietAutoRoute`)
  - signatures to compare the drawing with a copy (`currentAutoRouteSignatures`, `sameAutoRouteSignatures`)

**Tests:**
- `putRight/testedFixes.test.ts`: the hall's case. The drawing stays untouched while the fix is tried; Accept makes
  one undo step and the copy's routes are the preview at once.
- `putRight/equipmentFixes.test.ts`: where an outdoor unit and a drain point go. No outdoor unit: added on the copy,
  the refrigerant laid to it, accepted. No drain point: added, the drain laid.
- `putRight/plainReasons.test.ts`: the run's own words where no plain reason is known; the occupied collar.

## Route assistant, the rest of the plan (22 November 2026)

The first delivery (3ed7043) left parts of the approved plan out. "Have you all implementations": these are the rest.

**Three more fixes, tested on a copy like the others:**
- **More time:** where the time allowed stopped a unit's search before it found a layout.
  - The duct engine now says so. Before, such a failure read as a bare "No buildable layout".
  - The fix allows 300 s a unit, else twice as long, at most 600 s (Route defaults, Time per unit).
  - Discard puts the setting back: settings are not in the drawing's undo steps.
- **Replace that unit's ducts:** where its collar already has a duct while diffusers are left without for it.
  - The engine lists these (`busyCollars`): diffusers assigned to the unit, and those only it could take in their room.
  - Rebuild existing would replace every unit's ducts. The fix takes out that unit's alone, and the run lays them again.
  - A locked duct is never taken out, nor what hangs off it. Runs with no design record, or with an id no design
    gives, are said to be perhaps drawn by hand.
- **Give diffusers to the nearest unit:** where selected diffusers have no unit that may take them. If that unit's
  collar is busy, its ducts are replaced in the same round.

**A fix never costs what there was** (`costsDucts`): a round that replaces ducts or assigns diffusers is taken back,
whatever its score, where such a unit is then not laid or any diffuser loses the duct it had when the rounds began.

**The other option, for every problem that has one** (`otherWay`):
- The ceiling lowered where the slab was raised, else the rounds again without the recommended fix's main change (a
  unit moved instead of a diffuser, for example).
- It has the same time allowed as the recommended fix, and is shown with its own changes and its own test, only where
  it lays as much. Otherwise the card says none was found.
- There is none for missing equipment or for time.

**No catch-all:**
- Where "No buildable layout" gives no reason, the card says what the search found failed most often (its warnings).
- A sentence that says why and then what to do is split into the two.
- Collar connections and drain causes have their own words and what to do.

**Kept as it was:** in a whole-drawing run, diffusers of a room with no unit are no obligation of the run
(`ductAutoRoute.test.ts` holds this rule), so they are not reported as a problem. Select them to have the fix offered.

**Tests:**
- `putRight/everyCause.test.ts`: every cause through the card, the search's own list taken from the engine.
- `putRight/fixesOnCopy.test.ts`: every kind of change on a copy. The drawing is untouched, and Accept's replay gives
  exactly the copy.
- `putRight/testedFixKinds.test.ts`: real routing through Accept, Apply, Undo and Discard for turn and add diffusers,
  move a diffuser, replace ducts, assign, return through the ceiling, pump and more time. Also the guard, and a drawing
  already routed showing no card.
- `putRight/otherOption.test.ts`: the ceiling lowered, and the unit moved, as the other option, each taken.
- `putRight/putRight.scenes.test.ts` (`PUT_RIGHT_SCENES=1`) starts each drawing from an empty store now, and passes 2
  of 2. Run as a whole, it had failed since it was written (the same at d269579 and at 3ed7043): the building was
  routed under room 3's roof slab and ceiling, with that room's duct settings.
- App checks: `route-assistant.mjs` has cases `building`, `room3`, `other` and `busy` beside `hall`, `office`, `clean`.
  All seven pass on this code (56 checks, no page errors). The building and room 3 are also applied and routed again:
  no card.

**What the app checks and an audit of every fix kind found, put right here (each with a test that failed first):**
- **Locks** (`putRight/locks.ts`):
  - A duct's lock is its run's own (`properties.ductRun.locked`). The fix read `properties.locked`, so it would have
    replaced a locked duct.
  - Adding diffusers, the return through the ceiling, reassigning and lowering the ceiling did not look at locks at all.
  - Now a fix never changes or takes out what is locked, and the card says when a collar's duct is locked.
- **Titles say everything a fix changes:** diffusers there that are moved or made larger, what comes down with a
  lowered ceiling, the walls and the unit that follow a raised slab.
- **On the plan before Accept** (`putRight/fixGhosts.ts`): diffusers to add and those to move, as ghosts. Labels that
  would lie on each other are one ("2 suggested · 1 moves here").
- **Ways back:** a run cancelled after ducts were replaced puts the old ducts back. Discard after a later edit says
  the fix stays and how to undo it.
- **The Ducts count** includes a unit left for its busy collar: "0/1", where it showed "0/0" and a full bar.

## Still open

- Rooftop and packaged units are never moved: their curb and roof opening would go with them.
- The two moves try a few places each (3 per diffuser, 4 or 2 per unit). A place further down the ranking may lay a
  unit that the tried ones did not.
- The time allowed (5 minutes) is wall-clock time: on a laptop that sleeps, it runs out across the sleep.
- Rebuild existing, ticked by the user, takes out locked ducts: the engine's rebuild does not read a duct's lock (the
  assistant's own fix does). Nothing in the app's interface sets that lock today; a saved drawing can carry it.
- A whole-drawing run leaves the diffusers of a room with no unit without a word (the rule above).
- Moving far diffusers to a nearer unit and laying diffusers out again in rows are tested on a copy with stand-in
  runs, not with real routing.
- An outdoor unit too small for its indoor units is a design warning, not a routing failure: no fix is offered for it.
- **"Tested: everything routes" and "Ready" do not mean a good or fault-free route** (found 22 November on the user's
  hall of 30 diffusers, rebuilt from a screenshot):
  - the app's checker finds 22 errors there (20 doubling back, 2 fed from behind the inlet); `withZonedTolerances`
    and `withUnavoidableDoublingBack` turn them into warnings, which the review shows only among the folded design notes;
  - 9 sections are held narrower than the project's friction rate (the main: 2.2 Pa/m against 0.8, 10.4 m/s);
  - seen also in the user-drawings check, over a 371 mm void: a unit 'designed' with a 450 mm take-off and 12.2 m/s
    in necks limited to 2.8 m/s, both only warnings (`DU_SIZE_VOID`, `DU_TERMINAL_VELOCITY`; the same at d269579);
  - a route searched as a whole (straight main, four straight branches) passes the same checker with no error at 27 %
    less first cost and 29 % less sheet (study: D:/claude-perf/route-study).
- ~~The default fix for a shallow void raises the slab or roof; its cost is not priced, nor compared with lowering the
  ceiling.~~ Priced and compared since 24 November (hvac-route-quality.md, "Step 3").
