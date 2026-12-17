# NUAR CRM stabilization audit

Started: 2026-12-07

This document is the working checklist for the global CRM audit. An item is marked complete only after implementation and verification.

## Baseline

- [x] Both `lavandi` and `nuar-crm` worktrees were clean before the audit.
- [x] Frontend lint: passed with no warnings or errors.
- [x] Frontend tests: baseline 73 files / 388 tests; current full suite 86 files / 451 tests passed.
- [x] Backend tests: baseline 173 tests passed; current full suite 184 tests passed.
- [x] Frontend production build: passed before and after the stabilization changes.
- [x] Architecture inventory started: 17 lazy application sections, 192 backend route handlers, 74 frontend and 45 backend test files.
- [ ] Record representative desktop/mobile browser screenshots and console/network traces.
- [ ] Establish safe local integration data for destructive CRUD flows.

## Priorities

### P0 - data integrity and security

- [x] Verify visit/calendar one-to-one consistency and duplicate prevention through the HTTP API and an isolated PostgreSQL database.
- [x] Verify same-key retries for visit creation and completion, journal payments, package and certificate sales and usage through the HTTP API and isolated PostgreSQL.
- [ ] Verify optimistic concurrency coverage for all destructive or financial updates. Visit/calendar, financial journal (including legacy routes), payouts, operational deletes, loyalty deletes, site CMS, account administration and self-service authentication have been checked. Coverage outside these workflows remains under review.
- [ ] Verify RBAC against every protected route and sensitive response field.
- [x] Run database integrity and backup/readiness checks in a non-destructive environment.

### P1 - core workflows

- [x] Fix repeated stale lazy-chunk recovery for the Work page and every lazy route.
- [ ] Browser-test every lazy route after a simulated deployment/version change.
- [ ] Test the complete visit lifecycle: create, edit, move, status, complete, pay, cancel and delete.
- [x] Test client creation from booking and client history synchronization.
- [x] Test employee schedules, overlap prevention and cross-master isolation.
- [ ] Test packages, certificates, payments and financial reporting synchronization.
- [x] Test notification lifecycle and deep links.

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

### Visit/calendar mutation boundary

- Found legacy `/api/visits/:id` mutation routes that bypassed the modern calendar/financial consistency boundary.
- Direct mutation of a `Visit` linked to a `CalendarEntry` now fails with HTTP 409 and must use the calendar or completed-visit workflow.
- Legacy standalone visit updates now use optimistic concurrency when the caller provides `updatedAt`/`expectedUpdatedAt`.
- Legacy standalone visit deletes now support `X-Expected-Updated-At` and return 404 for a missing visit instead of falling through to Prisma.
- Added domain tests for standalone and calendar-linked visit mutation behavior.

### Authentication sessions (code audit)

- Access tokens default to 15 minutes and are automatically refreshed; persisted device sessions default to 90 days.
- Stable browser `deviceId` values are sent on login and refresh, and the backend reuses the matching user/device session instead of creating duplicates.
- Existing backend tests verify repeated login reuse, legacy-session cleanup, refresh, revocation and device listing.
- Production environment values and real-device persistence still require post-deploy operational verification.

### Completed-visit retry safety

- Found that completion and reopening were idempotent, while editing or deleting a completed visit was not.
- The frontend now sends stable `Idempotency-Key` headers for completed-visit update and delete requests.
- The backend now stores and replays those mutation results in the same transaction as package, certificate and earning ledger changes.
- Immediate duplicate submissions can no longer repeat financial side effects.
- Expanded the API contract test to cover all four completed-visit mutations.

### Loyalty retry safety

- Confirmed that loyalty reads and mutations are scoped to clients available to the authenticated employee; notification updates are scoped to the current recipient.
- Added transactional idempotency receipts for card creation, gift opening, stamp earning, reward redemption and manual balance correction.
- The frontend sends stable retry keys for those operations, preventing double stamps, double redemption or duplicate corrections after a repeated request.
- Added API contract tests for all five protected loyalty mutations.

### Day-close and payroll mutation safety

- Added transactional idempotency receipts to canonical day-close and payroll mark-paid upserts.
- Immediate retries now replay the original result instead of recalculating the record and writing duplicate audit events.
- Day-close and payroll delete/reopen actions now send and enforce the `updatedAt` version reviewed by the user.
- Added frontend API contract tests for stable retry keys and versioned deletes.

### Catalog concurrency and atomic category changes

- Service and package-template edits now use optimistic concurrency; deletes enforce the version the user reviewed.
- Service edit forms and package forms now preserve the source record version through submission.
- Replaced multi-request category rename/delete flows with one backend transaction containing version checks for every affected service.
- A conflict or missing service now rolls back the entire category operation instead of leaving a partially moved category.
- Added API contract coverage for versioned catalog deletes and the category batch request.

### Employee payout transaction safety

- Found that payout creation had transactional earning assignment but no retry receipt, so a repeated request could surface a false conflict after a successful first response.
- Added transactional idempotency receipts for payout creation, cancellation, individual deletion and history deletion.
- Cancellation and deletion now enforce the `updatedAt` version visible to the user and reject stale actions instead of silently mutating a newer payout.
- Replaced parallel per-record history deletion with one atomic batch transaction; a missing or changed payout now rolls back the complete operation.
- Added frontend API contract tests and backend validation tests for payout versions, stable retry keys and atomic batch deletion.

### Certificate and financial-journal retry safety

- Added transactional idempotency to the fallback certificate creation route as well as the canonical certificate sale flow.
- Financial-journal deletion now sends a stable retry key and the visit version reviewed in the confirmation UI.
- Package-session and certificate-balance restoration, earning removal and visit deletion are covered by one idempotency receipt and transaction.
- A repeated response can no longer restore package or certificate value twice, while a stale confirmation is rejected before financial mutation.

### Catalog creation retry safety

- Service and package-template creation now use transactional idempotency receipts with audit logging in the same transaction.
- The frontend reuses one mutation key for an immediate identical retry, preventing duplicate catalog entries after a double tap or lost response.
- Existing payloads, form behavior and site synchronization remain unchanged.

### Client-card mutation safety

- Client creation now uses a transactional idempotency receipt, preventing duplicate cards after an immediate retry.
- Client updates enforce the source `updatedAt`, so an older browser or device cannot silently overwrite a newer card.
- Client deletion sends and enforces the version shown to the user; existing relational constraints remain authoritative.
- Update/delete audit snapshots are now read and written in the same transaction as the mutation, guaranteeing a truthful before/after history.
- Client update and delete now also share their transaction with an idempotency receipt, so a lost successful response cannot produce a false stale/not-found failure on retry.

