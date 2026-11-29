// Smart Solar Dryer Minimal Dashboard — Connected to Firebase Realtime Database
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import { getDatabase, ref, onValue, set } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-database.js";

// 1. Firebase Configuration
const firebaseConfig = {
  apiKey: "AIzaSyAsTEIrYZ9J84YshhJbSmZOGxKRQ7p0Mqw",
  authDomain: "dht-test-19700.firebaseapp.com",
  databaseURL: "https://dht-test-19700-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "dht-test-19700",
  storageBucket: "dht-test-19700.firebasestorage.app",
  messagingSenderId: "362331287729",
  appId: "1:362331287729:web:6d2e78a2ed5f8397f57290"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

// Load persisted history from localStorage (max 60 readings)
const HISTORY_STORAGE_KEY = 'smart_dryer_sensor_history_v1';
const MAX_HISTORY_POINTS = 60;

function loadStoredHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-MAX_HISTORY_POINTS) : [];
  } catch {
    return [];
  }
}

function saveStoredHistory(items) {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(-MAX_HISTORY_POINTS)));
  } catch {
    // Ignore storage quota errors
  }
}

// Application State
const state = {
  hasFirebaseData: false,
  currentTemp: null,
  currentHum: null,
  minTemp: null,
  maxTemp: null,
  minHum: null,
  maxHum: null,
  lampsOn: false, // Controlled by 1 button -> /relays/ch1
  fansOn: false,  // Controlled by 1 button -> /relays/ch2
  relayValueFormat: 'boolean', // Adapts to boolean (true/false) or number (1/0)
  history: loadStoredHistory(), // [{ time, label, temp, hum }]
  activeModalTab: 'temp'
};

// Recompute min/max from stored history if available
for (const entry of state.history) {
  if (typeof entry.temp === 'number') {
    state.minTemp = state.minTemp === null ? entry.temp : Math.min(state.minTemp, entry.temp);
    state.maxTemp = state.maxTemp === null ? entry.temp : Math.max(state.maxTemp, entry.temp);
  }
  if (typeof entry.hum === 'number') {
    state.minHum = state.minHum === null ? entry.hum : Math.min(state.minHum, entry.hum);
    state.maxHum = state.maxHum === null ? entry.hum : Math.max(state.maxHum, entry.hum);
  }
}

// DOM Elements
const connectionPillEl = document.getElementById('connectionPill');
const connectionTextEl = document.getElementById('connectionText');
const cabinetSummaryBadgeEl = document.getElementById('cabinetSummaryBadge');

const svgLampsGroupEl = document.getElementById('svgLampsGroup');
const svgFansGroupEl = document.getElementById('svgFansGroup');
const chamberGlowRectEl = document.getElementById('chamberGlowRect');

const lampsControlBtnEl = document.getElementById('lampsControlBtn');
const lampsBtnSubEl = document.getElementById('lampsBtnSub');
const lampsBtnPillEl = document.getElementById('lampsBtnPill');

const fansControlBtnEl = document.getElementById('fansControlBtn');
const fansBtnSubEl = document.getElementById('fansBtnSub');
const fansBtnPillEl = document.getElementById('fansBtnPill');

const tempCardBtnEl = document.getElementById('tempCardBtn');
const tempValueEl = document.getElementById('tempValue');
const tempMinMaxTextEl = document.getElementById('tempMinMaxText');

const humCardBtnEl = document.getElementById('humCardBtn');
const humValueEl = document.getElementById('humValue');
const humStatusTextEl = document.getElementById('humStatusText');

const errorMonitorCardEl = document.getElementById('errorMonitorCard');
const errorBoxEl = document.getElementById('errorBox');

// Modal Dialog Elements
const historyDialogEl = document.getElementById('historyDialog');
const historyDialogTitleEl = document.getElementById('historyDialogTitle');
const historyDialogSubEl = document.getElementById('historyDialogSub');
const dialogTabs = document.querySelectorAll('.dialog-tab');
const statCurrentEl = document.getElementById('statCurrent');
const statMinEl = document.getElementById('statMin');
const statMaxEl = document.getElementById('statMax');
const statAvgEl = document.getElementById('statAvg');
const historyChartSvgEl = document.getElementById('historyChartSvg');
const chartEmptyNoticeEl = document.getElementById('chartEmptyNotice');
const chartTooltipEl = document.getElementById('chartTooltip');
const historyCountTextEl = document.getElementById('historyCountText');
const clearHistoryBtnEl = document.getElementById('clearHistoryBtn');

