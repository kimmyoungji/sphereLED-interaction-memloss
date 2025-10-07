const video = document.getElementById('video');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const btn = document.getElementById('enable');
const shiftEl = document.getElementById('shift');
const scanEl = document.getElementById('scan');

let running = false;
let stream;

btn.addEventListener('click', async () => {
  if (running) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
    video.srcObject = stream;
    await video.play();
    running = true;
    draw();
  } catch (e) {
    alert('Failed to start camera. Please allow camera permission.');
    console.error(e);
  }
});

function draw() {
  if (!running) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.drawImage(video, 0, 0, w, h);

  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;

  const shift = Number(shiftEl.value) | 0; // pixels
  const scan = Number(scanEl.value); // 0..0.5

  // RGB channel shift (simple horizontal offset)
  // Create copies per channel
  const r = new Uint8ClampedArray(data.length / 4);
  const g = new Uint8ClampedArray(data.length / 4);
  const b = new Uint8ClampedArray(data.length / 4);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    r[p] = data[i];
    g[p] = data[i + 1];
    b[p] = data[i + 2];
  }

  // helper to write pixel with boundary checks
  function setPix(x, y, rr, gg, bb, aa) {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const idx = (y * w + x) * 4;
    data[idx] = rr;
    data[idx + 1] = gg;
    data[idx + 2] = bb;
    data[idx + 3] = aa;
  }

  // Composite channels with offsets
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const rs = x - shift; // red pushed left
      const gs = x;
      const bs = x + shift; // blue pushed right
      const rIdx = y * w + Math.max(0, Math.min(w - 1, rs));
      const gIdx = y * w + gs;
      const bIdx = y * w + Math.max(0, Math.min(w - 1, bs));
      const rr = r[rIdx];
      const gg = g[gIdx];
      const bb = b[bIdx];
      // Apply scanline darkening per row
      const dark = 1 - (scan * ((y % 2) ? 1 : 0));
      setPix(x, y, (rr * dark) | 0, (gg * dark) | 0, (bb * dark) | 0, 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  requestAnimationFrame(draw);
}
