# Prompt: Build "Dirham" — Personal Finance Web App

## WHAT TO BUILD

A full-stack personal finance web application called **Dirham**. It is a Progressive Web App (PWA) for a single user to track bank balances, EMIs, monthly budget, properties, lending, and borrowing — across **two currencies: AED (UAE Dirham) and INR (Indian Rupee)**.

Design the UI/UX yourself based on the reference image attached. Make it modern, clean, and responsive — fully functional on both a desktop browser (MacBook) and as an installed PWA on iPhone.

---

## TECH STACK

- **React 18** with Vite
- **Tailwind CSS** (latest)
- **React Router v6** (client-side routing, no page reloads)
- **Firebase v10** — Auth, Firestore, Storage, Cloud Messaging
- **TanStack Query v5** (React Query) — server state management, 60s background refetch
- **Radix UI** — accessible Dialog, ScrollArea, DropdownMenu primitives
- **Lucide React** — icons
- **clsx + tailwind-merge** — safe class composition via a `cn()` utility
- **Vite PWA Plugin** with Workbox — offline support, installable PWA
- **date-fns** — date formatting

---

## FIREBASE SETUP

Use environment variables. Never hardcode credentials.

```js
// src/services/firebase.js
import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'
import { getMessaging, isSupported } from 'firebase/messaging'

const firebaseConfig = {
  apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId:             import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId:     import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
}

export const app       = initializeApp(firebaseConfig)
export const auth      = getAuth(app)
export const db        = getFirestore(app)
export const storage   = getStorage(app)

export let messaging = null
export const getMessagingInstance = async () => {
  if (messaging) return messaging
  const supported = await isSupported()
  if (supported) { messaging = getMessaging(app) }
  return messaging
}
```

**Authentication**: Google Sign-In only (`signInWithPopup` + `GoogleAuthProvider`). Redirect unauthenticated users to `/login`.

---

## FIRESTORE DATA SCHEMA

All collections are at the root level (single-user app — no per-user namespacing needed).

### `config/settings` — document
```json
{
  "preferredName": "Fasil",
  "defaultCurrency": "AED",
  "emiWarningDays": 90,
  "emiDueWarningDays": 5,
  "chequeWarningDays": 7,
  "ownedContractWarningDays": 60,
  "rentedContractWarningDays": 60,
  "lendingWarningDays": 7,
  "calendarSyncEnabled": false
}
```

### `config/push` — document
```json
{ "token": "FCM_TOKEN_STRING", "updatedAt": "ISO_DATE_STRING" }
```

### `config/budget_template` — document
```json
{
  "items": [
    { "id": "uuid", "category": "Rent", "planned": 5000, "type": "expense", "currency": "AED" }
  ]
}
```

### `budgets/{YYYY-MM}` — one document per calendar month
```json
{
  "items": [
    {
      "id": "uuid",
      "category": "Rent",
      "planned": 5000,
      "actual": 5000,
      "type": "expense",
      "currency": "AED",
      "linkedAccountId": "bank_account_id_or_null",
      "paidDate": "2026-06-01"
    }
  ]
}
```

### `bank_accounts/{id}`
```json
{
  "bankName": "Emirates NBD",
  "accountType": "current",
  "balance": 12450.00,
  "currency": "AED",
  "createdAt": "Firestore Timestamp"
}
```

### `bank_balance_history/{id}`
```json
{
  "accountId": "bank_account_id",
  "delta": -500,
  "reason": "Rent payment",
  "sourceType": "budget",
  "sourceId": "budget_item_id",
  "date": "2026-06-15T10:00:00Z"
}
```

### `transfers/{id}`
```json
{
  "fromAccountId": "id",
  "toAccountId": "id",
  "amount": 1000,
  "currency": "AED",
  "date": "2026-06-15",
  "note": "Top-up savings",
  "createdAt": "Timestamp"
}
```

