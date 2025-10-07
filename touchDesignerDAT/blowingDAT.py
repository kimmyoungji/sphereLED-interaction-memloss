"""
TouchDesigner WebSocket DAT callbacks to drive opacity/density from browser blowing intensity.

Expected incoming JSON from `server/index.js` (wrapped by TD relay):
  { "intensity": <0..1>, "rms": <float>, "ts": <ms_epoch> }

Two ways to use in TD:
1) Directly control parameters on a Particle GPU COMP (`PARTICLE_GPU_COMP`) using
   `OPACITY_PARAM` and `DENSITY_PARAM` if present.
2) Fallback to a Constant CHOP (`FALLBACK_CONST_CHOP`) with channels: opacity, density, intensity, rms.
   Bind those channels into your network as needed.
"""

import json

# --- User configuration ---
# If you know your Particle GPU COMP and parameter names, set them here.
# Otherwise, leave them and use the Constant CHOP fallback (bind channels).
PARTICLE_GPU_COMP = 'particlesGpu1'   # e.g. a Particle GPU COMP name
OPACITY_PARAM = 'opacity'            # parameter to drive overall opacity (if available)
DENSITY_PARAM = 'emitrate'           # parameter to drive emission/density (if available)

# Fallback Constant CHOP to expose channels you can bind to your network
FALLBACK_CONST_CHOP = 'blow_const'   # create a Constant CHOP with channels: opacity, density, intensity, rms

# Mapping gains/limits (inverted response: higher intensity -> lower values)
OPACITY_GAIN = 1.0                   # scales intensity before inversion: opacity = 1 - intensity*gain
DENSITY_MIN = 0.0                    # normalized min for density
DENSITY_MAX = 1.0                    # normalized max for density
DENSITY_EXP = 1.2                    # curve for density (>=1 for gentler falloff at low intensity)

# Simple smoothing (exponential) for stability inside TD
SMOOTH_ALPHA = 0.35                  # 0..1, higher = snappier
_state = { 'opacity': 0.0, 'density': 0.0 }
_msg_count = 0                       # received message counter

# Logging controls
LOG_VERBOSE = False                  # set True to log every message
LOG_SAMPLE_N = 30                    # log every N messages when not verbose


def _ema(key, target):
    prev = _state.get(key, 0.0)
    val = prev + SMOOTH_ALPHA * (target - prev)
    _state[key] = val
    return val


def _clamp(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, float(x)))


def _apply_to_particle_gpu(opacity01, density01):
    """Try to apply values directly to a Particle GPU COMP if parameters exist."""
    c = op(PARTICLE_GPU_COMP)
    if not c:
        if LOG_VERBOSE:
            print('[blowingDAT] Particle GPU COMP not found:', PARTICLE_GPU_COMP)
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


def _apply_to_constant_chop(opacity01, density01, intensity, rms):
    ch = op(FALLBACK_CONST_CHOP)
    if not ch:
        print('[blowingDAT] WARN: Constant CHOP', FALLBACK_CONST_CHOP, 'not found. Create it and add channels: opacity, density, intensity, rms')
        return
    # Set channels by name if they exist; otherwise use first N values
    try:
        if 'opacity' in [p.name for p in ch.pars()]:
            pass  # parameter names of Constant CHOP are not the same as channel names
    except Exception:
        pass
    # Safer: set by channel index parameters value0.. etc based on channel order
    # But best is to use python to set CHOP samples via .chan() if available in TD version
    # Many users bind Constant CHOP parms; we’ll try both methods.
    try:
        # If channels exist by name, set their constant value via exprCHOP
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
    # Fallback to parameter slots value0..valueN (depends on channel order in Constant CHOP)
    try:
        ch.par.value0 = float(opacity01)
        ch.par.value1 = float(density01)
        ch.par.value2 = float(intensity)
        ch.par.value3 = float(rms)
    except Exception:
        print('[blowingDAT] WARN: Could not update Constant CHOP values; ensure it has at least 4 channels and bind accordingly')


def onConnect(dat):
    print('[blowingDAT] connected')
    return


def onDisconnect(dat):
    print('[blowingDAT] disconnected')
    return


def onReceiveText(dat, rowIndex, message):
    global _msg_count
    _msg_count += 1
    try:
        data = json.loads(message)
    except Exception as e:
        print('[blowingDAT] JSON parse error:', e, 'raw:', message)
        return

    intensity = float(data.get('intensity', 0.0))
    rms = float(data.get('rms', 0.0))
    ts = data.get('ts')

    # Map intensity -> opacity, density (inverted: higher intensity => lower values)
    # Opacity: start from 1 and decrease with intensity
    target_opacity = _clamp(1.0 - (intensity * OPACITY_GAIN))
    # Density: curved inversion for a smoother feel near low intensity
    inv_density = _clamp(1.0 - (intensity ** DENSITY_EXP))
    target_density = inv_density

    # Smooth for visual stability
    opacity01 = _ema('opacity', target_opacity)
    density01 = _ema('density', DENSITY_MIN + (DENSITY_MAX - DENSITY_MIN) * target_density)

    # Try direct parameter control; if that fails, update Constant CHOP
    applied = _apply_to_particle_gpu(opacity01, density01)
    path = 'particleGPU' if applied else 'constantCHOP'
    if not applied:
        _apply_to_constant_chop(opacity01, density01, intensity, rms)

    # Logging: verbose or sampled
    if LOG_VERBOSE or (_msg_count % LOG_SAMPLE_N == 0):
        print('[blowingDAT] #%d ts=%s intensity=%.4f rms=%.5f opacity=%.3f density=%.3f via=%s' % (
            _msg_count, str(ts), intensity, rms, opacity01, density01, path
        ))
    return


def onReceiveBinary(dat, contents):
    if LOG_VERBOSE:
        print('[blowingDAT] binary message len=', len(contents) if contents is not None else 'None')
    return


def onReceivePing(dat, contents):
    dat.sendPong(contents)
    if LOG_VERBOSE:
        print('[blowingDAT] ping -> pong (len=%s)' % (len(contents) if contents is not None else 'None'))
    return


def onReceivePong(dat, contents):
    if LOG_VERBOSE:
        print('[blowingDAT] pong received (len=%s)' % (len(contents) if contents is not None else 'None'))
    return


def onMonitorMessage(dat, message):
    if LOG_VERBOSE:
        print('[blowingDAT] monitor:', message)
    return

