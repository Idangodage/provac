# Auto route progress bar

## 20 November 2026: big units after the tidier ducts

**Request:** "yes", to fixing the bar that jumped near the end on the user's room.

**What was wrong.** After the tidier ducts the user's room laid in 14 to 21 s, and in the app the bar stood at 40 to
49 % for most of the run, then jumped: 42 points off at its worst, 16 on average. Recorded zone by zone
(`zzProgressRecord`, now with each zone's time) and replayed (`zzProgressTune2`, `zzProgressTune3`):
- **Two passes weighed as equals.** A design rectangular throughout runs twice (rectangular, then with round branches
  to compare), and the bar gave the first pass 65 % of the unit. A big unit's second pass gets the first's zones again:
  with one service the first is nine tenths of the time (the user's room, Open Space 1), with two about half (the second
  room, the IntelliPak hall: the second service's obstacles are the first's runs, sized otherwise). This was most of it.
- **A zone told only once laid.** A group of four routed in 2.4 s, then tried 4.3 s a step along the main: the bar
  heard nothing for 7 s. A zone's tries again take a quarter of its time with round branches, half rectangular
  throughout (8 times its first route in the TJM room).
- **Zone weights.** A zone of n terminals weighed n^1.5; their first routes measure 0.1, 0.5, 0.8, 2.6 and 4.6 s for one
  to five terminals (195 zones), so fours weigh twice what n^1.5 gave them.
- **A stopped run taught a false pace.** The room as drawn stops at once (its void too shallow): the bar took its 1.6 s
  for a design expected to take 20 s, kept a pace several times the computer's, and the next run raced ahead.

**What it is now.**
- `generateAutoDuctInShape` weighs a big unit's two passes as they take (`RECTANGULAR_FIRST_SHARE_ZONED`: one service
  0.9, two 0.55); small units keep 0.65.
- A zone tells its weight in parts (`stitch`): `ZONE_FIRST_SHARE` once its first tree is routed (0.75 with round
  branches, 0.5 rectangular throughout), half of the rest at each try again, all of it once laid. A layout planned again
  adds its own weight instead of saying nothing until it passes where it had got to. `ZONE_WEIGHTS` from the measured
  first routes (0.6, 2.8, 4.7, 15, 27).
- `ductUnitZoned`: base 8000 + 350 ms a terminal, its own shape factors (1: the passes are weighed above), chosen by
  replaying the five big rooms in both shapes. Its tick curve is kept: refitted ones suited the user's room better and
  made others worse (Open Space 1 with round branches 15 to 42 points).
- A unit its void stops says so (`cutWork`, `WORK_CUT_MARK`, sent at once, not held with the ticks): the bar learns no
  pace from it.

**Results** (replayed, worst / mean points; before: the recordings of 19 November evening with the model then):

| Run | Rectangular throughout | Round branches |
|---|---|---|
| The user's room, raised and seated | 45 / 23 -> 22 / 12 | 18 / 12 -> 18 / 13 |
| Open Space 1 | 40 / 16 -> 20 / 11 | 15 / 5 -> 15 / 6 |
| The TJM room | 30 / 12 -> 27 / 13 | 25 / 14 -> 25 / 15 |
| The second room | 29 / 16 -> 22 / 10 | 42 / 23 -> 42 / 22 |
| The IntelliPak hall | 22 / 7 -> 13 / 6 | 33 / 18 -> 32 / 18 |

In the app (`rooftop-void.mjs`, the user's room through the card's button): 42 / 16 before; 24 / 14 and 29 / 13 after,
as the pace the bar keeps for the computer changed between runs; the run as drawn no longer moves it.

**Not met.** The user's room is 22 / 12 replayed against the 20 / 10 aimed at. What is left is mostly the run itself:
the same room takes 6 to 40 s on the reference laptop for the same number of terminals, its tries again from a quarter
to eight times its first routes, and nothing foretells them.

Held by `autoRouteProgress.replay.test.ts` (the user's room and Open Space 1 rectangular throughout, as the app runs
them, in place of the room's older run), `autoRouteProgress.test.ts` (a zoned unit's own shape factor; no pace from a
cut unit) and `autoRouteWork.test.ts` (the cut mark sent at once).

