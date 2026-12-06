"""RDP 시편 아카이브 — 보기 전용 파일 굽기(Bake)

서버가 꺼져 있어도 볼 수 있게, 지금 시편들을 '파일 하나'로 굳힌다.
  · HTML 한 파일: 사진 · 회사 로고까지 안에 넣는다(인터넷·서버 없이 열림). 검색·차종/상태 고르기·배합 펼치기는
    있으면 쓰고(자바스크립트), 없어도 내용은 다 보인다(휴대폰 미리보기·인쇄).
  · PDF: 같은 HTML 을 Chrome(있으면)으로 인쇄해서 만든다.
고칠 수는 없다 — 읽기 전용 사본이다. 굽는 시각을 맨 위에 적는다.

모양은 Juice 시안을 그대로 옮겼다 — 내부용 시안(CSS)이 바탕이고, 고객용은 처음 고객용 시안의 값(CLIENT_CSS)을 덧씌운다.
글꼴은 시스템 글꼴만 쓴다(웹폰트를 넣으면 파일이 너무 커진다).

audience
  internal  내부용: 메모·배합·작업 정보·동판·별점까지
  client    고객용: 미팅 모드처럼 메모·배합·동판을 빼고, 작업 정보·별점도 뺀다 (검색 글자에도 넣지 않는다)

되돌리기: server.py 의 bake 호출(/api/bake · --bake · autoBake)과 이 파일을 지우면 된다.
"""
import json
import re
from html import escape

AUDIENCES = ("internal", "client")


def _s(x) -> str:
    return "" if x is None else str(x).strip()


def _e(x) -> str:
    return escape(_s(x), quote=True)


def _natkey(s):
    return [(0, int(t), "") if t.isdigit() else (1, 0, t.lower()) for t in re.split(r"(\d+)", _s(s)) if t != ""]


def _num(x) -> str:
    try:
        f = float(x)
    except (TypeError, ValueError):
        return _s(x)
    return str(int(f)) if f == int(f) else f"{f:g}"


def _work(doc, v) -> dict:
    """유효 작업 정보 — 컬러별 값(v.work)이 있으면 그것이 이긴다(work.js 와 같은 규칙)."""
    out = dict(doc.get("work") or {})
    for k, val in ((v or {}).get("work") or {}).items():
        if k in ("place", "worker", "machine", "volume") and _s(val):
            out[k] = val
    return out


def _vname(v) -> str:
    return _s(v.get("colorName")) or _s(v.get("colorCode")) or "기본"


# 상태 배지 색 — 승인 쪽은 초록, 샘플은 노랑, 나머지(의뢰·작업중·보류·반려·직접 적은 상태)는 회색
STATUS_PILL = {"승인": "approved", "가승인": "approved", "샘플": "sample"}
FLAG_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 3v18h2v-7h12l-2.5-4.5L19 5H7V3H5z"/></svg>'
CHEVRON_SVG = ('<svg class="select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" '
               'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>')


def _mix_text(m):
    """배합 한 줄 → (머리, 기준인가, 본문, 꼬리) — 이스케이프 전 글자."""
    inks = m.get("inks") if isinstance(m.get("inks"), dict) else {}
    parts = [" · ".join(f"{_s(k)} {_num(g)}" for k, g in inks.items() if _s(g)) or "—"]
    for key, label in (("thinner", "신너"), ("hardener", "경화제"), ("matting", "소광")):
        pct, g = m.get(key + "Pct"), m.get(key + "G")
        prod = _s(m.get(key + "Product"))          # 신나 · 경화제 제품(잉크 마스터 이름) — 있으면 괄호 안에
        if _s(pct) or _s(g) or prod:
            paren = ", ".join(x for x in ((_num(g) + "g") if _s(g) else "", prod) if x)
            parts.append(" ".join(x for x in (label, (_num(pct) + "%") if _s(pct) else "", f"({paren})" if paren else "") if x))
    head = " ".join(x for x in (_s(m.get("layer")), f"배치 {_s(m.get('batch'))}" if _s(m.get("batch")) else "",
                                 f"동판 {_s(m.get('plate'))}" if _s(m.get("plate")) else "") if x)
    tail = " · ".join(_s(x) for x in (m.get("result"), m.get("note"), m.get("date")) if _s(x))
    return head, bool(m.get("isReference") or m.get("is_base")), " · ".join(parts), tail


