import os
import json
import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from openai import OpenAI
from dotenv import load_dotenv

# .env はプロジェクトルート（ローカル実行時）またはDocker env_file から注入
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"), override=False)

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))

# VRMアニメーション用のFunction定義
ANIMATION_TOOL = {
    "type": "function",
    "function": {
        "name": "set_avatar_animation",
        "description": "会話の内容や感情に応じてVRMアバターのアニメーションパラメータを設定する。応答テキストと一緒に必ず呼び出すこと。",
        "parameters": {
            "type": "object",
            "properties": {
                "emotion": {
                    "type": "string",
                    "enum": ["neutral", "happy", "sad", "surprised", "angry", "thinking"],
                    "description": "現在の感情状態",
                },
                "gesture": {
                    "type": "string",
                    "enum": ["none", "nod", "shake", "tilt", "look_up", "look_away"],
                    "description": "頭のジェスチャー",
                },
                "body_motion": {
                    "type": "string",
                    "enum": ["idle", "lean_forward", "lean_back", "shrug", "bow"],
                    "description": "体の動き",
                },
                "hand_gesture": {
                    "type": "string",
                    "enum": ["relaxed", "thinking", "explain_one", "explain_both", "emphasize", "arms_crossed"],
                    "description": "両手の身振り手振り。relaxed=自然に下ろす, thinking=右手を顎に当て左手で肘を支えて考える, explain_one=片手を前に出して説明, explain_both=両手を胸の前で開閉して説明, emphasize=手を前に押し出して強調, arms_crossed=リラックスした腕組み",
                },
                "speak_speed": {
                    "type": "number",
                    "description": "話す速度（0.5〜2.0）。興奮時は速く、考え込む時はゆっくり",
                },
                "intensity": {
                    "type": "number",
                    "description": "動きの強さ（0.0〜1.0）。穏やかな話は低く、強調時は高く",
                },
            },
            "required": ["emotion", "gesture", "body_motion", "hand_gesture", "speak_speed", "intensity"],
        },
    },
}


class Message(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    system: str
    messages: list[Message]
    model: str = "gpt-4o"
    max_tokens: int = 1000


@app.post("/api/chat")
async def chat(req: ChatRequest):
    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY not set in .env")

    try:
        system_with_animation = (
            req.system
            + "\n\n## アニメーション指示\n応答する際は、必ず set_avatar_animation 関数を呼び出して、応答内容に合った感情・ジェスチャー・体の動きを指定してください。"
        )

        openai_messages = [
            {"role": "system", "content": system_with_animation},
            *[{"role": m.role, "content": m.content} for m in req.messages],
        ]

        completion = client.chat.completions.create(
            model=req.model,
            max_tokens=req.max_tokens,
            messages=openai_messages,
            tools=[ANIMATION_TOOL],
            tool_choice={"type": "function", "function": {"name": "set_avatar_animation"}},
        )

        choice = completion.choices[0]
        text = ""
        animation = None

        # --- デバッグログ ---
        print("=== OpenAI Response ===")
        print(f"finish_reason: {choice.finish_reason}")
        print(f"content: {choice.message.content[:100] + '...' if choice.message.content else '(null)'}")
        print(f"tool_calls: {choice.message.tool_calls if choice.message.tool_calls else '(none)'}")
        print("======================")

        # テキスト応答を取得
        if choice.message.content:
            text = choice.message.content

        # Function Call からアニメーションパラメータを取得
        if choice.message.tool_calls:
            for tool_call in choice.message.tool_calls:
                if tool_call.function.name == "set_avatar_animation":
                    try:
                        animation = json.loads(tool_call.function.arguments)
                        print(f"✅ Animation params: {json.dumps(animation, indent=2, ensure_ascii=False)}")
                    except json.JSONDecodeError as e:
                        print(f"❌ Failed to parse animation: {e}")

            # tool_callsだけでテキストがない場合、tool結果を返して続行
            if not text:
                follow_up_messages = [
                    *openai_messages,
                    choice.message,
                    *[
                        {
                            "role": "tool",
                            "tool_call_id": tc.id,
                            "content": "Animation applied successfully.",
                        }
                        for tc in choice.message.tool_calls
                    ],
                ]

                follow_up = client.chat.completions.create(
                    model=req.model,
                    max_tokens=req.max_tokens,
                    messages=follow_up_messages,
                )
                text = follow_up.choices[0].message.content or "..."

        if not text:
            text = "..."

        print(f"Response OK, model: {completion.model}")
        print(f"Final animation sent to client: {json.dumps(animation, ensure_ascii=False) if animation else '(null - no animation!)'}")

        return {
            "content": [{"type": "text", "text": text}],
            "animation": animation,
        }

    except Exception as e:
        print(f"OpenAI API error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


TTS_URL = os.getenv("TTS_URL", "http://tts:5000")


@app.get("/api/tts")
async def tts_proxy(
    text: str = Query(...),
    style: str = Query("Neutral"),
    style_weight: float = Query(5.0),
    length: float = Query(1.0),
    speaker_id: int = Query(0),
):
    """Style-Bert-VITS2 TTS サーバーにプロキシ"""
    try:
        async with httpx.AsyncClient(timeout=30.0) as http:
            resp = await http.get(
                f"{TTS_URL}/voice",
                params={
                    "text": text,
                    "speaker_id": speaker_id,
                    "style": style,
                    "style_weight": style_weight,
                    "length": length,
                    "language": "JP",
                },
            )
            resp.raise_for_status()
            return StreamingResponse(
                iter([resp.content]),
                media_type="audio/wav",
            )
    except Exception as e:
        print(f"TTS error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "3001"))
    print(f"Backend server running on http://localhost:{port}")
    uvicorn.run(app, host="0.0.0.0", port=port)
