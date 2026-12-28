import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMarket } from "../src/analysis.js";

test("analyzes more than 200 individual market criteria", () => {
  const points = Array.from({ length: 120 }, (_, index) =>
    100 + index * 0.12 + Math.sin(index / 4) * 2
  );
  const result = analyzeMarket(points, "swing", [
    { name: "public-bull", direction: "bullish", confidence: 0.8 }
  ]);
  assert.ok(result.criteriaCount >= 200);
  assert.ok(["bullish", "bearish", "neutral"].includes(result.direction));
});

test("trading styles change lookback and threshold", () => {
  const points = Array.from({ length: 120 }, (_, index) =>
    100 + index * 0.05 + Math.sin(index / 3) * 1.5
  );
  const scalping = analyzeMarket(points, "scalping");
  const swing = analyzeMarket(points, "swing");
  assert.ok(scalping.lookback < swing.lookback);
  assert.ok(scalping.threshold < swing.threshold);
});
