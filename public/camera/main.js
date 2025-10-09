const video = document.getElementById('video');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const btn = document.getElementById('enable');
const btnCapture = document.getElementById('capture');
const btnRetake = document.getElementById('retake');
const shiftEl = document.getElementById('shift');
const scanEl = document.getElementById('scan');

let running = false; // preview loop running
let stream;
// Offscreen buffer for fast slice-based effects
const buf = document.createElement('canvas');
const bctx = buf.getContext('2d');

btn.addEventListener('click', async () => {
  if (stream) return; // already enabled
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
    video.srcObject = stream;
    await video.play();
    running = true;
    previewLoop();
  } catch (e) {
    alert('Failed to start camera. Please allow camera permission.');
    console.error(e);
  }
});

// Capture current frame and apply a single glitch transform
btnCapture?.addEventListener('click', () => {
  if (!stream) return;
  if (running) {
    running = false; // pause preview
  }
  const w = canvas.width, h = canvas.height;
  // Draw current frame into buffer with cover scaling
  const vw = video.videoWidth || w;
  const vh = video.videoHeight || h;
  const s = Math.max(w / vw, h / vh);
  const dw = vw * s, dh = vh * s;
  const dx = (w - dw) / 2, dy = (h - dh) / 2;
  buf.width = w; buf.height = h;
  bctx.clearRect(0, 0, w, h);
  bctx.drawImage(video, dx, dy, dw, dh);
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(buf, 0, 0);
  // Apply single glitch now based on sliders
  applyGlitch(canvas);
  if (btnRetake) btnRetake.disabled = false;
});

// Retake: resume live non-glitched preview
btnRetake?.addEventListener('click', () => {
  if (!stream) return;
  if (!running) {
    running = true;
    previewLoop();
  }
  if (btnRetake) btnRetake.disabled = true;
});

// Stronger glitch: horizontal block displacement + RGB jitter + scanlines (single shot)
function applyGlitch(dstCanvas) {
  const w = dstCanvas.width;
  const h = dstCanvas.height;
  // Snapshot current canvas into buffer
  buf.width = w; buf.height = h;
  bctx.drawImage(dstCanvas, 0, 0);

  // Clear and rebuild with slices
  ctx.clearRect(0, 0, w, h);

  // Controls
  const shift = Number(shiftEl.value) || 0; // 0..8 typical
  const scan = Number(scanEl.value) || 0;   // 0..0.5

  // Parameters derived from sliders
  const maxShift = Math.max(8, Math.floor(w * (0.08 + shift * 0.01)));
  const blockMin = 6;
  const blockMax = Math.max(20, Math.floor(20 + shift * 8));
  const rgbJitter = Math.floor(2 + shift * 2);

  for (let y = 0; y < h;) {
    const bh = Math.min(h - y, randInt(blockMin, blockMax));
    const dxSlice = randInt(-maxShift, maxShift);

    // Base slice
    ctx.drawImage(buf, 0, y, w, bh, dxSlice, y, w, bh);

    // RGB jitter overlays
    ctx.globalCompositeOperation = 'lighter';
    ctx.filter = 'opacity(0.5)';
    const rdx = dxSlice + randInt(-rgbJitter, rgbJitter);
    const gdx = dxSlice + randInt(-rgbJitter, rgbJitter);
    const bdx = dxSlice + randInt(-rgbJitter, rgbJitter);
    drawTinted(ctx, buf, 0, y, w, bh, rdx, y, w, bh, 'red');
    drawTinted(ctx, buf, 0, y, w, bh, gdx, y, w, bh, 'green');
    drawTinted(ctx, buf, 0, y, w, bh, bdx, y, w, bh, 'blue');
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';

    // Scanline shading
    if (((y >> 1) & 1) === 0 && scan > 0) {
      ctx.fillStyle = `rgba(0,0,0,${(0.18 * scan).toFixed(3)})`;
      ctx.fillRect(0, y, w, bh);
    }

    y += bh;
  }
}

function previewLoop() {
  if (!running) return;
  const w = canvas.width;
  const h = canvas.height;

  // Draw the live frame onto offscreen buffer (cover)
  buf.width = w; buf.height = h;
  // cover scaling to maintain aspect while filling canvas
  const vw = video.videoWidth || w;
  const vh = video.videoHeight || h;
  const s = Math.max(w / vw, h / vh);
  const dw = vw * s, dh = vh * s;
  const dx = (w - dw) / 2, dy = (h - dh) / 2;
  bctx.clearRect(0, 0, w, h);
  bctx.drawImage(video, dx, dy, dw, dh);

  // Clear destination and draw the non-glitched frame
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(buf, 0, 0);

  requestAnimationFrame(previewLoop);
}

// Utilities
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

// Draw a tinted source region using CSS filters and composite ops
function drawTinted(dstCtx, srcCanvas, sx, sy, sw, sh, dx, dy, dw, dh, color) {
  // Use an intermediate step with multiply + color fill for efficiency
  // 1) draw slice
  dstCtx.drawImage(srcCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
  // 2) overlay color with multiply to emphasize channel
  dstCtx.globalCompositeOperation = 'multiply';
  const colMap = { red: 'rgba(255,0,0,0.6)', green: 'rgba(0,255,0,0.6)', blue: 'rgba(0,0,255,0.6)' };
  dstCtx.fillStyle = colMap[color] || 'rgba(255,255,255,0.5)';
  dstCtx.fillRect(dx, dy, dw, dh);
  // 3) return to additive layer for subsequent content
  dstCtx.globalCompositeOperation = 'lighter';
}