### `emi_tracker/{id}`
```json
{
  "purpose": "Car Loan",
  "lender": "ADCB Bank",
  "monthlyAmount": 1200,
  "startDate": "2024-01-15",
  "endDate": "2028-01-15",
  "status": "active",
  "currency": "AED",
  "linkedAccountId": "bank_account_id_or_null",
  "createdAt": "Timestamp"
}
```
`status`: `"active"` | `"closed"`

### `property_owned/{id}`
```json
{
  "buildingName": "Marina Residence",
  "unitNumber": "1204",
  "type": "apartment",
  "tenantName": "Ahmed Al-Rashid",
  "contractStartDate": "2025-01-01",
  "contractEndDate": "2026-01-01",
  "monthlyRent": 4500,
  "currency": "AED",
  "createdAt": "Timestamp"
}
```

### `property_owned/{id}/cheques/{chequeId}`
```json
{
  "chequeNumber": "001234",
  "amount": 4500,
  "dueDate": "2026-06-01",
  "status": "pending",
  "bankName": "Dubai Islamic Bank"
}
```
`status`: `"pending"` | `"cleared"` | `"bounced"`

### `property_owned/{id}/maintenance_fees/{feeId}`
```json
{ "year": 2025, "amount": 2200, "paidDate": "2025-03-10", "currency": "AED" }
```

### `property_owned/{id}/tenant_history/{historyId}`
```json
{
  "tenantName": "Previous Tenant",
  "contractStartDate": "2023-01-01",
  "contractEndDate": "2024-12-31",
  "monthlyRent": 4000,
  "archivedAt": "Timestamp"
}
```

### `property_rented/{id}`
```json
{
  "buildingName": "JLT Tower B",
  "unitNumber": "802",
  "landlordName": "Property Holdings LLC",
  "contractStartDate": "2025-06-01",
  "contractEndDate": "2026-05-31",
  "monthlyRent": 3800,
  "currency": "AED",
  "createdAt": "Timestamp"
}
```

### `property_rented/{id}/cheques/{chequeId}`
```json
{
  "chequeNumber": "008721",
  "amount": 3800,
  "dueDate": "2026-06-01",
  "status": "pending",
  "bankName": "Emirates NBD"
}
```

### `lending/{id}`
```json
{
  "borrowerName": "Ravi Kumar",
  "principalAmount": 5000,
  "balanceRemaining": 3000,
  "currency": "AED",
  "lentDate": "2025-12-01",
  "agreedDueDate": "2026-07-01",
  "status": "active",
  "note": "Personal loan",
  "createdAt": "Timestamp"
}
```
`status`: `"active"` | `"settled"`

### `lending/{id}/repayments/{id}`
```json
{ "amount": 1000, "date": "2026-03-15", "note": "Partial payment", "createdAt": "Timestamp" }
```

### `borrowing/{id}`
```json
{
  "lenderName": "Ahmed",
  "principalAmount": 2000,
  "balanceRemaining": 2000,
  "currency": "AED",
  "borrowedDate": "2026-01-10",
  "agreedDueDate": "2026-08-01",
  "status": "active",
  "note": "",
  "createdAt": "Timestamp"
}
```

### `borrowing/{id}/repayments/{id}`
```json
{ "amount": 500, "date": "2026-04-01", "note": "", "createdAt": "Timestamp" }
```

---

## CURRENCIES

Support exactly two currencies. They are fully separate — never sum or mix across them.

```js
export const CURRENCIES = [
  { code: 'AED', label: 'AED', locale: 'en-AE', symbol: 'AED', flag: '🇦🇪' },
  { code: 'INR', label: 'INR', locale: 'en-IN', symbol: '₹',   flag: '🇮🇳' },
]
export const DEFAULT_CURRENCY = 'AED'
```

A **global currency switcher** (segmented toggle) in the app header lets the user switch between AED and INR. All data, totals, and lists filter to only the active currency. Store `activeCurrency` in React context (`AppContext`). Persist the user's last choice to `localStorage`.

