# Auto route performance

## 8 December 2026: a zone's router question answered once

The user asked on 6 December whether Python or another "advanced way" would make Auto route faster and more accurate,
and chose: faster, but never technically worse. A study first measured where the time goes and what each idea would
give (the route lab, `D:/claude-perf/route-lab`, its report `report/step1-report.md`): the tree router is 26–90 % of
the duct time on the saved drawings. The same search in plain Python was 7 times slower than the JavaScript the app
runs (in compiled C, twice as fast), so the language was never the lever.

**What the study found reusable, exactly:** the zoned designs (large halls, and units whose own trees found nothing
clean) route every zone with the tree router, plan after plan, round after round, and again in the unit's second
design. The same zone at the same take-off, with the same surroundings and cuts, asked the router the very same
question again: every call's whole question was fingerprinted (`routeCallKey` and every grid array), and every
repeated question had got exactly the same answer.

**What changed:** `zonedDesign.ts` asks the unit's share of router answers (`routeCallShare.ts`, which already answered
the unit's own router calls in its second design) before solving a zone: a question asked before gets that answer (a
deep copy whose terminal ends are the asking zone's own), else it is solved and kept, unless the deadline cut a repair
round of it. `ductAutoLayout.ts` hands the unit's share to the zoned designs, so the second design is answered from the
first; without one, `zonedDesigns` keeps its own. `routeCalls: null` asks every question anew (the tests).

**Measured** (Node, no time limit, on the charger, before and after taking turns; every design identical, the whole
proposal compared):

| Drawing | Before | After | Questions asked again |
| --- | ---: | ---: | ---: |
| Frame hall | 152.6 s | 115.2 s | 496 of 1,039 calls |
| TJM room | 90.1 s | 79.2 s | 213 of 1,070 |
| RTU-50 | 612.9 s | 569.9 s | 97 of 1,457 |
| Ducted 3x3 | 44.2 s | 42.9 s | 111 of 277 |
| Mixed 3x3 + cassettes | 43.4 s | 42.1 s | 111 of 277 |
| Mixed 2x3 + cassettes | 28.7 s | 27.9 s | 74 of 184 |

The hall of 27 November asks no question twice (0 s to gain). The share holds at most 13 MB of grids (RTU-50: 349).

