"""합성 측정값 — 데모와 테스트용 (실제 측정값이 아니다).

'진짜' 잉크 흡수·산란값(채널별)을 정해 두고, 측색기가 줬을 LAB를 같은 물리로 만들어 낸다.
엔진이 이 LAB만 보고 진짜값을 되찾는지(예측·추천·보정·동판 계수)를 확인하는 데 쓴다.
"""
from . import colormath as cm
from . import km

# 3채널 진짜값: 잉크 1 단위의 (k, s) — 라이브러리 기본 기저(XYZ: X/Xn, Y/Yn, Z/Zn) 채널 순서
TRUTH = {
    "WH": {"k": [0.02, 0.02, 0.03], "s": [2.2, 2.2, 2.1]},
    "BK": {"k": [3.2, 3.2, 3.0], "s": [0.25, 0.25, 0.25]},
    "YE": {"k": [0.05, 0.25, 3.0], "s": [0.6, 0.6, 0.5]},
    "RD": {"k": [0.08, 2.6, 1.8], "s": [0.5, 0.4, 0.4]},
    "BL": {"k": [2.4, 0.9, 0.12], "s": [0.35, 0.4, 0.5]},
    "MT": {"k": [0.01, 0.01, 0.012], "s": [0.08, 0.08, 0.08]},
}
CLEAR = ("CL",)
# 은폐 도막만 잰 잉크 (100% 얇게 찍은 값이 없음 — 실제 현장처럼). 산란은 채널 간 같게 둔다.
SOLID_ONLY = {"Y2": {"k": [0.04, 0.3, 4.0], "s": [0.5, 0.5, 0.5]}}
WHITE_CARD = (94.0, -0.5, 2.0)
BLACK_CARD = (27.0, 0.0, -0.5)
SUBSTRATES = [
    {"code": "C 1000", "maker": "샘플도장 A", "surface": "경면", "desc": "다크그레이 메탈", "lab": (38.0, -0.6, -2.5)},
    {"code": "D 2000", "maker": "샘플도장 A", "surface": "경면", "desc": "실버 메탈", "lab": (72.0, -0.8, 1.5)},
    {"code": "D 2000", "maker": "샘플도장 A", "surface": "패브릭엠보", "desc": "실버 메탈", "lab": (69.5, -0.7, 1.8)},
    {"code": "BK-1", "maker": "샘플도장 B", "surface": "경면", "desc": "매트 블랙", "lab": (24.0, 0.2, -0.4)},
]


BASIS = "xyz"
# 데모 화면용 업체(잉크 회사) — 지어낸 이름. 아카이브 배합 탭이 잉크 태그를 이 이름으로 묶는다
DEMO_VENDORS = {"WH": "데모잉크 A", "BK": "데모잉크 A", "YE": "데모잉크 A", "RD": "데모잉크 A", "MT": "데모잉크 A",
                "CL": "데모잉크 A", "BL": "데모잉크 B", "Y2": "데모잉크 B"}
# 업체별 신나 · 경화제 — 마스터에 등록해도 늘 투명(색값 없음)
# (업체마다 쓰는 제품이 달라서 배합 줄마다 고른다 — 아카이브 배합 탭 신나 · 경화 칸 아래)
DEMO_ADDITIVES = [{"name": "데모신나 T-1", "vendor": "데모잉크 A", "kind": "신나", "note": "합성 — 지어낸 제품"},
                  {"name": "데모경화제 H-1", "vendor": "데모잉크 A", "kind": "경화제", "note": "합성 — 지어낸 제품"},
                  {"name": "데모신나 T-2", "vendor": "데모잉크 B", "kind": "신나", "note": "합성 — 지어낸 제품"},
                  {"name": "데모경화제 H-2", "vendor": "데모잉크 B", "kind": "경화제", "note": "합성 — 지어낸 제품"}]


def _rgb(lab):
    """LAB → 3채널 반사율 (라이브러리 기본 기저)."""
    return [km.clamp(x) for x in cm.lab_to_tri(lab, BASIS)]


