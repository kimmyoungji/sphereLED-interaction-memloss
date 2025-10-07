# Unified TouchDesigner WebSocket DAT callbacks for both Blow and Swipe streams
# Expects single-port tagged messages from server/index.js TD WebSocket:
#   Blow:  { "type": "blow",  "payload": { "intensity": <0..1>, "rms": <float>, "ts": <ms_epoch> } }
#   Swipe: { "type": "swipe", "payload": { "rotation": {"x": <rad>, "y": <rad>}, "user_count": <int>, "ts": <ms_epoch> } }

import json
import math

# ------------------------
# User configuration
# ------------------------
# Swipe targets
GEO_OP = 'geo1'               # Geometry COMP to rotate (Option A)
UV_XFORM_TOP = None           # e.g. 'uvtransform1' for optional UV rotation (Option B)

# Blow targets
PARTICLE_GPU_COMP = 'particlesGpu1'   # Particle GPU COMP name (optional)
OPACITY_PARAM = 'opacity'             # parameter to drive overall opacity (if available)
DENSITY_PARAM = 'emitrate'            # parameter to drive emission/density (if available)

# Fallback Constant CHOP for blow values (bind its channels in your network)
FALLBACK_CONST_CHOP = 'blow_const'    # channels recommended: opacity, density, intensity, rms

# Mapping gains/limits for blow (inverted response: higher intensity -> lower values)
OPACITY_GAIN = 1.0    # scales intensity before inversion: opacity = 1 - intensity*gain
DENSITY_MIN  = 0.0
DENSITY_MAX  = 1.0
DENSITY_EXP  = 1.2    # curve for density (>=1 gentler at low intensity)

# Smoothing for blow values inside TD
SMOOTH_ALPHA = 0.35   # 0..1, higher = snappier
_state = { 'opacity': 0.0, 'density': 0.0 }
_msg_count = 0

# Logging controls
LOG_VERBOSE = False
LOG_SAMPLE_N = 30

# ------------------------
# Helpers
# ------------------------

def _ema(key, target):
    prev = _state.get(key, 0.0)
    val = prev + SMOOTH_ALPHA * (target - prev)
    _state[key] = val
    return val


def _clamp(x, lo=0.0, hi=1.0):
    try:
        return max(lo, min(hi, float(x)))
    except Exception:
        return lo


def _apply_blow_to_particle_gpu(opacity01, density01):
    c = op(PARTICLE_GPU_COMP)
    if not c:
        return False
    ok = True
    # Opacity
    if hasattr(c.par, OPACITY_PARAM):
        try:
            getattr(c.par, OPACITY_PARAM).__setitem__(None, float(opacity01))
        except Exception:
            try:
                setattr(c.par, OPACITY_PARAM, float(opacity01))
            except Exception:
                ok = False
    else:
        ok = False
    # Density / Emit rate
    if hasattr(c.par, DENSITY_PARAM):
        try:
            getattr(c.par, DENSITY_PARAM).__setitem__(None, float(density01))
        except Exception:
            try:
                setattr(c.par, DENSITY_PARAM, float(density01))
            except Exception:
                ok = False
    else:
        ok = False
    return ok


def _apply_blow_to_constant_chop(opacity01, density01, intensity, rms):
    ch = op(FALLBACK_CONST_CHOP)
    if not ch:
        print('[unifiedDAT] WARN: Constant CHOP', FALLBACK_CONST_CHOP, 'not found. Create it with channels: opacity, density, intensity, rms')
        return
    # Prefer updating channels by name if available
    try:
        if hasattr(ch, 'chan'):
            if ch.chan('opacity'):
                ch.chan('opacity')[0] = float(opacity01)
            if ch.chan('density'):
                ch.chan('density')[0] = float(density01)
            if ch.chan('intensity'):
                ch.chan('intensity')[0] = float(intensity)
            if ch.chan('rms'):
                ch.chan('rms')[0] = float(rms)
            return
    except Exception:
        pass
    # Fallback to parameter slots value0..valueN
    try:
        ch.par.value0 = float(opacity01)
        ch.par.value1 = float(density01)
        ch.par.value2 = float(intensity)
        ch.par.value3 = float(rms)
    except Exception:
        print('[unifiedDAT] WARN: Could not update Constant CHOP values; ensure sufficient channels and bindings')


