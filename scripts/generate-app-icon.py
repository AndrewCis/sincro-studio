from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
PNG_PATH = ASSETS / "sincro-studio-icon.png"
ICO_PATH = ASSETS / "sincro-studio.ico"


def render_icon(size: int) -> Image.Image:
    scale = size / 1024
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    shadow = Image.new("RGBA", image.size, (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    shadow_draw.rounded_rectangle(
        tuple(round(value * scale) for value in (76, 92, 948, 964)),
        radius=round(184 * scale),
        fill=(19, 42, 31, 58),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(round(26 * scale)))
    image.alpha_composite(shadow)

    draw = ImageDraw.Draw(image)
    bounds = tuple(round(value * scale) for value in (68, 62, 956, 950))
    draw.rounded_rectangle(
        bounds,
        radius=round(188 * scale),
        fill="#FFFEFA",
        outline="#214B39",
        width=max(1, round(28 * scale)),
    )

    center_y = round(506 * scale)
    bar_width = round(76 * scale)
    bar_radius = max(1, round(38 * scale))
    bars = (
        (270, 250, "#6F9A7E"),
        (386, 462, "#2E644C"),
        (502, 590, "#8B5C3D"),
        (618, 250, "#6F9A7E"),
    )
    for x, height, color in bars:
        left = round(x * scale)
        top = center_y - round(height * scale / 2)
        right = left + bar_width
        bottom = center_y + round(height * scale / 2)
        draw.rounded_rectangle(
            (left, top, right, bottom),
            radius=bar_radius,
            fill=color,
        )

    return image


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    master = render_icon(1024)
    png = master.resize((512, 512), Image.Resampling.LANCZOS)
    png.save(PNG_PATH, format="PNG", optimize=True)

    ico = master.resize((256, 256), Image.Resampling.LANCZOS)
    ico.save(
        ICO_PATH,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"PNG: {PNG_PATH}")
    print(f"ICO: {ICO_PATH}")


if __name__ == "__main__":
    main()