def _lab(t):
    return [round(x, 3) for x in cm.tri_to_lab(t, BASIS)]


def print_on(bg_lab, k, s, mode="sci", thick=1.0):
    """진짜값 막(k·s·두께)을 bg 위에 찍었을 때 측색기가 줄 LAB."""
    bg = [km.to_internal(r, mode) for r in _rgb(bg_lab)]
    r = [km.to_measured(km.layer(bg[i], k[i] * thick, s[i] * thick), mode) for i in range(3)]
    return _lab(r)


def true_film(recipe, thick=1.0, cal=(20.0, 30.0)):
    """진짜값으로 배합의 막 (k·s, 채널별) — model.recipe_film과 같은 규칙."""
    from .model import normalize_recipe, film_thickness
    r = normalize_recipe(recipe)
    ink = sum(r["inks"].values())
    solids = ink + r["hardener"] + r["matting"]
    rel = film_thickness(solids / ink, r["thinner"] / ink) * thick
    k, s = [0.0] * 3, [0.0] * 3
    for n, g in r["inks"].items():
        if n in CLEAR:
            continue
        for i in range(3):
            k[i] += g / solids * TRUTH[n]["k"][i] * rel
            s[i] += g / solids * TRUTH[n]["s"][i] * rel
    return k, s


def true_color(substrate_lab, recipe, mode="sci", thick=1.0, under=None):
    bg = [km.to_internal(r, mode) for r in _rgb(substrate_lab)]
    if under:
        k, s = true_film(under, thick)
        bg = [km.layer(bg[i], k[i], s[i]) for i in range(3)]
    k, s = true_film(recipe, thick)
    return cm.tri_to_lab([km.to_measured(km.layer(bg[i], k[i], s[i]), mode) for i in range(3)], BASIS)


def true_tone(substrate_lab, recipe, tone, mode="sci", thick=1.0, gamma=1.0, under=None):
    """망점 비율 tone(설계, 0~1)로 찍은 네모 패치를 잰 값 (퍼짐 γ, Yule–Nielsen n=1)."""
    bg = [km.to_internal(r, mode) for r in _rgb(substrate_lab)]
    if under:
        k, s = true_film(under, thick)
        bg = [km.layer(bg[i], k[i], s[i]) for i in range(3)]
    k, s = true_film(recipe, thick)
    solid = [km.to_measured(km.layer(bg[i], k[i], s[i]), mode) for i in range(3)]
    c = km.effective_tone(tone, gamma)
    mix = [(1 - c) * km.to_measured(bg[i], mode) + c * solid[i] for i in range(3)]
    return cm.tri_to_lab(mix, BASIS)


def solid_lab(name, mode="sci"):
    """잉크를 꾸덕하게 발라 바탕이 안 비칠 때 (R∞)."""
    v = TRUTH.get(name) or SOLID_ONLY[name]
    return _lab([km.to_measured(km.r_inf(v["k"][i], v["s"][i]), mode) for i in range(3)])


# 데모 동판의 '진짜' 값 (데모 화면에서 막두께 맞추기로 되찾아 보는 용도)
DEMO_PLATE = {"lot": "DEMO_001", "thick": 1.15, "gamma": 1.6}


# 은폐 도막만 있는 Y2를 DEMO_002 동판으로 찍은 망점 패치 — 80% 근처에서 급하게 메워지는 망점 곡선
DEMO_PROFILE = {"lot": "DEMO_002", "ink": "Y2", "thick": 1.0,
                "curve": [[0.2, 0.25], [0.4, 0.48], [0.6, 0.70], [0.7, 0.84], [0.8, 0.98], [0.95, 0.997]]}


def curve_at(curve, c):
    pts = [(0.0, 0.0)] + [tuple(x) for x in curve] + [(1.0, 1.0)]
    for (d0, e0), (d1, e1) in zip(pts, pts[1:]):
        if d0 <= c <= d1:
            return e0 + (e1 - e0) * (c - d0) / (d1 - d0)
    return c