Currency formatter:
```js
export function formatCurrency(amount, currencyCode = 'AED') {
  const meta = CURRENCIES.find(c => c.code === currencyCode) || CURRENCIES[0]
  return new Intl.NumberFormat(meta.locale, {
    style: 'currency',
    currency: currencyCode,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount || 0)
}
```

---

## APP ROUTES

```
/login        → Auth page (Google Sign-In)
/             → Dashboard
/budget       → Budget tracker
/trackers     → Trackers (tabbed: bank | emi | borrowing | lending)
/properties   → Properties (tabbed: owned | rented)
/settings     → Settings
```

Unauthenticated users are redirected to `/login` from all protected routes.

---

## PAGE SPECIFICATIONS

---

### AUTH PAGE (`/login`)

- Full-page centered layout
- App name "Dirham" + logo/icon
- "Sign in with Google" button
- After successful sign-in, redirect to `/`

---

### DASHBOARD (`/`)

The home screen. Shows a high-level overview of the user's financial position.

#### Greeting Header
- Personalized greeting: "Good morning / afternoon / evening, {preferredName}"
- Current month label (e.g., "June 2026")
- Notification bell icon with a red badge showing the count of active alerts
- Currency switcher (AED / INR)
- "Ask AI" button that opens the AI chat

#### 4 Summary Metric Cards

Display in a responsive grid (2 columns on mobile, 4 on desktop). Each card taps/clicks to navigate to the relevant detail page.

1. **Bank Balance** — sum of all active bank account balances for the active currency. Sub-label: "{n} accounts". Navigates to `/trackers` (bank tab).

2. **Monthly EMI** — sum of monthly amounts for all active (non-closed) EMIs in the active currency. Sub-label: "{n} active EMIs". The primary number should NOT be styled in red — use a neutral/dark color. The icon or a small indicator may use a warning color. Navigates to `/trackers` (emi tab).

3. **Budget Spent** — sum of `actual` values for expense-type budget items this month, in the active currency. Sub-label: "of {planned total} planned". Navigates to `/budget`.

4. **Dynamic card** (smart):
   - If there is any outstanding lending balance: show "Lent Out" with the total outstanding balance. Sub-label: "outstanding balance". Navigates to `/trackers` (lending tab).
   - Otherwise: show "Net This Month" = total income actual − total expense actual. Sub-label: "income over expenses" (positive) or "expenses over income" (negative). Navigates to `/budget`.

#### Quick Actions

A row of shortcut buttons for high-frequency actions. Display as a horizontal scrollable row on mobile, and a grid on desktop. Each button has an icon and a label below it. Actions:
- Add Transaction → `/budget`
- Track EMI → `/trackers` (emi tab)
- Bank Accounts → `/trackers` (bank tab)
- Properties → `/properties`
- Ask AI → opens AI chat modal

#### Due Soon

A card listing upcoming financial obligations, sorted by closest due date. Shows up to 4 items.

**Smart aggregation**: If 2 or more items share the same due date within 1 day (today or tomorrow), show a prominent callout banner at the top of this section — e.g., *"3 EMIs due today"* or *"2 EMIs & 1 cheque due tomorrow"* — instead of letting each row repeat the same date.

Each item row shows:
- Type icon (EMI / cheque / contract / repayment)
- Title and description
- Due date indicator — show "Today", "Tomorrow", or "In N days" rather than a raw date. Urgency coloring: today = high urgency color, tomorrow = medium urgency color.
- Tapping navigates to the relevant page

"View all" link opens the full Notifications Panel.

If no alerts: show an empty state ("Nothing due soon").

#### Bank Accounts

A card listing all bank accounts in the active currency, each showing the bank name, account type, and balance. Show total at the bottom. Only show this card if accounts exist.

#### AI Chat

