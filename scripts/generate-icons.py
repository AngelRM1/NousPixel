#!/usr/bin/env python3
"""Genera los iconos PWA de NousPixel (192 y 512 px).

Cuadrado redondeado color #0891b2 con una «N» blanca en negrita
centrada. No hay logo oficial en el repo: este es un icono
provisional, fácil de sustituir por el logo real cuando exista.
Uso: python3 scripts/generate-icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
BG = (8, 145, 178, 255)  # #0891b2
FG = (255, 255, 255, 255)
FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def make_icon(size: int, maskable: bool) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # En la variante maskable el fondo ocupa todo el lienzo (sin esquinas
    # transparentes) para que el recorte de seguridad no deje huecos.
    radius = 0 if maskable else int(size * 0.22)
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=BG)
    font = ImageFont.truetype(FONT_PATH, int(size * 0.62))
    draw.text((size / 2, size / 2), "N", font=font, fill=FG, anchor="mm")
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (192, 512):
        make_icon(size, maskable=False).save(OUT / f"icon-{size}.png")
        print(f"icon-{size}.png: {size}x{size}")
    # Variante maskable (fondo a sangre) para el manifest.
    make_icon(512, maskable=True).save(OUT / "icon-512-maskable.png")
    print("icon-512-maskable.png: 512x512 (maskable)")


if __name__ == "__main__":
    main()
