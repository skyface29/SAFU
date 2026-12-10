#!/usr/bin/env bash
set -euo pipefail
app="${1:-SAFU}"
src="$app/Sources/SiteAttendance.swift"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
{
  cat <<'SWIFT'
import Foundation
enum SiteMark: String { case p, l, e, a, r }
SWIFT
  awk '/^enum SiteStudentStatsRange:/ { active=1 } /^private struct SiteStudentStatsView:/ { active=0 } active' "$src"
  cat <<'SWIFT'
let date = "2026-12-10"
let stats = SiteStudentStats(studentID: "test", months: ["2026-12"], journal: [
    "1": ["d": date, "t": "08:20", "subj": "Алгебра", "marks": ["test": "p"]],
    "2": ["d": date, "t": "10:10", "subj": "История", "marks": ["other": "a"]],
    "3": ["d": date, "t": "12:00", "subj": "Физика", "marks": ["test": "a"]]
])
let algebra = SiteStudentDay.Lesson(id: "1", time: "08:20", end: "09:55", subject: "Алгебра", kind: "Лекция", teacher: "", subgroup: "", subgroupUnknown: false)
let history = SiteStudentDay.Lesson(id: "2", time: "10:10", end: "11:45", subject: "История", kind: "", teacher: "", subgroup: "", subgroupUnknown: false)
let day = SiteStudentDay(availability: .loaded, lessons: [history, algebra, algebra])
let rows = day.rows(marks: stats.history)
precondition(rows.map(\.id) == ["1", "2", "3"])
precondition(rows[0].mark == .p && rows[0].lesson != nil)
precondition(rows[1].mark == nil && rows[1].lesson != nil)
precondition(rows[2].mark == .a && rows[2].lesson == nil)
precondition(stats.total.percentage == 50 && stats.total[.a] == 1)
precondition(SiteStudentDay(availability: .unavailable, lessons: []).rows(marks: stats.history).map(\.id) == ["1", "3"])
print("PASS: join by exact lesson key, no mark ≠ absence, no duplicates, saved journal survives offline")
SWIFT
} > "$tmp/main.swift"
if command -v swift >/dev/null; then swift "$tmp/main.swift"; else echo "Swift unavailable; native aggregation execution deferred to CI."; fi
grep -Fq 'if let members, !members.contains(student.id)' "$src"
grep -Fq 'ruzLessons([date], group: group)' "$src"
grep -Fq 'revision == rev' "$app/Sources/Avatar.swift"
grep -Fq 'LazyVStack(alignment: .leading, spacing: compact ? 14 : 24)' "$app/Sources/ResourcesView.swift"
