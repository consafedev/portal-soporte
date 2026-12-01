# Eliminar complemento previo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a separately confirmed Complementos action that restores eligible invoices to `PAGADA`, fills a missing payment document using XML → sister invoice → user input, and deletes matching `doc_relacionado` rows.

**Architecture:** Extend the existing Complementos contracts, parser/service, fixed MySQL session port, API route, and React workbench. Keep preview/token authorization and auditing; execute invoice updates and relation deletion atomically in bounded blocks, then verify both persisted status/document and relation absence. Reuse `complementos:mark-paid` only for authorization while retaining a distinct action, endpoint, confirmation, result, and audit event.

**Tech Stack:** TypeScript strict, TypeBox, Fastify multipart, React, MySQL2 prepared statements, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-27-complemento-previo-design.md`; module contract `docs/specs/COMPLEMENTOS_PAGO.md`.

## Global Constraints

- Only operate on invoices currently `CON COMPLEMENTO` or `PARCIAL CON COMPLEMENTO`.
- Preserve a nonblank `factura.nodocumentopago`; otherwise resolve XML, sister invoice, then explicit user input.
- Delete every `doc_relacionado` row whose `doc_relacionado` is the eligible invoice UUID.
- Process at most 250 invoice UUIDs per transaction; continue independent blocks and classify ambiguous commits as `INDETERMINADO` without blind retry.
- Do not change existing insert-missing or mark-paid semantics, connection flows, or client schemas.
- Require server-side authorization, exact preview token, explicit confirmation, audit, and post-operation read-back.
- Do not deploy or write to a production client database in this task.
- Document all functions, endpoints, hooks, components, and contracts in Spanish JSDoc/TSDoc; document Apple Design evidence in WORKLOG.

## Review Focus

- XML has no `NumOperacion`, conflicting operations, or several payment groups: choose only an unambiguous XML value; otherwise continue to sister/manual.
- Existing invoice already has `nodocumentopago`: preserve it even when manual/XML values differ.
- Sister invoice lookup finds blank values or only the target invoice: require manual input, never invent a value.
- UUID appears more than once in selected XML: deduplicate identical resolution and reject a conflicting global scope.
- Relation row is absent or appears between preview and execution: proceed safely and remove every matching row visible to the transaction.
- Invoice status changes after preview, concurrent batch failure, or ambiguous connection loss: do not mutate ineligible rows or retry an ambiguous commit.

---

### Task 1: Contract and action-specific preview resolution

**Files:**
- Modify: `packages/contracts/src/complementos.ts`
- Modify: `packages/core/src/clients/secret-custody-ports.ts`
- Modify: `apps/api/src/clients/complementos-service.ts`
- Test: `tests/unit/complementos-parser.test.ts`
- Test: `tests/unit/complementos-service.test.ts`

**Interfaces:**
- Add the public state literal `PARCIAL_CON_COMPLEMENTO` and include its count in file and batch summaries.
- Add action literal `ELIMINAR_COMPLEMENTO_PREVIO` to `AccionComplementos`.
- Add `documentosPagoManuales?: Readonly<Record<string, string>>` to preview/operation request and token digest inputs; UUID keys are normalized and values are trimmed, nonblank, max 100 characters.
- Add read port `contarRelacionesDocumentoPago(uuids): Promise<readonly { uuid: string; cantidad: number }[]>`.
- Add typed restore input `{ uuid: string; nodocumentopago: string | null }` for the connector operation in Task 2.

- [x] Add parser tests for unambiguous/absent/conflicting `NumOperacion` and multiple payment groups; existing parser output cases remain.
- [x] Add service tests for exact status classification, XML → sister → manual resolution, preserving existing documents, manual token binding, duplicate UUID conflict handling, and action eligibility.
- [x] Run focused parser and service tests; existing insertion/mark-paid cases remain unchanged.
- [x] Implement the contract, action-scoped preview data, `PARCIAL CON COMPLEMENTO` classification, and safe payment-document resolution.

### Task 2: Bounded atomic MySQL restore operation

**Files:**
- Modify: `packages/core/src/clients/secret-custody-ports.ts`
- Modify: `packages/connectors/src/mysql-complementos-operations.ts`
- Test: `tests/unit/mysql-complementos-operations.test.ts`
- Test: `tests/mysql-fixture/mysql-connector-real.test.ts`

**Interfaces:**
- Implement `contarRelacionesDocumentoPago(uuids)` using a fixed prepared `doc_relacionado.doc_relacionado` query.
- Implement `restaurarComplementosPrevios(facturas)`; each transaction accepts at most 250 `{ uuid, nodocumentopago }` items, updates only the two eligible statuses to `PAGADA`, fills `nodocumentopago` only when blank, deletes matching relation rows, and verifies status/document/relation absence.
- Return one existing stable `ResultadoFacturaLoteComplemento` result per UUID; an uncertain transaction outcome is `INDETERMINADO`.

- [x] Add unit cases for eligible status allowlist, blank-only document fill, zero/multiple relation rows, rollback on SQL error, post-read verification, and the 251-item input boundary.
- [x] Run focused parser, service and connector unit cases (44 passed).
- [ ] Run the isolated MySQL fixture: not available because `PORTAL_MYSQL_FIXTURE_CONFIG` is unset.
- [x] Add fixed parameterized SQL and transaction handling without broadening the connector query allowlist.
- [x] Run focused connector checks; zero/multiple relation cases verify, ineligible states do not mutate, and no uncertain commit is retried.

### Task 3: Authorized API route, audit, and batch orchestration

**Files:**
- Modify: `apps/api/src/clients/complementos-service.ts`
- Modify: `apps/api/src/routes/complementos-routes.ts`
- Test: `tests/unit/complementos-service.test.ts`
- Test: `tests/integration/complementos-routes.test.ts` (create if no route integration test exists)

**Interfaces:**
- Register `POST /api/v1/clients/:clientId/modules/complementos/remove-prior` with action `ELIMINAR_COMPLEMENTO_PREVIO` and server permission `complementos:mark-paid`.
- Accept validated manual payment document fields in multipart preview/operation; reject unknown UUIDs, empty values, overlong values, and values absent from the confirmed token digest.
- Orchestrate eligible unique UUIDs in blocks of 250, calling `restaurarComplementosPrevios`, continue after a failed independent block, audit the distinct action, and run a read-only post-operation preview.

- [ ] Add a dedicated API route integration test for authorization-before-multipart, CSRF and stable errors; service tests cover the reused capability, token/action binding, manual digest, and per-UUID operation.
- [x] Run focused service tests; route integration was not run because no route test harness exists for this module.
- [x] Implement the fixed route and service orchestration, keeping `insert-missing` and `mark-paid` branches intact.
- [x] Run API source typecheck/build; the route remains under the existing authenticated and global CSRF hooks. Dedicated route integration remains pending.

### Task 4: Per-complement and global UI actions

**Files:**
- Modify: `apps/web/src/lib/complementos-api.ts`
- Modify: `apps/web/src/components/complementos/complementos-workbench.tsx`
- Modify: `apps/web/src/components/complementos/complementos-workbench.css`
- Modify: `apps/web/src/components/clients/client-access-management.tsx`
- Test: `tests/e2e/complementos-workbench.spec.ts`

**Interfaces:**
- Preview and execute helpers accept manual document values keyed by invoice UUID and send them only to the same-origin API.
- Show “Eliminar complemento previo” per file and globally only when the scope has eligible statuses.
- Show an accessible `Documento de Pago` input only for eligible invoices where XML, sister, and current row do not resolve a value; bind edits to a fresh preview/token before enabling confirmation.
- Show `PARCIAL CON COMPLEMENTO` explicitly; confirmation describes status restoration and linked-row deletion; result displays individual outcomes.
- Update capability copy to explain that `complementos:mark-paid` also authorizes removal of a prior complement.

- [x] Add UI cases for partial status, manual field gating/accessible label, explicit confirmation text, and existing action regression.
- [x] Run the focused Complementos E2E test in its isolated/mock setup (6 passed).
- [x] Implement accessible fields/buttons and labels using the already-read Apple Design skill; keep the current page layout and action flows.
- [x] Run focused UI checks; manual visual/accessibility review: `NO EJECUTADO`.

### Task 5: Approved decision, module specification, and review handoff

**Files:**
- Modify: `docs/product/DECISIONS_APPROVED.md`
- Modify: `docs/specs/COMPLEMENTOS_PAGO.md`
- Modify: `docs/operations/TASK_BOARD.md`
- Modify: `docs/operations/WORKLOG.md` (append-only)

- [x] Record the approved business behavior and shared-permission choice without changing historical decision entries.
- [x] Document endpoint, token/manual-value binding, eligibility, status classification, batch size, transaction and audit behavior.
- [x] Run relevant source typechecks/build and secret/diff review; report the global test typecheck blocker below.
- [x] Append the iteration outcome and set PS-018 to `EN_REVISION`; do not mark `HECHO` until owner acceptance and independent review.

## Plan self-review

- Spec coverage: eligibility, state mapping, XML/sister/manual fallback, existing-value preservation, individual/global actions, deduplication conflict handling, atomic relation deletion, bounded execution, permission reuse, auditing, verification, and no production deployment are assigned above.
- Step precision: each checklist item has a specific boundary or observable result; connector port and route paths are fixed.
- Type consistency: action literal is `ELIMINAR_COMPLEMENTO_PREVIO`; manual map is UUID-keyed; restore batches contain `{ uuid, nodocumentopago }`; outcome reuses stable per-UUID results.
- Review focus: every listed failure class is attached to parser/service, connector, route, or UI focused cases.
- Proportion: plan is split by independently reviewable contract/domain, connector, API, UI, and documentation deliverables.
