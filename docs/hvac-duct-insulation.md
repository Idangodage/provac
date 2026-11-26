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
