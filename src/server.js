import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  calculatePositionSize,
  createDemoSnapshot,
  buildProtectedOrder,
  TRADING_STYLES
} from "./trading.js";
import { consensus } from "./trading.js";
import { EXCHANGES, fetchMarket, placeLiveProtectedOrder } from "./adapters.js";
import { getAIModels } from "./ai.js";
import { analyzeMarket, STYLE_PROFILES } from "./analysis.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "../public");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3000);

const state = {
  mode: process.env.TRADING_MODE === "live" ? "live-gated" : "paper",
  exchange: "bybit",
  symbol: "BTC/USDT",
  style: TRADING_STYLES.SWING,
  balance: 10000,
  riskPercent: 1,
  paperBalance: 10000,
  paperPosition: null,
  trades: [],
  paused: false,
  liveArmed: false,
  liveConfigured: false,
  liveConfirmation: false,
  exchanges: EXCHANGES,
  snapshot: createDemoSnapshot()
};

async function refreshSnapshot() {
  try {
    const market = await fetchMarket(state.exchange, state.symbol);
    if (!Number.isFinite(market.price) || !market.points?.length) throw new Error("Invalid exchange response.");
    let models = await getAIModels(market);
    if (!models.length) {
      models = [
        { name: "market-regime", direction: "neutral", confidence: 0.5 },
        { name: "momentum", direction: "neutral", confidence: 0.5 },
        { name: "public-flow", direction: "neutral", confidence: 0.5 }
      ];
    }
    let publicSignals = [];
    if (process.env.PUBLIC_SIGNALS_JSON) {
      try {
        const parsed = JSON.parse(process.env.PUBLIC_SIGNALS_JSON);
        if (Array.isArray(parsed)) publicSignals = parsed;
      } catch {
        publicSignals = [];
      }
    }
    const aiResult = consensus(models);
    const analysis = analyzeMarket(market.points, state.style, publicSignals);
    const profile = STYLE_PROFILES[state.style] || STYLE_PROFILES.swing;
    const finalScore = aiResult.score * 0.65 + analysis.score * 0.35;
    const direction = finalScore > profile.threshold
      ? "bullish"
      : finalScore < -profile.threshold
        ? "bearish"
        : "neutral";
    const result = {
      direction,
      score: Number(finalScore.toFixed(4)),
      agreement: Math.max(aiResult.agreement, Math.abs(analysis.score)),
      ai: aiResult,
      analysis
    };
    const entry = market.price;
    const stopDistance = entry * 0.0048;
    const stopLoss = result.direction === "bearish" ? entry + stopDistance : entry - stopDistance;
    const takeProfit = result.direction === "bearish"
      ? entry - stopDistance * 2
      : entry + stopDistance * 2;
    const order = buildProtectedOrder({
      side: result.direction === "bearish" ? "sell" : "buy",
      entry,
      stopLoss,
      takeProfit,
      quantity: 1
    });
    state.snapshot = {
      ...market,
      points: market.points.length ? market.points : createDemoSnapshot().points,
      consensus: result,
      models,
      order,
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    const fallback = createDemoSnapshot();
    state.snapshot = {
      ...fallback,
      exchange: state.exchange,
      symbol: state.symbol,
      sourceError: error.message,
      generatedAt: new Date().toISOString()
    };
  }
  return state.snapshot;
}

function json(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error("Request body too large.");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function serveStatic(req, res) {
  const requestPath = new URL(req.url, `http://${req.headers.host}`).pathname;
  const relative = requestPath === "/" ? "index.html" : requestPath.slice(1);
  const filePath = path.resolve(publicDir, relative);
  if (!filePath.startsWith(publicDir)) {
    json(res, 403, { error: "Forbidden." });
    return;
  }
  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".svg": "image/svg+xml"
    };
    res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
    res.end(content);
  } catch {
    json(res, 404, { error: "Not found." });
  }
}

