// ------------------------------------------------------------
// memloss-blowing server
// ------------------------------------------------------------
// Serves static files from `public/` and hosts multiple WebSocket channels:
// - Blowing: browser sends intensity -> forwarded to TouchDesigner (TD)
// - Swipe: multi-user rotation sync -> rebroadcast to browsers and TD
// - TD: a dedicated single-port WS for TouchDesigner subscribers
//
// Notes
// - We run the browser WS servers in noServer mode and route upgrades
//   manually based on URL path (`server.on('upgrade', ...)`).
// - TD uses its own WebSocketServer on a separate port (no path).
// - `tdSend(type, payload)` wraps all outbound TD messages in a tagged
//   envelope: { type, payload }.
// ------------------------------------------------------------

import 'dotenv/config';
import express from 'express';
import http from 'http';
import { WebSocketServer } from 'ws';
import path from 'path';
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration with environment fallbacks
const HTTP_PORT = parseInt(process.env.HTTP_PORT || process.env.PORT || '3000', 10);
// Note: SWIPE_WS_PATH env is duplicated intentionally left as-is for compatibility
const SWIPE_WS_PATH = process.env.SWIPE_WS_PATH || process.env.SWIPE_WS_PATH || '/ws-swipe';
// Browser WS path for blowing intensity. BROWSER_BLOW_WS_PATH supported for legacy configs.
const BLOW_WS_PATH = process.env.BLOW_WS_PATH || process.env.BROWSER_BLOW_WS_PATH || '/ws-blow';
const TD_WS_PORT = parseInt(process.env.TD_WS_PORT || '3030', 10);
const LOG_VERBOSE = (process.env.LOG_VERBOSE || 'false').toLowerCase() === 'true';

// Express app and static hosting
const app = express();
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

const server = http.createServer(app);

// Handle all HTTP upgrades and route to the appropriate noServer WSS
server.on('upgrade', (req, socket, head) => {
  try {
    console.log('[UPGRADE]', req.url, 'origin=', req.headers?.origin || '');
  } catch (_) {}
  const url = req.url || '';
  if (url === BLOW_WS_PATH) {
    blowWss.handleUpgrade(req, socket, head, (ws) => {
      blowWss.emit('connection', ws, req);
    });
  } else if (url === SWIPE_WS_PATH) {
    swipeWss.handleUpgrade(req, socket, head, (ws) => {
      swipeWss.emit('connection', ws, req);
    });
  } else {
    try { socket.destroy(); } catch (_) {}
  }
});

// Runtime stats
const stats = {
  browserConnections: 0,
  tdConnections: 0,
  messagesReceived: 0,
  messagesBroadcasted: 0,
  lastBroadcastTs: 0,
  swipeClients: 0,
};

// WebSocket servers created in noServer mode; we route upgrades explicitly
const blowWss = new WebSocketServer({ noServer: true });
// Additional WebSocket for swipe experience (rotation sync)
const swipeWss = new WebSocketServer({ noServer: true });
// TD WebSocket subscribers (TouchDesigner clients) on separate port with no path
const tdWss = new WebSocketServer({ port: TD_WS_PORT });

// Generic broadcaster used by all channels
function broadcastJSON(targetWss, json) {
  const msg = typeof json === 'string' ? json : JSON.stringify(json);
  let count = 0;
  targetWss.clients.forEach((client) => {
    if (client.readyState === 1 /* OPEN */) {
      try { client.send(msg); count++; } catch (_) {}
    }
  });
  return count;
}

// Verbose logger
function logV(...args) {
  if (LOG_VERBOSE) console.log('[VERBOSE]', ...args);
}

// TD single-port tagging helper: wraps payloads with a `type` tag
function tdSend(type, payload) {
  const count = broadcastJSON(tdWss, { type, payload });
  stats.messagesBroadcasted++;
  stats.lastBroadcastTs = Date.now();
  if (LOG_VERBOSE || stats.messagesBroadcasted % 30 === 0) {
    console.log(`[TD-WS] Out ${stats.messagesBroadcasted}: type=${type}, broadcast to ${count} TD clients (connected=${tdWss.clients.size})`);
  }
}

// WebSocket handling (blowing intensity)
blowWss.on('connection', (ws, req) => {
  const clientAddr = req.socket.remoteAddress;
  console.log(`[WS] Client connected: ${clientAddr}`);
  stats.browserConnections = blowWss.clients.size;
  logV('[WS] blow connected, total=', stats.browserConnections);

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      // Expecting shape: { intensity: number, rms?: number, ts?: number }
      if (typeof data.intensity === 'number') {
        // Broadcast to TD WebSocket clients
        stats.messagesReceived++;
        if (LOG_VERBOSE || stats.messagesReceived % 30 === 0) {
          console.log(`[WS] In ${stats.messagesReceived}: intensity=${data.intensity.toFixed?.(4) ?? data.intensity}, rms=${typeof data.rms === 'number' ? data.rms.toFixed(5) : '-'}`);
        }
        // Single-port tagging for TD
        logV('[TD] send blow payload=', data);
        tdSend('blow', data);
      }
    } catch (e) {
      console.warn('[WS] Invalid message', e);
    }
  };

  ws.on('close', () => {
    console.log('[WS] Client disconnected');
    stats.browserConnections = blowWss.clients.size;
    logV('[WS] blow disconnected, total=', stats.browserConnections);
  });

  ws.on('error', (err) => {
    console.warn('[WS] Client error:', err?.message || err);
  });
});