def _mix_html(m) -> str:
    head, ref, body, tail = _mix_text(m)
    lead = _e(head) + (' <span class="std-badge">기준</span>' if ref else "")
    return f'<li class="recipe-line">{lead + " — " if lead else ""}{_e(body)}{" — " + _e(tail) if tail else ""}</li>'


def _foot_row(items) -> str:
    cells = "".join(f'<span class="foot-item"><span class="foot-label">{_e(k)}</span><span class="foot-value">{_e(val)}</span></span>'
                    for k, val in items)
    return f'<div class="foot-row">{cells}</div>'


def _color_html(doc, v, img, internal) -> str:
    """컬러 카드 하나. 고객용은 별점 · 깃발 · 동판 · 작업 · 배합 · 메모를 넣지 않는다(검색 글자에도)."""
    pid = doc.get("id")
    pic = img(pid, (v.get("images") or [None])[0]) if v.get("images") else ""
    rating = min(int(v.get("rating") or 0), 5) if str(v.get("rating") or "0").isdigit() else 0
    status, date = _s(v.get("status")), _s(v.get("date"))
    code, name = _s(v.get("colorCode")), _s(v.get("colorName"))
    if name == code:
        name = ""
    if not code:
        code, name = name or "기본", ""
    coat = [c for c in (v.get("coating") or []) if isinstance(c, dict) and (_s(c.get("code")) or _s(c.get("maker")))]
    coat_txt = ", ".join(" ".join(x for x in (_s(c.get("code")), _s(c.get("maker"))) if x) for c in coat)
    first = [("상태" if status else "날짜", " · ".join(x for x in (status, date) if x))] if status or date else []
    if coat_txt:
        first.append(("도장", coat_txt))
    rows = [first] if first else []
    hay = [code, name, status, date, coat_txt]
    marks = details = ""
    if internal:
        lp = v.get("layerPlates") if isinstance(v.get("layerPlates"), dict) else {}
        plates = " · ".join(f"{k}={val}" for k, val in lp.items() if _s(val))
        if plates:
            rows.append([("동판", plates)])
            hay.append(plates)
        own = v.get("work") or {}
        if own and any(_s(own.get(k)) for k in ("place", "worker", "machine")):
            w = _work(doc, v)
            wt = " · ".join(_s(w.get(k)) for k in ("place", "worker", "machine") if _s(w.get(k)))
            rows.append([("작업", wt)])
            hay.append(wt)
        if rating:
            empty = f'<span class="star-empty">{"☆" * (5 - rating)}</span>' if rating < 5 else ""
            marks += f'<span class="rating-stars" aria-label="별점 {rating}점">{"★" * rating}{empty}</span>'
        if v.get("flag"):
            marks += f'<span class="flag-mark" title="깃발 표시" aria-label="깃발 표시">{FLAG_SVG}</span>'
        mixes = [m for m in (v.get("mixes") or []) if isinstance(m, dict)]
        note = _s(v.get("note"))
        blocks = []
        if mixes:
            blocks.append('<div class="detail-block"><span class="detail-label">배합</span><ul class="recipe-list">'
                          + "".join(_mix_html(m) for m in mixes) + "</ul></div>")
            hay += [" ".join(x for x in _mix_text(m) if isinstance(x, str)) for m in mixes]
        if note:
            blocks.append('<div class="detail-block"><span class="detail-label">메모</span>'
                          f'<p class="memo-text">{_e(note).replace(chr(10), "<br>")}</p></div>')
            hay.append(note)
        if blocks:
            details = f'<div class="card-details">{"".join(blocks)}</div>'
    pill = f'<span class="status-pill status-{STATUS_PILL.get(status, "test")}">{_e(status)}</span>' if status else ""
    well = (f'<div class="swatch-well"><img class="swatch-photo" src="{pic}" alt="{_e(_vname(v))}"></div>' if pic
            else '<div class="swatch-well swatch-well--empty" role="img" aria-label="사진 없음"><span class="empty-photo-label">사진 없음</span></div>')
    foot = f'<div class="card-foot">{"".join(_foot_row(r) for r in rows)}</div>' if rows else ""
    name_html = f'<span class="color-name">{_e(name)}</span>' if name else ""
    q = " ".join(_s(x) for x in hay if _s(x)).lower()
    return f"""<article class="swatch-card" data-status="{_e(status)}" data-q="{_e(q)}">
      <div class="card-head"><div class="card-head-left">{pill}<span class="color-code">{_e(code)}</span>{marks}</div>{name_html}</div>
      {well}{foot}{details}
    </article>"""


