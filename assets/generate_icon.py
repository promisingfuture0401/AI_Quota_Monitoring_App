#!/usr/bin/env python3
"""Build the macOS icon and dashboard logo from the approved icon.png artwork."""

from pathlib import Path
from shutil import copyfile
import subprocess

ASSET_DIR = Path(__file__).resolve().parent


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
    copyfile(iconset / "icon_128x128.png", ASSET_DIR.parent / "renderer/icons/quota-monitor.png")


if __name__ == "__main__":
    main()
