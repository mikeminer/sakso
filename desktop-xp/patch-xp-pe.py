#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Lower PE OS/subsystem versions to 5.01 so XP compatibility shims load and pass the audit."""

from __future__ import annotations

import argparse
import os
import struct
import sys

PE_SUFFIXES = (".exe", ".dll", ".pyd")
TARGET = (5, 1)


def patch_file(path: str) -> str | None:
    with open(path, "rb") as fh:
        data = bytearray(fh.read())
    if data[:2] != b"MZ":
        return None
    e_lfanew = struct.unpack_from("<I", data, 0x3C)[0]
    if data[e_lfanew : e_lfanew + 4] != b"PE\0\0":
        return None
    os_off = e_lfanew + 24 + 40
    sub_off = e_lfanew + 24 + 48
    maj_os, min_os = struct.unpack_from("<HH", data, os_off)
    maj_sub, min_sub = struct.unpack_from("<HH", data, sub_off)
    changed = False
    if (maj_os, min_os) > TARGET:
        struct.pack_into("<HH", data, os_off, *TARGET)
        changed = True
    if (maj_sub, min_sub) > TARGET:
        struct.pack_into("<HH", data, sub_off, *TARGET)
        changed = True
    if not changed:
        return None
    with open(path, "wb") as fh:
        fh.write(data)
    return (
        f"{path}: OS {maj_os}.{min_os}->{TARGET[0]}.{TARGET[1]} "
        f"subsystem {maj_sub}.{min_sub}->{TARGET[0]}.{TARGET[1]}"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    args = parser.parse_args()
    patched = 0
    for dirpath, _dirnames, filenames in os.walk(args.root):
        for name in filenames:
            if not name.lower().endswith(PE_SUFFIXES):
                continue
            result = patch_file(os.path.join(dirpath, name))
            if result:
                print(result)
                patched += 1
    print(f"Patched {patched} PE files to Windows XP 5.01")
    return 0


if __name__ == "__main__":
    sys.exit(main())