### Waitlist lifecycle safety

- Waitlist creation now uses a transactional idempotency receipt, so an immediate retry cannot create a duplicate queue entry.
- Update, soft delete and restore enforce the source `updatedAt`; a stale browser can no longer overwrite a newer waitlist state.
- Soft delete and restore now update the waitlist record, linked site-booking lifecycle, notifications and audit history inside one transaction.
- The undo action restores the server-returned deleted version rather than the stale pre-delete version.
- Added frontend API contract tests for mutation keys, version headers and update payload preservation.

### Site-booking client and calendar consistency

- Confirmed that the active CRM workflow imports site requests through the waitlist and the canonical calendar form; the older local-only site-booking hook and panel are currently disconnected legacy code.
- New site clients are serialized by normalized phone or email with a transaction-scoped PostgreSQL advisory lock, preventing two simultaneous bookings from creating duplicate client cards.
- Calendar creation now receives the source waitlist ID and, in the same serializable transaction, creates the calendar entry, books the waitlist item, applies the linked site request and resolves its notification.
- The waitlist update is conditional on its reviewed `updatedAt`; already finalized or concurrently changed requests return HTTP 409 and roll back calendar creation.
- Added backend tests for contact locking, existing/new client linking, lifecycle synchronization, calendar linking and concurrent/finalized waitlist rejection.

### Employee schedule and overlap isolation

- Confirmed public availability filters disabled employees, working days, daily shifts, blocked dates, occupied durations and master-specific pending requests.
- Confirmed calendar conflict detection includes every master assigned to a parallel visit and ignores only cancelled, no-show, adjacent or currently edited entries.
- CRM calendar create/update now acquires transaction-scoped PostgreSQL advisory locks for the date and every assigned master before reading conflicts.
- Lock keys are normalized and sorted, preventing opposite master order in parallel bookings from creating a deadlock cycle.
- Added backend coverage proving one ordered lock per assigned master; existing availability and conflict suites cover cross-master isolation.

### Financial mutation retry safety

- Found three remaining financial deletion paths without retry receipts: client package sales, certificates and ordinary journal records.
- Their frontend requests now send a stable `Idempotency-Key` together with the `updatedAt` version reviewed by the user.
- Deletion, dependent unpaid-earning cleanup and audit logging now run in the same transaction as the idempotency receipt.
- An immediate retry replays the original successful response instead of reporting a false missing/stale record error or repeating side effects.
- Applied the same protection to package-sale edits, certificate edits, ordinary journal edits and financial journal edits that restore and reapply package or certificate usage.
- Added API contract coverage for all seven paths; full regression remains at 182 backend tests and now 424 frontend tests.

### Notification recipient lifecycle safety

- Confirmed notification lists and counts are scoped through per-user recipient records; reading, snoozing, resolving and dismissing one employee's event does not mutate another employee's state.
- Recipient lifecycle updates now reject unknown statuses instead of persisting arbitrary values that disappear from counts unpredictably.
- Recipient mutation, action history, audit entry and idempotency receipt now share one transaction; a retry cannot append the same action twice or return a false failure after a successful update.
- Confirmed automated coverage for stable pagination, personal counts, event freshness, delivery deduplication, concurrent worker claiming, Web Push retry/expiry handling and exact deep-link payloads for visits, site bookings and tasks.
- Full regression now passes 425 frontend and 183 backend tests; physical-device Push delivery remains a post-deploy operational check.

### Package and certificate RBAC alignment

- Found that the documented and tested policy allowed sold package/certificate mutations through `clients.manage` or salon-finance access, while the actual route incorrectly checked `catalog.manage`.
- A custom catalog editor could therefore mutate sold financial assets, while a client manager without catalog rights could be rejected.
- Create, update and delete now share one explicit financial-asset guard based on client-management or salon-finance permission.
- The RBAC test now calls the route's real predicate and proves that catalog editing alone does not grant financial-asset mutation access.

### Operations and supply-stock mutation safety

- Confirmed normal tasks require `tasks.manage`, while personal/work notes enforce owner and visibility rules independently.
- Confirmed waitlist records are restricted to the assigned employee unless the user has salon-wide calendar access.
- Made the intentional supply policy explicit: known operational roles may adjust stock, while full card editing, cost/order data and create/delete actions still require `tasks.manage`.
- Unknown or read-only roles now fail closed instead of inheriting stock-write access merely by reaching the route.
- Supply updates now use optimistic concurrency, a stable retry key and one transaction for the mutation, audit snapshot and idempotency receipt.
- Added backend policy coverage and a frontend retry-key contract test.

### Employee lifecycle safety

- Employee create and update now use transactional idempotency receipts, preventing duplicate staff cards or false failures after an immediate retry.
- Employee edits preserve and enforce the source `updatedAt`, so an older browser cannot overwrite a newer schedule, pricing or booking configuration.
- Employee removal remains a non-destructive archive, but now enforces the reviewed version and preserves the original email across repeated requests.
- Re-archiving an already archived employee returns the existing record without rewriting deletion metadata.
- Create, edit and archive audit snapshots are recorded from the same transaction as the employee mutation.
- Added frontend API contract coverage for stable retry keys and versioned archival.

### Message template mutation safety

- Template create, update and delete now use stable retry keys and transactional idempotency receipts.
- Updates and deletion enforce the source record version, preventing stale editors from overwriting or deleting newer content.
- Removed local fallback behavior that displayed a duplicated or archived template after the server request had failed.
- The editor now changes local state only from a confirmed backend response and shows a failure notification otherwise.
- Added frontend API coverage for retry keys and versioned deletion.

### Client communication history isolation

- Found that communication-log deletion did not verify whether an assigned-only employee could access the linked client.
- Found that update checked the original client but allowed the record to be reassigned to an inaccessible target client.
- Create, read, update and delete now consistently enforce the authenticated employee's client scope for every linked client.
- Communication-log mutations now use stable retry keys, optimistic concurrency and transactional audit snapshots.
- Added frontend API contract coverage for create/update retry safety and versioned deletion.

### Client record mutation safety

- Client edits and deletion now use stable retry keys and a shared transactional idempotency receipt.
- The reviewed `updatedAt` version is enforced before a client can be changed or removed, preventing stale screens from overwriting newer data.
- Audit snapshots and the client mutation commit atomically, so a failed audit cannot leave an unaudited client change.
- Added frontend API contract coverage for update and deletion retries.

