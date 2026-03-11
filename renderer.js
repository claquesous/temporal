// ── Persistence ──────────────────────────────────────────────────────────────
const LAT_KEY = 'temporal-lat';
const LON_KEY = 'temporal-lon';

let lat = parseFloat(localStorage.getItem(LAT_KEY)) || 40.7128;
let lon = parseFloat(localStorage.getItem(LON_KEY)) || -74.006;

// ── Sun time cache ────────────────────────────────────────────────────────────
let sunCache = {};   // keyed by "YYYY-MM-DD"

async function fetchSunTimes(date) {
  const key = date.toISOString().slice(0, 10);
  if (sunCache[key]) return sunCache[key];
  const result = await window.electronAPI.getSunTimes(lat, lon, date.getTime());
  sunCache[key] = result;
  return result;
}

// Returns { sunrise, sunset } ms timestamps for today, yesterday, tomorrow
async function getSunData() {
  const now = new Date();
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  const tomorrow  = new Date(now); tomorrow.setDate(now.getDate() + 1);

  const [today, prev, next] = await Promise.all([
    fetchSunTimes(now),
    fetchSunTimes(yesterday),
    fetchSunTimes(tomorrow),
  ]);
  return { today, prev, next };
}

// ── Temporal time calculation ─────────────────────────────────────────────────
//
// The day is divided into 4 quarters anchored to real solar events:
//
//   6:00 AM = sunrise        (latitude-dependent)
//  12:00 PM = solar noon     (longitude-dependent — sun directly overhead)
//   6:00 PM = sunset         (latitude-dependent)
//  12:00 AM = solar nadir    (longitude-dependent — sun directly below)
//
// Each quarter spans exactly 6 temporal hours regardless of its real duration.
// suncalc's nadir(date) ≈ solarNoon(date) − 12 h, i.e. midnight going INTO
// that date. So today.nadir ≈ this morning's midnight,
// and next.nadir ≈ tonight's midnight.

function computeTemporalTime(nowMs, sunData) {
  const { today, next } = sunData;
  const sunriseMs  = today.sunrise;
  const noonMs     = today.solarNoon;
  const sunsetMs   = today.sunset;
  const morningMidnightMs = today.nadir;   // ≈ midnight that started today
  const eveningMidnightMs = next.nadir;    // ≈ midnight that ends today

  const H6  = 6  * 3_600_000;
  const H12 = 12 * 3_600_000;
  const H18 = 18 * 3_600_000;
  const H24 = 24 * 3_600_000;

  let fraction, temporalStartMs, temporalRangeMs, period;

  if (nowMs >= sunriseMs && nowMs < noonMs) {
    // Morning: 6 AM → 12 PM
    period = 'morning';
    fraction = (nowMs - sunriseMs) / (noonMs - sunriseMs);
    temporalStartMs = H6; temporalRangeMs = H6;

  } else if (nowMs >= noonMs && nowMs < sunsetMs) {
    // Afternoon: 12 PM → 6 PM
    period = 'afternoon';
    fraction = (nowMs - noonMs) / (sunsetMs - noonMs);
    temporalStartMs = H12; temporalRangeMs = H6;

  } else if (nowMs >= sunsetMs && nowMs < eveningMidnightMs) {
    // Evening: 6 PM → 12 AM
    period = 'evening';
    fraction = (nowMs - sunsetMs) / (eveningMidnightMs - sunsetMs);
    temporalStartMs = H18; temporalRangeMs = H6;

  } else if (nowMs >= eveningMidnightMs && nowMs < next.sunrise) {
    // Late night / pre-dawn (after tonight's midnight): 12 AM → 6 AM
    period = 'predawn';
    fraction = (nowMs - eveningMidnightMs) / (next.sunrise - eveningMidnightMs);
    temporalStartMs = 0; temporalRangeMs = H6;

  } else {
    // Before today's sunrise (after this morning's midnight): 12 AM → 6 AM
    period = 'predawn';
    const dur = sunriseMs - morningMidnightMs;
    fraction = dur > 0 ? (nowMs - morningMidnightMs) / dur : 0;
    temporalStartMs = 0; temporalRangeMs = H6;
  }

  fraction = Math.max(0, Math.min(1, fraction));
  const totalTemporalMs = ((temporalStartMs + fraction * temporalRangeMs) % H24 + H24) % H24;

  const h24  = Math.floor(totalTemporalMs / 3_600_000);
  const m    = Math.floor((totalTemporalMs % 3_600_000) / 60_000);
  const s    = Math.floor((totalTemporalMs % 60_000) / 1000);
  const ms   = totalTemporalMs % 1000;
  const h12  = h24 % 12 || 12;
  const ampm = h24 < 12 ? 'AM' : 'PM';
  const clockFraction = totalTemporalMs / H24;
  const isDaytime = period === 'morning' || period === 'afternoon';

  return { h24, h12, m, s, ms, ampm, clockFraction, isDaytime, period, fraction };
}

