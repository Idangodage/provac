# The 3D building audit (1 November 2026)

Six 3D screenshots of a user's building, and their drawing (JSON export, kept as
`packages/drawing-engine/src/components/canvas/hvac/__fixtures__/users-building-nov-scene.json`:
three FDUM ducted units with 8, 7 and 8 terminals, three FDT28 cassettes, one FDC280,
one gully, 19 walls of 2700 mm, five rooms). Fifteen issues were found; this note says
what each was, what was done, and what is still open. Decisions the user took are
marked *(decided)*.

## On the user's drawing, before and after

Auto route, every service, as the app runs it (`autoRouteBuildingNov.test.ts`, gated by
`AUTO_ROUTE_BUILDING=1`; the figures from `audit-probes/layoutReport.ts`).

| | As applied (1 Nov) | Now |
| --- | --- | --- |
| Units on refrigerant | 6 / 6 | 6 / 6 |
| Refrigerant mains | stacked: gas 2406, liquid 2266 mm | side by side at 2840 mm |
| Mains in the rooms below the 2400 ceiling | gas 66 %, liquid 85 % of length | none |
| Terminals with a duct | 7 / 15 (two rooms empty) | 15 / 15 |
| Longest collar transition | 1860 mm | 1264 mm |
| Three joints inside 500 mm | 10 places | none |
| Drains | 58.4 m, doubled 3.5 m | 44.6 m, nothing doubled |
| Clashes | 0 | 0 |
| VRF checks shown | 39 | 20, all open on their merits (below) |
| Auto route | — | about 80 s in plain Node (the 1 November code: 100 s, same machine, back to back) |

