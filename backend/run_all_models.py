"""Central orchestrator for training, running, and comparing all five PII detectors."""

from __future__ import annotations

import argparse
import gc
import time
from pathlib import Path
from typing import Dict, List, Optional, Sequence

from src.crf_detector import CRFPIIDetector
from src.data_loader import load_splits
from src.distilbert_detector import DistilBERTPIIDetector
from src.evaluation import evaluate_predictions, save_comparison_reports
from src.gliner_detector import GLiNERPIIDetector
from src.hybrid_detector import HybridPIIDetector
from src.redaction import redact_text
from src.regex_detector import RegexPIIDetector
from src.spacy_detector import SpacyPIIDetector

ALL_MODELS = ("regex", "crf", "spacy", "gliner", "distilbert")


def _build_detector(name: str):
    key = name.lower()
    if key == "regex":
        return RegexPIIDetector()
    if key == "crf":
        return CRFPIIDetector()
    if key == "spacy":
        return SpacyPIIDetector()
    if key == "gliner":
        return GLiNERPIIDetector()
    if key == "distilbert":
        return DistilBERTPIIDetector()
    raise ValueError(f"Unknown model name: {name}")


def _train_if_needed(
    key: str,
    detector,
    train_docs: Sequence[Dict],
    val_docs: Sequence[Dict],
    force_train: bool,
    fast: bool,
) -> Optional[Dict]:
    if key == "regex":
        return None
    if key == "gliner":
        # Pretrained zero-shot model; never claim fine-tuning.
        return None
    if key == "crf":
        if force_train or not detector.is_trained:
            print("[CRF] Training CRF model...")
            return detector.train(train_docs, max_iterations=50 if fast else 100)
        return None
    if key == "spacy":
        if force_train or not detector.is_trained:
            print("[spaCy] Training custom spaCy NER model...")
            subset = train_docs[:400] if fast else train_docs
            return detector.train(subset, n_iter=5 if fast else 12)
        return None
    if key == "distilbert":
        if force_train:
            print("[DistilBERT] Fine-tuning distilbert-base-uncased...")
            return detector.train(
                train_docs,
                val_docs=val_docs,
                epochs=1 if fast else 3,
                batch_size=8,
                max_length=192 if fast else 256,
                max_train_docs=200 if fast else None,
            )
        return None
    return None


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run and compare five PII detection models on dataset/pii_dataset.csv"
    )
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument(
        "--fast",
        action="store_true",
        help="Use a small test sample (25 docs) and fast training settings.",
    )
    mode_group.add_argument(
        "--full",
        action="store_true",
        help="Use the complete test split.",
    )
    parser.add_argument(
        "--fast-limit",
        type=int,
        default=25,
        help="Number of test documents in --fast mode (default: 25).",
    )
    parser.add_argument(
        "--train",
        action="store_true",
        help="Train models that require training (CRF, spaCy, DistilBERT).",
    )
    parser.add_argument(
        "--predict-only",
        action="store_true",
        help="Load existing saved/pretrained models without training.",
    )
    parser.add_argument(
        "--model",
        choices=list(ALL_MODELS),
        help="Run a single specific model.",
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="Run all five detectors (default if --model is not given).",
    )
    parser.add_argument(
        "--no-hybrid",
        action="store_true",
        help="Skip hybrid ensemble evaluation.",
    )
    args = parser.parse_args(argv)

    fast_mode = args.fast or not args.full
    selected_models = [args.model] if args.model else list(ALL_MODELS)

    if args.predict_only:
        import os
        # Prevent long network retry hangs if HuggingFace models aren't cached yet
        os.environ.setdefault("HF_HUB_OFFLINE", "1")

    print("Loading document-level splits...")
    splits = load_splits()
    train_docs = splits["train"]
    val_docs = splits["val"]
    test_docs = splits["test"][: args.fast_limit] if fast_mode else splits["test"]
    print(
        f"Splits loaded -> train={len(train_docs)}, val={len(val_docs)}, "
        f"test={len(test_docs)} ({'fast' if fast_mode else 'full'} mode)"
    )

    results: List[Dict] = []
    preds_by_doc_and_model: List[Dict[str, List[Dict]]] = [
        {} for _ in range(len(test_docs))
    ]
    model_timings: Dict[str, float] = {}
    model_load_timings: Dict[str, float] = {}

    for key in selected_models:
        detector = _build_detector(key)
        display_name = detector.model_name
        print(f"\n=== Running {display_name} ===")
        t0 = time.perf_counter()
        try:
            if not args.predict_only:
                _train_if_needed(
                    key,
                    detector,
                    train_docs=train_docs,
                    val_docs=val_docs,
                    force_train=args.train,
                    fast=fast_mode,
                )

            t_load0 = time.perf_counter()
            if hasattr(detector, "load"):
                detector.load()
            load_sec = time.perf_counter() - t_load0

            t_inf0 = time.perf_counter()
            doc_preds: List[List[Dict]] = []
            total_docs = len(test_docs)
            progress_step = max(1, total_docs // 5)
            for idx, doc in enumerate(test_docs):
                # Use only raw text as model input across all five detectors
                ents = detector.predict(doc["text"])
                doc_preds.append(ents)
                preds_by_doc_and_model[idx][display_name] = ents
                if (idx + 1) % progress_step == 0 or (idx + 1) == total_docs:
                    print(f"[{display_name}] progress: {idx + 1}/{total_docs} docs", flush=True)
            inf_sec = time.perf_counter() - t_inf0
            model_timings[display_name] = inf_sec
            model_load_timings[display_name] = load_sec

            metrics = evaluate_predictions(
                model_name=display_name,
                docs=test_docs,
                predictions_per_doc=doc_preds,
                total_inference_sec=inf_sec,
                load_sec=load_sec,
                status="OK",
            )
            results.append(metrics)
            print(
                f"[{display_name}] P={metrics['precision']:.4f} "
                f"R={metrics['recall']:.4f} Micro-F1={metrics['micro_f1']:.4f} "
                f"Macro-F1={metrics['macro_f1']:.4f} Load={load_sec:.2f}s Inf={inf_sec:.2f}s"
            )
        except Exception as exc:
            elapsed = time.perf_counter() - t0
            err_msg = str(exc)
            fail_status = "NOT_READY" if err_msg.startswith("NOT_READY:") else "FAILED"
            print(f"[{display_name}] {fail_status}: {err_msg}")
            results.append(
                evaluate_predictions(
                    model_name=display_name,
                    docs=test_docs,
                    predictions_per_doc=[],
                    total_inference_sec=elapsed,
                    status=fail_status,
                    error_message=err_msg,
                )
            )
        finally:
            if hasattr(detector, "unload"):
                detector.unload()
            gc.collect()

    # Optional Hybrid detector (uses validated config if saved, and includes component inference + load times)
    if not args.no_hybrid and any(r["status"] == "OK" for r in results):
        hybrid = HybridPIIDetector.from_saved_config()
        active_components = hybrid.active_sources(list(model_timings.keys()))
        t_h0 = time.perf_counter()
        hybrid_preds = [
            hybrid.combine(doc["text"], preds_by_doc_and_model[i])
            for i, doc in enumerate(test_docs)
        ]
        combine_sec = time.perf_counter() - t_h0
        h_inf_sec = sum(model_timings[m] for m in active_components) + combine_sec
        h_load_sec = sum(model_load_timings.get(m, 0.0) for m in active_components)

        for i, ents in enumerate(hybrid_preds):
            preds_by_doc_and_model[i][hybrid.model_name] = ents
        h_metrics = evaluate_predictions(
            model_name=hybrid.model_name,
            docs=test_docs,
            predictions_per_doc=hybrid_preds,
            total_inference_sec=h_inf_sec,
            load_sec=h_load_sec,
            status="OK",
        )
        h_metrics["components"] = active_components
        h_metrics["combine_sec"] = round(combine_sec, 4)
        results.append(h_metrics)
        print(
            f"\n[Hybrid ({'+'.join(active_components)})] P={h_metrics['precision']:.4f} "
            f"R={h_metrics['recall']:.4f} Micro-F1={h_metrics['micro_f1']:.4f} "
            f"Macro-F1={h_metrics['macro_f1']:.4f} Load={h_load_sec:.2f}s Inf={h_inf_sec:.2f}s"
        )

    prediction_records = []
    for i, doc in enumerate(test_docs):
        hybrid_ents = preds_by_doc_and_model[i].get("Hybrid")
        if hybrid_ents is None and preds_by_doc_and_model[i]:
            first_model = next(iter(preds_by_doc_and_model[i]))
            hybrid_ents = preds_by_doc_and_model[i][first_model]
        prediction_records.append(
            {
                "document": doc["document"],
                "ground_truth_count": len(doc["ground_truth_spans"]),
                "predictions": preds_by_doc_and_model[i],
                "redacted_preview": redact_text(doc["text"], hybrid_ents or [])[:200],
            }
        )

    saved_paths = save_comparison_reports(results, prediction_records, output_dir=Path("outputs"))
    print("\nSaved comparison outputs:")
    for k, v in saved_paths.items():
        print(f"  - {k}: {v}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
