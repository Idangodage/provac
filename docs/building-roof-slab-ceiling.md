# Roof, slab and ceiling

**Request (8 November 2026):** concrete soffit/slab; roofs at different angles in clay tile, asbestos (fibre-cement),
metal and other coverings; ceilings below the soffit (2 ft tiles, strips, white painted board with access for the
indoor units); units, pipes and ducts kept in that void; the roof and ceiling chosen (optionally) before Auto route;
slabs and roofs also made by hand for different scenarios. Plan approved "visuals first": P0–P3 (model, panel, 3D,
plan, drawing) built 8 November; P4–P6 (routing inside the void, the Auto route row and checks, proof) built
9 November after the user's go (below).

## What it does

- **Building parts** (`src/types/building.ts`), saved with the drawing, one undo per change:
  - *Concrete slab*: top, thickness (soffit = top − thickness), optional downstand beams along the masonry walls,
    edge projection.
  - *Roof*: flat, mono-pitch (lean-to), gable or hip; pitch; ridge or slope direction; wall plate (the underside's level
    at the outline); overhang; covering (clay tile, concrete tile, fibre-cement sheet, metal sheet) and structure depth.
  - *Ceiling*: lay-in tiles 600 × 600 or 600 × 1200, strips, flush painted board, or none; level; balanced or corner
    grid; access panels (450, 600 or unit size under each ducted unit's control-box side; 450 under branch kits).
  - Each part's outline follows the walls' outer outline, rooms (every room, or chosen rooms found again by an anchor
    if room detection renews their ids), or is drawn.
- **Scenarios** (Building toolbox → Roof, slab & ceiling): eight one-click sections made from the walls, starting
  from the walls' own top and the ceiling the cassettes and terminals already imply. Applying another replaces the
  parts made that way, never drawn ones.
- **Draw by hand**: slab, roof (its ridges and hips previewed while drawing) or ceiling zone; snapping to the
  building's corners, room corners and wall ends; grips to reshape a drawn part.
- **Walls follow**: a wall under a slab reaches its soffit; under a roof, its wall plate; the roof's gable ends fill
  above it (in 3D). Partitions that are low by design are left alone. Room ceiling heights follow the ceilings.
- **3D**: slabs and beams; roofs with procedural coverings at real size, fascia, ridge and hip caps, gable walls;
  ceilings (white, grid/strips/joints, cassette and terminal openings, access panels). Roof and slab solid by
  default; see-through or hidden from the Roof button (below).
- **Plan**: roofs as overhead lines (eaves dashed, ridges/hips/valleys dash-dotted, a slope arrow and pitch per
  face), slab edges and beams dashed, the reflected ceiling plan (grid, openings, access panels, ceiling level tags
  placed clear of equipment), and the void depth map with a probe (Layers menu).
- **Picking**: on the plan a roof by its ridges or hips, a slab or ceiling by its tag (no wall or room click is
  taken); in 3D by a click where no service or wall is under the pointer; or from the parts list. The Properties panel
  edits the selected part; a room's Properties show its ceiling and can give it its own.

## How it is built

| Module | Role |
| --- | --- |
| `building/buildingCatalog.ts` | coverings (usual and minimum pitch, depth), ceiling systems (depth, clear space, module), scenarios, defaults |
| `building/roofGeometry.ts` | the roof over a piece is the lowest of planes rising from lines at the wall plate (1 flat/mono, 2 gable, one per edge hip); right-angled outlines are covered by their largest rectangles, the roof the highest of theirs; faces by half-plane clipping, plan lines from the faces, gable walls along the outline |
| `building/buildingOutline.ts` | sources made polygons (the building outline = union of solved wall footprints and rooms, a 5 mm close) |
| `building/buildingModel.ts` | parts resolved for the walls and rooms (cached), ceilings sharing rooms (a room's own wins), the ceiling and structure at a point, the void and the void grid |
| `building/ceilingLayout.ts` | grid lines (balanced: equal cut tiles, at least half a tile), openings, access panels |
| `building/buildingCommands.ts` | scenario command, walls follow, room heights, new parts |
| `building/buildingNormalize.ts` | saved parts checked and clamped |
| `components/canvas/building/*` | panel, section picture, part editor, plan overlay (drawing, grips, void map), room ceiling |
| `components/canvas/building3d/*` | meshes and covering textures |

Store: `buildingParts`, `buildingSettings`, `commitBuildingCommand` (parts, walls and room heights as one history
step); history snapshots, select all, delete, export/import carry the parts.

## Checked

Unit tests: `building/roofGeometry.test.ts` (forms, hip on a rectangle, square, L; gable on an L; overhang),
`building/buildingModel.test.ts` (outlines, slab and beams, roof void, ceiling precedence, balanced grid, access
panels, saved parts), `building/buildingSnap.test.ts`, `store/buildingParts.test.ts` (undo, redo, save/load, delete,
room heights). In the app on the user's building, drivers in `D:\claude-tmp-vrf-check`: `building-shots.mjs`
(every scenario in Iso, solid roof, ceiling only), `building-plan.mjs` (roof lines, access panels, picking by a ridge,
beams, void map and probe), `building-draw.mjs` (draw a roof, slab and ceiling, drag a corner and an edge, undo),
`building-pick3d.mjs` (a roof picked in 3D).

## Roof look and drag editing (8 November, second request)

"Make the roof solid as an option, it is every time transparent; dragging should work nicely in 2D, 3D or any view
between." Plan `roof-look-and-drag-editing.md`, approved as recommended.

- **Roof look:** a **Roof** button in the view toolbar, always there and saying what it shows ("Roof: Solid"): Solid
  (the default now; a new browser key so everyone starts solid), See-through, Hidden. Without a slab or roof yet, its
  menu says where to make one (the user could not find it while the button waited for a roof). The Building panel
  shows the same choice under its section picture ("Show the roof"), and so does the Layers menu. The view style takes the
  roof along: X-ray see-through, Wire its lines only. Every roof and slab mesh keeps both materials, so a change of look
  switches in place (`applyBuildingLook`). While services are moved or drawn (a move, the pipe, duct or drain tools),
  a solid roof is shown see-through, and solid again after.
- **Drag editing** (`building/buildingDrag.ts`, one module for every view): a selected part's handles at its real
  height: corners, edge middles and a move handle (drawn parts), the level (slab soffit, ceiling, roof wall plate),
  the pitch (the ridge, apex or high edge dragged up or down) and the overhang (an eave dragged out or in). In 3D and
  every tilted view they are 3D handles (`handleLayer3D.ts`: the up/down ones are orange arrows that face the camera)
  dragged through the camera-frozen drag service on the view's own plane, or up and down; on the flat plan the plan's
  grips (corners, edges, move, overhang) use the same maths. Snaps: building corners (Shift square, Ctrl none),
  levels to the walls' tops, the units' faces and the parts' own levels, pitch to 0.5° and the covering's marks,
  overhang to 50 mm. A readout by the pointer ("Pitch 35°", "Ceiling 2400 mm · void 300 mm"); Esc cancels; release is
  one undo, walls following a new soffit or wall plate.
- **Drawing in 3D:** Draw slab / roof / ceiling zone works in every view: in 3D on the level the part sits at (the
  walls' top, or the ceiling), corners snapping to the building's within 12 px, the outline and the roof's ridges and
  hips drawn in 3D as it is drawn. The draw bar sits over the canvas (`BuildingDrawBar.tsx`) and the finish is shared
  (`buildingDrawActions.ts`).

Checked: `building/buildingDrag.test.ts` (handles; corner, edge and move snaps; soffit, wall plate and ceiling level
snaps and Ctrl; pitch from the ridge and its marks; overhang; a jitter is no edit). In the app on the user's building
(drivers in `D:\claude-tmp-vrf-check`, the drawing put back exactly): `roof-look-peek.mjs` (the button without a roof
and its note, the panel's choice reaching the toolbar and the 3D, 6/6) and `building-drag.mjs` (22/22: plan overhang
600→900 with its readout and undo; a drawn slab's grips, move 1.00 m, Esc mid-drag, a click no undo step; in Iso the
ridge 30°→45° with "Pitch 45°", Esc, undo; the wall plate down with 13 walls following; the overhang; the ceiling
down with "void" in the readout; in a tilted view a corner on the slab's plane; a roof drawn in 3D by two corners on
the walls' top). `building-pitch-look.mjs`: the live roof while dragging matches the roof after letting go. The dev
hook `getBuildingHandles(partId)` gives the drivers the handles.

Seen while checking: at a 30° pitch the Iso camera (about 35° up) sees the far slopes almost edge-on, as thin dark
strips over the ridge; they are slopes, not walls (the roof has no gable walls there; from 36° up they turn away).

## Services inside the void (P4–P6, 9 November)

"It is ok, next go for the other half": routing inside the void, the Auto route row and checks, proof.

- **One source.** With building parts (and "Keep every service inside the ceiling void", on by default, saved with
  the drawing), Auto route reads the building. `building/buildingRouting.ts` makes its routing envelope: the void's
  floor (the ceiling system's top plus the clear space kept over it, as most of the ceilings have it), the soffit
  (the structure's underside; for a pitched roof capped at the floor + 900 mm, since services run low), and keep-outs
  where the structure comes lower (towards the eaves) or a ceiling sits higher, sampled on a 200 mm grid over the
  ceilings only (outside the wall line nothing is kept out, so the way to the outdoor unit stays open).
  `hvac/buildingRoutingState.ts` puts its levels in the services' settings (routing ceiling limit, the ducts' and
  drains' soffit, the drains' ceiling plane) and carries the envelope to the run's worker and pool tasks: its
  keep-outs join the solid bodies every service clears (`solidBoxesInScene`) for the run only, the refrigerant
  corridor starts above the void's floor, every step's reuse key includes it, and a preview made for an older
  building is refused at Apply. Without parts nothing changes (golden corpus 9/9 unchanged).
- **The outdoor unit's line** rises where its route reaches the building's wall line, 100 mm out from the wall's face
  (`networkPipeLevels.ts` buildNetworkLevelRoute, with a building only): the run out to the unit stays at its port's
  level instead of passing under the roof's overhang at ceiling height (found by the proof: under a 30° clay roof the
  level run outside hit the eave, which comes down to about 2.56 m 600 mm out). Keeping the overhang out of the
  route instead made the router drop the whole corridor below the ceiling, so it is not a keep-out.
- **Drains** pass under a roof's keep-outs as height bands, in every pass (`condensateNetworkPlanner.ts`
  buildRouterContext; as walls they cut every drain off on the user's building), and rise no more than 400 mm above
  the void's floor (`DRAIN_VOID_DEPTH_MM`: under the 3415 mm level a pitched roof allows, pumped drains rose so high
  that two runs crossed). On the user's building under a clay hip roof: refrigerant 7/7, drains 7/7, no clash.
- **Rods** (refrigerant, drains, ducts) reach the building's underside where each hangs (`hvac/buildingUnderside.ts`,
  synced as the canvas renders; the meshes and the duct support cache depend on its revision); the duct soffit check
  (DU_SOFFIT) reads it at each hanger. Move limits use the building's ceiling face and soffit.
- **Units** (`building/unitFit.ts`): cassettes and terminals flush with the ceiling face, ducted units in the void
  with 25 mm for the hanger nuts, the structure read over the whole footprint: fits, off its place, or cannot fit —
  with what would ("Lower the ceiling to 2,355 mm, or raise the slab by 45 mm"). **Seat**
  (`hvac/move/seatUnits.ts`): each unit off its place moved through the move model (pipes, ducts and drains follow),
  one undo; from the Building panel, the Auto route row, or a check's fix. Cassettes and terminals, which otherwise
  keep their level in a move, move up or down when seated (the move request's `seat`).
- **Walls:** with a slab or roof the walls' tops are the building's (under a roof they stop at the wall plate), so the
  old "walls stop below the soffit" warning no longer runs (it compared them with the routing ceiling limit).
- **Settings:** the drain panel's ceiling void and the duct panel's soffit show the building's, "from the building".
- **Auto route options:** a Building row on top: the section in one line ("Concrete slab · soffit 2700 · tiles 600 ×
  600 at 2400 · void 260 mm") with Change (opens Building → Roof, slab & ceiling), Keep every service inside the
  ceiling void, Seat units in the ceiling first (how many are off it), and the fit list. Before a run, units off
  their place are seated (their own undo step). The review lists the units that cannot fit, and names a clash with
  the building ("the gas run reaches into the slab or roof").
- **Checks** (Building group): Unit does not fit the ceiling void; Unit not seated in the ceiling (fix: Seat); Service
  inside the slab or roof (refrigerant, drains: an error); Service in the space over the ceiling; Roof pitched under
  its covering's minimum; Ceiling at or above the slab or roof.

Checked: `building/buildingRouting.test.ts`, `building/unitFit.test.ts`, `hvac/buildingRoutingState.test.ts`,
`hvac/buildingChecks.test.ts`, `hvac/move/seatUnits.test.ts`; golden corpus verify 9/9 (no building: the same
answers); the gated `hvac/autoRouteBuildingParts.test.ts` (AUTO_ROUTE_BUILDING_PARTS=1): the four-cassette building
under a slab with tiles and under a clay hip roof with board — mains above the ceiling and its clear space,
everything under the structure, every unit served, no service in the structure. The user's building under a clay hip
roof (probe, the controller as the toolbar runs it): refrigerant 7/7, drains 7/7 (6/7 once its three ducted units
are seated 115 mm higher), no clash. In the app (`D:\claude-tmp-vrf-check\building-route.mjs`): the Building row and
its summary, the fit list, a run, Seat of a cassette, no building warnings, nothing in the roof, no clash; after a
dev-server restart (it had stopped hot-reloading: `code-probe.mjs` checks the served code) the run with its three
ducted units seated gave refrigerant 7/7 and drains 6/7: the FDU224, seated 115 mm higher, finds no drain route, so
the review offers "Apply complete parts" (without "Seat units in the ceiling first" the drains are 7/7).

## Unit height and ceiling move (9 November, third request)

"Raise and lower the ducted unit by hand as well as automatically; pipe routes and heights adjust live; move the
ceiling up and down with cassettes and diffusers, everything adjusting live."

- **A ducted unit's height, by hand.** On the plan, a selected ducted unit has a ↕ grip beside it (2 mm a pixel,
  `hvac/move/HvacHeightGrip.tsx`); in 3D, the gizmo's Z arrow; PageUp/PageDown; the Properties panel's height field
  (▲▼ 10 mm, Shift 50) and height picture (drag the unit's bar; Seat). Drags catch at the unit's stops (seated, the
  highest that fits, where it was; Alt: free). While dragging, the readout shows a height ruler (structure, the
  void's floor, the ceiling, the unit and its stops; a tall stretch drawn short across a break; `heightRuler.ts`,
  `heightRulerSvg.ts`) and its clearances in words. Ducts and refrigerant follow every frame; the drains settle each
  time the pointer rests 140 ms (`hvacMoveSession.ts` scheduleSettle), and letting go there stores what was shown.
  One undo; Esc puts it all back.
- **The ceiling, up or down** (`building/ceilingMove.ts` planCeilingMove): cassettes, diffusers and grilles flush with
  it ride along; a ducted unit in it rides along as it was (seated on the void's floor, or lower, in its clear space
  or flush with its face: Seat is what puts such a unit right); one higher up stays unless the rising ceiling reaches
  it, when it is lifted just enough. It stops where its top meets the slab or roof or a unit it carries would, and
  says so. Drag it from its 3D level handle, any of its level tags on the plan ("CL 2400 · Board", 2 mm a pixel), the
  ceiling line of the Building panel's section picture (Shift: fine), or type its level (Properties or the Building
  panel). Each goes through `building/ceilingDragBus.ts` to the canvas: units and services previewed live, drains
  settled on a pause, the whole (the part's level, the rooms' ceiling heights, every unit and service) one undo step
  (`store` commitBuildingCommand with `hvac`).
- **Drains ride too.** In a ceiling move their top (the drainage soffit, or the routing ceiling limit) rises with a
  raised ceiling as far as the building's structure allows (`ceilingMoveCondensate`); their floor follows the units by
  itself. A drain that cannot follow now says what it is stuck against ("… (where it crosses Return duct).").

Found and fixed on the user's building (clay hip roof over a board ceiling at 2400, its three ducted units at the
ceiling's face, 115 mm into its clear space): raising the ceiling 60 mm lifted those units 175 mm to clear it, their
ducts with them, and one cassette's drain could not get past the lifted return duct. Units in the ceiling now keep
where they were against it.

Checked: `building/ceilingMove.test.ts`, `hvac/move/ceilingMoveCommand.test.ts`, `hvac/move/heightRuler.test.ts`,
`hvac/move/hvacMoveSession.test.ts` (settle, stops), `store/buildingParts.test.ts` (one undo),
`hvac/move/hvacMoveDrainsFollow.test.ts` (the user's building: the ceiling raised 60 and 200 mm and lowered 100 mm,
everything on it rides, all 14 drains follow). In the app (`D:\claude-tmp-vrf-check\unit-height.mjs`, 34/34): the plan
grip (ruler, pipes live, drains settle, stored as previewed, one undo, Esc), PageUp, the Properties field and picture,
the plan tag (live level, 27 riders, ducted units +60, no stale drain, one undo), the section picture, a typed level,
the 3D handle (stops where a terminal reaches the roof), no page errors.

## Typed ceiling height (9 November, fourth request)

"Add entering the ceiling height as a number, as well as dragging it."

- **What can be typed** (`building/levelInput.ts`): a level (`2450`) or a change (`+50`, `-100`); millimetres unless
  a unit says otherwise: `2.45 m`, `245 cm`, `96"`, `8'`, `8' 2"`, `8ft 2in`; `2,450` reads as 2450.
- **One box** (`canvas/building/CeilingLevelField.tsx`) wherever a ceiling's level shows: its Properties, the Building
  panel, a room's Properties. While typing, the canvas previews it (what rides along and their services) and a line
  says what follows, or "Stops at 2,720 mm: SAD-6 reaches the roof"; Enter or leaving the box stores it (one undo),
  Esc puts it back, ↑/↓ step 10 mm (Shift 50), ▲▼ store a 10 mm step at once.
- **A room's Height** (`RoomHeightField.tsx`): under a ceiling it is that ceiling's level ("Moves the ceiling over all
  6 rooms it covers"); **This room only** gives the room its own ceiling at the height typed, only what is in it
  moving (one undo: the new part, the rooms' heights, the units and services). A room under no ceiling keeps its own
  height box, now set on Enter or leaving it (it saved an undo step at every keystroke, and changed only the room).
- **In place:** double-click a ceiling's level tag on the plan, or click the "Ceiling 2400" label of the Building
  panel's section picture: a box opens there.
- **While dragging** (plan tag, section line, 3D handle): type a level or a change; the readout shows it ("Ceiling
  2500▌ · Enter sets it") and the drag's origin draws it; Enter stores it, and the pointer's later moves and release do
  nothing more.
- **How:** every way in goes through `ceilingDragBus.ts` to `canvas/building/ceilingDragController.ts` (moved out of
  DrawingCanvas): 'begin' starts a drag (a pointer's takes typed keys; a box types its own), the controller publishes
  the level it has (`subscribeCeilingDrag`) so an origin draws a typed level and stops when Enter finished it.

Found and fixed while checking it in the app:
- A ceiling change that moved units dropped the ceiling (or room) from the selection: the units' step kept HVAC ids
  only, so the box closed on Enter. `commitBuildingCommand` now keeps a picked ceiling, room or wall.
- A ceiling over every room kept listing a room after that room got a ceiling of its own, so the room took the
  shared ceiling's height and its Height box showed the shared ceiling (`resolveCeilings` now lists the rooms a
  ceiling still covers, by each room's inside point).

Checked: `building/levelInput.test.ts`, `canvas/building/ceilingDragController.test.ts` (typed level, a change,
Backspace, Enter finishing the drag, the release ignored, cancel, a box's preview and set, This room only),
`building/buildingModel.test.ts` (the rooms each ceiling covers), `store/buildingParts.test.ts` (selection kept). In
the app on the user's building (`D:\claude-tmp-vrf-check\ceiling-typed.mjs`, 27/27): the ceiling's box (+50 previewed
and stored, the ceiling still picked, 2.43 m, ▲, a bad entry, Esc), a room's Height (the shared ceiling over 6 rooms;
This room only: its own ceiling at 2,300, its 11 terminals and 1 ducted unit moved and nothing else, the room still
picked, one undo), the plan tag's
double-click box, the section label box, and a number typed while dragging the tag, the section line and the 3D
handle (Enter sets it; the release does nothing more); `unit-height.mjs` still 34/34.

## Known limits (now)

- Lowering a ceiling a long way (230 mm on the user's building) can leave a drain whose outlet has no clear way out
  among the services that moved with it; it is marked stale with its unit named (re-route its run).

- The duct designer keeps to the soffit level: where a sloping roof comes lower near the eaves it does not steer
  round it (DU_SOFFIT flags a duct that reaches it). A slab with beams counts its beam bottom everywhere.
- Services run low above the ceiling, never up inside a tall roof space; the refrigerant pair's one corridor level
  rises over a higher ceiling zone everywhere.
- The drain planner does not hold drains above the ceiling (as before); the checks flag one in the space over it.
  Drains keep within 400 mm of the void's floor, however tall the roof space.
- Hip roofs on outlines that are neither convex nor right-angled are drawn as gables (a note says so); overlapping
  roof parts are drawn whole (seen from above they read right; a see-through roof shows the buried part).
- With a solid roof, the HVAC equipment outlines (drawn over everything by design) show through it.
- The 3D picks a see-through roof too (services and walls first): click outside the building or press Esc to clear.
