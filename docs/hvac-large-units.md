# Large units: Auto route for a 50-ton rooftop unit

**Request (17 November 2026):** "you deeply search investigate this issue and solve this". The user's hall: a Trane
IntelliPak-50 (33,978 m³/h, down-flow on the roof) over a 62 x 44 m hall; Propose terminals gave 48 diffusers and 40
grilles, and Auto route said "No valid layout found". Plan approved: A zoned design, B bigger outlets, C plain reasons,
D proof. Later the same day the user chose a return through the ceiling for it (below).

## What was wrong

1. **The tree router stops at 16 outlets per service.** It searches every subset of outlets by bit mask; above 16 only
   the template layouts were tried, and for a hall they fail.
2. **No duct section carried 34,000 m³/h** within the 5 m/s trunk limit (sections stopped at 600 deep, 4:1), so every
   design failed at the collar.
3. **A ducted return cannot cross the supply's main in the void.** With the supply laid, the return main (600 deep)
   would have to cross the supply's (700 deep) in a 920 mm void: a crossover needs 987.

## What it is now (the hall, 45 diffusers and 39 grilles)

| | Before | Now |
| --- | --- | --- |
| Supply | no layout | zoned design, 17 zones, clean (52 runs) |
| Return | no layout | through the ceiling void (the user's choice), its 39 grilles open to it |
| The unit | kept, nothing laid | laid: 114 Pa of the fan's 996 Pa |
| Time (Auto route, ducts) | 50 s, then nothing | about 30 s in the engine, 22 s in the app |
| A large unit with no layout | "No buildable layout" | why each zoned layout found nothing, the outlets named |

## The parts

- **A. Zoned designs** (`optimizer/zonedDesign.ts`, commit de73483): for a service of more than 16 outlets, a main from
  the collar (along its axis, or split at a street across it) with zones off it. Each zone is designed by the tree router
  from its take-off, checked on its own as the stitched design will judge it, and stitched into one design tree that is
  sized, built and verified like any other. Mains deeper than 600 where nothing shallower keeps within the trunk
  velocity (`sizingModel.ts`). A smaller service whose search finds nothing clean tries zoned designs too, and keeps one
  only where it is clean as built.
- **B. Larger outlets** (commit 8ab8512): square diffusers and egg-crate grilles with Ø350 and Ø400 necks on the 600
  face, and a 1200 x 600 egg-crate grille with a Ø500 neck. Not proposed automatically: on the hall they made it worse
  (their taller boxes left the return ducts a 610 mm void, their runouts had no room), and on an FDU224 Ø400 take-offs
  found no room. Propose terminals keeps to the usual necks (to Ø300); the larger ones are the designer's choice.
- **Return through the ceiling** (`ceilingReturn.ts`, commit f9edf5d): a choice per unit, in the unit panel's Duct
  sizing card (Return: Ducted / Through the ceiling) and from Auto route's result where a ducted return has no clean
  layout. The grilles open to the void (no plenum box, no spigot, no duct); the unit's supply is designed as any
  other's; the return path (a grille's drop and 10 Pa for the void) is on the fan. The unit panel now opens for packaged
  units and air handlers.
- **C. Plain reasons**: a large service with no layout is told why each zoned layout found nothing; a zoned design's
  unit names its layout and zones ("Zoned split main + branches (17 zones)") and says how many zones in its notes.
- **D. Proof** (`largeUnitHall.test.ts`): the hall reproduced; ducted it is kept with the ceiling return offered; through
  the ceiling it is laid, every diffuser served once, nothing through anything, every grille open.

## Seen in the app (localhost:3000, 18 November)

Drivers `hall-ceiling.mjs` and `hall-unit-panel.mjs` (D:/claude-tmp-vrf-check, scene
D:/claude-perf/scenes/hall-intellipak50.json): Auto route keeps the unit and offers the ceiling return (28 s); the
button routes again and lays it (52 runs, 22 s); applied, all 39 grilles are open; the unit panel's switch works both
ways; the project is restored exactly, with no page errors.

## Open

- **Trapeze loads on the big main**: two design-check errors after Apply. On the 2550 x 750 main, a 2653 mm trapeze
  carries 224 and 299 kg, beyond SMACNA Table 4-3M (special analysis). Heavier supports, or two mains, are for later.
- **A long run**: one diffuser (SAD-10) is reached by 61.5 m of duct, 4.8 times its straight distance (a warning).
- **A ducted return in a shallow void** still needs the two services' mains planned together (the zoned planner treats
  other ducts as crossable without checking a crossover fits there).
- **Propose terminals for a down-flow unit** fills the room point by point (no collar to lay rows from); the air it
  gives is uneven in a hall (T/L 0.6 to 2.0 at Ø400).
