#!/usr/bin/env bash
# Debug build + fresh emulator only; never signs into external sites or uses student data.
set -euo pipefail
APK="$1"
OUT="$2"
PKG=ru.student.safuhub
ACT="$PKG/.MainActivity"
mkdir -p "$OUT"

finish() {
  local result=$?
  trap - EXIT
  set +e
  adb logcat -d -b crash > "$OUT/crash.log"
  adb logcat -d -b events > "$OUT/events.log"
  adb shell dumpsys window > "$OUT/windows.txt"
  if grep -Fq "$PKG" "$OUT/crash.log" || grep 'am_anr' "$OUT/events.log" | grep -Fq "$PKG"; then
    echo "The app recorded a crash or ANR"; result=1
  fi
  exit "$result"
}
trap finish EXIT
adb logcat -c
adb install -g "$APK"
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 0

start() {
  local label="$1"
  adb shell am start -W -n "$ACT" | tee "$OUT/start-$label.txt"
  grep -q 'Status: ok' "$OUT/start-$label.txt"
  adb shell pidof "$PKG"
}

window() {
  local name="$1" needle="$2" match="" attempt
  for attempt in 1 2 3 4; do
    if timeout 20s adb shell uiautomator dump /sdcard/arktika-qa.xml >/dev/null &&
       adb shell cat /sdcard/arktika-qa.xml > "$OUT/ui-$name.xml" &&
       grep -Fq "$needle" "$OUT/ui-$name.xml"; then
      match=1; break
    fi
    sleep 2
  done
  if [[ -z "$match" ]]; then
    echo "::error::Missing expected UI on $name: $needle"
    adb exec-out screencap -p > "$OUT/missing-$name.png" || true
    return 1
  fi
  echo "Verified $name: $needle"
}

for run in 1 2 3; do
  adb shell pm clear "$PKG"
  start "fresh-$run"
  window "fresh-$run" "Начать"
  adb exec-out screencap -p > "$OUT/onboarding-$run.png"
done
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS

# Seed a purely synthetic cached timetable in the application's own debug storage.
adb shell am force-stop "$PKG"
adb shell svc wifi disable
adb shell svc data disable
NOW="$(adb shell date +%s | tr -d '\r')"
python3 - "$NOW" > "$OUT/fixture.json" <<'PY'
import base64, json, sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
t = datetime.fromtimestamp(int(sys.argv[1]), ZoneInfo("Europe/Moscow"))
events = []
for i in range(-1, 3):
    start = (t + timedelta(days=i)).replace(hour=9, minute=0, second=0, microsecond=0)
    apple = start.timestamp() - 978307200
    events.append(dict(start=apple, end=apple + 5400, subject="Контрольный предмет QA",
                       kind="Лекция", room="101", teacher="Тестовый преподаватель"))
data = dict(source=1, ruzGroupNumber="ТЕСТ-01", ruzInstitution=1036, ruzEvents=events)
state = {k: {"t": "b", "v": v} for k, v in
         {"onboarded": True, "repair.ruz.v761": True, "lock.app": False, "fx.on": False}.items()}
state["memory.tabID"] = {"t": "s", "v": "schedule"}
state["schedule.v1"] = {"t": "data", "v": base64.b64encode(json.dumps(data).encode()).decode()}
print(json.dumps(state))
PY
adb shell "run-as $PKG sh -c 'mkdir -p files && rm -f files/defaults.bak.json && cat > files/defaults.json'" < "$OUT/fixture.json"
start offline
window offline "Контрольный предмет QA"
adb exec-out screencap -p > "$OUT/offline.png"

adb shell cmd uimode night yes
for rotation in 1 0 3 0; do
  adb shell settings put system user_rotation "$rotation"
  sleep 2
  adb shell pidof "$PKG"
done
window after-rotation "Контрольный предмет QA"
for run in 1 2 3; do
  adb shell input keyevent KEYCODE_HOME
  sleep 1
  start "background-$run"
  window "background-$run" "Контрольный предмет QA"
done
adb shell am force-stop "$PKG"
start relaunch
window offline-relaunch "Контрольный предмет QA"
adb shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | grep -F "$PKG"
echo 'Verified three fresh starts, cached timetable without network, theme and rotations, three returns from background, and offline process restart.'
