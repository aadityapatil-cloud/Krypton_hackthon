# PrivacyShield AI — Complete System Health Audit Report

**Audit Date:** 2026-12-13  
**Project Root:** `C:\Users\Aaditya babaso patil\Desktop\PII-Redaction-Agent`  
**Audit Type:** Strictly Read-Only Verification (no source code modified, no models retrained, no packages changed; `frontend/Krpton/data/db.json` and `backend/outputs/export_history.json` verified unchanged by SHA-256).

---

## 1. ML Model Audit

All five detectors were audited independently using `backend/.venv` and system Python (`3.11.5`) on synthetic PII samples (plus direct checkpoint weight inspection for DistilBERT).

| Model | Files Exist | Env Ready | Loads OK | Load Time (s) | Inference OK | Avg Pred Time (ms) | Valid Output | Used in Production Pipeline | Status |
|---|---|---|---|---|---|---|---|---|---|
| **CRF** | `PASS` (`backend/models/crf/crf_model.joblib`) | `PASS` | `PASS` | 0.0217 | `PASS` | 2.72 | `PASS` (scored 0.7276–0.9975, exact offsets) | **YES** (Primary in `hybrid_config.json`) | **PASS** |
| **DistilBERT** | `PASS` (`backend/models/distilbert/checkpoint/*`) | `PASS` | `FAIL` (`NOT_READY`) | 0.0042 (guard) / 1.6288 (raw) | `FAIL` | 205.1 (raw bypass) | `FAIL` (105/105 `'O'` tokens, 0 entities) | **NO** (Excluded) | **NOT_READY** |
| **GLiNER** | `PASS` (`backend/models/gliner/model/*`) | `PASS` | `PASS` (offline cache) | 80.0825 | `PASS` | 1126.78 | `PASS` (scored 0.4999–0.9999, exact offsets) | **NO** (Only `/api/compare` or explicit `model="gliner"`) | **PARTIAL** |
| **spaCy** | `PASS` (`backend/models/spacy/pii_ner/*`) | `PASS` | `PASS` | 34.1469 | `PASS` | 7.49 | `PASS` (unscored `None`, exact offsets; mislabeled `1234-5678-9012` as `STREET_ADDRESS`) | **NO** (Only `/api/compare` or explicit `model="spacy"`) | **PARTIAL** |
| **Regex** | `PASS` (`backend/src/regex_detector.py`) | `PASS` | `PASS` | 0.0000 | `PASS` | 0.20 | `PASS` (unscored `None`, exact offsets; mislabeled `1234-5678-9012` as `PHONE_NUM`; no `NAME_STUDENT` rule) | **YES** (Hardcoded API fallback + `detect_context_names`) | **PASS** |

### Key Model Findings
- **DistilBERT is genuinely NOT_READY:** `training_meta.json` confirms it was trained for only `1` epoch on `200` documents. Both `DistilBERTPIIDetector.load()` (raises `RuntimeError: NOT_READY...`) and direct HuggingFace weight loading (`105` `'O'` tokens out of `105` across 3 synthetic PII texts) confirm it predicts zero PII entities.
- **GLiNER & spaCy work but are unused in production:** Both load locally and produce valid spans, but have heavy cold-load times (`80.08s` and `34.15s`; `113.32s` and `36.95s` on first `/api/detect` call) and GLiNER averages `1.13s–1.43s` per short snippet. Neither is enabled in `hybrid_config.json`.
- **Environment Split (Critical):**
  - `backend/.venv` has ML packages (`sklearn_crfsuite`, `torch`, `transformers`, `gliner`, `spacy`, `fastapi`, `uvicorn`) but **is missing `fpdf`, `pypdf`, and `httpx`**. Running `api.py` or `pytest` in `backend/.venv` fails immediately on `from fpdf import FPDF` (`ModuleNotFoundError`).
  - Root `.venv` lacks almost all backend packages (`fastapi`, `uvicorn`, `sklearn_crfsuite`, `spacy`, `gliner`, `fpdf`, `pypdf`, `pytest`).
  - System Python (`C:\Users\Aaditya babaso patil\AppData\Local\Programs\Python\Python311\python.exe`) has all packages installed and passed `47/47` backend `pytest` cases.
- **Working Directory Coupling:** All detector paths in `backend/src/*.py` and `backend/src/hybrid_detector.py` use relative paths (`models/...`). Importing `CRFPIIDetector()` from the repo root yields `is_trained: False`. FastAPI **must** be launched with `cwd=backend/`.

---

## 2. Hybrid Pipeline Audit

