#!/usr/bin/env python3
"""server.py 회귀 테스트 (표준 라이브러리 unittest).

    python3 -m unittest discover -s tests -v

임시 데이터 폴더와 가짜 rdp.db로 실제 HTTP 서버를 띄워서 확인한다.
"""
import base64
import hashlib
import http.client
import io
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server  # noqa: E402

SCHEMA = """CREATE TABLE rdp_mixes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, project TEXT, pattern_code TEXT,
  plate TEXT, layer TEXT, batch_no TEXT, is_base INTEGER DEFAULT 0,
  mt REAL, bk REAL, wh REAL, ye REAL, rd REAL, cl REAL, ye_d REAL, bl REAL, vl REAL,
  matting_agent_pct REAL, matting_agent_g REAL, thinner_pct REAL, thinner_g REAL,
  hardener_pct REAL, hardener_g REAL,
  result TEXT, change_summary TEXT, notes TEXT, coating_code TEXT,
  UNIQUE(project, pattern_code, plate, layer, batch_no))"""   # 실제 rdp.db와 같은 제약


def mix(layer, batch, plate, bk=10.0, **kw):
    m = {"layer": layer, "batch": batch, "plate": plate, "inks": {"BK": bk}, "result": "", "isReference": False}
    m.update(kw)
    return m


def pattern(pid, project, code, variations, rev="2026-10-01T10:00:00"):
    d = {"schemaVersion": 2, "id": pid, "project": project, "pattern": {"code": code, "name": ""},
         "label": {"item": "Design Sample", "type": "Padprint Layer 1"}, "work": {},
         "variations": variations}
    if rev is not None:
        d["updatedAt"] = rev
    return d


class Base(unittest.TestCase):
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
        self.tmp = tempfile.mkdtemp(prefix="rdp-test-")
        d = self.tmp
        self.patches = [mock.patch.multiple(
            server, DATA=d, PATTERNS=os.path.join(d, "patterns"), IMAGES=os.path.join(d, "images"),
            THUMBS=os.path.join(d, "_thumb"), ORIG=os.path.join(d, "_orig"), BACKUP=os.path.join(d, "_backup"), TRASH=os.path.join(d, "_trash"),
            PROPOSALS=os.path.join(d, "proposals"), UI_STATE=os.path.join(d, "_ui", "state.json"),
            CONFIG_PATH=os.path.join(d, "config.json"))]
        for p in self.patches:
            p.start()
        self.cfg_backup = dict(server.CFG)
        server.ensure_dirs()
        self.db = os.path.join(d, "rdp.db")
        con = sqlite3.connect(self.db)
        con.execute(SCHEMA)
        con.commit()
        con.close()
        server.CFG["rdpDbPath"] = self.db
        server.CFG.pop("requireCfAccess", None)
        # 이 맥의 실제 config.json 값이 테스트에 새지 않게 (import 시 로드됨)
        for k in ("cfAccessEmail", "cfAccessAud", "cfAccessTeamDomain", "allowHosts", "requireCfAccess"):
            server.CFG.pop(k, None)

    def tearDown(self):
        server.CFG.clear()
        server.CFG.update(self.cfg_backup)
        for p in self.patches:
            p.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)

    # ---- helpers
    def req(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": "localhost"}
        h.update(headers or {})
        data = None
        if body is not None:
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        c.request(method, path, body=data, headers=h)
        r = c.getresponse()
        raw = r.read()
        c.close()
        try:
            return r.status, json.loads(raw)
        except Exception:
            return r.status, raw

    def write_pattern(self, doc):
        with open(os.path.join(server.PATTERNS, doc["id"] + ".json"), "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False)

    def read_pattern(self, pid):
        with open(os.path.join(server.PATTERNS, pid + ".json"), encoding="utf-8") as f:
            return json.load(f)

    def add_image(self, pid, name="v01.jpg", base=None):
        d = os.path.join(base or server.IMAGES, pid)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, name), "wb") as f:
            f.write(b"\xff\xd8fakejpeg")

    def db_insert(self, project, code, layer, batch, plate, bk=10.0, coating=""):
        con = sqlite3.connect(self.db)
        con.execute("INSERT INTO rdp_mixes (date, project, pattern_code, plate, layer, batch_no, bk, result, coating_code)"
                    " VALUES ('2026-10-01',?,?,?,?,?,?, '',?)", (project, code, plate, layer, batch, bk, coating))
        con.commit()
        con.close()

    def db_counts(self):
        con = sqlite3.connect(self.db)
        rows = dict(((a, b), c) for a, b, c in con.execute(
            "SELECT project, pattern_code, COUNT(*) FROM rdp_mixes GROUP BY 1, 2"))
        con.close()
        return rows

    def push(self, pid):
        """화면처럼: 미리보기에서 받은 계획 지문(planHash)을 함께 보낸다."""
        st, pv = self.req("GET", f"/api/rdp/push-preview/{pid}")
        return self.req("POST", f"/api/rdp/push/{pid}", {"planHash": pv.get("planHash", "") if isinstance(pv, dict) else ""})

    def put(self, pid, doc, rev=None, rename_from=None, create=False):
        h = {}
        if rev:
            h["X-Base-Rev"] = rev
        if rename_from:
            h["X-Rename-From"] = rename_from
        if create:
            h["X-Create"] = "1"
        return self.req("PUT", f"/api/patterns/{pid}", doc, h)


class PortTests(unittest.TestCase):
    """재시작 직후: 끈 서버의 TIME_WAIT 흔적은 '사용 중'이 아니고, 실제로 듣는 서버가 있으면 '사용 중'."""

    def test_time_wait_is_free_but_listener_is_not(self):
        srv = server.Server(("127.0.0.1", 0), server.Handler)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        self.assertFalse(server.port_free(port))           # 듣고 있는 중
        for _ in range(3):                                  # 서버가 먼저 닫는 연결 → 서버 쪽 TIME_WAIT
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            c.request("GET", "/api/health", headers={"Host": "localhost"})
            c.getresponse().read()
            c.close()
        srv.shutdown()
        srv.server_close()
        self.assertTrue(server.port_free(port))
        again = server.Server(("127.0.0.1", port), server.Handler)   # 실제로 다시 켤 수 있다
        again.server_close()


class DemoModeTests(unittest.TestCase):
    """--demo는 임시 폴더만 쓴다: 썸네일·회사 rdp.db·작업일지가 실제 경로로 새지 않게."""
    NAMES = ("DATA", "PATTERNS", "IMAGES", "ORIG", "BACKUP", "TRASH", "PROPOSALS", "THUMBS", "UI_STATE",
             "CONFIG_PATH", "_CFG_MTIME")

    def setUp(self):
        self.saved = {k: getattr(server, k) for k in self.NAMES}
        self.cfg, self.over, self.hosts = dict(server.CFG), dict(server.CFG_OVERRIDES), set(server.SAFE_HOSTS)
        self.tmp, self.cfgdir = "", tempfile.mkdtemp(prefix="rdp-cfg-")

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(server, k, v)
        server.CFG.clear()
        server.CFG.update(self.cfg)
        server.CFG_OVERRIDES.clear()
        server.CFG_OVERRIDES.update(self.over)
        server.SAFE_HOSTS.clear()
        server.SAFE_HOSTS.update(self.hosts)
        shutil.rmtree(self.tmp, ignore_errors=True)
        shutil.rmtree(self.cfgdir, ignore_errors=True)

    def test_demo_uses_only_temp_paths(self):
        server.CFG.update(rdpDbPath="/real/company/rdp.db", worklogDir="/real/worklogs")
        self.tmp = server.enter_demo_mode()
        for k in self.NAMES[1:9]:
            self.assertTrue(getattr(server, k).startswith(self.tmp + os.sep), k)
        db = server.CFG["rdpDbPath"]
        self.assertTrue(db.startswith(self.tmp + os.sep))
        self.assertTrue(server.CFG["worklogDir"].endswith("sample-worklogs"))
        cols = lambda con: [r[1] for r in con.execute("PRAGMA table_info(rdp_mixes)")]   # noqa: E731
        con = sqlite3.connect(db)
        got = cols(con)
        con.close()
        con = sqlite3.connect(":memory:")
        con.execute(SCHEMA)
        self.assertEqual(got, cols(con))            # 서버의 데모 DB = 테스트(실제) 스키마
        con.close()
        # config.json이 바뀌어 다시 읽어도 데모 값이 실제 경로로 돌아가지 않는다
        server.CONFIG_PATH = os.path.join(self.cfgdir, "config.json")
        with open(server.CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump({"rdpDbPath": "/real/company/rdp.db", "worklogDir": "/real/worklogs"}, f)
        server._CFG_MTIME = None
        server.Handler._maybe_reload_cfg(server.Handler.__new__(server.Handler))
        self.assertEqual(server.CFG["rdpDbPath"], db)
        self.assertTrue(server.CFG["worklogDir"].endswith("sample-worklogs"))


class InkMappingTests(Base):
    def register(self, code="YE-D"):
        doc = {"inks": [{"name": "200YE-D", "short_name": "YE-D", "db_ink": code}]}
        old = server.lab_api.load_library(server.DATA).get("updatedAt", "")
        status, _ = server.lab_api.save_library(server.DATA, server.BACKUP, doc, old)
        self.assertEqual(status, 200)

    def document(self):
        return pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": [
            mix("1도", "1", "26_028", inks={"200YE-D": 10, "YE-D": 5})]}])

    def test_unmapped_blocks_entire_export_and_apply(self):
        doc = self.document()
        v = doc["variations"][0]
        v["mixes"].append(mix("1도", "2", "26_028"))
        plan = server.plan_push(doc, [(v, [])])
        self.assertTrue(plan["blocked"])
        self.assertEqual(plan["inserts"], [])
        with self.assertRaises(ValueError):
            server.apply_push("P", "W01", doc, {})
        self.assertEqual(self.db_counts(), {})

    def test_mapped_alias_export_and_diff(self):
        self.register()
        doc = self.document()
        before = json.dumps(doc, sort_keys=True)
        v = doc["variations"][0]
        plan = server.plan_push(doc, [(v, [])])
        self.assertNotIn("blocked", plan)
        server.apply_push("P", "W01", doc, plan)
        with sqlite3.connect(self.db) as con:
            self.assertEqual(con.execute("SELECT ye_d FROM rdp_mixes").fetchone()[0], 15)
        row = mix("1도", "1", "26_028", inks={"YE-D": 15})
        self.assertEqual(server.diff_db(doc, [(v, [row])])["same"], 1)
        self.assertEqual(json.dumps(doc, sort_keys=True), before)

    def test_mapping_change_rejects_old_plan(self):
        self.register()
        doc = self.document()
        plan = server.plan_push(doc, [(doc["variations"][0], [])])
        self.register("YE")
        with self.assertRaisesRegex(ValueError, "미리보기 이후"):
            server.apply_push("P", "W01", doc, plan)
        self.assertEqual(self.db_counts(), {})

    def test_spot_ink_blocks_push_with_spot_reason(self):
        """별색(여러 잉크를 미리 섞은 잉크)은 회사 DB에 칸이 없다 — 재료로 나눠 보내지 않고 막되, 이유에 별색이라고 적는다."""
        old = server.lab_api.load_library(server.DATA).get("updatedAt", "")
        lib = {"inks": [{"name": "800CL", "short_name": "CL", "db_ink": "CL"}],
               "spots": [{"name": "SP-1(8:2)", "components": [{"ink": "CL", "parts": 80}, {"ink": "NEW", "parts": 20}]}]}
        status, _ = server.lab_api.save_library(server.DATA, server.BACKUP, lib, old)
        self.assertEqual(status, 200)
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": [
            mix("1도", "1", "26_028", inks={"sp-1(8:2)": 50, "CL": 5}),
            mix("1도", "2", "26_028", inks={"CL": 5, "SP-1(8:2)": 0}),
            mix("1도", "3", "26_028", inks={"CL": 5, "GOLD": 2})]}])
        v = doc["variations"][0]
        plan = server.plan_push(doc, [(v, [])])
        self.assertEqual(plan["inserts"], [])
        self.assertIn("별색", plan["blocked"])
        self.assertIn("컬러연구소", plan["blocked"])          # GOLD 는 연결 없는 잉크
        spot = [x for x in plan["ink_errors"] if x.get("spot")]
        self.assertEqual([(x["batch"], x["reason"]) for x in spot],
                         [("1", "별색 SP-1(8:2) 50g: 회사 DB에 별색 칸 없음 (재료 잉크로 나눠 보내지 않음)")])
        other = [x["reason"] for x in plan["ink_errors"] if not x.get("spot")]
        self.assertEqual(other, ["GOLD 2g: DB 연결 없음"])  # 0g 별색 줄은 문제 아님
        with self.assertRaisesRegex(ValueError, "별색 SP-1"):
            server.apply_push("P", "W01", doc, {})
        with self.assertRaisesRegex(ValueError, "DB 비교 불가: 별색"):
            server.diff_db(doc, [(v, [])])
        self.assertEqual(self.db_counts(), {})
        # 별색만 걸리면 잉크 연결 안내 없이 별색 이유만
        v["mixes"] = v["mixes"][:2]
        plan = server.plan_push(doc, [(v, [])])
        self.assertNotIn("컬러연구소", plan["blocked"])
        self.assertEqual([x.get("spot") for x in plan["ink_errors"]], [True])
        # 별색이 없는 배합은 지금처럼 보낸다
        v["mixes"] = v["mixes"][1:]
        self.assertNotIn("blocked", server.plan_push(doc, [(v, [])]))

    def test_import_replaces_aliases_and_preserves_custom_inks(self):
        self.register()
        m = {"inks": {"YE-D": 10, "200YE-D": 5, "custom": 7}}
        self.assertTrue(server.apply_db_mix(m, {"inks": {"YE-D": 20}}))
        self.assertEqual(m["inks"], {"200YE-D": 20, "custom": 7})
        # DB 행에 잉크가 비어 있으면(미입력 · 삭제 구분 불가) 아카이브 배합을 지우지 않는다
        self.assertFalse(server.apply_db_mix(m, {"inks": {}}))
        self.assertEqual(m["inks"], {"200YE-D": 20, "custom": 7})


class RevisionTests(Base):
    def setUp(self):
        super().setUp()
        self.doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": [mix("1도", "B1", "26_001")]}])
        self.write_pattern(self.doc)

    def test_same_second_saves_conflict(self):
        """같은 초에 저장해도 두 번째(옛 버전 기준) 저장은 409 — 예전엔 updatedAt이 같아 통과했다."""
        base = server.doc_rev(self.doc)
        st, r1 = self.put("P-W01", dict(self.doc, note="A"), rev=base)
        self.assertEqual(st, 200, r1)
        st, r2 = self.put("P-W01", dict(self.doc, note="B"), rev=base)
        self.assertEqual(st, 409, r2)
        self.assertEqual(self.read_pattern("P-W01")["note"], "A")
        st, r3 = self.put("P-W01", dict(self.doc, note="C"), rev=r1["rev"])
        self.assertEqual(st, 200, r3)
        self.assertNotEqual(r1["rev"], r3["rev"])

    def test_missing_base_rev_is_rejected(self):
        st, r = self.put("P-W01", dict(self.doc, note="X"))
        self.assertEqual(st, 409, r)
        self.assertNotIn("note", self.read_pattern("P-W01"))

    def test_legacy_file_without_any_version_still_saves(self):
        doc = pattern("P-W02", "P", "W02", [{"id": "v01", "mixes": []}], rev=None)
        self.write_pattern(doc)
        st, r = self.put("P-W02", dict(doc, note="ok"))
        self.assertEqual(st, 200, r)
        self.assertTrue(r["rev"])

    def test_delete_requires_current_rev(self):
        path = os.path.join(server.PATTERNS, "P-W01.json")
        st, r = self.req("DELETE", "/api/patterns/P-W01")
        self.assertEqual(st, 409, r)
        st, r = self.req("DELETE", "/api/patterns/P-W01", headers={"X-Base-Rev": "old"})
        self.assertEqual(st, 409, r)
        self.assertTrue(os.path.exists(path))
        st, r = self.req("DELETE", "/api/patterns/P-W01", headers={"X-Base-Rev": server.doc_rev(self.doc)})
        self.assertEqual(st, 200, r)
        self.assertFalse(os.path.exists(path))


class ValidationTests(Base):
    def setUp(self):
        super().setUp()
        self.doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": [mix("1도", "B1", "26_001")]}])
        self.write_pattern(self.doc)
        self.rev = server.doc_rev(self.doc)

    def bad(self, doc):
        before = self.read_pattern("P-W01")
        st, r = self.put("P-W01", doc, rev=self.rev)
        self.assertEqual(st, 400, r)
        self.assertEqual(self.read_pattern("P-W01"), before)   # 실패하면 파일은 그대로
        return r["errors"]

    def test_null_mix_rejected_before_write(self):
        d = json.loads(json.dumps(self.doc))
        d["variations"][0]["mixes"] = [None]
        self.assertIn("객체가 아닙니다", " ".join(self.bad(d)))

    def test_bad_numbers_rejected(self):
        for val in (-1, "abc", True):
            d = json.loads(json.dumps(self.doc))
            d["variations"][0]["mixes"][0]["inks"]["BK"] = val
            self.bad(d)
        d = json.loads(json.dumps(self.doc))
        d["variations"][0]["mixes"][0]["labSce"] = {"L": "x", "a": 1, "b": 2}
        self.bad(d)

    def test_dangling_same_as_rejected(self):
        d = json.loads(json.dumps(self.doc))
        d["variations"][0]["sameAs"] = "v09"
        self.assertIn("같은 배합", " ".join(self.bad(d)))

    def test_bad_image_name_rejected(self):
        d = json.loads(json.dumps(self.doc))
        d["variations"][0]["images"] = ["../x.jpg"]
        self.bad(d)

    def test_numeric_strings_normalized(self):
        d = json.loads(json.dumps(self.doc))
        m = d["variations"][0]["mixes"][0]
        m["inks"] = {"BK": "12.5", "WH": ""}
        m["thinnerG"] = " 3 "
        m["labSce"] = {"L": "50", "a": "-1.5", "b": 2}
        st, r = self.put("P-W01", d, rev=self.rev)
        self.assertEqual(st, 200, r)
        m2 = self.read_pattern("P-W01")["variations"][0]["mixes"][0]
        self.assertEqual(m2["inks"], {"BK": 12.5})
        self.assertEqual(m2["thinnerG"], 3.0)
        self.assertEqual(m2["labSce"], {"L": 50.0, "a": -1.5, "b": 2})

    def test_mix_products_trimmed_and_checked(self):
        """신나 · 경화제 제품 — 앞뒤 공백 떼고, 빈 칸 · None 은 지운다. 글자가 아니거나 너무 길면 저장하지 않는다."""
        for val in (12, ["T-1"], "x" * 81, "T\x01"):
            bad = json.loads(json.dumps(self.doc))
            bad["variations"][0]["mixes"][0]["thinnerProduct"] = val
            self.assertIn("thinnerProduct", " ".join(self.bad(bad)))
        nul = json.loads(json.dumps(self.doc))
        nul["variations"][0]["mixes"][0]["hardenerProduct"] = None
        self.assertEqual(server.validate_pattern(nul), [])
        self.assertNotIn("hardenerProduct", nul["variations"][0]["mixes"][0])
        d = json.loads(json.dumps(self.doc))
        m = d["variations"][0]["mixes"][0]
        m["thinnerProduct"] = "  데모신나 T-1 "
        m["hardenerProduct"] = "   "
        st, r = self.put("P-W01", d, rev=self.rev)
        self.assertEqual(st, 200, r)
        m2 = self.read_pattern("P-W01")["variations"][0]["mixes"][0]
        self.assertEqual(m2["thinnerProduct"], "데모신나 T-1")
        self.assertNotIn("hardenerProduct", m2)

    def test_duplicate_reference_is_warning(self):
        d = json.loads(json.dumps(self.doc))
        d["variations"][0]["mixes"] = [mix("1도", "B1", "26_001", isReference=True),
                                       mix("1도", "B2", "26_001", isReference=True)]
        st, r = self.put("P-W01", d, rev=self.rev)
        self.assertEqual(st, 200, r)
        self.assertEqual(len(r["warnings"]), 1)

    def test_wrong_shapes_rejected(self):
        for path, val in ((("label",), "Design Sample"), (("work",), []), (("work", "plate"), {"a": 1}),
                          (("pattern", "tags"), [{"x": 1}]), (("history",), "memo")):
            d = json.loads(json.dumps(self.doc))
            o = d
            for k in path[:-1]:
                o = o[k]
            o[path[-1]] = val
            self.assertIn(path[-1], " ".join(self.bad(d)))
        d = json.loads(json.dumps(self.doc))
        d["variations"][0]["coating"] = "C1000"
        self.assertIn("coating", " ".join(self.bad(d)))


