"""Dataset loading and document-level train/val/test splitting without data leakage."""

from __future__ import annotations

import ast
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import pandas as pd
from sklearn.model_selection import train_test_split

from src.label_utils import bio_to_spans, normalize_entities

DEFAULT_DATASET_PATH = Path("dataset/pii_dataset.csv")
DEFAULT_MANIFEST_PATH = Path("dataset/split_manifest.csv")

# Only these columns are allowed into the modeling pipeline.
# Metadata columns (name, email, phone, address, username, url, job, hobby, prompt)
# are strictly excluded to prevent data leakage.
SAFE_INPUT_COLUMNS = ("document", "text", "tokens", "trailing_whitespace", "labels")


def _parse_list_col(value) -> List:
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        return ast.literal_eval(value)
    return []


def load_raw_dataset(dataset_path: Path | str = DEFAULT_DATASET_PATH) -> pd.DataFrame:
    """Load dataset CSV keeping only safe columns (no metadata leakage)."""
    path = Path(dataset_path)
    if not path.exists():
        raise FileNotFoundError(f"Dataset not found at {path}")

    df = pd.read_csv(path, usecols=list(SAFE_INPUT_COLUMNS))
    df["tokens"] = df["tokens"].apply(_parse_list_col)
    df["trailing_whitespace"] = df["trailing_whitespace"].apply(_parse_list_col)
    df["labels"] = df["labels"].apply(_parse_list_col)
    return df


def get_or_create_split_manifest(
    df: pd.DataFrame,
    manifest_path: Path | str = DEFAULT_MANIFEST_PATH,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    test_ratio: float = 0.15,
    random_state: int = 42,
) -> pd.DataFrame:
    """Reuse existing split_manifest.csv or create a deterministic document-level split."""
    if abs((train_ratio + val_ratio + test_ratio) - 1.0) > 1e-6:
        raise ValueError("train_ratio + val_ratio + test_ratio must equal 1.0")

    mpath = Path(manifest_path)
    if mpath.exists():
        manifest = pd.read_csv(mpath)
        if {"document", "split"}.issubset(manifest.columns):
            return manifest[["document", "split"]]

    docs = df["document"].drop_duplicates().tolist()
    train_docs, temp_docs = train_test_split(
        docs, test_size=(1.0 - train_ratio), random_state=random_state, shuffle=True
    )
    relative_test = test_ratio / (val_ratio + test_ratio)
    val_docs, test_docs = train_test_split(
        temp_docs, test_size=relative_test, random_state=random_state, shuffle=True
    )

    records = (
        [{"document": d, "split": "train"} for d in train_docs]
        + [{"document": d, "split": "val"} for d in val_docs]
        + [{"document": d, "split": "test"} for d in test_docs]
    )
    manifest = pd.DataFrame(records)
    mpath.parent.mkdir(parents=True, exist_ok=True)
    manifest.to_csv(mpath, index=False)
    return manifest


def load_splits(
    dataset_path: Path | str = DEFAULT_DATASET_PATH,
    manifest_path: Path | str = DEFAULT_MANIFEST_PATH,
    random_state: int = 42,
) -> Dict[str, List[Dict]]:
    """Return {'train': [...], 'val': [...], 'test': [...]} document records."""
    df = load_raw_dataset(dataset_path)
    manifest = get_or_create_split_manifest(
        df, manifest_path=manifest_path, random_state=random_state
    )
    merged = df.merge(manifest, on="document", how="inner")

    splits: Dict[str, List[Dict]] = {"train": [], "val": [], "test": []}
    for _, row in merged.iterrows():
        split_name = row["split"]
        if split_name not in splits:
            continue
        text = str(row["text"])
        tokens = row["tokens"]
        labels = row["labels"]
        raw_gt = bio_to_spans(text, tokens, labels, model="GROUND_TRUTH")
        gt_spans = normalize_entities(raw_gt, text, resolve_overlaps=False, trim_punctuation=True)
        splits[split_name].append(
            {
                "document": str(row["document"]),
                "text": text,
                "tokens": tokens,
                "trailing_whitespace": row["trailing_whitespace"],
                "labels": labels,
                "ground_truth_spans": gt_spans,
            }
        )
    return splits


def load_test_documents(
    dataset_path: Path | str = DEFAULT_DATASET_PATH,
    manifest_path: Path | str = DEFAULT_MANIFEST_PATH,
    limit: Optional[int] = None,
) -> List[Dict]:
    """Load only the test split (optionally limited for --fast runs)."""
    splits = load_splits(dataset_path=dataset_path, manifest_path=manifest_path)
    test_docs = splits["test"]
    if limit is not None and limit > 0:
        return test_docs[:limit]
    return test_docs
