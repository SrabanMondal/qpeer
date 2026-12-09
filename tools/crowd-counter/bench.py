"""Model check: how well does each detector setup count people in our videos?

    uv run bench.py frames   # save the sample frames of the unlabelled clips, to count by hand
    uv run bench.py run      # run every setup, print the table, save annotated frames
    uv run bench.py timeline # count every 2 s through each clip with one setup

Truth: MOT20-02 from its gt.txt; our clips from hand counts in clip_truth.json.
"""

import argparse
import json
import statistics
import time
from pathlib import Path

import cv2
import numpy as np

from detector import Detector, detect_tiled

HERE = Path(__file__).parent
REPO = HERE.parents[1]
MOT_VIDEO = "mot20-02/MOT20-02-raw.mp4"
MOT_GT = "mot20-02/MOT20Labels/train/MOT20-02/gt/gt.txt"
CLIPS = {
    "waiting-terminal": "waiting-terminal-14936153-720p.mp4",
    "cashier-queue": "cashier-queue-14936143-720p.mp4",
    "airport-seats (R2-1)": "airport-seats-14936149-720p.mp4",
    "waiting-window (R2-6)": "waiting-window-39885508-720p.mp4",
    "street-queue (R2-7)": "street-queue-6229548-720p.mp4",
}
EXAMPLES = ["street-queue (R2-7)", "waiting-window (R2-6)"]  # plus the densest MOT20 frame


def read_frames(path, indices):
    """Read the given frame indices (0-based) by decoding the video in order."""
    wanted, frames = set(indices), {}
    cap = cv2.VideoCapture(str(path))
    i = 0
    while len(frames) < len(wanted):
        ok, img = cap.read()
        if not ok:
            break
        if i in wanted:
            frames[i] = img
        i += 1
    cap.release()
    return [(i, frames[i]) for i in sorted(frames)]


def video_info(path):
    cap = cv2.VideoCapture(str(path))
    n, fps = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)), cap.get(cv2.CAP_PROP_FPS)
    cap.release()
    return n, fps


def clip_indices(path, k=4):
    """k evenly spaced frames, centred in k equal parts of the clip."""
    n, _ = video_info(path)
    return [int((j + 0.5) * n / k) for j in range(k)]


def mot_truth(gt_path):
    """Per gt frame number: (all people, people with visibility >= 0.25)."""
    gt = np.loadtxt(gt_path, delimiter=",")
    people = gt[(gt[:, 6] == 1) & (gt[:, 7] == 1)]
    truth = {}
    for f in np.unique(people[:, 0]).astype(int):
        rows = people[people[:, 0] == f]
        truth[f] = (len(rows), int((rows[:, 8] >= 0.25).sum()))
    return truth


def save_clip_frames(media, out):
    out.mkdir(parents=True, exist_ok=True)
    for name, file in CLIPS.items():
        path = media / file
        for i, img in read_frames(path, clip_indices(path)):
            dest = out / f"{Path(file).stem}_f{i}.jpg"
            cv2.imwrite(str(dest), img)
            print(dest)


def time_ms(fn, img, warmup=3, runs=20):
    for _ in range(warmup):
        fn(img)
    times = []
    for _ in range(runs):
        t = time.perf_counter()
        fn(img)
        times.append((time.perf_counter() - t) * 1000)
    return statistics.median(times)