class ThumbTests(Base):
    def test_odd_widths_share_fixed_steps(self):
        """아무 폭이나 캐시하면 축소본이 끝없이 쌓인다 → 정해진 단계로 올려서 저장."""
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow 없음")
        os.makedirs(os.path.join(server.IMAGES, "P-W01"))
        Image.new("RGB", (2400, 988), (80, 80, 80)).save(os.path.join(server.IMAGES, "P-W01", "a.jpg"))
        for w in (130, 200, 239, 481, 999, 1999, 9999):
            st, body = self.req("GET", f"/api/thumb/P-W01/a.jpg?w={w}")
            self.assertEqual(st, 200, w)
        self.assertEqual(sorted(os.listdir(os.path.join(server.THUMBS, "P-W01"))),
                         ["1440-a.jpg", "2000-a.jpg", "240-a.jpg", "960-a.jpg"])
        self.assertEqual(self.req("GET", "/api/thumb/P-W01/a.jpg?w=abc")[0], 400)


class SmallServerTests(Base):
    def test_sync_all_is_allowed_in_lan_mode(self):
        """DB는 읽기만 하는 동기화 — 한 건씩 가져오기처럼 LAN 모드에서도 된다 (DB 쓰기만 allowLanWrite)."""
        with mock.patch.object(server, "LAN_MODE", True):
            self.assertEqual(self.req("POST", "/api/rdp/sync-all")[0], 200)
            self.assertEqual(self.req("POST", "/api/rdp/push/P-W01", {"planHash": "x"})[0], 403)   # DB 쓰기는 그대로 막힘

    def test_open_folder_only_from_this_computer(self):
        with mock.patch.object(server.subprocess, "Popen") as popen, mock.patch.object(server.os, "startfile", create=True):
            self.assertEqual(self.req("POST", "/api/open-folder")[0], 200)
            with mock.patch.object(server.Handler, "_is_local_direct", lambda self: False):
                self.assertEqual(self.req("POST", "/api/open-folder")[0], 403)
        self.assertLessEqual(popen.call_count, 1)

    def test_merge_sort_survives_numeric_layer(self):
        v = {"mixes": [mix(1, "B1", "26_001"), mix("1도", "A1", "26_001")]}
        server.merge_mixes(v, [])
        self.assertEqual([m["batch"] for m in v["mixes"]], ["B1", "A1"])

    def test_prune_old_only_when_configured(self):
        folder = os.path.join(self.tmp, "box")
        os.makedirs(os.path.join(folder, "old-dir"))
        for name in ("old.json", "new.json"):
            with open(os.path.join(folder, name), "w") as f:
                f.write("x")
        old = time.time() - 40 * 86400
        for name in ("old.json", "old-dir"):
            os.utime(os.path.join(folder, name), (old, old))
        self.assertEqual(server.prune_old(folder, None), 0)
        self.assertEqual(server.prune_old(folder, 30), 2)
        self.assertEqual(os.listdir(folder), ["new.json"])


class ShapeTests(Base):
    """label·work가 빠진 문서 하나가 목차 전체를 멈추게 하던 문제."""

    def test_missing_label_and_work_are_filled_on_save(self):
        d = {"schemaVersion": 2, "project": "ZZ", "pattern": {"code": "T1", "tags": "우드, 엠보"},
             "variations": [{"id": "v01"}]}
        st, r = self.put("ZZ-T1", d, create=True)
        self.assertEqual(st, 200, r)
        saved = self.read_pattern("ZZ-T1")
        self.assertEqual((saved["label"], saved["work"]), ({}, {}))
        self.assertEqual(saved["pattern"]["tags"], ["우드", "엠보"])
        self.assertEqual(saved["variations"][0]["coating"], [])

    def test_plate_text_becomes_list(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": []}])
        doc["work"] = {"plate": "26_001, 26_002"}
        st, r = self.put("P-W01", doc, create=True)
        self.assertEqual(st, 200, r)
        self.assertEqual(self.read_pattern("P-W01")["work"]["plate"], ["26_001", "26_002"])

    def test_listing_reads_bad_files_safely(self):
        ok = pattern("A-1", "A", "1", [{"id": "v01"}])
        del ok["label"], ok["work"]
        self.write_pattern(ok)
        odd = pattern("B-1", "B", "1", [{"id": "v01", "coating": "x"}, None])
        odd["label"] = "문자열 라벨"
        self.write_pattern(odd)
        broken = pattern("C-1", "C", "1", [{"id": "v01"}])
        broken["pattern"] = "C 1"
        self.write_pattern(broken)
        st, r = self.req("GET", "/api/patterns")
        self.assertEqual(st, 200)
        got = {p["id"]: p for p in r["patterns"]}
        self.assertEqual(sorted(got), ["A-1", "B-1"])               # 뼈대가 없는 C-1만 뺀다
        self.assertEqual((got["A-1"]["label"], got["A-1"]["work"]), ({}, {}))
        self.assertEqual(got["B-1"]["label"], {})
        self.assertEqual(got["B-1"]["variations"], [{"id": "v01", "coating": []}])
        errs = " ".join(r["errors"])
        self.assertIn("B-1.json", errs)
        self.assertIn("C-1.json", errs)
        self.assertNotIn("A-1.json", errs)                           # 빈 칸 채우기는 오류가 아니다
        self.assertEqual(self.read_pattern("B-1")["label"], "문자열 라벨")   # 읽기만 하고 파일은 안 바꾼다


class UploadTests(Base):
    def test_same_second_uploads_get_distinct_names(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow 없음")
        buf = io.BytesIO()
        Image.new("RGB", (340, 140), (120, 80, 40)).save(buf, format="PNG")
        raw = buf.getvalue()
        a = server.process_upload("P-W01", "v01", 1, raw, {})
        b = server.process_upload("P-W01", "v01", 1, raw, {})
        self.assertNotEqual(a["file"], b["file"])
        names = os.listdir(os.path.join(server.IMAGES, "P-W01"))
        self.assertIn(a["file"], names)
        self.assertIn(b["file"], names)
        self.assertFalse([n for n in names if n.endswith(".part")])


class UploadInputTests(Base):
    """잘못된 업로드 입력은 500이 아니라 400 (전에는 slot=abc·깨진 그림이 서버 오류로 보였다)."""

    def png(self):
        from PIL import Image
        buf = io.BytesIO()
        Image.new("RGB", (340, 140), (120, 80, 40)).save(buf, format="PNG")
        return buf.getvalue()

    def put_img(self, query, body):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.request("PUT", "/api/image/P-W01/v01" + query, body=body,
                  headers={"Host": "localhost", "Content-Type": "application/octet-stream"})
        r = c.getresponse()
        r.read()
        c.close()
        return r.status

    def test_bad_inputs_are_400(self):
        try:
            ok = self.png()
        except ImportError:
            self.skipTest("Pillow 없음")
        for q in ("?slot=abc", "?slot=0", "?slot=1&x=abc&y=0&w=10&h=10", "?slot=1&x=-5&y=0&w=10&h=10", "?slot=1&x=nan&y=0&w=1&h=1"):
            self.assertEqual(self.put_img(q, ok), 400, q)
        self.assertEqual(self.put_img("?slot=1", b"not an image"), 400)
        self.assertEqual(self.put_img("?slot=1", b""), 400)
        self.assertEqual(self.put_img("?slot=1&x=0&y=0&w=340&h=140", ok), 200)

    def test_unservable_image_names_are_rejected_on_save(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "images": ["v01.jpg"]}])
        self.write_pattern(doc)
        for bad in ("사진.jpg", "a.gif", "a b.jpg"):
            d = json.loads(json.dumps(doc))
            d["variations"][0]["images"] = [bad]
            st, r = self.put("P-W01", d, rev=server.doc_rev(doc))
            self.assertEqual(st, 400, bad)
            self.assertIn("쓸 수 없는 이미지 이름", " ".join(r["errors"]))

    def test_abandoned_presave_uploads_are_trashed_after_a_week(self):
        old = time.time() - 8 * 86400
        for pid in ("NEW-1", "NEW-2", "P-W01"):
            self.add_image(pid, "a.jpg")
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01"}]))
        for pid in ("NEW-1", "P-W01"):
            os.utime(os.path.join(server.IMAGES, pid, "a.jpg"), (old, old))
        self.assertEqual(server.gc_unsaved_uploads(), ["images/NEW-1"])   # 일주일 지난 것만, 저장된 시편은 그대로
        self.assertTrue(os.path.isdir(os.path.join(server.IMAGES, "NEW-2")))
        self.assertTrue(os.path.isdir(os.path.join(server.IMAGES, "P-W01")))


class RenameTests(Base):
    def test_rename_without_updatedAt(self):
        """예전/데모 데이터(updatedAt 없음)도 rename 되고 새 savedAt이 돌아온다."""
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": []}], rev=None)
        self.write_pattern(doc)
        self.add_image("P-W01")
        self.add_image("P-W01", "src.heic", base=server.ORIG)
        doc2 = dict(doc, id="P-W05", pattern={"code": "W05"})
        st, r = self.put("P-W05", doc2, rename_from="P-W01")
        self.assertEqual(st, 200, r)
        self.assertTrue(r["savedAt"])
        self.assertFalse(os.path.exists(os.path.join(server.PATTERNS, "P-W01.json")))
        self.assertEqual(self.read_pattern("P-W05")["id"], "P-W05")
        st, _ = self.req("GET", "/img/P-W05/v01.jpg")
        self.assertEqual(st, 200)
        self.assertTrue(os.path.isfile(os.path.join(server.ORIG, "P-W05", "src.heic")))
        self.assertFalse(os.path.exists(os.path.join(server.IMAGES, "P-W01")))

    def test_rename_target_images_exist(self):
        """대상 이미지 폴더가 이미 있으면 409, 원본은 그대로 (폴더 안으로 들어가지 않음)."""
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": []}])
        self.write_pattern(doc)
        self.add_image("P-W01")
        os.makedirs(os.path.join(server.IMAGES, "P-W09"))
        st, r = self.put("P-W09", dict(doc, id="P-W09", pattern={"code": "W09"}), rev=doc["updatedAt"], rename_from="P-W01")
        self.assertEqual(st, 409, r)
        self.assertTrue(os.path.isfile(os.path.join(server.PATTERNS, "P-W01.json")))
        self.assertTrue(os.path.isfile(os.path.join(server.IMAGES, "P-W01", "v01.jpg")))
        self.assertEqual(os.listdir(os.path.join(server.IMAGES, "P-W09")), [])

    def test_rename_failure_rolls_back(self):
        """중간에 실패하면 옛 ID의 JSON·이미지·원본이 그대로 남는다."""
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": []}])
        self.write_pattern(doc)
        self.add_image("P-W01")
        self.add_image("P-W01", "src.heic", base=server.ORIG)
        with mock.patch.object(server, "move_to_trash", side_effect=OSError("disk full")):
            st, r = self.put("P-W05", dict(doc, id="P-W05", pattern={"code": "W05"}), rev=doc["updatedAt"], rename_from="P-W01")
        self.assertEqual(st, 500, r)
        self.assertTrue(os.path.isfile(os.path.join(server.PATTERNS, "P-W01.json")))
        self.assertFalse(os.path.exists(os.path.join(server.PATTERNS, "P-W05.json")))
        self.assertTrue(os.path.isfile(os.path.join(server.IMAGES, "P-W01", "v01.jpg")))
        self.assertTrue(os.path.isfile(os.path.join(server.ORIG, "P-W01", "src.heic")))
        self.assertFalse(os.path.exists(os.path.join(server.IMAGES, "P-W05")))

    def test_rename_stale_rev(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": []}])
        self.write_pattern(doc)
        st, r = self.put("P-W05", dict(doc, id="P-W05", pattern={"code": "W05"}), rev="2020-01-01T00:00:00", rename_from="P-W01")
        self.assertEqual(st, 409)
        self.assertTrue(r.get("conflict"))
        self.assertTrue(os.path.isfile(os.path.join(server.PATTERNS, "P-W01.json")))

    def test_bad_ids_are_400(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": []}])
        self.write_pattern(doc)
        st, _ = self.put("P-W05", doc, rename_from="../x")
        self.assertEqual(st, 400)
        st, _ = self.req("PUT", "/api/patterns/", doc)
        self.assertEqual(st, 400)
        st, _ = self.put("P-W05", dict(doc, id="P-W05"), rename_from="P-NONE")
        self.assertEqual(st, 404)


class LeftoverTests(Base):
    """삭제할 때 _orig·_thumb도 정리 — 남으면 그 이름으로 바꾸기가 막히고, 새 시편에 옛 원본이 섞였다."""

    def touch(self, base, pid, name="x.jpg"):
        os.makedirs(os.path.join(base, pid), exist_ok=True)
        with open(os.path.join(base, pid, name), "wb") as f:
            f.write(b"x")

    def trash(self):
        return " ".join(os.listdir(server.TRASH))

    def test_delete_moves_originals_and_drops_thumbs(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "images": ["x.jpg"]}])
        self.write_pattern(doc)
        for base in (server.IMAGES, server.ORIG, server.THUMBS):
            self.touch(base, "P-W01")
        st, r = self.req("DELETE", "/api/patterns/P-W01", headers={"X-Base-Rev": server.doc_rev(doc)})
        self.assertEqual(st, 200, r)
        for base in (server.IMAGES, server.ORIG, server.THUMBS):
            self.assertFalse(os.path.exists(os.path.join(base, "P-W01")), base)
        self.assertIn("P-W01_orig", self.trash())

    def test_rename_onto_old_leftover_works(self):
        self.touch(server.ORIG, "P-W09")                       # 예전에 지운 P-W09의 원본만 남은 상태
        doc = pattern("P-W01", "P", "W01", [{"id": "v01"}])
        self.write_pattern(doc)
        d = json.loads(json.dumps(doc))
        d["pattern"]["code"] = "W09"
        st, r = self.put("P-W09", d, rev=server.doc_rev(doc), rename_from="P-W01")
        self.assertEqual(st, 200, r)
        self.assertIn("P-W09_orig-leftover", self.trash())

    def test_create_moves_leftover_but_keeps_presave_uploads(self):
        self.touch(server.ORIG, "P-W09")
        st, r = self.put("P-W09", pattern("P-W09", "P", "W09", [{"id": "v01"}], rev=None), create=True)
        self.assertEqual(st, 200, r)
        self.assertFalse(os.path.exists(os.path.join(server.ORIG, "P-W09")))
        # 새 시편을 저장하기 전에 올린 사진(이미지 폴더가 있음)의 원본은 그대로
        self.touch(server.IMAGES, "P-N01")
        self.touch(server.ORIG, "P-N01")
        st, r = self.put("P-N01", pattern("P-N01", "P", "N01", [{"id": "v01"}], rev=None), create=True)
        self.assertEqual(st, 200, r)
        self.assertTrue(os.path.exists(os.path.join(server.ORIG, "P-N01", "x.jpg")))