- **Model Selection Config (`backend/models/hybrid_config.json`):** `{"config_name": "CRF only", "enabled_models": ["CRF"], "min_score": 0.0, "min_scores": {}, "category_sources": null}`.
- **Actual Detectors Called During `model="hybrid"` API Requests:**
  1. `CRF` (`CRFPIIDetector`) is the sole ML detector called.
  2. `Regex` (`RegexPIIDetector`) is **always** called internally by `api._run_hybrid_on_text` when `model_keys is None and text` for: (a) delimiter-glued `EMAIL`/`PHONE_NUM` (`:` or `=`), (b) short-snippet (`<300` chars) `EMAIL`, `PHONE_NUM`, `URL_PERSONAL`, `USERNAME`, `STREET_ADDRESS` supplementation, and (c) `detect_context_names()` fallback.
  3. Fallback if `CRF` fails: Verified live via simulated `RuntimeError` in `CRF` — `_run_hybrid_on_text` fell back to `Regex` (`detectors_used: ["Regex"]`, `detectors_unavailable: {"crf": "Simulated CRF failure"}`, `2` entities detected).
  4. **Discrepancy:** Because `detectors_used` only tracks `enabled_models` (`["CRF"]`), `/api/detect` and `/api/redact` report `"model": "CRF"` and `"detectors_used": ["CRF"]` even when Regex fallback injected spans (and stamps those Regex spans with `"model": "CRF"`).
- **Pipeline Mechanics Verified:**
  - **BIO decoding & roundtrip:** `bio_to_spans` and `spans_to_bio` passed exact roundtrip on double-spaced text (`PASS`).
  - **Character offsets:** `text[start:end] == ent["text"]` verified across all detectors and API outputs (`PASS`).
  - **Confidence values:** CRF (`0.7276–0.9983`) and GLiNER (`0.4999–0.9999`) provide scores; Regex (`None`) and spaCy (`None`) do not fabricate scores (`PASS`).
  - **Duplicate & overlap merging:** `HybridPIIDetector.combine` deduplicates identical `(label, start, end)` spans using `CATEGORY_MODEL_PRIORITY` and resolves overlaps via `(priority, score_or_0.5, length)` (`PASS`).
  - **Redaction output:** `placeholder`, `mask`, and `remove` modes redact right-to-left without offset corruption (`PASS`).
  - **Long-text name gap:** On a 599-char test (`>=300` chars) with `"Applicant Priya Nair"`, CRF missed the name and `detect_context_names` did not match because `"Applicant "` lacked `:`/`=`/`-`.

---

## 3. Backend Audit (FastAPI)

Tested over live HTTP (`uvicorn` on system Python with isolated scratch `export_history.json`):

| Endpoint | Status Code(s) | Latency (ms) | Status | Notes |
|---|---|---|---|---|
| `GET /` | 200 | 506.19 | **PASS** | Serves static benchmark dashboard (`backend/static/index.html`). |
| `GET /api/health` | 200 | 58.59 | **PASS** | Accurately reports `distilbert: false`, other 4 `true`, `metrics_available: true`. |
| `GET /api/metrics` | 200 | 46.73 | **PASS** | Returns `backend/outputs/model_comparison.json`. |
| `GET /api/benchmark` | 200 | 63.32 | **PASS** | Returns all 4 benchmark source datasets. |
| `POST /api/detect` | 200 / 400 / 503 | 26.65–113322.93 | **PASS** | `hybrid` (61.02ms), `crf` (54.26ms), `regex` (44.57ms), `spacy` (36951.87ms cold), `gliner` (113322.93ms cold), `distilbert` (503), `unknown` (400). |
| `POST /api/redact` | 200 / 422 | 31.40–40.51 | **PASS** | Tested `placeholder`, `mask`, `remove`, and invalid mode (`422`). |
| `POST /api/compare` | 200 | 1494.41 (warm) | **PASS** | Returns all 4 active models + `distilbert: FAILED` + `Hybrid`. |
| `POST /api/extract` | 200 / 400 | 28.20–884.56 | **PASS** | DOCX (55.03ms), PDF (884.56ms), TXT (32.35ms), `.exe` (400), bad base64 (400). Fails in `backend/.venv` for PDFs (`pypdf` missing). |
| `POST /api/export` | 200 / 400 | 19.93–468.41 | **PASS** | All 6 formats (`txt`, `pdf`, `docx`, `json`, `csv`, `xml`) verified PII-free; invalid format & empty text rejected (`400`). |
| `GET /api/export/history` | 200 | 25.16 / 26.37 | **PASS** | Verified initial count (`8`) and post-export count (`14` in isolated history). |

