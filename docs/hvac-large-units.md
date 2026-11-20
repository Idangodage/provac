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

## Mains that turn (18 November): the user's room with diffusers along three walls

**Request:** the user's screenshot: a Carrier 50TJM-34 (15,294 m³/h) on the roof in the middle of a 29.8 x 20.4 m room,
and 24 diffusers placed for it along the left, bottom and right walls (none along the top). Auto route searched for
minutes and said "No valid layout found for 24 terminals". Plan approved the same day.

**What was wrong.** Both zoned layouts had straight mains only.
- One main straight on from the unit: the groups of diffusers behind the unit (the side walls' upper ones) were put at
  the start of the main, their ducts going back north 10 m and more; the bottom row then had no room. No layout.
- One main split both ways: each side wall's column (six or seven diffusers) became one zone hanging 13 m off a main's
  end, which the zone router could not design before the time allowed ran out (300 s).

**What it is now.**
- **A main turns** at its end where a long row of terminals lies across it (its last row on a side: more than four
  terminals, reaching further than a zone does, ZONE_SPAN_MM). One way it turns with an elbow; a long row each side,
  with a bullhead. The corner goes where the main's length, the legs' and every terminal's branch are shortest, each leg
  clear of its row by the room a zone's branch needs (its straight off the main before it may turn, its runout's room,
  the box). Zones come off every stretch, before and after the turn; a terminal wanting its take-off past the corner is
  given the last station before the bend. The room gets a U: down from the unit's drop to a street before the bottom
  row, split both ways along it, each main turning up its side wall. A unit in a corner with diffusers along two walls
  gets an L.