class CreatedAtTests(Base):
    """만든 날(createdAt)은 서버가 정한다 — 목차의 '이번 달 추가'가 이 값으로 센다."""

    def saved(self, pid):
        with open(os.path.join(server.PATTERNS, pid + ".json"), encoding="utf-8") as f:
            return json.load(f)

    def test_new_pattern_gets_today_even_if_copied_date_sent(self):
        d = pattern("P-N02", "P", "N02", [{"id": "v01"}], rev=None)
        d["createdAt"] = "2020-01-01T00:00:00"          # 복제한 원본의 날짜를 들고 와도
        st, r = self.put("P-N02", d, create=True)
        self.assertEqual(st, 200, r)
        first = self.saved("P-N02")["createdAt"]
        self.assertTrue(first.startswith(time.strftime("%Y-%m-%d")), first)
        self.assertEqual(r["createdAt"], first)            # 화면 사본도 바로 알 수 있게 응답에 싣는다
        again = self.saved("P-N02")
        again["createdAt"] = "1999-01-01T00:00:00"     # 다시 저장할 때 다른 값을 보내도 처음 값 그대로
        st, r = self.put("P-N02", again, rev=server.doc_rev(again))
        self.assertEqual(st, 200, r)
        self.assertEqual(self.saved("P-N02")["createdAt"], first)

    def test_old_pattern_without_date_is_not_given_one(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01"}])
        self.write_pattern(doc)
        st, r = self.put("P-W01", doc, rev=server.doc_rev(doc))
        self.assertEqual(st, 200, r)
        self.assertNotIn("createdAt", self.saved("P-W01"))   # 모르는 날을 지어내지 않는다

    def test_rename_keeps_created_at(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01"}])
        doc["createdAt"] = "2026-01-02T03:04:05"
        self.write_pattern(doc)
        d = json.loads(json.dumps(doc))
        d["pattern"]["code"] = "W07"
        st, r = self.put("P-W07", d, rev=server.doc_rev(doc), rename_from="P-W01")
        self.assertEqual(st, 200, r)
        self.assertEqual(self.saved("P-W07")["createdAt"], "2026-01-02T03:04:05")


class RenameDbTests(Base):
    def setUp(self):
        super().setUp()
        self.doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": [
            mix("1도", "B1", "26_001"), mix("1도", "B2", "26_001"), mix("2도", "B3", "26_002"),
            mix("2도", "B4", "26_002")]}])
        self.write_pattern(self.doc)
        for m in self.doc["variations"][0]["mixes"]:
            self.db_insert("P", "W01", m["layer"], m["batch"], m["plate"])
        self.db_insert("P", "W01", "3도", "B5", "26_003")
        self.db_insert("P", "W01", "3도", "B6", "26_003")

    def renamed(self):
        doc2 = json.loads(json.dumps(self.doc))
        doc2["id"] = "P-W05"
        doc2["pattern"]["code"] = "W05"
        st, r = self.put("P-W05", doc2, rev=self.doc["updatedAt"], rename_from="P-W01")
        self.assertEqual(st, 200, r)
        self.assertEqual(r["renamedFrom"], {"project": "P", "code": "W01"})
        return r

    def test_preview_blocked_after_rename(self):
        self.renamed()
        st, r = self.req("GET", "/api/rdp/push-preview/P-W05")
        self.assertEqual(st, 200, r)
        self.assertIn("W01", r["blocked"])
        self.assertEqual(r["inserts"], [])

    def test_push_refused_after_rename(self):
        self.renamed()
        before = self.db_counts()
        st, r = self.push("P-W05")
        self.assertEqual(st, 409, r)
        self.assertEqual(self.db_counts(), before)

    def test_unrenamed_push_still_works(self):
        doc = self.read_pattern("P-W01")
        doc["variations"][0]["mixes"][0]["inks"]["BK"] = 12.5
        doc["variations"][0]["mixes"].append(mix("1도", "B7", "26_001"))
        self.write_pattern(doc)
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertNotIn("blocked", r)
        self.assertEqual((len(r["updates"]), len(r["inserts"])), (1, 1))
        st, r = self.push("P-W01")
        self.assertEqual(st, 200, r)
        self.assertEqual((r["updated"], r["inserted"]), (1, 1))
        self.assertEqual(self.db_counts()[("P", "W01")], 7)

    def test_rename_db_rows(self):
        r = self.renamed()
        st, r = self.req("POST", "/api/rdp/rename-db/P-W05", {"mode": "rename"}, {"X-Base-Rev": r["rev"]})
        self.assertEqual(st, 200, r)
        self.assertEqual(r["renamed"], 6)
        self.assertEqual(self.db_counts(), {("P", "W05"): 6})
        self.assertNotIn("renamedFrom", self.read_pattern("P-W05"))
        st, r = self.req("GET", "/api/rdp/push-preview/P-W05")
        self.assertNotIn("blocked", r)
        self.assertEqual(r["inserts"], [])

    def test_ignore_old_rows(self):
        r = self.renamed()
        st, r = self.req("POST", "/api/rdp/rename-db/P-W05", {"mode": "ignore"}, {"X-Base-Rev": r["rev"]})
        self.assertEqual(st, 200, r)
        self.assertEqual(self.db_counts(), {("P", "W01"): 6})
        st, r = self.req("GET", "/api/rdp/push-preview/P-W05")
        self.assertNotIn("blocked", r)
        self.assertEqual(len(r["inserts"]), 4)

    def test_rename_back_clears_marker(self):
        r = self.renamed()
        doc = self.read_pattern("P-W05")
        doc["id"] = "P-W01"
        doc["pattern"]["code"] = "W01"
        st, r = self.put("P-W01", doc, rev=r["rev"], rename_from="P-W05")
        self.assertEqual(st, 200, r)
        self.assertIsNone(r["renamedFrom"])

    def test_client_cannot_clear_marker(self):
        r = self.renamed()
        doc = self.read_pattern("P-W05")
        doc.pop("renamedFrom")
        st, r = self.put("P-W05", doc, rev=r["rev"])
        self.assertEqual(st, 200, r)
        self.assertEqual(self.read_pattern("P-W05")["renamedFrom"]["code"], "W01")


class PushTests(Base):
    def test_variation2_edits_are_pushed(self):
        doc = pattern("P-W01", "P", "W01", [
            {"id": "v01", "colorCode": "K-1", "mixes": [mix("1도", "B1", "26_001")]},
            {"id": "v02", "colorCode": "K-2", "mixes": [mix("1도", "B9", "26_001", bk=20.0)]}])
        self.write_pattern(doc)
        self.db_insert("P", "W01", "1도", "B1", "26_001", coating="K-1")
        self.db_insert("P", "W01", "1도", "B9", "26_001", bk=5.0, coating="K-2")
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual([(u["vid"], u["batch"]) for u in r["updates"]], [("v02", "B9")])
        st, r = self.push("P-W01")
        self.assertEqual(r["updated"], 1)
        con = sqlite3.connect(self.db)
        self.assertEqual(con.execute("SELECT bk FROM rdp_mixes WHERE batch_no='B9'").fetchone()[0], 20.0)
        con.close()

    def test_blue_and_violet_are_written_to_their_columns(self):
        m = {"layer": "1도", "batch": "B1", "plate": "26_001", "inks": {"BL": 5.0, "VL": 2.0},
             "result": "", "isReference": False}
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "colorCode": "K-1", "mixes": [m]}])
        self.write_pattern(doc)
        st, r = self.push("P-W01")
        self.assertEqual(r["inserted"], 1, r)
        con = sqlite3.connect(self.db)
        self.assertEqual(con.execute("SELECT bl, vl FROM rdp_mixes").fetchone(), (5.0, 2.0))
        con.close()

    def old_schema_db(self):
        """bl·vl 칼럼을 아직 늘리지 않은 rdp.db (다른 PC·백업에서 되살린 DB)"""
        con = sqlite3.connect(self.db)
        con.execute("DROP TABLE rdp_mixes")
        con.execute(SCHEMA.replace(", bl REAL, vl REAL", ""))
        con.execute("INSERT INTO rdp_mixes (project, pattern_code, plate, layer, batch_no, mt, result)"
                    " VALUES ('P','W01','26_001','1도','B1',30,'')")
        con.commit()
        con.close()

    def test_old_schema_db_still_reads_and_pushes_known_inks(self):
        self.old_schema_db()
        self.assertEqual(server.read_rdp_mixes("P", "W01")[0]["inks"], {"MT": 30})
        m = {"layer": "1도", "batch": "B2", "plate": "26_001", "inks": {"MT": 10.0}, "result": "", "isReference": False}
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "colorCode": "K-1", "mixes": [m]}]))
        st, r = self.push("P-W01")
        self.assertEqual(st, 200, r)
        self.assertEqual(r["inserted"], 1, r)

    def test_old_schema_db_blocks_blue_with_clear_message(self):
        self.old_schema_db()
        m = {"layer": "1도", "batch": "B2", "plate": "26_001", "inks": {"BL": 5.0}, "result": "", "isReference": False}
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "colorCode": "K-1", "mixes": [m]}]))
        st, pv = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual(st, 200, pv)
        self.assertIn("ADD COLUMN bl", pv.get("blocked", ""), pv)
        st, r = self.push("P-W01")
        self.assertEqual(st, 409, r)
        self.assertIn("ADD COLUMN bl", r["error"])
        con = sqlite3.connect(self.db)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM rdp_mixes").fetchone()[0], 1)   # 아무것도 안 들어갔다
        con.close()

    def test_insert_keeps_coating_so_sync_round_trips(self):
        doc = pattern("P-W01", "P", "W01", [
            {"id": "v01", "colorCode": "K-1", "mixes": []},
            {"id": "v02", "colorCode": "K-2", "mixes": [mix("1도", "B9", "26_001")]}])
        self.write_pattern(doc)
        st, r = self.push("P-W01")
        self.assertEqual(r["inserted"], 1)
        st, r = self.req("POST", "/api/rdp/sync/P-W01")
        self.assertEqual(st, 200, r)
        d = self.read_pattern("P-W01")
        self.assertEqual(len(d["variations"][0]["mixes"]), 0)
        self.assertEqual(len(d["variations"][1]["mixes"]), 1)

    def test_copied_mix_without_batch_is_skipped(self):
        doc = pattern("P-W01", "P", "W01", [
            {"id": "v01", "colorCode": "K-1", "mixes": [mix("1도", "B1", "26_001")]},
            {"id": "v02", "colorCode": "K-2", "mixes": [mix("1도", "", "26_001")]},
            {"id": "v03", "colorCode": "", "mixes": [mix("1도", "B3", "26_001")]}])
        self.write_pattern(doc)
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        reasons = {(s["vid"], s["reason"]) for s in r["skipped"]}
        self.assertIn(("v02", "배치번호 필요"), reasons)
        self.assertTrue(any(v == "v03" and "컬러코드" in why for v, why in reasons))
        self.assertEqual([(i["vid"], i["batch"]) for i in r["inserts"]], [("v01", "B1")])

    def test_sync_keeps_custom_inks(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": [
            dict(mix("1도", "B1", "26_001"), inks={"BK": 1.0, "GOLD": 3.0})]}])
        self.write_pattern(doc)
        self.db_insert("P", "W01", "1도", "B1", "26_001", bk=2.0)
        st, r = self.req("POST", "/api/rdp/sync/P-W01")
        self.assertEqual(st, 200, r)
        inks = self.read_pattern("P-W01")["variations"][0]["mixes"][0]["inks"]
        self.assertEqual(inks, {"BK": 2.0, "GOLD": 3.0})



class LayerPatternTests(Base):
    """배합은 (도수 패턴 코드, 도수, 동판, 배치)에 속한다. 도수 패턴이 없으면 시편 코드."""

    def w01(self, mixes, layer_patterns=None, coat="K-1"):
        v = {"id": "v01", "colorCode": coat, "mixes": mixes,
             "layerPlates": {"1도": "26_001", "2도": "26_002"}}
        if layer_patterns:
            v["layerPatterns"] = layer_patterns
        doc = pattern("P-W01", "P", "W01", [v])
        self.write_pattern(doc)
        return doc

    def codes(self):
        con = sqlite3.connect(self.db)
        rows = sorted(con.execute("SELECT pattern_code, layer, batch_no FROM rdp_mixes").fetchall())
        con.close()
        return rows

    def test_insert_uses_layer_pattern_code(self):
        self.w01([mix("1도", "B1", "26_001"), mix("2도", "B2", "26_002")], {"2도": "M01"})
        st, r = self.push("P-W01")
        self.assertEqual(st, 200, r)
        self.assertEqual(self.codes(), [("M01", "2도", "B2"), ("W01", "1도", "B1")])

    def test_legacy_row_is_moved_not_duplicated(self):
        """도수 패턴을 정하기 전에 시편 코드로 들어간 행은 새로 만들지 않고 코드만 옮긴다."""
        self.db_insert("P", "W01", "1도", "B1", "26_001", coating="K-1")
        self.db_insert("P", "W01", "2도", "B2", "26_002", coating="K-1")
        self.w01([mix("1도", "B1", "26_001"), mix("2도", "B2", "26_002", bk=11.0)], {"2도": "M01"})
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual([(m["from"], m["to"], m["batch"]) for m in r["moves"]], [("W01", "M01", "B2")])
        self.assertEqual(r["inserts"], [])
        self.assertEqual([u["batch"] for u in r["updates"]], ["B2"])
        st, r = self.push("P-W01")
        self.assertEqual((r["moved"], r["updated"], r["inserted"]), (1, 1, 0))
        self.assertEqual(self.codes(), [("M01", "2도", "B2"), ("W01", "1도", "B1")])
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual((r["moves"], r["updates"], r["inserts"]), ([], [], []))

    def test_sync_pulls_layer_code_rows_of_same_color_only(self):
        self.w01([], {"2도": "M01"})
        self.db_insert("P", "M01", "2도", "B2", "26_002", coating="K-1")   # 이 컬러
        self.db_insert("P", "M01", "2도", "B9", "26_002", coating="K-9")   # M01 시편의 다른 컬러
        self.db_insert("P", "M01", "1도", "B8", "26_001", coating="K-1")   # 다른 도수
        st, r = self.req("POST", "/api/rdp/sync/P-W01")
        self.assertEqual(st, 200, r)
        got = [(m["layer"], m["batch"]) for m in self.read_pattern("P-W01")["variations"][0]["mixes"]]
        self.assertEqual(got, [("2도", "B2")])

    def test_owner_specimen_does_not_absorb_borrowed_rows(self):
        """W01이 2도를 M01 코드로 보낸 행은 M01 시편으로 딸려 가지 않는다."""
        self.w01([mix("2도", "B2", "26_002")], {"2도": "M01"})
        self.write_pattern(pattern("P-M01", "P", "M01", [{"id": "v01", "colorCode": "K-9", "mixes": []}]))
        self.push("P-W01")
        self.db_insert("P", "M01", "2도", "B5", "26_002", coating="K-9")
        st, r = self.req("POST", "/api/rdp/sync/P-M01")
        self.assertEqual(st, 200, r)
        got = [m["batch"] for m in self.read_pattern("P-M01")["variations"][0]["mixes"]]
        self.assertEqual(got, ["B5"])

    def test_ambiguous_or_colorless_layer_code_is_skipped(self):
        self.w01([mix("2도", "B2", "26_002")], {"2도": "M01 · W03"})
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual(r["inserts"], [])
        self.assertIn("코드 하나가 아님", r["skipped"][0]["reason"])
        self.w01([mix("2도", "B2", "26_002")], {"2도": "M01"}, coat="")
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual(r["inserts"], [])
        self.assertIn("컬러코드가 필요", r["skipped"][0]["reason"])

    def test_changed_layer_code_moves_rows(self):
        """M01로 보낸 뒤 M02로 고치면 M01 행을 옮긴다 (중복 생성 X). 비우면 시편 코드로 되돌린다."""
        doc = self.w01([mix("2도", "B2", "26_002")], {"2도": "M01"})
        self.push("P-W01")
        self.assertEqual(self.codes(), [("M01", "2도", "B2")])
        rev = server.doc_rev(self.read_pattern("P-W01"))
        for want in ("M02", ""):
            d = self.read_pattern("P-W01")
            d["variations"][0]["layerPatterns"] = {"2도": want} if want else {}
            d["variations"][0]["layerPatternsFrom"] = {"2도": ["HACK"]}   # 클라이언트 값은 무시
            st, r = self.put("P-W01", d, rev=rev)
            self.assertEqual(st, 200, r)
            rev = r["rev"]
            self.assertNotIn("HACK", json.dumps(self.read_pattern("P-W01")))
            st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
            self.assertEqual(r["inserts"], [], r)
            self.assertEqual([m["to"] for m in r["moves"]], [want or "W01"], r)
            self.push("P-W01")
            self.assertEqual(self.codes(), [(want or "W01", "2도", "B2")])

    def test_diff_uses_layer_code(self):
        self.db_insert("P", "M01", "2도", "B2", "26_002", coating="K-1")
        self.w01([mix("2도", "B2", "26_002")], {"2도": "M01"})
        st, r = self.req("GET", "/api/rdp/diff/P-W01")
        # M01 코드 행과 같은 배합으로 매칭되어야 한다 (날짜만 달라서 changed로 잡힘)
        self.assertEqual((r["same"] + len(r["changed"]), r["archiveOnly"], r["dbOnly"]), (1, [], []), r)


class ReferenceSyncTests(Base):
    """기준 배합(isReference)은 아카이브가 원본 — 처음 넣을 때만이 아니라 나중에 바꿔도 DB is_base에 반영."""

    def base_flags(self):
        con = sqlite3.connect(self.db)
        out = dict(con.execute("SELECT batch_no, is_base FROM rdp_mixes").fetchall())
        con.close()
        return out

    def test_reference_change_updates_is_base(self):
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "colorCode": "K-1", "mixes": [
            mix("1도", "A", "26_001", isReference=True), mix("1도", "B", "26_001")]}]))
        st, r = self.push("P-W01")
        self.assertEqual(r["inserted"], 2, r)
        self.assertEqual(self.base_flags(), {"A": 1, "B": 0})
        d = self.read_pattern("P-W01")
        d["variations"][0]["mixes"][0]["isReference"] = False
        d["variations"][0]["mixes"][1]["isReference"] = True
        st, r = self.put("P-W01", d, rev=server.doc_rev(d))
        self.assertEqual(st, 200, r)
        st, r = self.req("GET", "/api/rdp/diff/P-W01")
        self.assertEqual(sorted(c["batch"] for c in r["changed"]), ["A", "B"], r)
        st, pv = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual(sorted((u["batch"], [(f["name"], f["from"], f["to"]) for f in u["fields"]]) for u in pv["updates"]),
                         [("A", [("is_base", 1, 0)]), ("B", [("is_base", 0, 1)])])
        st, r = self.push("P-W01")
        self.assertEqual((r["updated"], r["inserted"]), (2, 0), r)
        self.assertEqual(self.base_flags(), {"A": 0, "B": 1})
        st, r = self.req("GET", "/api/rdp/diff/P-W01")   # 날짜(신규 행에 오늘 날짜)만 다르고 기준은 같다
        self.assertFalse([c for c in r["changed"] if "is_base" in c["fields"]], r)