**Not reused, by design:** most calls that look alike (the same grid, the same answer) differ in the price of pressure
(the zone's three price factors) or in a cut learnt: other questions that happen to get the same answer. Nothing but
solving them says so.

**What the study found does not pay** (measured on the user's room of 1 December, its 12 supply calls that never find
a clean tree, 556 s): a goal-directed search with a simple bound would still settle 95.7 % of the states; branching on
both runs of a conflict (30 solves a call) found no clean tree either; a cost floor (λ = 0, no doubling-back price)
held on every one of 460 built options but is only 30–64 % of the winner's cost, so it proves no call useless. The
router's growth pass ported to Rust gives the same values and decisions on 12 passes of that room; native it takes
104 ms where the JavaScript takes 145 (96 with every bounds check removed): 1.4 to 1.5 times as fast, before what
WebAssembly in the browser costs over native, and that pass is only part of the router's time.

**Tests:** `zonedDesign.routeCalls.test.ts` (the same designs with the share as with every question asked anew; the
unit's other design answered from it, nothing solved again).

## December 2026: one unit no longer takes half an hour

The user's room of 1 December (one MHI FDUM140 ducted unit, 9 supply diffusers and 6 return grilles spread over a
31.2 × 21.3 m room, insulated ducts, the default shape) ran in Auto route for over half an hour while the bar said
"about 3 min left". The room, rebuilt from their screenshot, is `D:/claude-perf/scenes/user-room-1201.json`.

### Why it took so long

1. **The time per unit was not per unit.** Each design of a unit had five fresh minutes of its own: the default shape
   designs a unit twice (rectangular throughout, then a rectangular main with round branches); a unit with no clean
   insulated design was designed again bare (twice more); a unit left undesigned was designed again turned, and once
   more (up to twelve designs). Some steps never read the clock at all: the starting layouts, and the first round of
   every tree-router call.
2. **The search is heavy in a big room with spread-out terminals.** Each terminal brings grid lines for every runout
   position on each of its four spigot sides (3,469 grid nodes here; a row of diffusers shares its lines). The tree
   router there never found a tree free of conflicts in its 16 repair rounds, call after call (about 50 s a call in
   Node), and the "rectangular throughout" router ran feasibility round after round (about 40 s each).
3. **The bar expected 35 s** for this unit (its terminal count), and past that said what the time since the last
   word suggested.
4. On the user's laptop the tab was in the background, which Edge runs in efficiency mode (idle priority), with about
   0.5 GB of memory free.

### What changed

| Part | Where | What |
| --- | --- | --- |
| Route search | `obstacleAwareOrthogonalRoute.ts` | Reads what blocks each grid edge from marks made once per search (the large-grid search's marks), instead of asking every obstacle at every step. Where the marks could answer otherwise (an obstacle thinner than the search's tolerance, two grid lines closer than it) each step asks the obstacles as before. `checkEverySegment` runs the old way, for the test that holds the two equal. |
| Tree router | `optimizer/steinerArborescence.ts` | Each layer's edge prices worked out once (the same products), the edges blocked for a terminal set as a table, the straight walks of the take-offs written out (nothing allocated per state), the elbow helper made once per pass. The order of every sum and of every heap operation is unchanged. |
| Shared answers | `optimizer/routeCallShare.ts` | A unit's second design takes the first design's tree-router answers where it asks exactly the same question (context, settings, every grid array, prices, cuts, options), and only answers given before their deadline. A deep copy, its terminal ends the asking design's own, down to the order of its keys. |
| One time per unit | `ductUnitClock.ts`, `ductAutoLayout.ts`, `ductAutoRoute.ts`, `unifiedAutoRoute.ts` | The unit's design time is counted over every design and every pass (as placed, the second pass, units turned). The first of the two shapes searches within its share (65 %; a large unit's 90 % or 55 %), the second has the rest. No router call starts past it, nor a set of starting layouts. No bare design and no pass with units turned after a unit ran out of time (the units a turn would have helped say so). |
| The bar | `autoRouteProgress.ts` | Never more is said left of a duct unit than its time left (`limit`, which the engine now sends) and 30 s for its last checks. |

The tidy pass keeps its own 20 s allowance per service, as before.

### How the designs were kept the same

Every check compares the engine as it was (a snapshot of the tree on 1 December, served to Vitest by a config, the
working tree untouched) with the engine as it is, on the same inputs:

- **Route search:** 30,000 random scenes (obstacles of no width or a hair wide, grid lines a hair apart, route filters,
  small grid and search limits, the large-grid search): the same route every time. In the suite:
  `obstacleAwareOrthogonalRoute.marks.test.ts` (1,000 scenes against `checkEverySegment`, and a weaving detour).
- **Tree router:** every call of a 3-unit drawing (286) made again on the old router with a fresh memo: the same trees,
  model costs, repair rounds and grid usage. Every answer the second design took from the first (9) solved again: the
  same, down to the order of its keys. In the suite: `routeCallShare.test.ts`.
- **The room, the clock out of the way** (an hour a unit): the old and new proposals identical, all 17 runs, sizes,
  turned spigots, costs and faults.
- **Golden master:** all 9 buildings, the old and new results identical byte for byte, and both equal to the recorded
  fingerprints. The golden master freezes the clock, so no limit plays a part in it.
- **Saved drawings, the clock out of the way:** the two-unit office (crossovers), the two rooms of 10 November, the
  put-right office, two diffusers, the access doors, the hall of 22 November, the TJM room (24 diffusers, zoned) and
  the rooftop room of 19 November: all 8 proposals identical.
