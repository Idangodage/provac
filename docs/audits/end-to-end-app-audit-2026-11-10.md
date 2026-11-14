**ProvacX end-to-end application audit — 10 November 2026**

**Assessment:** ProvacX has a substantial HVAC drawing and coordination engine, but the surrounding application is not yet dependable for issuing customer quotations. The highest-value work is to complete and validate the project → drawing → takeoff → pricing → proposal workflow. Several authorization and calculation defects should be fixed before production use with customer data.

This assessment concerns the repository in `D:/myWorks/ProvacX/provacx/provacx`, including its current uncommitted drawing-engine changes. Existing work was preserved. This audit changes no application code, accounts, database records or deployment settings.

**Scope and evidence**

Reviewed the Next.js application, authentication, organization context, tRPC routers, Prisma schema, drawing persistence, HVAC calculations, takeoff, BOQ editor, pricing, document editor, PDF integration, accessibility, responsive layouts, package configuration and available tests. Findings distinguish source inspection, safe in-memory reproduction, local HTTP/browser checks and proposed enhancements.

Local checks use the installed dependencies. Protected customer journeys were assessed from code; an authenticated, database-backed acceptance session was not performed. Browser screenshots cover public pages only. This is not a penetration test, standards certification, load test or verification of the deployed environment. HVAC recommendations assume the initial customer is a contractor or estimator working on commercial ducted/VRF projects; choose target countries and building types before implementing regulatory rule packs.

File references below are relative to the repository root. Line numbers refer to this working copy.

| Area | Assessment | Main implication |
|---|---|---|
| HVAC geometry and coordination | Substantial implementation | Preserve the existing engine and its domain tests. |
| Duct sizing, pressure and fabrication | Useful engineering tools with explicit assumptions | Validate inputs and data sources; connect outputs to estimating. |
| Project and organization journey | Incomplete | Returning users cannot reliably find and continue their work. |
| Drawing → BOQ → pricing → proposal | Disconnected and inconsistent | Displayed quantities and issued commercial documents can disagree. |
| Access control | Release-blocking defects | Viewer writes and foreign-record mutations are possible. |
| Quality and operations | Mixed | Type checks pass; lint/setup gates and business-journey coverage need repair. |
| UI/UX and accessibility | Drawing editor is ahead of the app shell | Fix navigation, persistence and feedback before a broad visual redesign. |

**What is already worth preserving**

- The monorepo separates API, database, shared models, drawing, BOQ, documents, OCR and PDF concerns. TypeScript, tRPC and Zod are sound foundations; a rewrite is unnecessary.
- The drawing engine implements equal-friction duct sizing, Darcy–Weisbach calculations, velocity/stock-size constraints, system pressure paths, balancing and combined supply/return ESP checks. See `packages/drawing-engine/src/components/canvas/hvac/duct/ductSizing.ts:1` and `ductSystemSizing.ts:1117`.
- The drawing engine already produces fabrication quantities, sheet area/mass, fittings, insulation, supports and penetrations. BOM and fabrication CSV exports exist in `ductBom.ts:270` and `DuctPanels.tsx:1194` in that directory.
- Condensate routing, slope/trap/pump checks, service clash handling and graph-based VRF/manufacturer-profile validation exist. These capabilities should not be listed as missing.
- `ductSources.ts` and `ductSettings.ts` distinguish checked references from project/fabricator practice. Extend this provenance into commercial outputs.
- The drawing wrapper persists through tRPC, deduplicates first-save creation and reports save errors. The actual covering-letter editor implements browser PDF export; an unused wrapper's TODO is not evidence that all PDF export is absent.
- Password hashing, secure recovery tokens, membership checks on many resource endpoints and owner/admin middleware provide useful starting points.

**Priority definitions**

P1 means fix before dependable customer-data or quotation use. P2 means address before a wider pilot or as part of reliability work. P3 means a growth enhancement after the core workflow is trustworthy. Severity reflects potential impact from the reviewed code; it does not imply an observed production incident.

**P1 findings: access, data and commercial correctness**

**A01 — Viewer accounts can modify and delete organization work.**

`packages/api/src/trpc.ts:72` establishes membership but does not restrict write roles. Project, drawing, BOQ and proposal mutations use this membership-only procedure; examples include `routers/project.ts:198`, `drawing.ts:174` and `boq.ts:186`.