A chat modal/panel where the user can ask questions about their finances. Call an AI API (Gemini or similar). Pass relevant context (balances, EMIs, budget totals) to the AI as system context.

#### Notifications Panel

A full-screen (mobile) or slide-in drawer (desktop) showing ALL alerts, grouped by urgency. Each alert is tappable to navigate to its detail page.

---

### BUDGET (`/budget`)

Monthly income and expense tracker.

#### Month Navigation
Navigate backward and forward through months using arrow buttons. The current month is the default. Month key format: `YYYY-MM`. Load `budgets/{YYYY-MM}` from Firestore.

#### Summary
At the top, show three numbers: **Total Income** (actual), **Total Expenses** (actual), **Net** (income − expenses). Show a progress indicator for actual vs planned expenses.

#### Item Lists
Two sections: INCOME and EXPENSES. Each item shows:
- Category name
- Planned amount
- Actual amount (editable — tap to update)
- Visual indicator if actual exceeds planned (over-budget)

Tapping an item opens an edit modal where the user can update the actual amount and optionally mark a linked bank account (which will debit/credit that account when the actual is saved).

When saving an actual amount with a linked bank account:
- Update `balance` on the bank account document using Firestore `increment(delta)`
- Log to `bank_balance_history`

#### Actions
- **Add Item** button → modal with: category name, type (income/expense toggle), planned amount, currency, optional linked bank account
- **Apply Template** → loads category structure from `config/budget_template`, pre-fills planned amounts, clears actuals
- **Save as Template** → saves current category structure to `config/budget_template` for reuse next month
- **Delete item** (per row)

---

### TRACKERS (`/trackers`)

A tabbed page with four sections. Remember and restore the active tab.

---

#### Tab: Bank Balances

**Summary**: Total balance across all accounts in the active currency.

**Account cards** — each shows:
- Bank name + account type
- Current balance (prominent, large)
- "Update Balance" — opens a modal to set a new balance; the difference is logged to `bank_balance_history`
- Balance history — the last several logged balance changes shown as a mini chart or list
- Edit account details
- Delete account

**Transfers section** — transfer money between two accounts of the same currency:
- From account / To account / Amount / Date / Note
- Creates a `transfers` document and calls `adjustAccountBalance` on both accounts (debit from, credit to)

**Add Account** button → modal: bank name, account type (current / savings / credit), initial balance, currency.

---

#### Tab: EMI Tracker

**Summary**: Total monthly EMI commitment in the active currency (active EMIs only).

**EMI cards** — each shows:
- Purpose and lender name
- Monthly amount (prominent)
- Start date and end date
- Progress: months elapsed out of total months, shown as a progress bar
- Status badge: active / closed
- Next payment due date — how many days until the next monthly due date. Urgent coloring when within 5 days.
- "Close EMI" action → sets `status: 'closed'`
- Edit and delete actions

**Add EMI** button → modal: purpose, lender, monthly amount, start date, end date, currency, optional linked bank account.

---

#### Tab: Borrowing

Money you owe to others.

**Summary**: Total outstanding balance across all active borrowings in the active currency.

**Borrowing cards** — each shows:
- Lender name
- Original amount borrowed + current outstanding balance
- Due date with urgency indicator (overdue / due soon)
- Status: active / settled
- Repayment history (expandable list of past repayments)
- "Record Repayment" → modal with amount, date, note → updates `balanceRemaining` and adds to `repayments` subcollection. If balance reaches 0, prompt to mark as settled.
- Edit and delete

**Add Borrowing** button → modal: lender name, amount, borrowed date, agreed due date, currency, note.

---

#### Tab: Lending

Money others owe you.

**Summary**: Total outstanding balance lent out in the active currency.

**Lending cards** — each shows:
- Borrower name
- Amount lent + balance remaining (this is money coming back to you — style positively)
- Due date with urgency indicator
- Status: active / settled
- Repayment history
- "Record Repayment" → updates `balanceRemaining`, adds to subcollection. Prompt to mark settled at zero.
- Edit and delete

