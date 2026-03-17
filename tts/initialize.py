"""BERT モデルをダウンロード"""
from huggingface_hub import snapshot_download
from pathlib import Path

# Style-Bert-VITS2 のデフォルトパス
target = Path("bert/deberta-v2-large-japanese-char-wwm")
target.mkdir(parents=True, exist_ok=True)

print("Downloading BERT model...")
snapshot_download(
    repo_id="ku-nlp/deberta-v2-large-japanese-char-wwm",
    local_dir=str(target),
)
print("Done.")
