#!/usr/bin/env python3
"""Jarvis's face in Meet, drawn ahead of time (Eman, 18 Dec: "like a human on the call").

The Mac Studio's M1 Max is too slow to draw a talking face live (Ampixa talkinghead: 405 ms a
frame; MuseTalk on MLX: 9.6 frames a second; live video needs 25). So her face is drawn here,
offline, with Ampixa talkinghead (Apache-2.0, https://github.com/Ampixa/talkinghead):

  library  her face saying a long passage in the voice she speaks with (ElevenLabs "Sarah"), head
           still. In a call the bot matches each 40 ms of her speech to this recording
           (features/meet/server/lipsync.ts) and the page shows those frames' face.
  clips    listening: idle drift with blinks, nods, a smile, a thinking look. Each starts and ends
           at the photo's pose, so any clip can follow any other.
  pack     dist/: the base frame, the moving face of every library frame (JPEG, one file), its
           soft mask, the clips, the library audio and manifest.json. Copy dist/ to
           ~/jarvis-meet/avatar/ on the Studio.

On the Studio, in ~/jarvis-avatar, with Ampixa (main, for idle clips) in .venv:
  .venv/bin/python avatar.py library --photo portraits/face.png   (reads library.txt beside this script)
  .venv/bin/python avatar.py clips --photo portraits/face.png
  .venv/bin/python avatar.py pack
"""
import argparse
import json
import pathlib
import shutil
import subprocess
import urllib.request
import wave

import numpy as np

ROOT = pathlib.Path.cwd()
LIB, CLIPS, DIST = ROOT / "lib", ROOT / "clips", ROOT / "dist"
VOICE = "EXAVITQu4vr4xnSDxMaL"  # ElevenLabs "Sarah", the voice the bot speaks with
MODEL = "eleven_flash_v2_5"  # the bot's model: the library must sound like her live speech
RATE, FPS = 24_000, 25

# Listening clips: (kind, file stem, seconds, how). Ampixa gesture types: nod, double_nod, tilt,
# look_left, look_right, look_up; amp in degrees. Gestures end before the clip does, back at rest.
PLAN = [
    ("idle", "idle-1", 3.0, {"idle": 1}),
    ("idle", "idle-2", 3.0, {"idle": 2}),
    ("idle", "idle-3", 4.0, {"idle": 3}),
    ("idle", "blink-1", 3.0, {"blink": 4}),
    ("nod", "nod-1", 2.0, {"gestures": [{"t": 0.3, "type": "nod", "dur": 0.9, "amp": 6}]}),
    ("nod", "nod-2", 2.4, {"gestures": [{"t": 0.3, "type": "double_nod", "dur": 1.3, "amp": 5}]}),
    ("smile", "smile-1", 2.8, {"emotion": "happy", "gestures": [{"t": 0.4, "type": "nod", "dur": 1.0, "amp": 4}]}),
    ("think", "think-1", 2.6, {"gestures": [{"t": 0.2, "type": "look_up", "dur": 1.8, "amp": 7}]}),
    ("think", "think-2", 2.6, {"gestures": [{"t": 0.2, "type": "look_left", "dur": 1.8, "amp": 6}]}),
]


def tts(text: str) -> bytes:
    key = (pathlib.Path.home() / ".config/jarvis-meet/elevenlabs-key").read_text().strip()
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=pcm_24000",
        data=json.dumps({"text": text, "model_id": MODEL}).encode(),
        headers={"xi-api-key": key, "content-type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=180) as r:
        return r.read()


def write_wav(path: pathlib.Path, pcm: bytes, rate: int) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)


def library(photo: str) -> None:
    from ampixa_talkinghead import Avatar

    LIB.mkdir(exist_ok=True)
    # the passage she reads: numbers, months, questions, short replies and the Rainbow Passage
    write_wav(LIB / "library.wav", tts(pathlib.Path(__file__).with_name("library.txt").read_text()), RATE)
    Avatar(photo).speak(str(LIB / "library.wav"), str(LIB / "library.mp4"), head_motion=0)


def clips(photo: str) -> None:
    from ampixa_talkinghead import Avatar

    CLIPS.mkdir(exist_ok=True)
    av = Avatar(photo)
    for _, stem, seconds, how in PLAN:
        raw = CLIPS / f"{stem}.raw.mp4"
        if "idle" in how:
            av.idle(str(raw), duration=seconds, seed=how["idle"])
        elif "blink" in how:
            av.blink(str(raw), duration=seconds, seed=how["blink"])
        else:
            silence = CLIPS / f"{stem}.wav"
            write_wav(silence, bytes(2 * int(16_000 * seconds)), 16_000)
            av.speak(str(silence), str(raw), emotion=how.get("emotion"), head_motion=0, gestures=how["gestures"])
            silence.unlink()
        # no sound: the page plays them muted, and her voice comes from the speech stream
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(raw), "-an", "-c:v", "copy", str(CLIPS / f"{stem}.mp4")], check=True)
        raw.unlink()