def _handle_swipe(payload):
    # payload may contain rotation {x(rad), y(rad)} and/or user_count
    if LOG_VERBOSE:
        print('[unifiedDAT] handle swipe payload:', payload)
    rot = payload.get('rotation') if isinstance(payload, dict) else None
    if rot and isinstance(rot, dict):
        x_rad = float(rot.get('x', 0.0))
        y_rad = float(rot.get('y', 0.0))
        x_deg = math.degrees(x_rad)
        y_deg = math.degrees(y_rad)
        if LOG_VERBOSE:
            print('[unifiedDAT] swipe rotation rad=', (x_rad, y_rad), 'deg=', (x_deg, y_deg))
        # Option A: rotate geometry
        geo = op(GEO_OP) if GEO_OP else None
        if geo:
            geo.par.rx = x_deg
            geo.par.ry = y_deg
        # Option B: UV transform (optional)
        if UV_XFORM_TOP:
            uv = op(UV_XFORM_TOP)
            if uv and hasattr(uv.par, 'rotate'):
                uv.par.rotate = y_deg  # example mapping
        if LOG_VERBOSE:
            print('[unifiedDAT] swipe rotation deg:', x_deg, y_deg)
    if 'user_count' in payload:
        # optionally expose user count via a Constant CHOP if desired
        ch = op('swipe_const')  # create this Constant CHOP if you want to track count
        if ch:
            try:
                if hasattr(ch, 'chan') and ch.chan('users'):
                    ch.chan('users')[0] = float(payload.get('user_count') or 0)
                else:
                    ch.par.value0 = float(payload.get('user_count') or 0)
            except Exception:
                pass
        if LOG_VERBOSE:
            print('[unifiedDAT] swipe user_count=', payload.get('user_count'))


def _handle_blow(payload):
    global _msg_count
    _msg_count += 1
    if LOG_VERBOSE:
        print('[unifiedDAT] handle blow payload:', payload)
    intensity = float(payload.get('intensity', 0.0))
    rms = float(payload.get('rms', 0.0))
    # Map intensity -> opacity, density (inverted)
    target_opacity = _clamp(1.0 - (intensity * OPACITY_GAIN))
    inv_density = _clamp(1.0 - (intensity ** DENSITY_EXP))
    target_density = inv_density
    # Smooth
    opacity01 = _ema('opacity', target_opacity)
    density01 = _ema('density', DENSITY_MIN + (DENSITY_MAX - DENSITY_MIN) * target_density)
    if LOG_VERBOSE:
        print('[unifiedDAT] blow computed opacity=%.3f density=%.3f (intensity=%.3f rms=%.5f)' % (opacity01, density01, intensity, rms))
    # Apply
    applied = _apply_blow_to_particle_gpu(opacity01, density01)
    path = 'particleGPU' if applied else 'constantCHOP'
    if not applied:
        _apply_blow_to_constant_chop(opacity01, density01, intensity, rms)
    if LOG_VERBOSE:
        print('[unifiedDAT] blow applied via', path)
    # Logging
    if LOG_VERBOSE or (_msg_count % LOG_SAMPLE_N == 0):
        print('[unifiedDAT] blow#%d intensity=%.4f rms=%.5f opacity=%.3f density=%.3f via=%s' % (
            _msg_count, intensity, rms, opacity01, density01, path
        ))

# ------------------------
# DAT callbacks
# ------------------------

def onConnect(dat):
    print('[unifiedDAT] connected')
    return


def onDisconnect(dat):
    print('[unifiedDAT] disconnected')
    return


def onReceiveText(dat, rowIndex, message):
    try:
        d = json.loads(message)
    except Exception as e:
        print('[unifiedDAT] JSON parse error:', e, 'raw:', message)
        return
    t = d.get('type')
    p = d.get('payload', {}) if isinstance(d, dict) else {}
    if t == 'swipe':
        _handle_swipe(p)
    elif t == 'blow':
        _handle_blow(p)
    else:
        if LOG_VERBOSE:
            print('[unifiedDAT] unhandled type:', t, 'payload:', p)
    return


def onReceiveBinary(dat, contents):
    if LOG_VERBOSE:
        print('[unifiedDAT] binary message received len=', len(contents) if contents is not None else 'None')
    return


def onReceivePing(dat, contents):
    dat.sendPong(contents)
    if LOG_VERBOSE:
        print('[unifiedDAT] ping received')
    return


def onReceivePong(dat, contents):
    if LOG_VERBOSE:
        print('[unifiedDAT] pong received')
    return


def onMonitorMessage(dat, message):
    if LOG_VERBOSE:
        print('[unifiedDAT] monitor:', message)
    return
