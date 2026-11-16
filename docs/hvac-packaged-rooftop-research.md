# Air-cooled packaged and rooftop units: research (Phase 2, 15 November 2026)

What the library's packaged and rooftop units are drawn and designed from. Every figure below is the maker's own,
from the document and page named, unless it is marked **figure** (read from the maker's dimensioned drawing, not
from a table) or **planning** (not published; a practice value the project uses until the maker's figure is
loaded). Data lives in `packages/drawing-engine/src/data/packagedUnitSpecifications.ts`.

## What a packaged unit is

A self-contained air conditioner: compressor, condenser coil and fans, evaporator coil, supply fan, filters and
controls in one weatherproof casing. No refrigerant pipes leave it; it connects to supply and return ducts, a
condensate drain and power. Placed:

- **Rooftop, down-flow**: on a roof curb on a flat roof; supply and return leave through openings in the base,
  inside the curb, and drop through the roof into the ceiling void (Trane IntelliPak, figure 40).
- **Rooftop or ground, horizontal (side discharge)**: on rails or a pad; supply and return side by side on one face,
  ducted to the building (Carrier 50TJM "Side by Side supply and return air", "No roof curb needed").

## Models in the first library

### Carrier Desert Master 50TJM, 50 Hz (Middle East) — horizontal, side by side

Source: Carrier, *50TJM single-packaged rooftop units, product data* (50 Hz), pages 5–18 (shareddocs.com
50TJM-PDC04-50hz).

| Size | Nominal | Net cooling | Standard airflow | Casing W × D × H (mm) | Weight (kg) |
| --- | --- | --- | --- | --- | --- |
| 50TJM-18 | 15 TR | 50.6 kW (172,724 Btu/h) | 5,300 cfm | 2182 × 2338 × 1348 | 860 |
| 50TJM-24 | 19 TR | 61.2 kW (208,745 Btu/h) | 6,700 cfm | 2182 × 2338 × 1348 | 880 |
| 50TJM-28 | 23 TR | 76.0 kW (259,367 Btu/h) | 8,000 cfm | 2432 × 3098 × 1374 | 1125 |
| 50TJM-34 | 28 TR | 88.8 kW (302,972 Btu/h) | 9,000 cfm | 2432 × 3098 × 1374 | 1150 |

- Rating (page 6): AHRI 210/240 or 360, 80 °F db / 67 °F wb indoor, 95 °F outdoor, side discharge, 0.4 in. wg
  external static.
- Openings on the front face (pages 9–10): sizes 18/24 supply 638 W × 898 H, 186 from the left end, return
  850 W × 1000 H, 243 from the right end, both 225 above the base; sizes 28/34 supply 753 W × 998 H, 252 from the
  left, 260 up; return 850 × 1000, 241 from the right, 248 up.
- Supply fan (page 8): centrifugal forward-curved, belt drive; 3.0 kW (18), 4.0 kW (24, 28), 5.5 kW (34).
  Standard motor and drive, the bold part of the fan tables (pages 15–18), as external static ranges by airflow:
  - 18: 4,000–5,000 cfm 0.8–1.8; 5,500–6,000 0.6–1.6; 6,500 0.4–1.2; 7,000 0.2–1.0 in. wg.
  - 24: 5,000 0.8–2.0; 5,500 0.8–1.8; 6,000 0.6–1.8; 6,500 0.6–1.6; 7,000 0.4–1.2; 7,500 0.2–0.8.
  - 28: 5,000–6,500 1.0–2.0; 7,000 0.8–1.6; 7,500 0.6–1.4; 8,000 0.4–1.0; 8,500 0.4.
  - 34: 7,000 0.6–2.0; 7,500 0.6–1.8; 8,000 0.4–1.8; 8,500 0.2–1.6; 9,000 0.2–1.2; 9,500 0.2–0.8; 10,000 0.2–0.4.
  Filters' static is added to the external static before the table (note 2).
- Drain: 3/4 in. connection (page 8 "Drain Pan connection Size 19.05 mm"; drawings: Ø3/4" drain connection at the
  right end, 142 / 165 mm above the base).
- Clearances (pages 9–10, note 4): rear 2134 mm for coil removal (1219 mm if the coil comes out through the top),
  top 1829 mm for the condenser fans, sides 1219 mm for compressor, filter and control access.
- Two scroll compressors, two circuits, R-410A; power 400/3/50 (option 9); 10 % fresh air opening.

### Daikin UATQ-CGXY1U, 50 Hz (Middle East) — rooftop, cooling only

Source: Daikin MEA, *High ambient high efficiency rooftop unit UATQ-CGXY1U 15–25 ton, cooling only 50 Hz*,
DMEA22-084UAE, page 7.

| Model | Cooling at 35 °C | at 46 °C | Airflow | ESP | H × W × D (mm) | Weight (kg) |
| --- | --- | --- | --- | --- | --- | --- |
| UATQ180CGXY1U | 51.3 kW | 44.8 kW | 7,000 cfm | 50–500 Pa | 1690 × 1988 × 2079 | 840 |
| UATQ210CGXY1U | 61.3 kW | 53.0 kW | 7,600 cfm | 50–500 Pa | 1650 × 2430 × 2190 | 930 |
| UATQ240CGXY1U | 68.8 kW | 59.3 kW | 8,000 cfm | 50–500 Pa | 1650 × 2430 × 2190 | 940 |
| UATQ300CGXY1U | 83.5 kW | 71.2 kW | 9,000 cfm | 50–500 Pa | 1950 × 2430 × 2210 | 1090 |

