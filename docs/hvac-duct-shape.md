# Duct shape in big halls: bends, offsets, loops

The user, 27 November 2026, with a screenshot of Auto route in a 94 × 65 m hall (one unit, DU-1; about 90 diffusers):
"what do you think about your duct generarion. it seems that there are unnecessary bends, and application of 45 or 30
offset are not to see. also unnnecessary duct path has also been generated. so do the necessary things to fine tune
those things". Planned and approved the same day (plan file `modular-imagining-turtle.md`), in five parts: a proof set,
the zones' inlets, a tidy pass over the finished design, angled offsets beside take-offs, small steps taken by the
runout. This file is the record.

## The proof set (part 1)

The user's hall is not among the saved drawings (it lives in their browser), so it was rebuilt from the screenshot
(`D:\claude-perf\scenes\hall-1127-rebuilt.json`): the plan's scale read off its rulers (71.2 mm a pixel, both ways),
every diffuser found by matching one of them (89; a green square nothing runs to left out), Open Space's IntelliPak-50
on the roof where DU-1 is (its supply opening at the screenshot's SA), Open Space's settings and diffuser type. Auto route
lays it as it laid the user's: a zoned split main across the hall, 37 zones, branches up and down, loops and square
steps where the screenshot has them.

Measured (Auto route, ducts only, bare; each drawing's settings read as the app reads them; one thread under Vitest):

| Drawing | Runs | Square steps | Angled steps | U-turns | Duct beyond the straight-and-square path | Faults | Doubling back | Fed from behind | Winding |
|---|---|---|---|---|---|---|---|---|---|
| The user's hall, rebuilt | 97 | 17 | 3 | 17 | 5.8 % | 50 | 22 | 11 | 0 |
| Open Space | 68 | 17 | 2 | 14 | 14.7 % | 54 | 28 | 8 | 2 |
| RTU-50 room | 53 | 0 | 0 | 0 | none | 21 | 20 | 0 | 0 |
| Room 2 | 55 | 0 | 0 | 0 | none | 46 | 8 | 0 | 0 |
| TJM room | 34 | 0 | 0 | 0 | none | 35 | 10 | 0 | 0 |
| The user's hall of 22 November | 31 | 0 | 0 | 0 | none | 0 | 0 | 0 | 0 |

Vitest runs Auto route at about half the app's speed: the rebuilt hall took about 300 s there and 184 s in the app's
worker, against the unit's 300 s safety net (`autoTimeBudgetMs`), so in Node its search could be cut short where the
app's is not. The hall is measured with the limit at 600 s, before and after. Even so, the request the app sends
(captured, replayed in Node) gives a slightly different hall design in each (before the tidy pass: 24 runs doubling
back in the app, 22 in Node). Nothing in the duct search reads the clock below the limit and each repeats its own answer
exactly; the cause was not found. The app's own result is the one checked.

The zoned designs (diffusers placed freely, more than the tree router takes at once) carry the loops and the square
steps; the whole-hall layouts (a regular grid) do not. RTU-50's doubling back is its layout's: its main runs across the
collar's side of the unit, so the diffusers past the unit are reached by going away from them first; it is not a loop
at a diffuser.

## What causes it

1. A zone may turn a square diffuser's inlet to face its duct, but its first run is judged from where it leaves the
   main only after it is routed; a tree that comes at the inlet from behind is only sorted last, never learnt from
   (`optimizer/zonedDesign.ts`, `solveZone`). Open Space: 42 inlets turned, 8 still fed from behind.
2. Doubling back is not held against a zone's tree at all ("from its take-off a zone often must").
3. Zones are routed one after another, each clear of the ducts of the zones before it: later ones go round them.
4. The angled-offset pass leaves a step square where a take-off is on one of its three legs (16 of Open Space's 17).
5. Nothing looks at the finished design to feed a diffuser from a duct that passes close by.

## Part 2: the zones' inlets (tried, not kept)

Counting a zone's tree that feeds its first terminal from behind as an error, and learning from it (that way into the
terminal forbidden), brought Open Space's diffusers fed from behind from 8 to 5 and the rebuilt hall's from 11 to 2,
but changed the zones' trees enough to change the whole design: Open Space went from 54 faults to 68 (hangers with no
straight to hang from, 15 to 31; a different main, 1950 × 550) and 7.5 % dearer; with the zone's own errors reported
as they are (the take-off not tried along or back for it), the rebuilt hall went from 50 faults to 63. Not kept; the
change is in `D:\claude-perf\duct-shape\part2\zone-behind-learning.diff`. The same diffusers are mended by the tidy
pass below, on the finished design, which is kept only where it is better.

## Part 3: the finished design tidied

`optimizer/designTidy.ts`, run on each service's best design (`withTidiedBest` in `ductAutoLayout.ts`, setting
`autoTidyDesigns`, on): with every duct of the service laid, each terminal reached badly (doubling back to it, from
behind its inlet, winding, a U-turn on the way: `doublingBacks`, the plans' approach issues, `windingIssues`,
`uTurnMm`), worst first, is fed again from the nearest duct of the system: a take-off on that duct's side facing it, at
its foot or up to 1.5 m either way along, clear of the take-offs already there; the branch built as every layout builds
its branches (`buildBranch`, its inlet side chosen; the take-off's fitting by its first section and its parent's); kept
only where it is clean (no error but a take-off too big for its parent as it is, which the sizing then judges; no more
hangers it cannot have than the duct it replaces had), shorter than what it replaces, its parent no worse, nothing it
passes through, no doubling back to it. A terminal on a branch of its own: the branch goes; at the end of a branch that
feeds others on the way: the branch is cut back past its last take-off and capped, far enough past it to be hung there
(the take-off's hanger clearance, a seat, the cap's joint clearance: `takeOffHangerClearanceMm` in `ductSupports.ts`).
The design is then sized again (as the options were, trunk heights tried) and verified as a whole, and kept only where
it has no error more, and fewer faults (its hangers' and its sections held narrower than their rule counted, as the
review counts them) at no more cost over its life, or as few for less (a U-turn gone is no fault less, only duct);
where the whole finds an error the parts did not, the changes it is on are left out and the rest judged once more; a
change the sizing left with more hangers it cannot have than the duct it replaced (the parent resized, its hangers off
the new take-off) is left out too, and the rest kept where it is then good enough, or better still than the whole (the
rebuilt hall in the app: 11 changes came out a fault more for 1,700 less over its life and were refused as a whole;
without the 5 the sizing left unhung, 4 faults fewer). 20 s at most a service; a branch that could not be shorter than
what it replaces or the best found (the straight line from the parent's wall to the terminal, less its half diagonal
and 300 mm for its spigot) is not built (Open Space: 450 branches built a pass, 290 with this; the same design).

