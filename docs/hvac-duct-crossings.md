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
