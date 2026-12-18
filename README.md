# ReconcileIQ

Debit-note type **TDS194Q** is available for entry, editing, imports and automatic debit-note mappings. Its DN-minus-CN adjustment is included under the existing **TDS** head in invoice reconciliation, customer balances and reports, reducing invoice pending once. It does not consume bank cash. The debit-note register retains the original TDS194Q type. Imports also accept `TDS 194Q` and `TDS-194Q`.

Payment advice corrections: admins/editors can use **Payment Advice → Edit** on an allocation row to select another invoice (or opening balance) for the same bank-receipt customer and update its transaction description. The UTR, advice identifier, date, type and amount are preserved, as are sibling allocations in the same advice batch. The old and new invoice balances and bank matching recalculate on save. Existing customer permissions, revision checks, duplicate-allocation checks, audit history and snapshots apply. Viewers cannot edit.

**Vendor Ledger Reco** has separate Vendor Sales – Urban Purchase and Urban RTV DN – Vendor Sale Return sections. Vendor name plus source document number identifies each record. Excel supplies vendor/date/document number/amount. Users enter all three GRN or vendor-CN matching fields together, or clear them together. Difference = source amount − matching amount; differences from -10 through 10 inclusive are Settled, otherwise Unsettled. Amount differences remain visible. Admins/editors can reconcile all vendors independently of customer buyer-group assignments. Source fields are updated through import/sync rather than the matching form; only admins can delete vendor records.

Vendor Excel mappings use the existing OneDrive scheduler at 10 AM and 2 PM IST daily. Header-only vendor sources are valid and complete zero-row checks until data arrives. Repeated vendor document numbers update source date/amount while preserving user matching details. Conflicting duplicate rows within one source block that batch. Deleted Excel rows remain in the app. Both sections have local CSV import, prepared OneDrive Excel mapping, manual Run now/Pause/Resume controls and CSV exports. Vendor records do not change customer invoice balances.

Bulk brand-claim import: use **Claim settlements with Brand → Bulk import** to download the template, choose a local UTF-8 CSV (2 MB / 5,000 rows), or prepare an Excel/CSV file in OneDrive (100 MB / 200,000 rows). Restricted buyer-group users use local CSV and may import only assigned customers. Admins and editors can preview and confirm imports; viewers cannot import. Related month accepts YYYY-MM, MM/YYYY or a supported full date. Calculated balances, due dates and status are derived by the app. Attachments are added per claim after importing. Optional Claim reference preserves an explicit identifier; otherwise month + brand + customer + claim type + buyer document gives a stable identifier. Identical claims are skipped, including matching manually entered claims; conflicting existing values require review. Brand-claim automatic synchronization is not enabled by this change.

Debit-note validation: all entry fields except related CN number/amount are required. Invoice choices are empty until a customer is selected and contain only that customer's invoices. Changing customer clears the invoice selection. The server enforces required invoice, customer code and supported type for new or edited debit notes; unchanged legacy records remain readable.


**Claim settlements with Brand** is a separate customer-scoped register. Admins/editors add or edit claims; viewers read/export; deletion and brand credit-day management require an admin. Fields cover related month, brand, customer, claim type, received date, buyer DN/invoice reference and amount, buyer cancellation CN and amount, optional DN attachment, and related brand CN date/number/amount. Net amount = buyer DN − buyer CN; pending to claim = net − related CN. Claims remain Unsettled until complete related CN details are entered; then remaining amounts from -10 through 10 inclusive are Settled, otherwise Pending. The exact remaining amount stays visible. Due date = received date + brand credit days (45 days by default); changes to brand terms recalculate existing claim due dates. This module does not alter customer invoice reconciliation. Month, brand, customer/buyer-group and status filters also apply to CSV exports.

Claim attachments accept PDF/JPG/JPEG up to 2 MB, one replaceable attachment per claim. File signatures and size are checked server-side. Binary data is held outside workspace JSON in the private, RLS-protected `claim_attachments` table, accessed only after checking the claim's customer scope. Upload and claim save share a database transaction. Removing a claim also removes its attachment. Workspace JSON backups/snapshots contain claim metadata, not attachment bytes; use database backups to retain attachment content.