## 19 November 2026: big units (zoned duct designs)

**Request:** "time progress line should accurate as far as possible", with the big rooms' Auto route.

**What was wrong.** A unit with more than 16 terminals in a service is laid by zoned designs (`zonedDesign.ts`).
- **No word between 15 % and 90 %.** Its duct design said nothing from its candidate layouts to the end of its zones:
  the most of its time.
- **The wrong time expected.** The time model, fitted on units of a dozen terminals at most (base + 286.5 x
  terminals^1.8), expected about three minutes for 36 diffusers on the reference laptop, where they take 6 to 43 s.
- **So the bar crawled, then jumped.** On the user's room it stood at 13 % with 83 % of the time gone, then jumped:
  71 points off at its worst, 35 on average.

**What it is now.**
- **The zoned designs say their work** (`ZonedOptions.onProgress`): each layout to route weighed by its zones as first
  planned (a zone of n terminals about n^1.5; a single terminal's direct stub all but free), each zone as it is laid,
  up to 0.75 of the service. Then the zoned designs' sizing, each catalogue as it is done, and each feasibility round,
  up to 0.9 (`ductAutoLayout.ts`).
- **Its own time model and curve** (`autoRouteWorkModel.ts`, `ductUnitZoned`, `tickCurves['duct-unit-zoned']`,
  `modelKindOf`): base 2000 + 450 ms a terminal per zoned service; its ticks read on the median curve of the five big
  rooms, and trusted twice as much as a small unit's (its expected length is the roughest).
- **The user's room as it was first recorded** (the old ticks): 70.8 points off at its worst and 35.5 on average with
  the old model, 18.8 / 6.6 with the new one.
- **The big rooms, recorded again with the new ticks** (under Vitest on the development laptop), replayed (worst / mean
  points):

  | Run | New ticks, model not yet fitted | Fitted |
  |---|---|---|
  | The user's room, 36 diffusers, slab raised | 24.2 / 11.2 | 15.9 / 11.1 |
  | Open Space 1, 60 diffusers | 43.4 / 18.3 | 15.4 / 5.1 |
  | The TJM room, 24 diffusers along three walls | 33.6 / 13.0 | 25.6 / 13.6 |
  | The UATQ180 room, 20 diffusers and 18 grilles | 40.6 / 21.6 | 43.4 / 23.0 |
  | The IntelliPak-50 hall | 53.8 / 19.2 | 26.2 / 13.9 |

- **What is not met, and why.** The targets of 10 points at the worst and 5 on average are not met. Given every duct
  unit's true time beforehand (`knownMs`), the bar is still 24 / 11 points off on these runs: what is left is not the
  model's. It is a zone that takes a third of a run with nothing to foretell it (the UATQ180 room's return), and the
  bar's own smoothing. More ticks inside a zone's retries would show the bar is alive; they would not foretell those.
