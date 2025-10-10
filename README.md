# memloss — Web Audio → WebSocket → TouchDesigner

Web App → WebSocket → TouchDesigner (blow/swipe channels; TD single-port, tagged {type,payload})

브라우저(Web Audio)에서 마이크 바람 세기와 스와이프(회전) 인터렉션을 감지해 Node.js 서버로 전송하고, 이를 TouchDesigner(TD)로 실시간 브로드캐스트하는 경량 웹 앱입니다. 브라우저 간 동기화가 필요한 스와이프(회전) 채널도 별도 WebSocket로 제공합니다.

## 요약 특징

- 마이크 캡처 및 바람 세기(RMS 기반, 하이패스/캘리브레이션/스무딩)
- 브라우저 ↔ 서버 WebSocket 채널: 블로잉(`/ws-blow`), 스와이프(`/ws-swipe`)
- TouchDesigner 전용 WebSocket 포트(`ws://<host>:3030`, 경로 없음)
- TD로 보내는 모든 메시지는 `{ type, payload }` 형태로 태깅됨 (예: `type: "blow"`, `type: "swipe"`)

## 빠른 시작

필수: Node.js 18 이상

1. Node.js 18+ 설치
2. 의존성 설치
```bash
npm install
```
3. 환경 변수(.env) 설정(선택)
```bash
cp .env.example .env
# 필요 시 포트/경로 수정: HTTP_PORT, BLOW_WS_PATH, SWIPE_WS_PATH, TD_WS_PORT, LOG_VERBOSE
```
4. 서버 실행
```bash
npm start
```
5. 브라우저 열기
- http://localhost:3000 접속 → 마이크 권한 허용 → 조용한 환경에서 "Calibrate Noise Floor" 클릭 → 바람을 불어 테스트

## 디버깅 · 개발

- 서버 자동 재시작(개발 모드):
```bash
npm run dev
```

- 헬스 체크:
```bash
curl http://localhost:3000/health
```

- 자세한 서버 로그:
```bash
LOG_VERBOSE=true npm start
```

- WebSocket 점검(브라우저 콘솔에서 실행):
```js
// 블로잉 채널
const ws = new WebSocket('ws://localhost:3000/ws-blow');
ws.onmessage = (e) => console.log('blow', e.data);
ws.onopen = () => ws.send(JSON.stringify({ intensity: 0.5, rms: 0.003, ts: Date.now() }));

// 스와이프 채널
const swipe = new WebSocket('ws://localhost:3000/ws-swipe');
swipe.onmessage = (e) => console.log('swipe', e.data);
swipe.onopen = () => swipe.send(JSON.stringify({ type: 'rotate', payload: { x: 10, y: 5 } }));
```

## TouchDesigner 연결 요약

- TD에서 WebSocket DAT(클라이언트) 추가
- URL: `ws://<server-ip>:3030` (경로 없음)
- 수신 포맷: `{ type, payload }`
- 예시(`type: "blow"`):
```json
{ "type": "blow", "payload": { "intensity": 0.42, "rms": 0.0031, "ts": 1728160000000 } }
```

## Configuration
Environment variables (via `.env`):
- `HTTP_PORT` (default: 3000)
- `BLOW_WS_PATH` (default: /ws-blow) browser → server blowing WS path
- `SWIPE_WS_PATH` (default: /ws-swipe) browser ↔ server swipe WS path
- `TD_WS_PORT` (default: 3030) dedicated WebSocket port for TouchDesigner
- `LOG_VERBOSE` (default: false) verbose server logs

## Notes on Detection
- We use a high-pass at ~400 Hz and compute RMS on short frames.
- Baseline calibration averages ~0.6s of ambient RMS.
- Deadband adds a margin above the baseline to ignore small changes.
- Gain scales the delta; output is clamped to 0..1 and smoothed with attack/release.

 

## Security & Permissions
- Mic access requires user gesture and secure context (localhost is treated as secure).
- For production over HTTPS, serve the site with valid TLS.