Debit-note workflow: new debit notes require a customer selected from the dropdown, customer code, original invoice, date, amount and debit-note type. Only related credit-note number and CN amount are optional. A linked invoice is adjusted immediately by DN amount minus CN amount (zero CN until provided). The debit note remains Unsettled without a CN number and becomes Settled once a CN number and amount are entered. Use **Debit Note Register → Edit / add CN** to update the note. Adjustments are calculated once from the record; they do not consume bank cash. Do not also enter the same deduction in Payment Advice. CN amounts larger than DN amounts produce a negative adjustment and increase the invoice's receivable. Unlinked notes do not affect invoices. Existing legacy audit notes retain their previous treatment until explicitly edited/saved into this workflow; review prior deductions before doing so. Import templates, mappings and exports include customer code and CN fields. Changed existing source rows continue to require review.


Customer opening receivables: use **Customer Summary → Opening balances → Add opening balance**. Enter the unpaid amount as of reconciliation start, its original due date and an optional earlier invoice reference. Consolidate by customer or use separate entries when original due dates differ. Do not import the same underlying invoice again. Opening balances carry an `OB-` reference and are included in dashboard/customer receivables, ageing and exports. Allocate bank receipts through Payment Advice by selecting the customer's opening balance; partial payments leave the remainder outstanding. The ₹-50 to ₹50 rounding rule and same-customer allocation checks apply. Admins/editors can add entries within their customer access; only admins can delete, and linked allocations must be removed first.

Administrators can edit an existing opening balance through **Customer Summary → Opening balances → View → Edit opening balance**. The OB identifier and linked allocations are preserved. Customers with linked entries cannot be changed until those entries are removed. Existing opening-balance financial fields are protected on the server; editors can still add comments.

Shared invoice reconciliation workspace with email/password sign-in, Admin / Editor / Viewer roles, centralized storage, revision conflict protection, activity history and recoverable snapshots.

## Run locally

Requires Node.js 24.14 or later within the Node 24 release line.

```powershell
npm ci
npm run setup
npm start
```

Setup prompts for the first administrator's email, name and password. The password is hidden during entry. Open http://127.0.0.1:4173 and sign in. There are no default credentials or automatically loaded sample records.

Without `DATABASE_URL`, the server uses `data/reconcileiq.sqlite`. All signed-in users of this server share that database. The database and credentials must never be committed or uploaded as source files.

For an existing PostgreSQL database, set `DATABASE_URL` in the environment or in an ignored `.env` file before setup/start. `.env.example` shows the available settings. Production refuses to start without PostgreSQL; it cannot accidentally fall back to an ephemeral SQLite database.

## Team workflow

- Admins manage financial records, team access, audit history and backup restoration.
- Editors manage financial records and export operational reports.
- Viewers read records and export operational reports.
- All accounts belong to one shared Finance Desk workspace.

Under **Settings → Manage users**, create each team member with a temporary password of at least 12 characters. Share it privately. They must choose a new password before accessing records. You can change roles, reset passwords and disable users. Changes revoke that user's existing sessions. Sessions expire after eight hours. Users can change their own password under Settings.

For forgotten passwords, choose **Forgot password?** on the sign-in page and submit the account email. The app gives the same response for existing and unknown accounts. Active-account requests appear under **Settings → Manage users → Password reset requests**. An administrator verifies the requester’s identity, then uses **Reset password → Create reset link** and shares the link privately. Links expire after 30 minutes, work once, and let the user choose a new password. Only token hashes are stored, and reset tokens use a URL fragment that is removed before network requests. Successful resets end the user's existing sessions. Creating a new link, changing the password, or changing account access invalidates older links.

Administrators can instead choose **Reset password → Set temporary password**. This signs the user out and requires a password change at the next sign-in. Use **Change password** for your own account; another administrator handles forgotten-password recovery. Reset requests and links are administrator managed: the app does not send reset emails automatically, and no email delivery provider is configured. Reset tokens and requests are private database records excluded from workspace backups and exports.

Changes are acknowledged only after a successful database save. A stale revision is rejected instead of overwriting another user's changes. Form fields stay open for review and retry. Active pages check for updates every two minutes using the saved revision, and check when refocused. Hidden tabs, tabs idle for ten minutes, and open forms pause automatic checks. There is no offline editing mode.

