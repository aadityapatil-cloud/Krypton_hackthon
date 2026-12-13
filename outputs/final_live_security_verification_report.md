# PrivacyShield AI — Final Live Security Verification Report

**Verification Timestamp:** 2026-12-13 11:30 IST  
**Project Root:** `C:\Users\Aaditya babaso patil\Desktop\PII-Redaction-Agent`  
**Audit Mode:** Strictly Read-Only Live Security Verification (zero source files, model checkpoints, datasets, or user history deleted or modified; synthetic PII only).

---

## Overall Verification Status Summary

| Area | Status | Summary |
|---|---|---|
| 1. Live Server Health & Latest Code Check | **PASS** | Frontend (`:3000`, PID `25208`) & Backend (`:8000`, PID `6364`) online, Swagger `/docs` `200 OK`, proxy verified, both actively running latest updated code. |
| 2. Backend Regression Suite (`pytest`) | **PASS** | `50 / 50` tests passed in `4.71 s` (`0` failures). |
| 3. Frontend Unit Test Suite (`npm test`) | **PASS** | `27 / 27` tests passed in `2.95 s` (`0` failures). |
| 4. Next.js Production Build (`npm run build`) | **PASS** | Compiled in `491 ms`; `12 / 12` static pages + dynamic API routes generated (`0` errors). |
| 5. Live CSV Security Test (Frontend Full-Stack) | **PASS** | `3` rows × `12` cols & all headers preserved verbatim; quoted commas, escaped quotes `""`, and multiline cells intact; `0` PII leaks across all 8 tested categories; all 4 unrelated safe values preserved. *(Backend-direct `/api/redact` without Frontend is **PARTIAL** — see §5 & §9.)* |
| 6. Live JSON Security Test (Frontend Full-Stack) | **PARTIAL** | Valid JSON, all keys/3-level nesting/arrays intact; `0` leaks on primary payload (names, arbitrary keys, emails, phones, URLs, Aadhaar, PAN, contextual bank accounts); edge-case probe found bare 11-digit `"bank_account": "01234567890"` (cue in key only, no text cue in value) is not redacted in JSON. |
| 7. Exported File & Redaction Verification | **PARTIAL** | Exported CSV and JSON files contain **zero raw synthetic PII** (`0` leaks). JSON export reported `remaining=0` (`VERIFIED_CLEAN`). CSV export file was clean but Backend `/api/export` verification reported `X-PrivacyShield-Remaining: 2` false positives on safe `"45000"` amount cells. |
| **Overall Production Security Status** | **PARTIAL** | Core full-stack application passes all automated tests and primary live CSV/JSON/DOCX/PDF/TXT security checks, with minor edge-case limitations documented below. |

---

## 1. Server Health Status — **PASS**

Live checks executed directly against the running host processes:
- **Frontend (`http://localhost:3000`):** `HTTP 200 OK` (`140.30 ms`), PID `25208` listening on `0.0.0.0:3000` and `[::]:3000`.
- **Backend (`http://127.0.0.1:8000/api/health`):** `HTTP 200 OK` (`72.32 ms`), PID `6364` listening on `127.0.0.1:8000`.
  - Payload: `{"status": "ok", "models_ready": {"regex": true, "crf": true, "spacy": true, "gliner": true, "distilbert": false}, "metrics_available": true}`.
- **Swagger UI (`http://127.0.0.1:8000/docs`):** `HTTP 200 OK`.
- **Frontend → Backend Proxy Communication:** `POST http://localhost:3000/api/extract` → `127.0.0.1:8000/api/extract` returned `200 OK` with exact extracted payload.
- **Latest Code Verification:**
  - **Backend:** `/openapi.json` confirmed `DetectRequest.properties.filename` is active (`true`), and live `POST /api/redact` on `{"name": "Priya Nair"}` redacted `"Priya Nair"` (`true`).
  - **Frontend:** Live `POST /api/scan` returned the new `verification` object (`status: "VERIFIED_CLEAN"`) and redacted JSON `"Priya Nair"` (`true`). Both servers hot-reloaded the latest code.

---

## 2. Backend Test Results — **PASS**

