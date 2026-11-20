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

## Phase 1 (this commit): today's fixes chained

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

## Next

- **Phase 2:** move diffusers that no duct reaches.
- **Phase 3:** move units whose position is the cause.
- **Phase 4:** run it on every drawing of the user's.
