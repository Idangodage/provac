# Ducts never through each other (before Phase 2 Part 4, 15 November 2026)

The user's screenshot of 15 November showed, in 3D, ducts passing through each other. This page records what the
design does about it: every duct is a solid to every check and to the router (Part B), and where two services must
cross in a ceiling void the smaller goes under (or over) the larger with a crossover (Part C).

## Practice

- Mains are laid first and keep their level: the largest, least flexible service. The smaller duct crosses under
  (or over) it with vertical offsets; where the room is short it is flattened to the same area within 4 : 1 (beyond
  that cost and pressure loss rise). Never through.
- 25 mm between two insulated ducts at a crossing; hangers either side, no rod through the other duct.

## Part B: ducts are solids

- **The solids** (`duct/ductVolumes.ts` `ductBoxesOf`): every piece of a run's fabrication plan as oriented boxes,
  outside the sheet and insulation. Where two boxes meet at a bend each now reaches past the joint by the half-size in
  the bend's plane times the tangent of half the turn (`bentBoxes`), so their outer faces meet: a square vaned
  elbow is solid to its heel, a radius elbow over its outside between its samples, a drop's elbows in their vertical
  plane, a split's bent legs at their corners. An end cap has its face (10 mm). Before, the outside of every bend was
  open (`ductSolidGaps.test.ts`).
- **The router sees them** (`ductRouteVolumes`): another duct (in the drawing, or the other service's design) enters
  Auto duct and Auto route as its solids, not as boxes round its centreline legs, which left the inside of every
  radius elbow open (a route drawn through it was caught only by the final check). A run's straights along one line
  are merged into one obstacle (`mergeRouteObstacles`), so the router's grid stays small (`ductRouteSolids.test.ts`).
- **The pair as applied**: supply and return are checked together in every pairing Auto duct offers; a duct of one
  through a duct of the other is an error of the design, said where and which ("S-004 runs through R-002 of another
  duct. The supply and the return cross at (x, y): one passes under the other, or goes round it.").
- **Never applied**: Auto route already kept a unit whose best design had an error; the Auto duct card now does too:
  a design with an error is for study only, Apply disabled with the reason (and `applyAutoDuctPreview` refuses it).
- **Called what it is**: a clash is titled by what it crosses ("Duct crosses duct", "Duct crosses a pipe", "Duct
  crosses equipment", "Duct crosses an air terminal", "Duct crosses itself"), not "Equipment clearance conflict".
- **In the drawing**: a duct through a duct is flagged on both runs, each at the point (its sign stands there, a run
  with two clashes has two signs), each naming the piece of the other run, with the fix (a crossover, or round)
  (`ductClashFlags.test.ts`).
- **The golden master** (Auto route on the benchmark buildings): the ducts came out the same in every building; the
  pipes and drains, routed against the truer duct solids, changed where the drains' crossing heights over duct bodies
  moved by a millimetre or so and the exact drain search followed. Re-recorded: the user's building as drawn
  improves (2 clashes to none, drains 10 m shorter, 2 fewer hops, fewer bends and risers); as put right, its drains
  make 2 fewer crossings but run 1.7 m longer with 5 more fittings; the mixed buildings move by millimetres.

## Part C: crossovers within a limited void

Where a route has to cross another duct (the other service's, another unit's, one in the drawing), Auto duct and
Auto route may now take it under (or over) that duct with a crossover, where one fits and costs less than going round.
Setting: "Ducts may cross ducts" (duct settings, on by default; off: only round, as before).

- **One geometry** (`duct/ductCrossing.ts` `planDuctCrossing`), read by the router, the realiser, the resize and the
  supports so they agree: the crossed duct keeps its level; the crossing one goes under first, 25 mm clear of the
  insulated main, its outer bottom on or above the void's floor (the building's ceiling where it is drawn, else the
  tops of the service's terminals' boxes); over where only the upper room fits (under the soffit's 50 mm hanger gap);
  with no floor known, over only. Short of room, a rectangular duct is flattened to the same area, up to 4 : 1 and
  never under 150 mm (round ducts cross at their size); below that no crossing, and the reason ("the void is 600 mm
  at the crossing; the two ducts need 675").
- **The path** (`withDuctCrossings`): the leg breaks into the run up to the drop, the drop, the stretch under (or over),
  the rise and the run on; a flattened crossing makes its transitions on its own level, before the drop and after the
  rise. The drop and rise are vertical offsets: two elbows where the step holds them, else one ogee (the planner's
  mergeOffsets). Nodes carry the crossing (`DuctNodeOverride.crossing`, start and end).
- **The router** (`optimizer/routingGraph.ts`, `steinerArborescence.ts`): another duct's straight square across an edge
  is crossable, as a wall is: the edge spans it, priced per layer from that layer's cheapest section (the offsets'
  bends, the duct the steps add, a flattening's transitions) and given the crossover's reach either side (the straight
  it needs before the near face and after the far face, carried over from the edges before and after); none fitting,
  no way through there on that layer. The search gains no states.
- **The realiser** (`optimizer/realiseDesign.ts`): a crossover's stretch is a zone no take-off or reducer may enter (as
  a wall's), at the longest reach of the sections the run may have; each run gets its crossovers before its branches
  are placed on it.
- **Kept afterwards**: the system resize keeps a crossover's vertices, sections and levels (no reducer in it); the
  supports put no hanger where another duct passes over the run (its rods would run through it) or just under it (its
  trapeze bar), standing either side instead.
- **Tests**: `ductCrossing.test.ts` (under, flattened, over, no floor, round, offsets' reach, the path planned clean and
  clear of the main, no room), `ductCrossover.integration.test.ts` (Auto duct under a main it cannot go round, every
  diffuser served, nothing through anything, no hanger at the crossing; off: as before; too shallow: the reason).

Known limits: the router prices a crossover on its layer's cheapest section, the realiser makes it for the section
sized there, which may be flatter; a crossover's stretch keeps its sections through a later resize; a clash drawn by
hand is flagged with the crossover as its fix, not yet made with one click.