- **Command:** `cd backend; python -m pytest -v`
- **Result:** **50 passed, 0 failed** in `4.71 s` (5 `fpdf2` `ln=True` deprecation warnings).
- **Coverage:**
  - `tests/test_csv_json_security.py` (3/3 passed: CSV headers/quotes/multiline, nested/arbitrary-key JSON, post-redaction leak detection)
  - `tests/test_export.py` (9/9 passed: all 6 export formats, path traversal sanitization, invalid format/empty content rejection, privacy-safe export history)
  - `tests/test_pii_regression.py` (27/27 passed: all synthetic PII categories, case variations, DOCX/PDF roundtrip, non-PII false-positive guards)
  - `tests/test_pipeline.py` (11/11 passed: BIO span roundtrip, offset trimming, overlap resolution, all 3 redaction modes, FastAPI phase-2 contract, benchmark endpoints)

---

## 3. Frontend Test Results — **PASS**

- **Command:** `cd frontend\Krpton; npm test`
- **Result:** **27 passed, 0 failed** in `2.95 s`.
- **Coverage:**
  - `tests/csv-json-security.test.mjs` (3/3 passed)
  - `tests/export.test.mjs` (6/6 passed)
  - `tests/name-detection.test.mjs` (3/3 passed)
  - `tests/replacement.test.mjs` (5/5 passed)
  - `tests/scan-extract.test.mjs` (10/10 passed: DOCX, PDF, TXT, CSV, JSON, XML extraction + error codes `400`, `413`, `415`)

---

## 4. Production Build Result — **PASS**

- **Command:** `cd frontend\Krpton; npm run build` (`Next.js 16.5.1` Turbopack)
- **Result:** Compiled in `491 ms`, TypeScript check `9 ms`, generated **12 / 12 static pages** and all 13 dynamic API/route handlers with `0` errors.

---

## 5. CSV Security Test Results — **PASS** (Frontend Full-Stack) / **PARTIAL** (Backend-Direct)

### Synthetic Test Payload
3 rows × 12 columns (`record_id,full_name,email,phone,personal_url,aadhaar,pan,bank_account,address,notes,status,amount`) containing:
- Full names (`Priya Nair`, `Aarav "Ace" Mehta` with escaped quotes, `Vikram Joshi`)
- Emails (`priya.nair@example.com`, `aarav.mehta@example.org`, `vikram.j@acme.in`)
- Phones (`+91 98765 43210`, `+1 (415) 555-0199`, `9820112233`)
- Personal URLs (`https://priyanair.dev`, `https://linkedin.com/in/aarav-mehta`, `https://www.vikramjoshi.io/portfolio`)
- Aadhaar-like 12-digit IDs (`2345 6789 0123`, `3456 7890 1234`)
- PAN-like IDs (`ABCDE1234F`, `PQRSX6789Z`)
- Bank accounts (`123456789012`, `987654321098`, plus `"Account No: 123456789012"` inside multiline notes)
- Quoted commas (`"42 MG Road, Koregaon Park, Pune"`, `"Flat 12B, Maple Residency, Bengaluru"`)
- Escaped quotes & multiline cells (`"Line 1: Urgent callback\nLine 2: Email ... or Account No: ..."`)
- Unrelated safe values (`INV-2026-009`, `ACTIVE`, `45000`, `Standard quarterly review completed`)

### Observed Live Results (`POST http://localhost:3000/api/scan` → `POST /api/export`)
- **HTTP Status:** `200 OK` (`22` findings, `score: 100`, `risk: CRITICAL`).
- **Headers unchanged:** `true` (all 12 header names preserved identically).
- **Row & column structure preserved:** `true` (`3` rows, `[12, 12, 12]` columns parsed via `csv.reader`).
- **Raw PII remaining in redacted output:** **None (`{}` — 0 leaks)**.
- **Safe unrelated values preserved:** `INV-2026-009` (`true`), `ACTIVE` (`true`), `45000` (`true`), `Standard quarterly review completed` (`true`).
- **Independent verification:** `reported_remaining: 0`, `status: "VERIFIED_CLEAN"` on `/api/scan`.
- **Backend-Direct Note (`POST http://127.0.0.1:8000/api/redact` bypassing Frontend):** Backend ML/structured processor does not implement a `BANK` account detector (bank detection lives in Frontend [detect.js](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/frontend/Krpton/lib/detect.js)), so calling Backend directly left `123456789012` unredacted and over-redacted `45000` via CRF. Through the Frontend full-stack pipeline, both issues are handled cleanly.

