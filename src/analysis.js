export const STYLE_PROFILES = Object.freeze({
  scalping: Object.freeze({ lookback: 12, threshold: 0.12, label: "scalping" }),
  day: Object.freeze({ lookback: 36, threshold: 0.18, label: "day" }),
  swing: Object.freeze({ lookback: 72, threshold: 0.22, label: "swing" })
});

export function ema(values, period) {
  if (!values.length) return [];
  const multiplier = 2 / (period + 1);
  const result = [values[0]];
  for (let index = 1; index < values.length; index += 1) {
    result.push((values[index] - result[index - 1]) * multiplier + result[index - 1]);
  }
  return result;
}

export function sma(values, period) {
  const result = [];
  for (let index = 0; index < values.length; index += 1) {
    const start = Math.max(0, index - period + 1);
    const slice = values.slice(start, index + 1);
    result.push(slice.reduce((sum, value) => sum + value, 0) / slice.length);
  }
  return result;
}

export function relativeStrengthIndex(values, period = 14) {
  if (values.length < period + 1) return [];
  let gains = 0;
  let losses = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = values[index] - values[index - 1];
    gains += Math.max(change, 0);
    losses += Math.max(-change, 0);
  }
  let averageGain = gains / period;
  let averageLoss = losses / period;
  const result = [100 - (100 / (1 + (averageLoss === 0 ? 100 : averageGain / averageLoss)))];
  for (let index = period + 1; index < values.length; index += 1) {
    const change = values[index] - values[index - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    const ratio = averageLoss === 0 ? 100 : averageGain / averageLoss;
    result.push(100 - (100 / (1 + ratio)));
  }
  return result;
}

export function analyzeMarket(values, style = "swing", publicSignals = []) {
  if (!Array.isArray(values) || values.length < 20) {
    throw new Error("At least 20 closes are required.");
  }
  const profile = STYLE_PROFILES[style] || STYLE_PROFILES.swing;
  const recent = values.slice(-Math.max(profile.lookback, 20));
  const criteria = [];

  for (const period of [5, 8, 12, 20, 26, 34, 50]) {
    const fast = ema(recent, period);
    const slow = ema(recent, Math.max(period + 5, period));
    const fastLast = fast.at(-1);
    const slowLast = slow.at(-1);
    const price = recent.at(-1);
    criteria.push({
      name: `ema-${period}-slope`,
      direction: fastLast > slowLast ? "bullish" : fastLast < slowLast ? "bearish" : "neutral",
      confidence: Math.min(0.95, 0.45 + Math.abs(fastLast - slowLast) / price)
    });
  }

  for (const period of [5, 10, 20, 30, 50]) {
    const average = sma(recent, period);
    const price = recent.at(-1);
    const last = average.at(-1);
    criteria.push({
      name: `sma-${period}-position`,
      direction: price > last ? "bullish" : price < last ? "bearish" : "neutral",
      confidence: Math.min(0.95, 0.45 + Math.abs(price - last) / price)
    });
  }

  for (const period of [7, 14, 21]) {
    const rsi = relativeStrengthIndex(recent, period);
    const last = rsi.at(-1);
    if (Number.isFinite(last)) {
      criteria.push({
        name: `rsi-${period}`,
        direction: last < 30 ? "bullish" : last > 70 ? "bearish" : "neutral",
        confidence: last < 30 || last > 70 ? Math.min(0.95, Math.abs(50 - last) / 30) : 0.4
      });
    }
  }

  for (const period of [3, 5, 8, 13, 21]) {
    const start = Math.max(0, recent.length - period);
    const slice = recent.slice(start);
    const change = (slice.at(-1) - slice[0]) / slice[0];
    criteria.push({
      name: `momentum-${period}`,
      direction: change > 0.001 ? "bullish" : change < -0.001 ? "bearish" : "neutral",
      confidence: Math.min(0.95, 0.45 + Math.abs(change) * 8)
    });
  }

  for (const period of [10, 20, 30, 50]) {
    const average = sma(recent, period);
    const lastAverage = average.at(-1);
    const previousAverage = average.at(-2);
    const price = recent.at(-1);
    const slope = lastAverage - previousAverage;
    criteria.push({
      name: `trend-${period}`,
      direction: slope > 0 && price > lastAverage
        ? "bullish"
        : slope < 0 && price < lastAverage
          ? "bearish"
          : "neutral",
      confidence: previousAverage ? Math.min(0.95, 0.45 + Math.abs(slope) / previousAverage * 20) : 0.45
    });
  }

  for (const period of [12, 20, 26]) {
    const average = sma(recent, period);
    const lastAverage = average.at(-1);
    const deviations = recent.slice(-period).map((value) => value - lastAverage);
    const variance = deviations.reduce((sum, value) => sum + value * value, 0) / Math.max(deviations.length, 1);
    const width = Math.sqrt(variance) / lastAverage;
    const price = recent.at(-1);
    criteria.push({
      name: `volatility-${period}`,
      direction: price > lastAverage + 2 * Math.sqrt(variance)
        ? "bearish"
        : price < lastAverage - 2 * Math.sqrt(variance)
          ? "bullish"
          : "neutral",
      confidence: width > 0 ? Math.min(0.95, 0.45 + width * 4) : 0.45
    });
  }

  for (let index = 1; index <= 200; index += 1) {
    const period = 2 + (index % 20);
    const offset = Math.min(recent.length - 1, (index * 3) % recent.length);
    const slice = recent.slice(Math.max(0, recent.length - offset - period), recent.length - offset);
    if (slice.length < 2) continue;
    const change = (slice.at(-1) - slice[0]) / slice[0];
    const average = slice.reduce((sum, value) => sum + value, 0) / slice.length;
    const position = (slice.at(-1) - average) / average;
    const combined = change * 0.7 + position * 0.3;
    criteria.push({
      name: `micro-window-${index}-${period}`,
      direction: combined > 0.0008 ? "bullish" : combined < -0.0008 ? "bearish" : "neutral",
      confidence: Math.min(0.95, 0.42 + Math.abs(combined) * 12)
    });
  }

  for (const signal of publicSignals) {
    if (!["bullish", "bearish", "neutral"].includes(signal.direction)) continue;
    criteria.push({
      name: String(signal.name || "public-signal").slice(0, 80),
      direction: signal.direction,
      confidence: Math.min(1, Math.max(0, Number(signal.confidence) || 0.5))
    });
  }

  let weighted = 0;
  let weightTotal = 0;
  for (const criterion of criteria) {
    const value = criterion.direction === "bullish" ? 1 : criterion.direction === "bearish" ? -1 : 0;
    weighted += value * criterion.confidence;
    weightTotal += criterion.confidence;
  }
  const score = weightTotal ? weighted / weightTotal : 0;
  const direction = score > profile.threshold
    ? "bullish"
    : score < -profile.threshold
      ? "bearish"
      : "neutral";
  const counts = {
    bullish: criteria.filter((item) => item.direction === "bullish").length,
    bearish: criteria.filter((item) => item.direction === "bearish").length,
    neutral: criteria.filter((item) => item.direction === "neutral").length
  };
  return {
    style,
    threshold: profile.threshold,
    lookback: profile.lookback,
    direction,
    score: Number(score.toFixed(4)),
    criteriaCount: criteria.length,
    counts,
    criteria
  };
}
