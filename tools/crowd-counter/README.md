# Crowd counter (demo dashboard)

A small Python dashboard that counts people in 4 looping video tiles with YOLOX-tiny on the CPU
and posts each count to QPeer. The QPeer app shows each business as Quiet, Busy or Packed on the
map, and the level changes while the videos play. One tile can use a phone camera instead.

Files: `detector.py` (the person detector), `bench.py` (the model check, see
`.orch/crowd/bench/RESULTS.md`), `crowd_dashboard/` (the app), `static/` (the page),
`tiles.json` (which clip each tile plays; no tokens).

## Set up

Needs [uv](https://docs.astral.sh/uv/) and Python 3.12+.

```
cd tools/crowd-counter
uv sync
```

The clips and `yolox_tiny.onnx` are not in git. `tiles.json` reads them from
`G:/dev/qpeer/.orch/crowd/media` (`"media"`); set `CROWD_MEDIA` to use another folder.

The API URL and one token per tile come from `.env.demo` (gitignored). The crowd seed writes it:

```
# Git Bash, repo root. Local wrangler dev:
node scripts/demo/crowd-seed.ts --local
# The demo Worker:
npm run demo:crowd-seed -- --env demo
```

The seed creates the 4 demo businesses around Residency Road, Jammu (approved, one open queue
each) and a new crowd counter for each. Every run revokes the old tokens and writes new ones.
Never paste or print `.env.demo`.

## Run

```
uv run python -m crowd_dashboard
```

Open http://localhost:8000. Options: `--tiles <file>`, `--env <file>`, `--port 8000`,
`--threads 2` (ONNX Runtime threads). Stop with Ctrl+C.

Each tile shows the business name, the live count, the level chip, a sparkline of the last 3
minutes and when the count was last sent ("sent to QPeer · 3 s ago"). Without `.env.demo` the
dashboard still counts, but it sends nothing.

## Use a phone camera (IP Webcam)

1. Install **IP Webcam** (Android) on the phone and tap **Start server**. It shows an address
   like `http://192.168.43.1:8080`.
2. Put the laptop and the phone on the same network. **Hotspot tip:** college or venue Wi-Fi
   often blocks devices from seeing each other. Turn on the phone's hotspot and connect the
   laptop to it; then the phone is usually `192.168.43.1` (check the address IP Webcam shows).
3. On a tile, pick **Camera URL**, type `http://<phone address>:8080/video` and press
   **Use camera**.
4. If the stream drops, the tile reconnects by itself (1, 2, 4… up to 15 s apart). Pick
   **File** to go back to the clip.

The camera tile posts to the same business as the clip it replaces. The mask in `tiles.json`
applies to the clip only.

## How it works (60 seconds, for evaluators)

- **Counting stays on the laptop.** Each tile has one worker. Its reader thread decodes the
  video at real speed. Every 2 s its counter thread runs YOLOX-tiny (416 × 416, ONNX Runtime,
  CPU) on the newest frame. Near scenes use the whole frame (about 60 ms). The far street queue
  also runs on 4 overlapping crops plus the whole frame, which finds small, far people (about
  300 ms). One shared model session runs one detection at a time.
- **Only a number leaves.** Boxes inside a tile's mask are dropped (the cardboard figure in
  the bus stand clip). The count is the median of the last 3 readings, so one missed or extra
  box does not flip the level. Frames stay in memory and are never written to disk. QPeer
  receives `{ "count": 11 }`, nothing else.
- **QPeer decides the level.** `POST /v1/crowd` with the counter's own token. The server keeps
  only a hash of the token, turns the count into Quiet, Busy or Packed with that counter's two
  limits, and stores one row per business. It writes only when the number or level changes, or
  every 2 minutes at most. It accepts 1 reading per 5 s per counter. The dashboard sends on a
  change (at most every 5.5 s) and every 60 s.
- **The app shows it while it is fresh.** The map and the business page carry
  `crowd: { level, count, updatedAt }`. It becomes `null` when the counter has been silent for
  5 minutes, so an unplugged camera never shows an old "Quiet". The demo app refreshes the map
  every 5 s.

## Measured on this laptop (i5-1135G7, 2026-12-09)

- The dashboard process uses about 21–36 % of the CPU with the 4 tiles of `tiles.json` (1 tiled,
  3 whole frame), and about 39 % with 2 tiled tiles. A browser showing the 4 streams adds 5–13 %.
- Detection time per tile: 70–180 ms whole frame, 380–580 ms tiled (1280 × 720).

Thresholds, models and the accuracy check: `.orch/crowd/bench/RESULTS.md` (not in git).