// ── Analog clock drawing ──────────────────────────────────────────────────────
const canvas = document.getElementById('clock');
const ctx    = canvas.getContext('2d');
const SIZE   = canvas.width;   // 300
const CX     = SIZE / 2;
const CY     = SIZE / 2;
const R      = SIZE / 2 - 10; // outer radius

function toAngle(frac12h) {
  // frac12h: 0 = 12 o'clock, 0.5 = 6 o'clock, wraps at 1
  return frac12h * 2 * Math.PI - Math.PI / 2;
}

function drawClock(temporal, sunData) {
  ctx.clearRect(0, 0, SIZE, SIZE);

  // ── Day / Night arc background ──
  // Top half (12→6 clockwise via 3) = temporal day 6AM–6PM
  // Bottom half (6→12 clockwise via 9) = temporal night 6PM–6AM

  // Day arc: from -π/2 (12) clockwise to π/2 (6)
  const dayGrad = ctx.createConicGradient(-Math.PI / 2, CX, CY);
  dayGrad.addColorStop(0,    'rgba(232,197,109,0.18)');
  dayGrad.addColorStop(0.25, 'rgba(232,197,109,0.08)');
  dayGrad.addColorStop(0.5,  'rgba(30,20,60,0.0)');
  dayGrad.addColorStop(0.75, 'rgba(30,20,60,0.0)');
  dayGrad.addColorStop(1,    'rgba(232,197,109,0.18)');

  ctx.beginPath();
  ctx.arc(CX, CY, R, 0, 2 * Math.PI);
  ctx.fillStyle = '#10101e';
  ctx.fill();

  // Day segment (top half, 6AM–6PM)
  ctx.beginPath();
  ctx.moveTo(CX, CY);
  ctx.arc(CX, CY, R - 2, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();
  ctx.fillStyle = 'rgba(232,197,109,0.07)';
  ctx.fill();

  // Night segment (bottom half, 6PM–6AM)
  ctx.beginPath();
  ctx.moveTo(CX, CY);
  ctx.arc(CX, CY, R - 2, Math.PI / 2, -Math.PI / 2);
  ctx.closePath();
  ctx.fillStyle = 'rgba(80,50,160,0.09)';
  ctx.fill();

  // Outer ring
  ctx.beginPath();
  ctx.arc(CX, CY, R, 0, 2 * Math.PI);
  ctx.strokeStyle = '#1e1e3a';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // ── Hour ticks ──
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * 2 * Math.PI - Math.PI / 2;
    const inner = i % 3 === 0 ? R - 14 : R - 9;
    ctx.beginPath();
    ctx.moveTo(CX + Math.cos(angle) * inner, CY + Math.sin(angle) * inner);
    ctx.lineTo(CX + Math.cos(angle) * (R - 2), CY + Math.sin(angle) * (R - 2));
    ctx.strokeStyle = i % 3 === 0 ? '#4a4a7a' : '#2a2a4a';
    ctx.lineWidth = i % 3 === 0 ? 2 : 1;
    ctx.stroke();
  }

  // ── Hour labels ──
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [num, frac] of [[12, 0], [3, 0.25], [6, 0.5], [9, 0.75]]) {
    const a = frac * 2 * Math.PI - Math.PI / 2;
    const lr = R - 24;
    ctx.fillStyle = '#3a3a6a';
    ctx.font = '11px "Segoe UI"';
    ctx.fillText(String(num), CX + Math.cos(a) * lr, CY + Math.sin(a) * lr);
  }

  // ── Sunrise / Sunset markers on rim ──
  // Sunrise = 6 AM temporal = bottom of clock (6 o'clock position, angle π/2)
  // Sunset  = 6 PM temporal = same position (12-hour clock, 6 is always bottom)
  // On a 12-hour clock both land at the same 6 o'clock position, so instead
  // mark the real-world ratio: how far into the top arc has the sun traveled?
  // We just mark 6 (bottom) with a small indicator.
  const markAngle6 = Math.PI / 2; // 6 o'clock
  const markAngle12 = -Math.PI / 2; // 12 o'clock

  // Sunrise dot (bottom, gold)
  ctx.beginPath();
  ctx.arc(
    CX + Math.cos(markAngle6) * (R - 5),
    CY + Math.sin(markAngle6) * (R - 5),
    3.5, 0, 2 * Math.PI
  );
  ctx.fillStyle = temporal.isDaytime ? '#e8c56d' : '#9e8444';
  ctx.fill();

  // Noon dot (top)
  ctx.beginPath();
  ctx.arc(
    CX + Math.cos(markAngle12) * (R - 5),
    CY + Math.sin(markAngle12) * (R - 5),
    3, 0, 2 * Math.PI
  );
  ctx.fillStyle = '#3a5a9a';
  ctx.fill();

  // ── Hands ──
  const frac12 = temporal.clockFraction * 2; // 24h → 12h hand
  const hourAngle   = (frac12 % 1) * 2 * Math.PI - Math.PI / 2;
  const minuteAngle = (temporal.m / 60 + temporal.s / 3600) * 2 * Math.PI - Math.PI / 2;
  const secondAngle = (temporal.s / 60 + temporal.ms / 60000) * 2 * Math.PI - Math.PI / 2;

  // Hour hand
  drawHand(ctx, CX, CY, hourAngle,   R * 0.55, 4,   '#d4b55a', '#e8c56d');
  // Minute hand
  drawHand(ctx, CX, CY, minuteAngle, R * 0.75, 2.5, '#a0a0cc', '#c8c8ea');
  // Second hand
  drawHand(ctx, CX, CY, secondAngle, R * 0.82, 1,   '#e05050', '#ff6060');

  // Center cap
  ctx.beginPath();
  ctx.arc(CX, CY, 5, 0, 2 * Math.PI);
  ctx.fillStyle = '#c8c8ea';
  ctx.fill();

  // ── Day/night label on face ──
  ctx.font = '10px "Segoe UI"';
  ctx.fillStyle = '#2a2a50';
  ctx.textAlign = 'center';
  ctx.fillText('☀ DAY', CX, CY - R * 0.6);
  ctx.fillText('☽ NIGHT', CX, CY + R * 0.6);
}