async function handleApi(req, res, pathname) {
  if (req.method === "GET" && pathname === "/api/state") {
    await refreshSnapshot();
    json(res, 200, {
      ...state,
      snapshot: state.snapshot,
      liveConfigured: Boolean(
        (state.exchange === "binance" && process.env.BINANCE_API_KEY && process.env.BINANCE_API_SECRET) ||
        (state.exchange === "bybit" && process.env.BYBIT_API_KEY && process.env.BYBIT_API_SECRET) ||
        (state.exchange === "okx" && process.env.OKX_API_KEY && process.env.OKX_API_SECRET && process.env.OKX_PASSPHRASE)
      )
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/config") {
    try {
      const body = await readJson(req);
      if (body.style && !Object.values(TRADING_STYLES).includes(body.style)) {
        throw new Error("Unsupported trading style.");
      }
      if (body.riskPercent !== undefined) {
        if (!Number.isFinite(body.riskPercent) || body.riskPercent <= 0 || body.riskPercent > 5) {
          throw new Error("Risk per trade must be greater than 0% and at most 5%.");
        }
        state.riskPercent = body.riskPercent;
      }
      if (body.style) state.style = body.style;
      if (body.exchange) {
        if (!EXCHANGES.includes(body.exchange)) throw new Error("Unsupported exchange.");
        state.exchange = body.exchange;
        state.liveArmed = false;
      }
      if (body.symbol) state.symbol = body.symbol.toUpperCase();
      if (typeof body.paused === "boolean") state.paused = body.paused;
      json(res, 200, { ok: true, config: state });
    } catch (error) {
      json(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/trade/paper") {
    if (state.paused) {
      json(res, 409, { error: "Trading is paused." });
      return;
    }
    try {
      const snapshot = createDemoSnapshot();
      const entry = snapshot.price;
      const stopLoss = entry - 320;
      const takeProfit = entry + 640;
      const { quantity, riskAmount } = calculatePositionSize({
        balance: state.paperBalance,
        riskPercent: state.riskPercent,
        entry,
        stopLoss
      });
      const order = buildProtectedOrder({ side: "buy", entry, stopLoss, takeProfit, quantity });
      state.paperPosition = order;
      state.trades.push({
        id: state.trades.length + 1,
        ...order,
        riskAmount,
        status: "paper-open",
        createdAt: snapshot.generatedAt
      });
      if (state.trades.length > 50) state.trades.shift();
      json(res, 201, { ok: true, order, riskAmount, mode: "paper" });
    } catch (error) {
      json(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/live/status") {
    const liveConfigured = Boolean(
      (state.exchange === "binance" && process.env.BINANCE_API_KEY && process.env.BINANCE_API_SECRET) ||
      (state.exchange === "bybit" && process.env.BYBIT_API_KEY && process.env.BYBIT_API_SECRET) ||
      (state.exchange === "okx" && process.env.OKX_API_KEY && process.env.OKX_API_SECRET && process.env.OKX_PASSPHRASE)
    );
    json(res, 200, {
      exchange: state.exchange,
      armed: state.liveArmed,
      configured: liveConfigured,
      environment: process.env.TRADING_MODE === "live" ? "live-gated" : "paper"
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/live/arm") {
    try {
      const body = await readJson(req);
      if (body.confirmation !== "I_UNDERSTAND_THE_RISK") {
        throw new Error("Explicit live-trading confirmation is required.");
      }
      if (process.env.TRADING_MODE !== "live") {
        throw new Error("Set TRADING_MODE=live on the local server before arming live trading.");
      }
      const configured = Boolean(
        (state.exchange === "binance" && process.env.BINANCE_API_KEY && process.env.BINANCE_API_SECRET) ||
        (state.exchange === "bybit" && process.env.BYBIT_API_KEY && process.env.BYBIT_API_SECRET) ||
        (state.exchange === "okx" && process.env.OKX_API_KEY && process.env.OKX_API_SECRET && process.env.OKX_PASSPHRASE)
      );
      if (!configured) throw new Error(`API credentials for ${state.exchange} are not configured.`);
      state.liveArmed = true;
      json(res, 200, { ok: true, exchange: state.exchange, armed: true });
    } catch (error) {
      json(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/live/disarm") {
    state.liveArmed = false;
    json(res, 200, { ok: true, armed: false });
    return;
  }

  if (req.method === "POST" && pathname === "/api/trade/live") {
    if (process.env.TRADING_MODE !== "live") {
      json(res, 409, { error: "Live trading is disabled. Set TRADING_MODE=live on the server." });
      return;
    }
    if (!state.liveArmed) {
      json(res, 409, { error: "Live trading is not armed." });
      return;
    }
    if (state.paused) {
      json(res, 409, { error: "Trading is paused." });
      return;
    }
    try {
      await refreshSnapshot();
      const snapshot = state.snapshot;
      if (!["bullish", "bearish"].includes(snapshot.consensus.direction)) {
        json(res, 409, { error: "Consensus is neutral; no live order will be placed." });
        return;
      }
      if (state.exchange === "binance" && snapshot.consensus.direction === "bearish") {
        json(res, 409, { error: "Binance spot adapter supports long positions only." });
        state.liveArmed = false;
        return;
      }
      const entry = snapshot.price;
      const stopDistance = entry * 0.0048;
      const stopLoss = snapshot.consensus.direction === "bearish" ? entry + stopDistance : entry - stopDistance;
      const takeProfit = snapshot.consensus.direction === "bearish"
        ? entry - stopDistance * 2
        : entry + stopDistance * 2;
      const { quantity, riskAmount } = calculatePositionSize({
        balance: state.balance,
        riskPercent: state.riskPercent,
        entry,
        stopLoss,
        side: snapshot.consensus.direction === "bearish" ? "sell" : "buy"
      });
      const order = buildProtectedOrder({
        side: snapshot.consensus.direction === "bearish" ? "sell" : "buy",
        entry,
        stopLoss,
        takeProfit,
        quantity
      });
      const result = await placeLiveProtectedOrder(state.exchange, order, { symbol: state.symbol });
      state.trades.push({
        id: state.trades.length + 1,
        ...order,
        riskAmount,
        status: "live-open",
        exchange: state.exchange,
        createdAt: new Date().toISOString()
      });
      state.liveArmed = false;
      json(res, 201, { ok: true, order, riskAmount, exchange: state.exchange, result });
    } catch (error) {
      state.liveArmed = false;
      json(res, 502, { error: error.message });
    }
    return;
  }

  json(res, 404, { error: "Unknown API route." });
}

export function createTradingServer() {
  return http.createServer(async (req, res) => {
    const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
    if (pathname.startsWith("/api/")) {
      await handleApi(req, res, pathname);
    } else {
      await serveStatic(req, res);
    }
  });
}

const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entryFile === fileURLToPath(import.meta.url)) {
  const server = createTradingServer();
  server.listen(port, host, () => {
    console.log(`AI Trading Agent running at http://${host}:${port}`);
    console.log(`Trading mode: ${state.mode}`);
  });
}