class StalePushTests(Base):
    """DB 전송은 미리보기에서 본 계획 그대로일 때만 — 그사이 시편·잉크 연결·DB가 바뀌면 409로 다시 보게."""

    def setUp(self):
        super().setUp()
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "colorCode": "K-1",
                                                          "mixes": [mix("1도", "A", "26_001")]}]))

    def preview(self):
        st, pv = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual(st, 200, pv)
        return pv

    def test_push_without_preview_is_refused(self):
        st, r = self.req("POST", "/api/rdp/push/P-W01", {})
        self.assertEqual((st, r.get("stale")), (409, True), r)
        self.assertEqual(self.db_counts(), {})

    def test_doc_changed_after_preview_is_refused(self):
        pv = self.preview()
        d = self.read_pattern("P-W01")
        d["variations"][0]["mixes"][0]["inks"] = {"BK": 99.0}   # 신규 행의 값은 미리보기에 안 보이므로 버전으로 잡는다
        st, r = self.put("P-W01", d, rev=server.doc_rev(d))
        self.assertEqual(st, 200, r)
        st, r = self.req("POST", "/api/rdp/push/P-W01", {"planHash": pv["planHash"]})
        self.assertEqual((st, r.get("stale")), (409, True), r)
        self.assertEqual(self.db_counts(), {})
        st, r = self.req("POST", "/api/rdp/push/P-W01", {"planHash": self.preview()["planHash"]})
        self.assertEqual((st, r["inserted"]), (200, 1), r)

    def test_db_changed_after_preview_is_refused(self):
        pv = self.preview()                                                       # 신규 1건으로 봤는데
        self.db_insert("P", "W01", "1도", "A", "26_001", bk=5.0, coating="K-1")   # 그사이 같은 키가 DB에 생김
        st, r = self.req("POST", "/api/rdp/push/P-W01", {"planHash": pv["planHash"]})
        self.assertEqual((st, r.get("stale")), (409, True), r)
        self.assertEqual(sum(self.db_counts().values()), 1)


class PlateMoveTests(Base):
    """DB 키에 동판이 들어간다 → 동판만 바꾼 배합은 새 행을 넣지 않고 옛 동판 행을 옮긴다 (같은 배합 두 줄 방지)."""

    def setUp(self):
        super().setUp()
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "colorCode": "K-1", "mixes": [
            mix("1도", "A", "26_001"), mix("1도", "B", "26_001"), mix("2도", "A", "26_002")]}]))
        st, r = self.push("P-W01")
        self.assertEqual((st, r["inserted"]), (200, 3), r)

    def rows(self):
        con = sqlite3.connect(self.db)
        out = sorted(con.execute("SELECT layer, batch_no, plate, bk FROM rdp_mixes").fetchall())
        con.close()
        return out

    def save(self, change):
        d = self.read_pattern("P-W01")
        change(d["variations"][0]["mixes"])
        st, r = self.put("P-W01", d, rev=server.doc_rev(d))
        self.assertEqual(st, 200, r)
        return self.read_pattern("P-W01")["variations"][0]["mixes"]

    def test_plate_change_moves_row_instead_of_insert(self):
        def change(ms):
            ms[0].update(plate="26_009", inks={"BK": 12.0}, plateFrom=["HACK"])   # 클라이언트 값은 무시
        self.assertEqual(self.save(change)[0]["plateFrom"], ["26_001"])
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual(r["inserts"], [], r)
        self.assertEqual([(m["batch"], m["fromPlate"], m["toPlate"]) for m in r["moves"]], [("A", "26_001", "26_009")])
        self.assertEqual([u["batch"] for u in r["updates"]], ["A"])
        st, r = self.push("P-W01")
        self.assertEqual((r["moved"], r["updated"], r["inserted"]), (1, 1, 0), r)
        self.assertEqual(self.rows(), [("1도", "A", "26_009", 12.0), ("1도", "B", "26_001", 10.0), ("2도", "A", "26_002", 10.0)])
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual((r["moves"], r["updates"], r["inserts"]), ([], [], []))

    def test_two_changes_before_push_move_the_original_row(self):
        self.save(lambda ms: ms[0].update(plate="26_005"))
        self.assertEqual(self.save(lambda ms: ms[0].update(plate="26_009"))[0]["plateFrom"], ["26_001", "26_005"])
        st, r = self.push("P-W01")
        self.assertEqual((r["moved"], r["inserted"]), (1, 0), r)
        self.assertEqual([x[:3] for x in self.rows()][:2], [("1도", "A", "26_009"), ("1도", "B", "26_001")])

    def test_layer_plate_change_moves_every_row(self):
        def change(ms):
            for m in ms:
                if m["layer"] == "1도":
                    m["plate"] = "26_009"
        self.save(change)
        st, r = self.push("P-W01")
        self.assertEqual((r["moved"], r["inserted"]), (2, 0), r)
        self.assertEqual([x[:3] for x in self.rows()], [("1도", "A", "26_009"), ("1도", "B", "26_009"), ("2도", "A", "26_002")])

    def test_new_mix_with_same_batch_on_other_plate_is_inserted(self):
        """작업일지처럼 배치 이름은 동판마다 다시 쓴다 — 새 배합은 다른 동판의 행을 옮기지 않는다."""
        self.assertNotIn("plateFrom", self.save(lambda ms: ms.append(mix("1도", "A", "26_003")))[-1])
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual(r["moves"], [])
        self.assertEqual([(i["batch"], i["plate"]) for i in r["inserts"]], [("A", "26_003")])

    def test_move_onto_other_colors_key_is_skipped(self):
        d = self.read_pattern("P-W01")
        d["variations"].append({"id": "v02", "colorCode": "K-9", "mixes": []})
        st, r = self.put("P-W01", d, rev=server.doc_rev(d))
        self.assertEqual(st, 200, r)
        self.db_insert("P", "W01", "1도", "A", "26_009", coating="K-9")
        self.save(lambda ms: ms[0].update(plate="26_009"))
        st, r = self.req("GET", "/api/rdp/push-preview/P-W01")
        self.assertEqual((r["moves"], r["inserts"]), ([], []), r)
        self.assertIn("옮길 동판 26_009", " ".join(x["reason"] for x in r["skipped"]))


class SharedBatchTests(Base):
    """rdp.db는 (프로젝트, 패턴 코드, 동판, 도수, 배치)가 UNIQUE — 여러 컬러가 한 배합을 같이 쓴다."""

    def two_colors(self, m1, m2, **v1):
        doc = pattern("P-L1", "P", "L1", [
            dict({"id": "v01", "colorCode": "C 3928", "mixes": m1}, **v1),
            {"id": "v02", "colorCode": "BHY", "mixes": m2}])
        self.write_pattern(doc)

    def test_shared_batch_same_values_goes_once(self):
        self.two_colors([mix("1도", "나", "26_135"), mix("2도", "C", "26_135")],
                        [mix("1도", "다", "26_135"), mix("2도", "C", "26_135")])
        st, r = self.req("GET", "/api/rdp/push-preview/P-L1")
        self.assertEqual(sorted(i["batch"] for i in r["inserts"]), ["C", "나", "다"])
        self.assertEqual([(x["vid"], x["batch"]) for x in r["shared"]], [("v02", "C")])
        self.assertEqual(r["skipped"], [])
        st, r = self.push("P-L1")
        self.assertEqual((st, r["inserted"], r["failed"]), (200, 3, []))
        st, r = self.req("GET", "/api/rdp/push-preview/P-L1")   # 두 번째 보내기도 실패하지 않는다
        self.assertEqual((r["inserts"], r["updates"]), ([], []))
        st, r = self.push("P-L1")
        self.assertEqual(st, 200, r)

    def test_shared_batch_different_values_is_flagged(self):
        self.two_colors([mix("2도", "C", "26_135", bk=5)], [mix("2도", "C", "26_135", bk=9)])
        st, r = self.req("GET", "/api/rdp/push-preview/P-L1")
        self.assertEqual(len(r["inserts"]), 1)
        self.assertIn("값이 다름", r["skipped"][0]["reason"])

    def test_preview_matches_push_when_key_already_in_db(self):
        self.db_insert("P", "L1", "2도", "C", "26_135", coating="ZZZ")   # 다른 곳에서 보낸 행
        self.two_colors([mix("2도", "D", "26_135")], [mix("2도", "C", "26_135", bk=7)])
        st, r = self.req("GET", "/api/rdp/push-preview/P-L1")
        self.assertEqual([i["batch"] for i in r["inserts"]], ["D"])
        self.assertIn("이미 있음", r["skipped"][0]["reason"])
        st, r = self.push("P-L1")
        self.assertEqual((st, r["inserted"], r["failed"]), (200, 1, []))

    def test_code_move_onto_existing_key_does_not_fail_push(self):
        self.db_insert("P", "L1", "2도", "C", "26_135", coating="C 3928")
        self.db_insert("P", "M01", "2도", "C", "26_135", coating="ZZZ")
        self.two_colors([mix("2도", "C", "26_135"), mix("1도", "A", "26_135")], [],
                        layerPatterns={"2도": "M01"})
        st, r = self.req("GET", "/api/rdp/push-preview/P-L1")
        self.assertEqual(r["moves"], [])
        self.assertIn("옮길 코드 M01", r["skipped"][0]["reason"])
        st, r = self.push("P-L1")
        self.assertEqual((st, r["inserted"]), (200, 1), r)

    def test_apply_push_survives_race_on_move(self):
        """미리보기 뒤 누군가 같은 키를 넣어도 전체 실패 대신 그 행만 failed."""
        self.db_insert("P", "L1", "2도", "C", "26_135", coating="C 3928")
        self.two_colors([mix("2도", "C", "26_135")], [], layerPatterns={"2도": "M01"})
        doc = self.read_pattern("P-L1")
        plan = server.plan_push(doc, server.load_doc_rows(doc, []), taken=server.db_taken_keys(doc))
        self.assertEqual(len(plan["moves"]), 1)
        self.db_insert("P", "M01", "2도", "C", "26_135", coating="ZZZ")    # 그 사이에 생김
        res = server.apply_push("P", "L1", doc, plan)
        self.assertEqual((res["moved"], len(res["failed"])), (0, 1))
        self.assertEqual(self.db_counts(), {("P", "L1"): 1, ("P", "M01"): 1})

# ---- Cloudflare Access JWT
def _keypair():
    # 테스트용 1024bit RSA 키 (고정 시드에서 소수를 찾는다)
    def is_prime(n):
        if n < 2:
            return False
        for sp in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
            if n % sp == 0:
                return n == sp
        d, s = n - 1, 0
        while d % 2 == 0:
            d //= 2; s += 1
        for a in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
            x = pow(a, d, n)
            if x in (1, n - 1):
                continue
            for _ in range(s - 1):
                x = pow(x, 2, n)
                if x == n - 1:
                    break
            else:
                return False
        return True

    def next_prime(n):
        n |= 1
        while not is_prime(n):
            n += 2
        return n
    p = next_prime(int.from_bytes(hashlib.sha512(b"p").digest(), "big") >> 1 | (1 << 511))
    q = next_prime(int.from_bytes(hashlib.sha512(b"q").digest(), "big") >> 1 | (1 << 511))
    n, e = p * q, 65537
    d = pow(e, -1, (p - 1) * (q - 1))
    return n, e, d


N, E_, D = _keypair()
TEAM = "myteam.cloudflareaccess.com"


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def make_jwt(payload, d=D, kid="k1", alg="RS256"):
    h = b64u(json.dumps({"alg": alg, "kid": kid}).encode())
    p = b64u(json.dumps(payload).encode())
    k = (N.bit_length() + 7) // 8
    t = server._SHA256_PREFIX + hashlib.sha256(f"{h}.{p}".encode()).digest()
    em = b"\x00\x01" + b"\xff" * (k - len(t) - 3) + b"\x00" + t
    sig = pow(int.from_bytes(em, "big"), d, N).to_bytes(k, "big")
    return f"{h}.{p}.{b64u(sig)}"


class ProposalTests(Base):
    def setUp(self):
        super().setUp()
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "images": ["v01.jpg"], "mixes": []}]))
        self.add_image("P-W01", "v01.jpg")

    def doc(self, docNo="RDP-P-20261028-01", rev="0", images=("v01.jpg",)):
        return {"slug": "2026-10-28_ACME", "docNo": docNo, "rev": rev, "title": "T", "client": "ACME",
                "items": [{"pattern": {"id": "P-W01", "code": "W01"},
                           "variations": [{"id": "v01", "name": "Gray", "images": list(images)}]}]}

    def test_confirm_list_get_and_image(self):
        st, r = self.req("POST", "/api/proposals", self.doc())
        self.assertEqual(st, 200, r)
        slug = r["slug"]
        os.remove(os.path.join(server.IMAGES, "P-W01", "v01.jpg"))   # 원본이 지워져도
        st, r = self.req("GET", "/api/proposals")
        self.assertEqual([x["docNo"] for x in r["proposals"]], ["RDP-P-20261028-01"])
        self.assertEqual(r["proposals"][0]["variations"], 1)
        st, r = self.req("GET", f"/api/proposals/{slug}")
        self.assertEqual(r["proposal"]["client"], "ACME")
        st, raw = self.req("GET", f"/proposal-img/{slug}/P-W01/v01.jpg")
        self.assertEqual(st, 200)                                       # 확정본 사본은 남아 있다
        self.assertEqual(raw, b"\xff\xd8fakejpeg")

    def test_feedback_saved_per_color_and_listed_on_specimen(self):
        st, r = self.req("POST", "/api/proposals", self.doc())
        slug = r["slug"]
        st, r = self.req("POST", f"/api/proposals/{slug}/feedback", {"key": "P-W01::v01", "status": "adopted", "note": " 좋음 "})
        self.assertEqual(st, 200, r)
        self.assertEqual(r["feedback"]["P-W01::v01"]["note"], "좋음")
        self.assertEqual(r["counts"]["adopted"], 1)
        snap = self.req("GET", f"/api/proposals/{slug}")[1]["proposal"]
        self.assertEqual(snap["items"][0]["variations"][0]["name"], "Gray")      # 스냅샷은 그대로
        self.assertEqual(self.req("GET", "/api/proposals")[1]["proposals"][0]["feedback"]["adopted"], 1)
        st, r = self.req("GET", "/api/proposals-for/P-W01")
        self.assertEqual([(x["docNo"], x["vid"], x["status"], x["note"]) for x in r["items"]],
                         [("RDP-P-20261028-01", "v01", "adopted", "좋음")])
        self.assertEqual(self.req("GET", "/api/proposals-for/P-X")[1]["items"], [])
        # 상태·메모를 다 비우면 기록을 지운다
        st, r = self.req("POST", f"/api/proposals/{slug}/feedback", {"key": "P-W01::v01", "status": "", "note": ""})
        self.assertEqual(r["feedback"], {})

    def test_feedback_rejects_unknown_color_and_status(self):
        slug = self.req("POST", "/api/proposals", self.doc())[1]["slug"]
        self.assertEqual(self.req("POST", f"/api/proposals/{slug}/feedback", {"key": "P-W01::v99", "status": "adopted"})[0], 400)
        self.assertEqual(self.req("POST", f"/api/proposals/{slug}/feedback", {"key": "P-W01::v01", "status": "maybe"})[0], 400)
        self.assertEqual(self.req("POST", "/api/proposals/" + urllib.parse.quote("없는것") + "/feedback", {"key": "P-W01::v01", "status": "adopted"})[0], 404)
        self.assertEqual(self.req("POST", "/api/proposals/..%2Fx/feedback", {"key": "a", "status": ""})[0], 400)

    def test_missing_image_needs_confirmation(self):
        st, r = self.req("POST", "/api/proposals", self.doc(images=("gone.jpg",)))
        self.assertEqual(st, 409, r)
        self.assertEqual(r["missing"], ["P-W01/gone.jpg"])
        self.assertEqual(os.listdir(server.PROPOSALS), [])             # 아무것도 쓰지 않음
        d = dict(self.doc(images=("gone.jpg",)), allowMissing=True)
        st, r = self.req("POST", "/api/proposals", d)
        self.assertEqual(st, 200, r)
        st, got = self.req("GET", f"/api/proposals/{r['slug']}")
        self.assertNotIn("allowMissing", got["proposal"])

    def test_duplicate_doc_no_rejected_with_suggestion(self):
        self.assertEqual(self.req("POST", "/api/proposals", self.doc())[0], 200)
        st, r = self.req("POST", "/api/proposals", self.doc())
        self.assertEqual(st, 409, r)
        self.assertTrue(r["duplicate"])
        self.assertEqual(r["suggest"], "RDP-P-20261028-02")
        self.assertEqual(self.req("POST", "/api/proposals", self.doc(rev="1"))[0], 200)   # 개정본은 허용
        st, r = self.req("GET", "/api/proposals/next-no?prefix=RDP-P-20261028-")
        self.assertEqual(r["docNo"], "RDP-P-20261028-02")

    def test_revision_conflict_suggests_next_rev(self):
        """Rev 1이 이미 있는데 다시 Rev 1을 만들면 막다른 길이 아니라 다음 Rev(2)도 제안한다."""
        for rev in ("0", "1"):
            self.assertEqual(self.req("POST", "/api/proposals", self.doc(rev=rev))[0], 200)
        st, r = self.req("POST", "/api/proposals", self.doc(rev="1"))
        self.assertEqual((st, r["nextRev"], r["suggest"]), (409, "2", "RDP-P-20261028-02"), r)

    def test_bad_shapes_are_400_and_write_nothing(self):
        for bad in ({"items": [None]}, {"items": [{"pattern": "P-W01"}]}, {"items": [{"pattern": {"id": "../x"}}]},
                    {"items": [{"pattern": {"id": "P-W01"}, "variations": [{"images": "v01.jpg"}]}]},
                    {"items": [{"pattern": {"id": "P-W01"}, "variations": []}], "docNo": {"x": 1}}):
            st, r = self.req("POST", "/api/proposals", bad)
            self.assertEqual(st, 400, (bad, r))
        self.assertEqual(os.listdir(server.PROPOSALS), [])

    def test_broken_snapshot_does_not_break_list(self):
        self.assertEqual(self.req("POST", "/api/proposals", self.doc())[0], 200)
        bad = os.path.join(server.PROPOSALS, "broken")
        os.makedirs(bad)
        with open(os.path.join(bad, "proposal.json"), "w", encoding="utf-8") as f:
            json.dump({"items": "x", "_snapshot": "x", "docNo": "B"}, f)
        st, r = self.req("GET", "/api/proposals")
        self.assertEqual(st, 200, r)
        self.assertEqual(sorted(x["docNo"] for x in r["proposals"]), ["B", "RDP-P-20261028-01"])

    def test_mac_nfd_folder_name_is_listed_and_opened(self):
        import unicodedata
        st, r = self.req("POST", "/api/proposals", dict(self.doc(), slug="2026-10-28_고객사"))
        self.assertEqual(st, 200, r)
        nfc_name = r["slug"]
        nfd_name = unicodedata.normalize("NFD", nfc_name)
        os.rename(os.path.join(server.PROPOSALS, nfc_name), os.path.join(server.PROPOSALS, nfd_name))   # 맥 동기화로 NFD가 된 폴더
        st, r = self.req("GET", "/api/proposals")
        self.assertEqual([x["slug"] for x in r["proposals"]], [nfc_name])
        st, r = self.req("GET", "/api/proposals/" + urllib.parse.quote(nfc_name))
        self.assertEqual((st, r.get("slug")), (200, nfc_name), r)

    def test_missing_images_are_dropped_from_snapshot(self):
        d = dict(self.doc(images=("v01.jpg", "gone.jpg")), allowMissing=True)
        st, r = self.req("POST", "/api/proposals", d)
        self.assertEqual((st, r["missing"]), (200, ["P-W01/gone.jpg"]), r)
        st, got = self.req("GET", f"/api/proposals/{r['slug']}")
        self.assertEqual(got["proposal"]["items"][0]["variations"][0]["images"], ["v01.jpg"])

    def test_dotted_date_prefix_and_snapshot_thumbnail(self):
        st, r = self.req("GET", "/api/proposals/next-no?prefix=RDP-P-2026.10.28-")
        self.assertEqual((st, r.get("docNo")), (200, "RDP-P-2026.10.28-01"), r)
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow 없음")
        buf = io.BytesIO()
        Image.new("RGB", (800, 330), (90, 90, 90)).save(buf, "JPEG")
        with open(os.path.join(server.IMAGES, "P-W01", "v01.jpg"), "wb") as f:
            f.write(buf.getvalue())
        st, r = self.req("POST", "/api/proposals", self.doc())
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.request("GET", f"/proposal-img/{urllib.parse.quote(r['slug'])}/P-W01/v01.jpg?w=240", headers={"Host": "localhost"})
        res = c.getresponse()
        body = res.read()
        c.close()
        self.assertEqual(res.status, 200)
        self.assertIn("immutable", res.getheader("Cache-Control"))
        self.assertEqual(Image.open(io.BytesIO(body)).size[0], 240)

    def test_bad_slug_and_path(self):
        self.assertEqual(self.req("GET", "/api/proposals/..%2Fpatterns")[0], 400)
        self.assertEqual(self.req("GET", "/proposal-img/x/../../P-W01/v01.jpg")[0], 400)
        self.assertEqual(self.req("GET", "/api/proposals/nope")[0], 404)