---

## 6. JSON Security Test Results — **PARTIAL**

### Synthetic Test Payload
3-level nested JSON (`applicant.kyc.*`, `arbitrary_opaque_field`, `nested_arrays` containing nested string arrays and nested objects) with names, emails, phones, personal URLs, Aadhaar, PAN, contextual bank account (`"Account number is 123456789012"`), key-only bank account (`"bank_account": "987654321098"`), and safe fields (`"batch_id": "BATCH-404"`, `"status": "APPROVED"`, `"retry_count": 3`, `"enabled": true`).

### Observed Live Results (`POST http://localhost:3000/api/scan` → `POST /api/export`)
- **HTTP Status:** `200 OK` (`16` findings, `score: 100`, `risk: CRITICAL`).
- **Valid JSON & intact keys/structure:** `true` (`json.loads` succeeded; all keys, numbers, booleans, and array structures preserved).
- **Primary payload leaks:** **None (`{}` — 0 leaks)** across all nesting levels, arrays, and arbitrary keys (`"arbitrary_opaque_field": "[PERSON_NAME]"`).
- **Safe values preserved:** `BATCH-404` (`true`), `APPROVED` (`true`), `3` (`true`), `true` (`true`).
- **Verification:** `reported_remaining: 0`, `status: "VERIFIED_CLEAN"`, `export_header_remaining: "0"`.
- **Additional Edge-Case Probe (`PARTIAL` reason):** A secondary probe with an 11-digit `0`-prefixed bare bank number (`{"bank_account": "01234567890", "note": "Account No: 01234567890"}`) redacted `"note": "Account No: [BANK]"` cleanly, but left `"bank_account": "01234567890"` unredacted (`remaining: 0`) because `BANK` detection requires an in-value cue (`Account No` / `a/c` / `acct`) or a CSV column header, and does not yet use JSON key-name hints for bare 9–11 digit bank account strings (`12`-digit `[2-9]\d{11}` numbers matched `AADHAAR`).

---

## 7. Export File Verification Results — **PARTIAL**

Actual exported bytes from `POST http://localhost:3000/api/export` were downloaded and inspected independently:
- **Exported CSV (`format="csv"`):** `HTTP 200 OK`, valid CSV structure, **0 raw synthetic PII strings present in exported bytes**. Note: Backend `/api/export` verification pass returned header `X-PrivacyShield-Remaining: 2` (false positive) because Backend CRF tagged the two safe `"45000"` amount cells as `PHONE_NUM` (Frontend filters `<7`-digit ML `PHONE` predictions, whereas Backend `verify_csv_redacted` does not filter `<7`-digit CRF `PHONE_NUM` spans).
- **Exported JSON (`format="json"`):** `HTTP 200 OK`, valid JSON payload, **0 raw synthetic PII strings present in exported bytes**, `X-PrivacyShield-Remaining: 0`.

---

## 8. PII Types Successfully Detected and Redacted

