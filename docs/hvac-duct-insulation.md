# Duct insulation (nitrile rubber)

The user, 25 November 2026: AC ducts are insulated with nitrile rubber (NBR); one button removes the insulation at once and
leaves the bare duct; a bare duct is insulated by industrial practice. Planned and approved the same day, in five parts:
spacing, default and button, practice, look, check. This file is the record of each as it is built.

## Measured first (25 November)

The saved drawings through Auto route, ducts only: bare (`gi-bare`), insulated (`gi-nbr`) by the engine as it was, and
insulated with part 1 as built (26 November, the final code; the bare ones came out as before on all 14):

| Drawing | Bare | Insulated, the engine before | Insulated, the rule below |
|---|---|---|---|
| The user's hall of 22 November | 0 faults, USD 10,167 | 0 faults, USD 15,474 | 0 faults, USD 14,556 (the bare hall's main, turn by turn) |
| RTU-50 and TJM rooms | 21 and 35 faults | no layout | 23 and 36 faults |
| Three ducted units | 12 faults | no layout | 12 faults |
| The user's building as drawn | 2 of 3 units | 1 of 3 | 2 of 3 |
| Hall with 2 + 2 diffusers (close-out) | 4 faults | no layout | 4 faults |
| Open Space | 54 faults, 76 s | 39 faults, 308 s | 49 faults, 81 s |
| Room 2 | 46 faults, 82 s | 46 faults, 51 s | 46 faults, 111 s |
| Two diffusers, the access-door hall | 0 and 2 faults | the same | the same |
| The office, room 3, the IntelliPak hall | no layout | no layout | no layout, in the bare one's time |