function parseRelayBool(val) {
  if (typeof val === 'number') {
    state.relayValueFormat = 'number';
    return val === 1;
  }
  if (typeof val === 'string') {
    const upper = val.trim().toUpperCase();
    if (upper === '1' || upper === '0') state.relayValueFormat = 'number';
    return upper === 'TRUE' || upper === 'ON' || upper === '1';
  }
  state.relayValueFormat = 'boolean';
  return Boolean(val);
}

function formatRelayOut(isOn) {
  return state.relayValueFormat === 'number' ? (isOn ? 1 : 0) : Boolean(isOn);
}

function getHumidityDescription(hum) {
  if (hum < 30) return 'อากาศแห้งดีมาก (พร้อมเก็บ)';
  if (hum < 50) return 'ความชื้นต่ำ กำลังแห้งได้ที่';
  if (hum < 70) return 'ความชื้นปานกลาง';
  return 'ความชื้นสูง (กำลังระบายความชื้น)';
}

function updateUI() {
  // Cabinet Summary Badge
  const activeParts = [];
  if (state.lampsOn) activeParts.push('หลอดไฟ 3 หลอดเปิด');
  if (state.fansOn) activeParts.push('พัดลม 2 ตัวทำงาน');

  cabinetSummaryBadgeEl.textContent =
    activeParts.length > 0 ? activeParts.join(' • ') : 'สแตนด์บาย • อุปกรณ์ปิดอยู่';
  cabinetSummaryBadgeEl.classList.toggle('is-active', activeParts.length > 0);

  // Cabinet SVG Model Animations
  svgLampsGroupEl.dataset.active = String(state.lampsOn);
  svgLampsGroupEl.setAttribute('aria-pressed', String(state.lampsOn));
  chamberGlowRectEl.classList.toggle('is-lit', state.lampsOn);

  svgFansGroupEl.dataset.active = String(state.fansOn);
  svgFansGroupEl.setAttribute('aria-pressed', String(state.fansOn));

  // Lamps Control Button (1 button -> 3 bulbs)
  lampsControlBtnEl.setAttribute('aria-pressed', String(state.lampsOn));
  lampsBtnPillEl.textContent = state.lampsOn ? 'ON' : 'OFF';
  lampsBtnSubEl.textContent = state.lampsOn
    ? 'Relay CH1 • กำลังให้ความร้อน'
    : 'Relay CH1 • ปิดอยู่ (OFF)';

  // Fans Control Button (1 button -> 2 fans)
  fansControlBtnEl.setAttribute('aria-pressed', String(state.fansOn));
  fansBtnPillEl.textContent = state.fansOn ? 'ON' : 'OFF';
  fansBtnSubEl.textContent = state.fansOn
    ? 'Relay CH2 • กำลังระบายอากาศ'
    : 'Relay CH2 • ปิดอยู่ (OFF)';

  // Temperature Card
  tempValueEl.textContent =
    state.currentTemp !== null ? state.currentTemp.toFixed(1) : '--.-';
  if (state.minTemp !== null && state.maxTemp !== null) {
    tempMinMaxTextEl.textContent = `ต่ำสุด ${state.minTemp.toFixed(1)}°C • สูงสุด ${state.maxTemp.toFixed(1)}°C`;
  } else {
    tempMinMaxTextEl.textContent = 'ต่ำสุด --°C • สูงสุด --°C';
  }

  // Humidity Card
  humValueEl.textContent =
    state.currentHum !== null ? state.currentHum.toFixed(1) : '--.-';
  humStatusTextEl.textContent =
    state.currentHum !== null
      ? getHumidityDescription(state.currentHum)
      : 'รอรับค่าจาก Firebase...';
}