Verified live across the Frontend → Backend hybrid pipeline:
1. **Person Names (`[PERSON_NAME]`):** Cued names, verb-followed names, standalone CSV/JSON names, escaped-quote names (`Aarav "Ace" Mehta`), and names under arbitrary JSON keys (`arbitrary_opaque_field`).
2. **Email Addresses (`[EMAIL]`):** Standard, subdomain, delimiter-glued, multiline CSV cells, and deep JSON arrays.
3. **Phone Numbers (`[PHONE]`):** Indian (`+91 98765 43210`, `9820112233`) and international (`+1 (415) 555-0199`).
4. **Personal URLs (`[URL]`):** General `https://` domains (`https://priyanair.dev`, `https://www.vikramjoshi.io/portfolio`) and social profiles (`linkedin.com/in/...`, `github.com/...`).
5. **Aadhaar-like 12-Digit IDs (`[AADHAAR]` / Backend `[ID_NUMBER]`):** `2345 6789 0123`, `3456 7890 1234` (correctly triggers `CRITICAL` risk score `100`).
6. **PAN-like IDs (`[PAN]` / Backend `[ID_NUMBER]`):** `ABCDE1234F`, `PQRSX6789Z`.
7. **Bank Account Numbers (`[BANK]`):** CSV `bank_account` column values and contextual strings (`Account No: 123456789012`, `Account number is 123456789012`).
8. **Street Addresses & Usernames (`[ADDRESS]`, `[USERNAME]`):** Quoted comma addresses (`"42 MG Road, Koregaon Park, Pune"`) and `@handle` usernames.

---

## 9. Missed PII or False Positives

- **Missed PII (Edge Cases):**
  1. **Bare 9–11 digit JSON bank account without in-value cue (`{"bank_account": "01234567890"}`):** Missed in JSON when `"account"` appears only in the JSON key name (works in CSV `bank_account` columns and works in JSON when value includes `"Account No: ..."`).
  2. **Backend-Direct `BANK` category:** Calling FastAPI `127.0.0.1:8000/api/redact` directly (bypassing Next.js `:3000`) does not redact bank account numbers because `BANK` rules live in Frontend `detect.js`, not Backend `ENTITY_TYPES`.
- **False Positives / Label Nuances:**
  1. **5-digit numeric cells (`"45000"`) in Backend CRF:** Preserved cleanly by Frontend `/api/scan`, but flagged by Backend CRF during `/api/export` verification (`X-PrivacyShield-Remaining: 2`) and redacted if calling Backend `/api/redact` directly.
  2. **Unspaced 12-digit `[2-9]\d{11}` bank numbers (`"987654321098"`):** Redacted as `[AADHAAR]` instead of `[BANK]` because the Aadhaar regex allows zero separators (`[ -]?`). No data leaked.

---

## 10. Failed Tests

- **Automated Test Suites:** **None** (`0` failed in Backend `pytest` `50/50`; `0` failed in Frontend `npm test` `27/27`; `0` errors in `npm run build`).

---

## 11. Known Limitations

1. **DistilBERT detector is `NOT_READY`:** Correctly excluded from hybrid inference (`/api/health` reports `distilbert: false`, returns HTTP `503` if called directly). Production hybrid mode runs **CRF + Regex**.
2. **Backend `.venv` missing `fpdf` / `pypdf`:** The running server (`PID 6364`) uses system Python where all dependencies are installed; `backend/requirements.txt` and `backend/.venv` still omit `fpdf2` and `pypdf`.
3. **Frontend `/settings` route returns `404`:** Policy controls reside on `/sources` (`GET`/`PUT /api/settings`).
4. **Dual placeholder & export-history schemas:** Frontend uses `[PERSON_NAME]`/`[PHONE]`/`[ADDRESS]`/`[URL]` and logs exports in `frontend/Krpton/data/db.json`, whereas Backend direct redaction uses `[NAME_STUDENT]`/`[PHONE_NUM]`/`[STREET_ADDRESS]`/`[URL_PERSONAL]` and logs exports in `backend/outputs/export_history.json`.

---

## 12. Final Demo Readiness Assessment

- **Security Audit Verdict:** **PARTIAL** (not claimed full enterprise production-ready due to the bare-key JSON bank-account edge case, Backend-direct `BANK`/`45000` CRF discrepancy, and `NOT_READY` DistilBERT model).
- **Hackathon Demonstration Readiness:** **YES — Ready for Hackathon Demonstration.**
  - Both live servers (`http://localhost:3000` and `http://127.0.0.1:8000`) are up, healthy, and running the latest code.
  - Live TXT, CSV (with headers, quoted commas, escaped quotes, multiline cells), JSON (nested objects, arrays, arbitrary keys), DOCX, and PDF uploads, hybrid PII detection, redaction, and 6-format exports all work end-to-end with zero PII leaks across all standard demo flows.
