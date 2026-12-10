#!/usr/bin/env bash
set -euo pipefail
root="${1:-SAFU}"
src="$root/Sources/SiteAttendance.swift"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
{
  cat <<'SWIFT'
import Foundation
enum SiteMark: String { case p, l, e, a, r }
SWIFT
  awk '/^enum SiteStudentStatsRange:/ { active=1 } /^private struct SiteStudentStatsView:/ { active=0 } active' "$src"
  cat <<'SWIFT'
let msk = TimeZone(secondsFromGMT: 10_800)!
let iso = ISO8601DateFormatter()
let january = iso.date(from: "2027-01-17T15:00:00Z")!
let crossing = iso.date(from: "2027-01-31T21:01:00Z")!
let august = iso.date(from: "2027-08-03T00:00:00Z")!
precondition(SiteStudentStatsRange.term.months(now: january, timeZone: msk) == ["2026-09","2026-10","2026-11","2026-12","2027-01"])
precondition(SiteStudentStatsRange.month.months(now: january, timeZone: msk) == ["2027-01"])
precondition(SiteStudentStatsRange.term.months(now: crossing, timeZone: msk) == ["2027-02"])
precondition(SiteStudentStatsRange.term.months(now: august, timeZone: msk).count == 7)
let journal: [String: [String: Any]] = [
    "1": ["d":"2026-09-10", "subj":"Английский", "t":"08:20", "marks":["a":"p","b":"r"]],
    "2": ["d":"2026-09-11", "subj":"Английский", "t":"08:20", "marks":["a":"l"]],
    "3": ["d":"2026-10-10", "subj":"ИБ", "t":"08:20", "marks":["a":"e"]],
    "4": ["d":"2026-10-11", "subj":"ИБ", "t":"08:20", "marks":["a":"a"]],
    "5": ["d":"2026-11-11", "subj":"ИБ", "t":"08:20", "marks":["a":"r"]],
    "6": ["d":"2026-11-15", "subj":"Математика", "t":"12:00", "marks":["b":"p"]],
    "7": ["d":"2026-12-10", "subj":"Русский", "t":"08:20", "marks":["a":"?"]],
    "8": ["d":"2027-02-10", "subj":"Другой семестр", "t":"08:20", "marks":["a":"a"]]
]
let term = Set(SiteStudentStatsRange.term.months(now: january, timeZone: msk))
let a = SiteStudentStats(studentID: "a", months: term, journal: journal)
let b = SiteStudentStats(studentID: "b", months: term, journal: journal)
let empty = SiteStudentStats(studentID: "a", months: ["2027-01"], journal: journal)
precondition(a.total.percentage == 75 && a.total[.r] == 1)
precondition(a.subjects.keys.sorted() == ["Английский","ИБ"])
precondition(a.subjects["Английский"]?.percentage == 100)
precondition(a.subjects["ИБ"]?.percentage == 50)
precondition(a.history.map(\.id) == ["5","4","3","2","1"])
precondition(b.history.map(\.id) == ["6","1"] && b.subjects["Английский"]?.percentage == nil && b.total.percentage == 100)
precondition(empty.history.isEmpty && empty.total.percentage == nil)
print("Student marks: per-subject counts, percentages, group isolation by student, range and ordering OK.")
SWIFT
} > "$tmp/main.swift"
if command -v swift >/dev/null; then swift "$tmp/main.swift"; else printf '%s\n' 'Swift unavailable; native aggregation execution skipped.'; fi
grep -Fq 'statsStudent = st' "$src"
grep -Fq 'roster.contains(where: { $0.id == student.id })' "$src"
grep -Fq 'async let journalRead = readMonths(' "$src"
grep -Fq 'async let mirrorRead = ruzLessons(' "$src"
! grep -Fq 'for l in await ruzLessons(date)' "$src"