function drawHand(ctx, cx, cy, angle, length, width, colorTail, colorTip) {
  const tailLen = length * 0.12;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(angle) * tailLen, cy - Math.sin(angle) * tailLen);
  ctx.lineTo(cx + Math.cos(angle) * length,  cy + Math.sin(angle) * length);

  const grad = ctx.createLinearGradient(
    cx - Math.cos(angle) * tailLen, cy - Math.sin(angle) * tailLen,
    cx + Math.cos(angle) * length,  cy + Math.sin(angle) * length
  );
  grad.addColorStop(0, colorTail);
  grad.addColorStop(1, colorTip);

  ctx.strokeStyle = grad;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();
}

// ── UI helpers ────────────────────────────────────────────────────────────────
function pad(n, w = 2) { return String(n).padStart(w, '0'); }

function fmtReal(ms) {
  const d = new Date(ms);
  const h = d.getHours(), m = d.getMinutes();
  const ampm = h < 12 ? 'AM' : 'PM';
  return `${h % 12 || 12}:${pad(m)} ${ampm}`;
}

function fmtMinutes(ms) {
  const mins = ms / 60000;
  let m = Math.floor(mins);
  let s = Math.round((mins - m) * 60);
  if (s === 60) { m += 1; s = 0; }
  return s > 0 ? `${m}m ${pad(s)}s` : `${m}m`;
}