**Add Lending** button → modal: borrower name, amount, date lent, agreed due date, currency, note.

---

### PROPERTIES (`/properties`)

A tabbed page: Owned | Rented.

---

#### Tab: Owned Properties

Properties you own (may be renting out to tenants).

**Property cards** — each shows:
- Building name + unit number + property type
- Tenant name (if occupied) + contract period
- Monthly rent amount
- Days until contract expiry (warning if within 60 days)

**Expandable sections per property**:

1. **Cheques** — post-dated rent cheques from the tenant:
   - List of cheques with: cheque number, amount, due date, bank name, status (pending / cleared / bounced)
   - "Mark Cleared" and "Mark Bounced" actions
   - Add cheque → modal: cheque number, amount, due date, bank name
   - Pending cheques due within 7 days → appear in the alerts system (positive tone — rent coming in)

2. **Maintenance Fees** — annual service/maintenance charges:
   - List by year: amount, paid date
   - Add / edit / delete

3. **Tenant History** — past tenants:
   - List: tenant name, contract period, monthly rent
   - When a current tenant's contract ends, optionally archive them here

**Add Owned Property** → modal: building name, unit number, property type, tenant name, contract start/end dates, monthly rent, currency.

---

#### Tab: Rented Properties

Properties you are renting from a landlord.

**Property cards** — each shows:
- Building name + unit number
- Landlord name
- Contract period + days until expiry (warning if within 60 days)
- Monthly rent

**Cheques section** (per property) — post-dated cheques you have issued to the landlord:
- List: cheque number, amount, due date, bank name, status
- "Mark Cleared" action (when the landlord has deposited it)
- Cheques due within 7 days → appear in alerts (negative tone — a payment you owe)
- Add cheque → modal

**Add Rented Property** → modal: building name, unit number, landlord name, contract start/end dates, monthly rent, currency.

---

### SETTINGS (`/settings`)

Organized into cards/sections:

#### Profile
- Preferred display name (used in dashboard greeting). Editable text field.
- Google account photo and email (read-only, from Firebase Auth).

#### Alerts & Thresholds
Numeric inputs to configure how many days before each event type an alert is triggered:
- EMI ending soon (default: 90 days)
- EMI payment due (default: 5 days before monthly due date)
- Cheque due (default: 7 days)
- Owned property contract expiry (default: 60 days)
- Rented property contract expiry (default: 60 days)
- Lending repayment due (default: 7 days)

Save → writes to `config/settings`.

#### Push Notifications
- Toggle to enable browser push notifications
- On enable: request FCM permission → if granted, save token to `config/push`
- Shows current status (enabled / blocked / not set up)

#### Google Calendar Sync
- Toggle on/off
- When enabled, sync upcoming cheque due dates and EMI payment dates to the user's Google Calendar using the Google Calendar API (requires additional OAuth scope: `https://www.googleapis.com/auth/calendar.events`)

#### Account
- Sign out button

---

## ALERT SYSTEM

Compute all alerts entirely client-side from live Firestore data. No Cloud Functions required.

### Alert types and their sources

| Type | Source | Triggered when |
|------|--------|----------------|
| `emi` | `emi_tracker` — active EMIs | End date is within `emiWarningDays` days |
| `emi_due` | `emi_tracker` — active EMIs | Next monthly payment is within `emiDueWarningDays` days |
| `cheque` | `property_owned/*/cheques` — pending cheques | Due date within `chequeWarningDays` days (tone: positive — rent in) |
| `cheque` | `property_rented/*/cheques` — pending cheques | Due date within `chequeWarningDays` days (tone: negative — payment owed) |
| `contract` | `property_owned` | `contractEndDate` within `ownedContractWarningDays` days |
| `contract` | `property_rented` | `contractEndDate` within `rentedContractWarningDays` days |
| `lending` | `lending` — active records | `agreedDueDate` within `lendingWarningDays` days (tone: positive — money coming back) |