- **Held by** `autoRouteProgress.replay.test.ts` (the user's room, `users-rooftop-room.zoned`) and
  `autoRouteProgress.test.ts` (a zoned unit's model and curve).

## November 2026: a bar that tells the truth about the time

**Request (6–7 November 2026):** "this progress bar is not accurate. need the accuracy atleast 90percent", then
"make the accuracy exacly 100percent". Finished, at the user's word, with the targets below not all met (see
"What is not met").

### What it promises

A progress bar shows how much of the waiting is over. It cannot be exactly right: to be, it would have to know when
the run ends before it does, and nobody knows that, not even the program. Auto route decides as it goes how much work
to do (it compares a second, drainage-first layout only when the first one's drains need hops or a unit is left out;
it tries more refrigerant starts only when a unit is left out), and the computer's own speed changes during a run
(other programs, heat, the battery: the same step has varied 12 % between two runs on the benchmark laptop, and on
battery it runs 2.4 times slower).

What the bar does promise:

- **The words beside it are facts:** the step, the unit or tree being worked on as "n of m" (the count first, so a
  narrow toolbar still shows it), and when extra work starts, what it is and why ("Comparing a drainage-first layout:
  the drains needed 2 hops").
- **It is full exactly when the answer is ready**, never before: it stays full for a moment (350 ms), then the review
  and Apply show. It never parks near full, never goes back, and never stands still while work is left.
- **Its position is as close to the share of the run's time gone as the run allows.** Targets set with the user:
  worst moment within 5 points on runs where no extra work is decided late; within 10 points on every run; within 2
  points on average.

### Results

Measured in Chrome on the benchmark laptop (Ryzen 7 7730U, on its charger), production-style bundles, the app's own
requests. Each run's bar is judged at every 50 ms against the share of its time really gone; "worst moment" is the
largest distance in a run, "average" its mean. Half the requests fitted the model; these are the other half (89 runs
of 2 s or more):

| | Before | Now |
| --- | ---: | ---: |
| Worst moment, typical run (median) | 39 points | 19 points |
| Worst moment, typical run with no extra work decided late | 37 points | 15 points |
| Average distance over a run | 18.6 points | 10.6 points |
| Runs within 10 points at every moment | 0 of 89 | 1 of 89 |

The user's building, every variant recorded (worst moment / average, points):

| Run | Before | Now |
| --- | ---: | ---: |
| Put right, rectangular ducts (the app's default), 59 s | 35.8 / 15.0 | **8.5 / 2.0** |
| Put right, optimal ducts, 34 s | 27.3 / 9.9 | 10.1 / 3.5 |
| Put right, 2 workers / 1 worker | 29.2 / 10.9, 24.5 / 9.3 | 10.8 / 1.8, 14.2 / 3.7 |
| As drawn, optimal, 62 s | 43.9 / 15.8 | 26.5 / 12.0 |
| As drawn, rectangular, 107 s | 63.9 / 26.6 | 38.0 / 18.0 |

Before, the bar stood at 0 % through a unit's whole duct design (one ducted unit: about 2 % for the whole run, then
done), parked at 97 % through the drainage-first comparison (on 6 cassettes, from half time to the end), and counted
refrigerant by units attached in a way that ran far ahead.

**On the real canvas** (the app on its dev server, the user's building put right, the toolbar's defaults: rectangular
ducts, every service): a 64 s run, the bar read five times a second, was 8.5 points from the truth at its worst
moment and 2.7 on average (351 readings); full the moment the answer was there and never before; only forward; the
time left shown from 2 s in; the words "Ducts: unit 1 of 3 · …", "Refrigerant: 0 of 7 units connected · comparing 3
networks for …". Route again (3.2 s, the same answer), Apply, one Undo and Cancel (its workers stopped) behaved as
before: 25 checks of 25 (`D:\claude-tmp-vrf-check\progress-live.mjs`).

**No slower, the same answers.** The code before and after this work, bundled the same way, taking turns run by run
on the user's building in Chrome: 34.5 s against 34.4 s (medians of 8 and 6 runs); every answer exactly the same
(with the worker pool, 12 pairs here and 12 on three drawings before; the golden master 9 of 9, in checked mode too;
the HVAC suite, 2,493 passed).

**Found on the way: Auto route itself is slower than on 31 October.** The build of 31 October, in the same rotation
on the same request, took 24.5 s (ducts 10.8 s, drains 3.7 s) against today's 34.5 s (ducts 17.4 s, drains 7.4 s), and
its drains differ (63.5 against 78.1 m of pipe): the slowdown came with the duct and drain work merged after it, not
with this work. Not traced further here.

### What is not met, and why

- **Pieces of work that take ten times their usual time, with nothing in the drawing to say so.** On the user's
  building as drawn, one FDUM140 with 2 + 2 terminals takes 20–28 s to design (others with the same terminals take
  1–4 s); its first 70 % passes before its candidate layouts are done. On another real drawing every refrigerant start
  fails within 0.2 s. A bar that expected the usual is far off until the piece ends.
- **Extra work decided late.** The drainage-first comparison ran in 34 of 64 recorded runs with both pipes and drains.
  It is settled for certain when there is no gully or with Lowest cost (it always runs), and once the drains are
  routed (it ran after 33 of 33 unclean drains and 1 of 31 clean ones). Before that, the bar counts it at a likelihood
  (0.25; 0.9 with pipes already drawn). Its refrigerant takes from a quarter to twice the first's (once 48 times).
- **The bar's own handling.** Even given every piece's true time in advance, it is still a median 13 points off at its
  worst moment: some pieces are only said as they are reached (the drainage-first comparison's, the second refrigerant
  network's), and a piece's word on how far it has got follows its time loosely.
- **Runs under 2 s are not judged** (Route again with nothing changed: the bar is on screen for a moment).

What would help next, most first: on Route again, expect each piece to take what it took last time on this drawing
(the user routes the same drawing again often); have the engine say all its pieces when a step starts; an earlier
word from the drains (a unit with no route after their assignment); a second recording with the duct design's new
ticks (candidate layouts and seeds, added after this recording).

### How it works

1. **The run says its work** (`autoRouteWork.ts`). The worker posts `{ type: 'work', events }`: pieces as planned
   (with the numbers their time is expected from: terminals, units, starts, workers), begun, ticked (0 to 1), ended,
   or skipped (not needed, or reused by Route again), and facts that settle extra work (a unit left out, the drains'
   hops). Where: `unifiedAutoRoute.ts` (the steps, from `runWorkOutline`, and the comparison's reason),
   `duct/ductAutoRoute.ts` (each unit; the second pass), `duct/ductAutoLayout.ts` (ticks per service, router and
   candidate set), `autoRouteNetwork.ts` (each outdoor unit's rounds of starts; each start's units, refining, end,
   through the worker pool), `condensate/*` (surroundings, each pass, the build). Messages only: ticks at most every
   50 ms, nothing reads them back. Answers checked identical: the golden master (9 of 9, and in checked mode), the
   HVAC suite, and a test that runs a drawing heard and unheard (`autoRouteWork.test.ts`).
2. **The time model** (`autoRouteWorkModel.ts`). Each piece's expected time from its numbers, fitted on 214 recorded
   runs (medians of ratios: robust to the outliers above); work done again from what it took the first time (the
   comparison's drains take 8 % of the first drains', its refrigerant 91 %); each piece's word turned into the share
   of its time gone (`tickCurves`: a duct design says 15 % when 18 % of its time has gone, a refrigerant start's seed
   takes 43 %); the likelihood of each piece that may not run, from the recordings and the facts.
3. **The bar** (`autoRouteProgress.ts`). At the click the page works out the steps itself (`runWorkOutline`, the same
   function the worker uses), so the bar moves from the first moment. The time left is each piece's expected time,
   scaled by the pace learned so far (the computer's, slowly; each kind of work's on this drawing, faster), less what
   it has done; a piece past its time is taken to need more in proportion to the time since its last word. The bar
   moves toward where that puts it (time gone over time gone and left), catching up within a moment when behind and
   going on at a quarter of its pace when ahead, about four times a second (`autoRouteController.ts`). The computer's
   pace is kept between runs in the browser (`provacx.autoRoute.pace`, a convenience: without it a run starts from the
   benchmark laptop's).

### Measuring it again, and refitting

The tools live outside the repo, in `D:\claude-perf\progress`:

```bash
node D:/claude-perf/browser/bundle.mjs <drawing-engine root> progress     # the worker, production-style
BUNDLE=progress VARIANTS=base,rectangular CASES=all node record.mjs        # every message, stamped (also again, again-drains, pool1, pool2)
node fit-model.mjs; node fit-ticks.mjs                                    # numbers for autoRouteWorkModel.ts
node bundle-estimator.mjs && SPLIT=test ESTIMATORS=old,new node replay.mjs # the bar against the truth; the old one ported for comparison
node trace.mjs <case.variant> [step]; node blame.mjs; ORACLE=1 node trace.mjs ...; node oracle-time.mjs
```

When the engine gets faster or slower, record again and refit: a uniform change is absorbed by the pace, a change in
one kind of work is not. In the repo, `autoRouteProgress.replay.test.ts` replays six recorded runs (the user's building
among them) and fails if the bar does worse than now; `autoRouteProgress.test.ts` holds its rules (never back, never
still, full only at the end, a remembered pace, reused steps, extra work).
