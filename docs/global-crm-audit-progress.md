# NUAR CRM stabilization audit

Started: 2026-12-07

This document is the working checklist for the global CRM audit. An item is marked complete only after implementation and verification.

## Baseline

- [x] Both `lavandi` and `nuar-crm` worktrees were clean before the audit.
- [x] Frontend lint: passed with no warnings or errors.
- [x] Frontend tests: 73 files, 388 tests passed.
- [x] Backend tests: 173 tests passed.
- [x] Frontend production build: passed.
- [x] Architecture inventory started: 17 lazy application sections, 192 backend route handlers, 74 frontend and 45 backend test files.
- [ ] Record representative desktop/mobile browser screenshots and console/network traces.
- [ ] Establish safe local integration data for destructive CRUD flows.

## Priorities

### P0 - data integrity and security

- [ ] Verify visit/calendar one-to-one consistency and duplicate prevention end to end.
- [ ] Verify idempotency for visit creation, completion, payment, package and certificate mutations.
- [ ] Verify optimistic concurrency coverage for all destructive or financial updates.
- [ ] Verify RBAC against every protected route and sensitive response field.
- [ ] Run database integrity and backup/readiness checks in a non-destructive environment.

### P1 - core workflows

- [x] Fix repeated stale lazy-chunk recovery for the Work page and every lazy route.
- [ ] Browser-test every lazy route after a simulated deployment/version change.
- [ ] Test the complete visit lifecycle: create, edit, move, status, complete, pay, cancel and delete.
- [ ] Test client creation from booking and client history synchronization.
- [ ] Test employee schedules, overlap prevention and cross-master isolation.
- [ ] Test packages, certificates, payments and financial reporting synchronization.
- [ ] Test notification lifecycle and deep links.

### P2 - UX, mobile and performance

- [ ] Audit every desktop route, modal, menu, filter, search and empty/error state.
- [ ] Audit every mobile route at representative iPhone and Android widths.
- [ ] Check Safari/Chrome viewport, keyboard, sticky navigation and modal scrolling behavior.
- [ ] Profile duplicate API requests, render hotspots and calendar/list performance.
- [ ] Review large modules and bundles using measured impact before refactoring.
- [ ] Add useful entity-to-entity navigation without artificial clickability.

### P3 - maintainability

- [ ] Split high-risk oversized modules where ownership boundaries are clear.
- [ ] Consolidate repeated loading, mutation and error-handling patterns.
- [ ] Remove confirmed dead code and stale compatibility paths.
- [ ] Document residual technical debt and operational limitations.

## Completed changes

### Lazy chunk recovery

- Root cause: after one stale-chunk reload, `crm_reload` and its session guard remained for the lifetime of the tab. A later deployment could no longer recover automatically.
- The recovery guard now remains during startup to prevent reload loops, then resets after 10 seconds of stable operation.
- The recovery query parameter is removed without another navigation after stability is established.
- Retrying a chunk failure now requests fresh assets instead of re-rendering a permanently rejected `React.lazy` promise.
- Added focused tests for browser/Vite error recognition and recovery URL lifecycle.

## Constraints

- No destructive tests may use production client, visit or financial data.
- Production deployment, irreversible migrations and mass data changes require separate approval.
- Device-specific Safari/Chrome claims will be limited to environments actually tested.
