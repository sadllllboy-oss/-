import test from "node:test";
import assert from "node:assert/strict";
import { createTradingServer } from "../src/server.js";

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

test("server exposes state and protects live trading", async () => {
  const server = createTradingServer();
  const baseUrl = await listen(server);
  try {
    const stateResponse = await fetch(`${baseUrl}/api/state`);
    assert.equal(stateResponse.status, 200);
    const state = await stateResponse.json();
    assert.equal(state.symbol, "BTC/USDT");
    assert.ok(state.snapshot);

    const configResponse = await fetch(`${baseUrl}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exchange: "okx", riskPercent: 0.5 })
    });
    assert.equal(configResponse.status, 200);
    const config = await configResponse.json();
    assert.equal(config.config.exchange, "okx");
    assert.equal(config.config.riskPercent, 0.5);

    const liveResponse = await fetch(`${baseUrl}/api/trade/live`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    assert.equal(liveResponse.status, 409);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
  }
});