- Rating: 27 °C db / 19 °C wb indoor, 35 °C (T1) or 46 °C (T3) outdoor; R-410A; 380–415/3/50; cooling 19–52 °C.
- Belt-driven supply fan (Qatar edition, "Flexibility of air supply").
- Not published in this catalogue: duct openings, curb, drain connection, clearances. The library gives these
  units **planning** openings (side by side on one face, sized for about 5 m/s at the rated airflow), a 3/4 in.
  drain and 1200 mm service clearances, all marked planning until Daikin's dimension drawing is loaded.

### Trane IntelliPak 1, 60 Hz — rooftop, down-flow on a curb (the high end)

Source: Trane, *Packaged rooftop air conditioners IntelliPak 1 with Symbio 800, 20 to 130 tons*, RT-PRC121H-EN
(22 August 2026): general data page 48 (table 21), dimensions page 141 (table 97), roof curb page 145 (figure 40,
table 101), weights page 149, static budget example page 39.

| Size | Supply airflow (FC fan) | ESP range | Casing L × W × H | Curb A × D, height |
| --- | --- | --- | --- | --- |
| 20 t | 4,000–9,000 cfm | 0.25–4.0 in. wg | 24'-1 3/8" × 7'-6 1/2" × 7'-3" (7350 × 2299 × 2210 mm) | 16'-3 7/8" × 7'-0 13/16" (4975 × 2154), 14" (357) |
| 25 t | 5,000–11,000 | 0.25–4.0 | as 20 t | as 20 t |
| 30 t | 6,000–13,500 | 0.25–4.0 | as 20 t | as 20 t |
| 40 t | 8,000–18,000 | 0.25–4.0 | 32'-10 1/2" × 7'-6 1/2" × 7'-3" (10020 × 2299 × 2210) | 19'-1 15/16" × 7'-0 13/16" (5840 × 2154), 14" |
| 50 t | 10,000–22,500 | 0.25–4.0 | as 40 t | as 40 t |

- Down-flow curb openings (table 101, figure 40): return J × K, 5'-8 13/16" × 2'-0" (1748 × 610 mm); supply P × S,
  5'-9 1/2" × 2'-3 5/16" (1765 × 694 mm) for 20–30 t and 2'-5 15/16" (760) along the curb for 40–50 t; their
  positions along the curb **figure** (read from the drawing: the return near the curb's return end, the supply
  ahead of the condenser section).
- Weights: approximate operating weights only for heat pumps (table 103: 30 t 6309–7798 lb, 40/50 t
  10076–12125 lb); cooling-only weights by configuration in Trane Select Assist. The library gives the heat-pump
  figure as an upper bound, marked planning for cooling-only units.
- Drain: 1 in. NPT-F condensate drain, both sides (figure 37).
- Clearances (figure 37): 6'-0" to 8'-0" service clearances round the unit; side-by-side units 150 % of the single
  unit clearance apart (page 28).
- A worked static budget (page 39, 50 t at 17,500 cfm): supply duct 1.20, evaporator coil 0.60, return duct 0.65,
  heat exchanger 0.31, filter 0.10, economiser with relief fan 0.12, **roof curb 0.13 in. wg**, total 3.11 in. wg.

## Practice the design follows

- **Drain trap (draw-through)**: the trap's depth is the fan's greatest negative static at the drain pan plus 1 in.
  (25 mm), its outlet leg half that (Marlo Coil, *Condensate drain trapping*; makers' IOMs). Worst case: dirty filters
  and coil.
- **Curb**: openings in the curb carry gaskets; ducts are hung from the structure below, with flexible connections
  at the unit to keep the fan's vibration out of the building (Daikin and Trane IOMs). Size ducts for the airflow
  and static, not to the unit's openings (York IOM).
- **Static**: everything outside the unit counts against its external static: ducts, terminals, curb (0.13 in. wg
  in Trane's example), return; filters beyond the unit's own are added first (Carrier fan table note 2).
- **Clearance**: maker's service and airflow clearances; units side by side 150 % apart (Trane).

## Ducts from a packaged unit (Part 3)

A packaged unit is an air unit like a ducted one (`duct/airSystemUnits.ts`): air systems, terminal assignment, Auto
duct, Auto route, sizing, the duct cards and the unit panel take it. What differs is how its ducts reach the ceiling
void (`duct/packagedDuctConnection.ts`); from there the layout designs as from a ducted unit's collar.

- **Ports** (`duct/ductAirPorts.ts`): a side-discharge unit's collars on its front face (maker's front elevation, a
  25 mm flange); a down-flow unit's openings in its base (`base`), over its curb. A base opening's drop turns along
  the opening's short side: a 1765 × 694 mm IntelliPak supply turns along its 694 mm (the other way it would stand
  1.77 m tall in the void).
- **Down-flow on the roof**: the drop goes straight down from the opening through the curb and the roof, its elbow in
  the void turning toward the service's terminals. The plan lists the roof penetration (RP-01, inside the unit's
  curb, its opening = the duct's outer size + 25 mm all round).
- **Horizontal unit on the roof**: out of the collar over the roof, then down through it (RP-01 with a duct curb of
  its own). Refused where the collar faces off the roof.