function updateInfoPanel(sunData) {
  const { today, next } = sunData;
  // Each quarter: 6 temporal hours
  const morningMs   = today.solarNoon - today.sunrise;   // sunrise → noon
  const afternoonMs = today.sunset    - today.solarNoon; // noon → sunset
  const eveningMs   = next.nadir      - today.sunset;    // sunset → midnight
  const predawnMs   = today.sunrise   - today.nadir;     // midnight → sunrise

  document.getElementById('i-sunrise').textContent  = fmtReal(today.sunrise);
  document.getElementById('i-sunset').textContent   = fmtReal(today.sunset);
  document.getElementById('i-noon').textContent     = fmtReal(today.solarNoon);
  document.getElementById('i-daylen').textContent   = `Morning hr: ${fmtMinutes(morningMs / 6)}`;
  document.getElementById('i-nightlen').textContent = `Afternoon hr: ${fmtMinutes(afternoonMs / 6)}`;
  document.getElementById('i-dayhr').textContent    = fmtMinutes(eveningMs / 6);
  document.getElementById('i-ngthr').textContent    = fmtMinutes(predawnMs / 6);
}

// ── Main loop ─────────────────────────────────────────────────────────────────
let sunData = null;
let lastDateStr = '';

async function tick() {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);

  // Reload sun data at midnight or first run
  if (dateStr !== lastDateStr) {
    sunCache = {};
    try {
      sunData = await getSunData();
      updateInfoPanel(sunData);
      lastDateStr = dateStr;
      document.getElementById('status').textContent = '';
    } catch (e) {
      document.getElementById('status').textContent = 'Error loading sun data.';
    }
  }

  if (!sunData) return;

  const temporal = computeTemporalTime(now.getTime(), sunData);

  // Digital display
  document.getElementById('time-display').textContent =
    `${pad(temporal.h12)}:${pad(temporal.m)}:${pad(temporal.s)}`;
  document.getElementById('ampm').textContent = temporal.ampm;

  // Analog clock
  drawClock(temporal, sunData);
}

// Run immediately, then every 200 ms for smooth seconds
(async () => {
  await tick();
  setInterval(tick, 200);
})();

// ── Location controls ─────────────────────────────────────────────────────────
const latIn = document.getElementById('lat-in');
const lonIn = document.getElementById('lon-in');
latIn.value = lat;
lonIn.value = lon;

document.getElementById('btn-save').addEventListener('click', () => {
  const newLat = parseFloat(latIn.value);
  const newLon = parseFloat(lonIn.value);
  if (isNaN(newLat) || isNaN(newLon)) {
    document.getElementById('status').textContent = 'Invalid coordinates.';
    return;
  }
  lat = newLat; lon = newLon;
  localStorage.setItem(LAT_KEY, lat);
  localStorage.setItem(LON_KEY, lon);
  sunCache = {}; sunData = null; lastDateStr = '';
  document.getElementById('status').textContent = `Location set to ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  tick();
});

document.getElementById('btn-detect').addEventListener('click', () => {
  const status = document.getElementById('status');
  status.textContent = 'Detecting…';
  fetch('http://ip-api.com/json/?fields=lat,lon,status,message')
    .then(r => r.json())
    .then(({lat,lon,status,message}) => {
      if (status !== 'success') throw new Error(message || 'No location returned');
      lat = lat;
      lon = lon;
      latIn.value = lat.toFixed(5);
      lonIn.value = lon.toFixed(5);
      localStorage.setItem(LAT_KEY, lat);
      localStorage.setItem(LON_KEY, lon);
      sunCache = {}; sunData = null; lastDateStr = '';
      status.textContent = `Location: ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
      tick();
    })
    .catch(err => {
      status.textContent = `Geolocation failed: ${err.message}`;
    });
});
