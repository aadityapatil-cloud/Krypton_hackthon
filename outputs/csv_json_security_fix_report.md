# PrivacyShield AI — Critical CSV & JSON PII Leakage Fix Report

**Date:** 2026-12-13  
**Project Root:** `C:\Users\Aaditya babaso patil\Desktop\PII-Redaction-Agent`  
**Status:** **PASS** (Zero synthetic PII leaks across all CSV, JSON, TXT, DOCX, PDF, and export regression tests after final edit)

---

## 1. Root Causes Identified

1. **CSV Header Redaction & Cell-Boundary URL Leakage:**
   - Frontend `scan()` previously sent raw CSV text (including header row `name,email,phone,address,username,url,aadhaar`) directly to FastAPI `/api/detect`. CRF misclassified the comma-joined header row as `URL_PERSONAL` (`score=0.9621`), replacing the entire header line with `[URL]`.
   - Frontend [detect.js](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/frontend/Krpton/lib/detect.js) only matched social URLs (`linkedin.com`, `github.com`, etc.) and lacked a general `https?://` URL pattern and `url` column matcher in `CSV_COLUMNS`.
   - Backend [regex_detector.py](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/backend/src/regex_detector.py) `URL_PERSONAL` regex (`[^\s<>"']+`) matched across commas into adjacent CSV cells (`https://priyanair.dev,2345`), overlapping with `AADHAAR` in `detect.js` and causing `add()` to drop the URL span, leaking `https://priyanair.dev` unredacted.
   - Naive `csvCells()` in `detect.js` did not properly parse escaped double quotes (`""`) or re-serialize RFC-4180 structure.

2. **JSON Person-Name Leakage & Arbitrary-Key Blind Spots:**
   - Raw JSON (`{"name": "Priya Nair", ...}`) was tokenized with quotes and colons attached (`"Priya`, `Nair"`), causing both CRF and `_NAME_CUE_RE` to miss `"Priya Nair"`.
   - Multi-word values in nested objects/arrays like `"Call +91 9876543210 for Priya Nair"` or arbitrary keys like `"arbitrary_key": "Aarav Mehta"` lacked standalone/prepositional person-name detection.

3. **Aadhaar-like 12-Digit ID Misclassified as Phone (`[PHONE]` / `[PHONE_NUM]`):**
   - Backend `PHONE_NUM` regex and CRF matched `2345 6789 0123` as `PHONE_NUM`.
   - Frontend `detect.js` ingested backend `extra` (`Model`) spans before running `AADHAAR` / `PAN` / `CARD` / `BANK` rules, blocking Aadhaar classification and lowering risk scores.
   - Backend CRF also tagged 3-digit street numbers (e.g., `"742"` in `"742 Evergreen Terrace"`) as `PHONE_NUM` on isolated short cells.

4. **Incomplete Post-Redaction Verification (`remaining=0` False Negatives):**
   - Frontend `pipeline.js` computed `remaining` using only local JS `detect(redacted)` without structure-aware JSON/CSV traversal, without a general URL rule, and without checking FastAPI `/api/detect`.
   - `modelFindings()` silently swallowed backend errors (`catch { return []; }`) without surfacing incomplete verification status.
   - Backend `/api/export` ran flat `_detect_core(redacted)` instead of structure-aware CSV/JSON verification.

---

## 2. Files Changed