class MultiServerTests(Base):
    """같은 데이터 폴더를 쓰는 다른 PC의 서버 감지 + 시작 시 이미지 정리 유예."""

    def beat(self, name, ago, host):
        os.makedirs(server.heartbeat_dir(), exist_ok=True)
        with open(os.path.join(server.heartbeat_dir(), name + ".json"), "w", encoding="utf-8") as f:
            json.dump({"host": host, "port": 8791, "beat": time.time() - ago}, f)

    def test_recent_other_server_is_reported(self):
        server.write_heartbeat("now")                               # 내 것은 빼고
        self.beat("OTHER-PC-8791", 30, "OTHER-PC")
        self.beat("OLD-PC-8791", 3600, "OLD-PC")                    # 한 시간 전에 멈춘 것도 빼고
        st, r = self.req("GET", "/api/health")
        self.assertEqual([o["host"] for o in r["otherServers"]], ["OTHER-PC"])

    def test_startup_gc_waits_a_day(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "images": []}])
        self.add_image("P-W01", "orphan.jpg")
        path = os.path.join(server.IMAGES, "P-W01", "orphan.jpg")
        hour_ago = time.time() - 3600
        os.utime(path, (hour_ago, hour_ago))
        self.assertEqual(server.gc_images("P-W01", doc, min_age=86400), [])   # 시작 때: 다른 PC에서 막 동기화된 사진일 수 있음
        self.assertEqual(server.gc_images("P-W01", doc), ["orphan.jpg"])      # 저장 때(10분 유예)는 정리


class LanPinTests(Base):
    """LAN 모드 PIN(선택): 같은 네트워크의 다른 기기는 PIN 쿠키가 있어야 하고, PIN을 안 정하면 예전과 같다."""

    def setUp(self):
        super().setUp()
        self.lan = [mock.patch.object(server, "LAN_MODE", True), mock.patch.object(server, "is_loopback", lambda ip: False),
                    mock.patch.object(server, "_LAN_KEY", b"k" * 32)]   # 테스트가 앱 폴더에 .lan-secret을 만들지 않게
        for x in self.lan:
            x.start()
        server._LAN_FAILS.clear()

    def tearDown(self):
        for x in self.lan:
            x.stop()
        super().tearDown()

    def login(self, pin, next_="/"):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.request("POST", "/lan-login", body=urllib.parse.urlencode({"pin": pin, "next": next_}),
                  headers={"Host": "localhost", "Content-Type": "application/x-www-form-urlencoded"})
        r = c.getresponse()
        r.read()
        c.close()
        return r.status, (r.getheader("Set-Cookie") or "").split(";")[0], r.getheader("Location")

    def test_without_pin_nothing_changes(self):
        self.assertEqual(self.req("GET", "/api/patterns")[0], 200)

    def test_pin_required_and_login_flow(self):
        server.CFG["lanPin"] = "2468"
        self.assertEqual(self.req("GET", "/api/patterns")[0], 401)
        st, page = self.req("GET", "/")
        self.assertEqual(st, 200)
        self.assertIn(b'action="/lan-login"', page)
        self.assertEqual(self.login("0000")[0], 401)
        st, cookie, loc = self.login("2468", "/lab/")
        self.assertEqual((st, loc), (303, "/lab/"))
        self.assertEqual(self.req("GET", "/api/patterns", headers={"Cookie": cookie})[0], 200)
        server.CFG["lanPin"] = "1357"                                   # PIN을 바꾸면 예전 쿠키는 무효
        self.assertEqual(self.req("GET", "/api/patterns", headers={"Cookie": cookie})[0], 401)

    def test_pin_lets_lan_in_even_when_access_is_on(self):
        server.CFG.update(lanPin="2468", requireCfAccess=True, cfAccessTeamDomain="myteam")
        st, cookie, _ = self.login("2468")
        self.assertEqual(self.req("GET", "/api/patterns", headers={"Cookie": cookie})[0], 200)

    def test_brute_force_is_slowed(self):
        server.CFG["lanPin"] = "2468"
        for _ in range(5):
            self.assertEqual(self.login("1111")[0], 401)
        self.assertEqual(self.login("2468")[0], 429)                    # 맞아도 1분은 막힘

    def test_redirect_stays_on_site(self):
        server.CFG["lanPin"] = "2468"
        self.assertEqual(self.login("2468", "//evil.example/x")[2], "/")

    def test_pin_page_is_self_contained_and_explains_which_pin(self):
        """PIN 화면: 로고는 파일 안에(서버 밖 자원 없음) · 공용/개인 PIN 중 무엇을 받는지 안내 · 틀리면 알림."""
        server.CFG["lanPin"] = "2468"
        st, page = self.req("GET", "/")
        page = page.decode("utf-8")
        self.assertIn('class="brand-logo" src="data:image/png;base64,', page)
        self.assertNotIn("http://", page)
        self.assertNotIn("https://", page)
        self.assertNotIn('class="card-note"', page)                     # 공용 PIN만이면 안내 없음
        server.CFG["users"] = [{"name": "홍길동", "pin": "1357"}]
        page = self.req("GET", "/")[1].decode("utf-8")
        self.assertIn("<strong>공용 PIN</strong>이나 <strong>내 개인 PIN</strong>", page)
        server.CFG["lanPin"] = ""
        page = self.req("GET", "/")[1].decode("utf-8")
        self.assertIn("<strong>내 개인 PIN</strong>을 입력하면", page)
        self.assertNotIn("공용 PIN", page)
        bad = server.lan_page_html("/", "PIN이 맞지 않습니다")
        self.assertIn('class="card shake"', bad)
        self.assertIn('<p class="status-msg visible" id="pinError" role="alert">PIN이 맞지 않습니다</p>', bad)
        self.assertIn('value="/x?a=&quot;&lt;b&gt;"', server.lan_page_html('/x?a="<b>'))


class AccessTests(Base):
    def setUp(self):
        super().setUp()
        server.CFG.update(requireCfAccess=True, cfAccessTeamDomain="myteam", allowHosts=["rdp.example.com"])
        server.SAFE_HOSTS.add("rdp.example.com")
        self.keys = mock.patch.object(server, "jwks_key", lambda team, kid: (N, E_) if (team, kid) == (TEAM, "k1") else None)
        self.keys.start()

    def tearDown(self):
        self.keys.stop()
        super().tearDown()

    def get(self, token=None, host="rdp.example.com", extra=None):
        h = {"Host": host, "Cf-Ray": "abc"}
        if token:
            h["Cf-Access-Jwt-Assertion"] = token
        h.update(extra or {})
        return self.req("GET", "/api/patterns", headers=h)[0]

    def good(self, **kw):
        p = {"iss": f"https://{TEAM}", "exp": time.time() + 600, "email": "me@x.com", "aud": ["A"]}
        p.update(kw)
        return p

    def test_valid_token_passes(self):
        self.assertEqual(self.get(make_jwt(self.good())), 200)

    def test_forged_token_rejected(self):
        self.assertEqual(self.get(make_jwt(self.good(), d=D + 2)), 403)
        unsigned = make_jwt(self.good()).rsplit(".", 1)[0] + ".AAAA"
        self.assertEqual(self.get(unsigned), 403)
        self.assertEqual(self.get(make_jwt(self.good(), alg="none")), 403)

    def test_expired_wrong_issuer_rejected(self):
        self.assertEqual(self.get(make_jwt(self.good(exp=time.time() - 5))), 403)
        self.assertEqual(self.get(make_jwt(self.good(iss="https://evil.cloudflareaccess.com"))), 403)
        self.assertEqual(self.get(), 403)

    def test_email_and_aud(self):
        server.CFG.update(cfAccessEmail="me@x.com", cfAccessAud="A")
        self.assertEqual(self.get(make_jwt(self.good())), 200)
        self.assertEqual(self.get(make_jwt(self.good(email="you@x.com"))), 403)
        self.assertEqual(self.get(make_jwt(self.good(aud=["B"]))), 403)

    def test_no_team_domain_fails_closed(self):
        server.CFG.pop("cfAccessTeamDomain")
        self.assertEqual(self.get(make_jwt(self.good())), 403)

    def test_localhost_via_tunnel_needs_token(self):
        self.assertEqual(self.get(host="localhost"), 403)               # Cf-Ray 있음 = 터널 경유
        self.assertEqual(self.req("GET", "/api/patterns")[0], 200)      # 이 맥에서 직접

    def test_broken_config_keeps_auth(self):
        with open(server.CONFIG_PATH, "w") as f:
            f.write("{ broken")
        server._CFG_MTIME = None
        self.assertEqual(self.get(), 403)
        self.assertTrue(server.CFG.get("requireCfAccess"))
        with open(server.CONFIG_PATH, "w") as f:
            json.dump({"requireCfAccess": False, "allowHosts": ["rdp.example.com"]}, f)
        os.utime(server.CONFIG_PATH, (time.time() + 5, time.time() + 5))
        self.assertEqual(self.get(), 200)   # 정상 config는 그대로 반영된다


if __name__ == "__main__":
    unittest.main()


class UiStateTests(Base):
    """저장된 검색(_ui/state.json) — 장바구니 저장이 폴더를 지우지 않고, rev 로 충돌을 본다."""

    SF = [{"id": "sf1", "name": "세미나", "q": "#컬러세미나 -@MQ5", "project": "all", "sort": "recent"}]

    def test_concurrent_cart_save_does_not_drop_folder_save(self):
        """서버는 요청마다 스레드 — 읽기·병합·쓰기 사이에 다른 저장이 끼면 먼저 쓴 쪽이 사라졌다."""
        import threading
        orig = server.merge_ui_state

        def slow_merge(cur, body, *args):
            time.sleep(0.15)               # 읽은 뒤 쓰기 전에 다른 요청이 들어올 틈을 넓힌다
            return orig(cur, body, *args)

        with mock.patch.object(server, "merge_ui_state", slow_merge):
            a = threading.Thread(target=self.req, args=("PUT", "/api/ui", {"smartFolders": self.SF, "smartFoldersRev": 0}))
            b = threading.Thread(target=self.req, args=("PUT", "/api/ui", {"cart": [{"pid": "A", "vid": "v01"}], "ts": 2}))
            a.start(); time.sleep(0.05); b.start()
            a.join(); b.join()
        st, r = self.req("GET", "/api/ui")
        self.assertEqual(r["state"].get("smartFolders"), self.SF)
        self.assertEqual(r["state"].get("cart"), [{"pid": "A", "vid": "v01"}])

    def test_folders_saved_and_not_wiped_by_cart_only_save(self):
        st, r = self.req("PUT", "/api/ui", {"cart": [], "prop": {}, "ts": 1, "smartFolders": self.SF, "smartFoldersRev": 0})
        self.assertEqual(st, 200, r)
        self.assertEqual(r["state"]["smartFoldersRev"], 1)
        # 장바구니만 저장 → 폴더는 그대로 (예전에는 파일 전체를 덮어써서 지워졌다)
        st, _ = self.req("PUT", "/api/ui", {"cart": [{"pid": "A", "vid": "v01"}], "ts": 2})
        self.assertEqual(st, 200)
        st, r = self.req("GET", "/api/ui")
        self.assertEqual(r["state"]["smartFolders"], self.SF)
        self.assertEqual(r["state"]["cart"], [{"pid": "A", "vid": "v01"}])

    def test_stale_rev_is_rejected(self):
        self.req("PUT", "/api/ui", {"smartFolders": self.SF, "smartFoldersRev": 0})
        # 같은 rev(0)로 다시 저장 시도 = 낡은 사본 → 409 로 막고, 저장된 값은 그대로
        st, r = self.req("PUT", "/api/ui", {"smartFolders": [], "smartFoldersRev": 0})
        self.assertEqual(st, 409, r)
        st, r = self.req("GET", "/api/ui")
        self.assertEqual(len(r["state"]["smartFolders"]), 1)

    def test_junk_folders_are_dropped(self):
        junk = [{"id": "", "name": "이름없음"}, {"id": "ok", "name": "  정상  ", "sort": "이상한값",
                 "q": "x" * 400}, "문자열", {"id": "no-name", "name": "   "}]
        st, r = self.req("PUT", "/api/ui", {"smartFolders": junk, "smartFoldersRev": 0})
        self.assertEqual(st, 200, r)
        got = r["state"]["smartFolders"]
        self.assertEqual(len(got), 1, got)
        self.assertEqual(got[0]["name"], "정상")
        self.assertEqual(got[0]["sort"], "recent")
        self.assertEqual(len(got[0]["q"]), 300)


class ColorTests(Base):
    """사진 대표색(/api/color) 과 색으로 찾기(/api/colors). PNG 로 만든다 — JPEG 압축 노이즈로
    양자화 결과가 흔들리지 않게."""

    def img(self, rgb, pid="P-W01", name="a.png"):
        from PIL import Image
        os.makedirs(os.path.join(server.IMAGES, pid), exist_ok=True)
        path = os.path.join(server.IMAGES, pid, name)
        im = Image.new("RGB", (600, 250), rgb)          # 240 축소본이 1배 이상이 되게(픽셀 뭉개짐 방지)
        im.paste((20, 20, 20), (0, 0, 150, 250))        # 25% 검정
        im.save(path)
        return path

    def test_dominant_color_and_cache(self):
        path = self.img((200, 30, 30))
        st, r = self.req("GET", "/api/color/P-W01/a.png")
        self.assertEqual(st, 200, r)
        top = r["colors"][0]
        self.assertGreater(top["share"], 0.5)
        self.assertGreater(top["lab"][1], 40)                       # 빨강 → a* 큼
        self.assertTrue(os.path.isfile(os.path.join(server.THUMBS, "P-W01", "a.png.colors.json")))
        # 두 번째 호출은 캐시 — 원본을 다시 열지 않는다
        with mock.patch.object(server.Image, "open", side_effect=AssertionError("cache miss")):
            st, r2 = self.req("GET", "/api/color/P-W01/a.png")
        self.assertEqual(st, 200)
        self.assertEqual(r2["colors"], r["colors"])
        # 원본이 바뀌면 다시 계산한다
        from PIL import Image
        Image.new("RGB", (600, 250), (30, 30, 200)).save(path)
        t = os.path.getmtime(path) + 5
        os.utime(path, (t, t))
        st, r3 = self.req("GET", "/api/color/P-W01/a.png")
        self.assertEqual(st, 200)
        self.assertLess(r3["colors"][0]["lab"][2], -20)             # 파랑 → b* 작음

    def test_missing_and_bad_names(self):
        self.assertEqual(self.req("GET", "/api/color/P-W01/none.png")[0], 404)
        self.assertEqual(self.req("GET", "/api/color/P-W01/a.gif")[0], 400)
        self.assertEqual(self.req("GET", "/api/color/onlyone")[0], 400)
        self.assertEqual(self.req("GET", "/api/colors?ref=1,2")[0], 400)
        self.assertEqual(self.req("GET", "/api/colors?ref=a,b,c")[0], 400)

    def test_colors_sorted_by_reference(self):
        self.img((200, 30, 30), "P-R1")
        self.img((128, 128, 128), "P-G1")
        for pid in ("P-R1", "P-G1"):
            self.write_pattern({"id": pid, "project": "P", "pattern": {"code": pid},
                                "variations": [{"id": "v01", "images": ["a.png"]}]})
        red = server._srgb8_to_lab((210, 40, 40))
        st, r = self.req("GET", "/api/colors?ref=" + ",".join(str(x) for x in red))
        self.assertEqual(st, 200, r)
        de = {it["pid"]: it["de"] for it in r["items"]}
        self.assertLess(de["P-R1"], de["P-G1"], "빨강 기준이면 빨강이 가깝고 무채색이 멀다")

    def test_colors_lists_every_variation_with_image(self):
        self.img((200, 30, 30), "P-M1")
        self.write_pattern({"id": "P-M1", "project": "P", "pattern": {"code": "P-M1"},
                            "variations": [{"id": "v01", "images": ["a.png"]}, {"id": "v02", "images": []}]})
        st, r = self.req("GET", "/api/colors")
        self.assertEqual(st, 200, r)
        self.assertEqual([it["vid"] for it in r["items"]], ["v01"], "사진 없는 컬러는 빠진다")