Backend unit/regression suite (`python -m pytest -v` on system Python): **47/47 PASSED** in `29.45s` (`5` fpdf2 `ln=True` deprecation warnings).

---

## 4. Frontend Audit (Next.js)

See [frontend_health_report.md](./frontend_health_report.md) for full details.
- `npm test`: **24/24 PASSED** (`6.02s`).
- `npm run build`: **PASS** unsandboxed (`2.6s` compile, `12/12` static pages); fails inside Windows sandbox due to Turbopack junction point permission (`os error 5`).
- Pages: `/`, `/chat`, `/documents`, `/overview`, `/sources`, `/compliance`, `/history`, `/judges-demo`, `/about`, `/login` all return HTTP `200`. **`/settings` returns HTTP `404`** (no page exists; settings API is under `/sources`).

---

## 5. End-to-End & Integration Audit

Tested against live FastAPI + live `next start` production server (with isolated `cwd` DB & isolated export history):
- **Categories passing end-to-end:** Person name, Email, Phone, Street address, Username, Personal URL (**PASS**).
- **Categories with gaps (`PARTIAL`):**
  - **Location:** Backend ML models have no `LOCATION` entity class (`0` entities returned); handled only by frontend static `PLACES` regex list (caught `Bengaluru`, missed `Koramangala`).
  - **ID number:** Backend ML models have no `ID_NUM` class. Backend Regex fallback misclassified Aadhaar (`2345 6789 0123`) and generic ID (`9988-7766-5544`) as `PHONE_NUM`. Because `frontend/Krpton/lib/detect.js` ingests backend `extra` findings before running JS rules, `PHONE` blocked frontend's `AADHAAR` regex rule from classifying the Aadhaar number (though PAN `ABCDE1234F` was caught by frontend `PAN` rule).
- **Document flows:** Synthetic DOCX upload (`108.81ms`), PDF upload (`560.13ms`), `/api/extract` proxy (`53.31ms`), all 6 export formats through frontend proxy (`txt` `104.92ms`, `pdf` `322.11ms`, `docx` `66.57ms`, `json` `58.25ms`, `csv` `57.99ms`, `xml` `50.54ms`), document review `GET`/`PATCH`, `PUT /api/settings`, `POST /api/dsar`, and `POST /api/report` all succeeded (`PASS`).
- **Output parity & dual stores (`PARTIAL`):**
  - Same 6 entities detected on comparison text, but placeholder labels differ (`[NAME_STUDENT]` vs `[PERSON_NAME]`, `[PHONE_NUM]` vs `[PHONE]`, `[STREET_ADDRESS]` vs `[ADDRESS]`, `[URL_PERSONAL]` vs `[URL]`).
  - Frontend and backend maintain separate export histories (`frontend/Krpton/data/db.json` vs `backend/outputs/export_history.json`).

---

## 6. Performance Summary (Directly Measured)

| Component / Operation | Cold Load / First Call | Warm Avg / Steady State | Notes |
|---|---|---|---|
| Regex detector | 0.0000 s | 0.20 ms (unit) / 44.57 ms (HTTP) | Instant |
| CRF detector | 0.0217 s | 2.72 ms (unit) / 54.26 ms (HTTP) | Production primary |
| spaCy detector | 34.1469 s | 7.49 ms (unit) / 31.55 ms (compare) | First HTTP call: `36,951.87 ms` |
| GLiNER detector | 80.0825 s | 1,126.78 ms (unit) / 1,426.57 ms (compare) | First HTTP call: `113,322.93 ms` |
| DistilBERT (raw bypass) | 1.6288 s | 205.10 ms (unit) | Guarded in prod (`0.0042 s` fail) |
| Hybrid `/api/detect` | — | 61.02 ms HTTP (`8.69 ms` inf) | Warm CRF + Regex fallback |
| `/api/compare` (all 5 + Hybrid) | — | 1,494.41 ms HTTP | Dominated by GLiNER (`1426.57 ms`) |
| Frontend `/api/scan` (text) | — | 40.52–247.52 ms (1569.26 ms first call) | Calls FastAPI `/api/detect` |
| Frontend `/api/scan` (DOCX / PDF) | — | 108.81 ms (DOCX) / 560.13 ms (PDF) | Local Node extraction + FastAPI detect |
| Frontend `/api/export` | — | 58.25–322.11 ms | Proxies FastAPI `/api/export` |

---

## 7. Final Summary & Readiness Verdict

