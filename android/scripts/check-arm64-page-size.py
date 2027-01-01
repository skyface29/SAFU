"""Fail an Android build if any packaged ARM64 ELF LOAD segment breaks 16 KiB alignment."""
import argparse
import struct
from zipfile import ZipFile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("apk")
args = parser.parse_args()
page_size = 16 * 1024
with ZipFile(args.apk) as apk:
    arm64 = [name for name in apk.namelist() if name.startswith("lib/arm64-v8a/") and name.endswith(".so")]
    if not arm64:
        raise SystemExit("No ARM64 native libraries in APK")
    failed = []
    for name in sorted(arm64):
        data = apk.read(name)
        try:
            if data[:6] != b"\x7fELF\x02\x01":
                raise ValueError("not a little-endian ELF64 file")
            phoff = struct.unpack_from("<Q", data, 32)[0]
            phentsz, phnum = struct.unpack_from("<HH", data, 54)
            if phentsz < 56:
                raise ValueError("invalid ELF64 header size")
            alignments = []
            for i in range(phnum):
                off = phoff + i * phentsz
                if struct.unpack_from("<I", data, off)[0] == 1:  # PT_LOAD
                    file_off, vaddr = struct.unpack_from("<QQ", data, off + 8)
                    alignment = struct.unpack_from("<Q", data, off + 48)[0]
                    if (file_off - vaddr) % page_size:
                        raise ValueError("incongruent PT_LOAD file/virtual offsets")
                    alignments.append(alignment)
            if not alignments or any(x < page_size or x & (x - 1) for x in alignments):
                raise ValueError(f"PT_LOAD alignment: {alignments or 'missing'}")
            print(f"{name}: 16 KiB aligned")
        except (ValueError, struct.error) as error:
            failed.append(f"{name}: {error}")
    if failed:
        raise SystemExit("\n".join(failed))
