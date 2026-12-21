#!/bin/bash
# 서버를 로그인 시 자동 실행되게 등록한다 (한 번만).
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PLIST="$HOME/Library/LaunchAgents/com.nifco.rdparchive.plist"
# Pillow가 있는 python3를 찾는다 (애플 실리콘 Homebrew · 인텔 Homebrew · 그 밖의 python3)
PY=""
for c in /opt/homebrew/bin/python3 /usr/local/bin/python3 "$(command -v python3 || true)"; do
  if [ -n "$c" ] && [ -x "$c" ] && "$c" -c "import PIL" 2>/dev/null; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
  echo "Pillow가 설치된 python3를 찾지 못했습니다:  python3 -m pip install --user pillow"
  exit 1
fi
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
sed -e "s|__APP__|$DIR|g" -e "s|__LOG__|$HOME/Library/Logs/rdp-archive.log|g" \
    -e "s|__PY__|$PY|g" -e "s|__PYDIR__|$(dirname "$PY")|g" \
  "$DIR/launchd/com.nifco.rdparchive.plist" > "$PLIST"
# Aside 등 앱을 거쳐 만든 파일에는 com.apple.quarantine 이 붙는다 — 그대로는 launchctl bootstrap 이
# "Bootstrap failed: 5: Input/output error" 로 거절한다. 붙어 있으면 뗀다.
xattr -d com.apple.quarantine "$PLIST" 2>/dev/null || true
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
# bootout 은 즉시 반환하지만 launchd 정리는 1~2초 걸린다 — 그 사이 bootstrap 하면 5(EIO)가 난다.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  launchctl print "gui/$(id -u)/com.nifco.rdparchive" >/dev/null 2>&1 || break
  sleep 0.3
done
launchctl enable "gui/$(id -u)/com.nifco.rdparchive" 2>/dev/null || true
if BOOT_OUT=$(launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>&1); then
  :
else
  # macOS 26+ launchctl bootstrap 회귀: 잡이 어느 도메인에도 없는데 EIO(5) 로 거절된다.
  # legacy `launchctl load -w` 는 같은 plist 를 gui/<uid> 에 올린다 (hermes-agent#95758).
  echo "$BOOT_OUT" >&2
  echo "launchctl bootstrap 실패 → launchctl load -w 로 재시도" >&2
  launchctl load -w "$PLIST"
fi
# legacy load 는 실패해도 exit 0 인 경우가 있다 → 실제 등록 여부로 확인한다.
if launchctl print "gui/$(id -u)/com.nifco.rdparchive" >/dev/null 2>&1; then
  echo "등록 완료 (python: $PY). 로그: $HOME/Library/Logs/rdp-archive.log"
  echo "해제하려면: launchctl bootout gui/$(id -u) $PLIST && rm $PLIST"
else
  echo "등록 실패: launchd 에 com.nifco.rdparchive 가 없습니다." >&2
  exit 1
fi