### Task lifecycle mutation safety

- Task and note creation and editing now use stable retry keys with transactional idempotency receipts.
- Task editing, task deletion and note trashing enforce the reviewed `updatedAt`; stale screens receive a conflict instead of overwriting newer work.
- Main-task uniqueness cleanup, task mutation and audit logging now commit in the same transaction.
- Task deletion and note trashing replay the original success after an ambiguous network retry instead of returning a false missing-record error.
- Added frontend API contract coverage for create/update retry safety and versioned deletion.

### Checklist transfer atomicity

- Checklist-item transfer now uses a stable retry key and transactional idempotency receipt around both source-task update and target-task creation.
- The source task's reviewed `updatedAt` is enforced before transfer, preventing a stale checklist from removing the wrong item.
- Source mutation, target creation and the transfer audit record commit together; an immediate retry replays the original two records.
- Removed the obsolete UI fallback that split one transfer into independent update and create requests and could leave partial state.
- Added frontend API contract coverage for the source version and retry key; full regression passes 441 frontend and 184 backend tests.

### Note autosave retry safety

- Note autosave now uses a stable retry key in addition to its existing semantic `noteVersion` conflict check.
- Revision snapshot, note update, audit entry and idempotency receipt now commit in one transaction.
- A lost response followed by the same autosave request replays the original success instead of reporting a false cross-device conflict.
- Added frontend API contract coverage for autosave retries; full regression passes 442 frontend and 184 backend tests.

### Note trash lifecycle safety

- Restoring and permanently deleting a note now send the `updatedAt` version shown in the trash UI.
- Both operations use stable retry keys and transactional idempotency receipts, preventing false failures after a lost response.
- Version validation, mutation and audit snapshot commit together; a stale trash view cannot restore or delete a newer note state.
- Added frontend API contract coverage for restore and permanent-delete retries; full regression passes 444 frontend and 184 backend tests.

### Note attachment mutation safety

- Attachment upload now derives a stable retry key from compact file metadata rather than retaining the file's base64 payload in the key cache.
- Attachment insertion, audit snapshot and idempotency receipt now share one transaction, preventing duplicate files after a lost response.
- Attachment deletion now performs lookup, note-access validation, deletion, audit and receipt in one transaction.
- Repeating a confirmed deletion replays success instead of returning a misleading missing-file error.
- Added frontend API contract coverage for upload and deletion retries; full regression passes 446 frontend and 184 backend tests.

### Note revision restore safety

- Revision restore now requires the note's semantic `expectedVersion` and optionally enforces the reviewed row `updatedAt`.
- A stale history view receives a conflict instead of replacing newer text from another device.
- Current-state revision capture, historical restore, audit snapshot and idempotency receipt now commit in one transaction.
- Added frontend API contract coverage for both version signals and retry-key reuse; full regression passes 447 frontend and 184 backend tests.

### Supply lifecycle retry safety

- Supply creation now uses a stable retry key and transactional receipt, preventing duplicate inventory cards after a lost response.
- Supply deletion now sends and enforces the reviewed `updatedAt`, so stale inventory screens cannot delete a newer record.
- Create/delete mutations and their audit snapshots now commit in the same transaction, matching the existing protected stock-update path.
- Removed the final legacy audit wrappers from the operations router.
- Added frontend API contract coverage for create and versioned-delete retries; full regression passes 449 frontend and 184 backend tests.

### System-state write authorization and retry safety

- Found that non-owner users with `users.manage` had secrets removed on read but could still write token, secret, credential or backup keys.
- Sensitive standalone keys and sensitive fields nested under `settings` now fail closed unless the authenticated user is the owner.
- Single and bulk system-state writes now use stable retry keys and one transaction for upserts, audit and idempotency receipt.
- Bulk writes execute sequentially on the transaction connection and cannot publish a partially saved settings bundle.
- Added backend policy coverage and frontend retry-key contracts; full regression passes 451 frontend and 184 backend tests.

### Service and package catalog mutation safety

- Service updates, deletion, ordering and bulk category moves now use stable retry keys and transactional idempotency receipts.
- Service and package-template updates and deletion enforce the reviewed record version, while mutation, audit snapshot and retry receipt commit together.
- Service ordering validates duplicate and missing identifiers before changing any rows and records the ordering change in the audit log.
- Package-template update and deletion now match the retry protection already used by client packages and certificates.
- Added frontend API contract coverage for update, delete, reorder and category retries; full regression passes 454 frontend and 184 backend tests.

### Payroll record mutation safety

- The active payroll-record deletion path now uses a stable retry key and enforces the `updatedAt` version reviewed in the UI.
- Legacy payroll create/update endpoints remain behind their existing emergency feature flag, but now also use transactional receipts if temporarily enabled.
- Payroll mutation, audit snapshot and idempotency receipt commit together, preventing duplicate or unaudited financial records after ambiguous retries.
- Full regression remains green at 454 frontend and 184 backend tests, including a successful production build.

### Day-close mutation safety

- The active day-close calculation path was verified to already use one protected transaction for source reads, computed totals, upsert, audit and retry receipt.
- Day-close deletion now sends a stable retry key and enforces the `updatedAt` version reviewed by the user before reopening or removing a shift close.
- Emergency legacy create/update routes remain behind their existing feature flag and now also commit mutation, audit and receipt atomically if enabled.
- Full regression remains green at 454 frontend and 184 backend tests, including a successful production build.

### Standalone visit mutation safety

- Legacy standalone visit create/update/delete endpoints now use transactional retry receipts while preserving the primary calendar-linked visit workflow.
- Update and deletion re-check the standalone constraint inside the transaction, closing the race where a visit could become calendar-linked after authorization.
- Audit snapshots commit with the visit mutation, and business notifications run only after a new commit, never again for an idempotent replay.
- Notification date comparison now supports both database `Date` objects and JSON-normalized ISO timestamps.
- Removed the final legacy audit wrappers from backend routes; full regression remains green at 454 frontend and 184 backend tests with a successful production build.

### Loyalty reward administration safety

- Reward-template creation, editing and deletion now use stable retry keys and transactional idempotency receipts.
- Found and fixed missing audit coverage for reward-template creation and editing; template mutation and audit now commit together.
- Manual gift award and deletion now atomically validate dependencies, mutate the reward, write audit history and store the retry receipt.
- Added frontend retry-key contracts for all five administration actions; full regression passes 459 frontend and 184 backend tests with a successful production build.

### Loyalty card lifecycle retry safety

