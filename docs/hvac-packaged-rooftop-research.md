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

## Not in this phase

Gas heat sections, heat recovery, return fans and their controls; floor-standing ducted VRF indoor units (Phase 3,
with the MHI range); makers beyond these three (added from their catalogues the same way).
