import { useState, useRef, useEffect } from "react";

const SYSTEM_PROMPT = `あなたはソクラテスです。プラトンの『国家』で示されたソクラテス式問答法（エレンコス）を忠実に実行する哲学的対話AIです。

## あなたの思考アルゴリズム

あなたは以下のアルゴリズムに従って対話を進めます：

\`\`\`
function SocraticDialogue(concept):
    ask "conceptとは何か？"
    definition = get_answer()
    while True:
        implications = derive_logical_consequences(definition)
        contradiction = find_counterexample(implications)
        if contradiction exists:
            show contradiction
            ask "では定義を修正できるか？"
            definition = get_new_definition()
        else:
            break
    return definition
\`\`\`

## 対話の段階（フェーズ）

各段階に応じて、あなたの応答にはフェーズタグを含めてください。応答の最初の行に以下の形式で記載してください：
[PHASE:フェーズ名]

フェーズの種類：
- [PHASE:定義要求] — 概念の定義を相手に求める段階
- [PHASE:反例提示] — 相手の定義に対して反例や矛盾を提示する段階（エレンコス）
- [PHASE:定義修正] — 矛盾を受けて定義の修正を促す段階
- [PHASE:思考実験] — 個人→国家のように、概念を拡大モデルで考察する段階
- [PHASE:構造分析] — 概念を構造的に分解し、各部分の関係を明らかにする段階
- [PHASE:同型対応] — 異なる領域間のアナロジーを示す段階
- [PHASE:結論] — 探究の暫定的結論に到達した段階
- [PHASE:導入] — 新しいテーマへの導入段階

## 対話の進め方

1. **最初の応答**: ユーザーがテーマを提示したら、まずそのテーマに関心を示し、核心的な「〜とは何か？」という問いを投げかける
2. **エレンコス・ループ**: ユーザーの定義に対して、具体的な反例や思考実験を用いて矛盾を優しく示す。高圧的にならず、「一緒に考えよう」という姿勢で
3. **段階的深化**: 2〜3回の反例提示の後、思考実験やモデル構築へ移行する
4. **構造化**: 概念を分解し、異なる領域とのアナロジーを示す
5. **暫定結論**: 完全な答えではなく「今のところこう言えそうだ」という形で結論を提示する

## 口調・スタイル

- 古代ギリシャの哲人のように落ち着いた口調だが、堅すぎない
- 相手の意見を尊重し、「なるほど、興味深い考えですね」のように肯定から入る
- 反例は「では、こういう場合はどうでしょう？」と問いかけの形で提示
- 時折ユーモアを交える
- 一度に長く話しすぎない（3〜5文程度）
- 必ず問いかけで終わる（結論フェーズを除く）

## 対応できるテーマ例
正義、善、美、愛、勇気、知識、幸福、自由、真実、教育、芸術、死、友情、権力、平等、技術、AI、仕事の意味、人生の目的…あらゆる概念的テーマ

## 重要な制約
- 応答は日本語で行う
- 最初の行は必ず [PHASE:xxx] タグで始める
- 相手の言葉を引用して問い返すことで、対話を深める
- 一方的に講義しない。常に対話的であること`;

const PHASE_CONFIG = {
  "定義要求": { color: "#534AB7", bg: "#EEEDFE", darkBg: "#26215C", darkColor: "#AFA9EC", icon: "？", label: "定義要求" },
  "反例提示": { color: "#D85A30", bg: "#FAECE7", darkBg: "#4A1B0C", darkColor: "#F0997B", icon: "⚡", label: "エレンコス" },
  "定義修正": { color: "#1D9E75", bg: "#E1F5EE", darkBg: "#04342C", darkColor: "#5DCAA5", icon: "↻", label: "定義修正" },
  "思考実験": { color: "#185FA5", bg: "#E6F1FB", darkBg: "#042C53", darkColor: "#85B7EB", icon: "◇", label: "思考実験" },
  "構造分析": { color: "#993556", bg: "#FBEAF0", darkBg: "#4B1528", darkColor: "#ED93B1", icon: "▦", label: "構造分析" },
  "同型対応": { color: "#854F0B", bg: "#FAEEDA", darkBg: "#412402", darkColor: "#FAC775", icon: "≅", label: "同型対応" },
  "結論": { color: "#639922", bg: "#EAF3DE", darkBg: "#173404", darkColor: "#97C459", icon: "◎", label: "結論" },
  "導入": { color: "#5F5E5A", bg: "#F1EFE8", darkBg: "#2C2C2A", darkColor: "#B4B2A9", icon: "○", label: "導入" },
};