// Swipe WebSocket handling (multi-user rotation)
let swipeRotation = { x: 0, y: 0 };
function swipeBroadcast(json) { broadcastJSON(swipeWss, json); }
function swipeBroadcastToTD(payload) { tdSend('swipe', payload); }

swipeWss.on('connection', (ws) => {
  stats.swipeClients = swipeWss.clients.size;
  console.log('[SWIPE] client connected');
  logV('[SWIPE] connected, total=', stats.swipeClients);
  // Send initial data
  try { ws.send(JSON.stringify({ type: 'rotation_update', payload: swipeRotation })); } catch (_) {}
  swipeBroadcast({ type: 'user_count', payload: stats.swipeClients });
  // Inform TD about current user count as well (optional)
  logV('[TD] send swipe user_count=', stats.swipeClients);
  swipeBroadcastToTD({ user_count: stats.swipeClients, ts: Date.now() });

  ws.on('message', (data) => {
    try {
      const { type, payload } = JSON.parse(data.toString());
      if (type === 'rotate' && payload && typeof payload.x === 'number' && typeof payload.y === 'number') {
        // Damping blend to avoid jitter across clients
        swipeRotation = {
          x: swipeRotation.x * 0.7 + payload.x * 0.3,
          y: swipeRotation.y * 0.7 + payload.y * 0.3,
        };
        swipeBroadcast({ type: 'rotation_update', payload: swipeRotation });
        // Forward to TD with tagging
        logV('[TD] send swipe rotation=', swipeRotation);
        swipeBroadcastToTD({ rotation: swipeRotation, ts: Date.now() });
      }
    } catch (e) {
      console.warn('[SWIPE] invalid message');
    }
  });

  ws.on('close', () => {
    stats.swipeClients = swipeWss.clients.size;
    swipeBroadcast({ type: 'user_count', payload: stats.swipeClients });
    logV('[SWIPE] disconnected, total=', stats.swipeClients);
    swipeBroadcastToTD({ user_count: stats.swipeClients, ts: Date.now() });
  });

  ws.on('error', (err) => {
    console.warn('[SWIPE] client error:', err?.message || err);
  });
});

// Additional WS server error hooks
swipeWss.on('error', (err) => {
  console.warn('[SWIPE] WSS error:', err?.message || err);
});
blowWss.on('error', (err) => {
  console.warn('[BLOW] WSS error:', err?.message || err);
});

// TD WebSocket logs
tdWss.on('connection', (ws, req) => {
  const addr = req.socket?.remoteAddress || 'unknown';
  console.log(`[TD-WS] TouchDesigner subscribed from ${addr}`);
  stats.tdConnections = tdWss.clients.size;
  ws.on('close', () => console.log('[TD-WS] TD client disconnected'));
  ws.on('close', () => { stats.tdConnections = tdWss.clients.size; });
  ws.on('error', (err) => console.warn('[TD-WS] Client error:', err?.message || err));
});

// Kept for compatibility in case used elsewhere; now wraps tdSend
function blowBroadcastToTD(payload) { tdSend('blow', payload); }

tdWss.on('listening', () => {
  console.log(`[TD-WS] Listening on ws://localhost:${TD_WS_PORT}`);
});

tdWss.on('error', (err) => {
  console.error('[TD-WS] Server error:', err?.message || err);
});

// Periodic stats summary
/* setInterval(() => {
  const summary = {
    time: new Date().toISOString(),
    browserConnections: stats.browserConnections,
    tdConnections: stats.tdConnections,
    messagesReceived: stats.messagesReceived,
    messagesBroadcasted: stats.messagesBroadcasted,
    lastBroadcastAgoMs: stats.lastBroadcastTs ? (Date.now() - stats.lastBroadcastTs) : null,
    swipeClients: stats.swipeClients,
  };
  console.log('[STATS]', summary);
}, 5000); */

server.listen(HTTP_PORT, () => {
  console.log(`[HTTP] http://localhost:${HTTP_PORT} serving static from /public`);
  console.log(`[WS] ws://localhost:${HTTP_PORT}${BLOW_WS_PATH}`);
  console.log(`[SWIPE-WS] ws://localhost:${HTTP_PORT}${SWIPE_WS_PATH}`);
  console.log(`[TD-WS] ws://localhost:${TD_WS_PORT}`);
});