def patch_lab(substrate_lab, k1, s1, recipe, cov, mode="sci", thick=1.0):
    """잉크 1단위 (k1, s1)로 만든 막을 실효 덮임 cov로 찍은 패치 (Yule–Nielsen n=1)."""
    from .model import normalize_recipe, film_thickness
    r = normalize_recipe(recipe)
    ink = sum(r["inks"].values())
    solids = ink + r["hardener"] + r["matting"]
    rel = film_thickness(solids / ink, r["thinner"] / ink) * thick
    w = ink / solids
    bg = [km.to_internal(x, mode) for x in _rgb(substrate_lab)]
    f = [km.to_measured(km.layer(bg[i], k1[i] * w * rel, s1[i] * w * rel), mode) for i in range(3)]
    return cm.tri_to_lab([(1 - cov) * km.to_measured(bg[i], mode) + cov * f[i] for i in range(3)], BASIS)


def profile_transfers(tones=(95, 80, 60, 40)):
    """DEMO_002: Y2 단독, 흰 카드, 신나 30 · 경화제 20."""
    v = SOLID_ONLY[DEMO_PROFILE["ink"]]
    out = []
    for tone in tones:
        rec = {"inks": {"Y2": 60}, "hardener": {"g": 12}, "thinner": {"g": 18}}
        cov = curve_at(DEMO_PROFILE["curve"], tone / 100)
        meas = {m: [round(x, 2) for x in patch_lab(_lab_mode(WHITE_CARD, m), v["k"], v["s"], rec, cov, m,
                                                   DEMO_PROFILE["thick"])] for m in ("sci", "sce")}
        out.append({"date": "2026-01-14", "plate": DEMO_PROFILE["lot"], "substrate": "흰 카드",
                    "layer1": {"inks": {"Y2": 60}, "tone": tone}, "thinner_pct": 30, "hardener_pct": 20, "matting_pct": 0,
                    "measured": meas, "note": "합성 — 은폐 도막만 있는 잉크"})
    return out


def transfers():
    """DEMO_001 동판으로 망점 100·70·40% 네모 패치를 찍어 잰 합성 전사 시료."""
    out = []
    jobs = [("흰 카드", WHITE_CARD, {"WH": 20, "YE": 6, "RD": 3}), ("C 1000", SUBSTRATES[0]["lab"], {"BL": 8, "WH": 20}),
            ("흰 카드", WHITE_CARD, {"BK": 4, "MT": 30})]
    for sub, lab, inks in jobs:
        for tone in (100, 70, 40):
            rec = {"inks": inks, "hardener": {"g": sum(inks.values()) * 0.2}, "thinner": {"g": sum(inks.values()) * 0.3}}
            meas = {m: [round(x, 2) for x in true_tone(_lab_mode(lab, m), rec, tone / 100, m,
                                                       DEMO_PLATE["thick"], DEMO_PLATE["gamma"])] for m in ("sci", "sce")}
            out.append({"date": "2026-01-12", "plate": DEMO_PLATE["lot"], "substrate": sub,
                        "layer1": {"inks": inks, "tone": tone}, "thinner_pct": 30, "hardener_pct": 20, "matting_pct": 0,
                        "measured": meas, "note": "합성"})
    return out


