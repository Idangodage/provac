# Auto route result: the drawing and the review

**Request (7 November 2026):** "deeply investigate about UI of the output result and make necessary changes to improve
the UI very modern way and proffessional and very user frinedly way"; the plan was approved with "do as your
recommendation according to the best industrial practices" (drains green, notes in the list only, the engine check
included).

## What was wrong (the user's building, every service, routed in the app)

- **Check circles flooded the drawing:** 57 checks drawn as about 45 numbered circles with big halos, the same size at
  every zoom, overlapping each other and the units. Twelve said one fact about the project (no branch-kit catalogue
  loaded), one on every kit; the check that mattered (the outdoor unit 220 % of its capacity) looked like the others.
- **During the preview they were out of date:** 41 warnings about the drawing before the route ("SAD-1 belongs to no air
  system", "port not connected"), exactly what the preview fixes.
- **The checks list spoke in codes** ("diameter-mismatch", "DU_SUPPORT_RULE"), and its pill (57) and header (42)
  disagreed.
- **The gas/liquid legend was backwards:** the toolbar, toolbox and panels said gas orange, liquid blue; the plan, 3D
  and unit figure paint gas blue, liquid copper.
- **Labels collided and ran off the plan:** long preview tags ("MHI 4-Way Cassette — FDT28KXZE1 (3D) turned 180°: pipes
  3.06 m, drain 2.04 m shorter"); drain tags placed without looking at anything else.
- **Site detail at the whole-building zoom:** every duct's hanger dots and joint ticks; refrigerant hairlines next to
  thick drains; room area labels growing to 67 px text when zoomed in.
- **The review pushed the drawing down** about 300 px and was cut off; after Apply, one grey sentence and no Undo.

## What it is now

| | Before | Now |
| --- | ---: | ---: |
| Check marks on the whole building after Apply | ~45 circles | 25 signs and counts |
| Check marks during the preview | 41 (stale) | 0 |
| Overlapping labels, preview, whole building | 16 | 3 |
| Labels cut by the plan's edge, preview | 6 | 0 |
| Raw codes in the checks list | all | none |
| Canvas moved when the review opens | ~300 px | 0 px (idle, run, preview, Apply) |
| Warnings on the fresh result (the hanger rule fixed) | 42 | 35 |

1. **One colour set** (`hvacServiceColors.ts`): supply blue, return teal, gas blue, liquid copper, drains green (ASME
   A13.1's colour for water), and the check severities after the safety-sign convention (ISO 7010 / ANSI Z535: error
   red octagon, warning amber triangle, note blue circle). Every legend, tick, dot and chip reads it.
2. **Check signs on the drawing** (`VrfValidationOverlay.tsx`, `checks/`): a small sign per element, merged into one
   count where they would overlap (30 px on screen) and parting as you zoom in; notes only when asked; a project-wide
   fact gets no sign; none while a preview is open. Hovering a sign opens a card (each check in plain words, its message
   and fix; Zoom to, Select, Fix). Zoom to frames the element (`viewFrameRequest.ts`) and pulses it.
3. **Design checks panel** (`checks/DesignChecksPanel.tsx`): a pill with the counts per level, and a panel grouped by
   service then rule, in plain words with counts, worst first (a catalogue of every check code:
   `checks/designCheckCatalog.ts`). A click frames the element beside the panel, selects and pulses it. Filter chips,
   two switches (signs on the drawing, notes too), arrow keys, Esc.
4. **A calmer whole-building view:** duct hangers and joint ticks (and drain hangers) only once a metre of duct is 80 px
   on screen; refrigerant tubes at least 2.2 px (copper 1.2 px) on screen; room area labels at most 18 px text.
5. **Labels** (`labels/`): one placer for the drain overlay's tags (preview pump and turn tags, fall tags, gully tags,
   levels), most important first, each clear of the others, the duct size tags and the check signs (published by their
   overlays), units, terminals, the view buttons and the key, wholly inside the plan, off the refrigerant lines where it
   can; with no room, it waits for a closer zoom. They are drawn above the pipes. Short preview tags ("FDU224KXZE1 ·
   pump +420 mm", "FDT28KXZE1 · turned 180°"); a gravity drain, the usual case, has none. Duct size tags keep off pipes
   and drains where another place allows. A colour key at the plan's bottom-left (and, in a preview, dashed = proposed
   and the drains' fall-left colours).
6. **The review as a side panel** (`AutoRouteReviewPanel.tsx`, `AutoRouteResultPanel.tsx`): while a preview is open the
   right panel shows it, as a tab beside Properties, so the drawing keeps its place: a headline, the three services as
   tiles, the totals, what needs the user first (each with its action), then folded sections; hovering a unit's row
   lights the unit up on the plan, a click takes the plan to it. Apply, Discard and Route again stay pinned at the foot.
   The toolbar keeps to one row; a run's progress and messages float on the plan (`AutoRouteStatusPill.tsx`). After
   Apply, a toast says what it did, with Undo and Review checks (`AutoRouteAppliedToast.tsx`).
7. **Layers** (`labels/PlanLayersMenu.tsx`): ducts, refrigerant, drains, tags and check signs on or off on the plan (a
   service's own tool still shows it).
8. **The engine check of the warnings Auto route's fresh result raised:**
   - *Refrigerant below the ceiling (22):* true. The ceiling is the cassettes' and terminals' 2400 mm; the void to the
     2900 mm soffit holds 350–380 mm ducts, and crossing over them with the 75 mm crossing clearance does not fit under
     the soffit, so Auto route lays the mains under the ducts (z 2215 and 2355), in the rooms. What helps: a deeper void
     (soffit or ceiling), a smaller crossing clearance where the project allows it, or boxing the pipes in.
   - *No hanger position near an elbow (15):* overstated. The rule warned, citing SMACNA S4.1, when either side of an
     elbow had no seat; S4.1 asks for one support within 610 mm of each elbow (practice adds the other side where a
     seat is free). It now warns only when neither side has one (`duct/ductSupports.ts`; hangers are placed as before,
     and Auto route reads only the hangers, so no routing answer changes).

## Checked

In the real app (dev server) on the user's building with `D:\claude-tmp-vrf-check\ui-shots.mjs` (`STAGE=applied`,
`preview`, `both` or `flow`; the routed drawing is cached in `D:\claude-perf\scenes\building-routed.json`), which also
counts the marks and labels on screen, their overlaps and those cut by the edge. The flow run on 8 November: the canvas
at the same place idle, while routing, in the preview and after Apply; the review's unit row lit its unit on the plan;
the toast's Undo put back exactly the 32 elements of before Apply; Review checks opened the panel; the Layers menu hid
the ducts and Show all brought them back; no page errors, the drawing restored. Unit tests: `hvacServiceColors.test.ts`,
`checks/designCheckMarkers.test.ts`, `checks/designCheckGroups.test.ts`, `labels/planLabelLayout.test.ts`, the elbow rule
in `duct/ductSupports.test.ts`. The HVAC suite, type-check and lint.

## Follow-ups (8 November)

- **Duct size tags above the pipes:** drawn in their own layer over the refrigerant lines (with their white halo), so a
  pipe never crosses their words; they still prefer places clear of the pipes and drains.
- **A wider, resizable review panel:** the right panel is 400 px while it shows the review (320 px for Properties);
  drag its left edge, or focus it and use the arrow keys, to resize it; a double click puts the default back; each
  width is kept in the browser (`useRightPanelWidth.ts`).
- **Layers in 3D too:** ducts (with their terminals), refrigerant lines and drains follow the Layers menu in the 3D
  views as on the plan (the 3D scene gets the very same elements while every layer is on, so it is not rebuilt); the
  tags and the check signs are the plan's.

## A turned unit in the preview (5 December)

- **The plan drew the proposed pipes into the unit's old connections:** an Auto route preview that turns a cassette
  showed it as placed with a dashed outline of the turn, while its proposed pipes start at the turned unit's
  connections. The plan's pipe layer joined each pipe end to the connection of the unit as placed, so the pair ran
  straight across the unit's body to its old stubs (the 3D view, which shows the unit turned, drew it right).
- **Now the plan draws the turned units as the preview would leave them,** as the 3D view does: the units are given
  turned to the plan's unit renderer and to its pipe, duct and drain layers (`hvacPlanElements` in DrawingCanvas.tsx),
  so the proposed pipes, ducts and drains meet the turned unit's stubs. The dashed outline, the turn arrow and the
  "FDT28KXZE1 · turned 90° left" tag still mark the turn. Discard puts the unit back as placed; Apply leaves the
  picture the preview showed. Checked on the canvas with `D:\claude-tmp-vrf-check\turn-pipes.mjs` (TT_DISCARD=1 for
  the discard): before/after in `shots\turn-pipes-before-after.png`.
