FROM python:3.10-slim

WORKDIR /app

# System dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    git cmake build-essential wget \
    && rm -rf /var/lib/apt/lists/*

# Install Style-Bert-VITS2
RUN pip install --no-cache-dir "numpy<2" && \
    pip install --no-cache-dir style-bert-vits2 huggingface_hub fastapi uvicorn[standard]

# Download BERT/tokenizer models
COPY initialize.py .
RUN python initialize.py

# Download voice model from HuggingFace
RUN mkdir -p /app/model_assets/amazinGood && \
    wget -q -O /app/model_assets/amazinGood/config.json \
      "https://huggingface.co/Mofa-Xingche/girl-style-bert-vits2-JPExtra-models/resolve/main/config.json" && \
    wget -q -O /app/model_assets/amazinGood/style_vectors.npy \
      "https://huggingface.co/Mofa-Xingche/girl-style-bert-vits2-JPExtra-models/resolve/main/style_vectors.npy" && \
    wget -q -O /app/model_assets/amazinGood/amazinGood.safetensors \
      "https://huggingface.co/Mofa-Xingche/girl-style-bert-vits2-JPExtra-models/resolve/main/NotAnimeJPManySpeaker_e120_s22200.safetensors"

COPY server.py .

EXPOSE 5000

CMD ["python", "server.py"]