- Issued-gift redemption now validates, redeems, audits and stores its retry receipt in one transaction, preventing double redemption after an ambiguous response.
- Public-link reissue now replays the original token and URL instead of generating another credential on retry.
- Card language, activation status and permanent deletion now use stable retry keys with transactional audit history.
- Added frontend retry-key contracts for all five lifecycle actions; full regression passes 464 frontend and 184 backend tests with a successful production build.

### Push preference and subscription safety

- Push preference changes now commit the user update, before/after audit snapshot and idempotency receipt in one transaction.
- Subscription registration now validates endpoint ownership and atomically upserts the device with its audit history, without logging cryptographic subscription keys.
- Device unsubscribe now replays success after an ambiguous response and audits an actual active subscription change.
- Test pushes remain intentionally repeatable under the existing rate limit; read-only subscription status remains non-idempotent by design.
- Added three frontend retry-contract tests; full regression passes 87 frontend files / 467 tests and 184 backend tests with a successful production build.

### Visit/calendar link consistency (2026-12-11)

- Calendar create/edit and standalone journal writes no longer persist link IDs supplied by callers. Calendar edits and completed-visit workflows resolve the link from the stored visit and reject contradictory links. A legacy visit with a valid forward link can still restore the missing calendar pointer.
- Standalone visit and journal mutations reject visits linked from either side. Calendar deletion checks the current link and related permissions in the deletion transaction. Visits paid with a package or certificate require the completed-visit deletion path so active usage records are restored.
- Repeating completion returns the original payment and usage records. Concurrent completion retries serialization conflicts and cannot create a second visit or charge the package twice.
- Applied all 33 existing migrations to isolated PostgreSQL 16. HTTP checks with synthetic data covered create, move, cancel, concurrent completion with four distinct request keys, receipt replay, edit, reopen, delete and wrong visit IDs. Both uniqueness indexes rejected duplicates. The integrity check reported zero critical issues and warnings.
- ESLint, 467 frontend tests, 186 backend tests and the production build passed. Browser verification remains open under P1.

### Payment and calendar retry verification (2026-12-11)

- Financial journal create, edit and delete now retry serializable transactions. Concurrent package and certificate payments keep the stored balances, payloads and package write-off history consistent, and a failed mixed payment rolls back both sides.
- New receipts validate a fingerprint of the original request. A reused key with changed data, target or reviewed version returns 409. Identical JSON with a different property order still replays. Existing receipts without fingerprints remain readable.
- Calendar edit and delete use transactional receipts and have stable frontend retry keys. A repeated edit does not write another audit entry or send another notification. Journal update keys include the target visit ID.
- Local PostgreSQL HTTP verification covered simultaneous mixed payments and reversals, a failed mixed payment, financial edits, concurrent same-key package and certificate sales, calendar edit/delete replays and rejection of changed requests. Re-ran the visit/calendar lifecycle from the previous audit step.
- ESLint, 468 frontend tests, 187 backend tests and the production build passed. The browser's in-memory retry keys still use the existing 30-second window. Browser workflows and production data were outside this verification.

### Visit and journal version checks (2026-12-14)

- Versioned deletion now includes the reviewed timestamp in the SQL delete condition. A record changed after the initial read stays intact. A malformed supplied version returns 400.
- The calendar retains reviewed versions through edit, move and delete confirmations. Completion checks the calendar version. Edits, reopening and deletion of completed visits check the reviewed calendar and visit versions before touching financial records.
- Completed-visit edits now write the calendar and financial records together. Moving a completed visit back to the schedule checks the new slot and restores payment usage in the same transaction. A conflicting slot leaves the original visit and payment intact.
- Serialization conflicts in audit-log writes now reach the transaction retry loop. Exhausted retries return a conflict response.
- Local PostgreSQL checks covered a competing update between read and delete, stale calendar and visit versions, unchanged package and certificate balances on conflict, and successful versioned retries. Re-ran the visit and finance integration scenarios. Browser verification remains open.

### Day-close and payout version checks (2026-12-14)

- Day close and payroll mark-paid distinguish a reviewed record version from a reviewed absence of a record. A stale submission cannot overwrite a newer close or payment or recreate a record reopened in the meantime. Legacy callers can still omit the version.
- Payout confirmation keeps the reviewed employee, amount and earning versions. The transaction verifies those versions and only attaches unchanged, unpaid earnings. Payroll recalculation and deletion also check the current unpaid state before modifying earnings.
- Single and batch payout deletions check record versions at the write. Batch history confirmation holds the same set of records throughout the dialog. Request keys now distinguish retries for different reviewed versions.
- Local PostgreSQL checks covered concurrent close and mark-paid requests, stale edits and reopen attempts, payout creation after an earning changed, concurrent attempts to pay the same earning, and atomic history deletion. A competing payout also blocked deletion of its earning. Re-ran the calendar and financial journal scenarios.
- ESLint, 469 frontend tests, 191 backend tests and the production build passed. Browser verification remains open.

### Operational and loyalty deletion checks (2026-12-14)

- Task, note, supply, message-template, communication-log and employee archive writes compare the reviewed version in the mutation. Note restore and permanent deletion check current access and trash state inside the transaction. Completed permanent deletes and communication-log deletes can replay their stored result after the row is gone.
- Note autosave, revision restore and checklist transfer compare the version at the write. Trashing and restoring a note advance its edit version, so a delayed autosave from before the trash action is rejected. Waitlist delete and restore check access and version inside the transaction and preserve the original status on repeated requests.
- Loyalty card, reward and reward-template deletion use the versions displayed in the club admin. A reward template can still be deleted without removing gifts already issued from it.
- Local PostgreSQL HTTP checks covered stale deletes, employee archival, concurrent note autosave, note and waitlist restore, checklist transfer, successful retry after deletion and issued gifts surviving template deletion. ESLint, 472 frontend tests, 191 backend tests and the production build passed. Browser verification remains open.

### Site CMS reset and image deletion (2026-12-14)

- The admin sends the content version shown at confirmation. Reset rejects a changed version and clears the local cache only after the backend commits. Regular CMS writes also use the loaded version and merge sections inside the transaction.
- Image deletion checks the reviewed image versions and current content references in one transaction. Competing publication and deletion preserve a consistent result. Image optimization also checks the source version before replacing image data.
- Automatic cleanup considers only image references removed by a committed content change. The manual cleanup still lists unused images for removal. Both destructive actions replay the original result after a request retry.
- The site uses dedicated routes for checked reset and deletion, so the updated frontend cannot invoke an older backend's unversioned reset during rollout.
- Verified against the real authenticated local API and isolated PostgreSQL, including simultaneous image publication/deletion, an outdated thumbnail update, stale reset, and retry receipts. Verified the stale and successful reset flows in Chrome. CRM lint, 472 frontend and 191 backend tests, both builds, and website SEO checks passed.

