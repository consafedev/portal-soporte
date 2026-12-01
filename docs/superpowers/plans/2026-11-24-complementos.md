# Complementos Payment Module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Follow `superpowers:executing-plans` for this native sequential execution. Complete one task at a time; use TDD and do not change RF-1 implementation.

**Goal:** Entregar un módulo «Complementos» independiente para analizar lotes de CFDI P, insertar facturas faltantes como PAGADA y actualizar las CONTABILIZADO con previsualización, autorización, transacciones, auditoría y verificación.

**Architecture:** `modules/complementos` owns parser and calculations. Public core ports expose allowlisted MySQL reads/writes; API services enforce client capabilities, profile ownership, confirmation and audit; UI manages per-complement and whole-batch scopes. A single additive Portal migration adds only Complementos capability values to the existing check constraint.

**Tech Stack:** TypeScript strict, `saxes`, Fastify, TypeBox, Drizzle/PostgreSQL for Portal ACL, mysql2/SSH broker, React/Next.js, Vitest, PGlite/isolated PostgreSQL fixture, Playwright.

**Spec:** `docs/specs/COMPLEMENTOS_PAGO.md`; design: `docs/superpowers/specs/2026-11-24-complementos-payment-module-design.md`.

## Global Constraints

- CFDI input is 4.0 with `TipoDeComprobante=P` and Pagos 2.0; DTD/entities are forbidden.
- 1..100 XML, 5 MiB per XML, 25 MiB total and 2,000 unique relationships per request.
- No changes to `modules/rf-1`, `apps/api/src/clients/rf1-*`, RF-1 contracts, migration SQL 0000–0010, client databases or production `portal_soporte`.
- Permissions `complementos:read`, `complementos:insert-missing`, `complementos:mark-paid` are deny-by-default and verified per request.
- No SQL from frontend; only fixed parameterized SELECT/INSERT/conditional UPDATE against `factura`.
- Every invoice transaction revalidates state, commits/rolls back independently, verifies after, audits sanitized results, never auto-retries ambiguous outcomes.
- Date is complement date minus one calendar day; exact decimal arithmetic; missing numeric values zero with `NO_DISPONIBLE_CERO`, missing text blank.
- UI follows Apple Design: accessible input/drop zone, per-file and batch summary, clear operation scope, light/dark, responsive and reduced motion.
- Synthetic fixtures only; never store the five user XML samples.

## Review Focus

- Duplicate UUID within one complement or across a batch: count once globally, preserve per-file association, mutate once.
- Out-of-order, duplicate or incomplete payment installments: avoid double-counting and label unprovable values.
- Relation saldo equation inconsistent: block that UUID before write, continue other records.
- UUID appears between preview and confirm or status changes: fresh SELECT wins; do not overwrite unrelated status.
- XML has `NumOperacion` absent or multiple values: blank document-payment number with explicit preview warning.
- Text/number fields exceed target DDL: no truncation; surface stable row-level outcome.
- Revoked capability/profile or repeated/expired preview token: backend 403/409 and zero DML.

---

### Task 1: Parser seguro y extracción de CFDI P

**Files:** Create `modules/complementos/package.json`, `modules/complementos/tsconfig.json`, `modules/complementos/src/types.ts`, `modules/complementos/src/payment-xml-parser.ts`, `modules/complementos/src/index.ts`, synthetic fixtures under `tests/fixtures/complementos/`; tests under `tests/unit/complementos/`. Modify root workspace membership only if required by current workspace patterns.

**Interface:** `analizarComplementoPago(xml: Uint8Array, opciones?: OpcionesParserComplementos): DatosComplementoPago`. Output per file includes complement UUID, issue date, issuer/receiver RFC, relationships and diagnostics. Relationship output includes related UUID, Series/Folio/currency, exact saldo strings, installment number, payment-operation candidates, transfers/withholdings, provenance and structural errors.

- [ ] Write synthetic tests for namespace-prefix independence, multiple `Pago`/`DoctoRelacionado`, multiple files, invalid type/version, DTD, malformed XML, byte/node/depth/relationship limits, duplicate UUID relations.
- [ ] Run the new unit file and verify each feature test fails for its intended missing behavior.
- [ ] Implement the namespace-aware parser with `saxes`, DTD rejection, no external resolution, immutable result and stable errors.
- [ ] Run focal parser tests, then parser unit suite; check no fixture contains real user data.

### Task 2: Exact payment aggregation and factura mapping

**Files:** Create `modules/complementos/src/payment-aggregation.ts`, `modules/complementos/src/factura-mapper.ts`; extend synthetic unit tests.

**Interfaces:** `agruparRelacionesPago(complementos, indicesSeleccionados)` deduplicates mutation UUIDs while retaining per-file counts. `mapearFacturaComplemento(relaciones, ahora)` returns fixed 33-column insert record and per-field provenance.

- [ ] Test first installment and complete balance chain, missing prior installments, duplicate/contradictory sequence, saldo identity, exact transfer/withholding sums, no/unique/multiple `NumOperacion`, date -1 calendar day across month/year boundary, missing numeric = 0 marker, missing string blank, maximum lengths.
- [ ] Run focal tests RED.
- [ ] Implement decimal-string arithmetic using BigInt scale alignment; avoid `number` for money.
- [ ] Run focal and module tests GREEN; document that subtotal is net derived and discount is not in P XML.

### Task 3: Manifest, contracts, capabilities and isolated migration

