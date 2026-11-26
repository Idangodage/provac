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