def draw(img, dets, label):
    img = img.copy()
    for x1, y1, x2, y2, s in dets:
        cv2.rectangle(img, (int(x1), int(y1)), (int(x2), int(y2)), (0, 220, 0), 2)
        cv2.putText(img, f"{s:.2f}", (int(x1), int(y1) - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (0, 220, 0), 1)
    cv2.rectangle(img, (0, 0), (img.shape[1], 34), (0, 0, 0), -1)
    cv2.putText(img, label, (8, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
    return img


def errors(pairs):
    """pairs of (model count, truth) -> (mean absolute error, mean signed error)."""
    diffs = [m - t for m, t in pairs]
    return sum(abs(d) for d in diffs) / len(diffs), sum(diffs) / len(diffs)


def run(media, out, conf, with_s_tiled):
    tiny = Detector(media / "yolox_tiny.onnx", 416, conf)
    small = Detector(media / "yolox_s.onnx", 640, conf)
    setups = {
        "tiny": tiny.detect,
        "tiny tiled 2x2": lambda img: detect_tiled(tiny, img),
        "tiny tiled 2x2 + whole": lambda img: detect_tiled(tiny, img, whole=True),
        "s": small.detect,
    }
    if with_s_tiled:
        setups["s tiled 2x2"] = lambda img: detect_tiled(small, img)

    # Videos: name -> (sampled frames, truth per frame as {truth name: [counts]})
    videos = {}
    gt = mot_truth(media / MOT_GT)
    n, fps = video_info(media / MOT_VIDEO)
    step = round(2 * fps)  # one frame every 2 s
    frames = read_frames(media / MOT_VIDEO, range(0, n, step))
    videos["MOT20-02"] = (
        frames,
        {
            "all": [gt.get(i + 1, (0, 0))[0] for i, _ in frames],  # gt frames are 1-based
            "visible": [gt.get(i + 1, (0, 0))[1] for i, _ in frames],
        },
    )
    hand = json.loads((HERE / "clip_truth.json").read_text())
    for name, file in CLIPS.items():
        counts = hand[file]["counts"]
        frames = read_frames(media / file, [int(k) for k in counts])
        videos[name] = (frames, {"hand": [counts[str(i)] for i, _ in frames]})

    rows, raw = [], {}
    for vname, (frames, truths) in videos.items():
        for sname, fn in setups.items():
            dets = [fn(img) for _, img in frames]
            counts = [len(d) for d in dets]
            ms = time_ms(fn, frames[0][1])
            raw.setdefault(vname, {"frames": [i for i, _ in frames], "truth": truths})[sname] = {
                "counts": counts,
                "ms": round(ms, 1),
            }
            for tname, truth in truths.items():
                mae, bias = errors(zip(counts, truth))
                rows.append((vname, tname, sname, len(frames), mae, bias, ms))
                print(f"{vname:24} {tname:8} {sname:15} MAE {mae:5.2f}  signed {bias:+6.2f}  {ms:6.1f} ms")

            # Annotated examples for the hardest cases: the most crowded sampled frame.
            if vname in EXAMPLES or vname == "MOT20-02":
                truth = next(iter(truths.values()))
                j = int(np.argmax(truth))
                fidx, img = frames[j]
                label = f"{vname} frame {fidx} | {sname}: {counts[j]} found, truth {truth[j]}"
                stem = vname.split(" ")[0]
                tag = sname.replace(" + ", "-plus-").replace(" ", "-")
                cv2.imwrite(str(out / f"{stem}_f{fidx}_{tag}.jpg"), draw(img, dets[j], label))

    (out / "results.json").write_text(json.dumps(raw, indent=1))
    lines = ["| Video | Truth | Setup | Frames | MAE | Mean signed error | ms/frame |", "|---|---|---|---|---|---|---|"]
    lines += [f"| {v} | {t} | {s} | {n} | {m:.2f} | {b:+.2f} | {ms:.0f} |" for v, t, s, n, m, b, ms in rows]
    (out / "table.md").write_text("\n".join(lines) + "\n")
    print(f"\nWrote {out / 'table.md'} and {out / 'results.json'}")


def timeline(media, conf, setup):
    """Count with one setup every 2 s through each clip, as the dashboard will."""
    tiny = Detector(media / "yolox_tiny.onnx", 416, conf)
    fn = {"tiny": tiny.detect, "tiny-tiled-whole": lambda img: detect_tiled(tiny, img, whole=True)}[setup]
    for name, file in {"MOT20-02": MOT_VIDEO, **CLIPS}.items():
        n, fps = video_info(media / file)
        counts = [len(fn(img)) for _, img in read_frames(media / file, range(0, n, round(2 * fps)))]
        q = np.percentile(counts, [0, 25, 50, 75, 100]).round(1).tolist()
        print(f"{name:24} {setup}: {len(counts)} frames, min/p25/median/p75/max {q}  counts {counts}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("command", choices=["frames", "run", "timeline"])
    p.add_argument("--setup", default="tiny-tiled-whole", choices=["tiny", "tiny-tiled-whole"])
    p.add_argument("--media", type=Path, default=REPO / ".orch/crowd/media")
    p.add_argument("--out", type=Path, default=REPO / ".orch/crowd/bench")
    p.add_argument("--conf", type=float, default=0.35)
    p.add_argument("--no-s-tiled", action="store_true", help="skip YOLOX-s tiled (slowest)")
    a = p.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    if a.command == "frames":
        save_clip_frames(a.media, a.out / "frames")
    elif a.command == "timeline":
        timeline(a.media, a.conf, a.setup)
    else:
        run(a.media, a.out, a.conf, not a.no_s_tiled)


if __name__ == "__main__":
    main()
