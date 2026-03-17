"""Style-Bert-VITS2 TTS Server"""
import io
from pathlib import Path

import numpy as np
import torch

# float32 を強制（safetensors が half precision の場合の対策）
torch.set_default_dtype(torch.float32)

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from style_bert_vits2.constants import Languages
from style_bert_vits2.nlp import bert_models
from style_bert_vits2.tts_model import TTSModel

# BERT モデル読み込み（パスを明示指定）
BERT_DIR = "/app/bert/deberta-v2-large-japanese-char-wwm"
bert_models.load_model(Languages.JP, pretrained_model_name_or_path=BERT_DIR)
bert_models.load_tokenizer(Languages.JP, pretrained_model_name_or_path=BERT_DIR)

# BERT モデルを float32 に変換（float16 出力防止）
_bert = bert_models.load_model(Languages.JP)
if _bert is not None:
    _bert.float()
    # 全パラメータが確実に float32 か確認
    for p in _bert.parameters():
        p.data = p.data.float()
    print("✅ BERT model converted to float32")

# BERT feature 抽出結果を強制的に float32 にするモンキーパッチ
import style_bert_vits2.nlp.japanese.bert_feature as _jp_bert_mod
_orig_extract = _jp_bert_mod.extract_bert_feature

def _extract_bert_f32(*args, **kwargs):
    result = _orig_extract(*args, **kwargs)
    if hasattr(result, "float"):
        return result.float()
    return result

_jp_bert_mod.extract_bert_feature = _extract_bert_f32
print("✅ Monkey-patched extract_bert_feature for float32")

# 音声モデル読み込み
MODEL_DIR = Path("/app/model_assets/amazinGood")

model = TTSModel(
    model_path=MODEL_DIR / "amazinGood.safetensors",
    config_path=MODEL_DIR / "config.json",
    style_vec_path=MODEL_DIR / "style_vectors.npy",
    device="cpu",
)

# safetensors が float16 で保存されている場合の対策: 全パラメータを float32 に変換
if hasattr(model, "net_g") and model.net_g is not None:
    model.net_g = model.net_g.float()
    print("✅ Converted model to float32")

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/voice")
async def voice(
    text: str = Query(..., description="読み上げテキスト"),
    speaker_id: int = Query(0, description="話者ID (0=amazinGood)"),
    style: str = Query("Neutral", description="スタイル"),
    style_weight: float = Query(5.0, description="スタイル強度"),
    length: float = Query(1.0, description="話速 (1.0=通常)"),
    language: str = Query("JP", description="言語"),
):
    """テキストからWAV音声を生成"""
    sr, audio = model.infer(
        text=text,
        speaker_id=speaker_id,
        style=style,
        style_weight=style_weight,
        language=Languages.JP,
        sdp_ratio=0.2,
        noise=0.6,
        noise_w=0.8,
        length=length,
    )

    # numpy -> WAV bytes
    import wave

    # audio が int16 で返される場合とfloatで返される場合の両方に対応
    audio = np.array(audio, dtype=np.float64).flatten()

    # 既に int16 範囲 (> 1.0) なら正規化、float (-1~1) ならそのまま
    peak = np.max(np.abs(audio))
    if peak > 1.0:
        audio = audio / peak  # -1 ~ 1 に正規化

    # クリッピング防止
    audio = np.clip(audio, -1.0, 1.0)
    audio_int16 = (audio * 32767).astype(np.int16)

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)  # 16bit
        wf.setframerate(sr)
        wf.writeframes(audio_int16.tobytes())

    buf.seek(0)
    return StreamingResponse(buf, media_type="audio/wav")


@app.get("/health")
async def health():
    return {"status": "ok", "model": "amazinGood", "speaker_id": 0}


if __name__ == "__main__":
    import uvicorn
    print("TTS server running on http://localhost:5000")
    uvicorn.run(app, host="0.0.0.0", port=5000)