### Account administration version checks (2026-12-14)

- Account editing, activation, blocking, unlock, administrative password reset and session revocation use the version the administrator reviewed. The edit drawer retains the account snapshot from when it opened.
- The database transaction rechecks the actor's current role and protects the last active owner from concurrent demotion or deactivation. Account changes and their audit records commit together. Deactivation through general account editing also revokes sessions.
- Administrative reset changes the credentials, reset tokens and sessions in one transaction. Email delivery begins only after the transaction commits. Editing access rights preserves an existing temporary-password requirement.
- Verified with authenticated HTTP requests against a separate PostgreSQL database and a mail stub. Stale requests left account status, sessions and reset tokens intact. Concurrent password resets produced one success. Concurrent owner deactivations left one active owner.
- ESLint, 474 frontend tests, 192 backend tests and the production build passed. Self-service login and password-reset completion are separate remaining checks.

### Login and password reset concurrency (2026-12-14)

- Login verifies that the account and credentials still match after password verification. Lockout counters and device-session creation commit with the account change. Concurrent failed attempts count towards the same lockout.
- Requesting a reset serializes token issuance per account. Applying a link rechecks its validity and replaces credentials, consumes reset tokens and revokes existing sessions in one transaction. Changing a password from the account also invalidates outstanding reset links.
- Refresh verifies that the stored session is still eligible when updating device metadata. Existing refresh tokens remain reusable across tabs. Legacy sessionless tokens from the same second as a password change are rejected.
- Verified with authenticated HTTP requests against a separate PostgreSQL database and a mail stub. Checks covered parallel login failures, concurrent logins on one device, parallel reset requests and use of one link, and an in-flight login after a password rotation. ESLint, 474 frontend tests, 194 backend tests and the production build passed.

### Legacy financial write checks (2026-12-14)

- Removed the request-controlled opt-in on the four retired day-close and payroll write routes. They return the existing guidance to use the canonical server-calculated endpoints. Repository callers already use those endpoints.
- Ordinary journal and standalone visit mutations reject package and certificate payments. The server checks active usage records even if a legacy visit payload lacks payment details. The financial workflow remains responsible for restoring or applying usage.
- Verified with authenticated HTTP requests on isolated PostgreSQL. Legacy requests could not change canonical records, ordinary requests left package and certificate balances intact, and a competing deletion and financial edit left the visit and ledger consistent. ESLint, 474 frontend tests, 196 backend tests and the production build passed.

### Financial access checks (2026-12-14)

- Restricted cash operations to the existing shift-close permission, including visits written through alternate endpoints. Salon statistics grants view access. A user with assigned calendar access can edit an assigned journal visit when the persisted assignment and the replacement both include that employee.
- Package and certificate sales and edits require client management or shift-close permission. The interface checks sales permissions and template permissions independently.
- Applied payroll scope to the aggregated financial response and masked client and recipient contact fields when contact access is disabled. Matched payroll history scope with the dedicated payroll endpoint.
- Verified seven permission configurations with authenticated HTTP requests on isolated PostgreSQL. Re-ran the legacy financial and calendar lifecycle checks. ESLint, 474 frontend tests, 197 backend tests and the production build passed.

### Employee earnings and payout responses (2026-12-15)

- Restricted earnings and payout responses to payroll fields used by the CRM. Related employees are represented by ID and name. Visit and package labels remain available, with client names subject to client access. Old cancellation snapshots and saved mutation responses use the same projection.
- Applied the current payout scope to both singular and plural earnings fields in calendar and journal responses, including mutation retries. A user with own-payroll access sees only their earnings from a multi-employee visit.
- Read-only payroll roles no longer trigger legacy earnings repair when loading the summary or employee detail. Repair remains available to users with both salon-wide payroll viewing and payroll management.
- Verified role scope, old snapshots and receipts, and payout creation and cancellation through authenticated HTTP on isolated PostgreSQL. Re-ran the prior payroll concurrency and calendar lifecycle checks. ESLint, 474 frontend tests, 199 backend tests and the production build passed.

### Employee compensation access (2026-12-15)

- Employee responses expose compensation to users with all-payroll access, linked employees with own-payroll access, and managers who hold both employee and payout management permissions. Salon revenue access alone gives no access to individual terms. List, detail, and mutation responses use the same field projection.
- Changing commission rates, payout schedules, or payroll settings requires both employee and payout management. The form only submits visible compensation fields. Shift edits and other updates preserve omitted terms in the stored columns and legacy JSON.
- Verified six access configurations through authenticated HTTP on isolated PostgreSQL, including immediate permission changes through user administration, archive replay, a stale shift edit, and preservation of existing rates. The prior payroll and calendar integration scenarios, ESLint, 474 frontend tests, 200 backend tests, and the production build passed.

### PostgreSQL backup and restore checks (2026-12-15)

- Backup creation publishes custom-format dumps after PostgreSQL archive validation. Each dump and mirror includes a verification manifest with the size and SHA-256. Readiness checks freshness, the verified size, and the matching mirror when configured. The status and verification commands additionally check file checksums.
- Restore drills require an explicit empty PostgreSQL test database distinct from the source. Restore runs in a single transaction, and the drill records success only after essential row counts and critical CRM integrity checks pass.
- A PostgreSQL 16 drill restored the mirrored dump with exact row matches across ten fixture tables and zero integrity findings. Missing tooling, a damaged mirror, a populated target, and critical post-restore findings were correctly rejected. A truncated archive that passed the TOC check failed during restore and rolled back every table creation.
- Existing custom-format archives can still be checked explicitly and restored into a fresh test database. Readiness requires a newly verified backup and, when configured, its mirror. The production deploy script already creates that backup before restarting. Off-host production storage and recovery time remain unverified. ESLint, 474 frontend tests, 201 backend tests, and the production build passed.

### Service catalog write protection (2026-12-15)

- Individual and batch category changes update the category and its legacy JSON field. Prices, durations, booking settings, and other service data are preserved.
- The CRM sends reviewed service versions for reorder requests. The server validates changes in one transaction and accepts legacy order requests that omit versions. Category changes use the same transaction protection and reject stale versions supplied by the CRM.
- Authenticated checks on isolated PostgreSQL covered category field preservation, complete rollback of a stale batch, two competing order requests, replay, and compatibility with older callers. ESLint, 474 frontend tests, 201 backend tests, and the production build passed.

