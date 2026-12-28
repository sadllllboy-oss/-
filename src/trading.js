export const TRADING_STYLES = Object.freeze({
  SCALPING: "scalping",
  DAY: "day",
  SWING: "swing"
});

export function validateRisk({ entry, stopLoss, takeProfit, riskReward = 2 }) {
  if (![entry, stopLoss, takeProfit].every(Number.isFinite)) {
    throw new Error("Entry, stop loss, and take profit must be finite numbers.");
  }
  if (entry <= 0 || stopLoss <= 0 || takeProfit <= 0) {
    throw new Error("Trading prices must be positive.");
  }
  if (takeProfit <= entry) {
    throw new Error("Take profit must be above entry for a long position.");
  }
  if (stopLoss >= entry) {
    throw new Error("Stop loss must be below entry for a long position.");
  }
  const stopDistance = entry - stopLoss;
  const rewardDistance = takeProfit - entry;
  const actualReward = rewardDistance / stopDistance;
  if (Math.abs(actualReward - riskReward) > 0.01) {
    throw new Error(`Risk/reward must be 1:${riskReward}; got 1:${actualReward.toFixed(2)}.`);
  }
  return { stopDistance, rewardDistance, riskReward: actualReward };
}

export function buildProtectedOrder({ side = "buy", entry, stopLoss, takeProfit, quantity }) {
  if (!["buy", "sell"].includes(side)) throw new Error("Unsupported side.");
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Quantity must be positive.");

  if (side === "buy") {
    validateRisk({ entry, stopLoss, takeProfit });
  } else {
    if (takeProfit >= entry) throw new Error("Take profit must be below entry for a short position.");
    if (stopLoss <= entry) throw new Error("Stop loss must be above entry for a short position.");
    const stopDistance = stopLoss - entry;
    const rewardDistance = entry - takeProfit;
    if (Math.abs(rewardDistance / stopDistance - 2) > 0.01) {
      throw new Error("Risk/reward must be 1:2.");
    }
  }
  return Object.freeze({
    side,
    entry,
    stopLoss,
    takeProfit,
    quantity,
    riskReward: "1:2"
  });
}

export function calculatePositionSize({ balance, riskPercent, entry, stopLoss, side = "buy" }) {
  if (!Number.isFinite(balance) || balance <= 0) throw new Error("Balance must be positive.");
  if (!Number.isFinite(riskPercent) || riskPercent <= 0 || riskPercent > 5) {
    throw new Error("Risk per trade must be greater than 0% and at most 5%.");
  }
  if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || entry <= 0 || stopLoss <= 0) {
    throw new Error("Valid entry and stop-loss prices are required.");
  }
  if (side === "buy" && stopLoss >= entry) throw new Error("Stop loss must be below entry.");
  if (side === "sell" && stopLoss <= entry) throw new Error("Stop loss must be above entry.");
  const riskAmount = balance * riskPercent / 100;
  const riskDistance = side === "sell" ? stopLoss - entry : entry - stopLoss;
  const quantity = riskAmount / riskDistance;
  return { quantity, riskAmount };
}

export function consensus(models, weights) {
  if (!Array.isArray(models) || models.length === 0) throw new Error("At least one model is required.");
  let weightedScore = 0;
  let totalWeight = 0;
  const votes = {};

  for (const model of models) {
    if (!Number.isFinite(model.confidence) || model.confidence < 0 || model.confidence > 1) {
      throw new Error(`Invalid confidence for ${model.name}.`);
    }
    if (!["bullish", "bearish", "neutral"].includes(model.direction)) {
      throw new Error(`Invalid direction for ${model.name}.`);
    }
    const weight = weights?.[model.name] ?? 1;
    const directionValue = model.direction === "bullish" ? 1 : model.direction === "bearish" ? -1 : 0;
    weightedScore += directionValue * model.confidence * weight;
    totalWeight += model.confidence * weight;
    votes[model.name] = { direction: model.direction, confidence: model.confidence };
  }

  const raw = totalWeight === 0 ? 0 : weightedScore / totalWeight;
  const direction = raw > 0.22 ? "bullish" : raw < -0.22 ? "bearish" : "neutral";
  return {
    direction,
    score: Number(raw.toFixed(4)),
    agreement: models.filter((model) => model.direction === direction).length / models.length,
    votes
  };
}

export function createDemoSnapshot() {
  const base = 67240;
  const points = [];
  let price = base - 920;
  for (let index = 0; index < 48; index += 1) {
    const wave = Math.sin(index / 3.1) * 210;
    const trend = index * 22;
    price = base - 920 + trend + wave;
    points.push(Number(price.toFixed(2)));
  }

  const models = [
    { name: "market-regime", direction: "bullish", confidence: 0.82 },
    { name: "momentum", direction: "bullish", confidence: 0.76 },
    { name: "public-flow", direction: "bullish", confidence: 0.64 },
    { name: "microstructure", direction: "neutral", confidence: 0.58 },
    { name: "sentiment", direction: "bullish", confidence: 0.69 }
  ];
  const result = consensus(models);
  const entry = points.at(-1);
  const stopLoss = entry - 320;
  const takeProfit = entry + 640;
  const order = buildProtectedOrder({ entry, stopLoss, takeProfit, quantity: 0.001 });

  return {
    symbol: "BTC/USDT",
    exchange: "Demo",
    price: entry,
    change24h: 2.84,
    points,
    consensus: result,
    models,
    order,
    generatedAt: new Date().toISOString()
  };
}