- **Horizontal unit on the ground**: out of the collar toward the building, up beside the outside wall (its top elbow,
  R = 1.5 H, ended 50 mm before the wall: a wall takes a plain straight), through the wall into the void. That
  crossing is the connection's own: planned (a weatherproof sleeve), never refused by verification. Refused where
  the collar does not face the building within 12 m, or the unit stands too close to the wall for the turn up.
- **Section**: the collar's, no taller than the void takes above the terminals' spigots; a side collar's widened to
  keep its area (at most 4 : 1, and no wider than the room beside the collar next to it, 100 mm between the two); a
  base opening's keeps its width (it drops inside the curb). The transition is right after the flexible connector.
  A drop too short for the connector, the transition and the elbow is refused with the lengths (a 20-ton unit needs
  a void of about 1 m).
- **Side by side**: both connections are made first; each service's design keeps clear of the other's. Where a
  service's terminals lie on its own side (away from the collar beside it), its duct turns that way once inside, a
  duct's width in from the wall at a square vaned corner: supply one way, return the other.
- **The entry**: a packaged unit's fan outlet is behind the connection (the makers' fan ratings include the curb), so
  the layout keeps only a 600 mm straight past the entry, not the 2.5 diameters it keeps off a ducted unit's fan.
- **Sizing**: when Auto route sizes the system (constant friction), the connection is the run's head: it keeps its
  section, and the designed sizes start where it ends (before, the drop was re-sized to the main and its transition
  crammed into the curb). The run's level in the void is its highest point under the soffit, not its start above the
  roof. The transition where the connection ends takes at least 22° a side (45° included, SMACNA Fig. 2-7): from a
  1.75 m opening the project's gentler taper (14°) would run 2.7 m before the first take-off.
- **Checks**: while Auto route keeps to the building (parts drawn, "inside the ceiling void" on), the drawing's duct
  checks read the building's soffit as Auto route does, so a duct hung under the roof slab is not called above the
  soffit the settings still give.
- **By hand**: the duct tool started on a packaged unit's collar starts the run with the same connection (the drop
  turning its default way), or says why there is none.

Known limits: one level in the void, so where each service's terminals lie on both sides of side-by-side entries one
main would have to cross the other: Auto route does not yet drop one under the other (zone the terminals, or place
the unit so its collars face their own halves). A down-flow unit's drop turns only along its opening's short side and
its main narrows from the opening after it: terminals within about 3 m of a drop, or a project taper gentler than
22°, can leave no clean layout. A drop plenum under the curb (trunks leaving it any way, at their own size) is the
answer and the next step. The hanger rule near the unit connection still asks a curb-supported drop for a hanger
(a warning, for Part 4's checks).

Proof in the app (15 November 2026, `packaged-ducts.mjs`): the user's building under a roof slab (top 4000), a
Trane IntelliPak-20 placed from the toolbox over the top hall on its curb (4357), six diffusers and four grilles,
900 L/s typed; Auto route designs the unit, both runs drop from the base openings through the roof inside the curb
(RP-01), all ten terminals served, applied with no errors (duct defaults for the test scene; at the project's 14° taper
and 20 s budget this tight hall has no clean layout, as above).

## What a packaged unit stands on (before Part 4)

Your screenshot of 15 November showed a side-discharge unit straight on the roof slab, its duct running a long sloped
transition along the roof before a short drop. Now every unit stands on a support of its own, chosen on its card
(`packaged/packagedSupport.ts`), its base that high above the roof's (or the ground's) top:

| Unit and place | Support (default first) | Height | Source |
|---|---|---|---|
| Down-flow, roof | The maker's roof curb | the maker's (IntelliPak 357 mm) | Trane RT-PRC121H fig. 40 |
| Side discharge, roof | Concrete plinths and a steel frame, anti-vibration mounts | clear under it by its width: 356 / 457 / 610 / 762 / 1219 mm up to 610 / 914 / 1219 / 1524 mm wide and over (every unit in the library 1219), typed lower where the authority accepts it (least 375) | AHRI Guideline B table 1 (formerly IBC 1509.7.2) |
| Side discharge, roof | Full roof curb with a horizontal-to-down adapter | 356 mm (14 in.) | the makers' factory curbs; flashing at least 203 mm above the roofing (NRCA) |
| Any, ground | Concrete pad | 150 mm, 150 mm beyond the casing | Carrier, slab mounting |

- **The frame**: two rails (channel 150 × 90) along the collars' face, under the casing's edges, 300 mm past it at
  each end (Greenheck: at least 12 in.), cross members there; legs (SHS 100) on 400 × 400 concrete plinths (150 to
  300 mm high, the roofing turned up over them); mounts (75 mm) under the casing. Nothing stands in front of the
  discharge. It must stand on the roof with its plinths, not only its casing.
- **The adapter**: the curb under the whole casing, grown on the collars' face by the plenums' depth (the deeper
  collar's height + 100); a plenum per collar turns its air down into the curb, its down opening the collar's width
  by its height (the same area). The ducts start there (ports `base` and `adapter`), drop through the roof inside the
  curb as a down-flow unit's do; the flexible connector is at the unit's collar inside the adapter, not on the drop.
- **The connection from a frame** (`duct/packagedDuctConnection.ts`): out of the collar at the collar's own size (no
  transition on the roof), a short square vaned elbow down, the transition to the void's section in the drop right
  below it (concentric, at least 22° a side), then down through a duct curb of its own (300 mm upstand, rails 50 mm)
  and the roof. Where the frame is too low for the transition to end above the curb, it is made right after the
  connector, as before. The run records its connection's legs (`leadLegs`): the sizes start where it ends.