**Files:** Create `modules/complementos/src/manifest.ts`; modify contracts/core capability allowlist, access service/repository, admin capability UI; create `apps/api/drizzle/0011_complementos_capabilities.sql`, Drizzle schema/journal/snapshot and migration-scope tests.

**Interfaces:** exact capability union `complementos:read | complementos:insert-missing | complementos:mark-paid`; all absent rows mean false. Manifest ID `complementos`, display name `Complementos`, route `/modules/complementos`, `visibilityDefault=false`.

- [ ] Add unit tests for accepted capability IDs and unknown-ID rejection; assert absent client capabilities are disabled.
- [ ] Run focal unit tests RED.
- [ ] Add migration to only replace `client_capabilities_id_check` with the old RF-1 values plus three Complementos values; no data rewrite or other table/privilege changes.
- [ ] Update Drizzle metadata without editing SQL 0000–0010; test migration scope and exact capability constraint.
- [ ] Run migration only through isolated PostgreSQL test harness; verify schema and ledger, then rollback test data.

### Task 4: Fixed MySQL broker operations

**Files:** Create public Complementos ports in `packages/core/src/clients/complementos-ports.ts`; add only new typed broker methods; create `packages/connectors/src/mysql-complementos-operations.ts`; update factory adapters and connector exports. Add unit/integration tests to synthetic MySQL fixture.

**Interfaces:** reads return only `{ uuid, estatus }`/sanitized allowed columns for up to 2,000 UUIDs; writer methods accept a typed factura row or UUID and perform fixed INSERT or conditional `UPDATE ... WHERE uuid=? AND estatus='CONTABILIZADO'`, transaction per record, and fixed verification SELECT. No raw SQL parameter is public.

- [ ] Test SQL allowlist and arity, chunking, duplicate PK, transactional rollback, expected affected row counts, status race, abort, close, post-commit readback and ambiguous failure.
- [ ] Run connector tests RED.
- [ ] Implement fixed prepared SQL and per-UUID transactions; no RF-1 files modified.
- [ ] Run connector unit tests and fixture integration; run existing RF-1 connector regression tests to prove behavior unchanged.

### Task 5: API authorization, preview, confirmation and audit

**Files:** Create `apps/api/src/clients/complementos-service.ts`, `apps/api/src/clients/complementos-confirmation-registry.ts`, `apps/api/src/routes/complementos-routes.ts`; wire only new dependencies in runtime/server; create API unit/integration/E2E tests.

**Interfaces:** POST preview multipart; POST insert-missing and mark-paid multipart with `confirmationToken` + scope (`BATCH` or `COMPLEMENT` with file index). Return `porComplemento`, `resumenLote`, item-level results and stable errors. Service requires exact capability before body parse and immediately before every transaction.

- [ ] Test ADMIN with capability, SUPPORT with assignment+capability, SUPPORT 403 when either absent, cross-client profile, revocation between preview/confirm, changed XML, changed operation/scope/profile, expired/reused token, CSRF and no-store.
- [ ] Test revalidation races and partial result behavior for multiple UUIDs; sanitized audit counts only.
- [ ] Run API tests RED, implement use-case and token binding, then run focal tests.
- [ ] Run isolated PostgreSQL authorization tests and synthetic MySQL broker operations; do not use production URLs.

### Task 6: Accessible module UI and batch actions

**Files:** Create `apps/web/src/app/modules/complementos/page.tsx`, `apps/web/src/components/complementos/complementos-workbench.tsx`, `apps/web/src/lib/complementos-api.ts`, and scoped CSS. Modify auth navigation and client capability UI only for showing this module and its three toggles.

**Interaction:** choose client/profile; add one or many CFDI P by drop/click; inspect per-complement/batch totals; pick scope per action; review exact insert/status changes; confirm once; display progress and item outcomes. Disabled/missing states explain why. Unknown numeric values set to zero are visually explicit before confirmation.

- [ ] Read `.agents/skills/apple-design/SKILL.md` before UI changes (read in this task); test labels, focus, keyboard, reduced motion, light/dark, desktop/mobile and errors/empty/loading.
- [ ] Write E2E tests for one/many upload, single/batch operation selection, support access denial, confirmation/revalidation and result summaries.
- [ ] Run focused E2E RED; implement UI with system typography, clear hierarchy, immediate status and accessible file drop zone.
- [ ] Run E2E and visual checks in synthetic environment; record manual checks/NO EJECUTADO.

### Task 7: Integration and handoff

**Files:** `docs/operations/WORKLOG.md`, `docs/operations/TASK_BOARD.md`, `docs/specs/COMPLEMENTOS_PAGO.md`.

- [ ] Run all new unit, isolated PostgreSQL, synthetic MySQL fixture and E2E tests.
- [ ] Run `format:check`, `lint`, `typecheck`, `build`, secret scan, dependency audit and `git diff --check`.
- [ ] Inspect the full diff, verify no RF-1 implementation change, no real XML/secrets, and no DDL/DML to production.
- [ ] Record evidence and known risks; set PS-012 `EN_REVISION`; no push/merge/deploy without explicit authorization.

## Plan self-review

- Spec coverage: parser, import limits, both write operations, individual/batch scopes, authorization, audit, no SAP, field calculations/provenance, UI, migration and isolated tests are each assigned above.
- Type consistency: parser output flows through aggregation/mapping to connector's fixed 33-field row; action/scope are bound by the API confirmation token.
- Most important residual risk: exact customer DDL/triggers and subtotal semantics vary; the module must show derivation/zero provenance and this implementation is not production-ready without a separate release/pilot review.
