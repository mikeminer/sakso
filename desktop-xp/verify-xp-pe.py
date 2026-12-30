#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Verify that every PE binary in a Sakso XP package is 32-bit Windows XP compatible."""

from __future__ import annotations

import argparse
import os
import struct
import subprocess
import sys
from collections import defaultdict

IMAGE_FILE_MACHINE_I386 = 0x014C
PE32_MAGIC = 0x010B
MAX_OS = (5, 1)

FORBIDDEN_APIS = {
    "GetTickCount64",
    "InitializeSRWLock",
    "AcquireSRWLockExclusive",
    "AcquireSRWLockShared",
    "ReleaseSRWLockExclusive",
    "ReleaseSRWLockShared",
    "TryAcquireSRWLockExclusive",
    "TryAcquireSRWLockShared",
    "InitOnceExecuteOnce",
    "InitOnceBeginInitialize",
    "InitOnceComplete",
    "InitializeConditionVariable",
    "WakeConditionVariable",
    "WakeAllConditionVariable",
    "SleepConditionVariableCS",
    "SleepConditionVariableSRW",
    "BCryptGenRandom",
    "SHGetKnownFolderPath",
    "K32GetProcessMemoryInfo",
    "GetSystemTimePreciseAsFileTime",
}

STRICT_IMPORT_NAMES = {"saksoxp.exe", "ffmpeg.exe", "qjs.exe"}
PE_SUFFIXES = (".exe", ".dll", ".pyd")


class PeError(Exception):
    pass


def u16(data: bytes, off: int) -> int:
    return struct.unpack_from("<H", data, off)[0]


def u32(data: bytes, off: int) -> int:
    return struct.unpack_from("<I", data, off)[0]


def rva_to_off(sections: list[tuple[int, int, int, int]], rva: int) -> int | None:
    for va, vs, raw, rsz in sections:
        if va <= rva < va + max(vs, rsz):
            return raw + (rva - va)
    return None


def parse_pe(path: str) -> dict:
    with open(path, "rb") as fh:
        data = fh.read()
    if data[:2] != b"MZ":
        raise PeError("missing MZ header")
    e_lfanew = u32(data, 0x3C)
    if data[e_lfanew : e_lfanew + 4] != b"PE\0\0":
        raise PeError("missing PE signature")
    machine = u16(data, e_lfanew + 4)
    nsec = u16(data, e_lfanew + 6)
    optsz = u16(data, e_lfanew + 20)
    magic = u16(data, e_lfanew + 24)
    maj_os, min_os = u16(data, e_lfanew + 24 + 40), u16(data, e_lfanew + 24 + 42)
    maj_sub, min_sub = u16(data, e_lfanew + 24 + 48), u16(data, e_lfanew + 24 + 50)

    sections: list[tuple[int, int, int, int]] = []
    sec_off = e_lfanew + 24 + optsz
    for i in range(nsec):
        off = sec_off + i * 40
        vs, va, rsz, raw = struct.unpack_from("<IIII", data, off + 8)
        sections.append((va, vs, raw, rsz))

    imports: dict[str, list[str]] = defaultdict(list)
    if magic == PE32_MAGIC:
        dd_off = e_lfanew + 24 + 96
        import_rva = u32(data, dd_off + 8)
        if import_rva:
            off = rva_to_off(sections, import_rva)
            if off is None:
                raise PeError("import directory RVA is invalid")
            while True:
                ilt, _ts, _fwd, name_rva, iat = struct.unpack_from("<IIIII", data, off)
                if ilt == 0 and name_rva == 0 and iat == 0:
                    break
                noff = rva_to_off(sections, name_rva)
                if noff is None:
                    raise PeError("import DLL name RVA is invalid")
                dll = data[noff : data.find(b"\0", noff)].decode("ascii", "replace")
                thunk_rva = ilt or iat
                toff = rva_to_off(sections, thunk_rva)
                if toff is None:
                    raise PeError(f"thunk RVA invalid for {dll}")
                while True:
                    val = u32(data, toff)
                    if val == 0:
                        break
                    if val & 0x80000000:
                        imports[dll].append(f"ord_{val & 0xFFFF}")
                    else:
                        hint_off = rva_to_off(sections, val)
                        if hint_off is None:
                            raise PeError(f"import name RVA invalid for {dll}")
                        name = data[hint_off + 2 : data.find(b"\0", hint_off + 2)].decode(
                            "ascii", "replace"
                        )
                        imports[dll].append(name)
                    toff += 4
                off += 20

    return {
        "machine": machine,
        "magic": magic,
        "os": (maj_os, min_os),
        "subsystem": (maj_sub, min_sub),
        "imports": imports,
        "size": len(data),
    }


