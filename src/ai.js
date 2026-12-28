const PROVIDER_TIMEOUT_MS = 20_000;

async function providerRequest(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`AI provider returned invalid JSON: ${text.slice(0, 300)}`);
    }
    if (!response.ok) throw new Error(body.error?.message || `AI provider returned ${response.status}.`);
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function parseDirection(text) {
  const value = String(text).toLowerCase();
  if (value.includes("bullish") || value.includes("buy")) return "bullish";
  if (value.includes("bearish") || value.includes("sell")) return "bearish";
  return "neutral";
}

function parseConfidence(text) {
  const match = String(text).match(/(?:confidence|уверенность)[^\d]*(0(?:\.\d+)?|1(?:\.0)?)/i);
  if (!match) return 0.5;
  return Math.min(1, Math.max(0, Number(match[1])));
}

const prompt = (market) =>
  `Analyze this market and return one short phrase plus confidence from 0 to 1. ` +
  `Symbol: ${market.symbol}. Price: ${market.price}. 24h change: ${market.change24h}. ` +
  `Recent closes: ${market.points.slice(-20).join(", ")}. ` +
  `Return direction as bullish, bearish, or neutral, and confidence in 0-1 format.`;

export async function callOpenAI(market) {
  if (!process.env.OPENAI_API_KEY) return null;
  const body = await providerRequest("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages: [{ role: "user", content: prompt(market) }],
      temperature: 0
    })
  });
  const text = body.choices?.[0]?.message?.content || "";
  return { name: "openai", direction: parseDirection(text), confidence: parseConfidence(text), detail: text };
}

export async function callAnthropic(market) {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const body = await providerRequest("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-latest",
      max_tokens: 160,
      messages: [{ role: "user", content: prompt(market) }]
    })
  });
  const text = body.content?.map((item) => item.text || "").join("\n") || "";
  return { name: "anthropic", direction: parseDirection(text), confidence: parseConfidence(text), detail: text };
}

export async function callGemini(market) {
  if (!process.env.GEMINI_API_KEY) return null;
  const model = process.env.GEMINI_MODEL || "gemini-1.5-flash";
  const body = await providerRequest(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt(market) }] }] })
    }
  );
  const text = body.candidates?.[0]?.content?.parts?.map((item) => item.text || "").join("\n") || "";
  return { name: "gemini", direction: parseDirection(text), confidence: parseConfidence(text), detail: text };
}

export async function getAIModels(market) {
  const calls = [callOpenAI(market), callAnthropic(market), callGemini(market)];
  const settled = await Promise.all(calls.map(async (call) => {
    try {
      return await call;
    } catch (error) {
      return { name: "provider-error", direction: "neutral", confidence: 0.25, detail: error.message };
    }
  }));
  return settled.filter(Boolean);
}
