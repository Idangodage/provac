# Roof, slab and ceiling

**Request (8 November 2026):** concrete soffit/slab; roofs at different angles in clay tile, asbestos (fibre-cement),
metal and other coverings; ceilings below the soffit (2 ft tiles, strips, white painted board with access for the
indoor units); units, pipes and ducts kept in that void; the roof and ceiling chosen (optionally) before Auto route;
slabs and roofs also made by hand for different scenarios. Plan approved "visuals first": P0–P3 (model, panel, 3D,
plan, drawing) are built; P4–P6 (routing inside the void, the Auto route row and checks, proof) wait for the user's
review.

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

## Known limits (now)

- Auto route does not read the parts yet: it still uses one soffit (the routing ceiling limit) and the ceiling the
  units imply (P4).
- Hip roofs on outlines that are neither convex nor right-angled are drawn as gables (a note says so); overlapping
  roof parts are drawn whole (seen from above they read right; a see-through roof shows the buried part).
- With a solid roof, the HVAC equipment outlines (drawn over everything by design) show through it.
- The 3D picks a see-through roof too (services and walls first): click outside the building or press Esc to clear.
