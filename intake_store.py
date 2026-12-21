"""등록 대기 큐 — 「사진 정리」에서 잘라낸 시편 이미지를 잠시 쌓아 두는 곳.

데이터 폴더 아래 _intake/queue.json 과 이미지 파일로 남는다(서버를 껐다 켜도 유지).
아직 어느 시편인지 정해지지 않은 사진이라 patterns/ 를 건드리지 않는다.
"""
from __future__ import annotations

import json
import os
import re
import time
import uuid

ID_RE = re.compile(r"^i[0-9a-zA-Z_-]{4,40}$")
EDITABLE = ("code", "colorCode", "colorName", "note", "src", "layers")


def _dir(data):
    return os.path.join(data, "_intake")


def _qpath(data):
    return os.path.join(_dir(data), "queue.json")


def load(data):
    try:
        with open(_qpath(data), encoding="utf-8") as f:
            doc = json.load(f)
    except Exception:
        doc = {}
    if not isinstance(doc, dict) or not isinstance(doc.get("items"), list):
        doc = {"items": []}
    return doc


def save(data, doc):
    os.makedirs(_dir(data), exist_ok=True)
    p = _qpath(data)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
    os.replace(tmp, p)


def list_items(data):
    return load(data)["items"]


def _check_id(item_id):
    if not isinstance(item_id, str) or not ID_RE.match(item_id):
        raise ValueError("등록 대기 id 형식 오류")
    return item_id


def add(data, raw: bytes, ext: str, w: int = 0, h: int = 0, src: str = ""):
    """이미지 한 장을 등록 대기에 넣는다. ext 는 '.jpg' / '.png'."""
    if not raw:
        raise ValueError("이미지가 비어 있습니다")
    ext = (ext or ".jpg").lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        raise ValueError("지원하지 않는 이미지 형식")
    item_id = "i" + time.strftime("%y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:4]
    fname = item_id + ext
    doc = load(data)
    os.makedirs(_dir(data), exist_ok=True)
    with open(os.path.join(_dir(data), fname), "wb") as f:
        f.write(raw)
    item = {"id": item_id, "file": fname, "w": int(w or 0), "h": int(h or 0), "src": str(src or "")[:200],
                        "addedAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "code": "", "colorCode": "", "colorName": "", "note": "",
            "layers": [{"layer": "1도", "plate": "", "pattern": ""}]}
    doc["items"].append(item)
    save(data, doc)
    return item


def update(data, item_id, patch):
    _check_id(item_id)
    doc = load(data)
    for it in doc["items"]:
        if it.get("id") == item_id:
            if isinstance(patch, dict):
                for k in EDITABLE:
                    if k not in patch:
                        continue
                    if k == "layers":
                        # 도수별 동판 번호·패턴 정보 배열 검증 (최대 12개, 각 값 100자)
                        raw_layers = patch[k]
                        if isinstance(raw_layers, list):
                            cleaned = []
                            for idx, row in enumerate(raw_layers[:12]):
                                if not isinstance(row, dict):
                                    continue
                                layer = str(row.get("layer") or f"{idx + 1}도").strip()[:100]
                                plate = str(row.get("plate") if row.get("plate") is not None else "")[:100]
                                pattern = str(row.get("pattern") if row.get("pattern") is not None else "")[:100]
                                cleaned.append({"layer": layer or f"{idx + 1}도", "plate": plate, "pattern": pattern})
                            it[k] = cleaned
                    else:
                        it[k] = str(patch[k] if patch[k] is not None else "")[:200]
            save(data, doc)
            return it
    raise KeyError("등록 대기에 없는 항목입니다")


def remove(data, item_id):
    _check_id(item_id)
    doc = load(data)
    hit = next((it for it in doc["items"] if it.get("id") == item_id), None)
    if hit is None:
        raise KeyError("등록 대기에 없는 항목입니다")
    doc["items"] = [it for it in doc["items"] if it.get("id") != item_id]
    save(data, doc)
    try:
        os.remove(os.path.join(_dir(data), hit.get("file") or ""))
    except OSError:
        pass
    return hit


def image_path(data, item_id):
    _check_id(item_id)
    it = next((x for x in load(data)["items"] if x.get("id") == item_id), None)
    if it is None:
        return None
    p = os.path.join(_dir(data), os.path.basename(it.get("file") or ""))
    return p if os.path.isfile(p) else None