Safe reproduction using the actual `projectRouter.createCaller` and an in-memory Prisma context with role `VIEWER` successfully invoked `project.delete` and returned success. No live database was accessed.

Introduce a writer procedure and a documented role/action matrix. Apply it to every mutation, including bulk and nested operations. **Acceptance:** viewers can read permitted resources but every edit/delete/issue operation is rejected server-side, regardless of what the UI displays.

**A02 — Bulk BOQ updates and component relationships are not fully tenant scoped.**

`packages/api/src/routers/boq.ts:304` verifies the supplied project, but `:324` updates supplied item IDs without checking that they belong to that project. An in-memory call with an owned project and a foreign item ID returned success and issued an update with only `where: { id }`. `drawing.addConnection` at `drawing.ts:341` does not establish that both endpoint components belong to the authorized drawing. BOQ creation also accepts an unchecked `componentId` (`boq.ts:77`, `:122`).

Authorize every referenced record against its parent project/drawing, reject mixed-ownership batches and use transactions. Add relational constraints where practical. **Acceptance:** two-tenant tests prove that foreign item IDs and connection endpoints cannot be written or attached.

**A03 — Drawing saves and BOQ extraction use different models.**

`apps/web/src/components/editors/DrawingEditorWrapper.tsx:98` saves `canvasData`; `packages/api/src/routers/drawing.ts:159` updates that JSON and version. `routers/boq.ts:216` instead reads the separate `DrawingComponent` relation. No normal application calls to `drawing.addComponent` or `boq.extractFromDrawing` were found.

Make a persisted, versioned HVAC graph the source for a deterministic takeoff service. Reuse the detailed drawing-engine BOM instead of maintaining another simplified extractor. **Acceptance:** save and reopen a drawing with known equipment, ducts and pipes; generated quantities match its geometry and retain source IDs and drawing revision.

**A04 — BOQ Save is browser-only, and projects can inherit sample or previous BOQ state.**

`apps/web/src/components/editors/BOQEditorWrapper.tsx:22` writes localStorage and leaves database saving as a TODO. The project BOQ route (`apps/web/src/app/(dashboard)/projects/[id]/boq/page.tsx:64`) passes no initial BOQ. `packages/boq-engine/src/store/index.ts:165` initializes sample quantities/currency, and `:174` does not reset categories when a new project's data is absent. The wrapper does not reload its saved browser draft.

Load/save by organization and project through the API, reset project state explicitly, and make samples opt-in. Keep local drafts as recovery with user/org/project identity. **Acceptance:** two projects remain independent after refresh, sign-out and use in a fresh browser; confirmed Save means server persistence.

**A05 — Takeoff quantities and units are wrong for several common cases.**

`packages/api/src/routers/boq.ts:240` groups different lengths/specifications together; `:265` multiplies the first component's quantity by the count. Its helper at `:401` tests duct before insulation, excludes flex from length measurement, and defaults other items to count. Annotation types are not excluded.

Actual source/resolver logic was executed in memory with these results:

| Input | Current result | Expected measurement |
|---|---|---|
| Same-size straight ducts, 1 m and 3 m | 2 LM when the 1 m duct is first | 4 LM |
| External rectangular insulation, 600 × 300 mm, 2 m long | 2 LM | 3.6 m² before allowances |
| Flexible duct, 2 m | 1 NOS | 2 m |
| Refrigerant pipe, 5 m | 1 NOS | 5 m, with pipe specification |
| Text annotation | 1 NOS | Excluded from takeoff |

Create one exhaustive measurement registry with canonical SI units and explicit component/specification identities. Measure each element before aggregation; include thickness/gauge, insulation, model and fitting characteristics in grouping. Eliminate conflicting calculation policies in `packages/shared/src/utils/calculations.ts:142`. **Acceptance:** independent fixture projects reconcile item-by-item, with every quantity traceable to geometry.

**A06 — Regenerating takeoff duplicates lines and can leave partial results.**

`packages/api/src/routers/boq.ts:261` creates each generated row afresh without replace/upsert or a transaction. In-memory extraction of the same 1 m duct twice produced two 1 LM lines.

Use deterministic takeoff identities and drawing revision, transactional reconciliation, and a preview of additions/changes/removals. Preserve manually added lines and overrides with reasons. **Acceptance:** repeated extraction of the same revision has no effect; a failed extraction leaves the previous accepted BOQ intact.

