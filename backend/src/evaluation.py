"""Entity-level evaluation metrics, comparison reports, and charts."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd

from src.label_utils import ENTITY_TYPES


def _safe_div(num: float, den: float) -> float:
    return num / den if den > 0 else 0.0


def evaluate_predictions(
    model_name: str,
    docs: Sequence[Dict],
    predictions_per_doc: Sequence[List[Dict]],
    total_inference_sec: float,
    load_sec: float = 0.0,
    status: str = "OK",
    error_message: Optional[str] = None,
) -> Dict:
    """Evaluate exact character-span (label, start, end) predictions against ground truth."""
    if status != "OK":
        return {
            "model": model_name,
            "status": status,
            "error": error_message or "Unknown error",
            "documents": len(docs),
            "tp": None,
            "fp": None,
            "fn": None,
            "precision": None,
            "recall": None,
            "micro_f1": None,
            "macro_f1": None,
            "load_sec": round(load_sec, 4),
            "total_inference_sec": round(total_inference_sec, 4),
            "ms_per_doc": None,
            "per_entity": {},
            "confusion_matrix": {},
        }

    per_ent_counts = {
        lbl: {"tp": 0, "fp": 0, "fn": 0} for lbl in ENTITY_TYPES
    }
    confusion: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))

    for doc, preds in zip(docs, predictions_per_doc):
        gt_spans = doc.get("ground_truth_spans", [])
        gt_set = {(s["label"], int(s["start"]), int(s["end"])) for s in gt_spans}
        pred_set = {(s["label"], int(s["start"]), int(s["end"])) for s in preds}

        for lbl, st, en in gt_set & pred_set:
            if lbl in per_ent_counts:
                per_ent_counts[lbl]["tp"] += 1
                confusion[lbl][lbl] += 1

        for lbl, st, en in pred_set - gt_set:
            if lbl in per_ent_counts:
                per_ent_counts[lbl]["fp"] += 1
            # Check if it overlaps a GT span of a different label
            matched_gt = None
            for g_lbl, g_st, g_en in gt_set:
                if max(st, g_st) < min(en, g_en):
                    matched_gt = g_lbl
                    break
            confusion[matched_gt or "O"][lbl] += 1

        for lbl, st, en in gt_set - pred_set:
            if lbl in per_ent_counts:
                per_ent_counts[lbl]["fn"] += 1
            # Only count as missed (O) if not already counted as label confusion
            overlapped_pred = any(
                max(st, p_st) < min(en, p_en) for _, p_st, p_en in pred_set
            )
            if not overlapped_pred:
                confusion[lbl]["O"] += 1

    per_entity_metrics: Dict[str, Dict[str, float | int]] = {}
    f1_values: List[float] = []
    total_tp = total_fp = total_fn = 0

    for lbl in ENTITY_TYPES:
        c = per_ent_counts[lbl]
        tp, fp, fn = c["tp"], c["fp"], c["fn"]
        total_tp += tp
        total_fp += fp
        total_fn += fn
        prec = _safe_div(tp, tp + fp)
        rec = _safe_div(tp, tp + fn)
        f1 = _safe_div(2 * prec * rec, prec + rec)
        f1_values.append(f1)
        per_entity_metrics[lbl] = {
            "tp": tp,
            "fp": fp,
            "fn": fn,
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
        }

    micro_p = _safe_div(total_tp, total_tp + total_fp)
    micro_r = _safe_div(total_tp, total_tp + total_fn)
    micro_f1 = _safe_div(2 * micro_p * micro_r, micro_p + micro_r)
    macro_f1 = sum(f1_values) / len(ENTITY_TYPES) if ENTITY_TYPES else 0.0
    ms_per_doc = (total_inference_sec / max(len(docs), 1)) * 1000.0

    return {
        "model": model_name,
        "status": "OK",
        "error": None,
        "documents": len(docs),
        "tp": total_tp,
        "fp": total_fp,
        "fn": total_fn,
        "precision": round(micro_p, 4),
        "recall": round(micro_r, 4),
        "micro_f1": round(micro_f1, 4),
        "macro_f1": round(macro_f1, 4),
        "load_sec": round(load_sec, 4),
        "total_inference_sec": round(total_inference_sec, 4),
        "ms_per_doc": round(ms_per_doc, 2),
        "per_entity": per_entity_metrics,
        "confusion_matrix": {k: dict(v) for k, v in confusion.items()},
    }


def _generate_charts(results: Sequence[Dict], charts_dir: Path) -> Dict[str, str]:
    charts_dir.mkdir(parents=True, exist_ok=True)
    ok_results = [r for r in results if r["status"] == "OK"]
    if not ok_results:
        return {}

    models = [r["model"] for r in ok_results]
    saved: Dict[str, str] = {}

    # 1. F1-score by model
    fig, ax = plt.subplots(figsize=(8, 4.5))
    x = range(len(models))
    micro_f1s = [r["micro_f1"] for r in ok_results]
    macro_f1s = [r["macro_f1"] for r in ok_results]
    width = 0.35
    ax.bar([i - width / 2 for i in x], micro_f1s, width, label="Micro F1", color="#2563eb")
    ax.bar([i + width / 2 for i in x], macro_f1s, width, label="Macro F1", color="#0ea5e9")
    ax.set_xticks(list(x))
    ax.set_xticklabels(models, rotation=15)
    ax.set_ylim(0, 1.05)
    ax.set_ylabel("F1 Score")
    ax.set_title("Entity-Level F1 Score by Model")
    ax.legend()
    fig.tight_layout()
    p1 = charts_dir / "f1_by_model.png"
    fig.savefig(p1, dpi=150)
    plt.close(fig)
    saved["f1_by_model"] = str(p1)

    # 2. Precision vs Recall
    fig, ax = plt.subplots(figsize=(7, 5))
    for r in ok_results:
        ax.scatter(r["recall"], r["precision"], s=110, label=r["model"])
        ax.annotate(r["model"], (r["recall"], r["precision"]), xytext=(5, 5), textcoords="offset points")
    ax.set_xlim(0, 1.05)
    ax.set_ylim(0, 1.05)
    ax.set_xlabel("Recall")
    ax.set_ylabel("Precision")
    ax.set_title("Precision vs Recall")
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    p2 = charts_dir / "precision_vs_recall.png"
    fig.savefig(p2, dpi=150)
    plt.close(fig)
    saved["precision_vs_recall"] = str(p2)

    # 3. Per-entity F1-score
    fig, ax = plt.subplots(figsize=(10, 5))
    bar_w = 0.8 / max(len(ok_results), 1)
    for m_idx, r in enumerate(ok_results):
        vals = [r["per_entity"][lbl]["f1"] for lbl in ENTITY_TYPES]
        positions = [i + m_idx * bar_w for i in range(len(ENTITY_TYPES))]
        ax.bar(positions, vals, bar_w, label=r["model"])
    ax.set_xticks([i + bar_w * (len(ok_results) - 1) / 2 for i in range(len(ENTITY_TYPES))])
    ax.set_xticklabels(ENTITY_TYPES, rotation=20, ha="right")
    ax.set_ylim(0, 1.05)
    ax.set_ylabel("F1 Score")
    ax.set_title("Per-Entity F1 Score by Model")
    ax.legend()
    fig.tight_layout()
    p3 = charts_dir / "per_entity_f1.png"
    fig.savefig(p3, dpi=150)
    plt.close(fig)
    saved["per_entity_f1"] = str(p3)

    # 4. Inference time comparison
    fig, ax = plt.subplots(figsize=(8, 4.5))
    times = [r["ms_per_doc"] for r in ok_results]
    ax.bar(models, times, color="#10b981")
    ax.set_ylabel("Milliseconds per Document")
    ax.set_title("Inference Time per Document")
    plt.xticks(rotation=15)
    fig.tight_layout()
    p4 = charts_dir / "inference_time.png"
    fig.savefig(p4, dpi=150)
    plt.close(fig)
    saved["inference_time"] = str(p4)

    # 5. False Positives vs False Negatives
    fig, ax = plt.subplots(figsize=(8, 4.5))
    fps = [r["fp"] for r in ok_results]
    fns = [r["fn"] for r in ok_results]
    ax.bar([i - width / 2 for i in x], fps, width, label="False Positives", color="#f59e0b")
    ax.bar([i + width / 2 for i in x], fns, width, label="False Negatives", color="#ef4444")
    ax.set_xticks(list(x))
    ax.set_xticklabels(models, rotation=15)
    ax.set_ylabel("Count")
    ax.set_title("False Positives vs False Negatives")
    ax.legend()
    fig.tight_layout()
    p5 = charts_dir / "fp_vs_fn.png"
    fig.savefig(p5, dpi=150)
    plt.close(fig)
    saved["fp_vs_fn"] = str(p5)

    return saved


def save_comparison_reports(
    results: Sequence[Dict],
    predictions_records: Sequence[Dict],
    output_dir: Path | str = Path("outputs"),
) -> Dict[str, str]:
    """Save CSV, JSON, JSONL, charts, and HTML evaluation report."""
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)

    summary_rows = []
    per_entity_rows = []
    wide_per_entity_rows = []
    benchmark_rows = []
    for r in results:
        summary_rows.append(
            {
                "model": r["model"],
                "status": r["status"],
                "documents": r["documents"],
                "tp": r["tp"],
                "fp": r["fp"],
                "fn": r["fn"],
                "precision": r["precision"],
                "recall": r["recall"],
                "micro_f1": r["micro_f1"],
                "macro_f1": r["macro_f1"],
                "load_sec": r.get("load_sec", 0.0),
                "total_inference_sec": r["total_inference_sec"],
                "ms_per_doc": r["ms_per_doc"],
                "error": r["error"],
            }
        )
        benchmark_rows.append(
            {
                "model": r["model"],
                "status": r["status"],
                "documents": r["documents"],
                "load_sec": r.get("load_sec", 0.0),
                "total_inference_sec": r["total_inference_sec"],
                "ms_per_doc": r["ms_per_doc"],
            }
        )
        if r["status"] == "OK":
            wide_row = {"Model": r["model"]}
            for lbl in ENTITY_TYPES:
                m = r["per_entity"][lbl]
                per_entity_rows.append({"model": r["model"], "entity": lbl, **m})
                wide_row[f"{lbl} F1"] = m["f1"]
            wide_row["Overall F1"] = r["micro_f1"]
            wide_per_entity_rows.append(wide_row)

    comp_csv = out / "model_comparison.csv"
    pd.DataFrame(summary_rows).to_csv(comp_csv, index=False)

    per_ent_csv = out / "per_entity_metrics.csv"
    pd.DataFrame(per_entity_rows).to_csv(per_ent_csv, index=False)

    bench_csv = out / "inference_benchmark.csv"
    pd.DataFrame(benchmark_rows).to_csv(bench_csv, index=False)

    best_per_entity: Dict[str, Dict] = {}
    ok_results = [r for r in results if r["status"] == "OK"]
    for lbl in ENTITY_TYPES:
        if ok_results:
            best = max(ok_results, key=lambda r: r["per_entity"][lbl]["f1"])
            best_per_entity[lbl] = {
                "best_model": best["model"],
                "f1": best["per_entity"][lbl]["f1"],
            }

    comp_json = out / "model_comparison.json"
    comp_json.write_text(
        json.dumps(
            {"models": list(results), "best_per_entity": best_per_entity},
            indent=2,
        ),
        encoding="utf-8",
    )

    preds_jsonl = out / "predictions.jsonl"
    with preds_jsonl.open("w", encoding="utf-8") as f:
        for rec in predictions_records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    charts = _generate_charts(results, out / "charts")

    # Build self-contained HTML report (no raw PII included)
    summary_html = pd.DataFrame(summary_rows).to_html(index=False, classes="table")
    wide_html = (
        pd.DataFrame(wide_per_entity_rows).to_html(index=False, classes="table")
        if wide_per_entity_rows
        else "<p>No per-entity comparison available.</p>"
    )
    per_ent_html = (
        pd.DataFrame(per_entity_rows).to_html(index=False, classes="table")
        if per_entity_rows
        else "<p>No per-entity metrics available.</p>"
    )
    best_rows = "".join(
        f"<tr><td>{lbl}</td><td>{info['best_model']}</td><td>{info['f1']}</td></tr>"
        for lbl, info in best_per_entity.items()
    )
    chart_imgs = "".join(
        f"<div class='chart'><h3>{name.replace('_', ' ').title()}</h3>"
        f"<img src='charts/{Path(path).name}' alt='{name}'/></div>"
        for name, path in charts.items()
    )

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>PII Detection Five-Model Comparison Report</title>
  <style>
    body {{ font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 1100px; color: #1e293b; }}
    h1, h2 {{ color: #0f172a; }}
    .table {{ border-collapse: collapse; width: 100%; margin: 1rem 0 2rem; font-size: 0.92rem; }}
    .table th, .table td {{ border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }}
    .table th {{ background: #f1f5f9; }}
    .charts {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 1.5rem; }}
    .chart img {{ max-width: 100%; border: 1px solid #e2e8f0; border-radius: 6px; }}
  </style>
</head>
<body>
  <h1>Automated PII Redaction &mdash; Five-Model Comparison Report</h1>
  <h2>Overall Model Comparison (Exact Character-Span Matching)</h2>
  {summary_html}
  <h2>Per-Entity F1 Comparison Table</h2>
  {wide_html}
  <h2>Best Detector Per PII Category</h2>
  <table class="table">
    <thead><tr><th>PII Category</th><th>Best Detector</th><th>Entity F1</th></tr></thead>
    <tbody>{best_rows}</tbody>
  </table>
  <h2>Per-Entity Metrics</h2>
  {per_ent_html}
  <h2>Comparison Charts</h2>
  <div class="charts">{chart_imgs}</div>
</body>
</html>"""
    report_html = out / "evaluation_report.html"
    report_html.write_text(html, encoding="utf-8")

    return {
        "model_comparison_csv": str(comp_csv),
        "model_comparison_json": str(comp_json),
        "per_entity_metrics_csv": str(per_ent_csv),
        "inference_benchmark_csv": str(bench_csv),
        "predictions_jsonl": str(preds_jsonl),
        "evaluation_report_html": str(report_html),
        **charts,
    }
