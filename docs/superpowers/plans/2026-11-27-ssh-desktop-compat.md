# SSH Desktop Compatibility Implementation Plan

> **For agentic workers:** implement and release only after the owner explicitly authorizes production, preserving the isolated release and rollback workflow.

**Goal:** Match eBillia DB Assistant connection behavior only for MySQL over SSH, while leaving direct MySQL unchanged.

**Architecture:** Remove SSH fingerprint from visible/admin API contracts and allow nullable persistence for legacy compatibility. SSH host keys are accepted without a pin, and MySQL SSL options are omitted only when a verified-policy SSH tunnel is in use; direct profiles keep strict TLS.

**Tech Stack:** TypeScript strict, Fastify/TypeBox, Drizzle/PostgreSQL, `ssh2`, `mysql2`, Next.js.

**Spec:** `docs/superpowers/specs/2026-11-27-ssh-desktop-compat-design.md`; approved decision AP-023.

## Global Constraints

- Direct profiles retain current TLS verification.
- Keep SSRF destination policy, fixed host/port forwarding, authorization, credentials custody, audit, and fixed SQL contracts.
- Migration `0012` applies only to the Portal's internal PostgreSQL schema; never to client MySQL databases.
- The owner explicitly authorized production publication on 2026-11-27. Use the existing SSH identity and pinned host key, encrypted backup, isolated release, and Portal-only service restarts.
- Preserve pre-existing unrelated changes; inspect active release drift and package only the necessary current Portal build. Do not push/merge or change tunnel, DNS, firewall, or client data.
- Do not display or log credentials/private keys.

## Review Focus

- Legacy SSH profiles with a stored fingerprint still connect without consulting it.
- New SSH profiles persist with a null fingerprint.
- Direct connections still always provide strict TLS options.
- SSH tunnel connections omit only MySQL TLS; SSH encryption remains enabled.
- Destination policy still rejects loopback/private gateways and fixes the MySQL forward target.

### Task 1: Update endpoint contracts and migration

**Files:** `AGENTS.md`, `docs/product/DECISIONS_APPROVED.md`, `packages/contracts/src/clients.ts`, connector/core endpoint types, `apps/api/src/db/schema.ts`, new `apps/api/drizzle/0012_ssh_desktop_compat.sql`, Drizzle journal/snapshot, and connection-profile repository/service.

- [ ] Record AP-023 and make SSH fingerprint optional/omitted in admin DTOs.
- [ ] Preserve nullable legacy column, permit null fingerprint for SSH in both endpoint constraints, and append reversible portal-schema migration 0012.
- [ ] Stop emitting legacy fingerprint to the admin UI and store null for new/updated SSH profiles.

### Task 2: Apply compatibility to the SSH connector only

**Files:** `packages/connectors/src/network-destination-policy.ts`, `packages/connectors/src/mysql-connection-broker.ts`, `packages/connectors/src/mysql2-ssh-factories.ts`.

- [ ] Accept the SSH host key without checking a supplied fingerprint while preserving all endpoint/network policy.
- [ ] Omit MySQL `ssl` options only if `DatosConexionMySql.gateway` is present; retain strict TLS for direct TCP.
- [ ] Keep resource cleanup, timeouts, tunnel forwarding and SQL allowlists unchanged.

### Task 3: Match profile UI to the selected behavior

**Files:** `apps/web/src/components/clients/connection-profile-management.tsx`.

- [ ] Remove the fingerprint input and validation from create/edit SSH forms.
- [ ] Preserve key/passphrase UI and clearly identify that SSH mode is used.
- [ ] No visual redesign beyond removing the obsolete required field.

### Task 4: Verify and deploy the authorized production release

**Files:** changed files above plus `docs/operations/TASK_BOARD.md`, `docs/operations/WORKLOG.md`.

- [x] Inspect focused diff and run typecheck/build only; automated tests were not added or run under the current instruction.
- [ ] Confirm current server identity using the existing pinned key, active release, unit drop-ins, and live migration ledger before mutation.
- [ ] Create and verify an encrypted backup of the Portal schema; apply only `0012` through the authorized migrator if pending and hashes/preflight match.
- [ ] Build/activate an isolated release and restart only Portal API/Web units as required; retain the previous release and exact rollback instructions.
- [ ] Verify migration ledger/hash, both service health/listeners, HTTP login/CSRF, and unchanged direct MySQL TLS behavior from the built artifact.
- [ ] Record exact evidence, risks, test omissions, rollback and deployed release in append-only WORKLOG; update PS-017 status based on evidence.