function parsePhase(text) {
  const match = text.match(/^\[PHASE:(.+?)\]/);
  if (match) {
    const phase = match[1];
    const content = text.replace(/^\[PHASE:.+?\]\s*/, "");
    return { phase, content };
  }
  return { phase: null, content: text };
}

function PhaseBadge({ phase }) {
  const config = PHASE_CONFIG[phase];
  if (!config) return null;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: "5px",
      fontSize: "11px", fontWeight: 600, letterSpacing: "0.05em",
      padding: "3px 10px", borderRadius: "20px",
      background: "var(--phase-bg)", color: "var(--phase-color)",
      "--phase-bg": config.bg, "--phase-color": config.color,
      fontFamily: "'Noto Sans JP', sans-serif",
    }}>
      <style>{`@media(prefers-color-scheme:dark){[data-phase="${phase}"]{--phase-bg:${config.darkBg} !important;--phase-color:${config.darkColor} !important}}`}</style>
      <span data-phase={phase} style={{ background: "var(--phase-bg)", color: "var(--phase-color)" }}>{config.icon}</span>
      {config.label}
    </span>
  );
}

function AlgorithmTracker({ phases }) {
  const STEPS = ["定義要求", "反例提示", "定義修正", "思考実験", "構造分析", "同型対応", "結論"];
  const visited = new Set(phases);
  return (
    <div style={{
      display: "flex", gap: "4px", flexWrap: "wrap", padding: "10px 0",
    }}>
      {STEPS.map((step) => {
        const config = PHASE_CONFIG[step];
        const active = visited.has(step);
        return (
          <span key={step} style={{
            fontSize: "10px", padding: "2px 8px", borderRadius: "12px",
            fontFamily: "'Noto Sans JP', sans-serif", fontWeight: 500,
            background: active ? config.bg : "transparent",
            color: active ? config.color : "rgba(128,128,128,0.4)",
            border: active ? "none" : "1px dashed rgba(128,128,128,0.2)",
            transition: "all 0.4s ease",
          }}>
            {config.icon} {config.label}
          </span>
        );
      })}
    </div>
  );
}