def library(cal_thick=1.0):
    """진짜값으로 만든 '측정' 라이브러리 (흰·검정 카드에 잉크+경화제 20%·신나 30%로 찍은 값)."""
    h, t = 0.20, 0.30
    from .model import film_thickness
    rel = (1.0 / (1.0 + h)) * film_thickness(1.0 + h, t) * cal_thick
    inks = []
    for name, v in TRUTH.items():
        k = [x * rel for x in v["k"]]
        s = [x * rel for x in v["s"]]
        cal = {"hardener_pct": 20, "thinner_pct": 30, "method": "합성", "measured_on": "2026-01-01"}
        for mode in ("sci", "sce"):
            cal.setdefault("white_bg", {})[mode] = list(WHITE_CARD) if mode == "sci" else _lab(
                [km.to_measured(km.to_internal(r, "sci"), "sce") for r in _rgb(WHITE_CARD)])
            cal.setdefault("black_bg", {})[mode] = list(BLACK_CARD) if mode == "sci" else _lab(
                [km.to_measured(km.to_internal(r, "sci"), "sce") for r in _rgb(BLACK_CARD)])
        for mode in ("sci", "sce"):
            cal.setdefault("on_white", {})[mode] = print_on(_lab_mode(WHITE_CARD, mode), k, s, mode)
            cal.setdefault("on_black", {})[mode] = print_on(_lab_mode(BLACK_CARD, mode), k, s, mode)
        cal["solid"] = {m: solid_lab(name, m) for m in ("sci", "sce")}
        inks.append({"name": name, "note": "합성 데모 잉크", "cal": cal})
    for name in SOLID_ONLY:
        inks.append({"name": name, "note": "합성 — 은폐 도막만 있음 (보정 프로필로 계산)",
                     "cal": {"hardener_pct": 20, "thinner_pct": 30, "method": "합성", "measured_on": "2026-01-01",
                             "solid": {m: solid_lab(name, m) for m in ("sci", "sce")}}})
    inks += [{"name": n, "clear": True, "note": "투명 (색 없음)"} for n in CLEAR]
    subs = []
    for sb in SUBSTRATES:
        d = {k: v for k, v in sb.items() if k != "lab"}
        d.update({"painted": "2026-01-08", "measured_on": "2026-01-10",
                  "sci": list(sb["lab"]), "sce": _lab_mode(sb["lab"], "sce")})
        subs.append(d)
    return {"schema": "colorlab/v1", "inks": inks, "substrates": subs,
            "plates": [{"lot": "DEMO_001", "lpi": 150, "depth_um": 20, "coverage": {"1도": 1.0, "2도": 0.6},
                        "note": "합성 — 전사 시료로 막두께 맞추기를 해 보세요"},
                       {"lot": "DEMO_002", "lpi": 150, "depth_um": 25, "coverage": {"1도": 0.8},
                        "note": "합성 — Y2(은폐 도막만) 망점 패치로 보정 프로필을 계산해 보세요"}],
            "transfers": transfers() + profile_transfers(),
            "settings": {"yn": 1.0, "cards": {"white": {m: _lab_mode(WHITE_CARD, m) for m in ("sci", "sce")},
                                              "black": {m: _lab_mode(BLACK_CARD, m) for m in ("sci", "sce")}}}}


# 데모 별색 — 여러 잉크를 미리 섞어 만든 잉크(지어낸 이름 · 비율). (이름, 재료 비율, 섞은 별색을 잰 SCI — 지어낸 값)
DEMO_SPOTS = [("DEMO-S1(8:2)", {"CL": 80, "YE": 20}, None), ("DEMO-S2(동량)", {"WH": 50, "RD": 50}, [62.4, 41.8, 8.6])]


def demo_library():
    """데모 모드 라이브러리 — 합성 라이브러리 + 지어낸 업체 이름 · 업체별 신나 · 경화제 (잉크 마스터 화면을 보여 주려고)
    + 지어낸 별색 둘 (별색 마스터 화면을 보여 주려고)."""
    doc = library()
    for ink in doc["inks"]:
        if ink["name"] in DEMO_VENDORS:
            ink["vendor"] = DEMO_VENDORS[ink["name"]]
    doc["inks"] += [dict(x) for x in DEMO_ADDITIVES]
    doc["spots"] = [dict({"name": name, "components": [{"ink": i, "parts": p} for i, p in parts.items()],
                          "note": "합성 — 지어낸 별색" + (" · 지어낸 측정색" if sci else "")},
                         **({"color": {"sci": list(sci)}} if sci else {}))
                    for name, parts, sci in DEMO_SPOTS]
    return doc


def _lab_mode(sci_lab, mode):
    """SCI로 정한 바탕의 SCE 값 (정반사 4%를 뺀 값)."""
    if mode == "sci":
        return list(sci_lab)
    return _lab([km.to_measured(km.to_internal(r, "sci"), "sce") for r in _rgb(sci_lab)])
