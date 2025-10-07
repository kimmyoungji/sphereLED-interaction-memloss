// ------------------------------------------------------------
// memloss-blowing: Browser microphone -> intensity -> WebSocket
// ------------------------------------------------------------
// This script captures microphone audio, extracts an intensity signal,
// smooths it, visualizes it, and sends it to the server via WebSocket.
// TouchDesigner listens on a separate WebSocket and uses the intensity to
// drive visuals (see `touchDesignerDAT/blowingDAT.py`).
//
// Key stages:
// - Audio graph: getUserMedia -> High-pass filter -> Analyser (time domain)
// - Feature: RMS of the waveform, relative to a calibrated noise baseline
// - Controls: deadband (noise padding), gain (scale), attack/release smoothing
// - Transport: rate-limited, change-triggered messages with heartbeat
// ------------------------------------------------------------

const WS_PATH =
  (window.__WS_PATH__) || '/ws-blow';

/**
 * Web Audio / WS runtime state
 */
let audioCtx;           // AudioContext instance
let micStream;          // MediaStream from the mic
let analyser;           // AnalyserNode for time-domain data
let highpass;           // BiquadFilterNode (high-pass)
let dataBuf;            // Float32Array buffer for analyser data
let rafId;              // requestAnimationFrame id for the loop
let ws;                 // WebSocket connection to server
let wsReady = false;    // WebSocket open flag

// Send policy
const CHANGE_EPS = 0.02;       // send when intensity changes > 0.02 (2%)
const SEND_MIN_MS = 50;        // minimum 50 ms between sends (~20 Hz max)
const HEARTBEAT_MS = 300;      // always send at least once per 300 ms

let lastSentIntensity = 0;
let lastSentAt = 0;

// UI elements
const btnStart = document.getElementById('btnStart');
const btnStop = document.getElementById('btnStop');
const btnCalib = document.getElementById('btnCalib');
const deadbandEl = document.getElementById('deadband');
const deadbandVal = document.getElementById('deadbandVal');
const gainEl = document.getElementById('gain');
const gainVal = document.getElementById('gainVal');
const meterFill = document.getElementById('meterFill');
const statsEl = document.getElementById('stats');

deadbandEl.addEventListener('input', () => {
  deadbandVal.textContent = Number(deadbandEl.value).toFixed(3);
});

gainEl.addEventListener('input', () => {
  gainVal.textContent = Number(gainEl.value).toFixed(0);
});

// Calibration and smoothing state
let baseline = 0.01; // noise floor RMS
let calibrating = false;
let calibAccum = 0;
let calibCount = 0;

// Smoothing (EMA) parameters
const ATTACK = 0.35;
const RELEASE = 0.08;
let smoothIntensity = 0;

// Begin baseline calibration by averaging a small window of RMS values.
btnCalib.addEventListener('click', () => {
  calibrating = true;
  calibAccum = 0;
  calibCount = 0;
});

// Start the audio capture and connect to the WebSocket server.
btnStart.addEventListener('click', async () => {
  try {
    await startAudio();
    connectWS();
  } catch (e) {
    console.error(e);
    alert('Mic start failed. Check permissions and use Chrome over http://localhost.');
  }
});

// Stop audio capture and disconnect WebSocket.
btnStop.addEventListener('click', () => {
  stopAudio();
  disconnectWS();
});

/**
 * Initialize Web Audio graph and begin the analysis loop.
 * Graph: MediaStreamSource -> High-pass -> Analyser
 */
async function startAudio() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
  micStream = await navigator.mediaDevices.getUserMedia({ audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 1,
  }});

  const source = audioCtx.createMediaStreamSource(micStream);

  highpass = audioCtx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 400; // emphasize blowing noise band

  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;              // ~21 ms @ 48 kHz
  analyser.smoothingTimeConstant = 0.2; // slight intra-analyser smoothing

  source.connect(highpass);
  highpass.connect(analyser);

  dataBuf = new Float32Array(analyser.fftSize);

  // Kick off the render/measure/send loop
  loop();
}

/**
 * Tear down audio and cancel the main loop.
 */
function stopAudio() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  if (micStream) {
    micStream.getTracks().forEach(t => t.stop());
  }
  micStream = null;
  if (audioCtx) {
    audioCtx.close();
  }
  audioCtx = null;
}

/**
 * Compute RMS of a time-domain buffer.
 */
function rms(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    s += v * v;
  }
  return Math.sqrt(s / buf.length);
}

/**
 * Main animation loop:
 * - Pull time-domain samples
 * - Update baseline when calibrating
 * - Compute intensity = max(0, RMS - (baseline + deadband)) * gain
 * - Smooth via attack/release EMA
 * - Update UI and send to server (rate-limited with heartbeat)
 */
function loop() {
  analyser.getFloatTimeDomainData(dataBuf);
  const r = rms(dataBuf);

  if (calibrating) {
    calibAccum += r;
    calibCount++;
    if (calibCount >= 30) { // ~0.6 s window
      baseline = Math.max(0.0005, (calibAccum / calibCount));
      calibrating = false;
    }
  }

  // Compute intensity relative to baseline
  const deadband = Number(deadbandEl.value);
  const gain = Number(gainEl.value);

  let delta = Math.max(0, r - (baseline + deadband));
  let intensity = Math.min(1, delta * gain * 10); // scale to [0,1]

  // Attack/Release smoothing
  const k = intensity > smoothIntensity ? ATTACK : RELEASE;
  smoothIntensity = smoothIntensity + k * (intensity - smoothIntensity);

  // UI update
  meterFill.style.width = `${(smoothIntensity * 100).toFixed(1)}%`;
  statsEl.textContent = `rms: ${r.toFixed(4)}, baseline: ${baseline.toFixed(4)}, intensity: ${smoothIntensity.toFixed(3)}, ws: ${wsReady ? 'ok' : 'off'}`;

  // Rate-limited, send-on-change with heartbeat
  const now = performance.now();
  const changed = Math.abs(smoothIntensity - lastSentIntensity) > CHANGE_EPS;
  const due = (now - lastSentAt) > SEND_MIN_MS;
  const heartbeat = (now - lastSentAt) > HEARTBEAT_MS;

  if (wsReady && ((changed && due) || heartbeat)) {
    const payload = {
      intensity: Number(smoothIntensity.toFixed(3)),
      // rms: Number(r.toFixed(4)), // optional: include only on heartbeat if desired
      ts: Date.now(),
    };
    try {
      ws.send(JSON.stringify(payload));
      lastSentIntensity = smoothIntensity;
      lastSentAt = now;
    } catch (_) {}
  }

  rafId = requestAnimationFrame(loop);
}

/**
 * Establish WebSocket connection to the app server.
 */
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}${WS_PATH}`;
  ws = new WebSocket(url);
  ws.addEventListener('open', () => { wsReady = true; });
  ws.addEventListener('close', () => { wsReady = false; retryWS(); });
  ws.addEventListener('error', () => { wsReady = false; try { ws.close(); } catch (e) {} });
}

/**
 * Try reconnecting after a short delay when WS is down.
 */
function retryWS() {
  setTimeout(() => {
    if (!wsReady) connectWS();
  }, 1000);
}

/**
 * Close WebSocket connection if present.
 */
function disconnectWS() {
  wsReady = false;
  try { ws && ws.close(); } catch (e) {}
}