**A07 — Rate matching can silently assign an incompatible price.**

`packages/api/src/routers/pricing.ts:343` falls back to the first rate in a broad category. It ignores specification, dimensions, unit and currency although unit/currency exist in the schema.

Match stable catalog/specification IDs and compatible units/currency. Suggested matches require review; unmatched items remain visibly unpriced. **Acceptance:** an m² rate cannot silently price an m line, and foreign-currency rates require an explicit conversion policy.

**A08 — Quantity/rate edits and pricing rules do not produce one consistent total.**

BOQ create/update calculate `totalCost` from material plus labour, independent of edited quantity and unit rate (`packages/api/src/routers/boq.ts:110`, `:169`). An in-memory edit from quantity 10/rate 50 to quantity 20/rate 75 retained total 500 rather than recalculating the 1,500 implied by those inputs.

`pricing.ts:353` applies PROJECT fixed amounts once per row and does not correctly target ITEM scope. A fixed project adjustment of 100 can become 1,000 over ten rows. `calculateTotals` (`:417`) ignores some rules/scopes and selects only the first overhead/profit/contingency; proposal creation sums stored row totals (`proposal.ts:118`). Financial fields are `Float` (`schema.prisma:428`, `:537`).

An additional in-memory run of the actual pricing resolvers accepted an unrelated USD/m² rate for EUR/LM lines. For two lines with base cost 75 and a project fixed adjustment of 100, the stored line sum became 275 while `calculateTotals` returned 75. Applying the project adjustment once would give 175 before resolving the incompatible rate. These API defects are independently reproducible even though some API actions are not yet wired into the UI.

Implement one server-owned pricing pipeline shared by BOQ, preview, proposal and PDF. Define unit versus extended costs, rule order/basis/scope, discounts, margin versus markup, tax and rounding. Use Decimal or minor currency units. **Acceptance:** one saved snapshot gives identical totals in every screen/export, including mixed scopes, fixed adjustments and currency rounding.

**A09 — Documents can mix projects and quote a different BOQ.**

`apps/web/src/app/(dashboard)/projects/[id]/covering-letter/page.tsx:64` renders the editor without project/document identity. `packages/document-editor/src/store/editorStore.ts:252` uses one global storage key, and `:695` saves/loads it. Initialization depends on global elements being empty (`templates/CoveringLetterEditor.tsx:185`). The document store has a separate sample BOQ (`editorStore.ts:44`, `:67`).

Persist project-specific documents and generate their quantities/prices from an approved BOQ snapshot. Reset/hydrate deliberately on project change. **Acceptance:** project A and B, with different clients/currencies, never share letter contents, line items or totals; opening either in a fresh session restores its own saved document.

**A10 — The server proposal PDF lifecycle is unfinished.**

`packages/api/src/routers/proposal.ts:294` persists a placeholder `/api/proposals/{id}/pdf` URL, but no corresponding route exists. Templates exist in `packages/pdf-generator`; the actual covering-letter editor separately supports client PDF export. These are different paths.

Generate/store a real artifact from an immutable proposal snapshot and expose an authorized download. Snapshot currency, company/client details, drawing/BOQ revision, rate-book/rule versions, tax and assumptions. Allocate proposal versions transactionally with a unique constraint. **Acceptance:** a downloaded PDF matches its approved snapshot after later project/rate changes and can be reopened by an authorized user.

**A11 — Room load labels imply more engineering coverage than the formulas provide.**

`packages/drawing-engine/src/attributes/schemas.ts:250` estimates cooling from people at 75 W/person, lighting and equipment; heating is area × 35 minus part of internal gains. The formula does not include envelope, solar, design weather, infiltration, ventilation enthalpy or latent load. A zero diversity factor becomes one. `components/PropertiesPanel.tsx:2567` labels results Cooling Load and Heating Load.

Relabel these as preliminary internal sensible gains and a rule-of-thumb heating estimate. Accept reviewed room loads with method/source/date and manual overrides. A complete validated load engine can follow later. **Acceptance:** the UI and report clearly distinguish an estimate from an approved design load; zero remains zero. Existing outdoor-air inputs should be retained, then developed into an edition-specific calculation/report rather than presented as entirely absent.

**Remaining findings: user journeys, reliability and production operation**

