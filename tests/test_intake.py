#!/usr/bin/env python3
"""등록 대기 큐 테스트 — 저장소(intake_store)와 HTTP API.  python3 -m unittest discover -s tests -v"""
import http.client
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import server  # noqa: E402
import intake_store  # noqa: E402

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    Image = None


def png_bytes(w=40, h=20):
    im = Image.new("RGB", (w, h), (200, 30, 30))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


class TestStore(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="intake-")

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_add_list_update_remove(self):
        it = intake_store.add(self.dir, png_bytes(), ".png", 40, 20, "사진1.png")
        self.assertTrue(it["id"].startswith("i"))
        self.assertEqual(len(intake_store.list_items(self.dir)), 1)
        self.assertTrue(os.path.isfile(intake_store.image_path(self.dir, it["id"])))

        up = intake_store.update(self.dir, it["id"], {"code": "M-01120-M1", "colorCode": "BK", "junk": "무시"})
        self.assertEqual(up["code"], "M-01120-M1")
        self.assertNotIn("junk", up)

        removed = intake_store.remove(self.dir, it["id"])
        self.assertEqual(removed["id"], it["id"])
        self.assertEqual(intake_store.list_items(self.dir), [])
        self.assertIsNone(intake_store.image_path(self.dir, it["id"]))

    def test_layers_list_roundtrip(self):
        it = intake_store.add(self.dir, png_bytes(), ".png", 40, 20, "a.png")
        self.assertEqual(it["layers"], [{"layer": "1도", "plate": "", "pattern": ""}])
        up = intake_store.update(self.dir, it["id"], {"layers": [
            {"layer": "1도", "plate": "26_136", "pattern": "M-1 1도"},
            {"layer": "2도", "plate": "26_137", "pattern": ""},
        ]})
        self.assertEqual(len(up["layers"]), 2)
        self.assertEqual(up["layers"][0]["plate"], "26_136")
        self.assertEqual(up["layers"][1]["layer"], "2도")
        # 이상한 모양은 조용히 무시하지 않고 거부한다
        with self.assertRaises(ValueError):
            intake_store.update(self.dir, it["id"], {"layers": "not-a-list"})
        with self.assertRaises(ValueError):
            intake_store.update(self.dir, it["id"], {"layers": []})
        # 도수명은 보낸 값을 믿지 않고 배열 순서대로 다시 매긴다 · plate 는 strip
        up3 = intake_store.update(self.dir, it["id"], {"layers": [
            {"layer": "아무말", "plate": " 26_200 ", "pattern": ""},
            {"layer": "x", "plate": "26_201", "pattern": "p"},
        ]})
        self.assertEqual([r["layer"] for r in up3["layers"]], ["1도", "2도"])
        self.assertEqual(up3["layers"][0]["plate"], "26_200")

    def test_bad_id_rejected(self):
        with self.assertRaises(ValueError):
            intake_store.update(self.dir, "../../etc/passwd", {"code": "x"})
        with self.assertRaises(KeyError):
            intake_store.remove(self.dir, "i000000-000000-aaaa")

    def test_empty_image_rejected(self):
        with self.assertRaises(ValueError):
            intake_store.add(self.dir, b"", ".png")


@unittest.skipIf(Image is None, "Pillow 없음")
class TestApi(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = server.Server(("127.0.0.1", 0), server.Handler)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="intake-http-")
        self.saved = {k: getattr(server, k) for k in ("DATA", "BACKUP", "PATTERNS")}
        server.DATA = self.dir
        server.BACKUP = os.path.join(self.dir, "_backup")
        server.PATTERNS = os.path.join(self.dir, "patterns")
        os.makedirs(server.PATTERNS)
        self.cfg = dict(server.CFG)
        server.CFG.pop("requireCfAccess", None)
        server.CFG["worklogDir"] = os.path.join(self.dir, "없음")

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(server, k, v)
        server.CFG.clear()
        server.CFG.update(self.cfg)
        shutil.rmtree(self.dir, ignore_errors=True)

    def req(self, method, path, body=None, ctype="application/json"):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        c.request(method, path, body=data, headers={"Host": "localhost", "Content-Type": ctype})
        r = c.getresponse()
        raw = r.read()
        c.close()
        try:
            return r.status, json.loads(raw)
        except ValueError:
            return r.status, raw

    def test_upload_list_image_meta_delete(self):
        st, j = self.req("POST", "/api/intake?src=" + "A%20B.png" + "&w=40&h=20", png_bytes(), "image/png")
        self.assertEqual(st, 200, j)
        item = j["item"]
        self.assertEqual((item["w"], item["h"]), (40, 20))
        self.assertTrue(item["file"].endswith(".png"))

        st, j = self.req("GET", "/api/intake")
        self.assertEqual(len(j["items"]), 1)

        st, raw = self.req("GET", f"/api/intake/{item['id']}/img")
        self.assertEqual(st, 200)
        self.assertTrue(raw[:8] == b"\x89PNG\r\n\x1a\n")

        st, j = self.req("PUT", f"/api/intake/{item['id']}", {"code": "G-60813-L1", "colorCode": "BK"})
        self.assertEqual(st, 200)
        self.assertEqual(j["item"]["code"], "G-60813-L1")

        st, j = self.req("DELETE", f"/api/intake/{item['id']}")
        self.assertEqual(st, 200)
        st, j = self.req("GET", "/api/intake")
        self.assertEqual(j["items"], [])
        st, j = self.req("GET", f"/api/intake/{item['id']}/img")
        self.assertEqual(st, 404)

    def test_unknown_id_is_404_or_400(self):
        st, _ = self.req("GET", "/api/intake/i000000-000000-xxxx/img")
        self.assertIn(st, (400, 404))


if __name__ == "__main__":
    unittest.main()
