import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import OpenAI from "openai";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// VRMアニメーション用のFunction定義
const ANIMATION_TOOL = {
  type: "function",
  function: {
    name: "set_avatar_animation",
    description: "会話の内容や感情に応じてVRMアバターのアニメーションパラメータを設定する。応答テキストと一緒に必ず呼び出すこと。",
    parameters: {
      type: "object",
      properties: {
        emotion: {
          type: "string",
          enum: ["neutral", "happy", "sad", "surprised", "angry", "thinking"],
          description: "現在の感情状態",
        },
        gesture: {
          type: "string",
          enum: ["none", "nod", "shake", "tilt", "look_up", "look_away"],
          description: "頭のジェスチャー",
        },
        body_motion: {
          type: "string",
          enum: ["idle", "lean_forward", "lean_back", "shrug", "bow"],
          description: "体の動き",
        },
        speak_speed: {
          type: "number",
          description: "話す速度（0.5〜2.0）。興奮時は速く、考え込む時はゆっくり",
        },
        intensity: {
          type: "number",
          description: "動きの強さ（0.0〜1.0）。穏やかな話は低く、強調時は高く",
        },
      },
      required: ["emotion", "gesture", "body_motion", "speak_speed", "intensity"],
    },
  },
};

app.post("/api/chat", async (req, res) => {
  if (!process.env.OPENAI_API_KEY) {
    return res.status(500).json({ error: "OPENAI_API_KEY not set in .env" });
  }

  try {
    const { system, messages, model, max_tokens } = req.body;

    const systemWithAnimation = system + `\n\n## アニメーション指示\n応答する際は、必ず set_avatar_animation 関数を呼び出して、応答内容に合った感情・ジェスチャー・体の動きを指定してください。`;

    const openaiMessages = [
      { role: "system", content: systemWithAnimation },
      ...messages,
    ];

    const completion = await openai.chat.completions.create({
      model: model || "gpt-4o",
      max_tokens: max_tokens || 1000,
      messages: openaiMessages,
      tools: [ANIMATION_TOOL],
      tool_choice: "auto",
    });

    const choice = completion.choices[0];
    let text = "";
    let animation = null;

    // テキスト応答を取得
    if (choice.message.content) {
      text = choice.message.content;
    }

    // Function Call からアニメーションパラメータを取得
    if (choice.message.tool_calls) {
      for (const toolCall of choice.message.tool_calls) {
        if (toolCall.function.name === "set_avatar_animation") {
          try {
            animation = JSON.parse(toolCall.function.arguments);
            console.log("Animation params:", animation);
          } catch (e) {
            console.error("Failed to parse animation:", e);
          }
        }
      }

      // tool_callsだけでテキストがない場合、tool結果を返して続行
      if (!text) {
        const followUp = await openai.chat.completions.create({
          model: model || "gpt-4o",
          max_tokens: max_tokens || 1000,
          messages: [
            ...openaiMessages,
            choice.message,
            ...choice.message.tool_calls.map((tc) => ({
              role: "tool",
              tool_call_id: tc.id,
              content: "Animation applied successfully.",
            })),
          ],
        });
        text = followUp.choices[0]?.message?.content || "...";
      }
    }

    if (!text) text = "...";

    console.log("Response OK, model:", completion.model);

    res.json({
      content: [{ type: "text", text }],
      animation: animation,
    });
  } catch (err) {
    console.error("OpenAI API error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
});