| ID / priority | Evidence and impact | Improvement and acceptance |
|---|---|---|
| A12 — P1: Project discovery/navigation | `apps/web/src/app/(dashboard)/dashboard/page.tsx:58` hardcodes No projects yet. Ribbon links in `components/navigation/AppRibbon.tsx:8` point to absent reports/pricing/settings pages. Drawing Back links to an absent `/projects/[id]` overview (`DrawingEditorWrapper.tsx:133`). | Build a real project list and stable project overview. Show client, stage, status, modified date and Continue. Every visible link must resolve or be hidden until available. |
| A13 — P1: Unsaved work/concurrent saves | Next/Back are unconditional links; the local drawing copy is written only on Save and has no recovery reader (`DrawingEditorWrapper.tsx:81`, `:173`). Server version increments do not compare an expected revision (`drawing.ts:131`, `:166`). | Add autosave/recovery, Save and Continue, visible pending/error state and leave protection. Compare expected version and handle conflicts. Refresh/offline/two-tab tests must recover work without silent overwrite. |
| A14 — P2: Workflow/organization context | New project always opens drawing regardless of FULL/BOQ/QUICK (`projects/new/page.tsx:29`). Active organization handling differs between dashboard, new project and request header. | Add a membership-validated organization switcher and derive all screens from one active context. FULL starts design, BOQ starts quantities/import, QUICK starts a short quote form. |
| A15 — P2: Errors look like empty data | Dashboard errors become an organization empty state; project errors become not found; drawing-load failure can admit a blank editor (`dashboard/page.tsx:29`, `projects/[id]/drawing/page.tsx:38`). | Distinguish loading/empty/no-access/not-found/offline/server-error. Add Retry and prevent blank-state saves after failed hydration. |
| A16 — P2: Authentication/data minimization | Credentials authorize lacks throttling/verification checks (`apps/web/src/lib/auth.ts:90`). The limiter is a process-local Map (`rate-limit.ts:9`); password reset does not revoke existing JWTs. `packages/api/src/routers/user.ts:18`, `:37` return full User records including the caller's password hash. | Add distributed account/IP limits, a clear verified-email policy, session revocation/versioning and explicit public user DTOs. Verify password reset invalidates existing sessions and hashes never appear in API responses. |
| A17 — P2: Pagination/clone consistency | First unseen row is popped as cursor and the next query also skips it (`project.ts:54`, `:59`; `pricing.ts:46`, `:51`). Project duplicate loads drawings but copies BOQ/rules without complete transactional drawing cloning (`project.ts:232`). | Correct cursor semantics and test boundary records. Make clone behavior explicit; transactionally copy/remap the supported project graph. |
| A18 — P2: Incomplete visible actions | Drawing Share has no handler (`DrawingEditorWrapper.tsx:164`). Invite only creates a token, with no email/acceptance flow (`organization.ts:147`, `:187`). Register offers Google independently of provider availability. Login ignores the intended destination despite middleware providing `callbackUrl` (`login/page.tsx:101`, `:117`). | Audit every action for success/failure behavior. Complete invitation lifecycle, implement authorized sharing, derive provider controls consistently and restore validated same-origin destinations after login. |
| A19 — P2: Accessibility/responsiveness | Login/new-project labels lack matching input IDs; BOQ has unnamed editable cells/clickable div expansion. BOQ uses a fixed 320 px sidebar/12-column grid (`packages/boq-engine/src/components/BOQEditor.tsx:72`, `BOQTable.tsx:45`). Public browser DOM checks also found no associated labels for login/register inputs. | Associate labels/errors, add keyboard semantics/focus and announced validation. Use responsive summary drawers and row details. Verify keyboard/screen-reader journeys and mobile review/approval. Public auth pages fit a verified 390 px viewport; authenticated mobile behavior remains unmeasured. |
| A20 — P2: Build/operational assurance | Only drawing-engine declares a test script; no CI workflow or Prisma migration history was found. Prisma client is directly instantiated (`packages/database/src/client.ts:3`). Setup/lint gates fail locally. | Establish reproducible install/build/lint/tests, migrations with deploy/rollback practice, serverless connection pooling, backups with restore drills, structured errors/monitoring and health checks. Validate each from a clean environment. |
| A21 — P2: Product claims/documentation | The homepage promises automated AI takeoff and complete proposals with compliance (`apps/web/src/app/page.tsx:56`, `:70`), while the normal workflow is incomplete. README still lists drawing persistence as in progress (`README.md:1146`) despite its implementation. | Align claims and docs with shipped behavior, label previews/demos clearly, explain trial limits and replace generic feature cards with a real product preview after the core workflow works. Distinguish schema/library groundwork from usable application features. |