Found in the app (the rebuilt hall routed on :3000): the first version was refused there. Each cut ended 250 mm past
its take-off, too short to hang between the take-off's 150 mm hanger clearance and the cap's 150 mm joint clearance,
and the review counted a fault for each; on the design the browser makes (not quite the one Node makes, above) the
faults mended and the hangers lost came out at one fault more, so nothing was kept (50 faults, as without the pass).
Now the cut leaves a seat, a new branch may have no more hangers it cannot have than the duct it replaces, a U-turn
marks a terminal too, and the changes the sizing left unhung are left out before the whole is refused. The app, on
the rebuilt hall: 50 faults → 45 (doubling back 24 → 21, from behind 11 → 9), first cost 75,101 → 74,463, 6 diffusers
fed again; Open Space as in Node below.

Not done here: a terminal at the end of a split's branch, or of a plenum's spigot.

## Part 4: angled offsets beside take-offs

`ductAngledOffsets.ts`: a take-off on the leg before or after a sideways step stays where it is in the room (one on the
leg after has its station moved back by half the run-on, as the leg's start moves on), the new corners clear of it; a
step with a take-off on its own leg stays square. While a service's options are compared, a step beside a take-off
stays square as before, so the same design is chosen: made at an angle on the design chosen (and its tidied branches),
kept where it adds no error, no section held narrower than its rule and no fault (`angledOffsetOption`, `besideTakeOffs`).
Tried first on every option compared: the rebuilt hall's choice moved to a design 34 sections narrower than their rule,
cheaper for its offsets (81 faults); that is why it is made on the chosen design only.

## Results (parts 3 and 4)

Measured as in part 1 (bare, each drawing's settings as the app reads them, Vitest, the time limit at 600 s); before is
the code as committed before this work (872dc86). Faults are the review's (`routeFaults`).

| Drawing | Faults | Doubling back | From behind | Winding | U-turns | Square steps | Angled steps | Extra duct | First cost |
|---|---|---|---|---|---|---|---|---|---|
| The user's hall, rebuilt | 50 → 44 | 22 → 19 | 11 → 9 | 0 → 0 | 17 → 8 | 17 → 10 | 3 → 9 | 5.8 → 3.5 % | 75,268 → 74,467 |
| Open Space | 54 → 37 | 28 → 21 | 8 → 5 | 2 → 1 | 14 → 7 | 17 → 9 | 2 → 8 | 14.7 → 7.0 % | 34,473 → 33,328 |
| RTU-50 room | 21 → 21 | 20 → 20 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | none | 25,457 → 25,457 |
| Room 2 | 46 → 46 | 8 → 8 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | none | 13,200 → 13,200 |
| TJM room | 35 → 35 | 10 → 10 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | none | 8,763 → 8,763 |
| The user's hall of 22 November | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | none | 10,167 → 10,167 |

Hangers the review cannot place: the rebuilt hall 16 → 15, Open Space 15 → 10. The four drawings laid whole (a regular
grid) come out exactly as they were, their doubling back with them.

Time: Open Space under Vitest, the code before and after taken in turn, twice each: 123 s → 136 s (+11 %). The pass
runs on each design the unit compares (rectangular throughout, and a rectangular main with round branches), so twice a
service for rectangular ducts.

The golden master (its benchmark set) is unchanged. The faulty layout of the user's hall of 22 November that
`routeFaults.test.ts` routes (its whole-layout search left out) has one duct fewer doubling back, 20 → 19, from part 4;
the pass feeds none of its diffusers again.

Not met of the plan's targets for Open Space: U-turns 0 (7), from behind 0 (5), winding 0 (1), doubling back 5 or fewer
(21), square steps 3 or fewer (9), extra duct 5 % or less (7.0 %). The pass feeds a terminal again only from a duct
within 5 m that gives it a shorter branch with no error, no clash, no doubling back and no more unplaced hangers; of
Open Space's 33 terminals reached badly, 8 have one. Why the other 25 have none was not looked into terminal by
terminal. A step stays square where a take-off is on its own leg, where its angled run-on would not clear the
take-offs beside it or what is in its way, or where it would add an error, a section held narrower or a fault
(`angledOffsetOption`); which of these holds each of the 9 was not counted.