On the canvas, in a production build of the branch (`D:\claude-tmp-vrf-checkudit-canvas.mjs`; the drawing
loaded through the app's own export and import): Auto route on every service in 35 s, nothing blocking Apply,
every room ducted, all six units on refrigerant side by side at 2840 above the ceiling, all six drains, applied
with one undo, no error in the checks; 10 of 10 checks passed and the project was put back exactly.

## On the test drawings (2 November)

The golden corpus (`autoRouteCorpus.golden.test.ts`, re-recorded): every drawing at least as well
served as before, and side by side above the ceiling wherever it reaches every unit. Times are the
golden test's (one process, frozen clock).

| Drawing | Refrigerant pair | Units | Drains | Clashes | Blocking | Time |
| --- | --- | --- | --- | --- | --- | --- |
| cassettes-4 | side by side, 2815 | 4 / 4 | 4 / 4 | 0 | 0 | 18 s |
| cassettes-6 | side by side, 2815 | 6 / 6 | 6 / 6 | 0 | 0 | 38 s |
| mixed-2x3-c4 | side by side, 2840 | 6 / 6 | 6 / 6 | 0 | 0 | 68 s |
| mixed-3x3-c6 | side by side, 2840 | 9 / 9 | 9 / 9 | 0 | 0 | 142 s |
| building-as-drawn | side by side, 2840 | 7 / 7 | 7 / 7 | 0 | 1 (as drawn: two ducted units with no duct layout) | 155 s |
| building-put-right | stacked 2355 / 2215, warned | 7 / 7 | 7 / 7 | 0 | 0 | 122 s |

At first side by side lost every cassette layout here on the drains (never on the refrigerant):
the drain router learnt what a high pair means (point 4), and each unit's connection now rises at
the unit (point 2).

## What was wrong, and what was done

1. **Two rooms without ducts, and no word of it.** The 14° design taper made every collar's
   transition 1.7 to 1.9 m; DU-1 and DU-3 had no such room, got no layout, and "Apply complete
   parts" left their terminals unconnected with nothing on the canvas. Now: a 22° taper (just
   inside SMACNA's 22.5°); a saved 14 takes it. A main narrowed by constant friction is widened
   until its collar transition fits its leg. A terminal in a system that no duct reaches is a
   warning on the terminal (`DU_TERMINAL_NOT_DUCTED`); a unit Auto route leaves out keeps the
   reason, and the warning repeats it. Auto route turns a ducted unit whose terminals are behind
   its collars, as it does a 4-way cassette *(decided)*, shown in the preview, kept only if the
   unit is then designed, never one turned by hand or locked.
2. **Refrigerant mains in the rooms, below the ceiling** and **3. gas and liquid knotting at
   every connection.** The pair is now laid side by side on one level, high in the void, over
   what it can clear and round what it cannot *(decided)*; both lines step at one station. Where
   the liquid would meet the gas (at a tee, on a kit's branch) it dips 125 mm under it on plumb
   steps, two full bends each (`pairDips.ts`); the gas never dips (an oil trap). Each unit's connection
   steps right after its stub, so what crosses the void runs at the pair's level and the void under it
   stays free for the drains. While the network grows, the branch it takes is judged as it will be
   built, dips included (a gas riser beside the liquid main cannot be dipped round: the next station
   is taken). Where side by side cannot reach every unit the pair is stacked, and said so. A layout
   with mains in the rooms below the ceiling ranks after any that has none, even one that needs a hop
   (the order decided: round, then a local hop, then below the ceiling); where it is the only one, it is said
   in the preview and flagged on each run (`REFRIGERANT_BELOW_CEILING`) *(decided: a last resort with
   a visible warning)*. Setting: Route defaults, "pair arrangement".
4. **Drains wandering and running double.** The router's grid thinning dropped the network's own
   lines, so a branch ran beside the main and hooked in further on: those lines now stay. The
   search knows how high the drain can still be along its length, so it passes over a low duct or
   terminal where it is high enough (held above it), and under a refrigerant line where it must
   (held down from there on). Where that leaves a unit out, the routes that keep round every body
   are tried too. With the pair high in the void (2 November):
   - a run passing *beside* a line, inside its clearance, is judged by its height as a crossing is
     (it was not, and a drain slipped between a dipped liquid and the gas over it);
   - a line is taken to hop only where a hop can be built: on a level leg, clear of its port stub
     and corners by a hop's elbows, with nothing running over it (`refrigerantHopStretches`);
   - a branch kit high in the void is passed under, not walled off floor to soffit, and a drain
     riser under one stops below it;
   - two lines at different levels in one crossing (a connection at its port's level over a main
     lower down) may be threaded between, over the lower and under the upper;
   - crossings are given their side in the order the drain meets them, from the outlet;
   - the search keeps, at each place, only routes not beaten both on length and on height (it ran
     out of budget on the larger drawings).
5. **The Y fitting had no body**: routers and the clash check saw a hole there. It has one now;
   only the branches off its outlets touch it.
6. **Heights that disagreed.** One building section (`buildingSection.ts`): the ceiling (what
   sits flush with it says), the soffit (a service's own setting, else the routing ceiling limit),
   read by drains, duct hangers and moves. New walls are 2900 high, to the soffit *(decided)*;
   older walls are flagged (`BUILDING_WALL_LOW`, advisory) and raised in one click. Sleeves stand
   where a wall holds the pipe at its own height, derived from the walls as they are (3D, plan,
   BOM): none floats above a wall. Refrigerant lines get sleeves too (3D, the penetration
   schedule, the BOM).
7. **1.8 m transitions**: see 1.
8. **Hanger bars wider than the duct** at a transition's narrow end: sized to the section where
   they hang.
9. **Stacked short duct pieces**: a take-off and its damper are one assembly (no joint between,
   one schedule row); the shortest make-up is 300 mm (a saved 200 takes it), and what is left of a
   leg after a transition goes into the transition.
10. **Auto route failing its own checks.** Kits are made insulated. The straight off a branch kit
    is one figure for the router and the check: the project's (Route defaults) until the maker's
    is loaded. A liquid line is not judged for low points (the oil comes back in the gas line),
    and a main above the units is not a "rise and fall". The FDT28's pipe sizes were the drawn
    flare stubs' (13.2 / 15 mm, liquid larger than gas); they are the maker's 9.52 / 6.35.
11. **Every elbow looked broken** and **12. kits were bare copper**: the Insulated view is the
    default *(decided)*; kits wear their cover in it. Copper detail stays for inspection.
13. **Cassettes looked like glass**: drawn solid.
14. **A spiky selection outline**: a duct's outline traces the duct, not its rods.
15. **Supports**: drain rods keep off bends; "Show supports" governs 3D; refrigerant lines have
    clips on rods to the soffit (1.5 m apart to Ø19.05, 2 m above; practice), in 3D and the BOM.

## Still open

- **The straight off a branch kit.** The router and the check both read 300 mm (Route defaults).
  500 mm (LG's 20 in, the check's former fallback) made the pair wrap DU-2's drain outlet on the
  user's drawing on 1 November. With the drains of 2 November it works there (six units side by
  side, six drains, and 14 checks instead of 20: the pair spacing ones fall from 7 to 1), but on
  the test drawings it loses a drain on building-put-right and sends cassettes-6 below the
  ceiling, so 300 stays. Set the maker's figure once MHI's DIS kit manual confirms it; both follow.
- **Two reducers** (`diameter-mismatch`): the seed run keeps the main's 19.05 mm to DU-3's 15.88
  mm connection. Capacity sizing of each leg needs the maker's data.
- **Seven pair spacings** (`pipe-pair-separation`): at the unit stubs the pair runs at the
  maker's port spacing (62 to 82 mm), not the field spacing (88.9 mm). Present before.
- **Ten kit catalogue advisories** (`BRANCH_PROFILE`) and **the outdoor unit** (187 % of an
  FDC280's capacity): design decisions for the user.
- **The low main with 45° steps** the plan described (mains just above the ceiling, round the
  ducts, hopping where they must) was not built: the side-by-side main high in the void reached
  every unit on this drawing. Where tall ducts leave it no way (the corpus's building-put-right)
  the pair is stacked below the ceiling, with the warning; that main would serve it. The price of
  side by side: the liquid dips (four elbows each) at the tees, each unit's riser is longer (about
  300 mm), and rising at the unit adds short insulation pieces (37 under 300 mm, against 27).
- The drawing's walls are 2700 mm: one click in the checks raises them to the soffit.
- **Duct hangers** (`DU_SUPPORT_RULE`, 22 warnings after Auto route): no clear hanger spot within
  SMACNA's reach of some runout elbows and run ends. main's checker gives 19 on the same layout: it
  comes with the short runouts to the diffusers, not with this work.

## The liquid's dips (11 November 2026)

The user, after re-routing a 10-room building: "many U pipe network ... avoid unnecessary U pipe ... it may cause
oil deposit". Their drawing is lost; a corridor building laid out like their screenshots stands in for it (five rooms
each side of a 2 m corridor, an FDT28 in each, the FDC280 outside the corridor's end). Side by side on one level the
liquid dips 125 mm under the gas at every branch station (four elbows each): the liquid path to the furthest unit
goes up and down 11 times, and 52 of the 74 level-change elbows are these dips. The gas never dips.

**Why they stay on one level.** The mains run just under the slab (2815 mm there), the cassettes' tops are at 2672.
At each branch station the branch of one line has to reach the far side of the other main. It cannot go over it (the
slab), and under it there is no height to travel to its unit (it would meet the units, so it would have to rise again:
a U in the branch, and in the gas an oil trap). So the liquid dips under the gas where the branch crosses, once per
station; the gas stays level. That is the least possible in such a void, and today's layout already is it.

Tried, measured and not kept:
- *The liquid just under the gas all along* (140 mm, then 95): on the corridor no U at all (level-change elbows 74 ->
  44, 143.8 -> 141.3 m, 90 -> 70 s), but the pair is 215 mm tall against 70: on the golden buildings (500 mm void,
  diffuser boxes about 300 mm, ducts) it has to go round what the one-level pair passes over, side by side fails, and
  the pair is stacked below the ceiling (16 to 97 m in the rooms). Kept as a choice (below), not the default.
- *One level, the far branch dropping under the mains to its unit*: under the mains it is below the units' tops.
- *The liquid kit turned outward for a unit on the gas side* (its main level, its branch dipping under both mains): the
  step after the kit's 300 mm straight needs a 500 mm straight, which runs into the next station; in the corridor no
  such station survived as built.
- *Pricing each up-and-down (either line) and each U in plan in the network score*: Auto route then preferred a pair
  stacked below the ceiling (cassettes-6 went drainage-first, 29.7 m below the ceiling).

What changed:
- **The checks name every one.** "Pipe goes up and down" and "Path goes up and down" now cover the liquid line (a
  liquid's low point is an up and down there, never an oil pocket), each with a Fix: Auto route the system again
  (its units selected, preview first; `reroute-refrigerant`).
- **A side-by-side network Auto route is growing keeps its level.** A kit proposal that failed at a station retried
  "the next corridor", which re-levelled the whole growing network into a stacked pair; one below the ceiling could
  then win. Now that recovery finds no other corridor (`networkPipeLevels.ts`, growingFlat), and the proposal no
  longer retries at all on such a network.
- **Route defaults, "Side by side, liquid lower: no dips (deeper void)"**
  (`pairArrangement: 'liquid-under'`, `sideBySideLiquidOffsetMm`): each line on one level all along, the liquid the
  insulated radii and 75 mm under the gas; a branch of either passes over or under the other line with nothing
  stepping. For voids with room over what is below (about 150 mm more than one level). Where it cannot reach every
  unit, Auto route says so, stacks the pair, and points to one level.
- **Plan U's counted** (`planUturns`, metrics `planUturnCount`; not priced: a branch leaving its kit's outlet back
  towards its unit is one).

Verified (11 November): unit tests for the checks, the level planner (a growing pair keeps its level; the pair with the
liquid lower kept and pinned), Auto route with the liquid lower (a void with room: no up and down, nothing touching)
and the plan-U count; HVAC, VRF rules and live-check suites 2732 passed. Golden master: the six refrigerant buildings
give the same networks as before (pipes, bends, risers, kits, drains, clashes), re-recorded for the new count and two
fewer candidates tried on building-as-drawn and mixed-3x3-c6. In the app (`D:\claude-tmp-vrf-check\pipe-no-u.mjs`,
10/10): the corridor building on one level, every unit side by side, the gas never up and down, the checks naming the
liquid's dips with the Fix (which starts Auto route on the system); then Route defaults "Side by side, liquid lower":
gas 2835, liquid 2690, every unit, no path up and down, the checks naming none; Auto route about 19 s each.

## The mains kept low: on two levels (12 November 2026)

The request (11 November, three 3D pictures): the layout above is not site practice. With the pair high under the
slab every unit gets two risers and the liquid dips at every branch. Two arrangements were asked for instead, both
with the mains low, plus soft copper after the last refnet joint and drains from standard PVC fittings (plan:
`pipe-levels-flex-copper-pvc-fittings.md`). This is the first step: **the pair on two levels, low in the void**, now
the default; the level gap adjustable; and what it took to make the low pair reach its units past the ducts and the
drains.

What changed:
- **Route defaults, "Auto route lays the pair"**: *On two levels, low in the void* (the default), *On one level, high
  in the void* (the layout above), *Stacked, from the units' levels*. On two levels, two more figures: the level gap
  between gas and liquid, at least (0: the insulations just clear of each other by the gap between pipes; never taken
  as less than touching) and at most (300). `pipeRoutingSettings.ts` (`pairArrangement`, `pairLevelGapMinMm`,
  `pairLevelGapMaxMm`), `pairLevelGapMm` in `networkPipeLevels.ts`. A drawing saved with the old default is read as
  two levels.
- **The levels are chosen, not fixed** (`twoLevelCorridor`, `autoRouteNetwork.ts`). Candidates come from the units'
  own connection levels: each line at a connection level, or two full bends off one, or the level gap off the other
  line. Kept: above the ceiling with its clearance; under the soffit with 150 mm left over the pair
  (`DRAIN_PASS_OVER_MM`: a drain has to cross over it); the gap within its limits; every unit in reach (a hard-copper
  step at a unit is nothing or two full bends); and, with the outdoor unit above the gas main, no unit's gas
  connection above it too (the main between them would be a low pocket). Of those, **the lowest pair**, then the
  fewest level changes (the gas's counted half as much again), the least vertical pipe, the smallest gap. For FDT28
  cassettes in a 2400 to 2900 void: gas 2468, liquid 2567: the liquid runs level into every unit, the gas rises
  141 mm at each; nothing dips, no path goes up and down.
- **Where it cannot be**: units whose connections differ by less than two bends (a cassette and a ducted unit, 63
  and 71 mm) have no such pair in hard copper; Auto route lays the pair on one level high in the void, as before,
  and says so. A unit the low pair cannot reach starts the high pair too (round "high"), then stacked.
- **A branch a drain crosses is raised, not hopped** (`branchAtOwnLevel`, `networkPipeLevels.ts`, used by
  `refrigerantHopProposal.ts`). A pumped drain starts near 2800 and falls 1:100, so it falls through the height a low
  pair runs at. A hop on a gas branch whose main lies under the unit's connection came down again and rose into the
  unit: a low point between, refused. Now a branch from a kit to an indoor unit that a drain crosses rises once after
  its kit's straight to the level the drain needs and stays there to its unit: one rise, one fall into the unit, no
  low point, two elbows fewer than the hop. It keeps that level when the network's levels are laid again. A line
  between two kits still hops; so does a branch the drain crosses on its kit's straight. Hops of a pair on two levels
  rise each line from its own level (the same rise for both sent the upper one into the soffit).
- **The drains decide** (`unifiedAutoRoute.ts`). Where the drains still find no clear way past the low pair (a
  clash, a hop that cannot be built, or more than one crossing to hop for five units), the same order is worked out
  with the pair on one level high in the void and compared, before any drainage-first layout; the answer says why.
- **The plan search goes on where the simple routes are all blocked** (`obstacleAwareOrthogonalRoute.ts`,
  `largeGrid`). It used to stop at its simple candidates once the grid of the obstacles' edges passed 6400 nodes:
  about 40 obstacles, and a ceiling void with ducts has hundreds. Where none of those candidates is clear, what blocks
  each grid node and edge is now marked once (each obstacle's own index ranges), a flood fill says at once when there
  is no way at all, and the same search reads the marks; lines closer than 5 mm are one. Only then: a route the
  simple candidates give is kept as it was (used everywhere, it changed networks that were fine, through the order
  units are joined). Auto route asks for it (`LARGE_ROUTE_GRID`: 700 000 nodes, 30 000 states).
- **A changed Route default is used** (`laidAlike`, `autoRouteNetwork.ts`). Auto route kept a network already in
  the drawing when a new one cost no less, so after changing the arrangement or the gap limits nothing happened. Now
  it keeps one only when it is laid as the settings ask (the same arrangement and, on two levels, the gap within the
  limits); with the same settings it is kept as before.

Measured: the golden test buildings (500 mm void):

| building | before (11 Nov) | now |
| --- | --- | --- |
| cassettes-4 | one level high 2815; 54.4 m, 56 bends, 16 risers | **two levels low 2468 / 2567**; 49.7 m, 38 bends, 6 risers; 4 drains |
| cassettes-6 | one level high 2815; 88.2 m, 94 bends, 28 risers | **two levels low**; 79.5 m, 62 bends, 11 risers; 6 drains, one branch raised over a drain (to approve) |
| building-put-right (the user's, 1 November) | stacked 2355 / 2215, **85.4 m of mains below the ceiling** | **one level high 2840, all in the void**, 7 of 7, 7 drains; 146.7 m (was 125.3), over the ducts |
| mixed-2x3-c4, mixed-3x3-c6 | one level high 2840 | the same arrangement (no hard two-level pair for cassettes with ducted units, said); +0.7 % pipe each: a branch route found where none was, the network grown a little differently |
| building-as-drawn | one level high 2840 | the same network (a message more) |
| ducted-1x5, 3x3, 1x11 | ducts only | unchanged |

The corridor building (ten cassettes, five rooms each side of a 2 m corridor, as in the screenshots), in the app
(`D:\claude-tmp-vrf-check\pipe-levels.mjs`): 15 of 15. Pipes only: every unit on two levels (gas 2468, liquid 2567), no path up and down, the checks naming none; the least gap typed as 120: laid again at gas 2468 / liquid 2689; one level high asked: laid again at 2815; with a floor gully and drains ticked: every unit low, all 10 drains (pumped), nothing below the ceiling, no clash; the one drain crossing a branch raised (gas 2468 up to 2777, down into its unit at 2609; liquid 2567 / 2773 / 2567), approved and applied, the checks naming no up and down; a branch dragged sideways stays connected. Auto route 13 to 18 s (pipes), 50 s with drains.

Limits, said plainly:
- In a 500 mm void the drains fall through the whole height a low pair can run at; with hard copper the pair cannot
  sit low enough to pass under them everywhere, so a crossing is a raised branch (to approve, as a hop) or, where
  that cannot be built, the high pair. Soft copper branches (next) let the pair sit lower; one level at the bottom of
  the void (the other arrangement asked for, after that) lies under nearly every drain.
- A void full of ducts (the test buildings' reach 2780 to 2840 under a 2900 soffit) leaves a low pair only the way
  round them; with these units' connection levels (cassettes with ducted units) there is no hard-copper two-level
  pair at all, and the pair is high.
- A raised branch keeps its level even if the drain is later taken away (as a hop did).
- The 12 "Branch too close to a fitting" errors the checks show on these networks were there before (the kit's
  300 mm straight against the 500 mm joint spacing of the fallback profile); not changed here.

## Soft copper from the branch kit to the indoor unit (12 November 2026)

Part B of the same request: after the refnet joint, soft (annealed) copper as a fitter runs it from a coil: smooth
bends, an offset where the level changes, no elbow brazed near the unit. On by default, for tube up to 15.88 mm.

What changed:
- **Route defaults**: "Soft copper from the last branch kit to the indoor unit: formed bends, no elbows" (on) and
  "…for tube up to" (15.88 mm). `pipeRoutingSettings.ts` (`softCopperBranches`, `softCopperMaxDiameterMm`).
- **The rule** (`softCopper.ts`): a line from a branch kit's outlet to an indoor unit's connection, its tube within
  the limit, is soft copper all along (`segmentMaterials` flexible, `fieldBendConstruction: 'formed-tube'`, marked
  `softCopper`). Mains, lines between kits and larger lines stay hard (the line from the last kit to the furthest
  unit keeps the main's size, 19.05 mm gas, and stays hard). The rule is applied wherever a line's levels are laid
  and where a kit splits a run (`copperAsRuled`, `branchKitProposal.ts`: a piece that has become a main is hard
  again and laid again). A line whose bends were chosen by hand keeps its choice.
- **Formed offsets** (`formedOffset.ts`, `buildNetworkLevelRoute` `formedEnds`): a soft line's level change is two
  formed bends with a sloped straight between, in place of a plumb step of two elbows: at 45 degrees where the
  straight has room, steeper where it has not, never tighter than the bend radius allows (for an offset h at
  centreline radius R the least run corner to corner is (2R - h) sqrt(h / (4R - h)); from h = 2R up it may be
  plumb). The bend radius is the insulated diameter (as the 3D sweep and the clash check use it): about 60 mm for
  9.52 and 67 mm for 15.88, over 4 times the tube.
- **Grown in hard copper, made soft once grown** (`softenBranches`, `softenedLine`). Where the network's lines go
  is chosen exactly as without soft copper (with soft copper during the growth the network scored differently and
  grew other shapes, one of which left no drain a way past). Once grown, each branch is laid again in soft copper and
  the network checked as the final check does; a soft line in a clash the hard network did not have goes back to
  hard. With drains in the same run, pipes and drains are designed in hard copper and the branches made soft at the
  very end, checked against the drains and ducts too (`softenSelected`, `unifiedAutoRoute.ts`), so the drains find
  their way past the same pipes as before.
- **A branch raised over a drain** (step A1) is plumb off its kit and formed into its unit; where it steps off its
  kit is searched, as close to the crossing as it can be and else nearer the kit, for a station clear of every other
  line (the step goes through the network's other level), and kept when the levels are laid again.
- An existing network with soft branches is kept, as before, when Auto route runs again with the same settings (its
  sloped legs were refused by the keep check); soft copper is clipped every 1 m (it sags), hard as before.
- Where the pair went high (its liquid dipping at the branches) the drains-first layout is compared too.

Measured: the golden test buildings give the same networks as step A1 (same levels, lengths, bends and risers counted on the network as grown; nothing below the ceiling; every drain), with the lines from the kits to the units soft copper: cassettes-4 7 of 14 lines, cassettes-6 11 of 22, mixed-2x3-c4 11 of 22, mixed-3x3-c6 17 of 34, building-put-right 13 of 26, building-as-drawn 13 of 26 (the rest: mains, lines between kits, and the 19.05 mm gas to the furthest unit). Ducted cases unchanged.

In the app: 16 of 16 on the corridor building: 19 lines formed; elbow pairs left only at the outdoor unit's riser and on the furthest unit's 19.05 mm gas; the gap, one-level and drains steps as before (the drain crossing still a raised branch, approved and applied, the checks naming no up and down).

Not done here: a bill of materials by coil length (the BOM panel lists supports and penetrations, no copper yet).

## Re-audit of the low mains and soft copper (13 November 2026)

The user asked for the work so far to be audited again end to end and its problems solved. Found (most serious
first): the user's own building still got the high mains with liquid dips; every branch pipe was drawn at the program's
default size (15.88 / 9.52) whatever its unit; joining a unit by hand turned other pipes soft; the pipe tool's Hard
copper was ignored at a branch kit; the pipe card's bend choice did not hold; changing the soft-copper setting and
running Auto route again kept the old network; with drains the reported numbers were those before softening; one
building twice as slow since the low mains; an error "Adjacent joint spacing 300 mm is below 500 mm" on every network.
Plan approved the same day: `C:\Users\idang\.claude\plans\audit-a1-b-fixes.md`.

### Step 1: one rule for a pipe's copper

- A pipe's copper is decided when it is made and kept afterwards. Laying a network's levels again keeps every line's
  copper (`applyPreparedNetworkPipeLevels`, networkPipeLevels.ts): a soft line's level changes are formed offsets, a
  hard line's plumb steps. Before, the soft rule was applied to every line laid again, so joining one unit by hand
  turned three existing hard branches soft (measured on a network made with soft copper off).
- Who decides: Auto route (grown hard, branches made soft once grown, as before); a kit's connection to a unit
  (`buildBranchKitConnectionElements`: the Route defaults' rule, unless the pipe tool draws in Hard copper, which the
  proposal now carries as `connectionCopper` and checks its route with, so what is offered is what is built); a kit
  splitting a pipe (`halvesAsRuled`, branchKitProposal.ts: the half to the unit keeps the pipe's copper, a soft half
  that has become a main between two kits is hard).
- The pipe card's "Socket elbows" on a soft pipe makes it hard copper, its level changes laid again as plumb steps with
  elbows (`hardenedLine`; refused with the reason where a step has no room for two elbows); "Formed bends" on a hard
  pipe keeps it hard with formed bends. Both mark the line `fieldBendConstructionChosen`: no rule changes it later
  (the mark was read by the rule but nothing set it).
- Auto route records on each element the soft-copper settings it laid the network with (`autoRouteNetwork.copper`)
  and keeps an existing network only if each branch is of the copper the settings now make it (`copperAsLaid`): with
  soft copper turned off, or on, a network laid otherwise is laid again (before, it was kept). A hard branch where the
  rule says soft is how a soft shape that would clash is kept: as laid when the record says soft copper was on.
- With drains in the run the pipe planner is told to leave the softening to the end (`softenLater`) instead of being
  given soft copper off, so the record says what the user set.

Tests: softCopperBranches.test.ts (a unit joined by hand changes no other line; drawn in Hard copper its connection is
hard; a network laid with other soft-copper settings is laid again, with the same kept; the card's socket elbows on a
soft branch). Test buildings: the same networks; every Auto-routed element now carries the copper record.