def iter_pe_files(root: str) -> list[str]:
    found: list[str] = []
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in filenames:
            if name.lower().endswith(PE_SUFFIXES):
                found.append(os.path.join(dirpath, name))
    found.sort()
    return found


def version_ok(ver: tuple[int, int]) -> bool:
    return ver <= MAX_OS


def check_file(path: str, rel: str) -> list[str]:
    errors: list[str] = []
    try:
        info = parse_pe(path)
    except Exception as exc:  # noqa: BLE001
        return [f"{rel}: cannot parse PE ({exc})"]

    if info["machine"] != IMAGE_FILE_MACHINE_I386:
        errors.append(f"{rel}: machine 0x{info['machine']:04x} is not IMAGE_FILE_MACHINE_I386")
    if info["magic"] != PE32_MAGIC:
        errors.append(f"{rel}: optional header magic 0x{info['magic']:04x} is not PE32")
    if not version_ok(info["os"]):
        errors.append(f"{rel}: OS version {info['os'][0]}.{info['os'][1]} > 5.01")
    if not version_ok(info["subsystem"]):
        errors.append(
            f"{rel}: subsystem version {info['subsystem'][0]}.{info['subsystem'][1]} > 5.01"
        )

    base = os.path.basename(path).lower()
    if base in STRICT_IMPORT_NAMES:
        for dll, names in info["imports"].items():
            for api in names:
                if api in FORBIDDEN_APIS:
                    errors.append(f"{rel}: imports Vista+ API {dll}!{api}")
    return errors


def smoke_wine(package_dir: str) -> None:
    wine = None
    for candidate in ("wine", "wine64"):
        if subprocess.call(["which", candidate], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) == 0:
            wine = candidate
            break
    if not wine:
        print("wine: not installed, skipping smoke tests")
        return

    ffmpeg = os.path.join(package_dir, "bin", "ffmpeg.exe")
    qjs = os.path.join(package_dir, "bin", "qjs.exe")
    if os.path.isfile(ffmpeg):
        proc = subprocess.run(
            [wine, ffmpeg, "-hide_banner", "-encoders"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=60,
        )
        out = proc.stdout or ""
        has_flac = " flac " in out or out.strip().endswith("flac") or "flac" in out
        has_lame = "libmp3lame" in out
        print(f"wine ffmpeg -encoders: exit={proc.returncode} flac={has_flac} libmp3lame={has_lame}")
        if proc.returncode != 0 or not has_flac or not has_lame:
            raise SystemExit("wine smoke test failed for ffmpeg.exe")
    if os.path.isfile(qjs):
        proc = subprocess.run(
            [wine, qjs, "-e", "console.log('qjs-ok')"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=30,
        )
        out = (proc.stdout or "").strip()
        print(f"wine qjs eval: exit={proc.returncode} {out.splitlines()[0] if out else ''}")
        if proc.returncode != 0 or "qjs-ok" not in out:
            raise SystemExit("wine smoke test failed for qjs.exe")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package_dir", help="Directory that contains SaksoXP.exe and bin/")
    parser.add_argument("--wine", action="store_true", help="Run optional Wine smoke tests")
    args = parser.parse_args()

    root = os.path.abspath(args.package_dir)
    files = iter_pe_files(root)
    if not files:
        print(f"No PE files found under {root}", file=sys.stderr)
        return 1

    print(f"Sakso XP PE audit: {len(files)} binaries under {root}")
    failures: list[str] = []
    for path in files:
        rel = os.path.relpath(path, root)
        info = parse_pe(path)
        status = "OK"
        file_errors = check_file(path, rel)
        if file_errors:
            status = "FAIL"
            failures.extend(file_errors)
        print(
            f"  [{status}] {rel}: machine=0x{info['machine']:04x} "
            f"OS={info['os'][0]}.{info['os'][1]} "
            f"subsystem={info['subsystem'][0]}.{info['subsystem'][1]}"
        )
        base = os.path.basename(path).lower()
        if base in STRICT_IMPORT_NAMES:
            dlls = ", ".join(sorted(info["imports"]))
            print(f"         imports: {dlls}")
            forbidden_hits = []
            for dll, names in info["imports"].items():
                for api in names:
                    if api in FORBIDDEN_APIS:
                        forbidden_hits.append(f"{dll}!{api}")
            if forbidden_hits:
                print(f"         forbidden: {', '.join(forbidden_hits)}")
            else:
                print("         forbidden Vista+ APIs: none")

    if args.wine:
        smoke_wine(root)

    if failures:
        print("\nAUDIT FAILED:")
        for item in failures:
            print(f"  - {item}")
        return 1

    print("\nAUDIT PASSED: all PE files are 32-bit x86 with OS/subsystem <= 5.01")
    return 0


if __name__ == "__main__":
    sys.exit(main())
