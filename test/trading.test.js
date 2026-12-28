import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProtectedOrder,
  calculatePositionSize,
  consensus,
  validateRisk
} from "../src/trading.js";

test("validates exact 1:2 risk/reward", () => {
  const result = validateRisk({ entry: 100, stopLoss: 90, takeProfit: 120 });
  assert.equal(result.riskReward, 2);
  assert.throws(
    () => validateRisk({ entry: 100, stopLoss: 90, takeProfit: 115 }),
    /Risk\/reward/
  );
});

test("builds protected long and short orders", () => {
  assert.deepEqual(
    buildProtectedOrder({ side: "buy", entry: 100, stopLoss: 90, takeProfit: 120, quantity: 1 }),
    { side: "buy", entry: 100, stopLoss: 90, takeProfit: 120, quantity: 1, riskReward: "1:2" }
  );
  assert.deepEqual(
    buildProtectedOrder({ side: "sell", entry: 100, stopLoss: 110, takeProfit: 80, quantity: 1 }),
    { side: "sell", entry: 100, stopLoss: 110, takeProfit: 80, quantity: 1, riskReward: "1:2" }
  );
});

test("caps position risk to a valid range", () => {
  assert.throws(() => calculatePositionSize({ balance: 1000, riskPercent: 6, entry: 100, stopLoss: 90 }));
  const result = calculatePositionSize({ balance: 1000, riskPercent: 1, entry: 100, stopLoss: 90 });
  assert.equal(result.riskAmount, 10);
  assert.equal(result.quantity, 1);
});

test("calculates short position size from stop distance", () => {
  const result = calculatePositionSize({
    balance: 1000,
    riskPercent: 1,
    entry: 100,
    stopLoss: 110,
    side: "sell"
  });
  assert.equal(result.riskAmount, 10);
  assert.equal(result.quantity, 1);
});

test("requires model agreement to return a directional consensus", () => {
  const result = consensus([
    { name: "a", direction: "bullish", confidence: 0.9 },
    { name: "b", direction: "bearish", confidence: 0.9 },
    { name: "c", direction: "neutral", confidence: 0.9 }
  ]);
  assert.equal(result.direction, "neutral");
});