def _pattern_html(doc, img, internal) -> str:
    p = doc.get("pattern") or {}
    lab = doc.get("label") or {}
    work = doc.get("work") or {}
    names = " ".join(x for x in (_s(p.get("name")) if _s(p.get("name")) != _s(p.get("code")) else "", _s(p.get("nameKo"))) if x)
    facts = [("고객", doc.get("client")), ("차종", doc.get("projectName")), ("품목", lab.get("item")), ("구분", lab.get("type"))]
    if internal:
        facts += [("공급사", lab.get("supplier")), ("작업 장소", work.get("place")), ("작업자", work.get("worker")),
                  ("설비", work.get("machine")), ("동판", ", ".join(work.get("plate") or []) if isinstance(work.get("plate"), list) else work.get("plate")),
                  ("엠보", work.get("emboss")), ("패드", work.get("pad")), ("양산", work.get("sop")), ("수량", work.get("volume"))]
    facts = [(k, _s(val)) for k, val in facts if _s(val)]
    tags = ["#" + _s(t) for t in (p.get("tags") or []) if _s(t)]
    variations = [v for v in doc.get("variations") or [] if isinstance(v, dict)]
    title = " ".join(x for x in (_s(doc.get("project")), _s(p.get("code"))) if x) or _s(doc.get("id"))
    hay = [doc.get("project"), doc.get("projectName"), doc.get("client"), p.get("code"), p.get("name"), p.get("nameKo")]
    hay += [val for _k, val in facts] + tags
    meta = "".join(f"<dt>{_e(k)}</dt><dd>{_e(val)}</dd>" for k, val in facts)
    tag_html = "".join(f'<span class="tag-pill">{_e(t)}</span>' for t in tags)
    cards = "".join(_color_html(doc, v, img, internal) for v in variations)
    return f"""<section class="pattern-group" data-project="{_e(doc.get('project'))}" data-q="{_e(' '.join(_s(x) for x in hay if _s(x)).lower())}">
    <div class="pattern-header">
      <div class="pattern-top"><h2 class="pattern-code">{_e(title)}</h2><span class="pattern-count"><span data-group-count>{len(variations)}개</span><span class="count-all">{len(variations)}개</span></span></div>
      {f'<p class="pattern-name">{_e(names)}</p>' if names else ""}{f'<dl class="meta-list">{meta}</dl>' if meta else ""}{f'<div class="tag-row">{tag_html}</div>' if tag_html else ""}
    </div>
    <div class="swatch-list">{cards}</div>
  </section>"""


