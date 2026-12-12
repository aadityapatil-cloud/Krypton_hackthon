# Basic Dataset Inspection Summary
**Project:** Code205 - Automated PII Redaction & Privacy Compliance Agent  
**Step:** 2 - Dataset loading & basic inspection  
**Source notebook:** `notebooks/02_basic_dataset_inspection.ipynb`  
**Privacy:** no names, emails, phone numbers or addresses appear in this report.

## 1. Overview
- File: `dataset/pii_dataset.csv` (37.54 MB)
- Shape: **4,434 rows x 16 columns**
- Memory in pandas: 40.86 MB
- Original CSV unchanged after inspection: **True**
- Each row is one essay-style document with word tokens and one BIO label per token.

## 2. Schema (detected from the data)
| Column | Dtype | Role | Detail |
|---|---|---|---|
| document | object | Metadata (identifier) | UUID, unique per row |
| text | object | Text column | main essay text; word count matches token count in 100.0% of rows |
| tokens | object | Token column | list of word tokens |
| trailing_whitespace | object | Token column | per-token True/False flag (space after the token) |
| labels | object | BIO label column | 10 distinct tags |
| prompt | object | Text column (secondary) | free text, word count matches tokens in only 0.0% of rows |
| prompt_id | int64 | Metadata (numeric) | 8 distinct values |
| name | object | Metadata (personal attribute) | short string, 0.0% missing |
| email | object | Metadata (personal attribute) | short string, 0.0% missing |
| phone | object | Metadata (personal attribute) | short string, 0.0% missing |
| job | object | Metadata (personal attribute) | short string, 0.0% missing |
| address | object | Metadata (personal attribute) | short string, 0.0% missing |
| username | object | Metadata (personal attribute) | short string, 70.2% missing |
| url | object | Metadata (personal attribute) | short string, 70.2% missing |
| hobby | object | Metadata (personal attribute) | short string, 0.0% missing |
| len | int64 | Metadata (numeric) | 388 distinct values (equals the token count in every row, NOT the character length) |

- Text column: `text`; token columns: `tokens`, `trailing_whitespace`; BIO label column: `labels`.
- `tokens`, `trailing_whitespace` and `labels` are stored as **text that looks like a Python list**; they must be parsed before use.

## 3. Data quality
- Missing values: only `username` and `url` (3,112 rows = 70.2% each). They are missing on the same rows.
- Duplicate full rows: **0**; duplicate document IDs: **0**; duplicate texts: **0**
- Empty strings: **0**
- Tokens, labels and whitespace flags have equal length in 4,434 / 4,434 rows.

## 4. Label facts
- Total tokens: 1,373,345; PII-labelled: 39,831 (2.90%); `O`: 97.10%

| Tag | Count | Share of tokens |
|---|---|---|
| O | 1,333,514 | 97.100% |
| B-NAME_STUDENT | 11,104 | 0.809% |
| I-STREET_ADDRESS | 8,577 | 0.625% |
| I-NAME_STUDENT | 5,667 | 0.413% |
| B-EMAIL | 3,794 | 0.276% |
| B-STREET_ADDRESS | 3,543 | 0.258% |
| I-PHONE_NUM | 3,389 | 0.247% |
| B-PHONE_NUM | 2,419 | 0.176% |
| B-USERNAME | 718 | 0.052% |
| B-URL_PERSONAL | 620 | 0.045% |

- Documents with at least one PII label: 4,425; with none: 9

## 5. Problems and things to watch
1. **List columns stored as text** (`tokens`, `trailing_whitespace`, `labels`) - need safe parsing in Step 3.
2. **Extreme class imbalance** - about 97.1% of tokens are `O`. Accuracy alone would be misleading; use per-entity precision/recall/F-score.
3. **Rare entities** - `B-USERNAME` (718) and `B-URL_PERSONAL` (620) have far fewer examples than names or addresses; `username` and `url` are empty in 70% of rows.
4. **`len` is the token count**, not the character length, despite its name.
5. **Personal-attribute columns and `prompt` hold the personal-looking values** (the source details used to build each essay). They must never be used as model input (leakage) and must be masked in any report or screenshot.
6. **Attribute columns are not perfect ground truth** - exact-match presence in the text: `name` 90%, `email` 88%, `phone` 54%, `job` 77%, `address` 73%, `username` 53%, `url` 47%, `hobby` 8%. Formatting differences (e.g. phones) explain part of the gap.
7. **9 documents have no PII label at all** - worth a manual (masked) look.
8. **Suspicious `hobby` value** - `Related` appears 159 times (3.6%) while the next most common hobby appears only 44 times. It looks like a placeholder from data generation, not a real hobby.
9. Only the tag types listed in section 4 exist; any PII type not in this list is not represented in the labels.

## 6. Suggested Step 3
- Parse the three list columns into real lists and validate them (lengths, BIO order, such as no `I-` tag without a matching `B-`).
- Check that `text` can be rebuilt from `tokens` + `trailing_whitespace`.
- Full EDA: label distribution plots, entity counts per document, text and token length distributions, per-`prompt_id` differences.
- Investigate the documents with no PII label and the attribute values missing from the text.
- Decide the train/validation split strategy (stratified by entity presence / `prompt_id`).