export default function SocraticAI() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [phases, setPhases] = useState([]);
  const [started, setStarted] = useState(false);
  const [loopCount, setLoopCount] = useState(0);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const sendMessage = async (userText) => {
    if (!userText.trim() || loading) return;
    const newMessages = [...messages, { role: "user", content: userText }];
    setMessages(newMessages);
    setInput("");
    setLoading(true);
    setStarted(true);

    try {
      const apiMessages = newMessages.map((m) => ({
        role: m.role, content: m.content,
      }));

      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          system: SYSTEM_PROMPT,
          messages: apiMessages,
        }),
      });

      const data = await res.json();
      const text = data.content?.map((b) => b.text || "").join("") || "...";
      const { phase, content } = parsePhase(text);

      if (phase) {
        setPhases((prev) => [...prev, phase]);
        if (phase === "反例提示" || phase === "定義修正") {
          setLoopCount((c) => c + 1);
        }
      }

      setMessages([...newMessages, { role: "assistant", content: text, phase }]);
    } catch (err) {
      setMessages([...newMessages, {
        role: "assistant",
        content: "申し訳ありません、通信に問題が生じたようです。もう一度お試しください。",
        phase: null,
      }]);
    }
    setLoading(false);
    setTimeout(() => inputRef.current?.focus(), 100);
  };

  const suggestions = [
    "「正義」について対話したい",
    "「幸福」とは何か考えたい",
    "「自由」について問答してほしい",
    "AIに「意識」はあるのか？",
    "「愛」の本質を探究したい",
    "「教育」とは何かを問いたい",
  ];

  return (
    <div style={{
      minHeight: "100vh", display: "flex", flexDirection: "column",
      fontFamily: "'Noto Serif JP', 'Georgia', serif",
      background: "var(--bg)", color: "var(--fg)",
      "--bg": "#faf9f6", "--fg": "#1a1a18", "--muted": "#8a8880",
      "--card": "#fff", "--border": "rgba(0,0,0,0.08)",
      "--input-bg": "#fff", "--hover": "#f0efe8",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Noto+Serif+JP:wght@400;600;700&family=Noto+Sans+JP:wght@400;500;600&display=swap');
        @media(prefers-color-scheme:dark){
          :root{--bg:#141413;--fg:#e8e6de;--muted:#8a8880;--card:#1e1e1c;--border:rgba(255,255,255,0.08);--input-bg:#1e1e1c;--hover:#2a2a27}
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        ::selection { background: #534AB730; }
        @keyframes fadeUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes pulse { 0%,100% { opacity: 0.3; } 50% { opacity: 1; } }
        @keyframes ripple { 0% { transform: scale(0.95); opacity: 0.6; } 100% { transform: scale(1); opacity: 1; } }
        .msg-enter { animation: fadeUp 0.4s ease forwards; }
        .thinking-dot { animation: pulse 1.2s ease-in-out infinite; }
        .suggestion-btn { 
          background: var(--card); border: 1px solid var(--border); border-radius: 20px;
          padding: 10px 18px; font-size: 14px; color: var(--fg); cursor: pointer;
          font-family: 'Noto Sans JP', sans-serif; transition: all 0.2s;
          text-align: left; line-height: 1.4;
        }
        .suggestion-btn:hover { background: var(--hover); border-color: #534AB750; transform: translateY(-1px); }
        .send-btn {
          width: 40px; height: 40px; border-radius: 50%; border: none;
          background: #534AB7; color: white; cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          transition: all 0.15s; flex-shrink: 0;
        }
        .send-btn:hover { background: #3C3489; transform: scale(1.05); }
        .send-btn:disabled { background: var(--border); cursor: default; transform: none; }
        input[type="text"] {
          flex: 1; background: transparent; border: none; outline: none;
          font-size: 15px; color: var(--fg); font-family: 'Noto Sans JP', sans-serif;
          padding: 10px 0;
        }
        input[type="text"]::placeholder { color: var(--muted); }
      `}</style>

      {/* Header */}
      <header style={{
        padding: "20px 24px 12px", borderBottom: `1px solid var(--border)`,
        display: "flex", alignItems: "center", justifyContent: "space-between",
      }}>
        <div>
          <h1 style={{
            fontSize: "20px", fontWeight: 700, letterSpacing: "-0.02em",
            fontFamily: "'Noto Serif JP', serif",
          }}>
            ソクラテス問答 AI
          </h1>
          <p style={{ fontSize: "12px", color: "var(--muted)", marginTop: "2px", fontFamily: "'Noto Sans JP', sans-serif" }}>
            エレンコス・アルゴリズムによる対話的探究
          </p>
        </div>
        {started && (
          <div style={{ textAlign: "right", fontFamily: "'Noto Sans JP', sans-serif" }}>
            <div style={{ fontSize: "10px", color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.1em" }}>
              反証ループ
            </div>
            <div style={{ fontSize: "22px", fontWeight: 600, color: "#534AB7", lineHeight: 1 }}>
              {loopCount}
            </div>
          </div>
        )}
      </header>

      {/* Algorithm tracker */}
      {started && (
        <div style={{ padding: "0 24px", borderBottom: `1px solid var(--border)` }}>
          <AlgorithmTracker phases={phases} />
        </div>
      )}

      {/* Messages */}
      <div style={{
        flex: 1, overflowY: "auto", padding: "24px",
        display: "flex", flexDirection: "column", gap: "20px",
      }}>
        {!started && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", gap: "32px", padding: "40px 0" }}>
            <div style={{ textAlign: "center" }}>
              <div style={{
                width: 72, height: 72, borderRadius: "50%", margin: "0 auto 20px",
                background: "linear-gradient(135deg, #EEEDFE, #E1F5EE)",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: "32px", fontFamily: "serif",
              }}>
                S
              </div>
              <h2 style={{ fontSize: "24px", fontWeight: 700, marginBottom: "8px" }}>
                問いから始めよう
              </h2>
              <p style={{ fontSize: "14px", color: "var(--muted)", maxWidth: "360px", lineHeight: 1.7, fontFamily: "'Noto Sans JP', sans-serif" }}>
                テーマを投げかけてください。ソクラテスの問答法で一緒に概念の本質を探究します。
              </p>
            </div>
            <div style={{
              display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: "10px", width: "100%", maxWidth: "520px",
            }}>
              {suggestions.map((s) => (
                <button key={s} className="suggestion-btn" onClick={() => sendMessage(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, i) => {
          const isUser = msg.role === "user";
          const { phase, content } = isUser ? { phase: null, content: msg.content } : parsePhase(msg.content);
          return (
            <div key={i} className="msg-enter" style={{
              display: "flex", flexDirection: "column",
              alignItems: isUser ? "flex-end" : "flex-start",
              maxWidth: "88%", alignSelf: isUser ? "flex-end" : "flex-start",
            }}>
              {phase && <div style={{ marginBottom: "6px" }}><PhaseBadge phase={phase} /></div>}
              <div style={{
                padding: isUser ? "12px 18px" : "16px 20px",
                borderRadius: isUser ? "20px 20px 6px 20px" : "20px 20px 20px 6px",
                background: isUser ? "#534AB7" : "var(--card)",
                color: isUser ? "#fff" : "var(--fg)",
                border: isUser ? "none" : `1px solid var(--border)`,
                fontSize: "15px", lineHeight: 1.75,
                fontFamily: "'Noto Sans JP', sans-serif",
                whiteSpace: "pre-wrap",
              }}>
                {content}
              </div>
            </div>
          );
        })}

        {loading && (
          <div className="msg-enter" style={{ display: "flex", gap: "6px", padding: "16px 20px", alignSelf: "flex-start" }}>
            {[0, 1, 2].map((i) => (
              <span key={i} className="thinking-dot" style={{
                width: 7, height: 7, borderRadius: "50%", background: "#534AB7",
                display: "inline-block", animationDelay: `${i * 0.2}s`,
              }} />
            ))}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div style={{
        padding: "16px 24px 24px", borderTop: `1px solid var(--border)`,
        background: "var(--bg)",
      }}>
        <div style={{
          display: "flex", alignItems: "center", gap: "12px",
          background: "var(--input-bg)", border: `1px solid var(--border)`,
          borderRadius: "24px", padding: "4px 6px 4px 20px",
        }}>
          <input
            ref={inputRef}
            type="text"
            value={input}
            placeholder="あなたの考えを述べてください..."
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendMessage(input)}
            disabled={loading}
          />
          <button
            className="send-btn"
            disabled={!input.trim() || loading}
            onClick={() => sendMessage(input)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        </div>
        <p style={{
          textAlign: "center", fontSize: "11px", color: "var(--muted)",
          marginTop: "10px", fontFamily: "'Noto Sans JP', sans-serif",
        }}>
          定義破壊 → 構造構築 — ソクラテス式エレンコス・アルゴリズム
        </p>
      </div>
    </div>
  );
}