- **Chrome:** the app's own request for the room, the old and new bundles, both rounds: the same answer.
- **One time per unit:** `ductUnitClock.test.ts` (no router call in either design once the time is gone; both
  routers with it), `insulationFallback.test.ts` (the bare design shares the insulated one's deadline; none after a
  time-out), `autoRouteProgress.test.ts` (the bar's limit) and the recorded runs replayed unchanged.
  `userRoomTimeLimit.test.ts` runs the user's room itself (`__fixtures__/users-room-1201.json`) at 30 s a unit: no
  router call starts past the unit's time, the unit is laid and says it was cut short, in 40 s. On the engine as it was
  the same test fails: its second design started a router call 41 s in, and the run took 143 s.

- **The whole engine suite** (four parts, one worker), the golden master, the put-right scenes, the engine's and the
  web app's types and the lint of every file changed: green, but for three tests of other work not yet committed when
  this was done (Propose terminals' sizes, the room layout planner), which fail the same on the engine as it was.

Where the search does run out of time, its design may differ from before: that was already so (it depended on the
computer's speed), and now the cut comes at the unit's own limit.

### Timings

The room in the real app (dev server on :3000, the page in front, as the user ran it: insulated, five minutes a
unit, the default shape): **222.8 s and 225.8 s**, the same design as the reference (17 runs, cost 9,525), one fault
as before (a hanger near a fitting). The user's run of it took over half an hour.

The room with the clock out of the way (an hour a unit), Node: the engine as it was about 999 s, as it is 658 s, the
same proposal. Where the time went:

| Step (Node) | Before | After |
| --- | ---: | ---: |
| Starting layouts, supply (first design) | 44 s | 16 s |
| Supply rect router (3 calls, 16 repair rounds each, no tree) | 164 s | 158 s |
| Supply "rectangular throughout" router (feasibility rounds) | 467 s | 402 s |
| Second design's supply router | 199 s | 3 s (shared) |

Timings of single Node runs on this laptop vary by about 15 % (the same old engine took 192 s and 164 s for the same
step in two runs): the Chrome comparison below takes turns.

Chrome, the engine bundled as a production build does, the app's own request for the room (five minutes a unit),
taking turns, the order swapped:

| Round | Before | After |
| --- | ---: | ---: |
| 1 (before first) | 471.7 s | 217.9 s |
| 2 (after first) | 466.8 s | 218.8 s |

About 2.15 times as fast, and in both rounds exactly the same answer (the harness compares the whole result). Part of
it is the time per unit: the first shape's search now stops at its share of the unit's five minutes (195 s), where
before it had five minutes of its own; the second shape, which this room's answer comes from, still finishes.

What the bar said in the app (every 5 s): "about 4 min", "3 min", "2 min left" over the first two minutes (bar 2 % to
50 %), then, the router silent for over a minute, its estimate grew past the unit's limit and the limit stood in its
place ("about 4 min", "3 min left": an upper bound, about twice the real time left), then "about 1 min left" and the
answer. It no longer says "3 min left" for half an hour; in the middle of a long unit it may say more than is left,
never more than the unit's limit allows.

The golden master's nine buildings (Vitest, the clock frozen, so no limit in play) took the same or a little less:
building as drawn 176 → 141 s, put right 187 → 173 s, one unit of 11 + 11 terminals 118 → 99 s, the rest within a
few seconds.

### What is left, and what more speed would cost

- **The tree router's shortest-path passes** are now most of the time (about 60 % of the room's). Their heap pops
  states in an order that also decides between routes of exactly equal price; any faster heap, or skipping the many
  states that lead nowhere (those part-way along a long straight), may choose the other of two equal routes. The
  designs would be as good, but not always the same. Not done: the standard here is the same designs.
- **The two shapes' designs in parallel** (two workers) is exact, but the duct design runs synchronously from end to
  end and would have to become asynchronous; in this room the second design is already short (its router answers are
  shared), so it would gain little here.
- **The bar's expectation** of a duct unit still comes from its terminal count (35 s for this room). A spread-out
  room's grid is what makes it slow; the bar now never says more than the unit's limit, but before that it can say
  too little, and in a long silent router round too much. Fitting the room's spread needs recorded runs of such rooms.
- **On the user's laptop:** a tab in the background runs in Edge's efficiency mode, at idle priority; with the tab in
  front (or `localhost` on Edge's never-sleep list) Auto route has the processor it needs.

## October 2026: the same answers, two to three times as fast on large drawings

Auto route took longer the more units and terminals a drawing had. On the user's building it now
takes a little over a third of the time and gives exactly the same preview. It shows its progress and
each service as it finishes, reuses what has not changed, and no longer gives another design on a slower
computer.

In the real app, both versions built with `next build` and served with `next start`, in the real page,
taking turns, the median of three rounds:

| Drawing | Original | Now | Speed-up |
| --- | ---: | ---: | ---: |
| The user's building, put right (7 units, 23 terminals) | 81.2 s | 30.2 s | 2.7× |
| 3 ducted units (3 + 3 terminals each) and 6 cassettes | 108.7 s | 51.2 s | 2.1× |
| 4 cassettes | 9.8 s | 7.4 s | 1.3× |

The rest was measured on bundles of the same code on a bare page, a more repeatable bench that covers more
drawings. A run there is quicker than in the real page, and these runs were in a cooler hour of the same laptop,
so compare within a table, not across the two:

| Drawing | Original | Now | Speed-up |
| --- | ---: | ---: | ---: |
| The user's building, put right (7 units, 23 terminals) | 58.2 s | 20.0 s | 2.9× |
| The user's building, as drawn | 79.4 s | 32.3 s | 2.5× |
| 3 ducted units (3 + 3 terminals each) and 6 cassettes | 77.1 s | 34.8 s | 2.2× |
| 2 ducted units (3 + 3 each) and 4 cassettes | 26.4 s | 15.0 s | 1.8× |
| 6 cassettes | 38.6 s | 19.3 s | 2.0× |
| 4 cassettes | 7.5 s | 4.7 s | 1.6× |
| 3 ducted units (3 + 3 each), ducts only | 19.1 s | 13.1 s | 1.5× |
| 1 ducted unit (5 + 5), ducts only | 8.7 s | 4.8 s | 1.8× |
| 1 ducted unit (11 + 11), ducts only, routed in groups | 27.3 s | 20.2 s | 1.4× |
| 5 ducted units (4 + 4 each) and 8 cassettes | 131.4 s | 72.2 s | 1.8× |
| 8 ducted units (4 + 4 each) and 12 cassettes | 138.3 s | 59.3 s | 2.3× |

Real Chrome on a Ryzen 7 7730U (15 W, 8 cores, 16 threads) on its charger, production-style bundles,
the exact requests the app sends, the median of three rounds run back and forth (the two largest:
one round).

The dev server is as quick as a production build (28.8 s against 30.0 s on the building, in one rotation
with the bare page's 23.9 s). Why the real page is slower than the bare page was not traced. It is not the page's
own thread, busy for about a tenth of a run (3.4 s of 30 s), and not the build's browser targets (below).

### Measuring this

- **In Chrome, not under Vitest.** Vitest runs this code about three times slower than Chrome and
  distorts what is slow: the first figure for the building (198 s) was Vitest's overhead.
- **Back and forth, not one set after another, and swap the order.** Other programs on the machine
  moved one step by 12 % between runs, and a first conclusion that the worker pool hurt small jobs
  (7.8 s against 4.8 s) was only that.
- **On the charger.** On battery this laptop runs at less than half the speed.

### What changed

| Phase | Commit | What | Rule for later work |
| --- | --- | --- | --- |
| P0 | 2ff5969 | Benchmark set, golden master, step timings | A change of answers is deliberate: record again, and say why |
| P1 | 0153b7d | A plan index (`spatial/boxIndex.ts`, rbush) for obstacles and services | Candidates come in list order; a box is padded by the test's clearance and a little more |
| P2 | 15b38de | Routing session (`routingSession.ts`): what is worked out from an unchanged element is kept for the run | Valid only inside an Auto route run, where planners never edit elements in place. A variant string holds every dependency, the active settings included. `ROUTING_SESSION_CHECKS=1` freezes values and recomputes each hit |
| P3 | 24f33d7, 9157c98 | The duct search no longer reads the clock to decide what to search; the time per unit is a true safety net (5 minutes) | No decision depends on the clock below the safety net. A saved 20 s (the former default) takes today's default |
| P4 | 931f11f, 99ab79e | Up to four workers (`parallel/`) run the refrigerant starts, with a spare one starting from the unit most often left out | A task is a pure function of its input, answers merge in the original order. Where workers cannot start, the tasks run in the run's own worker |
| P5 | f4981f4, 388e53a | Sizing frontiers kept as their steps (`duct/optimizer/frontierSteps.ts`), choices recovered when asked for | The forward pass and reconstruction share the candidate walkers: change one, both follow. A loss can be NaN: such a frontier adds nothing, and the tests for it must come first |
| | e094b49 | Corner finding and the drain search stop repeating small sums | |
| P6 | ee7f576, e50c8d0 | Progress bar and time left, services shown as they finish, Route again reuses unchanged steps | A step's key holds everything it reads. Apply waits for the final answer |

Duct sizing went to the workers in P4 and came back in 99ab79e: once P5 made it cheap, the two ways
take the same time (measured back and forth), and without it a run with no refrigerant starts no worker.

### How the answers were kept exact

Every case must give exactly the original preview: every duct, pipe, drain and fitting, every size,
connection, cost, score, warning and clash. Only generated ids are renamed, consistently, so a
reference between elements still has to match.

- **Original against new in real Chrome** (`bench-browser.mjs`), both bundled the same way, the same
  requests, compared with no tolerance: the 9 benchmark cases (27 runs), 36 variations of the options
  (duct shapes, fan speeds, single services, objectives, rates, rule profile, selection scope, grouped
  router, drawings that already hold an applied network), 18 requests from drawings of earlier real
  sessions, a project in the app, 10 requests captured while the canvas drivers worked in the real app, and
  the 2 larger buildings. No differences.
- **The real app** (`speed-check.mjs`): on the dev server, exactly the original's answer.
- **A real production build**, the page and the pool's workers as webpack emits them: all 9 cases equal the
  original's answer, and the original built the same way gives its bundle's answer on the 3 cases run on it, so the
  bundles speak for the app. The canvas driver (`auto-route-live.mjs`: progress, services as they finish, Route again, Apply, Undo,
  Cancel) passes 20 of 20 on it. The debug handle is compiled out of a production build, so these copies kept it in
  with a scratch webpack loader.
- **A computer 30 times slower** (a bundle whose clock runs 30 times fast): all 9 cases, exactly the
  same answer. The original changes at 3 times: it gives another design on the building as drawn.
- **Golden master** (`autoRouteCorpus.golden.test.ts`), recorded on the original code (2ff5969): 9 cases,
  in checked mode (every reuse recomputed) and split as for a pool of workers.
- **The old sizing next to the new**, through the whole HVAC test suite: 2,275 tests, every frontier value,
  reconstruction and failure reason identical (run once; the old code is not kept).
- **Property tests** of each frontier operation against the loop over the grid; the pool and its fallback
  (the pool's file missing, in real Chrome: the same answers).
- **The HVAC test suite:** 2,275 passed, 64 skipped.

Two blind spots this work found in its own checks: the golden master fixed `Math.random` while it drew
the scene too, so every wall and room had the same id (scenes are now drawn with distinct ids, recorded
again on the original code); and no benchmark case met a NaN loss, so a hang in f4981f4 reached the repo
until the full test suite met it on eleven diffusers (388e53a).

### Where the time goes now

On the building, on its charger: ducts 8.7 s, refrigerant 7.6 s, drains 3.3 s. The profile is flat: no
function takes over 6 %. What grows fastest with size is refrigerant: each start attaches the units one
by one and tries up to 24 stations for each, and starts cannot share what they work out across workers.

Left out of the plan, with the reason:

- **The three orders of a drain tree in parallel.** Their setup lives in closures, so a worker would have to
  repeat it (over a second each), for about 2 s gained on the building.
- **The rectangular and round duct router sessions in parallel.** They build and verify whole options, ids
  included, in the middle: much to move between workers, for about 2 s gained on the building.
- **A build for modern browsers only.** Next's default targets rewrite newer syntax for old browsers, in the workers
  too. Targeting Chrome and Edge 120, Firefox 121 and Safari 17 made the drawing page 50 kB smaller but Auto route no
  quicker: 32.0, 31.9 and 29.0 s on the building against 29.6 and 31.7 s, taking turns. (Measured on that one drawing;
  the rotation was stopped early when the machine ran short of memory.)
- **Speculating on more than one left-out unit.** In all three benchmark cases with a unit left out, the
  start needed first was the first spare unit; the others only slowed the rest. More than four workers gain
  nothing on this kind of laptop: with six, the same work took 2.1 times the CPU.

### Found on the way, fixed afterwards (they changed answers, so not in this work)

- **Two units unconnected on the building as drawn** and as advised: `autoRouteBuilding.test.ts` failed on
  those two cases, on the original code too. It started at b142c6d (27 October, field pipes start on the maker's
  stubs): 7 of 7 before it, 5 of 7 after. Fixed by keeping the main off the drain drops and laying it under the ducts when
  a unit is left out: see `hvac-network-level-research.md` and `condensate-drainage-design.md`. All 3 cases pass.
- **A flow residue dropped designs.** A run's airflow less its terminals' can round to just below zero
  (−7×10⁻¹⁴ m³/h with 54.54 m³/h shares), `velocityMs` gave NaN, and a design ending in a cap just past its
  last take-off was silently discarded, depending on rounding. Of ten common airflows split equally, 11 terminals
  round below zero on seven, 9 terminals on three, 7 terminals on one. The flow is now clamped at zero in `planSegments`.
  A ducted unit with 9 + 9 terminals in a test drawing gets the better supply design it had been losing (first
  cost 4,583 to 4,386, life-cycle cost 4,839 to 4,600, supply index path 27.7 to 20.7 Pa).

What the two fixes changed, against the original code in Chrome: of the 9 benchmark answers only the building as
drawn (5 of 7 units to 7 of 7, and 39.6 s to 28.2 s, as it no longer needs the second layout; the others took the same time
within noise); of the 36 option variants one, the put-right building with round ducts (another start won with
the main off the drop: all units connected either way, 10 m less pipe on each line); of the 18 earlier real drawings
none but a count of candidates tried on 2, whose left-out unit the new starts could not reach either. One state on the way
through the app's advice (the FDU224 turned, its terminals not yet added) still leaves 1 unit out: its 7-unit layout has a
drain against a gas main with no room for a hop, and a clash-free layout outranks a complete one with a clash, as before.
Once the terminals are added, all 7 connect.

### Repeating the measurements

The scripts live outside the repo, with the other canvas drivers (`D:\claude-tmp-vrf-check`, `D:\claude-perf`):

```bash
node D:/claude-perf/browser/bundle.mjs <drawing-engine root> current     # production-style bundles; NOMIN=1, SLOW_CLOCK=30
MODES=original:plain,current:pool CASES=building-put-right node bench-browser.mjs
MODES=current-dev:warm PROFILE=name node bench-browser.mjs               # a CPU profile taken in Chrome (unminified bundle)
node auto-route-live.mjs                                                 # what the user sees, on the real canvas
sh D:/claude-perf/prod-compare.sh                                        # old against new as real production builds, in the real page
```

`prod-compare.sh` needs the two builds on ports 3100 and 3101, in copies of the repo: `git archive`, `prod-links.ps1`
for `node_modules`, a copy of `.env.local`, `open-handle-loader.js` as a webpack rule to keep the debug handle, and for the
original `patch-prod-original.mjs` (a copy's `node_modules` links back to the repo's engine, so the original needs its alias).

In the repo:

```bash
AUTO_ROUTE_GOLDEN=verify npx vitest run src/components/canvas/hvac/autoRouteCorpus.golden.test.ts
AUTO_ROUTE_GOLDEN=verify ROUTING_SESSION_CHECKS=1 ...     # every reuse checked against a fresh value
AUTO_ROUTE_GOLDEN=verify AUTO_ROUTE_RUNNER=pool-like ...  # tasks taken as by a pool
AUTO_ROUTE_BENCH=1 npx vitest run src/components/canvas/hvac/autoRouteCorpus.bench.test.ts  # holds each case to a budget
```

---

## September 2026: refrigerant search verification

Date: 2026-09-08.

The performance changes preserve the planner's existing candidate generation,
candidate limits, retry order, feasibility rules, numerical tolerances, objective
weights, and tie breaking. They accelerate evaluation of the same search. The
planner still selects the best feasible candidate it explores; these changes do
not establish a global optimum or add manufacturer qualification.

### Changes

- Reuse normalized pipe entries and service terminal lists within one unchanged
  level-planning operation, preserving the original arithmetic order.
- Reuse projection metrics and use ordered station lookup. Conservative bounds
  skip only projection blocks that cannot improve or tie the current result;
  nonfinite cases retain the original scan.
- Reuse exact private clearance geometry, equipment adapter regions, and contact
  witnesses. Connection identities and existing-clash preservation are checked
  against the current scene. Existence checks stop only at a proven new clash;
  complete clash reports still examine every applicable contact.
- Compare normalized coordinates and materials before rebuilding long geometry
  keys. In-place edits, moved equipment, connection changes, and routing settings
  remain part of invalidation. Caches have explicit retention budgets.
- Share a physical pipe-path builder with the full drawing model, avoiding unused
  local drawing arrays and material ownership work during route construction.
  The full visual retains its warnings and material ownership.
- Reuse private, exact plan elbow projections. Cached fitted coordinates are
  copied before returning; unfitted routes preserve the current caller's points.
- Reuse evaluation geometry and path measurements inside one evaluation, and
  omit unrelated engineering fields from the geometry-only validation snapshot.
- Avoid nearest-segment material searches for uniform-material hosts. Mixed
  materials retain the original projection calculation.

### Measurement method

Before changing source, the planner and three equipment fixtures were bundled
into a frozen Node executable. The same fixtures were bundled after the changes.
Measurements use fresh processes, one routing calculation per process, the same
settings and objective, and no CPU profiler or concurrent regression workload.
Hardware: AMD Ryzen 7 7730U; Node 20.20.2 on Windows.

Each comparison includes the complete generated result, connected unit order,
candidate count, objective score, and all reported metrics. Timestamp-derived
retired host metadata differs between ordinary executions even before these
changes. The installation-cost and mixed-orientation comparisons fix only
`Date.now()` for generated IDs; `performance.now()` remains real elapsed time.

| Fixture / objective | Before | After | Speedup | Evaluated candidates, unchanged |
| --- | ---: | ---: | ---: | ---: |
| Four indoor units in two rows / balanced | 149.3 s | 66.5 s | 2.25x | 80 |
| Three indoor units / installation cost | 37.5 s | 18.7 s | 2.00x | 41 |
| Four indoor orientations / fewest fittings | 60.1 s | 27.6 s | 2.18x | 91 |

These are individual fresh-process observations, not statistical guarantees or
live-browser timings. Layout complexity and hardware still affect latency.

The cost and mixed-orientation results are byte-for-byte identical with the
fixed ID clock. In the balanced case, all geometry, topology, evaluation and
metrics match; the only differences are four retired host timestamp IDs and
their four derived ownership signatures. The same eight metadata differences
also appear between two executions of the pre-change baseline.

All requested indoor units remain connected in each fixture. The selected
installation cost remains EUR 2638.1120916199975, with two branch pairs and no
elevation reversals. The balanced and mixed-orientation fixtures retain three
branch pairs each and no elevation reversals.

### Regression verification

- The broad HVAC/VRF run covered 83 files and 735 tests. 731 passed on that run;
  four branch-host rebinding tests used an outdated clearance mock. Updating
  that mock for the new existence-query export and rerunning the file passed
  all four cases.
- All eight new plan-elbow cache tests pass; the combined compiler, visual,
  ownership and cache check passed 29 tests.
- Exact projection parity includes 128 seeded cases against the original
  linear implementation, including numerical endpoint rounding and nonfinite
  fallbacks. Clearance tests include mutation, eviction, dense contact scans,
  adapter changes and existing-contact preservation.
- Drawing-engine and web TypeScript checks, affected-file ESLint, browser UI
  and worker bundling, and whitespace checks pass.

### Repeatable benchmark

From the repository root, run one fixture in a fresh process:

```powershell
pnpm --dir packages/drawing-engine exec vitest bench --run src/components/canvas/hvac/autoRouteNetwork.bench.ts -t "two rows"
pnpm --dir packages/drawing-engine exec vitest bench --run src/components/canvas/hvac/autoRouteNetwork.bench.ts -t "installation cost"
pnpm --dir packages/drawing-engine exec vitest bench --run src/components/canvas/hvac/autoRouteNetwork.bench.ts -t "four orientations"
```

The benchmark runs once per selected fixture without warmup and asserts the
pre-optimization candidate count, connected units, score, pipe length, bend
equivalents, branch pairs, elevation reversals, and installation cost. It is
excluded from normal test runs. Repeat fresh processes to assess variability;
the Vitest harness adds overhead compared with the standalone Node comparison.