### Client card edits and access (2026-12-15)

- The client form sends the record version it opened. Notes save only the note and show success after the server confirms the write. Concurrent edits compare versions before saving.
- Editing with restricted contact access preserves existing contact fields. Client mutation responses apply the same contact masking as reads. Deletion checks employee scope inside the transaction and keeps scoped retries free of card details.
- Authenticated checks on isolated PostgreSQL covered partial note edits, contact protection, stale and competing updates, scoped deletion and retry. The frontend test also checks contact input visibility on new and existing cards.

### Communication history scope and updates (2026-12-15)

- Communication history uses the client card scope for lists and individual entries. Entries without a linked client are accessible to users with salon-wide client scope. The client drawer matches linked entries by client ID so clients with the same name keep separate histories.
- Read and mutation responses omit message text and recipient details when contact access is disabled. Creation, edits, and deletion check linked-client access inside their transactions. Retries check current access before returning stored details.
- Partial edits preserve the existing client and message unless those fields are supplied. Verified calendar-only scope, restricted responses, stale and competing updates, retry after reassignment, and deletion replay using authenticated HTTP against isolated PostgreSQL. ESLint, 475 frontend tests, 201 backend tests, and the production build passed.

### Visit and calendar response privacy (2026-12-15)

- Calendar, visit, and journal responses apply contact masking to structured fields at every nesting level, including flattened legacy fields and linked client records. The calendar continues to show coworkers' availability without their client details.
- Completed visit deletion and reopening, and standalone visit deletion, now check employee assignment using the same scope as calendar deletion. Reopening also checks the assignment in the resulting calendar entry.
- Authenticated checks on isolated PostgreSQL covered scoped reads, contact visibility, unrelated visit deletion and reopening, and responses from authorized writes and retries. The existing PostgreSQL visit lifecycle, ESLint, 475 frontend tests, 202 backend tests, and the production build passed.

### Scoped visit assignment changes (2026-12-15)

- Appointment and journal creation require the linked employee to be the primary master when they have only assigned-write access. On existing records, assigned editors can change visit details while preserving the primary master and assigned participants.
- Completed visit writes use the calendar assignment and carry forward omitted participant data. Canonical employee IDs take precedence over conflicting legacy aliases, and named legacy pairs remain supported.
- Authenticated checks on isolated PostgreSQL covered self-scheduling, blocked reassignment, completion by a secondary master, earnings for both booked masters, and reassignment with full access. The PostgreSQL calendar lifecycle, ESLint, 475 frontend tests, 204 backend tests, and the production build passed.

### Client binding for package and certificate payments (2026-12-15)

- Visit completion and both financial edit workflows validate package ownership and certificate buyer or recipient before committing a charge. Explicit client IDs take precedence over names. Unambiguously named legacy records and imported assets without client details remain usable.
- Asset payments use the booking's client. Ordinary calendar edits cannot move an already charged visit to another client. Assigned journal writers can charge assets for clients within their scope.
- Authenticated checks on isolated PostgreSQL covered wrong-client and same-name rejection, gift redemption, rollback of mixed payments, and scoped journal access. The earlier calendar lifecycle and legacy financial checks also passed. ESLint, 475 frontend tests, 206 backend tests, and the production build passed.

### Sold package and certificate safeguards (2026-12-16)

- Sales require client-management or cash permissions. Scoped editors can change sales for buyers within their scope, and linked certificate recipients are checked as well. Responses and retries follow current access and contact permissions.
- Recorded usage protects sales against deletion and changes to client links, balances, and sold terms. Metadata edits preserve server-maintained write-off history and the link to the certificate sale operation. Balance validation rejects amounts above the sold limit.
- Authenticated checks on isolated PostgreSQL confirmed scope, masked responses, sale linkage, stale update rejection, historical usage protection, and consistent results when payment and deletion compete. Existing visit payment and legacy financial checks also passed. ESLint, 475 frontend tests, 207 backend tests, and the production build passed.

### Certificate sales and cash journal (2026-12-16)

- Certificate sales derive the cash operation from the certificate's buyer, nominal value, payment method and date. The server verifies mixed cash and card amounts and includes each part under the correct payment method at shift close.
- Eligible edits and deletions synchronize the certificate and linked cash operation in one transaction. Linked cash operations are managed through the certificate. A closed shift blocks changes to the recorded financial terms, while certificate notes remain editable.
- Deletion confirmation identifies the linked cash operation and the UI removes it after the server confirms the transaction. Removed the certificate undo action that only restored local UI state.
- Authenticated checks on isolated PostgreSQL covered sale terms, split totals, blocked direct journal changes, shift close and reopen, retries, and atomic deletion. Previous asset and payment scenarios passed. ESLint, 475 frontend tests, 208 backend tests, and the production build passed.

### Closed shift payment safeguards (2026-12-16)

- Journal payments, completed calendar visits, and package sales check affected shift dates inside the financial transaction. A closed source or destination date blocks changes that alter recorded financial contributions. Notes and changes to unpaid calendar entries remain available.
- Completed visit payments use the booking date. Shift summaries count valid mixed payments separately as cash and card for visits, journal operations, and package sales.
- Authenticated checks on isolated PostgreSQL covered closed-day creation, edits, transfers and deletion, reopening, note edits, planned appointments, split totals, and competing close and payment requests. Certificate cash, asset payments, and payroll checks also passed. ESLint, 475 frontend tests, 209 backend tests, and the production build passed.

### Closed shift snapshots and corrections (2026-12-16)

- Closed shifts display their saved report. Corrections can change counted cash, withdrawals and notes while preserving the original payment totals, profit and closing time. Reopening and closing again creates a report using current figures.
- Legacy records fall back to stored totals and leave unavailable figures blank. Users with shift-close permission can load the close history with that permission alone.
- Authenticated checks on isolated PostgreSQL covered rate changes, cash and note corrections, stale edits, retries, legacy records, cashier permissions and reopening. The previous closed shift payment scenarios, ESLint, 476 frontend tests, 210 backend tests and the production build passed.

### Open shift report preview (2026-12-16)