**Technical improvement approach**

Keep the current stack and modular monorepo. Consolidate duplicated domain rules and formalize package contracts before introducing more infrastructure.

The target data flow should make every issued price traceable to a saved design and an accepted takeoff:

```mermaid
flowchart LR
  D[Saved design revision] --> T[Accepted takeoff revision]
  T --> C[Reviewed pricing snapshot]
  R[Versioned rate book and rules] --> C
  C --> P[Approved proposal revision]
  P --> F[Stored PDF and issue record]
```

1. Define a versioned `ProjectDesignSnapshot` with canonical units, HVAC elements, connections, level/scale settings and rule-profile references. Validate/migrate saved JSON with runtime schemas. Keep render-specific objects outside the authoritative engineering data.
2. Derive a `TakeoffRevision` from that snapshot. Track all contributing element IDs, specification, measurement basis and quantities; separate generated/manual/overridden rows.
3. Produce a single `PriceSnapshot` from accepted quantities, explicit rate-book version, currency, labour, adjustments and taxes. Treat it as the input to every commercial presentation.
4. Persist a complete immutable `ProposalRevision`; create a new revision when issued inputs change. Record reviewer/approver and explain stale proposals in the UI.
5. Apply scoped authorization and concurrency checks at service boundaries. Use database transactions for multi-row writes, duplication and takeoff replacement.

Several core files have thousands of lines: the refrigerant pair model, drawing store, plan/isometric renderers and properties panel. Split by domain commands, topology, measurements, view projection and UI, with behavior-preserving fixtures. File size is a maintainability indicator, not proof of a performance defect.

Performance work should start with measurement. The engine already uses worker execution, derived caches and queued work; preserve these. Benchmark known project sizes for input latency, route completion, memory, JSON save/load size and recovery. Set budgets from target hardware and actual drawings. Consider further worker/incremental processing only where profiling identifies a bottleneck. Do not infer user-visible performance from development compile time or a unit-test timeout.

