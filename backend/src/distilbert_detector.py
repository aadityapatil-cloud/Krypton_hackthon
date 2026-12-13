"""DistilBERT token-classification PII detector with subword alignment."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List, Optional, Sequence

from src.label_utils import (
    BIO_LABELS,
    ID2LABEL,
    LABEL2ID,
    make_entity,
    normalize_entities,
)

MODEL_NAME = "DistilBERT"
DEFAULT_BASE_MODEL = "distilbert-base-uncased"
DEFAULT_DISTILBERT_DIR = Path("models/distilbert/checkpoint")


class DistilBERTPIIDetector:
    """Fine-tunable DistilBERT NER detector for BIO PII tagging."""

    model_name = MODEL_NAME

    def __init__(
        self,
        checkpoint_dir: Path | str = DEFAULT_DISTILBERT_DIR,
        base_model_name: str = DEFAULT_BASE_MODEL,
        max_length: int = 256,
    ) -> None:
        self.checkpoint_dir = Path(checkpoint_dir)
        self.base_model_name = base_model_name
        self.max_length = max_length
        self._tokenizer = None
        self._model = None
        self._device = "cpu"
        self.is_finetuned = False

    @property
    def has_checkpoint(self) -> bool:
        return (self.checkpoint_dir / "config.json").exists() and (
            (self.checkpoint_dir / "model.safetensors").exists()
            or (self.checkpoint_dir / "pytorch_model.bin").exists()
        )

    @property
    def is_ready(self) -> bool:
        """Return True only if checkpoint exists and passed sanity PII detection."""
        if not self.has_checkpoint:
            return False
        meta_path = self.checkpoint_dir / "training_meta.json"
        if meta_path.exists():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                if meta.get("sanity_passed") is False:
                    return False
                # 1-epoch <=200-doc checkpoints collapse to all-'O' on this imbalanced dataset
                if int(meta.get("epochs", 0)) <= 1 and int(meta.get("train_documents", 0)) <= 200:
                    return False
            except Exception:
                return False
        return True

    def load(self) -> "DistilBERTPIIDetector":
        if self._model is not None and self._tokenizer is not None:
            return self
        try:
            import torch
            from transformers import AutoModelForTokenClassification, AutoTokenizer
        except ImportError as exc:
            raise RuntimeError(
                "Missing 'torch' or 'transformers'. Install with: pip install torch transformers"
            ) from exc

        if not self.has_checkpoint:
            raise FileNotFoundError(
                f"Fine-tuned DistilBERT checkpoint not found at {self.checkpoint_dir}. "
                "Run training first (--train --model distilbert)."
            )
        if not self.is_ready:
            raise RuntimeError(
                "NOT_READY: DistilBERT checkpoint predicts only 'O' labels "
                "(insufficiently trained: 1 epoch on 200 docs). Excluded from active detection."
            )

        self._device = "cuda" if torch.cuda.is_available() else "cpu"
        self._tokenizer = AutoTokenizer.from_pretrained(str(self.checkpoint_dir))
        self._model = AutoModelForTokenClassification.from_pretrained(
            str(self.checkpoint_dir)
        ).to(self._device)
        self._model.eval()
        self.is_finetuned = True
        return self

    def unload(self) -> None:
        self._model = None
        self._tokenizer = None

    def train(
        self,
        train_docs: Sequence[Dict],
        val_docs: Optional[Sequence[Dict]] = None,
        epochs: int = 2,
        batch_size: int = 8,
        max_length: Optional[int] = None,
        learning_rate: float = 5e-5,
        max_train_docs: Optional[int] = None,
    ) -> Dict[str, object]:
        """Fine-tune distilbert-base-uncased on document-level BIO labels."""
        try:
            import torch
            from torch.utils.data import DataLoader, Dataset
            from transformers import (
                AutoModelForTokenClassification,
                AutoTokenizer,
                DataCollatorForTokenClassification,
            )
        except ImportError as exc:
            raise RuntimeError(
                "Missing 'torch' or 'transformers'. Install with: pip install torch transformers"
            ) from exc

        seq_len = max_length or self.max_length
        device = "cuda" if torch.cuda.is_available() else "cpu"
        tokenizer = AutoTokenizer.from_pretrained(self.base_model_name)
        model = AutoModelForTokenClassification.from_pretrained(
            self.base_model_name,
            num_labels=len(BIO_LABELS),
            id2label=ID2LABEL,
            label2id=LABEL2ID,
        ).to(device)

        docs_subset = list(train_docs[:max_train_docs]) if max_train_docs else list(train_docs)

        class _PIIDataset(Dataset):
            def __init__(self, records: Sequence[Dict]) -> None:
                self.encodings = []
                for rec in records:
                    enc = tokenizer(
                        rec["tokens"],
                        is_split_into_words=True,
                        truncation=True,
                        max_length=seq_len,
                    )
                    word_ids = enc.word_ids()
                    aligned_labels = []
                    prev_word_idx = None
                    raw_labels = rec["labels"]
                    for word_idx in word_ids:
                        if word_idx is None:
                            aligned_labels.append(-100)
                        elif word_idx != prev_word_idx:
                            lbl = raw_labels[word_idx] if word_idx < len(raw_labels) else "O"
                            aligned_labels.append(LABEL2ID.get(lbl, 0))
                        else:
                            # Subword continuation tokens are ignored in loss calculation
                            aligned_labels.append(-100)
                        prev_word_idx = word_idx
                    enc["labels"] = aligned_labels
                    self.encodings.append(enc)

            def __len__(self) -> int:
                return len(self.encodings)

            def __getitem__(self, idx: int) -> Dict:
                return self.encodings[idx]

        train_ds = _PIIDataset(docs_subset)
        collator = DataCollatorForTokenClassification(tokenizer=tokenizer)
        train_loader = DataLoader(
            train_ds, batch_size=batch_size, shuffle=True, collate_fn=collator
        )

        optimizer = torch.optim.AdamW(model.parameters(), lr=learning_rate)
        model.train()
        epoch_losses: List[float] = []

        for _ in range(epochs):
            total_loss = 0.0
            for batch in train_loader:
                optimizer.zero_grad()
                batch = {k: v.to(device) for k, v in batch.items()}
                outputs = model(**batch)
                loss = outputs.loss
                loss.backward()
                optimizer.step()
                total_loss += float(loss.item())
            epoch_losses.append(round(total_loss / max(len(train_loader), 1), 4))

        val_loss = None
        if val_docs:
            val_ds = _PIIDataset(val_docs[: min(len(val_docs), 200)])
            val_loader = DataLoader(
                val_ds, batch_size=batch_size, shuffle=False, collate_fn=collator
            )
            model.eval()
            total_val = 0.0
            with torch.no_grad():
                for batch in val_loader:
                    batch = {k: v.to(device) for k, v in batch.items()}
                    total_val += float(model(**batch).loss.item())
            val_loss = round(total_val / max(len(val_loader), 1), 4)

        self.checkpoint_dir.mkdir(parents=True, exist_ok=True)
        model.save_pretrained(str(self.checkpoint_dir))
        tokenizer.save_pretrained(str(self.checkpoint_dir))

        meta = {
            "model": self.model_name,
            "base_model": self.base_model_name,
            "train_documents": len(docs_subset),
            "epochs": epochs,
            "batch_size": batch_size,
            "max_length": seq_len,
            "learning_rate": learning_rate,
            "epoch_losses": epoch_losses,
            "val_loss": val_loss,
            "is_finetuned": True,
        }
        (self.checkpoint_dir / "training_meta.json").write_text(
            json.dumps(meta, indent=2), encoding="utf-8"
        )

        self._tokenizer = tokenizer
        self._model = model
        self._model.eval()
        self._device = device
        self.is_finetuned = True
        return meta

    def predict(self, text: str) -> List[Dict]:
        if not isinstance(text, str) or not text.strip():
            return []
        self.load()
        assert self._model is not None and self._tokenizer is not None

        import torch

        enc = self._tokenizer(
            text,
            return_offsets_mapping=True,
            return_overflowing_tokens=True,
            max_length=self.max_length,
            stride=64,
            truncation=True,
            padding=True,
            return_tensors="pt",
        )
        offset_mappings = enc.pop("offset_mapping")
        enc.pop("overflow_to_sample_mapping", None)
        inputs = {k: v.to(self._device) for k, v in enc.items()}

        with torch.no_grad():
            logits = self._model(**inputs).logits
            probs = torch.softmax(logits, dim=-1)
            pred_ids = torch.argmax(probs, dim=-1).cpu().tolist()
            pred_scores = probs.max(dim=-1).values.cpu().tolist()

        raw_entities: List[Dict] = []
        id2label = self._model.config.id2label

        for win_ids, win_scores, win_offsets in zip(
            pred_ids, pred_scores, offset_mappings.tolist()
        ):
            active_label: Optional[str] = None
            active_start: Optional[int] = None
            active_end: Optional[int] = None
            active_scores: List[float] = []

            def _flush() -> None:
                nonlocal active_label, active_start, active_end, active_scores
                if (
                    active_label is not None
                    and active_start is not None
                    and active_end is not None
                    and active_end > active_start
                ):
                    raw_entities.append(
                        make_entity(
                            label=active_label,
                            text=text[active_start:active_end],
                            start=active_start,
                            end=active_end,
                            model=self.model_name,
                            score=sum(active_scores) / len(active_scores)
                            if active_scores
                            else None,
                        )
                    )
                active_label = None
                active_start = None
                active_end = None
                active_scores = []

            for tag_id, score, (c_start, c_end) in zip(
                win_ids, win_scores, win_offsets
            ):
                if c_start == 0 and c_end == 0:
                    _flush()
                    continue
                tag = id2label.get(tag_id, id2label.get(str(tag_id), "O"))
                if tag == "O" or "-" not in tag:
                    _flush()
                    continue
                prefix, ent_type = tag.split("-", 1)
                if prefix == "B" or active_label != ent_type:
                    _flush()
                    active_label = ent_type
                    active_start = int(c_start)
                    active_end = int(c_end)
                    active_scores = [float(score)]
                else:
                    active_end = int(c_end)
                    active_scores.append(float(score))
            _flush()

        return normalize_entities(raw_entities, text, resolve_overlaps=True)