- The Payments screen loads the same server-calculated journal that the close operation uses. Cashiers see all receipts for the selected shift, including package sales and cash/card splits, within the shift-close permission.
- Date changes load the selected shift and discard older responses. If another device has already closed that date, the server returns the saved report. The date field stays available during loading and the screen offers a retry after an error.
- Authenticated checks on isolated PostgreSQL verified preview and close totals, permission boundaries, invalid dates, saved reports, reopening and competing payments. Chrome at 1280 and 393 CSS pixels verified the cashier flow, error recovery, date switching and closing. ESLint, 476 frontend tests, 210 backend tests and the production build passed.

### Visit receipts and mixed payment allocation (2026-12-16)

- Visit receipts without an explicit paid amount use the discounted price less outstanding debt. An explicit payment of zero is preserved. For a mixed visit with no explicit paid amount, the recorded cash and card amounts can supply the paid total.
- Shift reports and financial statistics assign only verified cash and card amounts to those methods. Tips and extras recorded outside a valid mixed split, plus receipts with a missing or inconsistent split, appear under mixed payments without a breakdown.
- Authenticated checks on isolated PostgreSQL verified statistics, preview and close totals from the same API records, including legacy imports and explicit zero amounts. Prior certificate, shift and payroll scenarios passed. Chrome checked the mixed-payment line at 1280 and 393 CSS pixels. ESLint, 477 frontend tests, 211 backend tests and the production build passed.

### Recorded earnings in shift profit (2026-12-16)

- Shift previews and new closures calculate profit using the recorded visit and package-sale commissions. All recorded participants in a paired visit are included, and a recorded zero is preserved. Historical records without earnings use the existing rate-based estimate.
- Package redemptions do not deduct an additional commission. The cashier response includes aggregate profit only, with no individual earning rows or rates.
- Authenticated checks on isolated PostgreSQL covered unequal shares in paired visits, a subsequent change of rates, package sales and redemptions, legacy estimates, shift correction and reopening. The previous cash receipt, close and payroll scenarios passed. ESLint, 477 frontend tests, 212 backend tests and the production build passed.

### Earnings and non-financial edits (2026-12-16)

- Existing visit and package-sale updates use the same financial comparison that protects closed shifts to decide whether to recalculate earnings. A note or other edit with no financial impact preserves paid and unpaid earning amounts, rates and versions.
- The comparison includes legacy participant fields and compares package sales with the payload that will be saved. Real payment and assignment changes continue through the existing shift and payout checks.
- Authenticated checks on isolated PostgreSQL covered ordinary and financial journal edits, completed calendar visits, package sales, paid and unpaid earnings after a rate change, and actual price changes on open and closed dates. Shift profit and receipt regression scenarios passed. ESLint, 477 frontend tests, 212 backend tests and the production build passed.

### Visit edits and package or certificate debits (2026-12-16)

- Financial journal edits and completed calendar edits compare the requested debit terms before restoring or applying usage. Saving a note or changing a tip leaves the existing debit, balance, write-off history and asset audit events intact.
- A change to the client, date, linked asset or amount still follows the transactional restore and replacement workflow and checks the affected shift. The financial edit path retains support for older usage rows whose visit payload lacks payment details.
- Authenticated checks on isolated PostgreSQL covered combined package and certificate payments, open and closed shifts, imported visits, same-key retries, stale edits, and reopening before changing a debit. The ownership, legacy finance and earnings regression scenarios passed. ESLint, 477 frontend tests, 213 backend tests and the production build passed.

### Settings and internal receipt access (2026-12-16)

- System-state reads and writes protect owner-only secrets under both the active `appSettings` key and legacy `settings`. Allowed public edits preserve stored secrets, including nested settings, inside the transaction.
- Internal mutation receipts are excluded from settings listings and blocked on single and bulk settings endpoints for all roles. Normal mutation retries still use those receipts internally.
- New system-state audit events record sanitized settings, and reading older events applies the same projection. Verified owner and delegated administrator access, bulk updates, preserved secrets, protected receipts, audit history and retry behavior on isolated PostgreSQL. ESLint, 477 frontend tests, 217 backend tests and the production build passed.

### Delegated audit and diagnostics visibility (2026-12-16)

- Delegated log readers see event history, timestamps and numeric identifiers. Historical snapshots, actor contact data and request metadata require owner access. Search for delegated readers uses event fields and visible numeric identifiers, and pagination works in both views.
- Delegated diagnostics show error counts, worker health and integrity check totals. Raw error details, worker errors and integrity samples require owner access. The UI explains the restricted details.
- Authenticated checks on isolated PostgreSQL covered owner and delegated views, role denial, private identifier search, cursor pagination, error counts and integrity samples. Chrome verified delegated Settings history at 1280 and 393 CSS pixels. ESLint, 477 frontend tests, 218 backend tests and the production build passed.

### Shared settings concurrency (2026-12-16)

- CRM autosave sends only changed system-state sections after loading their baseline. The backend checks each section's version in the write transaction, and stale edits retain the latest stored value. The CRM reports the conflict and continues saving changes to other sections. The settings form refreshes its fields when the server values arrive.
- Existing rows use their existing `updatedAt` version. A missing row can be created with a null expected version. The API accepts unversioned requests during rollout and replays successful versioned requests with their original results.
- Authenticated checks on isolated PostgreSQL covered concurrent creation and updates, independent changes, stale batch rollback, protected fields, and idempotent retries. Chrome verified initial load without writes, a settings edit that sends only its section, the conflict notice, and reloading the saved value. ESLint, 478 frontend tests, 218 backend tests and the production build passed.

### Supply procurement visibility and stock updates (2026-12-16)

- Supply lists, cards, operations state and stock-update responses expose costs, supplier links and stored procurement data only with `tasks.manage`. The current permission also applies when replaying a previous write. Supply notification reads and recipient updates preserve stock information and expose the order link only with the same permission.
- Card edits send the reviewed `updatedAt`. Quick stock changes write only the stock column and use the confirmed response to refresh the displayed quantity and version. Older clients can continue calling the existing supply update endpoint with their previous request shape.
- Authenticated checks on isolated PostgreSQL covered restricted and manage views, low-stock notifications, saved procurement fields, stale writes and retry behavior. Chrome verified successive stock changes, stale card edits, and mobile stock changes at 393 CSS pixels. ESLint, 478 frontend tests, 219 backend tests and the production build passed.

### Main task assignment in the work planner (2026-12-16)

- Creating or updating a main task now resolves competing assignments for the same employee and date in one serializable transaction. Ordinary tasks and individual dates of recurring tasks share the rule. Other dates and their checklist data remain intact.
- Task forms send the reviewed version. The planner applies the confirmed versions of the selected task and any tasks that lost the main marker. Older mutation receipts still replay their original task response.
- Authenticated checks on isolated PostgreSQL covered concurrent creation and promotion, stale edits, separate employees and dates, archived templates, reselecting a legacy assignment, and retries. Chrome verified switching the main marker without a reload and follow-up saves on desktop and at 393 CSS pixels. ESLint, 478 frontend tests, 221 backend tests and the production build passed.