class TestSafety(Base):
    """테스트가 '진짜 데이터 폴더'를 건드리지 않는지 스스로 확인한다.
    2026-10-29 에 실제 폴더를 가리키는 서버에 테스트용 PUT 을 보내 _ui/state.json 을 날린 적이 있다.
    그 사고는 테스트 코드가 아니라 사람이 낸 것이지만, 테스트가 그 방향으로 미끄러지는 것은 여기서 막는다."""

    def test_data_paths_are_inside_temp_dir(self):
        # 실제 데이터 폴더 경로를 여기 적지 않는다 — 이 저장소는 공개라 계정·경로가 그대로 노출된다.
        # "테스트가 만든 임시 폴더 밖을 가리키면 실패" 만으로 같은 보호가 된다.
        tmp = os.path.abspath(self.tmp)
        for name in ("DATA", "PATTERNS", "IMAGES", "THUMBS", "ORIG", "BACKUP", "TRASH", "PROPOSALS", "UI_STATE"):
            path = os.path.abspath(getattr(server, name))
            self.assertTrue(path.startswith(tmp), f"{name} 가 임시 폴더 밖을 가리킨다: {path}")


class VarWorkTests(Base):
    """v.work(컬러별 작업정보)가 저장·조회에서 보존되는지. 스키마는 추가만 — 서버는 손대지 않는다."""

    def test_var_work_roundtrip(self):
        doc = {
            "id": "P-WORK", "project": "PJ",
            "pattern": {"code": "P-WORK"},
            "work": {"place": "미성통상", "worker": "김동훈 부장", "machine": "1호기"},
            "variations": [
                {"id": "v01", "images": []},
                {"id": "v02", "images": [], "work": {"place": "API", "worker": "이몽룡", "volume": "5"}},
            ],
        }
        self.write_pattern(doc)
        st, r = self.req("GET", "/api/patterns")
        self.assertEqual(st, 200, r)
        got = next(x for x in r["patterns"] if x["id"] == "P-WORK")
        self.assertEqual(got["variations"][1]["work"], {"place": "API", "worker": "이몽룡", "volume": "5"})
        self.assertNotIn("work", got["variations"][0])


class HistoryTests(Base):
    """이전 버전(_backup) 목록과 휴지통 사진 되살리기 — 되돌리기 자체는 화면이 평소 저장(PUT)으로 한다."""

    def test_versions_newest_first_and_restore_via_put(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "colorCode": "K-1", "status": "검토"}])
        st, r = self.put("P-W01", doc, create=True)
        self.assertEqual(st, 200, r)
        for status in ("가승인", "승인"):
            doc["variations"][0]["status"] = status
            st, r = self.put("P-W01", doc, rev=r["rev"])
            self.assertEqual(st, 200, r)
            time.sleep(0.002)             # 백업 파일 이름(밀리초)이 겹치지 않게
        st, h = self.req("GET", "/api/history/P-W01")
        self.assertEqual(st, 200, h)
        self.assertEqual(h["total"], 2)
        self.assertEqual([it["doc"]["variations"][0]["status"] for it in h["items"]], ["가승인", "검토"])
        # 화면처럼: 가장 옛 버전을 지금 rev 로 다시 저장 → 지금 상태가 또 백업된다
        old = h["items"][-1]["doc"]
        st, r2 = self.put("P-W01", old, rev=r["rev"])
        self.assertEqual(st, 200, r2)
        self.assertEqual(self.read_pattern("P-W01")["variations"][0]["status"], "검토")
        self.assertEqual(self.req("GET", "/api/history/P-W01")[1]["total"], 3)

    def test_other_ids_with_same_prefix_are_not_mixed(self):
        os.makedirs(server.BACKUP, exist_ok=True)
        for n in ("P-W01.20261030-101010-001.json", "P-W01.x.20261030-101010-002.json", "P-W011.20261030-101010-003.json"):
            with open(os.path.join(server.BACKUP, n), "w", encoding="utf-8") as f:
                json.dump(pattern("X", "P", "W01", []), f)
        st, h = self.req("GET", "/api/history/P-W01")
        self.assertEqual([it["stamp"] for it in h["items"]], ["20261030-101010-001"])
        self.assertEqual(self.req("GET", "/api/history/..%2Fx")[0], 400)

    def test_missing_images_are_reported_and_recovered_from_trash(self):
        os.makedirs(server.BACKUP, exist_ok=True)
        with open(os.path.join(server.BACKUP, "P-W01.20261030-101010-001.json"), "w", encoding="utf-8") as f:
            json.dump(pattern("P-W01", "P", "W01", [{"id": "v01", "images": ["v01-1.jpg", "v01-2.jpg"]}]), f)
        os.makedirs(server.TRASH, exist_ok=True)
        with open(os.path.join(server.TRASH, "20261030-111111-000_P-W01_v01-1.jpg"), "wb") as f:
            f.write(b"jpg")
        st, h = self.req("GET", "/api/history/P-W01")
        self.assertEqual(h["items"][0]["missingImages"], ["v01-1.jpg", "v01-2.jpg"])
        st, r = self.req("POST", "/api/history/P-W01/recover-images", {"images": ["v01-1.jpg", "v01-2.jpg", "../x.jpg"]})
        self.assertEqual(st, 200, r)
        self.assertEqual(r["recovered"], ["v01-1.jpg"])
        self.assertEqual(r["missing"], ["v01-2.jpg", "../x.jpg"])
        self.assertTrue(os.path.isfile(os.path.join(server.IMAGES, "P-W01", "v01-1.jpg")))
        self.assertEqual(os.listdir(server.TRASH), [])


class PlateListTests(Base):
    """동판 대장 — rdp.db 동판 표 전체와 그 동판에 들어간 패턴."""

    def make_tables(self):
        con = sqlite3.connect(self.db)
        con.executescript("""
            CREATE TABLE projects (id INTEGER PRIMARY KEY, code TEXT);
            CREATE TABLE patterns (id INTEGER PRIMARY KEY, code TEXT, project_id INTEGER);
            CREATE TABLE plates (id INTEGER PRIMARY KEY, lot_no TEXT, size TEXT, type TEXT, note TEXT, created_date TEXT);
            CREATE TABLE plate_patterns (id INTEGER PRIMARY KEY, plate_id INTEGER, pattern_id INTEGER, layer TEXT);
            INSERT INTO projects VALUES (1, 'P');
            INSERT INTO patterns VALUES (1, 'W01', 1), (2, 'W02', 1);
            INSERT INTO plates VALUES (1, '26_001', '100x100', '부식', '메모', '2026-01-02'), (2, '26_002', '', '', '', '');
            INSERT INTO plate_patterns VALUES (1, 1, 1, '1도'), (2, 1, 2, '2도');
        """)
        con.commit()
        con.close()

    def test_lists_plates_with_patterns(self):
        self.make_tables()
        st, r = self.req("GET", "/api/plates")
        self.assertEqual(st, 200, r)
        self.assertNotIn("dbError", r)
        self.assertEqual([p["lot"] for p in r["plates"]], ["26_001", "26_002"])
        self.assertEqual(r["plates"][0]["usedBy"], [
            {"id": "P-W01", "project": "P", "code": "W01", "layer": "1도"},
            {"id": "P-W02", "project": "P", "code": "W02", "layer": "2도"}])
        self.assertEqual(r["plates"][1]["usedBy"], [])

    def test_db_without_plate_tables_says_why(self):
        st, r = self.req("GET", "/api/plates")         # 테스트 DB 에는 rdp_mixes 만 있다
        self.assertEqual(st, 200)
        self.assertEqual(r["plates"], [])
        self.assertIn("동판 표", r["dbError"])

    def test_one_plate_without_plate_tables_is_not_found(self):
        # 예전에는 'no such table: plates' 를 400 으로 그대로 내보냈다(배합 탭을 열 때마다 오류)
        st, r = self.req("GET", "/api/plate/26_001")    # 테스트 DB 에는 rdp_mixes 만 있다
        self.assertEqual(st, 404, r)
        self.assertNotIn("no such table", str(r))

    def test_one_plate_with_patterns(self):
        self.make_tables()
        st, r = self.req("GET", "/api/plate/26_001")
        self.assertEqual(st, 200, r)
        self.assertEqual([u["code"] for u in r["usedBy"]], ["W01", "W02"])


class MixWorklogCheckTests(Base):
    """작업일지 ↔ 아카이브 배합 대조 — 같은 동판·도수·배치 코드인데 값이 다르면 알린다(읽기만)."""

    def setUp(self):
        super().setUp()
        wl = os.path.join(self.tmp, "worklogs")
        shutil.copytree(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "pccs", "sample-worklogs"), wl)
        server.CFG["worklogDir"] = wl

    def check(self, mixes, plate="DEMO_001"):
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "layerPlates": {"1도": plate, "2도": plate}, "mixes": mixes}]))
        st, r = self.req("GET", "/api/mix-check/P-W01")
        self.assertEqual(st, 200, r)
        return r

    def test_same_values_are_not_reported(self):
        r = self.check([{"layer": "1도", "batch": "A", "inks": {"MT": 60}, "thinnerPct": 30, "hardenerG": 12}])
        self.assertTrue(r["available"])
        self.assertEqual((r["checked"], r["mismatches"]), (1, []))

    def test_ink_and_additive_differences(self):
        r = self.check([{"layer": "2도", "batch": "나", "inks": {"MT": 35, "CL": 15, "BK": 11, "WH": 10}, "thinnerG": 20}])
        self.assertEqual(r["checked"], 1)
        d = r["mismatches"][0]
        self.assertEqual((d["layer"], d["batch"], d["plate"]), ("2도", "나", "DEMO_001"))
        self.assertEqual(d["diffs"], [{"name": "BK", "archive": 11.0, "worklog": 10.0},
                                      {"name": "신나 g", "archive": 20.0, "worklog": 21.0}])
        self.assertTrue(d["file"].endswith(".md") and d["date"])

    def test_missing_ink_on_one_side_and_same_as_batch(self):
        # DEMO_002 1도 '나' 는 값 없이 same_as: DEMO_001/2도/나 — 원본 값으로 비교한다
        r = self.check([{"layer": "1도", "batch": "나", "inks": {"MT": 35, "CL": 15, "BK": 10}}], plate="DEMO_002")
        self.assertEqual(r["checked"], 1)
        self.assertEqual(r["mismatches"][0]["diffs"], [{"name": "WH", "archive": None, "worklog": 10.0}])

    def test_mix_date_picks_that_days_worklog(self):
        # DEMO_002 2도 'B' — 01-10 일지는 신나 20%, 01-20 일지는 30%(일부러 틀린 예시)
        mix = {"layer": "2도", "batch": "B", "inks": {"WH": 60}, "thinnerPct": 20}
        r = self.check([dict(mix, date="2026-01-10")], plate="DEMO_002")
        self.assertEqual((r["checked"], r["mismatches"]), (1, []))
        r = self.check([mix], plate="DEMO_002")                         # 날짜가 없으면 최근 일지와
        self.assertEqual(r["mismatches"][0]["date"], "2026-01-20")

    def test_checked_count_per_color(self):
        # 컬러마다 대조한 배치 수 — 상세 화면은 그 컬러 수만 보인다(배합 없는 컬러에 '일치'가 나오지 않게)
        self.write_pattern(pattern("P-W01", "P", "W01", [
            {"id": "v01", "layerPlates": {"1도": "DEMO_001"}, "mixes": [{"layer": "1도", "batch": "A", "inks": {"MT": 60}, "thinnerPct": 30, "hardenerG": 12}]},
            {"id": "v02", "mixes": []}]))
        st, r = self.req("GET", "/api/mix-check/P-W01")
        self.assertEqual(st, 200, r)
        self.assertEqual((r["checked"], r["checkedBy"]), (1, {"v01": 1}))

    def test_unknown_batch_is_not_checked_and_no_folder_is_unavailable(self):
        r = self.check([{"layer": "1도", "batch": "Z9", "inks": {"MT": 1}}])
        self.assertEqual((r["checked"], r["mismatches"]), (0, []))
        server.CFG["worklogDir"] = os.path.join(self.tmp, "없음")
        self.assertFalse(self.req("GET", "/api/mix-check/P-W01")[1]["available"])
        self.assertEqual(self.req("GET", "/api/mix-check/P-X")[0], 404)


class WorklogDraftTests(Base):
    """작업일지 작업 → 새 시편 초안 (저장하지 않는다)."""

    FILE = "2026-01-10_API-DEMO-신규컬러-샘플제작.md"

    def setUp(self):
        super().setUp()
        wl = os.path.join(self.tmp, "worklogs")
        shutil.copytree(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "pccs", "sample-worklogs"), wl)
        server.CFG["worklogDir"] = wl

    def test_jobs_list_marks_existing_archive_specimen(self):
        self.write_pattern(pattern("DEMO-W01", "DEMO", "W01", [{"id": "v01"}]))
        st, r = self.req("GET", "/api/worklog-jobs")
        self.assertEqual(st, 200, r)
        self.assertTrue(r["available"])
        w1 = [j for j in r["jobs"] if j["code"] == "DEMO-W1"]
        self.assertEqual([(j["date"], j["layers"], j["batches"]) for j in w1],
                         [("2026-01-15", ["1도", "2도"], 3), ("2026-01-10", ["1도", "2도"], 3)])
        self.assertTrue(all(j["existing"] == "DEMO-W01" for j in w1), "W1 = W01 — 이미 있는 시편")
        self.assertTrue(all(j["existing"] == "" for j in r["jobs"] if j["code"] != "DEMO-W1"))

    def test_draft_has_mixes_plates_and_work_info(self):
        self.write_pattern(pattern("DEMO-M01", "DEMO", "M01", [{"id": "v01"}]))   # 'DEMO' 프로젝트가 있다
        q = "file=" + urllib.parse.quote(self.FILE) + "&seq=1&code=DEMO-W1"
        st, r = self.req("GET", "/api/worklog-draft?" + q)
        self.assertEqual(st, 200, r)
        d = r["draft"]
        self.assertEqual((d["project"], d["pattern"]["code"], d["client"]), ("DEMO", "W1", "Sample Motors"))
        self.assertEqual(d["work"]["plate"], ["DEMO_001"])
        self.assertEqual((d["work"]["place"], d["work"]["worker"], d["work"]["pad"]), ("API 산업", "홍길동", ""))
        v = d["variation"]
        self.assertEqual(v["layerPlates"], {"1도": "DEMO_001", "2도": "DEMO_001"})
        self.assertEqual([(m["layer"], m["batch"]) for m in v["mixes"]], [("1도", "A"), ("2도", "가"), ("2도", "나")])
        self.assertEqual(v["mixes"][0]["inks"], {"MT": 60.0})
        self.assertEqual((v["mixes"][0]["thinnerG"], v["mixes"][0]["thinnerPct"]), (18.0, 30.0))
        self.assertIn("시편 4종", v["note"])

    def test_two_pattern_plate_takes_only_its_layer_and_same_as_values(self):
        q = "file=" + urllib.parse.quote(self.FILE) + "&seq=2&code=DEMO-E2"
        d = self.req("GET", "/api/worklog-draft?" + q)[1]["draft"]
        self.assertEqual(d["project"], "DEMO")                        # 작업에 프로젝트가 적혀 있다
        self.assertEqual(d["pattern"]["code"], "E2")
        mx = d["variation"]["mixes"]
        self.assertEqual([(m["layer"], m["batch"]) for m in mx], [("1도", "나")])
        self.assertEqual(mx[0]["inks"], {"MT": 35.0, "CL": 15.0, "BK": 10.0, "WH": 10.0})   # same_as 원본 값

    def test_same_ink_twice_is_added_and_empty_code_rejected(self):
        wl = server.CFG["worklogDir"]
        with open(os.path.join(wl, "2026-02-01_합산.md"), "w", encoding="utf-8") as f:
            f.write("""---
schema: worklog/v3
date: '2026-02-01'
place: P
worker: W
jobs:
  - seq: 1
    title: 합산
    plate:
      lot: 'X_001'
      layers: {1도: X-A1}
    batches:
      - {layer: 1도, code: 'A', inks: {MT: 10, 'MT ': 5, BK: 2}}
---
""")
        q = "file=" + urllib.parse.quote("2026-02-01_합산.md") + "&seq=1&code=X-A1"
        st, r = self.req("GET", "/api/worklog-draft?" + q)
        self.assertEqual(st, 200, r)
        self.assertEqual(r["draft"]["variation"]["mixes"][0]["inks"], {"MT": 15.0, "BK": 2.0})
        q = "file=" + urllib.parse.quote("2026-02-01_합산.md") + "&seq=1&code="
        self.assertEqual(self.req("GET", "/api/worklog-draft?" + q)[0], 404, "빈 코드는 도수를 고르지 못한다")

    def test_unknown_job_and_no_folder(self):
        self.assertEqual(self.req("GET", "/api/worklog-draft?file=x.md&seq=1&code=A")[0], 404)
        q = "file=" + urllib.parse.quote(self.FILE) + "&seq=1&code=NOPE"
        self.assertEqual(self.req("GET", "/api/worklog-draft?" + q)[0], 404)
        server.CFG["worklogDir"] = os.path.join(self.tmp, "없음")
        self.assertFalse(self.req("GET", "/api/worklog-jobs")[1]["available"])


class RatingFlagTests(Base):
    """별점(1~5)·깃발 — 정리·분류용. 0/False 는 키를 지운다, 범위 밖은 저장 거부."""

    def test_rating_and_flag_round_trip_and_validation(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "rating": "4", "flag": True}, {"id": "v02", "rating": 0, "flag": False}])
        st, r = self.put("P-W01", doc, create=True)
        self.assertEqual(st, 200, r)
        d = self.read_pattern("P-W01")
        self.assertEqual((d["variations"][0]["rating"], d["variations"][0]["flag"]), (4, True))
        self.assertNotIn("rating", d["variations"][1])
        self.assertNotIn("flag", d["variations"][1])
        for bad in ({"rating": 7}, {"rating": "많이"}, {"rating": True}, {"flag": "yes"}):
            doc2 = pattern("P-W02", "P", "W02", [dict({"id": "v01"}, **bad)])
            st, r = self.put("P-W02", doc2, create=True)
            self.assertEqual(st, 400, (bad, r))


