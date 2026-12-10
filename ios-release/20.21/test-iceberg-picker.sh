#!/usr/bin/env bash
# Run from the reconstructed source root on the macOS CI runner.
set -euo pipefail
f=${1:-Sources/STOStudioView.swift}
grep -Fq 'UIDocumentPickerViewController(forOpeningContentTypes:' "$f"
grep -Fq '.sheet(item: $presentedSheet)' "$f"
grep -Fq 'Task.detached(priority: .userInitiated)' "$f"
grep -Fq 'coordinator.coordinate(readingItemAt:' "$f"
! grep -Fq '.fileImporter(' "$f"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
{
  echo 'import Foundation'
  awk '/^private struct STODocumentInput: Sendable {/{ yes=1 } yes && /^@MainActor$/{ exit } yes{ print }' "$f"
  cat <<'SWIFT'
do {
let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
func write(_ name: String, _ bytes: Data) throws -> URL {
    let url = dir.appendingPathComponent(name)
    try bytes.write(to: url)
    return url
}
func reject(_ url: URL, as expected: STODocumentInput.ReadError) {
    do {
        _ = try STODocumentInput.read(url)
        fatalError("unexpected accepted import")
    } catch let error as STODocumentInput.ReadError {
        precondition(error == expected)
    } catch {
        fatalError("unexpected import error: \(error)")
    }
}
let long = String(repeating: "а", count: 50) + String(repeating: "a", count: 110)
let docx = Data([80,75,3,4,0,1,2])
let docxURL = try write(long + ".DOCX", docx)
let readDOCX = try STODocumentInput.read(docxURL)
precondition(readDOCX.name.hasSuffix(".docx"))
precondition(readDOCX.name.count == 140)
precondition(Data(base64Encoded: readDOCX.chunks[0]) == docx)
var pdf = Data("%PDF-1.6\n".utf8)
pdf.append(Data(repeating: 65, count: 400 * 1024))
let readPDF = try STODocumentInput.read(write("работа.pdf", pdf))
precondition(readPDF.mime == "application/pdf")
precondition(readPDF.chunks.count == 2)
precondition(Data(readPDF.chunks.flatMap { Data(base64Encoded: $0)! }) == pdf)
reject(try write("wrong.pdf", docx), as: .badHeader)
reject(try write("empty.docx", Data()), as: .badHeader)
reject(try write("wrong.txt", pdf), as: .unsupported)
let large = try write("large.pdf", pdf)
let handle = try FileHandle(forWritingTo: large)
try handle.truncate(atOffset: 24 * 1024 * 1024 + 1)
try handle.close()
reject(large, as: .tooLarge)
print("Native import fixtures passed (DOCX/PDF names, streamed chunks, header/type/size).")
}
SWIFT
} > "$scratch/ImportTests.swift"
swift "$scratch/ImportTests.swift" "$scratch"