## Reconciliation

- Pending = invoice value minus sales returns, price returns, payment advice allocations and signed round off. Bank credits are checked separately and never deducted twice.
- Customer Summary → Manage credit days sets terms for all invoices from that customer. New customers default to 45 days. Matching ignores case and surrounding whitespace.
- An unpaid invoice remains Due through its due date and becomes Overdue the next day. Dates use the browser's local calendar. Settled and excess-paid invoices are excluded from these two receivable categories; net pending still includes excess payments.
- Invoice entry requires no per-invoice credit days or material description.
- Record bank credits under Bank Reconciliation → Add bank receipt, then select the receipt's UTR in Payment Advice. Match transactions sums payment allocations for an exact receipt amount. Duplicate receipt references are kept for review and never auto-matched.
- Operational exports are Excel-compatible CSV files. Customer exports include credit days, Overdue and Due balances.

## Import existing browser data

Nothing is imported automatically.

1. On the original local address (usually http://127.0.0.1:4173), sign in as an admin.
2. Open **Settings → Import existing browser data → Download browser data**. This reads the old `reconcileiq-state` localStorage value without deleting it.
3. On the live site, use **Settings → Import / restore JSON** and choose that file.
4. Review the invoice, advice, receipt and customer counts, then choose **Replace shared records**.

Import replaces the shared financial records; it does not merge them. Users, passwords and sessions are excluded. Previous shared records are saved as a revision for recovery. Legacy invoice credit terms migrate to one mapping per customer, using the first invoice's valid terms, or 45 days when absent.

The backup restore imports ReconcileIQ JSON workspace backups. To import spreadsheet records, administrators can use Microsoft OneDrive → Browse files → Import on an `.xlsx` or `.csv` file. Select the worksheet, header row and data type, map columns, preview the changes, then confirm. Supported types are invoices, customer credit days, bank receipts, payment advice, sales returns, price returns and debit notes. Identical records are skipped; conflicting identifiers and invalid rows block the complete import. Existing customer credit days can be updated explicitly. Imports use revision checks, audit history and recovery snapshots. Files up to 100 MB are supported: all Excel workbooks and larger CSV files are streamed by a background worker into private staging tables, and the browser receives only a sample for mapping. Worksheets with Excel error cells or missing formula results are marked unavailable and excluded from staging; valid worksheets remain selectable. Resume preparation from Microsoft OneDrive → Bulk imports. Staged data is available for six hours and is removed after confirmation or cancellation. Each register supports up to 200,000 records; worksheets support 100 populated columns and workbooks up to 20 worksheets. The preview checks overall workspace capacity (64 MB of decoded data, with a 3,000 KB compressed storage envelope). The workspace and API payloads are compressed; register views display 100 records per page while balances and exports use all records. Large workspaces retain 20 recovery snapshots, smaller ones up to 100. Saved OneDrive mappings can run automatically twice daily at 10 AM and 2 PM IST. Open Microsoft OneDrive → Automatic sync for run history, review details, Run now, Pause and Resume. From a prepared workbook mapping choose Enable automatic sync. Automatic imports add new records, skip duplicates, retain deleted source rows, and flag changed existing records without overwriting them. Header changes or invalid rows stop that check; unknown-invoice returns are skipped with warnings and retried. Payment advice requires manual import because it has no stable source document identifier. The scheduler dispatches signed background jobs; each commit uses the latest locked workspace, rechecks administrator access and mapping version, and records an audit event and recovery snapshot. See [ONEDRIVE-SETUP.md](ONEDRIVE-SETUP.md).

## Backups and recovery

Admins can download a JSON workspace backup and review the latest 200 server-recorded events under Settings. The backup includes financial records, customer terms and up to 1,000 audit events; it excludes account credentials and sessions.

The server transactionally retains the previous 100 workspace revisions. **Settings → Previous revisions → Review restore** restores an earlier state as a new revision. These snapshots are in the same database and are not a substitute for independent database backups. Keep periodic JSON downloads off the hosting service and verify your provider's database backup/recovery settings. Database-level backups are needed to recover user accounts and the full audit history as well.

## Deploy on Netlify with Supabase

See [DEPLOY.md](DEPLOY.md). The frontend publishes only five allowlisted files from `dist/`. A Netlify Function adapts the existing Node API at `/api/*` and `/health`; Supabase PostgreSQL stores all shared records and accounts in the private `reconcileiq` schema. Password-based login remains the app's own server-side authentication system.

The schema enables RLS with no browser-access policies and revokes access from anonymous/authenticated Data API roles. Only the server's database connection accesses it. Supabase anon, publishable and service-role API keys are not required by the frontend. The expected advisor notice “RLS Enabled No Policy” means browser roles are denied by design for these private tables.

Use the Supabase transaction pooler for serverless connections, with a small pool and verified TLS using the bundled public Supabase root certificate. Set runtime secrets through Netlify's environment settings. `.netlify/`, generated output and local environment files are excluded from Git. The source repository no longer includes Render deployment configuration.

## Verification

```powershell
npm test
```

The suite checks calculations and failed-save retries plus HTTP integration tests on SQLite and an embedded PostgreSQL engine (PGlite). It verifies authentication, roles, CSRF/origin checks, validation, simultaneous saves, audit events, snapshots, password/session revocation and persistence. The PostgreSQL engine tests exercise PostgreSQL SQL semantics; hosted database connectivity, TLS and Netlify routing still need a post-deployment smoke test.

The public server serves only an explicit list of frontend files. Passwords use salted scrypt hashes, session tokens are hashed in storage, production cookies are Secure/HttpOnly/SameSite=Strict, and state changes require an authenticated role, CSRF token and allowed origin.

Sales files with one subtotal per brand can use **Separate brand amounts — combine by invoice** in import mapping. Map the Brand name column and the brand-specific amount column. The importer combines distinct brands under one invoice number and requires customer, date, customer code, order number and round off to agree. Repeated entries for the same brand are blocked. This option must not be used for repeated whole-invoice totals. The dashboard retains each brand amount and allocates invoice-level payments and adjustments proportionally. Preview and confirmation remain required.

Invoice reconciliation automatically clears a remaining balance from -50.00 through 50.00 rupees (inclusive), after payments, returns, deductions and manual round off. The automatic adjustment is calculated afresh from the source transactions, so later changes can reopen an invoice. The stored roundOff remains the manual adjustment; computed invoice views expose manualRoundOff, autoRoundOff, total roundOff and net pending. Registers, totals, filters and exports use these computed balances.

Reliability audit (3 November 2026): refresh responses cannot replace a newer revision; save authorization is rechecked inside the transaction; recovery accepts valid historical schemas; duplicate advice allocations are rejected; return/advice type parsing rejects inherited object properties; dates and cached ageing roll over at midnight; search keeps focus; advice filters and exports share the selected rows; bank queues paginate and matching uses indexes; ambiguous duplicate UTRs are excluded from advice entry; repeated save clicks and modal dismissal during financial saves are guarded; currency displays paise; CSV quoting and formula protection handle whitespace and carriage returns; custom status text is escaped; ageing exports use due dates; malformed server responses and revision inputs return useful errors. Existing transaction validation and snapshots remain in force.

Payment allocation is restricted to the bank receipt buyer (case-insensitive, ignoring outer whitespace). Select a uniquely identified, tagged bank receipt first; its buyer is read-only and filters invoice choices. New or edited advice and buyer retagging are checked on shared saves, and spreadsheet advice imports require a unique bank receipt with the same buyer. Automatic bank matching never changes the tagged buyer to match different-buyer advice. Historical allocations are preserved when unchanged and can be reviewed rather than silently reassigned.

Only administrators may delete financial entries. Delete controls are available in invoice, bank receipt, debit note, payment advice and returns registers, with a confirmation dialog. The server also rejects financial-record removals submitted by editors through whole-workspace saves. Deletion requires the reviewed workspace revision and exact record selection, records a record.deleted audit event, and stores the previous revision for recovery. Remove linked advice, returns and debit notes before deleting an invoice; remove linked advice before deleting a bank receipt. Removing Payment advice reopens its bank receipt for allocation.

EPC is a payment-advice deduction type alongside TDS, PPV, PQV, CCOGS and TaxD. Enter the actual bank cash as Payment and enter EPC separately: a 1,000-rupee invoice, 900-rupee cash Payment and 100-rupee EPC allocation reconcile to zero pending. EPC appears in invoice allocation details, adjustments, dashboard/customer deductions, brand-scoped views and reconciliation exports. Matched receipts may be used for deductions without reopening cash allocation. Debit notes remain audit records and are not added a second time to deductions already represented by advice.

Unallocated Transactions includes both unmatched bank receipts and Difference/review receipts, using the same rows in its export. Tagged receipts can open buyer-filtered payment allocation directly from that queue. Cash Payment may use unmatched or review receipts, while fully matched receipts remain unavailable for additional cash allocation. Resolve allocations, then run receipt matching; fully matched receipts leave the work queue.

Bank receipts support multiple same-buyer invoice allocations under one UTR. The shared finance.js calculation is loaded before auth.js and used by the server and browser. Allocated Payment is the sum of valid invoice-linked Payment rows for the receipt; Pending to Match is bank credit minus that total. Partial receipts show the remaining difference in the bank register, allocation picker, unallocated queue and exports. Status updates automatically after advice is saved or deleted. EPC, TDS and other deductions do not consume bank cash, and invoice round off never clears a bank difference. New cash allocations cannot exceed the remaining receipt balance; revision checks also protect concurrent allocation attempts. Duplicate references and mismatched buyers require review.

A Payment Advice entry can contain up to 100 invoice allocation rows for one UTR and buyer. Add/remove draft rows, search invoice/order/brand, set each row’s type, amount and description, then Save all allocations once. Rows share an internal advice ID; an invoice/type combination may appear once per entry, while Payment and EPC may be recorded separately for the same invoice. Live totals show the combined cash, deductions and remaining bank balance. All rows commit atomically, and failures retain the draft; a completed batch is recognized after a revision conflict to avoid reposting it.

Payment Advice and Debit Note Register each provide administrators and editors with a **Bulk import** button, a downloadable CSV header template, OneDrive file selection and resumable background preparation. The selected register remains preselected through file browsing, CSV reading and Excel preparation. Review the mapped preview before confirming. Payment advice accepts repeated UTRs across invoice rows for the same buyer and applies the existing aggregate cash-capacity checks. Debit notes remain audit records and do not deduct amounts twice.

Editor bulk-import access is limited to payment advice and debit notes. Editors can browse source files through the shared OneDrive connection and prepare or resume their own imports. Connection management, other manual register imports, recovery, and financial deletion remain administrator-only. Automatic sync is administrator-only. Import permissions are checked again inside the financial save transaction.

Buyer groups map multiple customer names to one reporting group. Use **Manage buyer groups** above the financial views to add or edit a group, then select **Buyer group** and optionally **Customer**. These filters apply to dashboard totals, invoices, customer summaries, advice, bank receipts, returns, debit notes, unallocated queues and CSV reports, together with existing brand/status filters. Administrators manage buyer groups and their membership. Groups do not change customer credit terms, bank ownership or the same-customer allocation rule. Group mappings are stored with the workspace and preserved by spreadsheet imports and automatic sync. Older browser saves without the new field preserve existing mappings.

## Buyer-group access per user

In **Settings → Team access → Add/Edit user**, administrators can choose **All customers** or **Selected buyer groups**, and select multiple groups. Restricted users receive only the union of customer records in those groups, including in dashboards and exports. An empty selection grants no customer data. Administrators always retain all-customer access; existing users retain their current all-customer access until explicitly assigned groups. Server checks apply to both reads and writes, and scoped saves preserve other customers’ records. Changes to assignments or group membership revoke affected sessions. Buyer-group membership is now administrator-only to prevent users expanding their own access.

Editors assigned buyer groups can bulk import payment advice and debit notes using local UTF-8 CSV files, up to 2 MB / 5,000 data rows. Every imported record must belong to an assigned customer. Shared OneDrive workbooks and preparation previews may contain other customers, so they are available to administrators and accounts with all-customer access. Existing 100 MB OneDrive preparation remains available to those accounts.

Invoice details include a shared **Remarks** field (up to 2,000 plain-text characters). Administrators and editors can save or clear comments; viewers can read them. Remarks use the existing workspace revision, audit and buyer-group access checks. Failed saves retain the draft. Existing spreadsheet imports and automatic sync preserve invoice remarks.

Automatic OneDrive sync is administrator-only. There are three shared mapping slots: bank (bank.xlsx/CSV), sales (sales.xlsx/CSV), and returns (returns.xlsx/CSV). Reconfiguring a slot replaces its file mapping instead of creating a copy. Editors cannot view or manage mappings, enable buyer-group copies, or run automatic sync. Vendor files and all other registers use manual import; existing manual import permissions are unchanged.


## Bulk transaction deletion and vendor matching

Administrators can use **Bulk delete** in Invoice Register, Customer Summary (opening balances), Bank Reconciliation, Payment Advice, Sales & Price Returns, Debit Notes, Brand Claims, Vendor Ledger Reco, and Unallocated Transactions. Current register/customer filters limit the available records. Search, select rows (up to 5,000 per batch), then review and confirm the deletion. Repeated payment-advice IDs are distinguished by row. Deletion is atomic and revision protected, with snapshots and audit history. Linked invoices/receipts must have their linked entries removed first. OneDrive files are unchanged; deleted source records may reappear on a later import or synchronization.

Vendor Ledger Reco provides **Vendor name** and **Status** filters, which also apply to exports and totals. Administrators and editors can use **Bulk add / update GRN or vendor CN**. Paste five columns from Excel: Vendor name, source document number, matching date, matching number, matching amount. Dates accept YYYY-MM-DD or DD/MM/YYYY; amounts are plain non-negative numbers with up to two decimal places, without commas. The vendor and source document identify an existing record. Review all validated updates before saving. Matching details are replaced for the pasted documents; source fields and other documents stay unchanged. Invalid or duplicate rows block the complete batch. Up to 5,000 rows can be saved together. Both ledger tabs use the same workflow.

The common **Customer** filter above Dashboard and Invoice Register now retains its selection when rendering and combines with buyer group, brand, and register status filters.


Vendor import templates contain seven columns: the four source columns plus GRN Date/number/amount (vendor sales), or Vendor CN Date/number/amount (RTV). Map the matching columns to import all seven fields together. Matching fields are optional as a complete group: provide all three to add or replace the match, including a zero amount if applicable; leave all three blank/unmapped to retain existing matching details. Partial matching fields reject the batch. Existing four-column manual imports remain supported. Status and difference are recalculated automatically.


Debit notes support **PRN** in manual entry, editing and spreadsheet imports. Its net DN-minus-CN amount appears under a dedicated PRN reconciliation head and in invoice exports, reducing invoice pending once. Customer/dashboard deductions and brand-filtered totals include PRN. PRN debit notes do not consume bank cash; the existing CN settlement workflow applies.


Vendor Sales – Urban Purchase Reco uses an inclusive settlement range of **₹-50 to ₹50** (Vendor Sale amount minus GRN amount). Urban RTV DN – Vendor Sale return Reco retains its inclusive **₹-10 to ₹10** range. These rules apply to existing displayed rows, filters, counts, manual and bulk matching previews, imports and exports. Exact differences remain visible; settlement does not write off or change the source/matching amounts.


## Supabase usage controls

Authenticated workspace refreshes use a revision-only query when the caller already has the current revision. The full workspace is read and returned only after a change; initial loading and explicit state reads remain available. Session, role and buyer-group checks still apply, and writes keep the existing optimistic revision checks. Active tabs poll every two minutes, hidden tabs make no automatic refresh requests, and tabs idle for ten minutes pause until user interaction. Focus/visibility resume checks are throttled and overlapping automatic checks are prevented. Manual Refresh shared data remains available.

Completed sync-check history is retained for seven days; queued/processing checks are protected. The scheduled dispatcher also removes expired inactive import staging jobs and cascading chunks after their existing six-hour lifetime. Abandoned preparations older than sixteen minutes are marked failed and their temporary chunks removed, while active work is protected. Financial records, audit events, all 20 recovery snapshots, customer access and the 10 AM/2 PM IST sync schedule are preserved. Existing sync mappings are not removed as part of usage optimization.


Debit notes also support **Provision**. Its treatment matches PQV: the DN-minus-CN adjustment is included under the invoice's PQV head, customer/dashboard PQV totals, brand allocation and invoice exports, with no additional deduction or bank cash consumption. The debit-note register retains the Provision label. Manual add/edit and spreadsheet imports accept the type; imports normalize casing. The usual CN settlement workflow applies.


Debit-note Amount accepts positive and negative values for all supported debit-note types, including Provision, through manual add/edit and imports. Amounts must remain finite, non-zero, at least ₹0.01 in magnitude and within ±₹1 trillion. Invoice adjustment remains signed DN amount minus CN amount; a negative adjustment increases the invoice's pending balance and does not change allocated bank cash. The existing non-negative CN amount rule and CN-number settlement workflow continue to apply. Other registers retain their amount validation.


The invoice view labels Provision explicitly in reconciliation allocation and transaction history. Its allocation line is separated from the displayed PQV line, so amounts are not shown twice. PQV totals, reports and signed DN-minus-CN treatment remain unchanged. Invoice allocation heads whose net value rounds to zero paise are hidden, including zero-net Provision entries; positive and negative heads remain visible. The allocation section also hides Final pending when it is zero; the invoice header continues to show the pending balance. Genuine unclassified debit notes retain their Unknown label; no stored transaction types are rewritten for this display change.


## Register and date filters

Debit Note Register provides searchable multi-select Status, Type, Invoice and Customer filters. Options within a filter are ORed; different filters combine with AND, along with the buyer/customer scope and date range. Status uses the current CN settlement result. Register counts, pagination, bulk-delete choices and CSV downloads use the same filtered records. Option menus show up to 200 search matches without losing selections outside the displayed options. Clear debit-note filters resets the four selections.

Dashboard, Invoice Register, Customer Summary, Payment Advice, Bank Reconciliation, Sales & Price Returns, Debit Notes, Brand Claims, both Vendor Ledger sections, Unallocated Transactions and Reports have inclusive From/To date filters. Either end can be left open; set both to the same date for one day's records. Ranges are independent per module and per vendor section. Dates use invoice/opening date for invoice/customer views, receipt date for bank, advice date for advice, document date for debit notes/returns, received date for brand claims and source document date for vendor ledgers. Reports use the exported register's transaction date. Invoice balances always include all linked payments and adjustments, regardless of their dates: these are current balances for the selected invoice cohort, not historical closing balances. Invalid date ranges show an error and block exports. Filters work for viewers and affect downloads across all result pages; they do not change stored records, sync mappings or access restrictions.


Manual debit-note saves include the original entry opened in the form. Inside the existing workspace transaction, the server checks that entry against the latest saved DN, rechecks role/customer access, and applies only that DN to the current workspace. Unrelated saves or sync updates no longer cause a global revision conflict for this form. Changes to the same DN, deletion, or a duplicate new DN number remain conflicts; the form keeps its input for review. Status-only normalization does not cause a false conflict. Existing whole-workspace saves, imports, restore and deletion retain their global revision checks. Snapshots, validation and audit remain in the same transaction. No automatic overwrite or blind retry is used.


Editing a debit note preselects its saved customer and linked original invoice. Equivalent customer names are matched ignoring case and outer whitespace; the form keeps the existing DN customer's spelling in its dropdown option. Switching between invoices for that buyer keeps a valid customer selection. Opening the form does not replace the stored customer code or change the saved invoice. Choosing a different buyer still clears the invoice to enforce same-customer linkage.

Payment advice accepts non-zero positive or negative amounts, including bulk imports. Negative Payment reverses cash allocation, increases bank pending to match and increases invoice pending. Negative deductions reverse their respective invoice heads without using bank cash. Fully matched receipts remain selectable in the advice form for reversals. Net Payment allocations may not increase an existing bank over-allocation. Same-customer and invoice checks remain in effect.

The invoice ±₹50 automatic round-off applies immediately to all existing and new invoices, including opening receivables, when loaded. No re-import or ledger rewrite is required. Exact source amounts and manual round-off entries are retained; reports, dashboard totals and settled filters recalculate from the same invoice balance.