class BakeTests(Base):
    """보기 전용 파일 굽기 — 서버 없이 보는 HTML(사진 포함), 고객용은 내부 정보를 뺀다."""

    def setUp(self):
        super().setUp()
        server.CFG["chromePath"] = os.path.join(self.tmp, "없는-chrome")   # 테스트에서는 PDF 를 만들지 않는다
        self._which = server.shutil.which
        server.shutil.which = lambda *_a, **_k: None
        os.makedirs(os.path.join(server.IMAGES, "P-W01"), exist_ok=True)
        from PIL import Image
        Image.new("RGB", (340, 140), (120, 90, 60)).save(os.path.join(server.IMAGES, "P-W01", "v01.jpg"), "JPEG")
        doc = pattern("P-W01", "P", "W01", [
            {"id": "v01", "colorCode": "K-1", "colorName": "<b>다크</b>", "status": "샘플", "images": ["v01.jpg"], "rating": 4,
             "note": "내부 메모", "mixes": [{"layer": "1도", "batch": "A", "inks": {"BK": 30}, "thinnerPct": 30}],
             "layerPlates": {"1도": "26_001"}},
            {"id": "v02", "colorCode": "K-2", "images": ["없음.jpg"]}])
        doc["client"] = "가온"
        doc["work"] = {"worker": "작업자A", "plate": ["26_001"]}
        self.write_pattern(doc)
        self.write_pattern(pattern("Q-M01", "Q", "M01", [{"id": "v01", "colorCode": "M-1"}]))

    def tearDown(self):
        server.shutil.which = self._which
        super().tearDown()

    def read(self, name):
        with open(os.path.join(server.bake_dir(), name), encoding="utf-8") as f:
            return f.read()

    def test_internal_has_everything_and_escapes(self):
        st, r = self.req("POST", "/api/bake", {"audience": "internal"})
        self.assertEqual(st, 200, r)
        self.assertEqual((r["html"], r["patterns"], r["colors"], r["pdf"]), ("시편아카이브-내부용.html", 2, 3, ""))
        self.assertIn("Chrome", r["pdfError"])
        h = self.read(r["html"])
        self.assertIn("data:image/jpeg;base64,", h)           # 사진이 파일 안에
        self.assertIn("사진 없음", h)                           # 없는 사진은 자리 표시
        self.assertIn("&lt;b&gt;다크&lt;/b&gt;", h)             # 값은 이스케이프
        self.assertNotIn("<b>다크</b>", h)
        for w in ("내부 메모", "BK 30", "작업자A", "26_001", "★★★★"):
            self.assertIn(w, h)

    def test_client_hides_internal_and_selection_file(self):
        st, r = self.req("POST", "/api/bake", {"audience": "client", "ids": ["P-W01"], "pdf": False})
        self.assertEqual(st, 200, r)
        self.assertEqual((r["html"], r["patterns"]), ("시편아카이브-고객용-선택.html", 1))
        h = self.read(r["html"])
        self.assertIn("K-1", h)
        self.assertIn("가온", h)
        for w in ("내부 메모", "BK 30", "작업자A", "26_001", "★★★★", "M-1"):
            self.assertNotIn(w, h)
        st, lst = self.req("GET", "/api/bake")
        self.assertEqual([f["name"] for f in lst["files"]], ["시편아카이브-고객용-선택.html"])
        self.assertEqual(self.req("POST", "/api/bake", {"audience": "x"})[0], 400)

    def test_layout_per_audience(self):
        """고객용은 처음 시안 값(CLIENT_CSS)을 더하고 · 내부용은 배합·메모를 펼친 채 시작(스크립트 없이도 보이게)."""
        _, r = self.req("POST", "/api/bake", {"audience": "client", "pdf": False})
        client = self.read(r["html"])
        _, r = self.req("POST", "/api/bake", {"audience": "internal", "pdf": False})
        internal = self.read(r["html"])
        self.assertIn("고객용 · 보기 전용", client)
        self.assertIn("내부용 · 보기 전용", internal)
        self.assertIn(".select-vehicle{min-width:176px}", client)
        self.assertNotIn(".select-vehicle{min-width:176px}", internal)
        self.assertIn('<body class="show-details">', internal)
        self.assertIn('id="more"', internal)
        self.assertNotIn('id="more"', client)
        self.assertIn('<span class="count-all">2개</span>', internal)   # 인쇄는 고른 조건과 상관없이 전부 세기

    def test_logo_is_embedded_only_from_web_folder(self):
        _, r = self.req("POST", "/api/bake", {"pdf": False})
        self.assertIn('class="logo-img" src="data:image/png;base64,', self.read(r["html"]))
        for bad in ("/../server.py", "//example.com/logo.png", "https://example.com/logo.png", "/brand/없는.png", "/index.html", ""):
            server.CFG["logo"] = bad
            self.assertEqual(server.logo_data_uri(), "", bad)
        _, r = self.req("POST", "/api/bake", {"pdf": False})
        self.assertNotIn('class="logo-img"', self.read(r["html"]))

    def test_download_only_baked_files(self):
        self.req("POST", "/api/bake", {"pdf": False})
        url = "/api/bake/file?name=" + urllib.parse.quote("시편아카이브-내부용.html")
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{url}") as resp:
            self.assertIn("attachment", resp.headers["Content-Disposition"])
            self.assertIn(b"<!doctype html>", resp.read()[:40])
        self.assertEqual(self.req("GET", "/api/bake/file?name=" + urllib.parse.quote("../patterns/P-W01.json"))[0], 404)

    def test_auto_bake_after_quiet_time_only_when_enabled(self):
        self.assertEqual(server.bake_auto_tick(), [])                         # 꺼져 있으면 굽지 않음
        st, r = self.req("POST", "/api/bake/auto", {"enabled": True, "pdf": False})
        self.assertTrue(r["auto"]["enabled"])
        now = time.time()
        self.assertEqual(server.bake_auto_tick(now=now), [], "방금 고친 시편은 조용해질 때까지 기다린다")
        self.assertEqual(server.bake_auto_tick(now=now + server.BAKE_QUIET + 1), ["internal"])
        self.assertEqual(server.bake_auto_tick(now=now + server.BAKE_QUIET + 2), [], "바뀐 게 없으면 다시 굽지 않는다")


class ReportRulesPyTests(unittest.TestCase):
    """bake_report.py 규칙이 web/js/report-rules.js 와 같은지 — tests/report.test.mjs 와 같은 예."""

    def test_same_as_js(self):
        import bake_report as br
        self.assertEqual(br.parse_pattern_code("G50223F1"), {"kind": "G", "year": 2025, "month": 2, "day": 23, "cat": "F", "seq": 1})
        self.assertEqual(br.parse_pattern_code("M-60213-F2"), {"kind": "M", "year": 2026, "month": 2, "day": 13, "cat": "F", "seq": 2})
        self.assertEqual(br.parse_pattern_code("G-10305"), {"kind": "G", "year": 2021, "month": 3, "day": 5, "cat": "", "seq": None})
        self.assertIsNone(br.parse_pattern_code("G51323F1"))
        self.assertIsNone(br.parse_pattern_code("W01"))
        d = br.dev_info({"pattern": {"code": "W01"}, "variations": [{"date": "2026.3.9"}, {"date": "2025-12-01"}]})
        self.assertEqual((d["year"], d["month"], d["source"]), (2025, 12, "date"))

        def P(pid, project, code, pat=None, label=None, variations=None):
            return {"id": pid, "project": project, "pattern": {"code": code, **(pat or {})}, "label": label or {},
                    "variations": variations or [{"id": "v01", "images": []}]}
        ps = [P("HX5-G50223F1", "HX5", "G50223F1", {"nameKo": "패브릭 체크", "developer": "담당자A", "vehicles": ["NQ5"]},
                variations=[{"id": "v01", "images": ["a.jpg"], "vehicles": ["SP3"]}]),
              P("KQ2-G50223F1", "KQ2", "G50223F1"),
              P("HX5-M50301T1", "HX5", "M50301T1", {"developer": "담당자B"}, {"remark": "선행"}),
              P("HX5-W01", "HX5", "W01", variations=[{"id": "v01", "date": "2024-05-02"}])]
        rows = br.report_rows(ps)
        self.assertEqual([r["code"] for r in rows], ["W01", "G50223F1", "M50301T1"])
        g = rows[1]
        self.assertEqual(g["vehicles"], ["HX5", "NQ5", "SP3", "KQ2"])
        self.assertEqual(g["image"], {"pid": "HX5-G50223F1", "file": "a.jpg"})
        self.assertEqual((g["developer"], g["name"], g["kind"], g["cat"]), ("담당자A", "패브릭 체크", "G", "F"))
        self.assertEqual([r["code"] for r in br.report_rows(ps, {"year": 2025})], ["G50223F1", "M50301T1"])
        self.assertEqual([r["code"] for r in br.report_rows(ps, {"vehicle": "KQ2"})], ["G50223F1"])
        self.assertEqual(len(br.report_rows([P("A", "HX5", "M-60213-F2"), P("B", "KQ2", "M60213F2")])), 1)
        sm = br.summarize(br.report_rows([P("A", "HX5", "G50223F1", {"developer": "담당자A"}),
                                          P("B", "HX5", "G50224T1", {"developer": "담당자A"}), P("C", "KQ2", "M50301F1")], {"year": 2025}))
        self.assertEqual(sm["byMonth"][:3], [0, 2, 1])
        self.assertEqual(sm["byKind"], [("지오메트릭", 2), ("메테리얼", 1)])
        self.assertEqual(sm["byDeveloper"], [("담당자A", 2), ("담당자 미입력", 1)])
        self.assertEqual(sm["byVehicle"], [("HX5", 2), ("KQ2", 1)])

    def test_earliest_date_and_remarks_same_as_js(self):
        """report.test.mjs 의 두 예와 같다 — 0을 안 채운 옛 날짜는 숫자로 비교, 셋 이상 합쳐도 비고가 겹치지 않는다."""
        import bake_report as br
        d = br.dev_info({"pattern": {"code": "X1"}, "variations": [{"date": "2025.10.1"}, {"date": "2025.2.3"}, {"date": ""}]})
        self.assertEqual((d["year"], d["month"], d["source"]), (2025, 2, "date"))
        ps = [{"id": f"P{i}", "project": f"Q{i}", "pattern": {"code": "G50101F1"}, "label": {"remark": rm}, "variations": []}
              for i, rm in enumerate(["A", "B", "A"])]
        rows = br.report_rows(ps)
        self.assertEqual((len(rows), rows[0]["remark"]), (1, "A / B"))

    def test_config_is_cleaned(self):
        import bake_report as br
        c = br.normalize_config({"year": "2026", "kind": "X", "layout": [["table", True], ["evil", True], ["table", False]],
                                 "hidden": ["developer", "nope"], "titles": {"cards": "올해 패턴", "x": "y"}})
        self.assertEqual(c["year"], 2026)
        self.assertEqual(c["kind"], "")
        self.assertEqual([k for k, _ in c["layout"]], ["table", "kpi", "monthly", "stats", "cards"])
        self.assertEqual(c["layout"][0], ["table", True])
        self.assertFalse(any(v for k, v in c["layout"][1:]), "빠진 칸은 꺼진 채로 붙인다")
        self.assertEqual((c["hidden"], c["titles"]), (["developer"], {"cards": "올해 패턴"}))


class ReportBakeTests(Base):
    """개발 실적 보고서 굽기 — 고른 구성(칸·항목·제목·연도) 그대로, 사진은 파일 안에, 구성은 기억해서 자동으로 다시."""

    def setUp(self):
        super().setUp()
        server.CFG["chromePath"] = os.path.join(self.tmp, "없는-chrome")
        self._which = server.shutil.which
        server.shutil.which = lambda *_a, **_k: None
        os.makedirs(os.path.join(server.IMAGES, "HX5-G50223F1"), exist_ok=True)
        from PIL import Image
        Image.new("RGB", (340, 140), (120, 90, 60)).save(os.path.join(server.IMAGES, "HX5-G50223F1", "a.jpg"), "JPEG")
        d = pattern("HX5-G50223F1", "HX5", "G-50223-F1", [{"id": "v01", "images": ["a.jpg"], "vehicles": ["SP3"]}])
        d["pattern"].update(nameKo="<i>패브릭</i>", developer="담당자A")
        d["label"]["remark"] = "선행 개발"
        self.write_pattern(d)
        self.write_pattern(pattern("KQ2-M60301T1", "KQ2", "M-60301-T1", [{"id": "v01"}]))
        self.cfg = {"year": 2025, "layout": [["cards", True], ["kpi", True], ["table", True], ["monthly", False], ["stats", False]],
                    "hidden": ["developer", "remark"], "titles": {"cards": "올해의 패턴"}, "title": "상반기 보고"}

    def tearDown(self):
        server.shutil.which = self._which
        super().tearDown()

    def read(self, name):
        with open(os.path.join(server.bake_dir(), name), encoding="utf-8") as f:
            return f.read()

    def test_bake_uses_config_and_remembers_it(self):
        st, r = self.req("POST", "/api/bake/report", {"config": self.cfg, "pdf": False})
        self.assertEqual(st, 200, r)
        self.assertEqual((r["html"], r["rows"], r["pdf"]), ("개발실적보고서.html", 1, ""))
        h = self.read(r["html"])
        self.assertIn("data:image/jpeg;base64,", h)
        self.assertIn("상반기 보고", h)
        self.assertIn("올해의 패턴", h)
        self.assertIn("G-50223-F1", h)
        self.assertNotIn("M-60301-T1", h, "2025년만")
        self.assertIn("&lt;i&gt;패브릭&lt;/i&gt;", h)
        for w in ("담당자A", "선행 개발", "월별 개발 수", ">담당자<"):
            self.assertNotIn(w, h, "끈 항목·칸은 빠진다")
        self.assertLess(h.index("올해의 패턴"), h.index('class="rp-kpis"'), "칸 순서 그대로")
        self.assertIn(".rp-pc{", h, "앱의 보고서 CSS 를 그대로 넣는다")
        st, info = self.req("GET", "/api/bake")
        self.assertEqual(info["report"]["titles"], {"cards": "올해의 패턴"})
        self.assertIn("개발실적보고서.html", [f["name"] for f in info["files"]])
        st, r2 = self.req("POST", "/api/bake/report", {"pdf": False})      # 구성 없이 = 마지막 구성
        self.assertEqual((st, r2["rows"]), (200, 1))

    def test_without_saved_config_is_400(self):
        self.assertEqual(self.req("POST", "/api/bake/report", {"pdf": False})[0], 400)

    def test_auto_rebakes_report_with_saved_config(self):
        self.req("POST", "/api/bake/auto", {"report": True, "pdf": False})
        self.assertEqual(server.bake_auto_tick(now=time.time() + server.BAKE_QUIET + 1), [], "구운 구성이 없으면 건너뜀")
        self.req("POST", "/api/bake/report", {"config": self.cfg, "pdf": False})
        hp = os.path.join(server.bake_dir(), "개발실적보고서.html")
        os.utime(hp, (time.time() - 1000, time.time() - 1000))           # 시편이 보고서보다 나중에 바뀐 것처럼
        now = time.time()
        self.assertEqual(server.bake_auto_tick(now=now + server.BAKE_QUIET + 1), ["report"], "시편 자동 굽기는 꺼져 있어도 보고서만")
        self.assertEqual(server.bake_auto_tick(now=now + server.BAKE_QUIET + 2), [])
        self.assertIn("올해의 패턴", self.read("개발실적보고서.html"))


class VehiclesTests(Base):
    """제안 차종 — 한 패턴을 여러 차종에 제안한다. 쉼표 글자도 목록으로, 목록이 아니면 저장 거부."""

    def test_vehicles_lists(self):
        doc = pattern("P-G50223F1", "P", "G50223F1", [{"id": "v01", "vehicles": "SP3, NQ5"}])
        doc["pattern"]["vehicles"] = "HX5, KQ2"
        doc["pattern"]["developer"] = "담당자A"
        st, r = self.put("P-G50223F1", doc, create=True)
        self.assertEqual(st, 200, r)
        saved = self.read_pattern("P-G50223F1")
        self.assertEqual(saved["pattern"]["vehicles"], ["HX5", "KQ2"])
        self.assertEqual(saved["variations"][0]["vehicles"], ["SP3", "NQ5"])
        self.assertEqual(saved["pattern"]["developer"], "담당자A")
        bad = pattern("P-G50224F1", "P", "G50224F1", [{"id": "v01"}])
        bad["pattern"]["vehicles"] = [{"x": 1}]
        self.assertEqual(self.put("P-G50224F1", bad, create=True)[0], 400)


def who(name):
    """화면 위 '나' 칩에서 고른 이름 (쿠키)"""
    return {"Cookie": "rdp_who=" + urllib.parse.quote(name, safe="")}