CSS = """
:root{--bg-paper:#FAFAFA;--bg-surface:#FFFFFF;--ink:#111111;--brand:#EE7606;--brand-text:#B85A00;--brand-tint:#FFF3E6;--muted:#888888;--muted-light:#999999;--line:#E4E4E7;--well-loading:#D8D8D8;--well-empty:#EEEEEE;--status-approved-fg:#3D7A52;--status-approved-bg:#E6F0EA;--status-sample-fg:#8A6D1B;--status-sample-bg:#F3F0E4;--status-test-fg:#6B6B6B;--status-test-bg:#EEEEEE;--star-empty:#D4D4D8;--radius-control:10px;--radius-card:10px;--font-sans:"Apple SD Gothic Neo", "Malgun Gothic", "맑은 고딕", Arial, Helvetica, sans-serif}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
body{background-color:var(--bg-paper);color:var(--ink);font-family:var(--font-sans);font-size:13px;line-height:1.4;min-height:100vh}
.sheet{width:72%;max-width:1200px;margin:0 auto;padding:20px 0 32px}
.header{min-height:88px;display:flex;align-items:center;gap:20px;padding:12px 0;border-bottom:1px solid var(--line)}
.logo-wrap{flex:0 0 auto;display:flex;align-items:center}
.logo-img{display:block;height:44px;width:auto;object-fit:contain}
.title-group{display:flex;flex-direction:column;align-items:flex-start;gap:6px}
.page-title{font-size:26px;line-height:32px;font-weight:400;letter-spacing:-0.02em;color:var(--ink)}
.readonly-badge{display:inline-flex;align-items:center;font-size:11px;line-height:14px;font-weight:600;color:var(--brand-text);background-color:var(--brand-tint);border:1px solid rgba(238, 118, 6, 0.35);border-radius:var(--radius-control);padding:3px 8px}
.caption{margin-top:12px;font-size:12px;line-height:18px;color:var(--muted)}
.filters{margin-top:20px;display:flex;align-items:center;gap:10px;flex-wrap:nowrap}
.search-wrap{flex:1 1 auto;min-width:0;position:relative}
.search-input{width:100%;height:36px;background-color:var(--bg-surface);border:1px solid var(--line);border-radius:var(--radius-control);padding:0 12px;font-family:var(--font-sans);font-size:12px;line-height:16px;color:var(--ink);outline:none;transition:border-color 150ms ease}
.search-input::placeholder{color:var(--muted-light)}
.search-input:focus{border-color:var(--muted)}
.select-wrap{position:relative;flex:0 0 auto}
.select-control{appearance:none;-webkit-appearance:none;height:36px;background-color:var(--bg-surface);border:1px solid var(--line);border-radius:var(--radius-control);padding:0 32px 0 12px;font-family:var(--font-sans);font-size:12px;line-height:16px;color:var(--ink);cursor:pointer;outline:none;transition:border-color 150ms ease}
.select-vehicle{min-width:164px}
.select-status{min-width:120px}
.select-control:focus{border-color:var(--muted)}
.select-chevron{position:absolute;right:11px;top:50%;transform:translateY(-50%);width:12px;height:12px;pointer-events:none;color:var(--ink);transition:transform 150ms ease}
.select-control:focus + .select-chevron{transform:translateY(calc(-50% + 2px))}
.toggle-control{flex:0 0 auto;height:36px;display:inline-flex;align-items:center;gap:7px;padding:0 12px;background-color:var(--bg-surface);border:1px solid var(--line);border-radius:var(--radius-control);font-size:12px;line-height:16px;color:var(--ink);cursor:pointer;user-select:none;white-space:nowrap;transition:border-color 150ms ease, background-color 150ms ease}
.toggle-control:hover{border-color:var(--muted)}
.toggle-control input[type="checkbox"]{width:14px;height:14px;accent-color:var(--brand);cursor:pointer;margin:0}
.result-count{flex:0 0 auto;margin-left:auto;font-size:12px;line-height:16px;color:var(--ink);white-space:nowrap}
.pattern-grid{margin-top:24px;display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:32px 40px;align-items:start}
.pattern-group{display:flex;flex-direction:column}
.pattern-group[hidden]{display:none}
.pattern-header{padding-bottom:14px;position:relative}
.pattern-header::after{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background-color:var(--line);transform-origin:left center}
.pattern-top{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.pattern-code{font-size:24px;line-height:30px;font-weight:400;letter-spacing:-0.02em;color:var(--ink)}
.pattern-count{font-size:12px;line-height:16px;color:var(--muted-light);white-space:nowrap}
.pattern-name{margin-top:4px;font-size:22px;line-height:28px;font-weight:400;color:var(--ink)}
.meta-list{margin-top:12px;display:grid;grid-template-columns:96px minmax(0, 1fr);row-gap:6px;column-gap:12px;font-size:13px;line-height:18px}
.meta-list dt{color:var(--muted-light);font-weight:400}
.meta-list dd{color:var(--ink);font-weight:400}
.tag-row{margin-top:12px;display:flex;flex-wrap:wrap;gap:6px}
.tag-pill{display:inline-block;background-color:var(--bg-surface);border:1px solid var(--line);border-radius:var(--radius-control);padding:2px 8px;font-size:12px;line-height:18px;color:var(--ink)}
.swatch-list{margin-top:16px;display:flex;flex-direction:column;gap:20px}
.swatch-card{background-color:var(--bg-surface);border:1px solid var(--line);border-radius:var(--radius-card);overflow:hidden}
.swatch-card[hidden]{display:none}
.card-head{min-height:46px;padding:8px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid var(--line)}
.card-head-left{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.status-pill{display:inline-flex;align-items:center;border-radius:var(--radius-control);padding:2px 8px;font-size:12px;line-height:18px;font-weight:400;white-space:nowrap}
.status-approved{color:var(--status-approved-fg);background-color:var(--status-approved-bg)}
.status-sample{color:var(--status-sample-fg);background-color:var(--status-sample-bg)}
.status-test{color:var(--status-test-fg);background-color:var(--status-test-bg)}
.color-code{font-size:16px;line-height:22px;font-weight:400;color:var(--ink);white-space:nowrap}
.rating-stars{display:inline-flex;align-items:center;font-size:12px;line-height:1;letter-spacing:0.04em;color:var(--brand);white-space:nowrap}
.rating-stars .star-empty{color:var(--star-empty)}
.flag-mark{display:inline-flex;align-items:center;justify-content:center;color:var(--brand);flex:0 0 auto}
.flag-mark svg{width:14px;height:14px;display:block}
.color-name{font-size:16px;line-height:22px;font-weight:400;color:var(--ink);text-align:right;white-space:nowrap}
.swatch-well{width:100%;aspect-ratio:170 / 70;background-color:var(--well-loading);overflow:hidden;position:relative}
.swatch-well--empty{background-color:var(--well-empty);display:flex;align-items:center;justify-content:center}
.empty-photo-label{font-size:12px;line-height:16px;color:var(--muted-light);letter-spacing:0.02em}
.swatch-photo{display:block;width:100%;height:100%;object-fit:cover;transition:transform 220ms ease}
.swatch-card:hover .swatch-photo{transform:scale(1.03)}
.card-foot{padding:10px 12px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:6px;font-size:13px;line-height:18px}
.foot-row{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:6px 16px}
.foot-item{display:inline-flex;align-items:baseline;gap:6px}
.foot-label{color:var(--muted-light);white-space:nowrap}
.foot-value{color:var(--ink)}
.card-details{padding:10px 12px;border-top:1px solid var(--line);background-color:var(--bg-paper);display:flex;flex-direction:column;gap:10px}
body:not(.show-details) .card-details{display:none}
.detail-block{display:flex;flex-direction:column;gap:4px}
.detail-label{font-size:11px;line-height:14px;font-weight:600;color:var(--muted-light)}
.recipe-list{list-style:none;display:flex;flex-direction:column;gap:4px}
.recipe-line{font-size:12px;line-height:18px;color:var(--ink);word-break:keep-all}
.std-badge{display:inline-block;font-size:11px;line-height:15px;font-weight:600;color:var(--brand-text);background-color:var(--brand-tint);border:1px solid rgba(238, 118, 6, 0.3);border-radius:4px;padding:0 4px;margin:0 2px;vertical-align:baseline}
.memo-text{font-size:12px;line-height:18px;color:var(--ink)}
.empty-state{margin-top:32px;padding:40px 20px;text-align:center;background-color:var(--bg-surface);border:1px solid var(--line);border-radius:var(--radius-card);color:var(--muted);font-size:13px}
.empty-state[hidden]{display:none}
.footer{margin-top:28px;padding-top:16px;border-top:1px solid var(--line);font-size:13px;line-height:18px;color:var(--ink)}
@keyframes fadeUp{
  from{opacity:0;transform:translateY(8px)}
  to{opacity:1;transform:translateY(0)}
}
@keyframes fadeIn{
  from{opacity:0}
  to{opacity:1}
}
@keyframes drawRule{
  from{transform:scaleX(0)}
  to{transform:scaleX(1)}
}
@keyframes uncoverSwatch{
  from{clip-path:inset(0 100% 0 0)}
  to{clip-path:inset(0 0 0 0)}
}
.header{animation:fadeUp 400ms ease-out both}
.caption,.filters{animation:fadeIn 300ms ease-out 150ms both}
.pattern-group{animation:fadeIn 300ms ease-out 250ms both}
.pattern-header::after{animation:drawRule 500ms ease-out 300ms both}
.swatch-photo{animation:uncoverSwatch 700ms cubic-bezier(0.22, 1, 0.36, 1) 420ms both}
.swatch-card:nth-child(2) .swatch-photo{animation-delay:540ms}
.footer{animation:fadeIn 300ms ease-out 500ms both}
@media (min-width: 1600px){
  .sheet{width:80%}
}
@media (max-width: 1080px){
  .filters{flex-wrap:wrap;gap:8px}
  .search-wrap{flex:1 1 100%}
}
@media (max-width: 900px){
  .sheet{width:88%}
  .logo-img{height:36px}
  .page-title{font-size:22px;line-height:28px}
  .pattern-grid{gap:24px}
}
@media (max-width: 640px){
  .sheet{width:92%;padding:16px 0 24px}
  .header{flex-direction:column;align-items:flex-start;gap:10px}
  .logo-img{height:32px}
  .page-title{font-size:20px;line-height:26px}
  .select-vehicle,.select-status{min-width:0;flex:1 1 auto}
  .select-wrap{flex:1 1 calc(50% - 4px)}
  .select-control{width:100%}
  .toggle-control{flex:1 1 auto}
  .result-count{margin-left:auto}
  .pattern-grid{grid-template-columns:1fr;gap:32px}
  .meta-list{grid-template-columns:72px minmax(0, 1fr)}
  .card-head{min-height:42px;padding:8px 10px}
  .color-code,.color-name{font-size:14px;line-height:20px}
  .card-foot{padding:8px 10px;font-size:12px}
  .card-details{padding:8px 10px}
}
@media (prefers-reduced-motion: reduce){
  .header,.caption,.filters,.pattern-group,.pattern-header::after,.swatch-photo,.footer{animation:none}
  .swatch-card:hover .swatch-photo{transform:none}
}
@media print{
  @page{size:A4 portrait;margin:14mm 12mm}
  body{background-color:#FFFFFF;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .sheet{width:100%;max-width:none;padding:0}
  .filters{display:none}
  .pattern-grid{grid-template-columns:repeat(2, minmax(0, 1fr));gap:20px 24px;margin-top:16px}
  .swatch-card{break-inside:avoid;page-break-inside:avoid}
  body:not(.show-details) .card-details,.card-details{display:flex !important}
  .header,.caption,.pattern-group,.pattern-header::after,.swatch-photo,.footer{animation:none !important;clip-path:none !important}
}
/* 실제 데이터 — 긴 컬러 이름은 줄임표로, 인쇄는 고른 조건과 상관없이 전부 */
.color-name{min-width:0;overflow:hidden;text-overflow:ellipsis}
/* 처음 열 때만 펼쳐지는 효과 — 찾기 · 고르기로 다시 보일 때마다 되풀이하지 않는다 */
.settled .pattern-group,.settled .pattern-header::after,.settled .swatch-photo{animation:none}
.count-all{display:none}
@media print{
  .pattern-group[hidden]{display:flex !important}
  .swatch-card[hidden]{display:block !important}
  #none{display:none !important}
  [data-group-count]{display:none}
  .count-all{display:inline}
}
"""

