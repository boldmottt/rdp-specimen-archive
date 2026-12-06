/* RDP 시편 아카이브 — 아이콘 · 그래픽 소스 (Juice 시안 '아이콘 · 그래픽 소스'에서 그대로 옮김)
 *
 * 아이콘: 24px 격자 · 선 1.75 · 둥근 끝 · 색은 currentColor — 크기는 CSS(.ico)가 정한다.
 * 빈 화면 그림(ART): 64×56 선 그림, 주황 선 하나로 포인트 · 사진 없음: 170:70 자리를 채운다.
 * 장식용이라 모두 aria-hidden — 뜻은 옆 글자가 전한다.
 */
const svg = (cls, vb, sw, body) =>
  `<svg class="${cls}" viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
const ico = (body) => svg("ico", "0 0 24 24", "1.75", body);

/** 메뉴 · 버튼 아이콘 */
export const ICON = {
  archive: ico("<rect x=\"3\" y=\"4\" width=\"18\" height=\"4\" rx=\"1.5\"/><path d=\"M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8\"/><path d=\"M10 12h4\"/>"),   // 시편 아카이브
  worklog: ico("<rect x=\"5\" y=\"3\" width=\"14\" height=\"18\" rx=\"2\"/><path d=\"M9 7h6\"/><path d=\"M9 11h6\"/><path d=\"M9 15h4\"/>"),   // 작업일지
  lab: ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><circle cx=\"9.5\" cy=\"9.5\" r=\"1.25\"/><circle cx=\"14.5\" cy=\"9.5\" r=\"1.25\"/><circle cx=\"9\" cy=\"14\" r=\"1.25\"/><path d=\"M15.5 14.5a2 2 0 1 1-2.5 2.5\"/>"),   // 컬러연구소
  newSpec: ico("<rect x=\"4\" y=\"4\" width=\"16\" height=\"16\" rx=\"3\"/><path d=\"M12 8v8\"/><path d=\"M8 12h8\"/>"),   // 새 시편
  proposal: ico("<path d=\"M6 3h9l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z\"/><path d=\"M15 3v4h4\"/><path d=\"M9 12h6\"/><path d=\"M9 16h4\"/>"),   // 제안서
  person: ico("<circle cx=\"12\" cy=\"8\" r=\"3.5\"/><path d=\"M5 20a7 7 0 0 1 14 0\"/>"),   // 나(사람)
  csvOut: ico("<path d=\"M12 3v12\"/><path d=\"M8 7l4-4 4 4\"/><path d=\"M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4\"/>"),   // CSV로 내보내기
  csvIn: ico("<path d=\"M12 3v12\"/><path d=\"M8 11l4 4 4-4\"/><path d=\"M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4\"/>"),   // CSV 가져오기
  sync: ico("<path d=\"M20 11a8 8 0 0 0-14.5-4.5L3 9\"/><path d=\"M3 4v5h5\"/><path d=\"M4 13a8 8 0 0 0 14.5 4.5L21 15\"/><path d=\"M21 20v-5h-5\"/>"),   // DB 동기화
  exclude: ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M8 12h8\"/>"),   // 결과 빼기
  board: ico("<rect x=\"3\" y=\"4\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"14\" y=\"4\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/>"),   // 컬러 보드
  fromWorklog: ico("<path d=\"M5 4h10a2 2 0 0 1 2 2v5\"/><path d=\"M5 4v16a2 2 0 0 0 2 2h4\"/><path d=\"M9 8h4\"/><path d=\"M9 12h3\"/><path d=\"M17 15v6\"/><path d=\"M14 18h6\"/>"),   // 작업일지에서 새 시편
  report: ico("<path d=\"M4 19h16\"/><rect x=\"6\" y=\"11\" width=\"3\" height=\"5\" rx=\"0.5\"/><rect x=\"10.5\" y=\"7\" width=\"3\" height=\"9\" rx=\"0.5\"/><rect x=\"15\" y=\"4\" width=\"3\" height=\"12\" rx=\"0.5\"/>"),   // 개발 실적 보고서
  tidy: ico("<path d=\"M14.7 6.3a4 4 0 0 0-5.4 5.4l-5.6 5.6a1.5 1.5 0 0 0 2.1 2.1l5.6-5.6a4 4 0 0 0 5.4-5.4l-2.2 2.2-2.1-2.1 2.2-2.2z\"/>"),   // 정리 도구
  bake: ico("<path d=\"M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6z\"/><circle cx=\"12\" cy=\"12\" r=\"2.75\"/>"),   // 보기 전용 파일
  plates: ico("<rect x=\"4\" y=\"4\" width=\"16\" height=\"16\" rx=\"2\"/><path d=\"M4 10h16\"/><path d=\"M10 4v16\"/>"),   // 동판 대장
  compare: ico("<rect x=\"3\" y=\"5\" width=\"7\" height=\"14\" rx=\"1.5\"/><rect x=\"14\" y=\"5\" width=\"7\" height=\"14\" rx=\"1.5\"/><path d=\"M12 3v18\"/>"),   // 나란히 비교
  activity: ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3.5 2\"/>"),   // 최근 활동
  help: ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M9.5 9.5a2.5 2.5 0 0 1 4.7 1.2c0 1.6-2.2 2-2.2 3.3\"/><path d=\"M12 17h.01\"/>"),   // 검색 문법
  proposals: ico("<path d=\"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z\"/><path d=\"M9 13h6\"/>"),   // 제안서 보관함
  search: ico("<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"M21 21l-4.35-4.35\"/>"),   // 찾기
  back: ico("<path d=\"M19 12H5\"/><path d=\"M12 19l-7-7 7-7\"/>"),   // 뒤로
  close: ico("<path d=\"M18 6L6 18\"/><path d=\"M6 6l12 12\"/>"),   // 닫기
  more: ico("<circle cx=\"5\" cy=\"12\" r=\"1.25\"/><circle cx=\"12\" cy=\"12\" r=\"1.25\"/><circle cx=\"19\" cy=\"12\" r=\"1.25\"/>"),   // 더보기
  filter: ico("<path d=\"M4 5h16l-6 7v6l-4 2v-8L4 5z\"/>"),   // 필터
};

/** 시편 상태 아이콘 — 의뢰 · 작업중 · 샘플 · 가승인 · 승인 · 보류 · 반려 */
export const STATUS_ICON = {
  "의뢰": ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 8v4\"/><path d=\"M12 16h.01\"/>"),
  "작업중": ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>"),
  "샘플": ico("<path d=\"M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z\"/><path d=\"M12 12l8-4.5\"/><path d=\"M12 12v9\"/><path d=\"M12 12L4 7.5\"/>"),
  "가승인": ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M8.5 12.5l2.5 2.5 4.5-5\"/>"),
  "승인": ico("<path d=\"M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z\"/><path d=\"M9 12l2 2 4-4\"/>"),
  "보류": ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M10 9v6\"/><path d=\"M14 9v6\"/>"),
  "반려": ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M15 9l-6 6\"/><path d=\"M9 9l6 6\"/>"),
};

/** 상태 → 배지 색 이름 (CSS .st-*) — 시안의 상태 배지 7종 */
export const STATUS_KEY = { 의뢰: "request", 작업중: "working", 샘플: "sample", 가승인: "pre", 승인: "approve", 보류: "hold", 반려: "reject" };
/** 상태 이름 → 배지(아이콘 + 글자). 기본 7종이 아니면(직접 만든 상태 · 상태 없음) 글자만. labelHTML 은 이스케이프된 것 */
export const statusChipHTML = (name, labelHTML) =>
  STATUS_ICON[name] ? `<span class="st-chip st-${STATUS_KEY[name]}">${STATUS_ICON[name]}${labelHTML}</span>` : labelHTML;

/** 최근 활동 종류 아이콘 — ACT_LABEL 과 같은 키 */
export const ACT_ICON = {
  create: ico("<rect x=\"4\" y=\"4\" width=\"16\" height=\"16\" rx=\"3\"/><path d=\"M12 8v8\"/><path d=\"M8 12h8\"/>"),   // 새 시편
  edit: ico("<path d=\"M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z\"/><path d=\"M13.5 7.5l3 3\"/>"),   // 고침
  rename: ico("<path d=\"M4 9h16\"/><path d=\"M4 15h16\"/><path d=\"M10 4L8 20\"/><path d=\"M16 4l-2 16\"/>"),   // ID 바꿈
  delete: ico("<path d=\"M4 7h16\"/><path d=\"M9 7V4h6v3\"/><path d=\"M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13\"/><path d=\"M10 11v6\"/><path d=\"M14 11v6\"/>"),   // 지움
  confirm: ico("<path d=\"M6 3h9l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z\"/><path d=\"M9 13l2 2 4-4\"/>"),   // 제안서 확정
  push: ico("<ellipse cx=\"12\" cy=\"6\" rx=\"7\" ry=\"3\"/><path d=\"M5 6v6c0 1.66 3.13 3 7 3\"/><path d=\"M19 6v5\"/><path d=\"M15 17h6\"/><path d=\"M18 14l3 3-3 3\"/>"),   // DB로 보냄
  "rename-db": ico("<ellipse cx=\"12\" cy=\"6\" rx=\"7\" ry=\"3\"/><path d=\"M5 6v6c0 1.66 3.13 3 7 3\"/><path d=\"M19 6v4\"/><path d=\"M15 15l-2 2 2 2\"/><path d=\"M19 15l2 2-2 2\"/>"),   // DB 코드 바꿈
  lab: ico("<circle cx=\"12\" cy=\"12\" r=\"9\"/><circle cx=\"9.5\" cy=\"9.5\" r=\"1.25\"/><circle cx=\"14.5\" cy=\"9.5\" r=\"1.25\"/><circle cx=\"9\" cy=\"14\" r=\"1.25\"/><path d=\"M15.5 14.5a2 2 0 1 1-2.5 2.5\"/>"),   // 컬러연구소
};

/** 빈 화면 그림 */
export const ART = {
  cartEmpty: svg("art", "0 0 64 56", "1.75", "<rect x=\"10\" y=\"14\" width=\"44\" height=\"32\" rx=\"4\"/><path d=\"M10 22h14l3 4h10l3-4h14\"/><path d=\"M26 35h12\" stroke=\"#EE7606\"/>"),   // 담긴 시편이 없습니다
  archiveEmpty: svg("art", "0 0 64 56", "1.75", "<path d=\"M18 10h20l10 10v26a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2V12a2 2 0 0 1 2-2z\"/><path d=\"M38 10v10h10\"/><path d=\"M24 28h16\"/><path d=\"M24 35h10\"/><circle cx=\"44\" cy=\"40\" r=\"7\" fill=\"#FFFFFF\" stroke=\"#EE7606\"/><path d=\"M41.5 40l1.7 1.7 3.3-3.4\" stroke=\"#EE7606\"/>"),   // 아직 확정한 제안서가 없습니다
  compareEmpty: svg("art", "0 0 64 56", "1.75", "<rect x=\"10\" y=\"12\" width=\"18\" height=\"32\" rx=\"3\"/><rect x=\"36\" y=\"12\" width=\"18\" height=\"32\" rx=\"3\"/><path d=\"M32 8v40\" stroke-dasharray=\"3 3\"/><circle cx=\"19\" cy=\"24\" r=\"3\" stroke=\"#EE7606\"/><circle cx=\"45\" cy=\"24\" r=\"3\"/>"),   // 비교할 컬러가 없습니다
  platesEmpty: svg("art", "0 0 64 56", "1.75", "<rect x=\"12\" y=\"12\" width=\"32\" height=\"32\" rx=\"3\"/><path d=\"M12 22h32\"/><path d=\"M24 12v32\"/><circle cx=\"44\" cy=\"38\" r=\"8\" fill=\"#FFFFFF\"/><path d=\"M50 44l5 5\"/><path d=\"M41.5 35.5l5 5\" stroke=\"#EE7606\"/><path d=\"M46.5 35.5l-5 5\" stroke=\"#EE7606\"/>"),   // 조건에 맞는 동판이 없습니다
  activityEmpty: svg("art", "0 0 64 56", "1.75", "<circle cx=\"32\" cy=\"28\" r=\"16\"/><path d=\"M32 19v9l6 3.5\" stroke=\"#EE7606\"/><path d=\"M14 14l4 4\"/><path d=\"M50 14l-4 4\"/>"),   // 아직 기록된 활동이 없어요
  offline: svg("art", "0 0 64 56", "1.75", "<rect x=\"14\" y=\"11\" width=\"36\" height=\"12\" rx=\"3\"/><rect x=\"14\" y=\"29\" width=\"36\" height=\"12\" rx=\"3\"/><circle cx=\"21\" cy=\"17\" r=\"1.25\"/><circle cx=\"21\" cy=\"35\" r=\"1.25\"/><path d=\"M12 46L52 10\" stroke=\"#EE7606\"/>"),   // 서버에 연결할 수 없습니다
  noPhoto: svg("art art-photo", "0 0 170 70", "1.5", "<rect x=\"65\" y=\"17\" width=\"40\" height=\"28\" rx=\"3\"/><circle cx=\"75\" cy=\"26\" r=\"2.5\"/><path d=\"M67 42l10-9 7 6 6-5 13 8\"/><path d=\"M62 48l46-30\" stroke=\"#EE7606\"/>"),   // 사진 없음 (170:70)
};

/** 사진이 없는 자리 (170:70) — 그림 + 읽어 주는 이름 */
export const noPhotoHTML = (cls = "") => `<div class="no-photo${cls ? " " + cls : ""}" role="img" aria-label="사진 없음">${ART.noPhoto}</div>`;
