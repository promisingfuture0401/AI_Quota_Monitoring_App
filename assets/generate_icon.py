#!/usr/bin/env python3
"""Build macOS (.icns), Windows (.ico), and dashboard (.png) icons from icon.png."""

from pathlib import Path
from shutil import copyfile
import struct
import subprocess
import tempfile

ASSET_DIR = Path(__file__).resolve().parent


def build_ico(artwork: Path, output_ico: Path) -> None:
    sizes = (16, 24, 32, 48, 64, 128, 256)
    frames = []
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        for size in sizes:
            png_path = tmp_dir / f"icon_{size}.png"
            subprocess.run(
                ["sips", "-z", str(size), str(size), str(artwork), "--out", str(png_path)],
                check=True,
                stdout=subprocess.DEVNULL,
            )
            frames.append((size, png_path.read_bytes()))

    header = struct.pack("<HHH", 0, 1, len(frames))
    offset = 6 + 16 * len(frames)
    entries = []
    payloads = []
    for size, data in frames:
        dim = 0 if size == 256 else size
        entries.append(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset))
        payloads.append(data)
        offset += len(data)

    output_ico.write_bytes(header + b"".join(entries) + b"".join(payloads))


def main():
    artwork = ASSET_DIR / "icon.png"
    iconset = ASSET_DIR / "icon.iconset"
    iconset.mkdir(exist_ok=True)
    for points in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            suffix = "@2x" if scale == 2 else ""
            output = iconset / f"icon_{points}x{points}{suffix}.png"
            pixels = str(points * scale)
            subprocess.run(
                ["sips", "-z", pixels, pixels, str(artwork), "--out", str(output)],
                check=True, stdout=subprocess.DEVNULL,
            )

    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(ASSET_DIR / "icon.icns")], check=True)
    build_ico(artwork, ASSET_DIR / "icon.ico")
    copyfile(iconset / "icon_128x128.png", ASSET_DIR.parent / "renderer/icons/quota-monitor.png")


if __name__ == "__main__":
    main()
