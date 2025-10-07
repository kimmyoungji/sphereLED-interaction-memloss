"""
TouchDesigner WebSocket DAT callback for swipe rotation sync.

Expected incoming JSON from server `server/index.js`:
  { "type": "rotation_update", "payload": { "x": <radians>, "y": <radians> } }

Use either:
- GEO_OP: rotate a Geometry COMP directly (rx, ry in degrees)
- UV_XFORM_TOP: rotate a UV Transform TOP that feeds a material (optional)

Set the operator names below to match your TD network.
"""

# me - this DAT
# dat - the WebSocket DAT

import json
import math

# Set your operator names here
GEO_OP = 'geo1'          # Geometry COMP to rotate (Option A)
UV_XFORM_TOP = 'uvtransform1'  # UV Transform TOP that feeds your MAT texture (Option B, optional)

def onConnect(dat):
    print('connected')
    return

def onDisconnect(dat):
    print('disconnected')
    return

def onReceiveText(dat, rowIndex, message):
    # Expecting messages like:
    # {"type":"rotation_update","payload":{"x":<radians>,"y":<radians>}}
    try:
        data = json.loads(message)
    except Exception as e:
        print('JSON parse error:', e, 'raw:', message)
        return

    msg_type = data.get('type')
    payload = data.get('payload', {})

    if msg_type == 'rotation_update':
        x_rad = float(payload.get('x', 0.0))
        y_rad = float(payload.get('y', 0.0))

        # Convert radians (server) -> degrees (TouchDesigner)
        x_deg = math.degrees(x_rad)
        y_deg = math.degrees(y_rad)

        # Option A: Rotate the geometry component
        geo = op(GEO_OP)
        if geo:
            geo.par.rx = x_deg
            geo.par.ry = y_deg

        # Option B (optional): Rotate material UV via a UV Transform TOP
        # This rotates the texture applied to your MAT.
        # uv = op(UV_XFORM_TOP)
        # if uv:
            # Typical UV Transform TOP has a single rotate parameter in degrees
            # uv.par.rotate = y_deg  # choose axis you prefer; y used here as example

        # Debug
        print('Applied rotation:', x_deg, y_deg)

    else:
        # Other message types can be handled here
        print('Unhandled message type:', msg_type)

    return

def onReceiveBinary(dat, contents):
    print('binary message received')
    return

def onReceivePing(dat, contents):
    dat.sendPong(contents)
    print('ping received')
    return

def onReceivePong(dat, contents):
    print('pong received')
    return

def onMonitorMessage(dat, message):
    print('monitoring')
    return