- **A down-flow unit's drop** keeps its opening's width in the void, but no flatter than 4 : 1.
- **Roof penetration** RP-01: inside the unit's curb (maker's curb, adapter), or the drop's own duct curb (frame),
  drawn in plan and 3D round the drop.
- **Supports**: the connection above the roof is carried by the unit's collar and the duct curb: no hanger from the
  soffit below it.
- **Drawings placed before**: a unit placed before it had a support is raised onto its default one when the drawing
  loads (a side-discharge unit on the roof onto its frame, 1219 mm; a ground unit onto its pad); its ducts are then
  Auto routed again.
- **Bill of materials** (`packagedSupportBill`, listed in Part 4): plinths and their concrete, channel, legs, steel
  weight, mounts; curb length and adapter plenums; the maker's curb; the pad's concrete.

## Concrete, steel or both, and the isolators (16 November)

Every support can now be built all of concrete, all of steel, or of both, chosen on the unit's card, and the unit
stands on isolators chosen there too (`packaged/packagedSupport.ts`). Its 3D body is drawn as built
(`packaged/supportDetails.ts`, `three3d/supportDetailMeshes.ts`), down to the studs, nuts, washers and neoprene.

| Unit and place | Concrete | Steel | Concrete + steel |
|---|---|---|---|
| Side discharge, roof | reinforced plinths under the base rails, 300 mm by default (150 to 1500), the roofing turned up their sides; the roof between them cannot be maintained, so the card asks the authority's agreement where the AHRI clearance is not met | a galvanised frame on SHS 100 posts, each on a 250 × 250 × 15 base plate on 25 mm non-shrink grout, four M12 chemical anchors, a flashing boot clamped round it; AHRI clearance by width | plinths and frame (the default), each post on a 220 × 220 × 12 plate with four cast-in studs |
| Down-flow, roof | a cast concrete kerb, 150 mm walls, on the maker's curb outline and its height | the maker's galvanised curb on the slab (the default) | the maker's curb on a 150 mm concrete upstand |
| Ground | the 150 mm pad (the default) | (none) | a galvanised channel skid on 400 × 400 footings 150 mm above the ground |

The curb with its adapter stays as the side-discharge unit's fourth choice.

**Isolators** (VISCMA types; the University of Houston 23 05 48, Michigan and Northwestern 23 05 50 master
specifications, whose schedules follow the ASHRAE Handbook's isolation selection guide):

| Isolation | Deflection | Height under the unit | As drawn |
|---|---|---|---|
| Neoprene pads (type 1) | 4 mm | 32 mm | two 10 mm ribbed layers on a galvanised separator plate, a 10 mm load plate on top |
| Neoprene mounts (type 2) | 10 mm | 65 mm | a moulded neoprene body on a base plate fixed by two studs, a cap, the levelling bolt with its washer and nut |
| Open spring mounts (type 3) | 25 or 50 mm | 140 / 200 mm | a powder-coated base plate on a 6 mm neoprene pad, two studs in neoprene sleeves, the coil spring, its top plate, the levelling bolt |
| Restrained spring mounts (type 4) | 25 or 50 mm | 180 / 240 mm | as type 3 in a housing: side plates, a floating top plate held by two limit-stop bolts in neoprene bushings, four anchors |
| Curb neoprene strip | 3 mm | within the curb | a 50 mm neoprene strip round the curb's top |
| Spring curb rail | 25 or 50 mm | 120 / 170 mm | aluminium rails top and bottom, springs every 450 mm, a weather seal on the outer face |

- **Defaults**: on a roof, restrained springs at 25 mm (outdoor equipment is held against wind, 50 psf in the
  specifications; their schedules give 25 mm for air-cooled units of 7.5 to 20 tons on a roof); on the ground,
  neoprene pads; on a curb, the curb's neoprene strip (the schedules: rooftop units on a curb, type 1).
- **Loads**: each isolator carries the unit's weight shared equally (the maker's published weight, else 20 kg per kW,
  planning), rated for a quarter more (the compressor end is heavier); the card shows "6 isolators, 147 kg each, rated
  270 kg". They stand no more than 1200 mm apart along each line (a rail deflects no more than 1/360 of its span),
  always inside the casing's edge, never under the discharge.
- **Heights**: a frame's height takes its isolators in (its rails drop); a pad, a skid, a concrete plinth or a spring
  curb rail has them on top, so the unit stands higher. Units placed before this get their default isolation recorded
  when the drawing loads (only a ground unit moves: 32 mm up onto its neoprene pads).
- **Bill of materials**: concrete (m³) and reinforcement (80 kg/m³, planning), the roofing upstand round concrete on a
  roof (m), channel and posts (m) and their steel (kg, plates included), base plates, chemical anchors or cast-in studs,
  flashing boots, the isolators (count, deflection, rating) and their fixings, the curb, strip or spring rail (m).
