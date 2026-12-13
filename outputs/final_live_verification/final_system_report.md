# PrivacyShield AI — Final Live System Verification Report

**Verification Timestamp:** 2026-12-13 11:07 IST  
**Project Root:** `C:\Users\Aaditya babaso patil\Desktop\PII-Redaction-Agent`  
**Live Frontend:** `http://127.0.0.1:3000` (`node.exe`, PID `25208`, listening on `0.0.0.0:3000`)  
**Live Backend:** `http://127.0.0.1:8000` (`python.exe`, PID `6364`, listening on `127.0.0.1:8000`)  
**Mode:** Strictly Read-Only Live Verification (no source code modified, no models retrained, no packages changed, neither PID `25208` nor PID `6364` terminated).

---

## Executive Summary

The live system is **PARTIAL (Operational for Core Demo Workflows, Not Production-Clean)**. Both servers are running and communicating over HTTP: the Next.js frontend serves 10 of 11 checked UI routes (`200 OK`), all 6 backend API endpoint groups respond with valid schemas (`200 OK` / expected `503` for DistilBERT), and the end-to-end flow for **plain text, DOCX, and PDF** upload → hybrid detection → redaction → 6-format export (`TXT`, `PDF`, `DOCX`, `JSON`, `CSV`, `XML`) works cleanly.

However, live testing uncovered **five concrete issues** that remain unfixed:
1. **DistilBERT is `NOT_READY`** (collapsed to all-`'O'` labels).
2. **`/settings` frontend route returns HTTP `404`** (settings controls live on `/sources`, which is missing from `Navbar.js`).
3. **CSV and JSON uploads leaked PII** in live tests (`synthetic.csv` leaked `https://priyanair.dev` and redacted the CSV header row as `[URL]`; `synthetic.json` leaked `"name": "Priya Nair"` unredacted while reporting `remaining: 0`).
4. **Aadhaar-like 12-digit IDs (`2345 6789 0123`) are misclassified as `[PHONE]` / `[PHONE_NUM]`**, blocking frontend's `AADHAAR` rule and under-scoring standalone Aadhaar risk.
5. **Cross-stack & environment mismatches:** backend `backend/.venv` lacks `fpdf`/`pypdf`, frontend/backend placeholders differ (`[PERSON_NAME]` vs `[NAME_STUDENT]`), export histories are split, and `modelFindings()` silently swallows backend failures.

---

## Task 1 — Frontend Live Check (`http://127.0.0.1:3000`, PID `25208`)

- **Listening Process:** `node.exe` PID `25208` (`152,348 K` memory) confirmed listening on `0.0.0.0:3000` and `[::]:3000`.
- **Routes Verified:**
  - `PASS (200)`: `/`, `/chat`, `/documents`, `/overview`, `/sources`, `/compliance`, `/history`, `/judges-demo`, `/about`, `/login` (latencies `89.30–1011.82 ms`).
  - `FAIL (404)`: `/settings` — `frontend/Krpton/app/settings/page.js` does not exist; policy settings UI is embedded in `/sources`.
- **Frontend API & Proxy Routes:**
  - `GET /api/overview`, `/documents/insights`, `/api/settings`, `/api/compliance`, `/api/history`, `/api/export` all returned `200 OK` (`22.82–257.79 ms`).
  - Proxy endpoints `POST /api/scan`, `POST /api/extract`, and `POST /api/export` successfully reached FastAPI on `127.0.0.1:8000`.
- See [frontend_routes.csv](./frontend_routes.csv).

---

## Task 2 — Backend Live Check (`http://127.0.0.1:8000`, PID `6364`)

- **Listening Process:** `python.exe` PID `6364` confirmed listening on `127.0.0.1:8000`.
- **Endpoints Verified:**
  - `GET /api/health` (`200`, `41.69 ms`): `models_ready = {"regex": true, "crf": true, "spacy": true, "gliner": true, "distilbert": false}`, `metrics_available = true`.
  - `POST /api/detect`: `crf` (`14.95 ms` warm), `regex` (`14.06 ms` warm), `spacy` (`30.61 ms` warm, `2.62 s` first call), `gliner` (`813.78 ms` warm, `22.68 s` first call), `hybrid` (`16.79 ms`, returns `model: "CRF"`), `distilbert` (`503` `NOT_READY`).
  - `POST /api/redact`: `placeholder` (`20.77 ms`), `mask` (`16.89 ms`), `remove` (`17.63 ms`) — all `200 OK` with raw PII removed.
  - `POST /api/compare` (`200`, `962.60 ms`): ran `Regex`, `CRF`, `spaCy`, `GLiNER`, and `Hybrid`; reported `distilbert: FAILED (NOT_READY)`.
  - `POST /api/export`: all 6 formats (`txt`, `pdf`, `docx`, `json`, `csv`, `xml`) returned `200 OK` (`27.50–467.19 ms`) with `remaining=0` and zero leaked PII.
  - `GET /api/export/history`: returned `200 OK` (`46.47 ms` before = `8`; `11.97 ms` after 6 direct backend exports = `14`, and `20` after 6 frontend proxy exports).
- See [backend_api_results.csv](./backend_api_results.csv).

---