- **A leg after an elbow is planned at the width of the main arriving there** (the sizing narrows it where it finds a
  reducer's room, as along any main). Planned at its own narrower width, the corner (the last take-off, the bend, the
  leg's first take-off) left the sizing no room for the reducer: "no section can follow".
- **Measured before routed**: each layout's mains' length and every terminal's branch to its main; a layout three
  halves as long as another's is not routed (here: the main straight on, which had cost 2½ minutes to lose).
- **The old trunk templates** of a large service: the plain trunks only (their three other sets cost 25 s here, twice
  over, and gave nothing that sized).
- **Doubling back by design**: where a main turns back along its wall, the terminals off its leg are not said to double
  back (the duct turning away on the main, a zone's own doubling back still is).
- **The unit's card** says why it got no layout (the reason itself, not "No valid layout found").

**The room now**: laid, the supply a U in 12 zones, 28 runs, every diffuser served once, nothing through anything:
about 56 s in the engine's tests (635 s and no layout before), 35 s in the app. What is left are warnings a large
service keeps (a zone's branch approaching a diffuser from behind its spigot, or doubling back a little): the fitter
turns those spigots. Tests: `optimizer/zonedDesign.test.ts` (the U, the L, the measure) and `perimeterRoom.test.ts`
(the user's room).

**Seen in the app** (localhost:3000, 18 November; driver `tjm-room.mjs`, scene `D:/claude-perf/scenes/tjm-room-1118.json`
built from the screenshot): Auto route lays the unit in 35 s ("Ready to apply", the card naming "Zoned split main +
branches, turning at the ends (12 zones)"); applied, 28 runs serve all 24 diffusers and the design check has no errors;
the U in plan, its radius elbow at each corner, the drop through the roof in 3D; the project restored exactly.

## A unit facing away from its diffusers (18 November): the user's second room

**Request:** "where is the duct after doing auto routing ... solve this issue". The user's next drawing of the same
room: a Daikin UATQ180 (11,892 m³/h) on the roof in the middle, its supply and return openings side by side on its
front, 20 square diffusers in rows across the room behind it and 18 egg-crate return grilles in front of it; the
project's criteria an open-plan office (RC 40: necks 2.8 and 3.4 m/s). Auto route laid nothing ("No viable duct
layout").

**What was wrong.**
- **The supply went the wrong way.** A horizontal unit's duct drops through the roof in front of the unit, and its elbow
  in the void carried on out in front (or turned aside). All 20 diffusers lay behind the unit: the supply came back
  round it to every one of them, across the return's ducts going the other way (a clash), and nothing was laid.
- **A main over a diffuser.** With the supply turned round, its main straight on ran right over a diffuser (no branch off
  a main reaches a terminal under it, and the layout is given up), and the split layout's street did the same. The
  search for a main's street weighed a terminal right under it as one more nearby, while the last check gives the layout
  up for it.
- **The step too short.** The main straight on stepped across to a street in 750 mm: its two elbows planned for the
  section the velocity limit allows, while the project's constant friction rate gives a wider, slower one.

**What it is now.**
- **The drop turns back under the unit** where its terminals lie beyond the face it leaves (more than a metre: a base
  opening's drop turns toward its terminals the same way). The return, its grilles in front, goes on.
- **A main never takes a street with a terminal right under it**: the search treats it as blocked, as the last check
  judges it (its half carrying what is past a metre back, along its whole length).
- **The step and the run to it keep a reducer's room** more than the planned elbows need.

**The room now**: laid, both services (the supply a split main in 11 zones off the drop turned back under the unit, the
return zoned in front), 44 runs, every diffuser and grille served once, nothing through anything, within the fan.
Tests: `packagedDucts.test.ts` (the drop turning back), `optimizer/zonedDesign.test.ts` (a main stepping round a
terminal on its axis), `rowsRoom.test.ts` (the user's room).

**Seen in the app** (localhost:3000, 18 November; driver `room2.mjs`, scene `D:/claude-perf/scenes/room2-1118.json`
built from the screenshot): Auto route lays both services in 91 s; applied, 44 runs serve all 38 terminals and the
design check has no errors; in plan the supply turns back north under the unit to a split main along the diffuser
rows, the return runs south with its branches out to both rows of grilles; the project restored exactly.

## 60 diffusers in front of a rooftop unit (18 November): the user's Open Space 1

**Request:** "why this". The user's "Open Space 1": 62.3 x 39.8 m (2481.5 m²), the IntelliPak-50 on its curb on the
roof, 60 square diffusers placed in front of it and no return grilles; the project's criteria an open-plan office
(RC 40). Auto route said "No valid layout found for 60 terminals".

**What was wrong.** Auto route had a whole design (a split main, 23 zones) and gave it up over its fittings.
- **Branches' first legs short.** A zone's root (a take-off's branch) was routed with room for the elbow of its
  narrowest section. The constant friction sizing gives its first section a wider one, whose elbow needs more
  straight: two branches' first legs came out 39-150 mm short.
- **The first take-offs over the split.** Off a packaged unit's connection (its section kept to the split, 1765 mm
  across) the sizing built the split as a divided-flow Y, whose outlets reach 2.45 m out. The mains' first take-offs
  had been placed for a bullhead's outlet, closer in, and overlapped it.

**What it is now.**
- **A zone's root keeps room for the elbow of its widest section** (its root section) where its nearest terminal stands
  clear of that longer straight. Terminals close beside the main keep the narrowest's.
- **The split off a connection wider than the main is planned for the longest split it may be built as** (bullhead,
  divided-flow Y or wye) plus a reducer's margin, and its earliest street is reckoned from the connection's width.
- **A layout measured as hopeless is routed last, not skipped**, where the others gave no design.

**The hall now**: laid, the supply a zoned split main off the drop (1000 x 600 east, 800 x 600 west), 69 runs, every
diffuser served once, nothing through anything, no error, within the fan. Test: `openSpaceHall.test.ts`.

**Seen in the app** (localhost:3000, 18 November; driver `open-space.mjs`, scene
`D:/claude-perf/scenes/open-space-1118.json` built from the screenshot): Auto route lays it in 43 s; applied, 69 runs
serve all 60 diffusers and the design check has no errors (53 warnings); the project restored exactly.

## A void too shallow for a rooftop unit's ducts (19 November): the user's 47.5 x 27 m room

**Request:** "what is the issue of this layout ... ducts are not generated", then "still failed" with the drawing's
JSON export: a Daikin UATQ180 (11,892 m³/h) on the roof slab, 36 square diffusers in three rows in front of it.

**What was wrong.**
- **The void.** The roof slab's underside is at 2900 mm and the diffusers' side spigots at 2650 mm (the diffusers sit at
  2400). A rooftop unit's ducts run from 50 mm over the highest spigot to 50 mm under the soffit: 150 mm of duct
  height. The deepest duct that fits (600 x 150) would carry the air at 36.7 m/s, 3.4 times the 10.8 m/s limit. (The
  tile ceiling's level makes no difference: the ducts' floor is the terminals' spigots.)
- **The search went on anyway.** Auto route warned of the velocity, then searched: 87 s on a quiet computer (5 minutes
  on a busy one, the user's first run) to "no branch from the main reaches SAD-7", which hid the reason.

**What it is now.**
- **Said at once.** Where the deepest duct a void takes would carry a service's air more than 1.5 times as fast as the
  trunk velocity allows, the service is not searched, nor the unit's other one. The unit's card says so in 0.6 s, with
  its numbers and the soffit it needs: the shallowest main within the limit (sides at most 4 : 1), plus 0.6 of the
  largest neck for the runouts to bend down to their spigots, plus the insulation and the gap.
- **Its advice: "Raise the roof slab to 3350 mm and route again"** (one undo step). The slab or roof whose underside
  gives the soffit goes up to the level needed; the walls under it follow, and the units and roof drains standing on it
  ride with it. They used to stay behind when a slab moved: dragging or typing a slab's level now carries them too.
- **On the user's room:** raised 300 mm it is laid (all 36 diffusers once, no errors); raised only 150 mm the main fits
  but the runouts are bent too tight (13 faults), hence the runout room in the level asked for.

Test: `rooftopVoid.test.ts` (the user's export, trimmed: `__fixtures__/users-rooftop-room.json`).

## Faster for big units (19 November)

- **Trunk candidates only as a fallback.** A service of more than 16 terminals makes its plain trunk candidates only
  where its zoned designs leave nothing clean. They took 8 of the 34 s on the user's room, their sizing more, and were
  never the design kept.
- **A zone with no tree, tried again, is cheap.** Round its neighbours or with its take-off moved, it gets 2 rounds of
  its feasibility loop, not 6 (a failed loop is the dearest search: 17 s a try for four diffusers in a rebuild of the
  room). A zone whose tree has errors keeps its full loop at each other take-off it tries: there the later rounds make
  it clean (cut too, Open Space 1 lost its design).
- **In tests on this laptop, designs unchanged** (the same runs, duct length, no errors): the user's room with the slab
  raised 33 -> 13 s; a rebuild of the room from its screenshot (a deep void) 68 -> 39 s; Open Space 1 64 -> 51 s.
- `inspectZones` (zonedDesign.ts) shows every zone routed in any run, with the rounds it took: how these were measured.

## Rectangular throughout, and a tidier front row (19 November)

**Rectangular throughout (the app's default) on the user's room, slab raised: laid.** Its constant friction sizing
widened the zones' ducts past what they were laid out for (a take-off then overlapped the main's reducer, a branch's
first leg ran 102 mm short). A zoned design's sizing may now narrow a duct, never widen it past the layout ("fittings as
laid out" on the sizing card), where the rate's own sizes have errors and those held to the layout fewer: held always,
the second room lost its design with round branches (its return then ran its supply through a fitting).

**Request:** "Tidier ducts: four diffusers, mostly in the front row closest to the unit, get long winding ducts."

**What was wrong.**
- **Pairs along the main.** The front row stands between the drop and the mains, 0.9 to 1.9 m from the mains' side, its
  spigots facing the unit. Its diffusers were zoned in pairs side by side along the main: a branch they shared had no
  room to turn along them, so the router reached one of each pair by looping round to its far side. Rectangular
  throughout: SAD-34 20.6 m, SAD-36 17.7 m, SAD-35 14.3 m of duct, for diffusers 3 to 6 m from the unit.
- **A false check on straight branches.** A zone's tree was checked as if its whole first run were a fan's outlet
  straight, where no fitting may go. A straight branch into a spigot facing the main then had nowhere for its fitting
  down to the neck: only the loop passed.
- **Runout positions lost on the router's grid.** Lines closer than 100 mm are merged, but a position was matched to a
  line only within 50 mm: one the merge moved 50 to 99 mm was dropped. SAD-34's straight branch then ended 800 mm out,
  2 mm short of its fittings (collar 150, damper 152, 100, and 400 before the runout).
- **Branches winding past the main.** Two groups of diffusers on the far side of the main were reached by branches 1.9
  and 3.8 m longer than sensible; with their take-offs 0.6 m along or back they come straight.
- **The card counted the drop.** It measured a rooftop unit's runs from the roof, down its drop: every diffuser near
  the unit looked as if it were reached by winding round.

**What it is now.**
- **A take-off each for a row by the main.** A row along a main and near it (each terminal alone across the main, its
  box within 3 m of the main's side) whose spigots face away from the main, where they may be turned to face it, gets
  a take-off each. Where one of those finds no tree (a terminal right by the main, or beside the split), the layout is
  planned again with that row's zone as it was. While nothing is buildable, such a take-off's search goes on past the
  zone's cost limit: a branch turning in from beside the terminal is often the fix (SAD-36: an L from 1.6 m along).
- A zone's tree is checked clear only for its take-off's own straight (collar, damper, lead), as the stitched design is.
- In a zone of one terminal, a runout position goes to the nearest grid line within the merge distance. (Everywhere,
  it gave the router more trees, but a zone's search stops at 2.5 times its first tree's cost even where that tree
  cannot be built: a zone of several in a test room then found none.)
- A clean zone tree that runs over twice the straight distance to a terminal (and 1 m more) is tried with its take-off
  a step (600 mm) either way along the main, each a short search, and the least winding one is kept. (Further steps
  cost more than they gave: 5 to 38 s on a test room of 17 diffusers.)
- The card measures a packaged unit's runs from its collar in the void.

**On the user's room, raised by the card's button (slab, walls and unit), the same laptop, before and after:**

| | Rectangular throughout (the app's default) | Optimal |
|---|---|---|
| Time | 38 -> 21 s | 17 -> 16 s |
| Rigid duct | 230 -> 178 m | 188 -> 172 m |
| Diffusers flagged as winding | 3 -> 1 | 2 -> 1 |

Every front-row diffuser is reached by a short branch off the main, straight but for SAD-36's. SAD-36 stands 2.1 m
from the split, inside the room the split's large fittings need (the main's first take-off is 3.4 m along): an L from
1.6 m along reaches it. The card still flags it: its duct, 10.4 m from the collar (rectangular), runs to the split and
back along the main, 3.5 times its straight distance.

Tests: `rooftopVoid.test.ts` (at most one winding note), `duct/ductAutoWinding.test.ts` (the drop not counted).

**In the app: the diffusers rise once the slab is up.** As drawn the room's diffusers hang 200 mm under the 2600 mm
tile ceiling: the 300 mm void could not take their boxes. Once the slab is up they fit, and the toolbar's Auto route
seats them flush with the ceiling first (the drawing's "seat units first"). Their spigots rose 200 mm and the ducts'
floor with them: after a raise to 3350 mm the void was 250 mm again, the main at 13.2 m/s, nothing laid and no button
left (the tests had never seated them).
- The card's button now raises as far as the ducts need over the terminals as Auto route will then seat them:
  "Raise the roof slab to 3550 mm and route again", with "200 mm of it for the terminals: once it is up they are seated
  flush in the ceiling, 200 mm higher, and the ducts rise with them" (`soffitWithSeatedTerminals`, buildingCommands.ts).
- A search over the velocity limit that finds no layout now offers the soffit its main needs too.
- **Seen in the app (localhost:3000, rooftop-void.mjs):** as drawn the card answers in 1.7 s; the button raises the slab
  to 3550 mm (walls 3400, the unit up 500 mm), the room is laid in 14 s (42 runs, zoned split, 21 zones); applied, all
  36 diffusers are served and the design check has no errors; the project restored exactly.

## Open

- **Trapeze loads on the big main**: two design-check errors after Apply. On the 2550 x 750 main, a 2653 mm trapeze
  carries 224 and 299 kg, beyond SMACNA Table 4-3M (special analysis). Heavier supports, or two mains, are for later.
- **A long run**: one diffuser (SAD-10) is reached by 61.5 m of duct, 4.8 times its straight distance (a warning).
- **A ducted return in a shallow void** still needs the two services' mains planned together (the zoned planner treats
  other ducts as crossable without checking a crossover fits there).
- **Propose terminals for a down-flow unit** fills the room point by point (no collar to lay rows from); the air it
  gives is uneven in a hall (T/L 0.6 to 2.0 at Ø400).
- **Smaller halls with Propose terminals' crowded layouts** (40 x 30 m) still get no layout. The 52 x 36 m test hall
  failed on short branches before the Open Space fixes and is to be checked again.
- **SAD-36, beside the drop** (the user's room): its duct runs to the split and back, 3.5 times its straight distance
  from the collar. A take-off off the run from the drop to the split would be the fit: tried twice (chosen by runout
  points, then by boxes' centres), those take-offs clashed with the drop's transition, and kept clear of it none
  qualified. With the spigot turned to face the run, one may qualify now.
- **The progress bar on the faster room:** laid in 14 s now (about 24 before), the bar stood at 40 to 49 % for most of
  the run and then jumped to the end (42 points off at worst, 16 on average). Its zoned time model and curve were fitted
  on the slower runs: to be recorded and fitted again.
- **Runout positions lost on the router's grid** for zones of several terminals and for small units (above): matching
  them within the merge distance everywhere needs the zone's cost limit taken from its first buildable tree first.