| File | Summary of Changes |
|---|---|
| [backend/src/structured_processor.py](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/backend/src/structured_processor.py) *(new)* | RFC-4180 CSV parser/serializer (`csv.reader`/`csv.writer`), header preservation, per-cell detection/redaction, recursive JSON parser/walker/serializer (preserving keys verbatim), Aadhaar/PAN/standalone/prepositional person-name detection, and `verify_csv_redacted` / `verify_json_redacted`. |
| [backend/src/regex_detector.py](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/backend/src/regex_detector.py) | Stopped `URL_PERSONAL` regex at commas (`,`) and rejected Aadhaar-like `4-4-4` 12-digit numbers in `_is_valid_phone`. |
| [backend/api.py](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/backend/api.py) | Added optional `filename` field to `DetectRequest`/`RedactRequest`; wired structure-aware CSV/JSON detection, redaction, and post-redaction verification into `/api/detect`, `/api/redact`, and `/api/export` (with `X-PrivacyShield-Verification` header). |
| [frontend/Krpton/lib/structured.js](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/frontend/Krpton/lib/structured.js) *(new)* | RFC-4180 `parseCsv`/`serializeCsv` (quoted commas, multiline cells, escaped `""` quotes), header preservation (`isCsvHeaderRow`), `tryParseJson`, recursive JSON value inspection regardless of key name, standalone/prepositional person-name detection, and `verifyStructuredRedacted`. |
| [frontend/Krpton/lib/detect.js](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/frontend/Krpton/lib/detect.js) | Added general `https?://`/`www.` URL rule, `URL` and `ID_NUMBER` CSV column matchers, and prioritized `HIGH_PRIORITY_ID_RULES` (`PAN`, `CARD`, `BANK`, `AADHAAR`) ahead of `extra` ML spans. |
| [frontend/Krpton/lib/pipeline.js](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/frontend/Krpton/lib/pipeline.js) | Integrated `structured.js` into `process_`, `redactDocumentText`, and `scan`; filtered invalid `<7`-digit ML `PHONE` spans; added real `verifyRedactedOutput` re-scanning final redacted text via structure-aware local rules + FastAPI `/api/detect` and reporting explicit verification status (`VERIFIED_CLEAN`, `PII_REMAINING`, `INCOMPLETE_BACKEND_UNAVAILABLE`, `VERIFICATION_ERROR`). |
| [frontend/Krpton/app/api/scan/route.js](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/frontend/Krpton/app/api/scan/route.js) | Exposed `verification` metadata in `/api/scan` JSON response. |
| [backend/tests/test_csv_json_security.py](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/backend/tests/test_csv_json_security.py) *(new)* | Backend regression tests for CSV headers/quotes/multiline/commas, nested JSON/arrays/arbitrary keys, and post-redaction verification catching leaked PII. |
| [frontend/Krpton/tests/csv-json-security.test.mjs](file:///C:/Users/Aaditya%20babaso%20patil/Desktop/PII-Redaction-Agent/frontend/Krpton/tests/csv-json-security.test.mjs) *(new)* | Frontend regression tests for CSV/JSON multipart uploads, nested/array/arbitrary-key JSON redaction, and `verifyRedactedOutput` honest status reporting. |

*(No ML model weights or checkpoints—CRF, DistilBERT, GLiNER, spaCy—were modified or retrained.)*

---

## 3. Before / After Comparison

| Scenario | Before Fix | After Fix |
|---|---|---|
| **CSV upload** (`name,email,phone,address,username,url,aadhaar`) | Header replaced with `[URL]`; `https://priyanair.dev` **leaked unredacted**; `remaining=0` | Header preserved verbatim (`name,email,phone,address,username,url,aadhaar,notes`); all cells including quoted commas, escaped quotes, multiline notes, URLs, and Aadhaar redacted (`[PERSON_NAME]`, `[EMAIL]`, `[PHONE]`, `[ADDRESS]`, `[USERNAME]`, `[URL]`, `[AADHAAR]`); `remaining=0`, `VERIFIED_CLEAN` |
| **JSON upload** (`{"name": "Priya Nair", ...}`) | `"Priya Nair"` **leaked unredacted**; Aadhaar tagged `[PHONE]`; `remaining=0` | All keys/nesting/arrays preserved; `"name"`, arbitrary keys, nested objects, and arrays (`"Call [PHONE] for [PERSON_NAME]"`) redacted cleanly; Aadhaar tagged `[AADHAAR]` (backend `[ID_NUMBER]`); `remaining=0`, `VERIFIED_CLEAN` |
| **Verification on leaked output** | `remaining=0` reported even when URL or person name remained | `verifyRedactedOutput` / `/api/export` detects remaining PII (`remaining >= 2`, `status: PII_REMAINING`); offline backend returns `INCOMPLETE_BACKEND_UNAVAILABLE` |

---

## 4. Tests Executed (After Final Edit)

| Suite / Check | Command | Result | Status |
|---|---|---|---|
| Backend `pytest` (all existing + CSV/JSON security tests) | `cd backend; python -m pytest -v` | **50 passed**, 0 failed (4.87 s; 5 fpdf2 `ln=True` deprecation warnings) | **PASS** |
| Frontend `node --test` (all existing + CSV/JSON security tests) | `cd frontend\Krpton; npm test` | **27 passed**, 0 failed (2.81 s) | **PASS** |
| Next.js Production Build | `cd frontend\Krpton; npm run build` | Compiled in 632 ms; **12/12** static pages + all API routes built cleanly | **PASS** |
| Live E2E CSV & JSON Scan + Export (isolated Next.js + FastAPI ports) | `verify_csv_json_e2e.py` | CSV: `200 OK`, `score=100`, `remaining=0`, `VERIFIED_CLEAN`, `leaks=[]`, export `remaining=0`, `export_leaks=[]`; JSON: `200 OK`, `score=100`, `remaining=0`, `VERIFIED_CLEAN`, `leaks=[]`, export `remaining=0`, `export_leaks=[]` | **PASS** |

---

## 5. Actual PII Leakage Verification

Checked directly against the final redacted outputs from both `backend` (`/api/redact`, `/api/export`) and `frontend` (`/api/scan`, `/api/export`) for synthetic secrets (`Priya Nair`, `Aarav Mehta`, `priya@example.com`, `+91 9876543210`, `9876543210`, `https://priyanair.dev`, `2345 6789 0123`, `42 MG Road, Pune`, `@priya_n`):
- **Leaks found:** `0` (`leaks: []`, `export_leaks: []`).
- **Asterisks (`*`) or numeric suffixes (`_[0-9]+`):** `0`.
- **CSV row/column count & headers:** Preserved identically (`3` rows × `8` columns).
- **JSON validity & keys:** `JSON.parse` / `json.loads` valid; all keys and non-string primitives preserved verbatim.

---

## 6. Remaining Limitations & Operational Note

1. **Restart Existing Live Processes to Pick Up Code Changes:** The previously running servers (`PID 25208` on port `3000` and `PID 6364` on port `8000`) were NOT killed per strict instructions, so they still hold pre-edit code in memory until restarted. Restart both servers to serve the fixed build on `:3000` and `:8000`.
2. **Backend Plain-Text vs Structured Labels:** Backend plain-text `/api/redact` continues to use dataset labels (`[NAME_STUDENT]`, `[PHONE_NUM]`, `[STREET_ADDRESS]`, `[URL_PERSONAL]`) while frontend uses `[PERSON_NAME]`, `[PHONE]`, `[ADDRESS]`, `[URL]`, `[AADHAAR]`.
3. **Standalone Person Names in Prose vs Structured Values:** Arbitrary 2–3 word capitalized strings in JSON/CSV are detected cleanly, while non-standard lowercase names without cue words in arbitrary JSON keys remain dependent on ML/context cues to avoid false positives on ordinary lowercase phrases.
4. **DistilBERT & `backend/.venv`:** Unchanged by request (`DistilBERT` remains `NOT_READY`; `backend/.venv` still lacks `fpdf`/`pypdf`, so backend must run via system Python).

---

## 7. Hackathon Demonstration Readiness

**YES — Safe for Hackathon Demonstration** (once you restart the running Next.js `:3000` and FastAPI `:8000` processes so they load the newly built code). TXT, CSV, JSON, DOCX, and PDF uploads, nested JSON objects/arrays, quoted/multiline CSV cells, 6-format exports, and real post-redaction verification all pass with zero synthetic PII leaks.