- **Drawn as built**: chamfered concrete with the dark roofing band, galvanised channel and hollow sections, grout and
  base plates with gussets, zinc-plated studs, hex nuts and washers, black neoprene, blue powder-coated springs in grey
  housings; one merged mesh a material per unit. In plan: concrete outlined on a concrete tint, steel dashed, posts and
  plates outlined, a spring a ring with its centre, a pad or mount a small square.

## What the proof found (before Part 4, D)

Checking the supports and crossovers in the app on the hall of your screenshots (a Carrier 50TJM-24 on its frame,
900 L/s, six diffusers west, four grilles east, the roof slab's soffit at 3800, the terminals' plenums up to 2835)
found three faults, now put right:

- **The Auto duct card designed without the building.** Auto route reads the roof, slab and ceiling (their soffit,
  the void's floor, the keep-outs); the card, a system re-designed in another shape and a turned unit's re-design read
  only the project's own soffit, which falls back to the pipes' 2900 mm when none is set. Under a roof slab at 3800,
  a rooftop unit's ducts then had no room above the terminals: "No buildable layout" on the card where Auto route
  designed. Now all three design under the building as Auto route does (`drawingBuilding.ts` `ductDesignInBuilding`,
  the worker sets the run's building), and a preview made for one building goes when the building changes.
- **A unit's own drop was not solid to its own design.** The other service's connection was an obstacle; the
  service's own was not, so a branch could be laid along the collar's face through the drop's bottom elbow ("E-06
  crosses E-02 of its own run"). Now the router and the runouts keep clear of it too; the trunk and stub checks pass
  over it as they pass over the unit's casing, since both lie behind the collar (`ServiceCtx.behindCollar`).
- **A large collar came into the void whole, among the terminals' plenums.** The connection's section was the
  collar's wherever the room down to the spigots held it: the supply's 638 × 898 sat with its insulation 8 mm into the
  plenums' tops, and the router had to steer the main round every terminal. Now a section whose bottom would come
  down among the plenums is flattened in the drop's transition to run over them, where that keeps the collar's area
  (the supply: 700 × 850, its bottom at 2900): mains over the terminals, the runouts dropping to the spigots. Where
  flattening would cost area (a down-flow opening inside its curb, a collar beside another), the level is as before:
  raising both services into one band over the plenums left no room for one to cross the other ("the void is 520 mm
  at the crossing; the two ducts need 921").

Still open: in that hall, Rectangular, the return (850 × 1000, kept whole beside the supply's drop) loops round its
four grilles, doubling back up to 5 m, so its design is refused (for study only); the supply designs clean.

## Split systems: high capacity, air-cooled (16 November)

Not in the drawing before 16 November: the library held single-package units only. A split system is a packaged air
handler indoors (DX coil, supply fan, filters; ducted) and an air-cooled condensing unit outside (compressors,
condenser coil and fans), joined by a suction and a liquid line per refrigerant circuit. The first library
(`data/splitSystemSpecifications.ts`), from the makers' 50 Hz documents:

| Pair | Air handler (upright W × D × H, kg) | Condensing unit (W × D × H, kg) | Circuits | Net cooling |
|---|---|---|---|---|
| Carrier PowerCOOL 6 TR | 40RUM07, 1254 × 719 × 1424, 181 | 38AUMZ07, 1161 × 1504 × 1165, 176 | 1 | 20.2 kW |
| Carrier PowerCOOL 7.5 TR | 40RUM08, 1254 × 719 × 1424, 183 | 38AUMZ08, 1161 × 1504 × 1165, 177 | 1 | 27.3 kW |
| Carrier PowerCOOL 10 TR | 40RUM12, 1254 × 719 × 1424, 193 | 38AUMD12, 1161 × 1504 × 1368, 234 | 2 | 35.2 kW |
| Carrier PowerCOOL 12.5 TR | 40RUM14, 2261 × 719 × 1424, 315 | 38AUMD14, 1161 × 1504 × 1368, 297 | 2 | 43.4 kW |
| Carrier PowerCOOL 15 TR | 40RUM16, 2261 × 719 × 1424, 323 | 38AUMD16, 2157 × 1143 × 1339, 332 | 2 | 55.1 kW |
| Carrier 20 TR | 40RUA28, 2515 × 829 × 1665, 477 | 38AUD25, 2187 × 1704 × 1279, 409 | 2 | 67.9 kW (planning) |

Sources: Carrier 40RUM and 38AUM 50 Hz installation, operation and maintenance manuals (Saudi Airconditioning
Manufacturing Co., Jeddah: physical data, dimensioned drawings, piping recommendation, fan performance); Carrier
38AU/40RU ratings (Carrier Middle East, Saudi Arabia); Carrier 40RFA/40RUA product data (50 Hz, form
40RF-RU-7-30-C01PD); Carrier 38AUD sizes 16-25 installation instructions (50 Hz). Trane's Odyssey (TWE air handlers,
TTA condensing units) waits: its condensing units' 50 Hz data could not be loaded (the catalogue's link is gone).

- **Air handler**: multi-position. Upright, its fan outlet(s) on top, its return through the filter section low in its
  front; on its side (hung), the outlet at one end and the return in a long face. Airflow, nominal and range (40RUM07:
  1133 L/s, 850 to 1416); external static at nominal airflow with the factory motor and drive options, read from the fan
  tables (400 to 500 Pa; more with a field-supplied drive). Coil connections on its right side, per circuit (40RUM:
  7/8 in. suction; 3/8 or 1/2 in. liquid; 40RUA28: 1-3/8 and 5/8). Condensate drain 1-5/8 in. OD (40RUM), trapped for
  its negative static (draw-through fan). Clearances: rear 914, front 762, right 1067 (connections), left 762 mm.
- **Condensing unit**: air in through the coil at the sides, out through the fans on top; clearances 914 mm on one coil
  side, 305 on the other, 1524 overhead, 1067 at the control box (NEC). Service valves on one side, per circuit.
- **Two circuits** (38AUMD, 38AUD): two line sets; never joined to a single-circuit coil. The coil's lower segment on
  circuit 1 (first on, last off): upright, the 40RUM's segment 2; on its side, segment 1.
- **Line sizes** (per circuit), from the makers' tables by linear and equivalent length (equivalent: the linear run
  with the fittings' equivalent lengths added), in five bands up to 38 m linear and 57 m equivalent; longer: the
  maker's advice. 38AUM: 7/8 in. suction throughout, 3/8 or 1/2 in. liquid. 38AUD25: 7/8 in. suction to 7.5 m, 1-1/8 to
  30 m, 1-3/8 beyond; 1/2 in. liquid (5/8 allowed in the longest bands for more lift).
- **Height**: the condensing unit may stand up to 60 m above its air handler (suction riser: no larger than 1-3/8 in.,
  1-5/8 for the 38AUMZ08 and 38AUD25, so the oil returns); the air handler above the condensing unit lifts the liquid
  only as far as the table's maximum lift for the band (7.5 to 38 m).
- **Fittings at the air handler**: a filter drier and sight glass in each liquid line at the coil; a liquid-line solenoid
  valve where the liquid line is longer than 23 m (38AUM). Suction lines insulated (closed-cell) from coil to service
  valve.

### In the drawing (Part B)

- **Toolbox**: the group "Split Systems (Air-Cooled)", each pair's air handler and condensing unit (`split-ahu-*`,
  `split-cu-*`). Two element types, `air-handler` and `condensing-unit` (category `split-system`), so nothing that reads
  VRF indoor and outdoor units takes them for one.
- **Air handler** (`split/splitUnitModel.ts`): placed in a room, upright on a 150 mm pad with neoprene pads (its base
  182 mm up). Its card switches it **on its side, hung**: lying on its left side (its height along its width), its top
  300 mm under the structure, on a trapeze (a 41 mm galvanised strut channel under each end, 150 mm in, past its sides by
  110 mm), four M12 rods beside the casing with a spring hanger high in each, nuts and washers under and over each
  channel, a plate at the structure (its soffit recorded with it, so the rods reach it at any level after). Set upright
  again, it stands on the floor it stood on. Turned, everything turns with it: the fan outlets at its -x end, the coil's
  stubs on top, the drain underneath, the return in its front. On its side it stands as tall as it is wide (the
  40RUM14/16: 2261 mm), so under a 3.8 m soffit its trapeze is 1.2 m above the floor: the card says when it is under
  the 2032 mm (80 in.) headroom (IBC 1003.3.1).
- **Its duct collars** (`duct/ductAirPorts.ts`): upright, the fan outlet on top (the duct rises from it, 35 mm collar);
  two outlets (40RUM14/16, 40RUA28) as the one discharge plenum over both that site practice joins them into; hung,
  the outlet at its end; the return out of its front (20 mm frame). It heads an air system as a ducted unit does
  (`AIR_SYSTEM_UNIT_TYPES`), its airflow and the most external static its factory drives give read by duct design.
- **Condensing unit**: placed as a packaged unit is, free-standing: on a flat roof on concrete plinths and a steel frame
  (default), concrete plinths or a steel frame, on restrained springs; on the ground on a pad or a skid on footings. The
  same support section on its card (the frame's clear height by its width, AHRI Guideline B: 610 mm for the 38AUM07's
  1161 mm), the isolators loaded with its weight.
- **Pairing**: a system tag (`SS-1`) on both. A unit placed joins the nearest placed unit of the maker's match with no
  partner yet, else starts a system of its own. The card shows the partner (or which unit is not placed yet) and
  re-pairs with any placed match; the partner's old partner then starts a system of its own.
- **Drawn as built** (`split/splitUnitDetails.ts`, merged per material as the supports are): the air handler's painted
  casing on its base rail, the band where its fan section sits on its coil section, corner trims, latches, the maker's
  plate, the supply collars with their flanges, the return's flanged frame round the filters' pleats, copper stubs
  through rubber grommets with the suction's insulation started, the drain nipple; the condensing unit's base rail with
  rigging slots, corner posts and deck, the condenser coil behind louvres on three sides, the compressor compartment
  behind solid panels at the valves' end (its front when deeper than wide), each fan in its venturi with three pitched
  blades under a black wire guard, the service valves (brass body, stem cap, gauge port, copper stub). Plan symbols:
  the casing, fans, coil louvres, the compartment's edge, valves and stubs as rings, the outlets crossed, the return,
  the trapeze dashed and the rods as dots, the support under it.
- **Limits**: the card's arrangement switch moves the collars; ducts already drawn from it stay where they are (the
  card says so: design them again). The refrigerant lines, the drain and Auto route for the pair are Part C.

