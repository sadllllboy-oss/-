import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSymbol, placeLiveProtectedOrder } from "../src/adapters.js";

test("normalizes symbols for supported exchanges", () => {
  assert.equal(normalizeSymbol("binance", "BTC/USDT"), "BTCUSDT");
  assert.equal(normalizeSymbol("bybit", "BTC/USDT"), "BTCUSDT");
  assert.equal(normalizeSymbol("okx", "BTC/USDT"), "BTC-USDT-SWAP");
});

test("blocks live orders without exchange credentials", async () => {
  await assert.rejects(
    () => placeLiveProtectedOrder("binance", {
      side: "buy",
      entry: 100,
      stopLoss: 95,
      takeProfit: 110,
      quantity: 1
    }, { symbol: "BTC/USDT", apiKey: "", apiSecret: "" }),
    /BINANCE_API_KEY/
  );
});