## Task 3 — All Five ML Models

| Model | Artifact Exists | Loads OK | Real Inference | Valid Offsets | Scores Supported | Cold / First Load | Warm Inference | Used in Live Hybrid API | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| **CRF** | Yes | Yes | Yes | Yes | Yes (`0.90–0.998`) | `0.0217 s` | `3.75 ms` (API) | **Yes (Primary)** | **PASS** |
| **Regex** | Yes | Yes | Yes | Yes | No (`None`) | `0.0000 s` | `0.24 ms` (API) | **Yes (API Fallback)** | **PASS** |
| **spaCy** | Yes | Yes | Yes | Yes | No (`None`) | `34.15 s` (clean) | `17.02 ms` (API) | No (`/api/compare` only) | **PARTIAL** |
| **GLiNER** | Yes | Yes | Yes | Yes | Yes (`0.61–0.9999`) | `80.08 s` (clean) / `22.68 s` (API) | `800.79 ms` (API) | No (`/api/compare` only) | **PARTIAL** |
| **DistilBERT** | Yes | No (`NOT_READY`) | Guarded (`503`); Raw bypass: `0` entities | N/A | N/A | `1.63 s` (raw) | `205.1 ms` (raw) | No | **NOT_READY** |

- **DistilBERT Recheck:** Confirmed in `backend/models/distilbert/checkpoint/training_meta.json` (`1` epoch, `200` docs) and verified empirically in raw HuggingFace inference (`105/105` tokens predicted `'O'`).
- See [all_five_models.csv](./all_five_models.csv).

---

## Task 4 — Hybrid Pipeline Verification

- **Configuration (`backend/models/hybrid_config.json`):** `enabled_models: ["CRF"]`, `min_score: 0.0`.
- **Actual Runtime Flow:** `CRF` runs as the sole ML model, supplemented by `RegexPIIDetector` (for delimiter-glued `EMAIL`/`PHONE_NUM` and `<300`-char snippets) and `detect_context_names()` in `backend/api.py`.
- **Verified Behaviors:**
  - `PASS`: Person names (cue & verb), Email (normal & glued), Phone, Street address, Username, Personal URL, Duplicate/Overlap resolution, Normal non-PII preservation (zero false positives), zero asterisks (`*`), zero numeric suffixes (`_[0-9]+`), and exact character offsets.
  - `FAIL`: **Aadhaar-like 12-digit ID (`2345 6789 0123`)** was labeled `PHONE_NUM` (`[PHONE_NUM]`) by backend and `PHONE` (`[PHONE]`) by frontend instead of `[ID_NUMBER]` / `[AADHAAR]`.
- See [hybrid_pipeline_results.csv](./hybrid_pipeline_results.csv).

---

## Task 5 — Document & Export Verification

- **TXT, DOCX, PDF uploads:** All 3 passed end-to-end via `POST /api/scan` (multipart) and `POST /api/extract` proxy (`68.57 ms`, `79.00 ms`, `584.52 ms`), with 7 findings (`score=100`, `CRITICAL`, `remaining=0`) and zero leaked secrets.
- **CSV upload (`FAIL`):** `synthetic.csv` redacted the CSV header row as `[URL]` and leaked `https://priyanair.dev` unredacted (`remaining=0`) due to CRF mislabeling the header row and URL regex/CSV overlap conflict in `detect.js`.
- **JSON upload (`FAIL`):** `synthetic.json` leaked `"name": "Priya Nair"` unredacted (`remaining=0`) because CRF essay tokenization and `_NAME_CUE_RE` miss JSON `"key": "value"` syntax.
- **Exports (All 6 formats via Frontend `/api/export` → Backend `/api/export`):** `txt` (`56.37 ms`), `pdf` (`298.09 ms`), `docx` (`56.53 ms`), `json` (`54.86 ms`), `csv` (`61.43 ms`), and `xml` (`57.70 ms`) all returned `200 OK` with zero leaked PII and incremented export history.
- See [document_export_results.csv](./document_export_results.csv).

---

## Task 6 — Integration & Failure Analysis

1. **Placeholder inconsistency (`FAIL`):** Backend `redact_text` emits `[NAME_STUDENT]`, `[PHONE_NUM]`, `[STREET_ADDRESS]`, `[URL_PERSONAL]`; Frontend `replaceWithPlaceholders` emits `[PERSON_NAME]`, `[PHONE]`, `[ADDRESS]`, `[URL]`.
2. **Silent backend failure (`FAIL`):** `modelFindings()` in `frontend/Krpton/lib/pipeline.js` swallows fetch/timeout errors (`catch { return []; }`), silently falling back to JS-only rules without notifying the user.
3. **Dual export histories (`PARTIAL`):** Frontend `GET /api/export` reads `frontend/Krpton/data/db.json` (`8` entries), while Backend `GET /api/export/history` reads `backend/outputs/export_history.json` (`20` entries).
4. **Virtualenv dependency failure (`FAIL`):** Live backend (`PID 6364`) works on system Python, whereas `backend/.venv` lacks `fpdf` and `pypdf` (`backend/requirements.txt` is missing `fpdf2` and `pypdf`).
- See [integration_results.csv](./integration_results.csv).