### Auto route for the split units (Part C)

- **Ducts** (`duct/airHandlerDuctConnection.ts`), made as a packaged unit's are: a lead from the collar to an entry in
  the void, which the layout designs from. Upright, the supply rises straight off the fan outlet on top (the flexible
  connector at the collar, the transition to the void's section in the rise), its elbow under the soffit turning
  toward the terminals but never back over the return's riser. The return leaves its front and rises beside the unit;
  a wide, low collar (the 40RUM's 1086 × 438) is made squarer in the riser (concentric, at the collar taper: 900 × 550),
  so the duct reaches the void at a section a main grows from. Hung, a collar below the void's duct level is led out
  and up; one already at that level needs no lead. A run's first leg may rise straight off a top collar (the planner's
  "first leg level" rule makes that exception, as for a base opening's drop). Proof: an upright 40RUM07 with six
  diffusers and four return grilles designs both services without an error (106 of its 400 Pa).
- **Limit**: hung, the 40RUM's front return is tall (438 wide, 1086 high): its level transition to the void's section
  is about 1.7 m, so return grilles closer than that to it cannot be served from it (a return plenum box, or a free
  return, is the site's answer).
- **Drains of units on a surface** (`condensate/surfaceDrainPlanner.ts`): packaged and rooftop units on a roof or the
  ground, and an air handler upright on its floor, each drain on their own (a trap is never shared). The trap at the
  unit (a draw-through fan: its static in mm of water plus the seal margin deep, the drain builder's unit trap); then
  down to the surface and on stands (roof, ground) or along the floor, falling at the preferred 2 % (1 % where the
  trap's outlet stands too low for it) to the outlet, the run turning down over it and ending an air break above it
  (IMC 307.2): a roof unit's to a roof drain on its roof, a ground unit's to a yard gully outside, an air handler's to a
  floor gully in its room. Routed round every unit and its support on the roof, never under its own casing, and on a
  roof never off it. Where there is none on the roof, outside or in the room, one is proposed (on a roof at the roof's
  edge nearest the unit, 450 mm in; else 700 mm out from its drain side), marked as proposed for the designer to keep,
  move or replace, and Auto route says so. A floor-standing air handler's trap outlet is only about 200 mm above the
  floor: its outlet must be close and open (no tundish), or the drain is refused with how much fall it lacks.
- **Outlets**: the roof drain is a new drain outlet (its dome strainer 100 mm over the roof, the air break above it):
  in the toolbox (placed on a flat roof's top), on the plan (its flange and the strainer's ribs), in 3D (the flashed
  clamping ring, the strainer with its slots and cap), in the bill. The yard gully is a trapped gully with an open
  grate outside. Surface drains have no hangers from the soffit (on a roof they would hang down to it); their stands
  come with the roof's pipe stands.
- **A hung air handler** drains through the ceiling-void network, as a suspended unit does: its drain underneath.
- **Refrigerant lines of a split pair** (`split/splitRefrigerantPlanner.ts`), laid by Auto route with gas and liquid
  ticked, each circuit a suction and liquid line from the condensing unit's valves to the air handler's connections.
  The system's lines run as one band on stands 300 mm over the roof (300 mm over the ground for a ground unit), a lane
  each (a two-circuit system's four), centre to centre the largest insulated pair the maker's table gives plus the
  drawing's pair gap (80 mm for a 38AUM), along the roof round its units and their supports and never off it. Each line
  comes off its own lane at either end, so none passes through another: straight out of its valve and down onto its
  lane (the lower valve's line coming down nearer the unit, the other passing over its riser); at an upright air
  handler, down through the roof beside it (the nearest 600 mm out) and straight into its connection, the highest
  connection's line nearest it, so no line coming in passes through another's riser; hung, its lane over its
  connection and the line straight down onto it. The band leaves the valves' side sideways and reaches the air handler
  along its connections' face (hung: across their line): of the four ways tried, the shortest that keeps that order at
  both ends. Each line is its own refrigerant pipe on its exact 3D path; the commit check's clash search allows a line
  to leave its own unit's casing straight out of a valve or connection (a hung unit's face up), and finds no line
  through another or through a unit (tested one and two circuits, upright and hung). The 40RUM's second-circuit stubs
  are drawn a coil segment (300 mm) above the first's (an estimate: the IOM gives no positions), clear of the first's
  insulated suction. Sizes from the maker's table by the run's length and its equivalent length
  (each bend a short-radius elbow's equivalent, planning values), checked against the maker's limits: the longest runs,
  60 m with the condensing unit above (its suction riser no larger than the maker allows, else a speed riser, and an oil
  trap at the riser's foot), the band's lift with the air handler above (the larger liquid line where the maker allows).
  Closed-cell insulation 19 mm on both lines. Said with the result: a filter drier and a sight glass in each liquid line
  at the coil, a liquid-line solenoid valve past the maker's 23 m. The lines are refrigerant pipes marked as the
  system's (`properties.splitLine`, with its signature as laid): they draw, edit, clash-check and bill as any; the VRF
  model leaves them out (its checks read VRF networks); a rerun replaces them unless one was edited by hand or locked.
  With split systems and no VRF one, the VRF planner's "place an outdoor unit" is not said.

### Stands, portals, clearances, checks and the bill (Part C4)

- **Stands under the runs on a roof or the ground** (`stands/pipeStandLayout.ts`, drawn by `stands/pipeStandDetails.ts`):
  a split system's lines over its condensing unit's roof, a rooftop or ground packaged unit's drain over its roof or
  the ground. As built: an H-frame of galvanised 41 × 41 strut (two posts on recycled-rubber feet, each post on a
  galvanised base plate, a strut across at the lines' underside, its slot along its top, a bolt head where each post
  meets it) or, under a low run (a drain 100 mm over the roof), the strut on a rubber block; on the strut a clamp per
  line, its band round the line (round an insulated refrigerant line's insert) on a foot, its two bolted ears either
  side. A band of lines side by side shares each stand. Spacing as the soffit clips' (copper 1.5 m to 19.05 mm OD,
  2 m above; the band's smallest line governing), PVC drains 1.2 m (IPC Table 308.5, 4 ft); the first and last stand
  of each straight near its bends. Stands keep off the units' supports (300 mm past their casings) and out of the
  portals, moving along the run to clear them (an end stand inward by up to half its gap, a middle one within the
  spacing's slack); a drain's stands follow its fall; a run's stub out of or into a unit has none (the unit and the
  riser beyond it hold it). Derived from the routes, never stored: the 3D (`three3d/pipeStandMeshes.ts`, merged per
  material) and the bill follow every edit. A level stretch at or above the structure it would hang from gets no
  soffit clip any more (`refrigerantSupports.ts`): its stands hold it.
- **Pipe portal** where a split system's lines go down through the roof: an insulated curb of galvanised sheet 200 mm
  high (8 in.) round them, 75 mm clear of each line's insulation, the roofing turned up its sides 150 mm, an aluminium
  cap with a drip edge, a rubber boot round each line on the cap, clamped at its top.
- **Clearances** (`packaged/unitClearances.ts`): round each condensing unit on a roof or the ground, its coil faces'
  air path (the smaller of the maker's two coil-side clearances, kept on every coil face), its control box's working
  space and the discharge above it; round a packaged unit, the maker's clearance on each face and above it. Auto route
  lays a split system's lines round the other units' clearances where it can (else across them, and says so); the
  checks find any run through another unit's clearance (a unit's own runs reach into its own).
- **Checks** (`packaged/packagedChecks.ts`, in the Design checks panel): isolators over their rating (each one's share
  of the unit's weight, a quarter more at the compressor end, over the largest rating its series offers) or not chosen
  by load (no weight); a split unit without its partner, a paired system without its lines (fix: Auto route them), a
  line whose units are gone; a system's lines beyond the maker's table, its condensing unit higher above its air
  handler than the maker allows, its air handler above it by more than its liquid line lifts (fix: the maker's larger
  liquid line where it lifts enough), a line not the maker's size for its run (fix: the table's size); a trap shallower
  than its fan's negative static now asks (fix: re-run the drains); a drain ending at an outlet Auto route proposed (to
  check on the roof: an approved point, IMC 307.2); a run through another unit's clearance. The fan's static against
  the ducts' is the ducts' own check (DU_AUTO_ESP), from the unit's fan data (a packaged unit's fan tables, an air
  handler's maximum).
- **Bill** (the project's): the stands (H-frames, low stands), their strut (m), a clamp per line per stand by size, the
  portals and their boots; each split circuit's filter drier and sight glass at the coil, a solenoid valve past the
  maker's length, an oil trap at the foot of a suction riser of 3 m or more, and UV protection over the lines'
  insulation outdoors (a jacket, or two coats of the insulation maker's coating: closed-cell insulation breaks down in
  sunlight), by the lines' length above the roof or ground; every unit's support added up by item (concrete m³,
  reinforcement, steel, plates, anchors, isolators and their fixings, curbs).
- **Not yet**: stands in the plan (they are in the 3D and the bill); stands under ducts on a roof (packaged units'
  ducts go down through their curbs).

### What the proof found (Part D)

- **In the app, the first split lines were refused on Apply**: through both units (the clash search knew no split
  unit's stubs) and knotted where they met them (the plan pair builder, given stubs one above the other and a guide
  with risers). Rebuilt as a band of lanes, a line each on its own 3D path, the stubs known to the clash search
  (Part C3); Auto route's own Apply check now passes them for one and two circuits, upright and hung.
- **With the drains ticked too, the lines were lost**: a drawing with split systems and no VRF one left the VRF
  planner idle, its result "incomplete", which sent Auto route to compare a drainage-first layout; that layout (and
  the clear-of-drains and high-pair ones) planned the refrigerant again without the split lines, and won with less
  pipe. Now the lines are laid once and are part of every candidate's refrigerant; with no VRF system the refrigerant
  is complete when they are laid (`unifiedAutoRoute.ts`, `withSplitLines`).
- **A building's structure kept out round the roof blocked the risers** through it: a split line's vertical legs now
  pass the building's structure at their portal (a level run in it is still a clash, and the building's own check).
- **The engine's proof** (`split/splitAutoRoute.test.ts`): a whole Auto route run over a split pair and a rooftop unit
  on a roof, refrigerant and drains together: both laid, nothing blocking Apply, stands under both runs and a portal;
  and again with the roof's structure kept out all round it. The in-app pictures (supports close up, the split pair on
  the hall, a roof drain) wait for the dev server, which stopped answering pages on 16 November.

## Not in this phase

Gas heat sections, heat recovery, return fans and their controls; floor-standing ducted VRF indoor units (Phase 3,
with the MHI range); makers beyond these three (added from their catalogues the same way).