// ============================================================================
// 2. Historical Chart Modal (<dialog>) Rendering
// ============================================================================
function renderHistoryChart() {
  const isTemp = state.activeModalTab === 'temp';
  const unit = isTemp ? '°C' : '%';
  const accentColor = isTemp ? '#d97706' : '#0284c7';
  const fillColor = isTemp ? 'rgba(217, 119, 6, 0.14)' : 'rgba(2, 132, 199, 0.14)';

  historyDialogTitleEl.textContent = isTemp
    ? 'กราฟอุณหภูมิย้อนหลัง'
    : 'กราฟความชื้นสัมพัทธ์ย้อนหลัง';
  historyDialogSubEl.textContent = isTemp
    ? 'Path: /Sensor/Temperature • อัปเดตแบบ Real-time'
    : 'Path: /Sensor/Humidity • อัปเดตแบบ Real-time';

  dialogTabs.forEach((tab) => {
    tab.setAttribute('aria-selected', String(tab.dataset.tab === state.activeModalTab));
  });

  const points = state.history
    .map((item) => ({
      label: item.label,
      val: isTemp ? item.temp : item.hum
    }))
    .filter((pt) => typeof pt.val === 'number' && !Number.isNaN(pt.val));

  historyCountTextEl.textContent = `${points.length} จุดข้อมูลล่าสุด`;
  chartTooltipEl.hidden = true;

  if (points.length === 0) {
    statCurrentEl.textContent = '--';
    statMinEl.textContent = '--';
    statMaxEl.textContent = '--';
    statAvgEl.textContent = '--';
    historyChartSvgEl.innerHTML = '';
    chartEmptyNoticeEl.hidden = false;
    return;
  }

  chartEmptyNoticeEl.hidden = true;

  const vals = points.map((p) => p.val);
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const avgVal = vals.reduce((a, b) => a + b, 0) / vals.length;
  const latestVal = vals[vals.length - 1];

  statCurrentEl.textContent = `${latestVal.toFixed(1)} ${unit}`;
  statMinEl.textContent = `${minVal.toFixed(1)} ${unit}`;
  statMaxEl.textContent = `${maxVal.toFixed(1)} ${unit}`;
  statAvgEl.textContent = `${avgVal.toFixed(1)} ${unit}`;

  // SVG Chart Geometry (viewBox 640x240)
  const W = 640;
  const H = 240;
  const padL = 48;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const spread = maxVal - minVal;
  const yMin = spread < 2 ? Math.floor(minVal - 2) : Math.floor(minVal - spread * 0.15);
  const yMax = spread < 2 ? Math.ceil(maxVal + 2) : Math.ceil(maxVal + spread * 0.15);
  const yRange = Math.max(1, yMax - yMin);

  const coords = points.map((pt, i) => {
    const x = points.length === 1 ? padL + plotW / 2 : padL + (i / (points.length - 1)) * plotW;
    const y = padT + plotH - ((pt.val - yMin) / yRange) * plotH;
    return { x, y, val: pt.val, label: pt.label };
  });

  // Build Horizontal Grid & Y-Axis Labels (4 steps)
  let gridHtml = '';
  for (let s = 0; s <= 4; s++) {
    const gy = padT + (s / 4) * plotH;
    const gVal = yMax - (s / 4) * yRange;
    gridHtml += `
      <line x1="${padL}" y1="${gy.toFixed(1)}" x2="${W - padR}" y2="${gy.toFixed(1)}" stroke="#e3e6ea" stroke-dasharray="3 3" stroke-width="1"/>
      <text x="${padL - 8}" y="${(gy + 4).toFixed(1)}" text-anchor="end" fill="#848e9c" font-family="JetBrains Mono, monospace" font-size="11">${gVal.toFixed(0)}</text>
    `;
  }

  // Build X-Axis Labels (start, middle, end)
  const xLabelIndices =
    coords.length === 1
      ? [0]
      : coords.length === 2
        ? [0, 1]
        : [0, Math.floor((coords.length - 1) / 2), coords.length - 1];

  let xAxisHtml = '';
  xLabelIndices.forEach((idx) => {
    const c = coords[idx];
    xAxisHtml += `<text x="${c.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#848e9c" font-family="JetBrains Mono, monospace" font-size="10.5">${c.label}</text>`;
  });

  // Line & Area Paths
  let pathHtml = '';
  if (coords.length > 1) {
    const lineD = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const areaD = `${lineD} L${coords[coords.length - 1].x.toFixed(1)},${padT + plotH} L${coords[0].x.toFixed(1)},${padT + plotH} Z`;

    pathHtml = `
      <path d="${areaD}" fill="${fillColor}"/>
      <path d="${lineD}" fill="none" stroke="${accentColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    `;
  } else {
    // Single data point reference line
    pathHtml = `
      <line x1="${padL}" y1="${coords[0].y.toFixed(1)}" x2="${W - padR}" y2="${coords[0].y.toFixed(1)}" stroke="${accentColor}" stroke-opacity="0.35" stroke-dasharray="5 5" stroke-width="1.5"/>
    `;
  }

  // Interactive Data Dots
  const dotsHtml = coords
    .map(
      (c, i) => `
      <circle
        class="chart-dot"
        data-index="${i}"
        cx="${c.x.toFixed(1)}"
        cy="${c.y.toFixed(1)}"
        r="${coords.length > 25 ? 3.5 : 4.5}"
        fill="#ffffff"
        stroke="${accentColor}"
        stroke-width="2.2"
        style="cursor: pointer;"
      />`
    )
    .join('');

  historyChartSvgEl.innerHTML = `${gridHtml}${xAxisHtml}${pathHtml}${dotsHtml}`;

  // Attach hover tooltip listeners on dots
  historyChartSvgEl.querySelectorAll('.chart-dot').forEach((dot) => {
    dot.addEventListener('pointerenter', () => {
      const idx = Number(dot.dataset.index);
      const pt = coords[idx];
      if (!pt) return;
      const svgRect = historyChartSvgEl.getBoundingClientRect();
      const leftPct = (pt.x / W) * 100;
      const topPx = (pt.y / H) * svgRect.height;

      chartTooltipEl.textContent = `${pt.label} • ${pt.val.toFixed(1)} ${unit}`;
      chartTooltipEl.style.left = `${leftPct}%`;
      chartTooltipEl.style.top = `${topPx}px`;
      chartTooltipEl.hidden = false;
    });
    dot.addEventListener('pointerleave', () => {
      chartTooltipEl.hidden = true;
    });
  });
}

