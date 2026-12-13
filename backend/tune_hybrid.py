"""Tune Hybrid detector weights/thresholds strictly on the validation split."""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Dict, List

import pandas as pd

from src.crf_detector import CRFPIIDetector
from src.data_loader import load_splits
from src.evaluation import evaluate_predictions
from src.gliner_detector import GLiNERPIIDetector
from src.hybrid_detector import DEFAULT_HYBRID_CONFIG_PATH, HybridPIIDetector
from src.regex_detector import RegexPIIDetector
from src.spacy_detector import SpacyPIIDetector


def main(val_limit: int = 100) -> None:
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    splits = load_splits()
    val_docs = splits["val"][:val_limit]
    print(f"Tuning Hybrid on {len(val_docs)} validation documents (test set untouched).")

    detectors = {
        "Regex": RegexPIIDetector(),
        "CRF": CRFPIIDetector().load(),
        "spaCy": SpacyPIIDetector().load(),
        "GLiNER": GLiNERPIIDetector().load(),
    }

    preds_by_doc: List[Dict[str, List[Dict]]] = [{} for _ in val_docs]
    timings: Dict[str, float] = {}

    for name, det in detectors.items():
        t0 = time.perf_counter()
        for i, doc in enumerate(val_docs):
            preds_by_doc[i][name] = det.predict(doc["text"])
        timings[name] = time.perf_counter() - t0
        if hasattr(det, "unload"):
            det.unload()
        print(f"  [{name}] validation inference finished in {timings[name]:.2f}s")

    candidates = [
        {
            "config_name": "CRF only",
            "enabled_models": ["CRF"],
            "min_score": 0.35,
            "min_scores": {},
            "category_sources": None,
        },
        {
            "config_name": "CRF + Regex",
            "enabled_models": ["CRF", "Regex"],
            "min_score": 0.35,
            "min_scores": {},
            "category_sources": {
                "NAME_STUDENT": ["CRF"],
                "EMAIL": ["Regex", "CRF"],
                "PHONE_NUM": ["Regex", "CRF"],
                "STREET_ADDRESS": ["CRF"],
                "URL_PERSONAL": ["Regex", "CRF"],
                "USERNAME": ["Regex", "CRF"],
            },
        },
        {
            "config_name": "CRF + spaCy",
            "enabled_models": ["CRF", "spaCy"],
            "min_score": 0.35,
            "min_scores": {},
            "category_sources": None,
        },
        {
            "config_name": "CRF + GLiNER (thr=0.65)",
            "enabled_models": ["CRF", "GLiNER"],
            "min_score": 0.35,
            "min_scores": {"GLiNER": 0.65},
            "category_sources": None,
        },
        {
            "config_name": "Full Hybrid (tuned)",
            "enabled_models": ["Regex", "CRF", "spaCy", "GLiNER"],
            "min_score": 0.35,
            "min_scores": {"GLiNER": 0.65},
            "category_sources": {
                "NAME_STUDENT": ["CRF"],
                "EMAIL": ["Regex", "CRF"],
                "PHONE_NUM": ["Regex", "CRF"],
                "STREET_ADDRESS": ["CRF", "spaCy"],
                "URL_PERSONAL": ["Regex", "CRF"],
                "USERNAME": ["Regex", "CRF"],
            },
        },
        {
            "config_name": "Full Hybrid (unfiltered)",
            "enabled_models": ["Regex", "CRF", "spaCy", "GLiNER"],
            "min_score": 0.35,
            "min_scores": {},
            "category_sources": None,
        },
    ]

    rows = []
    best_cfg = None
    best_key = (-1.0, -1.0)

    for cfg in candidates:
        hybrid = HybridPIIDetector(**cfg)
        t0 = time.perf_counter()
        merged_preds = [hybrid.combine(doc["text"], preds_by_doc[i]) for i, doc in enumerate(val_docs)]
        comb_sec = time.perf_counter() - t0
        total_inf = sum(timings[m] for m in cfg["enabled_models"]) + comb_sec
        m = evaluate_predictions(cfg["config_name"], val_docs, merged_preds, total_inference_sec=total_inf)
        rows.append(
            {
                "config_name": cfg["config_name"],
                "tp": m["tp"],
                "fp": m["fp"],
                "fn": m["fn"],
                "precision": m["precision"],
                "recall": m["recall"],
                "micro_f1": m["micro_f1"],
                "macro_f1": m["macro_f1"],
                "ms_per_doc": m["ms_per_doc"],
            }
        )
        score_key = (m["micro_f1"], m["macro_f1"])
        if score_key > best_key:
            best_key = score_key
            best_cfg = cfg

    df = pd.DataFrame(rows).sort_values(by=["micro_f1", "macro_f1"], ascending=False)
    out_csv = Path("outputs/hybrid_validation_tuning.csv")
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(out_csv, index=False)
    print("\nValidation Tuning Results:")
    print(df.to_string(index=False))

    assert best_cfg is not None
    DEFAULT_HYBRID_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    DEFAULT_HYBRID_CONFIG_PATH.write_text(json.dumps(best_cfg, indent=2), encoding="utf-8")
    print(f"\nSaved best validation config '{best_cfg['config_name']}' to {DEFAULT_HYBRID_CONFIG_PATH}")


if __name__ == "__main__":
    main()
