import crypto from "node:crypto";

const HTTP_TIMEOUT_MS = 12_000;

async function requestJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
    if (!response.ok) {
      throw new Error(`Exchange returned ${response.status}: ${JSON.stringify(body).slice(0, 500)}`);
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function hmacSha256(secret, payload) {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export const EXCHANGES = Object.freeze(["binance", "bybit", "okx"]);

export function normalizeSymbol(exchange, symbol) {
  const clean = symbol.toUpperCase().replace("/", "").replace("-", "");
  if (exchange === "okx") {
    const base = clean.replace(/USDT$/, "");
    return `${base}-USDT-SWAP`;
  }
  return clean;
}

export async function fetchMarket(exchange, symbol) {
  if (exchange === "binance") {
    const normalized = normalizeSymbol(exchange, symbol);
    const [klines, ticker] = await Promise.all([
      requestJson(`https://api.binance.com/api/v3/klines?symbol=${normalized}&interval=1h&limit=100`),
      requestJson(`https://api.binance.com/api/v3/ticker/24hr?symbol=${normalized}`)
    ]);
    return {
      exchange,
      symbol,
      price: Number(ticker.lastPrice),
      change24h: Number(ticker.priceChangePercent),
      points: klines.map((row) => Number(row[4]))
    };
  }

  if (exchange === "bybit") {
    const normalized = normalizeSymbol(exchange, symbol);
    const [candles, ticker] = await Promise.all([
      requestJson(`https://api.bybit.com/v5/market/kline?category=linear&symbol=${normalized}&interval=60&limit=100`),
      requestJson(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${normalized}`)
    ]);
    const data = ticker.result?.list?.[0];
    return {
      exchange,
      symbol,
      price: Number(data?.lastPrice),
      change24h: Number(data?.price24hPcnt) * 100,
      points: candles.result?.list?.map((row) => Number(row[4])).reverse() || []
    };
  }

  if (exchange === "okx") {
    const normalized = normalizeSymbol(exchange, symbol);
    const [candles, ticker] = await Promise.all([
      requestJson(`https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(normalized)}&limit=100`),
      requestJson(`https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(normalized)}`)
    ]);
    const data = ticker.data?.[0];
    const first = Number(candles.data?.at(-1)?.[1]);
    const price = Number(data?.last);
    return {
      exchange,
      symbol,
      price,
      change24h: first && price ? ((price - first) / first) * 100 : 0,
      points: candles.data?.map((row) => Number(row[4])).reverse() || []
    };
  }

  throw new Error("Unsupported exchange.");
}

export async function placeLiveProtectedOrder(exchange, order, options = {}) {
  if (exchange === "binance") {
    const key = options.apiKey || process.env.BINANCE_API_KEY;
    const secret = options.apiSecret || process.env.BINANCE_API_SECRET;
    if (!key || !secret) throw new Error("BINANCE_API_KEY and BINANCE_API_SECRET are required.");
    if (order.side !== "buy") {
      throw new Error("The Binance spot adapter supports long positions only.");
    }
    const timestamp = Date.now();
    const symbol = normalizeSymbol(exchange, options.symbol);
    const marketParams = `symbol=${symbol}&side=BUY&type=MARKET&quantity=${order.quantity}&timestamp=${timestamp}&recvWindow=5000`;
    const marketSignature = hmacSha256(secret, marketParams);
    const entryResult = await requestJson(`https://api.binance.com/api/v3/order?${marketParams}&signature=${marketSignature}`, {
      method: "POST",
      headers: { "X-MBX-APIKEY": key }
    });
    const protectiveTimestamp = Date.now();
    const stopParams = `symbol=${symbol}&side=SELL&type=STOP_LOSS&quantity=${order.quantity}&stopPrice=${order.stopLoss}&timeInForce=GTC&timestamp=${protectiveTimestamp}&recvWindow=5000`;
    const stopSignature = hmacSha256(secret, stopParams);
    await requestJson(`https://api.binance.com/api/v3/order?${stopParams}&signature=${stopSignature}`, {
      method: "POST",
      headers: { "X-MBX-APIKEY": key }
    });
    const tpParams = `symbol=${symbol}&side=SELL&type=TAKE_PROFIT&quantity=${order.quantity}&stopPrice=${order.takeProfit}&timeInForce=GTC&timestamp=${protectiveTimestamp}&recvWindow=5000`;
    const tpSignature = hmacSha256(secret, tpParams);
    const takeProfitResult = await requestJson(`https://api.binance.com/api/v3/order?${tpParams}&signature=${tpSignature}`, {
      method: "POST",
      headers: { "X-MBX-APIKEY": key }
    });
    return { entryResult, stopLoss: stopParams, takeProfit: takeProfitResult };
  }

  if (exchange === "bybit") {
    const key = options.apiKey || process.env.BYBIT_API_KEY;
    const secret = options.apiSecret || process.env.BYBIT_API_SECRET;
    if (!key || !secret) throw new Error("BYBIT_API_KEY and BYBIT_API_SECRET are required.");
    const timestamp = String(Date.now());
    const body = JSON.stringify({
      category: "linear",
      symbol: normalizeSymbol(exchange, options.symbol),
      side: order.side === "buy" ? "Buy" : "Sell",
      orderType: "Market",
      qty: String(order.quantity),
      stopLoss: String(order.stopLoss),
      takeProfit: String(order.takeProfit),
      timeInForce: "IOC",
      reduceOnly: false
    });
    const signature = hmacSha256(secret, `${timestamp}${key}5000${body}`);
    return requestJson("https://api.bybit.com/v5/order/create", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-BAPI-API-KEY": key,
        "X-BAPI-TIMESTAMP": timestamp,
        "X-BAPI-RECV-WINDOW": "5000",
        "X-BAPI-SIGN": signature
      },
      body
    });
  }

  if (exchange === "okx") {
    const key = options.apiKey || process.env.OKX_API_KEY;
    const secret = options.apiSecret || process.env.OKX_API_SECRET;
    const passphrase = options.passphrase || process.env.OKX_PASSPHRASE;
    if (!key || !secret || !passphrase) {
      throw new Error("OKX_API_KEY, OKX_API_SECRET, and OKX_PASSPHRASE are required.");
    }
    const timestamp = new Date().toISOString();
    const body = JSON.stringify({
      instId: normalizeSymbol(exchange, options.symbol),
      tdMode: "isolated",
      side: order.side === "buy" ? "buy" : "sell",
      ordType: "market",
      sz: String(order.quantity),
      attachAlgoOrds: [{
        tpTriggerPx: String(order.takeProfit),
        slTriggerPx: String(order.stopLoss),
        tpOrdKind: "market",
        slOrdKind: "market"
      }]
    });
    const signature = crypto.createHmac("sha256", secret).update(timestamp + "POST" + "/api/v5/trade/order" + body).digest("base64");
    return requestJson("https://www.okx.com/api/v5/trade/order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "OK-ACCESS-KEY": key,
        "OK-ACCESS-SIGN": signature,
        "OK-ACCESS-TIMESTAMP": timestamp,
        "OK-ACCESS-PASSPHRASE": passphrase
      },
      body
    });
  }

  throw new Error("Unsupported exchange.");
}
