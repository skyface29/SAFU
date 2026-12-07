import { lstatSync } from 'node:fs'
import * as path from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'

const MAX_INFLATED = 256 * 1024 * 1024

function invalid(): never {
  throw new Error('Повреждённый или неподдерживаемый архив')
}

function backupParts(name: string): string[] {
  const parts = name.slice('files/'.length).split('/')
  if (!name.startsWith('files/') || parts.some(part =>
    !part || /[\\:*?"<>|\u0000-\u001f]/.test(part) || /[. ]$/.test(part) ||
    /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) invalid()
  return parts
}

export function backupDestination(root: string, name: string): string {
  let target = root
  for (const part of backupParts(name)) {
    target = path.join(target, part)
    if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) invalid()
  }
  return target
}

type Entry = { name: string; read(): Buffer }

export function readBackupEntries(buf: Buffer): Entry[] {
  let end = buf.length - 22
  const firstPossibleEnd = Math.max(0, end - 65535)
  while (end >= firstPossibleEnd) {
    if (buf.readUInt32LE(end) === 0x06054b50 && end + 22 + buf.readUInt16LE(end + 20) === buf.length) break
    end--
  }
  if (end < firstPossibleEnd || buf.readUInt32LE(end + 4) !== 0) invalid()
  const count = buf.readUInt16LE(end + 10)
  const central = buf.readUInt32LE(end + 16)
  if (buf.readUInt16LE(end + 8) !== count || central + buf.readUInt32LE(end + 12) !== end) invalid()

  const entries: Entry[] = []
  const names = new Set<string>()
  let compressedOutput = 0
  let cursor = central
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || buf.readUInt32LE(cursor) !== 0x02014b50) invalid()
    const flags = buf.readUInt16LE(cursor + 8)
    const method = buf.readUInt16LE(cursor + 10)
    const checksum = buf.readUInt32LE(cursor + 16)
    const packed = buf.readUInt32LE(cursor + 20)
    const size = buf.readUInt32LE(cursor + 24)
    const nameSize = buf.readUInt16LE(cursor + 28)
    const next = cursor + 46 + nameSize + buf.readUInt16LE(cursor + 30) + buf.readUInt16LE(cursor + 32)
    const local = buf.readUInt32LE(cursor + 42)
    if (next > end || local + 30 > central || buf.readUInt32LE(local) !== 0x04034b50) invalid()
    const nameBytes = buf.subarray(cursor + 46, cursor + 46 + nameSize)
    const name = nameBytes.toString('utf8')
    cursor = next
    if (name !== 'data.plist' && (!name.startsWith('files/') || name.endsWith('/'))) continue

    const identity = name.toLowerCase()
    const localNameSize = buf.readUInt16LE(local + 26)
    const start = local + 30 + localNameSize + buf.readUInt16LE(local + 28)
    if ((flags & 1) || (method !== 0 && method !== 8) || (method === 0 && packed !== size) ||
        buf.readUInt16LE(local + 8) !== method || nameSize !== localNameSize ||
        !nameBytes.equals(buf.subarray(local + 30, local + 30 + localNameSize)) ||
        start + packed > central || names.has(identity)) invalid()
    if (name !== 'data.plist') backupParts(name)
    if (method === 8) compressedOutput += size
    if (compressedOutput > MAX_INFLATED || (name === 'data.plist' && size > MAX_INFLATED)) invalid()
    names.add(identity)
    entries.push({ name, read() {
      const raw = buf.subarray(start, start + packed)
      const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) })
      if (data.length !== size || crc32(data) !== checksum) invalid()
      return data
    } })
  }
  if (cursor !== end) invalid()
  return entries
}