1. **Overall System Status:** **PARTIAL (Functional Demo / Not Fully Production-Ready)** — Core CRF+Regex detection, FastAPI endpoints, Next.js UI, document upload/extraction, and 6-format export work end-to-end when launched with system Python from `backend/`, but critical environment, model-readiness, and integration gaps prevent a clean `PASS`.
2. **Each Model's Actual Readiness:**
   - **CRF:** `PASS` (Trained, fast, primary production detector).
   - **Regex:** `PASS` (Zero-latency, active fallback in API & frontend rules).
   - **spaCy:** `PARTIAL` (Trained and functional, 34.15s cold load, unused in default hybrid mode).
   - **GLiNER:** `PARTIAL` (Cached locally and functional, 80.08s cold load + ~1.13s–1.43s/snippet latency, unused in default hybrid mode).
   - **DistilBERT:** `NOT_READY` (Checkpoint collapsed to all-`'O'` predictions; rejected with 503).
3. **Backend Status:** **PARTIAL / PASS on System Python, FAIL on `backend/.venv`** — All 10 tested endpoints and 47/47 `pytest` cases pass using system Python with `cwd=backend/`, but `backend/.venv` cannot even boot `api.py` due to missing `fpdf` (and lacks `pypdf`, `httpx`), and `requirements.txt` omits `fpdf2` and `pypdf`.
4. **Frontend Status:** **PARTIAL** — 24/24 unit tests pass, Next.js production build succeeds (unsandboxed), and all main pages (`/`, `/chat`, `/documents`, `/overview`, `/sources`, `/compliance`, `/history`, `/judges-demo`, `/about`, `/login`) return 200; however `/settings` returns `404`, `/sources` is omitted from `Navbar.js`, and placeholder/team text remains in footer/about.
5. **Integration Status:** **PARTIAL** — Frontend proxies `/api/detect`, `/api/extract`, and `/api/export` to FastAPI cleanly, but: (a) backend `PHONE_NUM` regex misclassifies 12-digit IDs/Aadhaar and blocks frontend's `AADHAAR` classification, (b) frontend and backend use different placeholder schemas (`[PERSON_NAME]` vs `[NAME_STUDENT]`), (c) export histories are split across `db.json` and `export_history.json`, and (d) `modelFindings()` silently swallows backend outages.
6. **Critical Failures:**
   - `DistilBERT` checkpoint is non-functional (all-`'O'` collapse; `NOT_READY`).
   - `backend/.venv` (and root `.venv`) cannot start `backend/api.py` (`ModuleNotFoundError: No module named 'fpdf'`, plus missing `pypdf`).
   - `/settings` frontend route returns HTTP `404`.
   - Aadhaar / 12-digit ID numbers returned as `PHONE_NUM` by backend override frontend `AADHAAR` rule and risk scoring.
7. **Warnings:**
   - `hybrid_config.json` enables only `CRF` (plus hardcoded Regex fallback), so `model="hybrid"` reports `"model": "CRF"` and does not ensemble spaCy/GLiNER/DistilBERT.
   - Starting `uvicorn` from repo root instead of `backend/` breaks relative model paths (`is_trained: False`).
   - First-request cold loads for `GLiNER` (`113.3s`) and `spaCy` (`36.9s`) exceed frontend `30s` `AbortSignal.timeout(30000)`.
   - `fpdf2` emits `DeprecationWarning` for `ln=True` during PDF export.
   - `requirements.txt` is incomplete (`fpdf2`, `pypdf`, `httpx` missing).
   - `Turbopack` production build requires NTFS junction permissions (blocked inside restricted Windows sandbox).
8. **Exact Commands to Start the Complete System:**

   **Terminal 1 — Start FastAPI Backend (must use `backend/` cwd and system Python with `fpdf`/`pypdf`):**
   ```powershell
   cd "C:\Users\Aaditya babaso patil\Desktop\PII-Redaction-Agent\backend"
   $env:HF_HUB_OFFLINE="1"
   python -m uvicorn api:app --host 127.0.0.1 --port 8000
   ```

   **Terminal 2 — Start Next.js Frontend (production mode):**
   ```powershell
   cd "C:\Users\Aaditya babaso patil\Desktop\PII-Redaction-Agent\frontend\Krpton"
   $env:FASTAPI_URL="http://127.0.0.1:8000"
   npm run build
   npm run start
   ```
   *(Or `npm run dev` for development mode; open `http://localhost:3000` for the web app and `http://127.0.0.1:8000` for the FastAPI benchmark dashboard.)*