### Alert object shape
```js
{
  id: 'unique-string',
  type: 'emi' | 'emi_due' | 'cheque' | 'contract' | 'lending',
  title: 'Car Loan EMI due in 2 days',
  description: 'AED 1,200 — ADCB Bank',
  severity: 'high' | 'medium' | 'low',
  tone: 'positive' | undefined,
  dueDate: 'YYYY-MM-DD',
}
```

### Severity rules
- `high`: due within 1 day
- `medium`: due within 7 days
- `low`: due within 30+ days

### EMI due date calculation
The monthly payment due day is derived from the `startDate` field (day-of-month). Each month, find the next occurrence of that day that hasn't passed yet. If the EMI's `endDate` has passed, skip it — no more payments due.

### `useAlerts()` hook
Aggregates all alert types from all live data hooks. Returns `{ alerts: Alert[], count: number }`. Feed into:
- Dashboard "Due Soon" card (first 4, sorted by closest date)
- Notification bell badge (total count)
- Notifications Panel (all alerts, grouped by severity)

---

## REAL-TIME DATA

Use Firestore `onSnapshot` listeners for data that changes frequently or needs to feel live:
- `bank_accounts` — real-time
- `emi_tracker` — real-time
- `borrowing` — real-time
- `lending` — real-time

Use one-time `getDoc` / `getDocs` for:
- `budgets/{YYYY-MM}` — loaded when the user changes the month
- `config/settings` — loaded on app start
- Properties — loaded when the Properties page opens

Always unsubscribe from `onSnapshot` listeners in the `useEffect` cleanup function.

---

## KEY FUNCTIONAL BEHAVIOURS

1. **Auto-refresh**: Re-fetch React Query data every 60 seconds. Also refetch when the browser tab becomes visible again (`document.addEventListener('visibilitychange', ...)`).

2. **PWA update prompt**: When a new service worker is waiting, show a non-intrusive banner: "Update available — tap to refresh." On tap: `registration.waiting.postMessage({ type: 'SKIP_WAITING' })`, then `window.location.reload()`.

3. **Toast notifications**: Show success/error toasts after every mutation (e.g., "EMI added", "Balance updated", "Payment recorded", "Error saving — try again").

4. **Empty states**: Every list must have a designed empty state (icon + title + description) when there is no data.

5. **Loading states**: Show skeleton placeholder elements while data is loading. Never show a blank page.

6. **iOS PWA**: Set the following meta tags in `index.html`:
   ```html
   <meta name="apple-mobile-web-app-capable" content="yes" />
   <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
   <meta name="apple-mobile-web-app-title" content="Dirham" />
   <meta name="theme-color" content="#0062FF" />
   ```
   Use `env(safe-area-inset-bottom)` for bottom padding on iPhone (home indicator area).

7. **No iOS input zoom**: Set `font-size: 16px` on all `input`, `select`, and `textarea` elements to prevent iOS Safari from zooming in when focused.

8. **Overscroll**: Set `overscroll-behavior-y: none` on `body` to prevent unwanted bounce-scroll on iOS.

---

## BANK LOGO / AVATAR COMPONENT

Display a branded avatar for each bank. Map known bank names to a background color and short abbreviation. Fall back to the first 2–3 characters of the bank name on a neutral background for unknown banks.

Known banks to support:
- Emirates NBD, ADCB, FAB (First Abu Dhabi Bank), Mashreq, DIB (Dubai Islamic Bank)
- SBI (State Bank of India), HDFC, ICICI, Axis Bank, Kotak Mahindra Bank

---

## FILE STRUCTURE