# 고객용 — 처음 고객용 시안의 값(고르기 줄 간격 · 고르기 폭 · 바닥 줄 높이 · 좁은 화면)으로 되돌린다
CLIENT_CSS = """
.filters{gap:12px}
.select-vehicle{min-width:176px}
.select-status{min-width:132px}
.card-foot{min-height:44px;justify-content:center}
@media (max-width: 1080px){
  .filters{flex-wrap:nowrap;gap:12px}
  .search-wrap{flex:1 1 auto}
}
@media (max-width: 900px){
  .filters{flex-wrap:wrap;gap:8px}
  .search-wrap{flex:1 1 100%}
}
@media (max-width: 640px){
  .result-count{width:100%;text-align:right;margin-top:2px}
  .meta-list{grid-template-columns:64px minmax(0, 1fr)}
}
"""

JS = """
(function(){
  var b=document.body, q=document.getElementById('q'), pj=document.getElementById('pj'), st=document.getElementById('st'),
      more=document.getElementById('more'), n=document.getElementById('n'), none=document.getElementById('none');
  var groups=[].slice.call(document.querySelectorAll('.pattern-group'));
  function has(hay,words){ for(var i=0;i<words.length;i++) if(hay.indexOf(words[i])<0) return false; return true; }
  function run(){
    var words=(q.value||'').toLowerCase().split(/\\s+/).filter(Boolean), p=pj.value, s=st?st.value:'', shown=0;
    groups.forEach(function(g){
      var ok=!p||g.getAttribute('data-project')===p, gq=g.getAttribute('data-q')||'', vis=0;
      var cards=[].slice.call(g.querySelectorAll('.swatch-card'));
      cards.forEach(function(c){   // 컬러마다 거른다 — 패턴 글자에 맞으면 그 패턴의 컬러는 다 보인다
        var on=ok&&(!s||c.getAttribute('data-status')===s)&&has(gq+' '+(c.getAttribute('data-q')||''),words);
        c.hidden=!on; if(on) vis++;
      });
      var show=cards.length?vis>0:(ok&&!s&&has(gq,words));
      g.hidden=!show; if(show) shown++;
      var cnt=g.querySelector('[data-group-count]'); if(cnt) cnt.textContent=vis+'개';
    });
    n.textContent=shown+' / '+groups.length+'개 시편';
    if(none) none.hidden=shown>0;
  }
  function details(){ b.classList.toggle('show-details',!!(more&&more.checked)); }
  function pick(){ b.classList.add('settled'); run(); }
  q.addEventListener('input',pick); pj.addEventListener('change',pick); if(st) st.addEventListener('change',pick);
  if(more) more.addEventListener('change',details);
  details(); run();
})();
"""


