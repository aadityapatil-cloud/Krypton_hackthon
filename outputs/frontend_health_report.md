# Frontend Health Report — PrivacyShield AI (`frontend/Krpton`)

**Audit Date:** 2026-12-13  
**Frontend Root:** `frontend/Krpton` (Next.js `16.5.1`, React `19.3.1`, Turbopack)  
**Test Mode:** Read-only audit using isolated runtime `cwd` copy of `data/db.json` (repo `data/db.json` verified unchanged via SHA-256).

---

## 1. Build & Unit Test Verification

| Check | Command | Result | Status | Notes |
|---|---|---|---|---|
| Frontend unit tests | `npm test` (`node --test`) | 24/24 passed (6016.79 ms) | **PASS** | Covers extraction (`DOCX`, `PDF`, `TXT`, `CSV`, `JSON`, `XML`), placeholder replacement, name detection, and export client logic. |
| Production build (sandboxed) | `npm run build` (`BypassSandbox: false`) | Failed (os error 5) | **FAIL** (Env) | Windows sandbox blocked Turbopack NTFS junction creation in `.next/node_modules/pdf-parse-*` (`Access is denied`). |
| Production build (unsandboxed) | `npm run build` (`BypassSandbox: true`) | Compiled in 2.6s, 12/12 static pages generated | **PASS** | Clean exit 0; routes built for static + dynamic SSR/API handlers. |

---

## 2. Page & Route Availability (`next start` Production Server)

| Component / Route | Path | HTTP Status | Latency (ms) | Status | Notes |
|---|---|---|---|---|---|
| Homepage | `/` | 200 | 53.47 | **PASS** | Landing page, animated live preview, 3D pipeline (`Pipeline3D.js`). Contains placeholder footer text `[Team Name] · [College] · [Members]`. |
| Chat | `/chat` | 200 | 325.94 | **PASS** | Supports text + DOCX/PDF/TXT/CSV/JSON/XML upload via `/api/scan`, redacted preview, and `ExportControls`. |
| Documents | `/documents` | 200 | 50.65 | **PASS** | Risk table, filters, `Monitor.js` breakdown, document preview, approval PATCH, and `ExportControls`. |
| Dashboard (Overview) | `/overview` | 200 | 48.31 | **PASS** | Fetches `/api/overview`; displays totals, type bar chart, risk donut, and activity table. |
| Sources | `/sources` | 200 | 50.04 | **PASS** | Supports TXT/CSV upload or text scan, redaction policy selector (`PUT /api/settings`), demo sample controls, and source table. **Not linked in `Navbar.js`**. |
| Settings | `/settings` | 404 | 50.87 | **FAIL** | Dedicated `/settings` page does not exist. Only `/api/settings` (`GET`/`PUT`) exists, wired into `/sources`. |
| Compliance & DSAR | `/compliance` | 200 | 49.64 | **PASS** | Fetches `/api/compliance`; supports DSAR lookup/erasure (`POST /api/dsar`). |
| History | `/history` | 200 | 52.75 | **PASS** | Fetches `/api/history` (`valid: true`, 73 events in sample DB); CSV export uses `/api/report` (local), not backend `/api/export`. |
| Judges Demo / About / Login | `/judges-demo`, `/about`, `/login` | 200 | 52.67 / 52.35 / 61.88 | **PASS** | All render cleanly; `/about` also contains `[Team Name] · [College] · [Members]` placeholder text. |

---

## 3. Frontend API & Proxy Integration Audit

| Endpoint / Feature | Target | HTTP Status | Latency (ms) | Status | Notes |
|---|---|---|---|---|---|
| `GET /api/overview` | Local `db.json` | 200 | 63.49 | **PASS** | Returns `sample`, `totals`, `byType`, `byRisk`, `activity`. |
| `GET /documents/insights` | Local `db.json` | 200 | 24.24 | **PASS** | Returns privacy-safe document risk summaries. |
| `GET /api/settings` | Local `db.json` | 200 | 19.78 | **PASS** | Returns `mode`, `sources`, `sample`. |
| `GET /api/compliance` | Local `db.json` | 200 | 18.04 | **PASS** | Returns `sample`, `chain`, `obligations`. |
| `GET /api/history` | Local `db.json` | 200 | 20.44 | **PASS** | Returns hash-chain verified audit events (`valid: true`). |
| `GET /api/export` | Local `db.json` | 200 | 27.26 | **PASS** | Reads `db.exports` (NOT backend `/api/export/history`). |
| `POST /api/scan` (JSON + Multipart) | Proxies `POST ${FASTAPI_URL}/api/detect` + JS `detect()` | 200 | 40.52–1569.26 | **PASS** | Falls back silently to JS-only rules (`catch { return []; }`) if FastAPI is unreachable. |
| `POST /api/extract` | Proxies `POST ${FASTAPI_URL}/api/extract` | 200 | 53.31 | **PASS** | Works when FastAPI runs on system Python (`pypdf` present). Note `/chat` does extraction locally via `lib/extractDocument.js` instead of calling `/api/extract`. |
| `POST /api/export` | Proxies `POST ${FASTAPI_URL}/api/export` | 200 | 50.54–322.11 | **PASS** | Tested all 6 formats (`txt`, `pdf`, `docx`, `json`, `csv`, `xml`) via `documentId`. Logs to both `db.json` and backend `export_history.json`. |
| `GET`/`PATCH /api/documents/[id]` | Local `db.json` | 200 | — | **PASS** | Verified review preview fetch and human approval `PATCH` (`{"ok": true}`). |
| `PUT /api/settings` | Local `db.json` | 200 | — | **PASS** | Backend route accepts `token`, `mask`, and `replace`, though `/sources` UI `<select>` only exposes `replace` and `token`. |
| `POST /api/dsar` & `POST /api/report` | Local `db.json` | 200 | — | **PASS** | DSAR find (`erased: false`) & erase (`erased: true`) and CSV report download (`5888` bytes) all verified. |
| `ExportControls` UI | `app/components/ExportControls.js` | N/A | N/A | **PASS** | Supports 7 dropdown options (`original`, `txt`, `pdf`, `docx`, `json`, `csv`, `xml`), duplicate-click guard, and remaining-PII confirmation warning. |

---

## 4. Frontend Findings & Integration Mismatches

1. **No `/settings` route (`404`):** `app/settings/page.js` does not exist. Policy controls live on `/sources`, which is not listed in `Navbar.js`.
2. **Redaction mode UI limitation:** `/sources` redaction dropdown only offers `replace` and `token` (both displaying `[PERSON_NAME], [EMAIL]`), while backend supports `placeholder`, `mask`, and `remove`.
3. **Unused component:** `app/components/Sidebar.js` is dead code left over from an older layout and maps `/` to `Overview` (whereas `/` is now the Landing Page).
4. **Placeholder naming divergence:** Frontend `replaceWithPlaceholders` emits `[PERSON_NAME]`, `[PHONE]`, `[ADDRESS]`, `[URL]`, whereas backend `redact_text` emits `[NAME_STUDENT]`, `[PHONE_NUM]`, `[STREET_ADDRESS]`, `[URL_PERSONAL]`.
5. **Dual export histories:** `GET /api/export` reads `frontend/Krpton/data/db.json`, whereas FastAPI `GET /api/export/history` reads `backend/outputs/export_history.json`.
6. **Silent backend failure fallback:** `lib/pipeline.js` `modelFindings()` catches all fetch/timeout errors and returns `[]`, so if FastAPI is down, `/api/scan` silently degrades to JS regex rules without surfacing a warning.
