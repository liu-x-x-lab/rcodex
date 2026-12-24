#!/usr/bin/env python3
"""从统一品牌源图生成 Windows 和 macOS 的 Desktop 图标。"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw


ROOT = Path(__file__).resolve().parents[3]
SOURCE_ICON = ROOT / "apps" / "website" / "assets" / "rcodex-logo.png"
PNG_TARGET = ROOT / "apps" / "desktop" / "assets" / "rcodex.png"
MACOS_PNG_TARGET = ROOT / "apps" / "desktop" / "assets" / "rcodex-macos.png"
ICO_TARGET = ROOT / "apps" / "desktop" / "assets" / "rcodex.ico"
ROUNDING_RATIO = 0.18
MACOS_ICON_SIZE = 824
ICON_SIZES = (16, 24, 32, 48, 64, 128, 256)
LANCZOS = getattr(Image, "Resampling", Image).LANCZOS


def rounded_mask(size: int) -> Image.Image:
    """使用高分辨率蒙版生成平滑圆角，避免小尺寸边缘锯齿。"""
    scale = 4
    scaled_size = size * scale
    mask = Image.new("L", (scaled_size, scaled_size), 0)
    draw = ImageDraw.Draw(mask)
    radius = round(scaled_size * ROUNDING_RATIO)
    draw.rounded_rectangle(
        (0, 0, scaled_size - 1, scaled_size - 1),
        radius=radius,
        fill=255,
    )
    return mask.resize((size, size), LANCZOS)


def prepare_base_icon(source: Path) -> Image.Image:
    image = Image.open(source).convert("RGBA")
    if image.size != (1024, 1024):
        raise RuntimeError(f"Desktop 源图尺寸必须为 1024 x 1024，实际为 {image.size}")
    if image.getchannel("A").getextrema()[0] < 255:
        paper = Image.new("RGBA", image.size, (250, 249, 246, 255))
        paper.alpha_composite(image)
        return paper
    return image


def render_icon(source: Path) -> Image.Image:
    image = prepare_base_icon(source)
    alpha = ImageChops.multiply(image.getchannel("A"), rounded_mask(image.width))
    image.putalpha(alpha)
    return image


def render_macos_icon(image: Image.Image) -> Image.Image:
    """按 macOS 模板在 1024 画布内保留透明安全区。"""
    offset = (image.width - MACOS_ICON_SIZE) // 2
    visible_icon = image.resize((MACOS_ICON_SIZE, MACOS_ICON_SIZE), LANCZOS)
    canvas = Image.new("RGBA", image.size, (0, 0, 0, 0))
    canvas.alpha_composite(visible_icon, (offset, offset))
    return canvas


def generate() -> None:
    image = render_icon(SOURCE_ICON)
    image.save(PNG_TARGET, format="PNG", optimize=True)
    render_macos_icon(image).save(MACOS_PNG_TARGET, format="PNG", optimize=True)
    image.save(
        ICO_TARGET,
        format="ICO",
        sizes=[(size, size) for size in ICON_SIZES],
    )


def verify() -> None:
    failures: list[str] = []
    source = prepare_base_icon(SOURCE_ICON)

    if not PNG_TARGET.exists():
        failures.append(f"缺少 PNG 图标: {PNG_TARGET}")
    else:
        png = Image.open(PNG_TARGET).convert("RGBA")
        if png.size != (1024, 1024):
            failures.append(f"PNG 尺寸错误: {png.size}")
        if ImageChops.difference(source.convert("RGB"), png.convert("RGB")).getbbox():
            failures.append("PNG 的背景、Logo 或配色发生变化")

        alpha = png.getchannel("A")
        corners = (
            (0, 0),
            (png.width - 1, 0),
            (0, png.height - 1),
            (png.width - 1, png.height - 1),
        )
        if any(alpha.getpixel(point) != 0 for point in corners):
            failures.append("PNG 四角没有完全透明")
        if alpha.getpixel((png.width // 2, png.height // 2)) != 255:
            failures.append("PNG 中心区域不应透明")

    if not MACOS_PNG_TARGET.exists():
        failures.append(f"缺少 macOS PNG 图标: {MACOS_PNG_TARGET}")
    else:
        macos = Image.open(MACOS_PNG_TARGET).convert("RGBA")
        if macos.size != (1024, 1024):
            failures.append(f"macOS PNG 尺寸错误: {macos.size}")

        expected_macos = render_macos_icon(render_icon(SOURCE_ICON))
        if ImageChops.difference(expected_macos, macos).getbbox():
            failures.append("macOS PNG 的背景、Logo、配色或安全区发生变化")

        macos_alpha = macos.getchannel("A")
        expected_offset = (macos.width - MACOS_ICON_SIZE) // 2
        expected_bbox = (
            expected_offset,
            expected_offset,
            expected_offset + MACOS_ICON_SIZE,
            expected_offset + MACOS_ICON_SIZE,
        )
        if macos_alpha.getbbox() != expected_bbox:
            failures.append(
                f"macOS PNG 可见区域错误: 实际 {macos_alpha.getbbox()}，"
                f"期望 {expected_bbox}"
            )
        if macos_alpha.getpixel((macos.width // 2, expected_offset - 1)) != 0:
            failures.append("macOS PNG 顶部安全区必须完全透明")
        if macos_alpha.getpixel((macos.width // 2, macos.height // 2)) != 255:
            failures.append("macOS PNG 中心区域不应透明")

    if not ICO_TARGET.exists():
        failures.append(f"缺少 ICO 图标: {ICO_TARGET}")
    else:
        ico = Image.open(ICO_TARGET)
        actual_sizes = set(ico.ico.sizes())
        expected_sizes = {(size, size) for size in ICON_SIZES}
        if actual_sizes != expected_sizes:
            failures.append(
                f"ICO 尺寸错误: 实际 {sorted(actual_sizes)}，期望 {sorted(expected_sizes)}"
            )

    if failures:
        raise SystemExit("\n".join(failures))
    print("Desktop Windows/macOS PNG 和 ICO 校验通过")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", help="只校验现有图标资源")
    args = parser.parse_args()

    if not args.verify:
        generate()
    verify()


if __name__ == "__main__":
    main()
