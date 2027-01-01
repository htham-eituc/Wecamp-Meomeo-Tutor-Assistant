"""Generate 26 reproducible educational images; no external dataset is needed."""
import io
import json
import os
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ROOT = Path(__file__).parent / "generated"
FONT = os.getenv("OCR_EVAL_FONT", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")


def text_image(text):
    image = Image.new("RGB", (1000, 260), "white")
    ImageDraw.Draw(image).multiline_text((45, 45), text, font=ImageFont.truetype(FONT, 32), fill="black", spacing=18)
    return image


def formula_image(latex):
    fig = plt.figure(figsize=(10, 2.6), dpi=100)
    fig.text(.08, .4, f"${latex}$", fontsize=34)
    buffer = io.BytesIO()
    fig.savefig(buffer, facecolor="white")
    plt.close(fig)
    buffer.seek(0)
    return Image.open(buffer).convert("RGB")


def generate():
    ROOT.mkdir(parents=True, exist_ok=True)
    samples = []

    def add(category, image, text="", formulas=None, answer=None, note=None):
        case_id = f"{len(samples) + 1:02d}-{category}"
        image.save(ROOT / f"{case_id}.png")
        samples.append({"id": case_id, "image": f"{case_id}.png", "category": category, "text": text, "formulas": formulas or [], "answer": answer, "note": note})

    for text in ["Tính tổng hai phân số.", "Giải phương trình bậc hai.", "Cho tam giác ABC vuông tại A.", "Tìm diện tích hình chữ nhật."]:
        add("vietnamese", text_image(text), text)
    for text in ["Find the sum of two fractions.", "Solve the quadratic equation.", "Calculate the area of a rectangle.", "Explain the Pythagorean theorem."]:
        add("english", text_image(text), text)
    for latex, answer in [(r"\frac{3}{4}+\frac{1}{8}", r"\frac{7}{8}"), (r"x^{2}+2x+1=0", "-1"),
                          (r"\sqrt{49}=7", "7"), (r"\int_{0}^{1}x^{2}\,dx", r"\frac{1}{3}"),
                          (r"\frac{x+1}{x-1}=2", "3"), (r"\sqrt{x+5}=3", "4"),
                          (r"a_{n}=2^{n}", None)]:
        add("formula", formula_image(latex), formulas=[latex], answer=answer)
    matrix = Image.new("RGB", (1000, 260), "white")
    draw = ImageDraw.Draw(matrix)
    draw.text((150, 60), "A =", font=ImageFont.truetype(FONT, 38), fill="black")
    draw.text((295, 35), "1   2\n3   4", font=ImageFont.truetype(FONT, 38), fill="black", spacing=15)
    draw.line([(280, 30), (265, 30), (265, 155), (280, 155)], fill="black", width=3)
    draw.line([(405, 30), (420, 30), (420, 155), (405, 155)], fill="black", width=3)
    add("matrix", matrix, formulas=[r"A=\begin{bmatrix}1&2\\3&4\end{bmatrix}"], note="Matrix grid rendered explicitly; ground truth is LaTeX.")
    for text, latex in [("Tính giá trị biểu thức:", r"\frac{3}{4}+\frac{1}{8}"), ("Solve for x:", "x^{2}=49")]:
        image = text_image(text).resize((1000, 180))
        mixed = Image.new("RGB", (1000, 440), "white")
        mixed.paste(image, (0, 0)); mixed.paste(formula_image(latex), (0, 180))
        add("mixed", mixed, text, [latex])
    for index in range(2):
        image = text_image("Triangle ABC" if index == 0 else "Tam giác ABC")
        image = image.resize((1000, 260))
        draw = ImageDraw.Draw(image)
        draw.line([(550, 205), (550, 45), (820, 205), (550, 205)], fill="black", width=3)
        for xy, label in [((525, 210), "A"), ((525, 15), "B"), ((825, 205), "C")]:
            draw.text(xy, label, font=ImageFont.truetype(FONT, 24), fill="black")
        add("geometry", image, ("Triangle ABC" if index == 0 else "Tam giác ABC") + " A B C", note="Diagram labels only; spatial reasoning needs teacher assessment.")
    base = formula_image(r"\frac{7}{8}+\sqrt{16}")
    for kind, image in [("blur", base.filter(ImageFilter.GaussianBlur(1.5))),
                        ("low-resolution", base.resize((350, 91)).resize(base.size)),
                        ("dim", ImageEnhance.Contrast(ImageEnhance.Brightness(base).enhance(.55)).enhance(.5)),
                        ("rotated", base.rotate(5, expand=True, fillcolor="white"))]:
        add("degraded", image, formulas=[r"\frac{7}{8}+\sqrt{16}"], note=f"Synthetic {kind}; not a real photograph or handwriting sample.")
    # Small synthetic pen-style proxies; never label font rendering as real handwriting.
    import random
    rng = random.Random(7)
    italic_path = str(Path(FONT).with_name("DejaVuSans-Oblique.ttf"))
    italic = ImageFont.truetype(italic_path if Path(italic_path).exists() else FONT, 46)
    for equation in ["x + 2 = 5", "2x + 3 = 9"]:
        image = Image.new("RGB", (1000, 260), "white")
        draw = ImageDraw.Draw(image)
        x = 80
        for char in equation:
            draw.text((x, 80 + rng.randint(-5, 5)), char, font=italic, fill="#202020")
            x += int(draw.textlength(char, font=italic)) + 3
        add("stylized-equation", image, formulas=[equation], note="Jittered oblique font; synthetic handwriting proxy only, not a handwriting benchmark.")
    (ROOT / "manifest.json").write_text(json.dumps(samples, ensure_ascii=False, indent=2), encoding="utf8")
    print(json.dumps({"generated": len(samples), "manifest": str(ROOT / "manifest.json")}))


if __name__ == "__main__":
    generate()
