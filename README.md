# Blow → WebSocket for TouchDesigner

Chrome Web Audio app that detects blowing intensity from the microphone, sends it to a Node.js server via WebSocket, and forwards it to TouchDesigner via a dedicated WebSocket port.

## Features
- Mic capture in Chrome using Web Audio API
- Blowing intensity detection (RMS with high-pass, baseline calibration, smoothing)
- WebSocket from browser → Node server
- TouchDesigner integration via WebSocket: Node → TD over WS (`ws://<host>:<TD_WS_PORT>`, JSON)

## Quick Start
1. Install Node.js 18+.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Optional: copy `.env.example` to `.env` and adjust (e.g., TD host/port):
   ```bash
   cp .env.example .env
   ```
4. Run the server:
   ```bash
   npm start
   ```
5. Open the app in Chrome:
   - http://localhost:3000
   - Click "Allow Microphone"
   - Click "Calibrate Noise Floor" in a quiet room
   - Blow into the mic; adjust Deadband and Gain as needed

## TouchDesigner Setup

- Add a WebSocket DAT (client).
- Set URL to: `ws://<server-ip>:<TD_WS_PORT>` (default: `ws://localhost:3030`). No path.
- Messages arrive as JSON like:
  ```json
  { "intensity": 0.42, "rms": 0.0031, "ts": 1728160000000 }
  ```
- Convert to CHOP (example using DAT Execute):
  ```python
  # Callback on the WebSocket DAT
  import json
  def onReceiveText(dat, rowIndex, message, bytes, peer):
      d = json.loads(message)
      op('constant1').par.value0 = float(d.get('intensity', 0))
      op('constant1').par.value1 = float(d.get('rms', 0))
      return
  ```

## Configuration
Environment variables (via `.env`):
- `HTTP_PORT` (default: 3000)
- `WS_PATH` (default: /ws)
- `TD_WS_PORT` (default: 3030) dedicated port for TD WebSocket subscribers

## Notes on Detection
- We use a high-pass at ~400 Hz and compute RMS on short frames.
- Baseline calibration averages ~0.6s of ambient RMS.
- Deadband adds a margin above the baseline to ignore small changes.
- Gain scales the delta; output is clamped to 0..1 and smoothed with attack/release.

## Development
- Auto-reload server with nodemon:
  ```bash
  npm run dev
  ```
- Frontend is static in `public/`.
- Server in `server/index.js`.

## Security & Permissions
- Mic access requires user gesture and secure context (localhost is treated as secure).
- For production over HTTPS, serve the site with valid TLS.