class PeopleTests(Base):
    """사용자 구분 — 누가 만들고 고쳤는지 · 사람마다 따로 쓰는 작성 중 제안서 · 확정한 사람 · 최근 활동."""

    def setUp(self):
        super().setUp()
        server._LAST_EDIT.clear()

    def req_h(self, method, path, body=None, headers=None):
        """응답 머리글(Set-Cookie)까지 보는 요청"""
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": "localhost", "Content-Type": "application/json"}
        h.update(headers or {})
        c.request(method, path, body=json.dumps(body).encode() if body is not None else None, headers=h)
        r = c.getresponse()
        raw = r.read()
        c.close()
        return r.status, json.loads(raw), r.getheader("Set-Cookie") or ""

    def test_pick_name_sets_cookie(self):
        st, me = self.req("GET", "/api/me")
        self.assertEqual((st, me["name"], me["via"], me["locked"]), (200, "", "", False))
        st, r, cookie = self.req_h("PUT", "/api/me", {"name": "  김  철수 "})
        self.assertEqual((st, r["name"]), (200, "김 철수"))                       # 공백 정리
        self.assertIn("rdp_who=%EA%B9%80%20%EC%B2%A0%EC%88%98;", cookie)
        self.assertIn("HttpOnly", cookie)
        st, me = self.req("GET", "/api/me", headers={"Cookie": cookie.split(";")[0]})
        self.assertEqual((me["name"], me["via"]), ("김 철수", "pick"))
        for bad in ('a"b', "x" * 31, "<b>", "탭\x01"):
            self.assertEqual(self.req("PUT", "/api/me", {"name": bad})[0], 400, bad)
        st, r, cookie = self.req_h("PUT", "/api/me", {"name": ""})                 # 이름 지우기
        self.assertEqual((st, r["name"]), (200, ""))
        self.assertIn("Max-Age=0", cookie)

    def test_pattern_records_who_made_and_changed_it(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01", "colorCode": "K-1"}])
        st, r = self.req("PUT", "/api/patterns/P-W01", doc, dict(who("가"), **{"X-Create": "1"}))
        self.assertEqual(st, 200, r)
        self.assertEqual((r["createdBy"], r["updatedBy"], r["varBy"]), ("가", "가", {"v01": "가"}))
        d = self.read_pattern("P-W01")
        self.assertEqual((d["createdBy"], d["updatedBy"], d["variations"][0]["createdBy"]), ("가", "가", "가"))
        # 다른 사람이 컬러를 더하고, 보낸 값으로 만든 사람을 바꾸려 해도 서버가 정한다
        d["createdBy"] = "가짜"
        d["variations"][0]["createdBy"] = "가짜"
        d["variations"].append({"id": "v02", "colorCode": "K-2", "createdBy": "가짜"})
        st, r = self.req("PUT", "/api/patterns/P-W01", d, dict(who("나"), **{"X-Base-Rev": d["rev"]}))
        self.assertEqual(st, 200, r)
        d = self.read_pattern("P-W01")
        self.assertEqual((d["createdBy"], d["updatedBy"]), ("가", "나"))
        self.assertEqual([v["createdBy"] for v in d["variations"]], ["가", "나"])
        # 이름을 안 정한 사람이 고치면 '마지막으로 고친 사람'은 지운다 (앞사람이 고친 것처럼 보이지 않게)
        st, r = self.put("P-W01", d, rev=d["rev"])
        self.assertEqual(st, 200, r)
        d = self.read_pattern("P-W01")
        self.assertNotIn("updatedBy", d)
        self.assertEqual(d["createdBy"], "가")
        # 이름을 바꿔도(시편 코드 변경) 처음 만든 사람은 그대로
        d["pattern"]["code"] = "W02"
        st, r = self.req("PUT", "/api/patterns/P-W02", d, dict(who("다"), **{"X-Base-Rev": d["rev"], "X-Rename-From": "P-W01"}))
        self.assertEqual(st, 200, r)
        d = self.read_pattern("P-W02")
        self.assertEqual((d["createdBy"], d["updatedBy"]), ("가", "다"))
        # 예전 시편(만든 사람 기록 없음)은 고친다고 만든 사람이 생기지 않는다
        self.write_pattern(pattern("P-OLD", "P", "OLD", [{"id": "v01"}]))
        st, r = self.req("PUT", "/api/patterns/P-OLD", self.read_pattern("P-OLD"),
                         dict(who("가"), **{"X-Base-Rev": "2026-10-01T10:00:00"}))
        self.assertEqual(st, 200, r)
        d = self.read_pattern("P-OLD")
        self.assertNotIn("createdBy", d)
        self.assertNotIn("createdBy", d["variations"][0])
        self.assertEqual(d["updatedBy"], "가")

    def test_conflict_says_who_saved_first(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01"}])
        st, r = self.req("PUT", "/api/patterns/P-W01", doc, dict(who("가"), **{"X-Create": "1"}))
        rev1 = r["rev"]
        st, r = self.req("PUT", "/api/patterns/P-W01", doc, dict(who("나"), **{"X-Base-Rev": rev1}))
        self.assertEqual(st, 200, r)
        st, r = self.req("PUT", "/api/patterns/P-W01", doc, dict(who("가"), **{"X-Base-Rev": rev1}))
        self.assertEqual((st, r["by"], r["message"]), (409, "나", "나님이 먼저 저장했습니다"))
        st, r = self.req("PUT", "/api/patterns/P-W01", doc, dict(who("나"), **{"X-Base-Rev": rev1}))
        self.assertEqual((st, r["by"], r["message"]), (409, "", "다른 곳에서 먼저 저장되었습니다"))   # 내가 다른 창에서

    def test_sync_from_db_records_who(self):
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "mixes": [mix("1도", "B1", "26_001")]}]))
        self.db_insert("P", "W01", "1도", "B1", "26_001", bk=2.0)
        st, r = self.req("POST", "/api/rdp/sync/P-W01", headers=who("가"))
        self.assertEqual(st, 200, r)
        self.assertEqual(self.read_pattern("P-W01")["updatedBy"], "가")

    def test_drafts_are_per_person_and_saved_searches_shared(self):
        sf = [{"id": "sf1", "name": "세미나", "q": "#세미나", "project": "all", "sort": "recent"}]
        st, r = self.req("PUT", "/api/ui", {"cart": [{"pid": "A", "vid": "v01"}], "ts": 1, "prop": {"title": "가 제안"},
                                            "smartFolders": sf, "smartFoldersRev": 0}, who("가"))
        self.assertEqual(st, 200, r)
        sf = [dict(sf[0], by="가")]                                              # 만든 사람은 서버가 적는다
        self.assertEqual((r["who"], r["state"]["cart"], r["state"]["smartFolders"]), ("가", [{"pid": "A", "vid": "v01"}], sf))
        self.assertNotIn("byUser", r["state"])                                   # 다른 사람 칸은 보내지 않는다
        self.req("PUT", "/api/ui", {"cart": [{"pid": "B", "vid": "v01"}], "ts": 2}, who("나"))
        self.req("PUT", "/api/ui", {"cart": [{"pid": "C", "vid": "v01"}], "ts": 3})   # 이름 없음 = 예전 칸
        get = lambda h=None: self.req("GET", "/api/ui", headers=h)[1]["state"]   # noqa: E731
        self.assertEqual(get(who("가"))["cart"], [{"pid": "A", "vid": "v01"}])
        self.assertEqual(get(who("가"))["prop"], {"title": "가 제안"})
        self.assertEqual(get(who("나"))["cart"], [{"pid": "B", "vid": "v01"}])
        self.assertNotIn("prop", get(who("나")))
        self.assertEqual(get()["cart"], [{"pid": "C", "vid": "v01"}])
        self.assertEqual(get(who("나"))["smartFolders"], sf)                     # 저장된 검색은 같이
        self.assertEqual(get(who("새사람")), {"smartFolders": sf, "smartFoldersRev": 1})   # 처음 온 사람은 빈 제안서
        st, me = self.req("GET", "/api/me", headers=who("가"))
        self.assertEqual(me["known"][:2], ["나", "가"])                         # 최근 순

    def test_saved_search_records_who_made_it(self):
        old = {"id": "sf0", "name": "예전 것", "q": "#예전", "project": "all", "sort": "recent"}
        self.req("PUT", "/api/ui", {"smartFolders": [old], "smartFoldersRev": 0})          # 이름 없이 만든 것
        mk = lambda i, name, **kw: dict({"id": i, "name": name, "q": "#" + name, "project": "all", "sort": "recent"}, **kw)  # noqa: E731
        st, r = self.req("PUT", "/api/ui", {"smartFolders": [old, mk("sf1", "가 검색")], "smartFoldersRev": 1}, who("가"))
        self.assertEqual(st, 200, r)
        by = lambda r: [(f["id"], f.get("by")) for f in r["state"]["smartFolders"]]  # noqa: E731
        self.assertEqual(by(r), [("sf0", None), ("sf1", "가")])                  # 예전 것은 그대로 · 새것만 지금 사람
        # 나가 '가 검색' 이름을 바꾸고(보낸 by 는 무시) 새 검색을 만든다(by 를 꾸며 보내도 지금 사람)
        st, r = self.req("PUT", "/api/ui", {"smartFolders": [mk("sf0", "예전 것", by="나"), mk("sf1", "가 검색 2", by="나"),
                                                             mk("sf2", "나 검색", by="가짜")], "smartFoldersRev": 2}, who("나"))
        self.assertEqual(st, 200, r)
        self.assertEqual(by(r), [("sf0", None), ("sf1", "가"), ("sf2", "나")])
        st, r = self.req("PUT", "/api/ui", {"smartFolders": r["state"]["smartFolders"] + [mk("sf3", "이름 없음", by="가")],
                                            "smartFoldersRev": 3})
        self.assertEqual(by(r)[-1], ("sf3", None))                               # 이름 없는 사람이 만들면 없음

    def test_proposal_and_feedback_record_who(self):
        self.write_pattern(pattern("P-W01", "P", "W01", [{"id": "v01", "images": ["v01.jpg"]}]))
        self.add_image("P-W01", "v01.jpg")
        doc = {"slug": "s1", "docNo": "N-01", "rev": "0", "title": "T", "_snapshot": {"createdBy": "가짜"},
               "items": [{"pattern": {"id": "P-W01", "code": "W01"}, "variations": [{"id": "v01", "images": ["v01.jpg"]}]}]}
        st, r = self.req("POST", "/api/proposals", doc, who("가"))
        self.assertEqual(st, 200, r)
        slug = r["slug"]
        st, r = self.req("GET", "/api/proposals")
        self.assertEqual(r["proposals"][0]["createdBy"], "가")
        st, r = self.req("POST", f"/api/proposals/{slug}/feedback", {"key": "P-W01::v01", "status": "adopted"}, who("나"))
        self.assertEqual((st, r["feedback"]["P-W01::v01"]["by"]), (200, "나"))
        st, r = self.req("GET", "/api/proposals-for/P-W01")
        self.assertEqual((r["items"][0]["by"], r["items"][0]["createdBy"]), ("나", "가"))
        doc["docNo"] = "N-02"                                                    # 이름 없이 확정하면 비워 둔다
        st, r = self.req("POST", "/api/proposals", doc)
        self.assertNotIn("createdBy", self.req("GET", f"/api/proposals/{r['slug']}")[1]["proposal"]["_snapshot"])

    def test_activity_log(self):
        doc = pattern("P-W01", "P", "W01", [{"id": "v01"}])
        st, r = self.req("PUT", "/api/patterns/P-W01", doc, dict(who("가"), **{"X-Create": "1"}))
        for _ in range(2):                                                       # 연달아 고친 것은 한 줄
            st, r = self.req("PUT", "/api/patterns/P-W01", doc, dict(who("가"), **{"X-Base-Rev": r["rev"]}))
            self.assertEqual(st, 200, r)
        st, r2 = self.req("PUT", "/api/patterns/P-W01", doc, dict(who("나"), **{"X-Base-Rev": r["rev"]}))
        self.assertEqual(st, 200, r2)
        st, r3 = self.req("DELETE", "/api/patterns/P-W01", headers=dict(who("다"), **{"X-Base-Rev": r2["rev"]}))
        self.assertEqual(st, 200, r3)
        st, a = self.req("GET", "/api/activity")
        self.assertEqual([(x["who"], x["act"]) for x in a["items"]],
                         [("다", "delete"), ("나", "edit"), ("가", "edit"), ("가", "create")])
        self.assertEqual(a["items"][-1]["id"], "P-W01")
        self.assertEqual(a["items"][-1]["text"], "P W01")
        server.log_edit("가", "P-W01", now=time.time() + server.EDIT_QUIET + 1)   # 조용한 시간이 지나면 새 줄
        self.assertEqual(self.req("GET", "/api/activity")[1]["items"][0]["act"], "edit")

    def test_activity_log_keeps_recent_lines(self):
        with mock.patch.object(server, "ACTIVITY_MAX_BYTES", 400), mock.patch.object(server, "ACTIVITY_KEEP", 3):
            for i in range(8):
                server.log_activity("가", "create", f"P-{i}", "x" * 40)
        items = server.read_activity()
        self.assertLessEqual(len(items), 4)
        self.assertEqual(items[0]["id"], "P-7")

    def test_lab_library_records_who(self):
        """컬러연구소 라이브러리(잉크 마스터 포함) — 저장한 사람 · 먼저 저장한 사람 안내 · 최근 활동"""
        lib = server.lab_api.load_library(server.DATA)
        st, r = self.req("PUT", "/api/lab/library", lib, dict(who("가"), **{"X-Base-Rev": lib.get("updatedAt", "")}))
        self.assertEqual(st, 200, r)
        cur = server.lab_api.load_library(server.DATA)
        self.assertEqual(cur["updatedBy"], "가")
        st, r = self.req("PUT", "/api/lab/library", lib, dict(who("나"), **{"X-Base-Rev": "2000-01-01T00:00:00"}))
        self.assertEqual((st, r["by"], r["message"]), (409, "가", "가님이 먼저 저장했습니다"))
        st, r = self.req("PUT", "/api/lab/library", lib, dict(who("가"), **{"X-Base-Rev": "2000-01-01T00:00:00"}))
        self.assertEqual((st, r["message"]), (409, "다른 곳에서 먼저 저장되었습니다"))    # 같은 사람의 다른 탭
        body = dict(cur, updatedBy="위조")                                      # 보낸 이름은 무시, 이름 없이 저장하면 지운다
        st, r = self.req("PUT", "/api/lab/library", body, {"X-Base-Rev": cur["updatedAt"]})
        self.assertEqual(st, 200, r)
        self.assertNotIn("updatedBy", server.lab_api.load_library(server.DATA))
        acts = [(x["who"], x["act"], x["id"]) for x in self.req("GET", "/api/activity")[1]["items"]]
        self.assertEqual(acts, [("", "lab", "lab"), ("가", "lab", "lab")])

    def test_users_config(self):
        server.CFG["users"] = ["가", {"name": " 나 ", "email": "NA@X.COM", "pin": "1234"}, {"name": "가"}, {"name": 'x"'}, 3,
                               {"name": "다", "pin": "1234"}, {"name": "라", "pin": "77"}]
        self.assertEqual([u["name"] for u in server.cfg_users()], ["가", "나", "다", "라"])
        self.assertEqual(server.user_by_email("na@x.com"), "나")
        self.assertEqual(server.protected_names(), {"나", "다", "라"})
        warns = " / ".join(server.users_warnings())
        self.assertIn("나 · 다의 PIN이 같아서", warns)
        self.assertIn("라의 PIN이 너무 짧아요", warns)
        server.CFG["lanPin"] = "77"
        self.assertEqual(server.lan_users(), [("나", "1234"), ("다", "1234")])   # 공용 PIN과 같은 PIN은 공용
        self.assertIn("라의 PIN이 공용 lanPin과 같아서", " / ".join(server.users_warnings()))
        # 터널 이메일: cfAccessEmail 을 적었을 때만 거르고, 그때 users 이메일도 받는다
        self.assertEqual(server.access_emails(), set())
        server.CFG["cfAccessEmail"] = "Me@x.com, you@x.com"
        self.assertEqual(server.access_emails(), {"me@x.com", "you@x.com", "na@x.com"})
        server.CFG["cfAccessEmail"] = ["me@x.com"]
        self.assertEqual(server.access_emails(), {"me@x.com", "na@x.com"})


class PeopleAccessTests(Base):
    """터널(Access 이메일) · LAN 개인 PIN으로 들어온 사람은 이름이 저절로 정해지고 바꿀 수 없다."""

    def setUp(self):
        super().setUp()
        server.CFG["users"] = [{"name": "김철수", "email": "kim@x.com", "pin": "1111"}, {"name": "이영희", "pin": "2222"}]

    def test_tunnel_email_names_the_person(self):
        server.CFG.update(requireCfAccess=True, cfAccessTeamDomain="myteam", allowHosts=["rdp.example.com"])
        server.SAFE_HOSTS.add("rdp.example.com")
        keys = mock.patch.object(server, "jwks_key", lambda team, kid: (N, E_) if (team, kid) == (TEAM, "k1") else None)
        keys.start()
        self.addCleanup(keys.stop)

        def tok(email):
            return {"Host": "rdp.example.com", "Cf-Ray": "abc", "Cf-Access-Jwt-Assertion": make_jwt(
                {"iss": f"https://{TEAM}", "exp": time.time() + 600, "email": email, "aud": ["A"]})}

        st, me = self.req("GET", "/api/me", headers=tok("KIM@x.com"))
        self.assertEqual((st, me["name"], me["via"], me["locked"]), (200, "김철수", "tunnel", True))
        st, me = self.req("GET", "/api/me", headers=dict(tok("park@x.com"), **who("김철수")))
        self.assertEqual((me["name"], me["locked"]), ("park@x.com", True))      # 고른 이름보다 로그인 이메일
        self.assertEqual(self.req("PUT", "/api/me", {"name": "아무개"}, tok("park@x.com"))[0], 409)
        st, r = self.req("PUT", "/api/patterns/P-W01", pattern("P-W01", "P", "W01", [{"id": "v01"}]),
                         dict(tok("kim@x.com"), **{"X-Create": "1"}))
        self.assertEqual((st, r["createdBy"]), (200, "김철수"))
        # cfAccessEmail 로 거르면 users 의 이메일도 함께 들어온다 (동료를 users 에 넣으면 끝)
        server.CFG["cfAccessEmail"] = "me@x.com"
        self.assertEqual(self.req("GET", "/api/patterns", headers=tok("kim@x.com"))[0], 200)
        self.assertEqual(self.req("GET", "/api/patterns", headers=tok("me@x.com"))[0], 200)
        self.assertEqual(self.req("GET", "/api/patterns", headers=tok("park@x.com"))[0], 403)

    def test_lan_personal_pin(self):
        lan = [mock.patch.object(server, "LAN_MODE", True), mock.patch.object(server, "is_loopback", lambda ip: False),
               mock.patch.object(server, "_LAN_KEY", b"k" * 32),
               mock.patch.object(server.Handler, "_is_local_direct", lambda self: False)]
        for x in lan:
            x.start()
            self.addCleanup(x.stop)
        server._LAN_FAILS.clear()

        def login(pin):
            c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            c.request("POST", "/lan-login", body=urllib.parse.urlencode({"pin": pin, "next": "/"}),
                      headers={"Host": "localhost", "Content-Type": "application/x-www-form-urlencoded"})
            r = c.getresponse()
            r.read()
            c.close()
            return r.status, (r.getheader("Set-Cookie") or "").split(";")[0]

        self.assertEqual(self.req("GET", "/api/patterns")[0], 401)               # 공용 PIN이 없어도 개인 PIN이 있으면 막힌다
        st, kim = login("1111")
        self.assertEqual(st, 303)
        st, me = self.req("GET", "/api/me", headers={"Cookie": kim})
        self.assertEqual((st, me["name"], me["via"], me["locked"]), (200, "김철수", "pin", True))
        self.assertEqual(self.req("PUT", "/api/me", {"name": "아무개"}, {"Cookie": kim})[0], 409)
        server.CFG["lanPin"] = "9999"
        st, shared = login("9999")
        st, me = self.req("GET", "/api/me", headers={"Cookie": shared})
        self.assertEqual((me["name"], me["locked"]), ("", False))                # 공용 PIN = 이름은 직접 고른다
        st, me = self.req("GET", "/api/me", headers={"Cookie": shared + "; " + who("박민수")["Cookie"]})
        self.assertEqual(me["name"], "박민수")
        st, me = self.req("GET", "/api/me", headers={"Cookie": shared + "; " + who("이영희")["Cookie"]})
        self.assertEqual(me["name"], "")                                         # 개인 PIN 쓰는 사람 이름은 못 고른다
        self.assertEqual(self.req("PUT", "/api/me", {"name": "이영희"}, {"Cookie": shared})[0], 403)
        st, lee = login("2222")
        server.CFG["users"][0]["pin"] = "1212"                                   # 김철수 PIN만 바꾸면
        self.assertEqual(self.req("GET", "/api/me", headers={"Cookie": kim})[0], 401)
        self.assertEqual(self.req("GET", "/api/me", headers={"Cookie": lee})[1]["name"], "이영희")