(Placeholder rates. The seconds are one thread under Vitest, not the app's. In the app, the user's hall: "Ready to apply",
no faults, USD 14,556, 246 m² of rubber, the bare hall's main.)

(Measured again in part 5 with each drawing's settings read as the app reads them: see there.)

Three things were wrong with the insulated search: it kept the insulation and the bare duct's whole clearance on top of
it; it took the insulation off the height of a void twice, though what hangs under the duct's bottom takes none; and a run
Auto route laid said no thickness of its own (0: "the project's"), so the runs after it, the bar above the drawing and
the editors read it as bare.

## Part 1: spacing

**The rule** (`ductClearance.ts`): a duct keeps 50 mm off what stands at its level; an insulated one keeps 25 mm of air
outside its insulation. 25 mm of rubber and 25 mm of air are those 50 mm, so 25 mm takes no more room than a bare duct
does, and a thicker sheet only what it is thicker (32 mm: 57; 40 mm: 65).

- **Where a duct may go** (`SizingModel.skinMm`): the routing graph, the tree router, the sizing's corridors, the zoned
  designs and the whole-layout search.
- **What others keep off** (`SizingModel.insulationMm`): a run already laid is as wide and as high as its insulation
  makes it; a level is the sheet's and the insulation over and under it; a runout stays out of its main's insulation; two
  legs of one design keep both insulations and 25 mm.
- **Under the soffit** (`soffitGapMm`): the sheet keeps the hangers' gap (Route defaults, 50 mm), or its insulation and 25 mm
  of air where that is more. (Before: the gap and twice the insulation.) The same in a rooftop unit's drop, an air
  handler's riser, a crossing over another duct, the ceiling card's numbers, and where a section may be deepened.
- **Auto route writes each run's thickness** (25 mm on supply, 19 mm on return by default): it stays what it was laid with.
- **The zones' own ducts** are counted as they are routed, not by their whole bodies: with their bodies Open Space took
  four times the time (fewer faults, but five minutes). Measured on the four big drawings as designed: no two insulated
  runs come closer than 25 mm of air. The plan-only check of a runout past the tree's other legs likewise stays the bare
  one's (with the insulation it cost the TJM room its layout); the design as built is judged by the bodies, insulation
  whole.
- **A fault mended:** the zoned designs' store of the last few services did not tell bare from insulated. A service
  designed bare and then insulated in one session got the first one's designs. (Found by breaking the code on purpose.)
- The editors beside (a collar's new route, a gap bridged, a move, a resize) counted the insulation twice over a duct and
  none under it: its body is now where it is.
- **Not changed:** bare ducts. Every term is zero for them; the golden master is as it was, with three insulated cases
  beside it (`ducted-1x5`, `mixed-2x3-c4` and `building-put-right`, each `-insulated`).
- **Tests:** `ductClearance.test.ts` (the rule and each place it is read), `insulatedRouting.test.ts` (through Auto route:
  a ducted unit's bay that had no layout insulated, and the user's hall with the bare hall's main), the zones' and the
  drops' tests. 23 changes put in on purpose: 21 noticed; the two not (a wider half in the whole-layout search and in the
  sizing's corridors) only cost room in the search, and the design as built is checked by its bodies.

**Practice it does not keep:** Armacell advises 100 mm of air between insulated cold lines, for free convection. A ceiling
void seldom has it: 25 mm is kept, as it was where two ducts cross, and the thickness is worked out with ASHRAE's low
surface coefficient (part 3).

**An odd case seen:** with rubber priced, a design may take a narrower main and a longer runout, as flexible duct carries its
own jacket and costs the same: in one synthetic bay a runout came out at 1.51 m (limit 1.50), said as a fault.

Committed as dd6d050 (26 November): the full check green (3,766 tests, the golden master, the user's two drawings).

## Part 2: the default, the choice and the button

**What is insulated.** New drawings, and saved ones that never chose (`insulationChosen`), lay their new AC ducts with
nitrile rubber: 25 mm on supply, 19 mm on return (`savedDuctSettings`; the ducts already drawn stay as they are). A unit
may choose for itself (`properties.ductInsulation`, `unitInsulation.ts`): it goes before the project's, whosever design
criteria its ducts follow, and is kept with the unit (undone, copied and saved with it). A run keeps its own. Ducts
designed again (a turned unit's, "Re-design as ...") stay as they were made (`settingsLikeRuns`).

**The button** (`DuctInsulationButton.tsx`), in the bar over the drawing beside Roof, in plan and 3D: "Ducts: Insulated",
"Bare" or "Mixed"; one click to the other, as one undo step. With ducts selected it acts on them ("This duct", "3 ducts"),
with a unit on its ducts ("DU-1"), else on all of them and every unit's choice with them. Its menu: which ducts, the
thickness (the project's for supply / return, or one stock sheet for all), how much rubber they carry and what it costs,
those with no room for it ("Show" selects them), and what new units start with. While an Auto route proposal is open the
button changes the proposal ("Proposed ducts: ..."). Its toast says what it did: "Insulation removed from 31 ducts · 246 m²
of rubber, about USD 4,420 less", with Undo while that step is the newest.

**Where there is no room** (`insulationChange.ts`). Making ducts bare needs no room. Insulating them in place checks each
against what it clears now (other ducts, pipes, drains, terminals, equipment) and the rules its own plan and hangers keep:
where the rubber would put it in the way of something, or break a rule, it takes the next stock sheet down that still
keeps it dry (13, 19, 25, 32, 40, 50 mm; the thinnest that keeps a supply duct dry in 28 °C, 80 % air is 19 mm, ASHRAE
Fundamentals ch. 23: `insulationDesign.ts`), else it stays bare. Of two ducts that meet, the one that loses least gives
way: the return, then the smaller. A run asked for a thicker sheet is never left thinner than what it has room for now.
The run remembers what it was to carry (`insulationWantedMm`), and its check says so in amber ("No room for 25 mm of
insulation: it is left bare", DU_INSULATION_ROOM) until it is changed. Nothing is routed again.

Measured on the saved drawings routed bare, then insulated in place (one thread): every duct of all eight took its full
thickness, with no fault more; the longest took 0.22 s (Open Space, 68 runs), making them bare again 0.02 s.

**The same switch** on the unit panel (Duct sizing: "Ducts: Insulated | Bare"), on a duct's card (Edit: Insulation, whole
run: Bare, 13 ... 50 mm; applied as the button does), on the draw bar while drawing (Insulated | Bare), in the properties
panel (construction and thickness), and in the Auto route review: a unit's Insulated | Bare changes the proposal before
Apply (`previewInsulation.ts`, in Auto route's worker): the same ducts where they lie, their cost and accessories, the
proposal checked again and its faults worked out again; Apply keeps the choice on the unit, so its ducts laid again are
made so too (`withInsulationChoices`).

**Auto route never fails for the insulation.** A unit no insulated layout takes is designed bare, then insulated
wherever there is room, and the review says so ("No layout takes the insulation of all its ducts here: laid bare, then
insulated where there is room (22 of 24 ducts)"). It is tried only where it may help: not where the void is short by more
than the insulation takes, nor where every terminal named is behind its collar or has too much air for its neck
(`bareMayBeLaid`). The Auto duct card does the same, and says the design is shown bare.

**Tests:** `insulationDesign.test.ts` (the dew point and the thickness by hand), `insulationChange.test.ts` (with room,
crossings with less room, a sheet that would sweat, the return first, a thicker sheet asked, what was wrong already),
`unitInsulation.test.ts` (the default, a saved drawing, the unit's choice, the same settings each time, a re-design),
`insulationController.test.ts` (which ducts, one undo, the units' choice, the words, the card's chips),
`proposalInsulation.test.ts` (the review's switch end to end, Apply and Route again; a drawing changed meanwhile),
`insulationFallback.test.ts` (the optimiser made to find no clean insulated design).

**In the app** (26 November, the user's hall): the button says "Ducts: Insulated" before any duct is drawn; Auto route
proposes them insulated (no faults, USD 14,556); the review's switch makes them bare in about a second (USD 10,136, no
faults), the button insulates them again; applied, one click makes all 31 bare in 0.01 s and insulated again in 0.03 s,
with Undo on the toast, in plan and in 3D. With a duct selected it says "This duct" and changes that one; the unit panel,
the duct card and the draw bar carry the same choice. Two ducts crossing a main with 30 and 50 mm to spare: the first
stays bare, the second takes 19 mm, both marked in amber and said ("2 ducts have no room for 25 mm: 1 takes 19 mm, 1 stays
bare", with Show). 27 changes put in on purpose: all noticed.

Committed as e2746b4 (26 November): the full check green (3,804 tests).

## Part 3: as it is put on

**The thickness** (`insulationDesign.ts`) is worked out from the air round the duct and the air in it (ASHRAE
Fundamentals ch. 23, eq. 14: t = (λ / h) (Tdew − Tduct) / (Tair − Tdew); λ 0.036 W/m·K, the makers' highest from 0 to
20 °C; h 6.8 W/m²·K on the rubber in still air, 4.5 under bright aluminium cladding), then the next stock sheet. A duct
never takes less than the project's thickness for its service (25 mm supply, 19 mm return), nor less than keeps it dry;
outdoors never under 40 mm (ASHRAE ch. 23 Table 1, from 90.1-2010: R-6 on supply ducts outside the building in climate
zone 1, 38 mm of NBR). The air is the project's to set (Systems, Ducts, Insulation): the ceiling space 28 °C, 80 %;
outdoors 32 °C, 80 %; supply air 13 °C, return 24 °C to start with. So: in the ceiling space 19 mm keeps a supply duct dry
(25 is laid) and 13 mm a return (19 is laid); at 90 %, a supply takes 40 mm. The row "New ducts take" shows it. Auto
route, Auto duct, drawing by hand, the button and the unit's list of what bare ducts would take all use it.

**Too thin to stay dry:** a run with less than keeps it dry says so in amber (DU_INSULATION_THIN): "25 mm of insulation
sweats here (28 °C, 90 % round a 13 °C supply duct): 40 mm keeps it dry", or, where no sheet does, "No sheet keeps this
duct dry in its ceiling space ...: ventilate or dry the space, or run the duct elsewhere". A bare duct is a choice and is
not said.

**Outdoors:** a packaged unit's duct before it enters the building (over the roof and down to the roof's top in its own
curb, not inside the unit's curb, which encloses it; or up beside the wall to its outer face) carries 40 mm under
aluminium cladding, its laps 10 % on top. The opening in the roof or the wall is made for it, and the clash check sees it.
A packaged unit's connection plans its outdoor parts for it too (`packagedDuctConnection.ts`): two collars' ducts side by
side keep 100 mm between rubbers 40 mm thick, and the riser beside the
wall its gap (under the project's elbow ratio the elbow's own room is always the larger there).

**The takeoff** (`ductInsulation.ts`), by sheet thickness: the sheet (flange boxes in it), adhesive, tape; pins with their
washers under duct bottoms wider than 600 mm, at most 600 mm apart (ASHRAE: "bottom duct panels more than 24 in. wide",
the duct's own width); the ends glued down where the rubber stops (the unit's connector, fire dampers, flexible runouts,
open ends), round the rubber's outside; the cladding outdoors. In the parts list (`ductBom.ts`) each with its source, and
the cladding priced (`econCladdingPerM2`, USD 22 / m², a placeholder) in the insulation's cost and on the unit's list.

**The cutting list and the work sheet** (`insulationSheet.ts`), in the Ducts panel ("Insulation: cutting list and work
sheet"), copied as CSV or text: every straight cut as Armacell's manual gives it (the bottom W + 5, the sides H + 5 + t,
the top W + 5 + 2t; a round one wrap, π (D + t) + 5), every fitting cut on site to its shape; the work sheet's eleven steps
in their order (before; cut; glue; lay; pins; flanges; hangers; ends; left free; outdoors; before start-up, the adhesive
cured 36 hours), each with the drawing's own quantities.

**Tests:** `insulationPractice.test.ts` (the thickness from the air, too thin, pins, ends, the part outdoors and its
cladding, a rooftop unit's drop through its curb and a ground unit's duct through the wall, the parts list and the cost,
the cutting list and the work sheet); `insulationDesign.test.ts`; a damp ceiling space in `insulationChange.test.ts` and
`insulatedRouting.test.ts` (Auto route lays the supply at 40 mm). 34 changes put in on purpose: 33 noticed; the one not (the
riser beside the wall planned for the thinner rubber) changes nothing under the project's elbow ratio.

**In the app** (27 November, the user's hall, its 50TJM-18 on the roof): Auto route lays its 31 ducts at 25 mm; the parts
list has the sheet at 25 mm (235 m² with waste) and at 40 mm for the drop over the roof (10 m²), 10.9 m² of cladding, 21
pins under the 950 mm main, 33.6 m of glued ends and the inserts; the Ducts panel offers the cutting list (189 pieces)
and the work sheet, both to copy. "New ducts take: supply 25 · return 19 · outdoors 40 mm"; with the ceiling space at 90 %
it says supply 40, and each of the hall's 31 ducts is marked in amber ("25 mm of insulation sweats here (28 °C, 90 % round
a 13 °C supply duct): 40 mm keeps it dry"); back at 80 %, as it was.

**Settings a drawing predates:** a drawing opened in the app takes the new settings' defaults (`savedDuctSettings`). A
settings row shows a setting's default where a scene was given settings without it (the test driver's raw load crashed
the Systems panel before), as `insulationDesign.ts` reads them.

**Not done:** what bare ducts would take (the unit's list, the button's estimate) leaves out their cladding outdoors.

Committed as ab234a3 (27 November): the full check green (3,816 tests, the golden master, the user's two drawings).

## Part 4: how it looks

**In 3D** (`three3d/ductMeshes.ts`):
- The black rubber over every piece but the flexible connector, flexible runouts and fire-damper sleeves; over a Y
  split's elbows too (they were left bare).
- A box of the same rubber over every flange (Armacell), a shade lighter, the flange's projection proud of the duct's
  rubber; the flange's edges no longer cut through it.
- A load-bearing insert at every hanger of an insulated duct, tan, as thick as the rubber and a millimetre proud of it so
  it shows (it was only counted). A run's outline leaves it out, as it does the supports.
- Outdoors: aluminium cladding at the outdoor thickness, its laps every 500 mm along the run on its straights, the boxes
  over its flanges clad too. A straight going in through the roof or the wall is split where it goes in: clad outside,
  black inside. (The cladding has the galvanised sheet's low metalness: with no environment map a metallic one renders
  dark.)
- No door drawn on a fire damper: that older drawing aid went; its door is a piece of its own beside it (step 3 B).

**On the plan** (`duct/ductPlanPresentation.ts`): the rubber's outline outdoors at its own thickness; a tag on the part
outdoors says "NBR 40 clad", the tags indoors "NBR 25"; a drop outdoors "▼ 499 · BOD 4404 · NBR 40 clad", one going in
through the roof "▼ 1545 · BOD 2874 · NBR 40 clad above the roof", its BOD with the rubber at its foot.

**Tests:** `three3d/insulationLook.test.ts` (the boxes, the inserts, a split, a ground unit's duct through the wall with its
laps and clad boxes, a fire damper's band alone, the plan's outline and words): all six failed before the change. 16
changes put in on purpose: all noticed.

**In the app** (27 November): the hall's rooftop drop in 3D, the cladding light over the roof and the rubber black below
it, a clad box over the flange by the curb; on the plan the marks above, the tags indoors "NBR 25". The drawing with fire
dampers, insulated: raised boxes over the flanges, tan inserts at the hanger bars, the damper's orange casing on its bare
sleeve and no door on it. The saved building, its ducts drawn bare: one click of the Ducts button insulated its 32 ducts
("149 m² of rubber, about USD 2,680 more"), the rubber continuous over its Y splits; its design checks as bare but for
the 7 cross-break warnings, which go (SMACNA asks for none on insulated duct).

Committed as 6566c6d (27 November): the full check green (3,822 tests, the golden master, the user's two drawings).

## Part 5: the check

**The saved drawings through Auto route** (ducts only, the final code, 27 November), bare and insulated. Each drawing's
settings are read as the app reads them when it opens it (`savedDuctSettings`: a setting the drawing predates takes its
default); part 1's census read them as saved, which the app never does.

| Drawing | Bare | Insulated | Insulated against bare |
|---|---|---|---|
| The user's hall of 22 November | 0 faults, USD 10,167, 19 s | 0 faults, USD 14,763, 19 s | the same; the rubber and the drop's cladding on its cost |
| Two diffusers | 0, USD 303 | 0, USD 407 | the same |
| Hall with 2 + 2 diffusers (close-out) | 4 | 4 | the same |
| Three ducted units | 12 | 15 | 3 more: three runouts 1.51 m, over the 1.50 m limit |
| The user's building as drawn | 11, all three units | 11, all three units | the same |
| The access-door hall | 2 | 2 | the same |
| RTU-50 room | 21, 87 s | 23, 81 s | 2 more |
| TJM room | 35, 106 s | 36, 100 s | 1 more |
| Room 2 | 46, 95 s | 46, 125 s | the same |
| Open Space | 54, 86 s | 49, 90 s | 5 fewer |
| Two rooms (10 November) | nothing to route | the same | |
| The office, room 3, the IntelliPak hall | no layout | no layout | the same |

Every drawing that routes bare routes insulated; the hall has no fault; 13 of the 14 keep within the plan's two faults more.

**Two moved since part 1, because of the census, not the code.** Run with part 1's code (dd6d050) and the settings read
as now, the three ducted units come out at 15 insulated and the building routes its third unit (11 faults, bare and
insulated alike), as with the final code.

**The one over the bar: the three ducted units.** Insulated, each unit's supply main is 350 × 350 where bare it is
700 × 350: with the rubber priced, the cheaper design is the narrower main, and it lies 225 mm further from the
diffusers, so every runout is 225 mm longer and the longest 1.51 m, 11 mm over the limit (an amber warning). Auto route
ranks a unit's designs by their errors, then their price; a warning does not count. Not changed here: counting warnings
before price would change bare designs too, so it is a decision of its own, proposed to the user.

(The seconds are one thread under Vitest.)

**The production build** of 6566c6d, the final code, compiled in a copy of its own (Next.js 14.2, compile only, with no
credentials): "Compiled successfully".

**Nothing pushed.** Parts 1 to 4 and this record are five commits on main (dd6d050, e2746b4, ab234a3, 6566c6d and this
one); the user pushes them.