def build_html(docs, img, *, audience="internal", brand="RDP", company="", baked_at="", scope_note="", logo="") -> str:
    """docs: 시편 문서 목록, img(pid, name) → 'data:image/jpeg;base64,…' 또는 '' (사진이 없거나 못 읽으면).
    logo: 회사 로고 data URI ('' 이면 로고 없이)."""
    if audience not in AUDIENCES:
        raise ValueError("audience 는 internal 또는 client")
    internal = audience == "internal"
    docs = sorted([d for d in docs if isinstance(d, dict)],
                  key=lambda d: (_natkey(d.get("project")), _natkey((d.get("pattern") or {}).get("code"))))
    projects = sorted({_s(d.get("project")) for d in docs if _s(d.get("project"))}, key=_natkey)
    statuses = sorted({_s(v.get("status")) for d in docs for v in d.get("variations") or [] if isinstance(v, dict) and _s(v.get("status"))})
    ncol = sum(len(d.get("variations") or []) for d in docs)
    kind = "내부용" if internal else "고객용"
    title = f"{brand} 시편 아카이브 — {kind} 보기 전용"
    body = "".join(_pattern_html(d, img, internal) for d in docs)
    meta = json.dumps({"bakedAt": baked_at, "audience": audience, "patterns": len(docs), "colors": ncol}, ensure_ascii=False)
    caption = " · ".join(_e(x) for x in (f"{baked_at} 기준 사본", f"시편 {len(docs)}개", f"컬러 {ncol}개", scope_note, company) if _s(x))
    if internal:
        caption += " — 고치려면 아카이브 앱에서"
    logo_html = f'<div class="logo-wrap"><img class="logo-img" src="{_e(logo)}" alt="{_e(company or brand)}"></div>' if logo else ""
    pj_opts = "".join(f'<option value="{_e(x)}">{_e(x)}</option>' for x in projects)
    st_html = ""
    if statuses:
        st_opts = "".join(f'<option value="{_e(x)}">{_e(x)}</option>' for x in statuses)
        st_html = (f'<div class="select-wrap"><select id="st" class="select-control select-status" aria-label="상태 선택">'
                   f'<option value="">모든 상태</option>{st_opts}</select>{CHEVRON_SVG}</div>')
    toggle = '<label class="toggle-control"><input type="checkbox" id="more"><span>배합·메모 펼치기</span></label>' if internal else ""
    hint = "코드 · 이름 · 컬러 · 고객 · 태그 · 상태" + (" · 동판 · 배합" if internal else "")
    empty = ('<div id="none" class="empty-state" hidden>조건에 맞는 시편이 없습니다. 검색어나 필터를 초기화해 주세요.</div>' if docs
             else '<div class="empty-state">시편이 없습니다</div>')
    return f"""<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>{_e(title)}</title>
<style>{CSS}{'' if internal else CLIENT_CSS}</style>
<script type="application/json" id="bake-meta">{meta}</script>
</head><body{' class="show-details"' if internal else ''}>
<div class="sheet">
  <header class="header">
    {logo_html}
    <div class="title-group"><h1 class="page-title">{_e(brand)} 시편 아카이브</h1><span class="readonly-badge">{kind} · 보기 전용</span></div>
  </header>
  <p class="caption">{caption}</p>
  <section class="filters" aria-label="시편 검색 및 필터">
    <div class="search-wrap"><input type="search" id="q" class="search-input" placeholder="{hint}" aria-label="시편 검색"></div>
    <div class="select-wrap"><select id="pj" class="select-control select-vehicle" aria-label="차종 선택"><option value="">모든 차종</option>{pj_opts}</select>{CHEVRON_SVG}</div>
    {st_html}
    {toggle}
    <div id="n" class="result-count" aria-live="polite">{len(docs)} / {len(docs)}개 시편</div>
  </section>
  <main id="patternGrid" class="pattern-grid">{body}</main>
  {empty}
  <footer class="footer">{_e(brand)} 시편 아카이브에서 {_e(baked_at)}에 만든 읽기 전용 사본입니다.</footer>
</div>
<script>{JS}</script>
</body></html>"""
