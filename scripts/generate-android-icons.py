#!/usr/bin/env python3
"""Generate crisp PNG launcher icons for legacy mipmap densities (mdpi..xxxhdpi)."""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES_DIR = os.path.join(ROOT, "android", "res")

DENSITIES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

BG = (13, 17, 23, 255)
RED = (255, 77, 109, 255)
BLUE = (56, 189, 248, 255)
GREEN = (74, 222, 128, 255)
GOLD = (250, 204, 21, 255)
PEACH = (247, 183, 163, 255)
INK = (43, 24, 19, 255)


def inside_round_rect(px, py, x0, y0, x1, y1, r):
    if px < x0 or px > x1 or py < y0 or py > y1:
        return False
    cx = min(max(px, x0 + r), x1 - r)
    cy = min(max(py, y0 + r), y1 - r)
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r


def inside_triangle(px, py, a, b, c):
    def sign(p1, p2, p3):
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])

    d1 = sign((px, py), a, b)
    d2 = sign((px, py), b, c)
    d3 = sign((px, py), c, a)
    has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (has_neg and has_pos)


def sample_pixel(nx, ny, round_mask=False):
    # Normalized coordinates in [0, 1]
    if round_mask:
        if (nx - 0.5) ** 2 + (ny - 0.5) ** 2 > 0.48 * 0.48:
            return (0, 0, 0, 0)
    else:
        if not inside_round_rect(nx, ny, 0.03, 0.03, 0.97, 0.97, 0.21):
            return (0, 0, 0, 0)

    # Center emblem first
    dist_c = math.hypot(nx - 0.5, ny - 0.5)
    if dist_c <= 0.14:
        a = (0.46, 0.42)
        b = (0.57, 0.50)
        c = (0.46, 0.58)
        if inside_triangle(nx, ny, a, b, c):
            return INK
        return PEACH
    if dist_c <= 0.21:
        return BG

    # 4 corner pads
    pad_r = 0.09
    if inside_round_rect(nx, ny, 0.12, 0.12, 0.46, 0.46, pad_r):
        return RED
    if inside_round_rect(nx, ny, 0.54, 0.12, 0.88, 0.46, pad_r):
        return BLUE
    if inside_round_rect(nx, ny, 0.12, 0.54, 0.46, 0.88, pad_r):
        return GREEN
    if inside_round_rect(nx, ny, 0.54, 0.54, 0.88, 0.88, pad_r):
        return GOLD

    return BG


def write_png(path, size, round_mask=False):
    rows = []
    # 2x2 supersampling anti-aliasing
    offsets = (0.25, 0.75)
    for y in range(size):
        row = bytearray([0])  # filter type 0
        for x in range(size):
            r_acc = g_acc = b_acc = a_acc = 0
            for oy in offsets:
                for ox in offsets:
                    rgba = sample_pixel((x + ox) / size, (y + oy) / size, round_mask)
                    r_acc += rgba[0]
                    g_acc += rgba[1]
                    b_acc += rgba[2]
                    a_acc += rgba[3]
            row.extend((r_acc // 4, g_acc // 4, b_acc // 4, a_acc // 4))
        rows.append(bytes(row))

    raw = b"".join(rows)

    def chunk(tag, data):
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack("!IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(raw, 9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")

    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(png)


def main():
    for folder, px in DENSITIES.items():
        write_png(os.path.join(RES_DIR, folder, "ic_launcher.png"), px, round_mask=False)
        write_png(os.path.join(RES_DIR, folder, "ic_launcher_round.png"), px, round_mask=True)
    print("Generated launcher PNG icons for", ", ".join(DENSITIES.keys()))


if __name__ == "__main__":
    main()