function openHistoryModal(sensorTab) {
  state.activeModalTab = sensorTab;
  renderHistoryChart();
  if (!historyDialogEl.open) {
    historyDialogEl.showModal();
  }
}

// Fallback light-dismiss for browsers without native closedby="any"
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  historyDialogEl.addEventListener('pointerdown', (e) => {
    pressedOutside = outside(e, historyDialogEl);
  });
  historyDialogEl.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e, historyDialogEl)) {
      historyDialogEl.close();
    }
  });
}

historyDialogEl.addEventListener('close', () => {
  historyDialogEl.returnValue = '';
  chartTooltipEl.hidden = true;
});

tempCardBtnEl.addEventListener('click', () => openHistoryModal('temp'));
humCardBtnEl.addEventListener('click', () => openHistoryModal('hum'));

dialogTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    state.activeModalTab = tab.dataset.tab;
    renderHistoryChart();
  });
});

clearHistoryBtnEl.addEventListener('click', () => {
  state.history = [];
  saveStoredHistory(state.history);
  renderHistoryChart();
});

// ============================================================================
// 3. Firebase Realtime Database Listeners (/Sensor, /relays, /system/lastError)
// ============================================================================
const sensorRef = ref(db, '/Sensor');

onValue(
  sensorRef,
  (snapshot) => {
    const data = snapshot.val();
    const now = new Date();
    const nowStr = now.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });

    if (!data) {
      connectionPillEl.dataset.state = 'connecting';
      connectionTextEl.textContent = 'เชื่อมต่อแล้ว • รอข้อมูลที่ /Sensor';
      return;
    }

    const rawTemp = data.Temperature ?? data.temperature;
    const rawHum = data.Humidity ?? data.humidity;

    let updatedTemp = null;
    let updatedHum = null;

    if (rawTemp !== undefined && rawTemp !== null && !Number.isNaN(Number(rawTemp))) {
      updatedTemp = Number(rawTemp);
      state.currentTemp = updatedTemp;
      state.minTemp = state.minTemp === null ? updatedTemp : Math.min(state.minTemp, updatedTemp);
      state.maxTemp = state.maxTemp === null ? updatedTemp : Math.max(state.maxTemp, updatedTemp);
      state.hasFirebaseData = true;
    }

    if (rawHum !== undefined && rawHum !== null && !Number.isNaN(Number(rawHum))) {
      updatedHum = Number(rawHum);
      state.currentHum = updatedHum;
      state.minHum = state.minHum === null ? updatedHum : Math.min(state.minHum, updatedHum);
      state.maxHum = state.maxHum === null ? updatedHum : Math.max(state.maxHum, updatedHum);
      state.hasFirebaseData = true;
    }

    if (updatedTemp !== null || updatedHum !== null) {
      const lastEntry = state.history[state.history.length - 1];
      const shouldAppend =
        !lastEntry ||
        now.getTime() - lastEntry.time >= 2000 ||
        lastEntry.temp !== updatedTemp ||
        lastEntry.hum !== updatedHum;

      if (shouldAppend) {
        state.history.push({
          time: now.getTime(),
          label: nowStr,
          temp: updatedTemp ?? state.currentTemp,
          hum: updatedHum ?? state.currentHum
        });
        if (state.history.length > MAX_HISTORY_POINTS) {
          state.history.shift();
        }
        saveStoredHistory(state.history);
      }
    }

    connectionPillEl.dataset.state = 'connected';
    connectionTextEl.textContent = `Firebase ออนไลน์ • อัปเดต ${nowStr}`;

    updateUI();
    if (historyDialogEl.open) {
      renderHistoryChart();
    }
  },
  (error) => {
    console.error('Firebase Sensor Read Error:', error);
    connectionPillEl.dataset.state = 'error';
    connectionTextEl.textContent = `เชื่อมต่อ Firebase ไม่สำเร็จ (${error.code || 'Error'})`;
  }
);

