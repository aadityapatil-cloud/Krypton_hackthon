"""Leakage-safe document-level 80/10/10 split. Writes ONLY a manifest; source CSV untouched."""
import sys, ast
import numpy as np, pandas as pd
from sklearn.model_selection import StratifiedGroupKFold

SRC = sys.argv[1] if len(sys.argv) > 1 else "dataset/pii_dataset.csv"
OUT = sys.argv[2] if len(sys.argv) > 2 else "split_manifest.csv"
SEED = 42

df = pd.read_csv(SRC, dtype=str, keep_default_na=False, na_values=[])
labels = [ast.literal_eval(s) for s in df["labels"]]

# 1) groups: documents sharing any persona value (name/email/phone/username/url/address)
#    are linked (union-find) so a person/contact never appears on both sides of a split.
parent = list(range(len(df)))
def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]; x = parent[x]
    return x
for col in ["name", "email", "phone", "username", "url", "address"]:
    seen = {}
    for i, v in enumerate(df[col].str.strip().str.lower()):
        if not v: continue
        if v in seen: parent[find(i)] = find(seen[v])
        else: seen[v] = i
df["group"] = [find(i) for i in range(len(df))]

# 2) stratum: prompt template x presence of rare entities (USERNAME / URL_PERSONAL)
ents = [{l[2:] for l in ls if l != "O"} for ls in labels]
df["stratum"] = (df["prompt_id"] + "|"
                 + pd.Series(["U" if "USERNAME" in e else "-" for e in ents]) + "|"
                 + pd.Series(["R" if "URL_PERSONAL" in e else "-" for e in ents]))

# 3) 10-fold StratifiedGroupKFold -> fold 0 = test, fold 1 = val, folds 2-9 = train
sgkf = StratifiedGroupKFold(n_splits=10, shuffle=True, random_state=SEED)
df["split"] = "train"
folds = list(sgkf.split(df, df["stratum"], df["group"]))
df.loc[folds[0][1], "split"] = "test"
df.loc[folds[1][1], "split"] = "val"

# 4) verify no leakage
for col in ["group", "document", "name", "email", "phone"]:
    sets = {s: set(df.loc[df.split == s, col]) for s in ["train", "val", "test"]}
    assert not (sets["train"] & sets["val"] or sets["train"] & sets["test"] or sets["val"] & sets["test"]), col

# 5) report
df["n_tokens"] = [len(l) for l in labels]
for s in ["train", "val", "test"]:
    m = (df.split == s).values
    ent_docs = pd.Series([e for i, es in enumerate(ents) if m[i] for e in es]).value_counts()
    print(s, "docs", m.sum(), "tokens", int(df.n_tokens[m].sum()), ent_docs.to_dict())
df[["document", "split", "group", "prompt_id"]].to_csv(OUT, index=False)
print("manifest ->", OUT)