```
src/
├── components/
│   ├── layout/
│   │   ├── Layout.jsx
│   │   ├── Sidebar.jsx          (desktop navigation)
│   │   ├── BottomNav.jsx        (mobile tab bar)
│   │   └── Header.jsx
│   ├── ui/
│   │   ├── Card.jsx
│   │   ├── Button.jsx
│   │   ├── Modal.jsx
│   │   ├── Input.jsx
│   │   ├── Badge.jsx
│   │   └── ProgressBar.jsx
│   └── shared/
│       ├── BankLogo.jsx
│       ├── CurrencySwitcher.jsx
│       ├── EmptyState.jsx
│       └── LoadingSpinner.jsx
├── context/
│   ├── AuthContext.jsx
│   └── AppContext.jsx
├── hooks/
│   ├── useAlerts.js
│   ├── useBankAccounts.js
│   ├── useBorrowing.js
│   ├── useBudget.js
│   ├── useEMI.js
│   ├── useLending.js
│   ├── useProperties.js
│   └── useSettings.js
├── pages/
│   ├── Auth/index.jsx
│   ├── Dashboard/
│   │   ├── index.jsx
│   │   ├── DueSoon.jsx
│   │   ├── NotificationsPanel.jsx
│   │   └── AIChat.jsx
│   ├── Budget/index.jsx
│   ├── Trackers/
│   │   ├── index.jsx
│   │   ├── BankBalances/index.jsx
│   │   ├── EMI/index.jsx
│   │   ├── Borrowing/index.jsx
│   │   └── Lending/index.jsx
│   ├── Properties/
│   │   ├── index.jsx
│   │   ├── Owned/index.jsx
│   │   └── Rented/index.jsx
│   └── Settings/index.jsx
├── services/
│   ├── firebase.js
│   └── firestore.js
└── utils/
    ├── cn.js
    ├── currencies.js
    ├── currencyFormatter.js
    ├── dateHelpers.js
    ├── alertCalculators.js
    └── bankBrand.js
```

---

## ENVIRONMENT VARIABLES

```env
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_MEASUREMENT_ID=
VITE_FIREBASE_VAPID_KEY=
VITE_GEMINI_API_KEY=
```

**This is an existing Firebase project with existing data. Do not create a new Firebase project. Just wire up the credentials above and connect to the existing collections.**

---

## CHECKLIST

- [ ] Google Sign-In auth, protected routes, auth context
- [ ] App context: activeCurrency (AED/INR), settings
- [ ] Firestore service layer: all CRUD functions + real-time listeners
- [ ] Currency switcher in app header — filters all data globally
- [ ] Dashboard: greeting, 4 summary cards, quick action buttons, Due Soon (with smart aggregation callout), bank accounts panel, notification bell with badge
- [ ] Due Soon: smart callout when 2+ items share the same tight deadline; "Today" / "Tomorrow" labels with urgency colors
- [ ] Notifications panel: all alerts grouped by severity
- [ ] AI chat modal/panel
- [ ] Budget: monthly view with month navigation, income/expense items, planned vs actual, template system, bank account linking
- [ ] Trackers → Bank Balances: account list, balance update, history, transfers between accounts
- [ ] Trackers → EMI: list with progress bars, next due date, close/edit/delete
- [ ] Trackers → Borrowing: list, repayment recording, balance tracking
- [ ] Trackers → Lending: list, repayment recording, balance tracking
- [ ] Properties → Owned: property cards, cheques (with mark cleared/bounced), maintenance fees, tenant history
- [ ] Properties → Rented: property cards, cheques, contract expiry warnings
- [ ] Alert system: all 6 alert types computed client-side from live data
- [ ] Settings: preferred name, alert thresholds, push notifications, calendar sync toggle, sign out
- [ ] PWA: manifest, service worker, installable, iOS meta tags, safe-area insets
- [ ] Toast notifications for all mutations
- [ ] Loading skeletons and empty states throughout
- [ ] Fully responsive: desktop sidebar layout + mobile bottom tab bar layout
- [ ] No iOS input zoom, no overscroll bounce