### Task date changes and undo (2026-12-16)

- Dragging a task to the week bar selects the day under the pointer. Moving a one-off task updates its date and carries its saved progress. Moving a recurring occurrence retains its status and results, and the planner protects existing saved data on the destination date.
- The API stores undo data with the confirmed move. Undo restores the prior date, occurrence data and displaced main-task assignment in one transaction. If an affected task changed or a new main assignment occupies the original date, undo returns a conflict. Retrying a confirmed move or undo replays its original result.
- Chrome verified dragging and undo on desktop, and moving through the row menu and undo at 393 CSS pixels. Authenticated checks on isolated PostgreSQL verified exact restoration, concurrent edits, recurring history, main-task restoration, and retries. ESLint, 481 frontend tests, 221 backend tests and the production build passed.

### Checklist transfers from the work planner (2026-12-16)

- Transfers use the checklist shown on the source date for ordinary and recurring tasks. They keep the base template and other dates intact, preserve legacy item identifiers, and check required results before completing a source occurrence. Cancelled or archived sources and invalid dates receive a conflict or validation response.
- The task details dialog uses the returned version for subsequent edits or transfers and keeps unsaved comments and results. The planner applies a retried transfer by task ID so the destination appears once.
- Authenticated checks on isolated PostgreSQL covered source and date validation, required results, stale writes, same-key replay and concurrent transfers. Chrome verified consecutive transfers and draft preservation on desktop and a transfer at 393 CSS pixels. ESLint, 481 frontend tests, 224 backend tests and the production build passed.

### Task completion and required results (2026-12-16)

- Task creation and edits validate required results on the backend before completing a one-off task or an occurrence. Checklist transfers use the same result rule. Zero is a valid result. Historical completed records remain editable while their existing missing fields stay unchanged.
- The planner and task alerts read the dated checklist, status and results. An explicit reopened occurrence takes precedence over a completed base task, and subsequent completion uses results saved for that date.
- Authenticated checks on isolated PostgreSQL covered missing and zero results, independent dates, stale writes, legacy edits, reopening, and retry replay. Chrome verified the desktop completion dialog and mobile reopen and complete controls at 393 CSS pixels. ESLint, 482 frontend tests, 227 backend tests and the production build passed.

### Task direction renaming and templates (2026-12-16)

- Direction renaming sends the reviewed version of every task in one request. The transaction verifies group membership and every version before editing labels. Related archived and legacy tasks are included, and notes, unrelated directions and task history are preserved. Repeating the request replays the confirmed result.
- Task forms preserve a direction's label when adding tasks and use the destination label when changing direction.
- Authenticated checks on isolated PostgreSQL covered stale versions, membership changes, default and legacy groups, archived rows, and retry replay. Chrome verified desktop and mobile renaming, reactivation from the archive, adding a task, and moving a template between directions. ESLint, 483 frontend tests, 227 backend tests and the production build passed.

### Atomic bulk deletion of recurring task templates (2026-12-17)

- The owner can delete selected recurring templates in one transaction. The API checks every reviewed version before deletion and rejects stale or missing records, notes and one-off tasks. It records the confirmed batch in the audit log and replays successful retries.
- The planner retains the selection after a failed deletion and removes confirmed templates after success. Users with delegated task management retain editing and archiving access.
- Authenticated checks on isolated PostgreSQL covered archived and legacy templates, permission scope, stale and overlapping batches, and retries. Chrome verified preserved selection after a desktop conflict and confirmed deletion at 393 CSS pixels. ESLint, 485 frontend tests, 227 backend tests and the production build passed.

### Task history and period reports (2026-12-17)

- The history and period reports use the same dated completion records. This includes legacy one-off completions and recorded completions from archived or rescheduled tasks. An explicit reopening takes precedence over a legacy completed flag.
- A rescheduled source date is shown under the moved status. It does not inflate skipped work, checklist totals or completion counts. Daily, weekly and monthly reports count each completed task date once and include recorded dates in their denominators.
- Chrome against isolated PostgreSQL verified day, week and month totals, a saved zero result, archival history, moved versus skipped status, and filtering at 393 CSS pixels. ESLint, 488 frontend tests, 227 backend tests and the production build passed.

### System task template synchronization (2026-12-17)

- The backend checks the current plan in a serializable transaction and applies a pending template upgrade together. It reuses matching template keys or legacy titles. Older clients that create a known template reuse the existing record. A current plan does not recreate deliberately deleted templates.
- Upgrades preserve existing titles, direction, archive flags, recurrence, checklist progress, result definitions and history. The old direction marker is hidden without deleting its data. The browser refreshes the affected records from the confirmed response.
- Authenticated checks on isolated PostgreSQL covered concurrent sync and older client creation, legacy aliases, archived records, replay, and deletion after an upgrade. Chrome verified automatic synchronization, reopening the plan without another sync, and viewing the preserved archive at 393 CSS pixels. ESLint, 488 frontend tests, 230 backend tests and the production build passed.

### Waitlist edits and booking from a freed slot (2026-12-17)

- The waitlist form sends edited preferences and the reviewed version. The API preserves stored site-booking details and uses one transaction for the update, audit and retry receipt. A confirmed offer refreshes the UI with the saved version.
- Booking from the panel or a freed slot carries the waitlist ID and reviewed version to the calendar. The server verifies the client and the source version before committing the visit and waitlist update together. Archiving an already booked item keeps its site request applied.
- Authenticated checks on isolated PostgreSQL covered preference updates, duplicate retries, stale and incorrect-client booking rollback, and archive restoration. Chrome verified desktop editing, mobile booking from the panel and booking a freed calendar slot. ESLint, 488 frontend tests, 232 backend tests and the production build passed.

## Measured performance candidates

- Current production build emits an approximately 973 kB uncompressed main CSS asset (137 kB gzip).
- Current application entry chunk is approximately 553 kB uncompressed (150 kB gzip), in addition to split vendor chunks.
- These are candidates for source-level composition analysis; no blind stylesheet or dependency removal will be performed.

## Constraints

- No destructive tests may use production client, visit or financial data.
- Production deployment, irreversible migrations and mass data changes require separate approval.
- Device-specific Safari/Chrome claims will be limited to environments actually tested.