Installed Next.js is 14.2.35, and NextAuth is 5.0.0-beta.30. Next.js 14 is outside the current supported release lines according to the [official support policy](https://nextjs.org/support-policy). Move to a supported, currently patched release with auth/editor regression checks. The [14 October 2026 security notice](https://nextjs.org/blog/nextjs-security-update-october-14-2026) includes configuration/platform-specific issues; exploitability was not established for this app. Add lockfile dependency advisory checks and routine upgrades rather than treating this audit as a complete CVE scan.

**HVAC and product feature priorities after correctness fixes**

| Priority | Feature | User value and acceptance |
|---|---|---|
| P2 | Revisioned takeoff comparison | Estimator sees added/removed/changed quantities and cost impact after a drawing change; every generated row links back to geometry. |
| P2 | Estimating assemblies and procurement basis | Support material + labour + equipment/accessory packages, installed/procurement quantities, waste and supplier pack sizes. Choose purchased fabricated duct versus self-fabrication: the same duct's sheet area, mass and fabricated pieces must not all be charged as separate materials. |
| P2 | Reviewed rate books and supplier quotes | Rate IDs, specification/unit/currency, source/vendor, date/expiry and approval. Show unpriced/expired lines before issue. Start with CSV/XLSX import/export and mapping review. |
| P2 | Equipment schedules and reviewed selections | Reuse existing equipment definitions; produce project schedules with model, duty, airflow, ESP, electrical data and source documents. Flag placeholder data and export a consistent schedule. |
| P2 | Reviewable proposal revisions/options | Offer base bid, alternatives, inclusions/exclusions, payment/validity terms, approvals and variation/change quotations. A revision comparison explains quantity and price changes. |
| P2/P3 | Manufacturer-backed engineering assurance | Extend existing VRF profiles and pressure/source provenance with reviewed OEM data, fan operating points, filter/accessory allowances, terminal pressure/throw/noise, refrigerant checks and calculation reports. Unverified criteria remain explicit. |
| P3 | Field and commissioning handoff | Mobile review, photos, issues, as-built changes, equipment tags and TAB/commissioning records. Link design airflow/pressure to measured values after the commercial workflow is stable. |
| P3 | Validated broader engineering | Full load/ventilation/psychrometric calculations, then hydronic networks or IFC/DXF exchange according to demand. Import reviewed calculations first to avoid delaying the estimating release. |

Choose regulatory profiles by project country, adopted code/standard edition, occupancy and design intent. SMACNA construction, ventilation/IAQ and refrigerant safety are distinct concerns; a generic pass indicator cannot certify them all. Current public references include [SMACNA technical standards](https://www.smacna.org/technical-standards), [ASHRAE 62.1/62.2](https://www.ashrae.org/technical-resources/bookstore/standards-62-1-62-2) and [ASHRAE refrigeration resources](https://www.ashrae.org/technical-resources/bookstore/ashrae-refrigeration-resources). The existing construction sources include a 1995 edition; retain that provenance and let projects select reviewed applicable editions rather than silently replacing it. These website summaries do not substitute for licensed tables or verified implementations.

If targeting US residential design, evaluate the separate load → equipment → ducts workflow described by [ACCA's J/S/D design review guidance](https://www.acca.org/viewdocument/code-official-residential-system). That guidance is a conditional roadmap reference, not an assertion that US requirements apply to every project.

**UI/UX direction**

Build a project workspace with a persistent project/client name, active organization and stages: Overview, Design, Quantities, Pricing, Proposal and Files. Each stage should show saved revision, blockers and one clear next action. Returning users should land on their projects and recent activity.

Use explicit status text: Saved locally, Saving, Saved to server, and Save failed. A local-only draft must never be presented as a confirmed server save. The public standalone VRF board currently opens as a blank grid; label its sandbox purpose and add a first-task hint. This observation concerns `/vrf-board`, not the protected project editor.

Use the drawing editor's existing panels and collapse behavior. Improve onboarding through one realistic sample project and short task guidance: set scale/units → place equipment → route services → resolve warnings → review quantities. Explain routing refusal or engineering uncertainty with the affected object and a corrective action.

BOQ needs bulk editing, familiar unit/currency formatting, source-row navigation, visible unpriced items, filtered warnings, undo for deletion, and clearly named CSV/XLSX/PDF exports. The current JSON export can remain a technical interchange option. Proposal preview must show the accepted BOQ/pricing revision, client identity, currency and stale status.

Unify colors, typography, spacing, dialogs, errors and save feedback across the blue auth/BOQ UI, amber drawing shell and document editor after the workflow is connected. Keep dense desktop CAD controls while providing a separate mobile emphasis on reviewing projects, approvals and field capture.

Use associated labels and errors, keyboard operation, visible focus and text equivalents for state. For control-size checks, [WCAG 2.2 target-size guidance](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) gives a 24 × 24 CSS px minimum subject to its spacing and other exceptions; larger touch targets are a sensible product goal. No WCAG conformance claim is made from source inspection alone.

**Delivery sequence and acceptance gates**

| Sequence | Scope | Exit condition |
|---|---|---|
| 1 — Protect data and calculations | A01/A02, sensitive user fields, typed measurement/pricing rules and their regression fixtures | Role/tenant tests pass; independently checked quantity/pricing fixtures reconcile. |
| 2 — Complete one customer workflow | Project list/overview; authoritative drawing snapshot; server BOQ; project-specific document; real proposal artifact | A user creates, saves, reopens and issues one correct project in a fresh browser. |
| 3 — Make work recoverable/reviewable | Autosave, drafts, conflicts, takeoff diff, unpriced/stale states, approvals, operational gates | Offline/reload/two-tab scenarios preserve work; issued revisions are reproducible. |
| 4 — Improve speed and presentation | Assemblies, imports, schedules, bulk BOQ, consistent shell, accessibility/mobile review | Estimators complete a representative tender without manual data re-entry between stages. |
| 5 — Expand validated engineering | OEM/rule packs, full load calculations, field handoff or interoperability | New calculations are validated against independent fixtures and reviewed source data before claims of compliance. |

This is a dependency order, not a calendar estimate. Effort depends on team capacity, target market and whether estimating or engineering certification is the first release objective.

Release acceptance should cover two organizations and two projects with different clients/currencies; all four roles; known duct/pipe/insulation quantities; repeated extraction; quantity/rate/tax/rule changes; failure during save; concurrent tabs; proposal revision and PDF equality; invitation acceptance; sign-out and fresh-session reopen. Protect manual quantity overrides during regeneration and confirm that project B never inherits project A's state.

Run a fresh-user registration/onboarding journey, a returning-user find-and-continue journey and a keyboard-only journey. Have an estimator complete a representative project with minimal guidance; measure completion and errors before optimizing visual details.

**Verification record**

- TypeScript: all 10 packages with `type-check` scripts passed using their installed compiler and `--noEmit --incremental false`.
- Test coverage limits: only drawing-engine has a declared test script. Several building/golden/performance suites are opt-in through environment flags, and two routing/move regressions depend on an external `D:/claude-perf/scenes/building-routed.json` fixture and skip when it is absent (`building/buildingRouting.test.ts:142`, `components/canvas/hvac/move/hvacMoveDrainsFollow.test.ts:19`, under drawing-engine). Bring representative fixtures into the repository and run opt-in suites deliberately in CI. A default engine-suite pass would not validate the commercial workflow or constitute manufacturer/standards qualification.
- Lint: web plus all 9 source packages could not run successfully because ESLint could not resolve `@typescript-eslint/eslint-plugin`. This is a tooling/dependency-resolution failure, not a measured count of code lint errors. Web also contains a flat `eslint.config.mts` alongside the active ESLint 8/legacy configuration; choose one supported configuration path.
- Setup doctor: failed because `packages/database/.env` is missing; direct invocation also warns it cannot infer pnpm version. A web `.env.local` exists and public pages run, so this alone does not prove the deployed database is unconfigured. No environment values were printed.
- Local HTTP smoke check: `/`, `/login` and `/register` returned 200; anonymous `/dashboard`, `/projects` and `/settings` redirected to login; `/api/auth/session` returned 200 with no session.
- Safe runtime checks: actual tRPC router calls with an in-memory Prisma context confirmed VIEWER deletion and unscoped foreign BOQ reorder. Actual BOQ resolver/helper logic executed in memory confirmed aggregation, units, duplicate extraction, annotation inclusion and stale extended-cost behavior. These checks never used live records.
- Public browser captures cover home, login, register and the standalone VRF board. Chrome device emulation verified width/clientWidth/scrollWidth of 390 px with no horizontal overflow on home/login/register. DOM inspection confirmed zero associated labels on all login/register inputs. An earlier window-size-only screenshot was clipped by the browser's desktop viewport minimum and was excluded from mobile conclusions. Protected application layouts are source-review findings, not authenticated visual observations. Browser profiles/logs and raw check output are stored under `D:/myWorks/ProvacX/provacx/.codex-tmp/end-to-end-audit`.
- Production build: attempted with the installed Next.js CLI. It stopped at `next/font` because the restricted environment denied the Google Fonts Inter download (`EACCES`, `apps/web/src/app/layout.tsx:2`). A successful production build remains unverified. Re-run in an allowed build environment or bundle a local font; this failure does not establish that application compilation would otherwise pass or fail.
- Full default drawing-engine suite: **3,239 passed, 5 failed, 68 skipped** across 379 files (**369 passed, 4 failed, 6 skipped**), in 799.85 seconds. Three failures were 30-second timeouts (`ductAutoLayout.test.ts:114`, `:232`; `ductSizeCatalog.test.ts:86`). Two assertions concern decimal formatting (`condensate/condensateSegmentProvider.test.ts:48`, `refrigerant/refrigerantSegmentProvider.test.ts:195`). Engine test duration is not a browser performance benchmark.
- Timeout recheck: all three selected cases **passed** with one worker and a 120-second observation ceiling, taking 22.05, 20.59 and 28.69 seconds individually (74.54 seconds for the run). Thirteen unrelated tests were excluded by the name filter. This supports scheduling/contention sensitivity; it does not replace the original failing default result or establish a browser performance problem. Separate bounded fast checks from expensive routing/benchmark suites and measure browser behavior independently.
- Formatting failure triage: the shared `components/canvas/hvac/segments/SegmentCardKit.tsx:41` uses `toLocaleString(undefined, ...)`; this host's default locale is `en-FI`, producing `1,82` where the tests demand `1.82`. The failing assertions do not show incorrect physical lengths. Set an explicit application locale and test both dot/comma locales, with numerical geometry assertions independent of display strings.

No production deployment, external sharing, database migration or application fix was performed as part of this advisory audit.
