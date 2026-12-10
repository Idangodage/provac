# Drawing tools: port buttons, typed lengths, the draft bar, edits in place (9 December 2026)

Another AI tool (Antigravity, by the files' times) started these on the night of 6–7 December and stopped part-way: 10
type errors, the port buttons on no canvas, and nothing behind the buttons that start or continue a run. Finished and
switched on on 9 December.

## What is there

- **Port buttons** (`SmartPortOverlay.tsx`, from `equipmentConnectionState.ts`):
  - A unit, an air terminal or a gully shows its ports as small pills ("+ SA", "+ RA", "+ G+L", "+ CD"):
    - hovering a bare one: its open ports only;
    - one selected: its connected ports too, "✓".
  - "+" starts the right run there in one click:
    - a duct from the collar (or continuing a collar's run that still ends open);
    - a duct drawn back from a diffuser's spigot;
    - the pipe pair from its stubs;
    - a drain from the unit's outlet or from an open drain end.
  - "✓" selects what is connected.
  - Shown with the Select tool on the plan, and not while drawing or while an Auto route preview is open.
- **The draw bridge** (`hvacDrawSessionBridge.ts`):
  - a small store with what is being drawn (domain, started, typed length, level);
  - the handlers DrawingCanvas registers: start from a port, continue a duct run, a leg of a typed length, undo a
    point, finish, cancel, a level, place the branch kit.
  - The duct tool says its own draft. The pipe tool's and the drain's are said by DrawingCanvas.
- **The draft bar** (`HvacDrawBar.tsx`):
  - while a duct or a pipe is drawn: the length being typed ("1500 mm · Enter adds it"), Undo point, Finish (ducts)
    and Cancel;
  - the drain strip keeps its own (Backspace, Step back).
- **Typed lengths:**
  - digits then Enter add a leg of that length along the cursor's constrained direction (`useDuctTool`
    appendLegLength; the pipe tool's appendSegmentLength; drains, appendDrainDrawLength);
  - Backspace takes a digit back, then a point.
- **The duct tool** (`useDuctTool.ts`):
  - starts from a collar (startFromPort), or terminal-first from a bare diffuser or grille (startFromTerminal: drawn
    back to a duct or collar);
  - undoes the last point; `[` and `]` set a point's level;
  - finishes on Enter or the bar's Finish (finishDraft).
- **A placed duct edited in place** (`DuctOverlay.tsx`, `ductEdits.ts`, `ductEditController.ts`), each one undo:
  - drag a corner (the legs either side move across and keep their angles);
  - double-click a straight to put a point in it, then drag a half sideways for an offset;
  - right-click or Alt+click that point to take it out;
  - slide a take-off along its main, its runout following;
  - a grip at an open or capped end continues the run.
- **A gas/liquid pair edited as one** (`PipeStudioOverlay.tsx`, `pipeBundleEdit.ts`):
  - a bend put in, taken out or a leg dragged on one line is made on its partner at the matching place;
  - Alt edits the one line clicked.

## Put right on 9 December

- **Type errors:**
  - a pipe skeleton's leg runs from `nodes[leg.index]` to `nodes[leg.index + 1]` (pipeBundleEdit used fields that do
    not exist);
  - a take-off's parent id is read before the callback (ductEdits);
  - a drain's gully is its `drainEnd` (equipmentConnectionState).
- **Switched on:**
  - the port buttons are mounted on the plan;
  - the bridge's handlers are registered in DrawingCanvas;
  - the duct tool returns finishDraft;
  - the bar shows the draft controls.
- **Found on the canvas and put right:**
  - the bar's buttons took the keyboard, so after Undo point the next length went nowhere and Enter clicked Undo
    again; they no longer take focus;
  - the grip at a capped end continued nothing; the duct tool now continues a capped end too, the cap giving way
    to the legs drawn on (a draft dropped leaves it);
  - the port pills were kept apart as circles, so a pill overlapped its neighbour; they are kept apart as boxes;
  - the pills sit above the drain layer's markers, since they show only on a hover or a selection.
- **Tests:**
  - `equipmentConnectionState.test.ts`: a bare unit's collars, a connected and an open run, a diffuser, the pills
    laid clear;
  - `ductEdits.inPlace.test.ts`: a point in and out, a take-off kept in place, a corner moved square;
  - `pipeBundleEdit.test.ts`: the partner leg, corner and point.
- **In the app** (`D:/claude-tmp-vrf-check/drawing-tools.mjs`, :3000), 13/13 with the project restored exactly:
  - hover and selection show the unit's ports;
  - "+ SA" takes the duct tool out with a draft from the collar;
  - the typed length shows on the bar; Undo point, then 1200 and Enter, then Finish lays one 1200 mm duct;
  - "✓" selects it; the end grip continues it; Cancel drops a draft;
  - a double-click puts a point in a leg, and one undo takes it out.

## Known limits

- Finish on the bar is for ducts. A pipe finishes on a port or a line, a drain on a drain or a termination, as before.
- Hover shows ports only where the canvas reports the element under the cursor (the store's hovered element).
  Selecting always shows them.