def pack() -> None:
    import cv2

    DIST.mkdir(exist_ok=True)
    src = str(LIB / "library.mp4")
    cap = cv2.VideoCapture(src)
    ok, first = cap.read()
    if not ok:
        raise SystemExit("no library render: run avatar.py library first")
    height, width = first.shape[:2]
    # the region that moves while she talks: pixels that ever change by more than compression noise
    change = np.zeros((height, width), np.uint8)
    while True:
        ok, f = cap.read()
        if not ok:
            break
        np.maximum(change, cv2.absdiff(f, first).max(axis=2), out=change)
    moving = cv2.morphologyEx((change > 14).astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    moving = cv2.dilate(moving, np.ones((31, 31), np.uint8))
    ys, xs = np.nonzero(moving)
    x0, y0 = max(0, int(xs.min()) - 16), max(0, int(ys.min()) - 16)
    w = (min(width, int(xs.max()) + 16) - x0) // 2 * 2
    h = (min(height, int(ys.max()) + 16) - y0) // 2 * 2
    # a soft mask: solid over the face, fading to nothing well inside the crop's edges
    soft = np.clip(cv2.GaussianBlur(moving.astype(np.float32), (0, 0), 8)[y0 : y0 + h, x0 : x0 + w] * 1.5, 0, 1)
    edge_y = np.minimum(np.arange(h), np.arange(h)[::-1])
    edge_x = np.minimum(np.arange(w), np.arange(w)[::-1])
    soft *= np.clip(np.minimum.outer(edge_y, edge_x) / 12.0, 0, 1)
    cv2.imwrite(str(DIST / "mask.png"), np.dstack([np.full((h, w, 3), 255, np.uint8), (soft * 255).astype(np.uint8)]))
    cv2.imwrite(str(DIST / "base.jpg"), first, [cv2.IMWRITE_JPEG_QUALITY, 92])
    offsets = [0]
    looks = []
    cap = cv2.VideoCapture(src)
    with open(DIST / "face.bin", "wb") as out:
        while True:
            ok, f = cap.read()
            if not ok:
                break
            crop = f[y0 : y0 + h, x0 : x0 + w]
            ok, jpg = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 88])
            out.write(jpg.tobytes())
            offsets.append(offsets[-1] + len(jpg))
            small = cv2.resize(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), (32, 40), interpolation=cv2.INTER_AREA)
            looks.append(small.astype(np.float32).ravel())
    # how each frame looks, in 24 numbers: the bot jumps between frames that look alike, so it never shows
    m = np.stack(looks)
    m -= m.mean(axis=0)
    _, _, vt = np.linalg.svd(m, full_matrices=False)
    (m @ vt[:24].T).astype("<f4").tofile(DIST / "look.bin")
    frames = len(offsets) - 1
    # the bot matches speech against this audio, so it holds exactly one 40 ms step per picture
    with wave.open(str(LIB / "library.wav")) as r:
        if (r.getframerate(), r.getsampwidth(), r.getnchannels()) != (RATE, 2, 1):
            raise SystemExit("library.wav must be 24 kHz 16-bit mono, as the bot's speech")
        pcm = r.readframes(r.getnframes())
    want = frames * (RATE // FPS) * 2
    write_wav(DIST / "library.wav", pcm[:want].ljust(want, b"\0"), RATE)
    kinds: dict[str, list[str]] = {}
    for kind, stem, _, _ in PLAN:
        if (CLIPS / f"{stem}.mp4").exists():
            shutil.copy(CLIPS / f"{stem}.mp4", DIST / f"{stem}.mp4")
            kinds.setdefault(kind, []).append(f"{stem}.mp4")
    manifest = {
        "fps": FPS,
        "size": [width, height],
        "region": [x0, y0, w, h],
        "frames": frames,
        "base": "base.jpg",
        "mask": "mask.png",
        "face": "face.bin",
        "offsets": offsets,
        "library": "library.wav",
        "look": {"file": "look.bin", "dims": 24},
        "clips": kinds,
    }
    (DIST / "manifest.json").write_text(json.dumps(manifest))
    print(json.dumps({k: v for k, v in manifest.items() if k != "offsets"}), round(offsets[-1] / 1e6, 1), "MB of face")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("step", choices=["library", "clips", "pack"])
    p.add_argument("--photo")
    a = p.parse_args()
    if a.step == "pack":
        pack()
    elif not a.photo:
        p.error("--photo is needed to render")
    else:
        (library if a.step == "library" else clips)(a.photo)