// Relay Channels: /relays/ch1 (3 Lamps) & /relays/ch2 (2 Fans)
const relayCh1Ref = ref(db, 'relays/ch1');
const relayCh2Ref = ref(db, 'relays/ch2');

onValue(relayCh1Ref, (snapshot) => {
  if (snapshot.exists()) {
    state.lampsOn = parseRelayBool(snapshot.val());
    updateUI();
  }
});

onValue(relayCh2Ref, (snapshot) => {
  if (snapshot.exists()) {
    state.fansOn = parseRelayBool(snapshot.val());
    updateUI();
  }
});

async function toggleLamps() {
  const nextState = !state.lampsOn;
  state.lampsOn = nextState;
  updateUI();
  try {
    await set(relayCh1Ref, formatRelayOut(nextState));
  } catch (err) {
    console.error('Failed to update /relays/ch1:', err);
  }
}

async function toggleFans() {
  const nextState = !state.fansOn;
  state.fansOn = nextState;
  updateUI();
  try {
    await set(relayCh2Ref, formatRelayOut(nextState));
  } catch (err) {
    console.error('Failed to update /relays/ch2:', err);
  }
}

// Unified Control Buttons
lampsControlBtnEl.addEventListener('click', toggleLamps);
fansControlBtnEl.addEventListener('click', toggleFans);

// Direct Click & Keyboard Interactions on the Cabinet SVG Model
svgLampsGroupEl.addEventListener('click', toggleLamps);
svgLampsGroupEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    toggleLamps();
  }
});

svgFansGroupEl.addEventListener('click', toggleFans);
svgFansGroupEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    toggleFans();
  }
});

// Monitor Firebase WebSocket connection state (.info/connected)
const connectedRef = ref(db, '.info/connected');
onValue(connectedRef, (snap) => {
  if (snap.val() === false && state.hasFirebaseData) {
    connectionPillEl.dataset.state = 'connecting';
    connectionTextEl.textContent = 'สัญญาณขาดหาย • กำลังเชื่อมต่อใหม่...';
  }
});

// Listen to ESP32 Status & Error Monitor: /system/lastError
const lastErrorRef = ref(db, '/system/lastError');

onValue(
  lastErrorRef,
  (snapshot) => {
    const rawVal = snapshot.val();
    const text = rawVal ? String(rawVal).trim() : 'ปกติ (ไม่มีข้อความ Error)';
    errorBoxEl.textContent = text;

    const isClean =
      !rawVal ||
      text === 'ปกติ (ไม่มีข้อความ Error)' ||
      /^(ok|none|normal|no error|0|-)$/i.test(text);

    errorMonitorCardEl.dataset.status = isClean ? 'ok' : 'error';
  },
  (error) => {
    errorBoxEl.textContent = `อ่านค่า /system/lastError ไม่สำเร็จ (${error.code || 'Error'})`;
    errorMonitorCardEl.dataset.status = 'error';
  }
);

updateUI();
