const formatMoney = (value) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);

const $ = (selector) => document.querySelector(selector);
let state = null;

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove("show"), 2600);
}

function drawChart(points) {
  const canvas = $("#chart");
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = rect.width * ratio;
  canvas.height = rect.height * ratio;
  const context = canvas.getContext("2d");
  context.scale(ratio, ratio);

  const width = rect.width;
  const height = rect.height;
  const padding = 10;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;

  context.clearRect(0, 0, width, height);
  context.strokeStyle = "rgba(141,160,186,.10)";
  context.lineWidth = 1;
  for (let index = 0; index <= 4; index += 1) {
    const y = padding + ((height - padding * 2) / 4) * index;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }

  const gradient = context.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, "rgba(66,214,200,.32)");
  gradient.addColorStop(1, "rgba(66,214,200,0)");
  context.beginPath();
  points.forEach((point, index) => {
    const x = (index / (points.length - 1)) * width;
    const y = height - padding - ((point - min) / range) * (height - padding * 2);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.lineTo(width, height);
  context.lineTo(0, height);
  context.closePath();
  context.fillStyle = gradient;
  context.fill();

  context.beginPath();
  points.forEach((point, index) => {
    const x = (index / (points.length - 1)) * width;
    const y = height - padding - ((point - min) / range) * (height - padding * 2);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.strokeStyle = "#42d6c8";
  context.lineWidth = 2;
  context.stroke();
}

function render(snapshot) {
  $("#symbol").textContent = snapshot.symbol;
  $("#price").textContent = formatMoney(snapshot.price);
  $("#change").textContent = `${snapshot.change24h >= 0 ? "+" : ""}${snapshot.change24h.toFixed(2)}%`;
  $("#direction").textContent = snapshot.consensus.direction.toUpperCase();
  $("#score").textContent = snapshot.consensus.score >= 0
    ? `+${snapshot.consensus.score.toFixed(2)}`
    : snapshot.consensus.score.toFixed(2);
  $("#agreement").textContent = `${Math.round(snapshot.consensus.agreement * 100)}% согласны`;
  $("#criteriaCount").textContent =
    `${snapshot.consensus.analysis?.criteriaCount ?? 227} рыночных критериев`;

  const percentage = Math.max(8, Math.round(snapshot.consensus.agreement * 100));
  $("#scoreRing").style.background =
    `radial-gradient(circle, var(--panel) 56%, transparent 58%), conic-gradient(var(--cyan) ${percentage}%, var(--line) 0)`;

  $("#models").innerHTML = snapshot.models.map((model) => `
    <div class="model">
      <span>${model.name}</span>
      <span class="model-value">${Math.round(model.confidence * 100)}%</span>
      <div class="model-track"><i style="width:${Math.round(model.confidence * 100)}%"></i></div>
    </div>
  `).join("");

  $("#entry").textContent = formatMoney(snapshot.order.entry);
  $("#stopLoss").textContent = formatMoney(snapshot.order.stopLoss);
  $("#takeProfit").textContent = formatMoney(snapshot.order.takeProfit);
  drawChart(snapshot.points);
}

function renderHistory(trades) {
  $("#tradeCount").textContent = `${trades.length} ${trades.length === 1 ? "сделка" : "сделок"}`;
  if (!trades.length) {
    $("#history").className = "history-empty";
    $("#history").textContent = "Операции появятся после открытия сделки";
    return;
  }
  $("#history").className = "trade-list";
  $("#history").innerHTML = trades.slice().reverse().map((trade) => `
    <div class="trade-item">
      <strong>#${trade.id}</strong>
      <div>
        <strong>${trade.side.toUpperCase()} · ${trade.quantity.toFixed(5)}</strong><br>
        <span>Вход ${formatMoney(trade.entry)} · SL ${formatMoney(trade.stopLoss)} · TP ${formatMoney(trade.takeProfit)}</span>
      </div>
      <span>${trade.status}</span>
    </div>
  `).join("");
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body;
}

async function refresh() {
  state = await api("/api/state");
  render(state.snapshot);
  renderHistory(state.trades);
  $("#riskValue").textContent = `${state.riskPercent.toFixed(2)}%`;
  $("#riskControl").value = state.riskPercent;
  $("#pauseButton").textContent = state.paused ? "Возобновить" : "Пауза";
  document.querySelectorAll("[data-style]").forEach((button) => {
    button.classList.toggle("active", button.dataset.style === state.style);
  });
  $("#exchangeControl").value = state.exchange;
  $("#paperStatus").textContent = `Демо-баланс: ${formatMoney(state.paperBalance)}`;
}

$("#exchangeControl").addEventListener("change", async (event) => {
  try {
    await api("/api/config", {
      method: "POST",
      body: JSON.stringify({ exchange: event.target.value })
    });
    await refresh();
    toast(`Биржа: ${event.target.value}`);
  } catch (error) {
    toast(error.message);
  }
});

document.querySelectorAll("[data-style]").forEach((button) => {
  button.addEventListener("click", async () => {
    try {
      await api("/api/config", { method: "POST", body: JSON.stringify({ style: button.dataset.style }) });
      await refresh();
      toast("Стиль торговли обновлен");
    } catch (error) {
      toast(error.message);
    }
  });
});

$("#riskControl").addEventListener("change", async (event) => {
  try {
    await api("/api/config", { method: "POST", body: JSON.stringify({ riskPercent: Number(event.target.value) }) });
    await refresh();
    toast("Лимит риска обновлен");
  } catch (error) {
    toast(error.message);
  }
});

$("#pauseButton").addEventListener("click", async () => {
  try {
    await api("/api/config", { method: "POST", body: JSON.stringify({ paused: !state.paused }) });
    await refresh();
    toast(state.paused ? "Торговля на паузе" : "Торговля возобновлена");
  } catch (error) {
    toast(error.message);
  }
});

$("#paperTrade").addEventListener("click", async () => {
  try {
    const result = await api("/api/trade/paper", { method: "POST", body: "{}" });
    await refresh();
    toast(`Paper-сделка открыта: риск ${formatMoney(result.riskAmount)}`);
  } catch (error) {
    toast(error.message);
  }
});

$("#liveTrade").addEventListener("click", async () => {
  try {
    const status = await api("/api/live/status");
    if (!status.configured) {
      toast(`API-ключи для ${status.exchange} не настроены на сервере`);
      return;
    }
    if (!window.confirm(
      `Открыть реальную сделку на ${status.exchange}? Будет использован лимит риска ${state.riskPercent.toFixed(2)}% и обязательные SL/TP 1:2.`
    )) return;
    await api("/api/live/arm", {
      method: "POST",
      body: JSON.stringify({ confirmation: "I_UNDERSTAND_THE_RISK" })
    });
    const result = await api("/api/trade/live", { method: "POST", body: "{}" });
    await refresh();
    toast(`Live-сделка отправлена на ${result.exchange}`);
  } catch (error) {
    toast(error.message);
  }
});

window.addEventListener("resize", () => {
  if (state) drawChart(state.snapshot.points);
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

refresh().catch((error) => toast(error.message));
