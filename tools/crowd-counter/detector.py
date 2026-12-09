"""Person detector: YOLOX (ONNX) on the CPU.

Pre- and postprocessing follow the official YOLOX ONNX demo
(YOLOX/demo/ONNXRuntime/onnx_inference.py and yolox/utils/demo_utils.py):
letterbox with grey 114, BGR order, no normalisation, grid/stride decoding, NMS.
"""

import cv2
import numpy as np
import onnxruntime as ort

PERSON = 0  # COCO class 0
STRIDES = (8, 16, 32)


class Detector:
    def __init__(self, model_path, input_size, conf=0.35, nms=0.45, threads=None):
        opts = ort.SessionOptions()
        if threads:  # None: onnxruntime's default (all physical cores)
            opts.intra_op_num_threads = threads
        self.session = ort.InferenceSession(str(model_path), opts, providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name
        self.size = input_size  # 416 for yolox_tiny, 640 for yolox_s
        self.conf = conf
        self.nms = nms
        self.grids, self.strides = make_grids(input_size)

    def detect(self, img):
        """Return person boxes in img as an (N, 5) array: x1, y1, x2, y2, score."""
        blob, ratio = letterbox(img, self.size)
        out = self.session.run(None, {self.input_name: blob[None]})[0][0]  # (anchors, 85)

        # Decode: centre = (offset + grid cell) * stride, size = exp(raw) * stride.
        xy = (out[:, :2] + self.grids) * self.strides
        wh = np.exp(out[:, 2:4]) * self.strides
        score = out[:, 4] * out[:, 5 + PERSON]  # objectness x person probability

        keep = score >= self.conf
        xy, wh, score = xy[keep], wh[keep], score[keep]
        boxes = np.concatenate([xy - wh / 2, xy + wh / 2], axis=1) / ratio
        dets = np.concatenate([boxes, score[:, None]], axis=1)
        return dets[nms(dets, self.nms)]


def letterbox(img, size):
    """Resize to fit size x size keeping the aspect ratio, pad bottom/right with 114."""
    h, w = img.shape[:2]
    r = min(size / h, size / w)
    resized = cv2.resize(img, (int(w * r), int(h * r)), interpolation=cv2.INTER_LINEAR)
    padded = np.full((size, size, 3), 114, dtype=np.uint8)
    padded[: resized.shape[0], : resized.shape[1]] = resized
    blob = np.ascontiguousarray(padded.transpose(2, 0, 1), dtype=np.float32)  # HWC -> CHW
    return blob, r


def make_grids(size):
    """Cell coordinates and stride for every output row, in the model's output order."""
    grids, strides = [], []
    for s in STRIDES:
        n = size // s
        xv, yv = np.meshgrid(np.arange(n), np.arange(n))
        grids.append(np.stack([xv, yv], axis=-1).reshape(-1, 2))
        strides.append(np.full((n * n, 1), s))
    return np.concatenate(grids).astype(np.float32), np.concatenate(strides).astype(np.float32)


def nms(dets, thr):
    """Greedy non-maximum suppression. Returns the indices of the boxes to keep."""
    x1, y1, x2, y2, score = dets.T
    areas = (x2 - x1) * (y2 - y1)
    order = score.argsort()[::-1]
    keep = []
    while order.size:
        i = order[0]
        keep.append(i)
        rest = order[1:]
        iw = np.maximum(0, np.minimum(x2[i], x2[rest]) - np.maximum(x1[i], x1[rest]))
        ih = np.maximum(0, np.minimum(y2[i], y2[rest]) - np.maximum(y1[i], y1[rest]))
        inter = iw * ih
        iou = inter / (areas[i] + areas[rest] - inter)
        order = rest[iou <= thr]
    return np.array(keep, dtype=int)


def tiles(w, h, grid=2, overlap=0.2):
    """Crops (x, y, w, h) of a grid x grid layout; neighbours share `overlap` of a tile."""
    tw = int(w / (grid - (grid - 1) * overlap))
    th = int(h / (grid - (grid - 1) * overlap))
    xs = np.linspace(0, w - tw, grid).astype(int)
    ys = np.linspace(0, h - th, grid).astype(int)
    return [(x, y, tw, th) for y in ys for x in xs]


def detect_tiled(detector, img, grid=2, overlap=0.2, whole=False):
    """Run the detector on overlapping crops and merge the boxes with NMS.

    whole=False: tiles only. A person cut by a tile border gets one partial box
    in each tile; those boxes overlap too little for NMS, so they are counted twice.
    whole=True: also run on the whole frame, which sees big people uncut. A tile box
    that touches a border shared with another tile ("cut") is kept only when less
    than half of it lies inside a box we already have.
    """
    h, w = img.shape[:2]
    found = [detector.detect(img)] if whole else []
    cut = []
    for x, y, tw, th in tiles(w, h, grid, overlap):
        dets = detector.detect(img[y : y + th, x : x + tw])
        dets[:, [0, 2]] += x
        dets[:, [1, 3]] += y
        if whole:
            is_cut = touches_inner_border(dets, x, y, x + tw, y + th, w, h)
            cut.append(dets[is_cut])
            dets = dets[~is_cut]
        found.append(dets)
    dets = np.concatenate(found)
    dets = dets[nms(dets, detector.nms)]
    if whole:
        cut = np.concatenate(cut)
        for box in cut[np.argsort(-(cut[:, 2] - cut[:, 0]) * (cut[:, 3] - cut[:, 1]))]:  # big first
            if inside_fraction(box, dets).max(initial=0) < 0.5:
                dets = np.vstack([dets, box])
    return dets


def touches_inner_border(dets, x1, y1, x2, y2, w, h, margin=2):
    """True for boxes that reach an edge of the tile (x1, y1, x2, y2) lying inside the frame."""
    return (
        ((x1 > 0) & (dets[:, 0] <= x1 + margin))
        | ((x2 < w) & (dets[:, 2] >= x2 - margin))
        | ((y1 > 0) & (dets[:, 1] <= y1 + margin))
        | ((y2 < h) & (dets[:, 3] >= y2 - margin))
    )


def inside_fraction(box, others):
    """For each box in others: the fraction of box's area that lies inside it."""
    iw = np.maximum(0, np.minimum(box[2], others[:, 2]) - np.maximum(box[0], others[:, 0]))
    ih = np.maximum(0, np.minimum(box[3], others[:, 3]) - np.maximum(box[1], others[:, 1]))
    return iw * ih / ((box[2] - box[0]) * (box[3] - box[1]))


def touches_inner_border(dets, x, y, tw, th, w, h, margin=2):
    """True for boxes (in tile coordinates) that reach a tile edge inside the frame."""
    x1, y1, x2, y2 = dets[:, 0], dets[:, 1], dets[:, 2], dets[:, 3]
    return (
        ((x > 0) & (x1 <= margin))
        | ((x + tw < w) & (x2 >= tw - margin))
        | ((y > 0) & (y1 <= margin))
        | ((y + th < h) & (y2 >= th - margin))
    )
