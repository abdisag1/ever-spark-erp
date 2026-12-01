# Google Sheet transaction ledger

When a payment request is marked **Paid**, the app appends one row to a Google
Sheet in the company Shared Drive. This is the interim journal/ledger export —
the database stays the system of record; the sheet is a readable, filterable
mirror for finance.

- **When:** on the `pay` action (actual settlement).
- **Where:** a single master **Transactions** tab (filter/pivot by Project,
  Cost Center or Account for per-project or chart-of-accounts views).
- **Safety:** the append is idempotent (guarded by `payment_requests.external_journal_ref`),
  best-effort and **never blocks a payment**. If the Google env vars below are
  not set, the whole feature is a silent no-op.

## Columns written

`Paid At · Reference · Vendor · Purpose · Project · Cost Center · Account Code ·
Account Name · Amount · Currency · Method · Requires Check · BPV # · Bank Advice ·
Requested By · Approved By · Paid By · Source · Request ID`

The header row is created automatically on the first write.

## One-time setup

### 1. Create a Google Cloud service account
1. In the [Google Cloud console](https://console.cloud.google.com/), create (or pick) a project.
2. Enable the **Google Sheets API**.
3. **IAM & Admin → Service Accounts → Create service account** (e.g. `erp-ledger`).
4. On the service account, **Keys → Add key → JSON**, and download it. You'll use
   `client_email` and `private_key` from that file.

### 2. Create the ledger spreadsheet
1. In the Shared Drive, open **`01 – FINANCIAL MANAGEMENT / 01.4 – Accounts Payable`**
   (or wherever you prefer) and create a Google Sheet, e.g. **`Ever Spark – Transactions Ledger`**.
2. Copy its ID from the URL: `https://docs.google.com/spreadsheets/d/`**`<SPREADSHEET_ID>`**`/edit`.

### 3. Give the service account access
Because this is a **Shared Drive**, add the service account as a member:
- Shared Drive → **Manage members** → add the service account's `client_email`
  as **Content manager**.
- (Or share just the spreadsheet with that email as **Editor**.)

### 4. Set environment variables

| Variable | Value |
| --- | --- |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | the service account's `client_email` |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | the `private_key` from the JSON key (keep the `\n` escapes, or paste the real newlines inside quotes) |
| `FINANCE_LEDGER_SPREADSHEET_ID` | the spreadsheet ID from step 2 |

All three must be present for the integration to activate.

> **Networking:** the deployment must allow outbound HTTPS to
> `oauth2.googleapis.com` and `sheets.googleapis.com`.

## Chart of accounts sync

The chart of accounts is also mirrored to a **Chart of Accounts** tab (Code,
Account Name, Class). It's a full replace on each sync, so edits and removals
stay in step.

- **Automatically** whenever a new account is added via the app.
- **Manually** with the **Sync CoA** button on the Finance page (finance/admin),
  which calls `POST /api/finance/chart-of-accounts/sync`. Use this once after
  setup to push the seeded accounts.

By default it writes to the same ledger spreadsheet. To keep it as its own file
(e.g. in **`01 – Financial Management / 01.1 – Chart of Accounts & Policies`**),
create a sheet there, share it with the service account, and set
`FINANCE_COA_SPREADSHEET_ID` to its id.

| Variable | Value |
| --- | --- |
| `FINANCE_COA_SPREADSHEET_ID` | *(optional)* separate spreadsheet id for the chart of accounts; defaults to `FINANCE_LEDGER_SPREADSHEET_ID` |

## Budget vs actuals

A **Budget vs Actuals** tab reports each project's `budget` against spend:
`Project · Budget · Paid (Actual) · Committed (approved, unpaid) · Remaining ·
% Spent · # Payments · Last Payment`. Full replace, recomputed from the database.

- **Automatically** refreshed whenever a payment is marked paid.
- **Manually** via the **Sync to Drive** button on the Finance page, which also
  pushes the chart of accounts.

By default it writes to the ledger spreadsheet. To keep it separate (e.g. in
**`02 – BUDGETING & REPORTING`**), create a sheet there, share it with the
service account, and set `FINANCE_BUDGET_SPREADSHEET_ID`.

| Variable | Value |
| --- | --- |
| `FINANCE_BUDGET_SPREADSHEET_ID` | *(optional)* separate spreadsheet id for budget vs actuals; defaults to `FINANCE_LEDGER_SPREADSHEET_ID` |

> Project budgets are set on the project's `budget` column (added by the finance
> migration). Projects with no budget still appear once they have spend.

## Backfill / re-run notes
- A request is written once; `external_journal_ref` records the sheet range and
  blocks duplicates. To re-export a row, clear its `external_journal_ref` and
  re-run the pay step (or add a small backfill script if needed).
- Need a real `.xlsx`? Open the Sheet → **File → Download → Microsoft Excel**, or
  we can add a scheduled snapshot export.
