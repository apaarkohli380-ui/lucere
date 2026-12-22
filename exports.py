"""
exports.py - turning Lucere's text into good-looking files, and reading uploaded files.

Every document is first split into BLOCKS:
  ("heading", text)  ("bullet", text)  ("number", text)  ("para", text)  ("code", text)
Then each maker (Word, PDF, PowerPoint, Excel) draws the blocks in Lucere's style.
"""

import os
import re
from datetime import date
from xml.sax.saxutils import escape

from docx import Document
from docx.shared import Pt, RGBColor, Inches
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn as docx_qn

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Preformatted, HRFlowable, Table, TableStyle

from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side

from pptx import Presentation
from pptx.util import Inches as PInches, Pt as PPt, Emu
from pptx.dml.color import RGBColor as PRGB
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN, MSO_AUTO_SIZE
from pptx.oxml.ns import qn as pptx_qn

from pypdf import PdfReader


# Lucere's colours
INK = "1E1A16"
MUTED = "716859"
ACCENT = "E0452B"
PAPER = "F4EFE6"
SOFT = "FBE3DC"
LINE = "E2DBCC"


# ======================================================================
# 1. MATHS TO PLAIN TEXT (files cannot show $...$ maths)
# ======================================================================

SYMBOLS = {
    r"\times": "×", r"\div": "÷", r"\cdot": "·", r"\pm": "±", r"\leq": "≤", r"\le": "≤",
    r"\geq": "≥", r"\ge": "≥", r"\neq": "≠", r"\approx": "≈", r"\infty": "∞", r"\pi": "π",
    r"\theta": "θ", r"\alpha": "α", r"\beta": "β", r"\gamma": "γ", r"\Delta": "Δ",
    r"\delta": "δ", r"\lambda": "λ", r"\mu": "μ", r"\sigma": "σ", r"\omega": "ω",
    r"\rightarrow": "→", r"\Rightarrow": "⇒", r"\to": "→", r"\degree": "°", r"^\circ": "°",
    r"\circ": "°", r"\%": "%", r"\,": " ", r"\;": " ", r"\!": "", r"\quad": "  ",
    r"\left": "", r"\right": "", r"\displaystyle": "", r"\ldots": "…", r"\dots": "…",
    r"\sin": "sin ", r"\cos": "cos ", r"\tan": "tan ", r"\log": "log ", r"\ln": "ln ",
    r"\int": "∫", r"\partial": "∂", r"\nabla": "∇", r"\cdots": "⋯", r"\bigl": "", r"\bigr": "",
    r"\Bigl": "", r"\Bigr": "", r"\big": "", r"\Big": "", r"\prime": "′",
    r"\Sigma": "Σ", r"\sum": "Σ", r"\phi": "φ", r"\rho": "ρ", r"\tau": "τ", r"\epsilon": "ε",
}
SUPERSCRIPTS = str.maketrans("0123456789+-abcdefghijklmnoprstuvwxyz", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ")
SUBSCRIPTS = str.maketrans("0123456789+-aehiklmnopstx", "₀₁₂₃₄₅₆₇₈₉₊₋ₐₑₕᵢₖₗₘₙₒₚₛₜₓ")
SUB_OK = set("0123456789+-aehiklmnopstx")
SUP_OK = set("0123456789+-abcdefghijklmnoprstuvwxyz")


def small_script(text, allowed, table, marker):
    """x² style if every character has a small version, otherwise x^(...) style."""
    if text and all(ch in allowed for ch in text):
        return text.translate(table)
    return marker + "(" + text + ")"


def maths_to_text(maths):
    text = maths.replace("\\boxed", "")
    for fraction, symbol in ((r"\frac{1}{2}", "½"), (r"\frac{1}{3}", "⅓"), (r"\frac{1}{4}", "¼"), (r"\frac{3}{4}", "¾")):
        text = text.replace(fraction, symbol).replace(fraction.replace("frac", "tfrac"), symbol)
    for _ in range(3):   # repeat for fractions inside fractions
        text = re.sub(r"\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}", r"(\1)/(\2)", text)
    text = re.sub(r"\\sqrt\{([^{}]*)\}", r"√(\1)", text)
    text = re.sub(r"\\vec\{([^{}]*)\}", lambda m: m.group(1) + "\u20d7", text)
    text = re.sub(r"\\(?:text|mathrm|mathbf|operatorname|boxed|mathit)\{([^{}]*)\}", r"\1", text)
    for command in sorted(SYMBOLS, key=len, reverse=True):
        text = text.replace(command, SYMBOLS[command])
    text = re.sub(r"\^\{([^{}]+)\}", lambda m: small_script(m.group(1).replace(" ", ""), SUP_OK, SUPERSCRIPTS, "^"), text)
    text = re.sub(r"\^([0-9n])", lambda m: m.group(1).translate(SUPERSCRIPTS), text)
    text = re.sub(r"_\{([^{}]+)\}", lambda m: small_script(m.group(1).replace(" ", ""), SUB_OK, SUBSCRIPTS, "_"), text)
    text = re.sub(r"_([0-9a-z])", lambda m: small_script(m.group(1), SUB_OK, SUBSCRIPTS, "_"), text)
    text = text.replace("{", "").replace("}", "").replace("\\", "")
    text = re.sub(r"\(\(([^()]*)\)\)", r"(\1)", text)
    text = re.sub(r"\(([A-Za-z0-9.]+)\)/\(([A-Za-z0-9.]+)\)", r"\1/\2", text)
    text = re.sub(r"/\(([A-Za-z0-9.]+)\)", r"/\1", text)
    text = re.sub(r"([ΔδθαβγλμσωπφρτΣ]) (?=[A-Za-z])", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def plain_maths(text):
    """Turn $...$ and $$...$$ maths into readable text like ½at²."""
    text = re.sub(r"\$\$(.+?)\$\$", lambda m: maths_to_text(m.group(1)), text, flags=re.S)
    text = re.sub(r"\\\[(.+?)\\\]", lambda m: maths_to_text(m.group(1)), text, flags=re.S)
    text = re.sub(r"\\\((.+?)\\\)", lambda m: maths_to_text(m.group(1)), text, flags=re.S)
    return re.sub(r"\$([^$\n]+?)\$", lambda m: maths_to_text(m.group(1)), text)


# ======================================================================
# 2. SPLITTING TEXT INTO BLOCKS
# ======================================================================

def clean_text(text):
    """Remove invisible control characters that break Word, PowerPoint and Excel files."""
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]", "", str(text))


def parse_blocks(body):
    blocks = []
    body = clean_text(body)
    in_code = False
    code_lines = []
    for raw in plain_maths(body).split("\n"):
        line = raw.rstrip()
        if line.strip().startswith("```"):
            if in_code:
                blocks.append(("code", "\n".join(code_lines)))
                code_lines = []
            in_code = not in_code
            continue
        if in_code:
            code_lines.append(line)
            continue

        text = line.strip()
        if not text or re.match(r"^(-{3,}|\*{3,}|_{3,})$", text):
            continue
        heading = re.match(r"^#{1,6}\s+(.*)$", text)
        bold_line = re.match(r"^\*\*([^*]+)\*\*:?$", text)
        bullet = re.match(r"^[-*•]\s+(.*)$", text)
        number = re.match(r"^\d+[.)]\s+(.*)$", text)
        if heading:
            blocks.append(("heading", heading.group(1).replace("**", "").strip()))
        elif bold_line:
            blocks.append(("heading", bold_line.group(1).strip().rstrip(":")))
        elif bullet:
            blocks.append(("bullet", bullet.group(1).strip()))
        elif number:
            blocks.append(("number", number.group(1).strip()))
        elif text.startswith("|"):
            cells = [cell.strip().replace("**", "") for cell in text.strip("|").split("|")]
            if all(re.match(r"^:?-{2,}:?$", cell) for cell in cells if cell):
                continue
            # Rows next to each other make one table
            if blocks and blocks[-1][0] == "table":
                blocks[-1][1].append(cells)
            else:
                blocks.append(("table", [cells]))
        else:
            blocks.append(("para", text))
    if code_lines:
        blocks.append(("code", "\n".join(code_lines)))
    return blocks


def bold_pieces(text):
    """'a **b** c' -> [('a ', False), ('b', True), (' c', False)]"""
    pieces = []
    for index, piece in enumerate(text.split("**")):
        if piece:
            pieces.append((piece, index % 2 == 1))
    return pieces


def short_point(text, limit=240):
    """Cut a long point at a word boundary, so it fits on a slide."""
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    if cut.count("**") % 2 == 1:
        cut = cut + "**"
    return cut + "…"


def slide_sections(title, body):
    """Split a document into slides. Each heading starts a new slide.
    Each point is {"kind": "bullet" | "number" | "para", "text": ...}.
    A slide can also hold a table: {"table": rows}."""
    sections = []
    current = None
    for kind, value in parse_blocks(body):
        if kind == "heading":
            if not sections and value.strip().lower() == title.strip().lower():
                continue   # the title written again at the top
            current = {"heading": value, "points": []}
            sections.append(current)
            continue
        if kind == "code":
            continue
        if current is None:
            current = {"heading": title, "points": []}
            sections.append(current)
        if kind == "table":
            if not current["points"] and not current.get("table"):
                current["table"] = value[:9]   # the heading's own slide becomes the table slide
            else:
                sections.append({"heading": current["heading"], "points": [], "table": value[:9]})
            current = {"heading": current["heading"] + " (continued)", "points": []}
            sections.append(current)
        else:
            current["points"].append({"kind": kind, "text": short_point(value)})

    slides = []
    for section in sections:
        if section.get("table"):
            slides.append({"heading": section["heading"], "points": [], "table": section["table"]})
            continue
        points = section["points"]
        if not points:
            if not section["heading"].endswith("(continued)"):
                slides.append({"heading": section["heading"], "points": []})
            continue
        total = sum(len(p["text"]) for p in points)
        # Up to 8 short points fit; otherwise at most 6 points or about 600 characters per slide
        if len(points) <= 8 and total < 350:
            groups = [points]
        else:
            groups = []
            group = []
            size = 0
            for point in points:
                if group and (len(group) == 6 or size + len(point["text"]) > 520):
                    groups.append(group)
                    group = []
                    size = 0
                group.append(point)
                size += len(point["text"])
            groups.append(group)
        for index, group in enumerate(groups):
            heading = section["heading"] + (" (continued)" if index else "")
            slides.append({"heading": heading, "points": group})
    return slides[:60]


def today_text():
    return date.today().strftime("%d %B %Y").lstrip("0")


# ======================================================================
# 3. WORD
# ======================================================================

def word_runs(paragraph, text, size=None, color=None):
    for piece, is_bold in bold_pieces(text):
        run = paragraph.add_run(piece)
        run.bold = is_bold
        if size:
            run.font.size = Pt(size)
        if color:
            run.font.color.rgb = RGBColor.from_string(color)


def style_font(style, name, size, color, bold=False):
    style.font.name = name
    style.font.size = Pt(size)
    style.font.bold = bold
    style.font.color.rgb = RGBColor.from_string(color)
    rpr = style.element.get_or_add_rPr()
    fonts = rpr.find(docx_qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        rpr.append(fonts)
    for key in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        fonts.set(docx_qn(key), name)
    # Theme fonts would override our font, so remove them
    for key in ("w:asciiTheme", "w:hAnsiTheme", "w:eastAsiaTheme", "w:cstheme"):
        if fonts.get(docx_qn(key)) is not None:
            del fonts.attrib[docx_qn(key)]


def word_table(doc, rows):
    columns = max(len(row) for row in rows)
    table = doc.add_table(rows=0, cols=columns)
    table.style = "Table Grid"
    for r, row in enumerate(rows):
        cells = table.add_row().cells
        for c in range(columns):
            paragraph = cells[c].paragraphs[0]
            run = paragraph.add_run(row[c] if c < len(row) else "")
            run.font.size = Pt(10)
            if r == 0:
                run.bold = True
                run.font.color.rgb = RGBColor.from_string("FFFFFF")
                shading = OxmlElement("w:shd")
                shading.set(docx_qn("w:val"), "clear")
                shading.set(docx_qn("w:fill"), ACCENT)
                cells[c]._tc.get_or_add_tcPr().append(shading)
    doc.add_paragraph()


def make_word(title, body, path):
    doc = Document()
    section = doc.sections[0]
    section.left_margin = section.right_margin = Inches(1)
    section.top_margin = section.bottom_margin = Inches(0.9)

    style_font(doc.styles["Normal"], "Calibri", 11, INK)
    doc.styles["Normal"].paragraph_format.space_after = Pt(6)
    doc.styles["Normal"].paragraph_format.line_spacing = 1.15
    style_font(doc.styles["Title"], "Georgia", 28, INK)
    style_font(doc.styles["Heading 1"], "Georgia", 16, ACCENT)
    style_font(doc.styles["Heading 2"], "Calibri", 12, INK, bold=True)
    title_ppr = doc.styles["Title"].element.find(docx_qn("w:pPr"))
    if title_ppr is not None:
        border = title_ppr.find(docx_qn("w:pBdr"))
        if border is not None:
            title_ppr.remove(border)   # the default blue line under the title
    doc.styles["Heading 1"].paragraph_format.space_before = Pt(16)
    doc.styles["Heading 1"].paragraph_format.space_after = Pt(4)

    # Title, then a small line with the date
    heading = doc.add_paragraph(title, style="Title")
    heading.paragraph_format.space_after = Pt(2)
    byline = doc.add_paragraph()
    word_runs(byline, "Made with Lucere  ·  " + today_text(), size=9, color=MUTED)
    byline.paragraph_format.space_after = Pt(14)

    blocks = parse_blocks(body)
    if blocks and blocks[0][0] == "heading" and blocks[0][1].lower() == title.lower():
        blocks = blocks[1:]

    number = 0
    for kind, text in blocks:
        number = number + 1 if kind == "number" else 0
        if kind == "heading":
            doc.add_paragraph(text, style="Heading 1")
        elif kind == "bullet":
            paragraph = doc.add_paragraph(style="List Bullet")
            if re.match(r"^[A-D]\)", text):
                paragraph.paragraph_format.left_indent = Inches(0.55)
            word_runs(paragraph, text)
        elif kind == "number":
            # Numbers written by hand, so every list starts again at 1
            paragraph = doc.add_paragraph()
            paragraph.paragraph_format.left_indent = Inches(0.3)
            paragraph.paragraph_format.first_line_indent = Inches(-0.25)
            paragraph.paragraph_format.space_after = Pt(3)
            word_runs(paragraph, f"{number}.  " + text)
        elif kind == "table":
            word_table(doc, text)
        elif kind == "code":
            paragraph = doc.add_paragraph()
            run = paragraph.add_run(text)
            run.font.name = "Consolas"
            run.font.size = Pt(9.5)
            shading = OxmlElement("w:shd")
            shading.set(docx_qn("w:val"), "clear")
            shading.set(docx_qn("w:fill"), "F4EFE6")
            paragraph._p.get_or_add_pPr().append(shading)
        else:
            word_runs(doc.add_paragraph(), text)

    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    word_runs(footer, "Lucere", size=8, color=MUTED)
    doc.save(path)


# ======================================================================
# 4. PDF
# ======================================================================

def pdf_fonts():
    """Use a font that can show symbols like π and →. Falls back to Helvetica."""
    choices = [
        ("/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
        ("/Library/Fonts/Arial.ttf", "/Library/Fonts/Arial Bold.ttf"),
        ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
    ]
    for regular, bold in choices:
        if os.path.exists(regular) and os.path.exists(bold):
            try:
                if "LucereSans" not in pdfmetrics.getRegisteredFontNames():
                    pdfmetrics.registerFont(TTFont("LucereSans", regular))
                    pdfmetrics.registerFont(TTFont("LucereSans-Bold", bold))
                    pdfmetrics.registerFontFamily("LucereSans", normal="LucereSans", bold="LucereSans-Bold",
                                                  italic="LucereSans", boldItalic="LucereSans-Bold")
                return "LucereSans", "LucereSans-Bold"
            except Exception as error:
                print(f"PDF font problem: {error}")
    return "Helvetica", "Helvetica-Bold"


def pdf_serif():
    """A serif font for titles and headings, like Georgia in Word."""
    choices = [
        ("/System/Library/Fonts/Supplemental/Georgia.ttf", "/System/Library/Fonts/Supplemental/Georgia Bold.ttf"),
        ("/Library/Fonts/Georgia.ttf", "/Library/Fonts/Georgia Bold.ttf"),
        ("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"),
    ]
    for regular, bold in choices:
        if os.path.exists(regular) and os.path.exists(bold):
            try:
                if "LucereSerif" not in pdfmetrics.getRegisteredFontNames():
                    pdfmetrics.registerFont(TTFont("LucereSerif", regular))
                    pdfmetrics.registerFont(TTFont("LucereSerif-Bold", bold))
                return "LucereSerif", "LucereSerif-Bold"
            except Exception as error:
                print(f"PDF font problem: {error}")
    return "Times-Roman", "Times-Bold"


def pdf_markup(text):
    html = ""
    for piece, is_bold in bold_pieces(escape(text)):
        html += f"<b>{piece}</b>" if is_bold else piece
    return html


def make_pdf(title, body, path):
    regular, bold = pdf_fonts()
    serif, serif_bold = pdf_serif()
    ink = colors.HexColor("#" + INK)
    muted = colors.HexColor("#" + MUTED)
    accent = colors.HexColor("#" + ACCENT)

    title_style = ParagraphStyle("t", fontName=serif, fontSize=28, leading=33, textColor=ink, spaceAfter=4)
    byline_style = ParagraphStyle("by", fontName=regular, fontSize=9, textColor=muted, spaceAfter=8)
    heading_style = ParagraphStyle("h", fontName=serif_bold, fontSize=14.5, leading=19, textColor=accent,
                                   spaceBefore=14, spaceAfter=5)
    body_style = ParagraphStyle("b", fontName=regular, fontSize=10.5, leading=15.5, textColor=ink, spaceAfter=6)
    bullet_style = ParagraphStyle("li", parent=body_style, leftIndent=16, bulletIndent=4, spaceAfter=3)
    code_style = ParagraphStyle("c", fontName="Courier", fontSize=8.8, leading=11.5, textColor=ink,
                                backColor=colors.HexColor("#" + PAPER), borderPadding=6,
                                spaceBefore=4, spaceAfter=10)

    story = [Paragraph(escape(title), title_style),
             Paragraph("Made with Lucere  ·  " + today_text(), byline_style),
             HRFlowable(width="100%", thickness=1.2, color=accent, spaceBefore=2, spaceAfter=12)]

    blocks = parse_blocks(body)
    if blocks and blocks[0][0] == "heading" and blocks[0][1].lower() == title.lower():
        blocks = blocks[1:]

    number = 0
    for kind, text in blocks:
        if kind != "number":
            number = 0
        if kind == "heading":
            story.append(Paragraph(pdf_markup(text), heading_style))
        elif kind == "bullet":
            story.append(Paragraph(pdf_markup(text), bullet_style, bulletText="•"))
        elif kind == "number":
            number += 1
            story.append(Paragraph(pdf_markup(text), bullet_style, bulletText=f"{number}."))
        elif kind == "code":
            story.append(Preformatted(text, code_style))
        elif kind == "table":
            columns = max(len(row) for row in text)
            cell_style = ParagraphStyle("cell", parent=body_style, fontSize=9.5, leading=12.5, spaceAfter=0)
            head_style = ParagraphStyle("head", parent=cell_style, fontName=bold, textColor=colors.white)
            data = []
            for r, row in enumerate(text):
                cells = list(row) + [""] * (columns - len(row))
                data.append([Paragraph(escape(cell), head_style if r == 0 else cell_style) for cell in cells])
            table = Table(data, colWidths=[(A4[0] - 4 * cm) / columns] * columns, repeatRows=1)
            table.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), accent),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#FBF8F2")]),
                ("LINEBELOW", (0, 0), (-1, -1), 0.5, colors.HexColor("#" + LINE)),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]))
            story.append(table)
            story.append(Spacer(1, 10))
        else:
            story.append(Paragraph(pdf_markup(text), body_style))

    def page_footer(canvas, document):
        canvas.saveState()
        canvas.setStrokeColor(colors.HexColor("#" + LINE))
        canvas.line(2 * cm, 1.5 * cm, A4[0] - 2 * cm, 1.5 * cm)
        canvas.setFont(regular, 8)
        canvas.setFillColor(muted)
        canvas.drawString(2 * cm, 1.05 * cm, "Lucere")
        canvas.drawRightString(A4[0] - 2 * cm, 1.05 * cm, f"Page {document.page}")
        canvas.restoreState()

    pdf = SimpleDocTemplate(path, pagesize=A4, leftMargin=2 * cm, rightMargin=2 * cm,
                            topMargin=2 * cm, bottomMargin=2.2 * cm, title=title, author="Lucere")
    pdf.build(story, onFirstPage=page_footer, onLaterPages=page_footer)


# ======================================================================
# 5. POWERPOINT
# ======================================================================

def rgb(hex_text):
    return PRGB.from_string(hex_text)


def add_box(slide, left, top, width, height, color):
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, PInches(left), PInches(top), PInches(width), PInches(height))
    shape.fill.solid()
    shape.fill.fore_color.rgb = rgb(color)
    shape.line.fill.background()
    shape.shadow.inherit = False
    return shape


def add_text(slide, left, top, width, height, text, size, color, font="Calibri", bold=False):
    box = slide.shapes.add_textbox(PInches(left), PInches(top), PInches(width), PInches(height))
    frame = box.text_frame
    frame.word_wrap = True
    frame.margin_left = frame.margin_right = 0
    paragraph = frame.paragraphs[0]
    for piece, is_bold in bold_pieces(text):
        run = paragraph.add_run()
        run.text = piece
        run.font.size = PPt(size)
        run.font.bold = bold or is_bold
        run.font.name = font
        run.font.color.rgb = rgb(color)
    return frame


def set_bullet(paragraph, numbered=False):
    """Give a paragraph a red bullet (or number) with a hanging indent."""
    p_pr = paragraph._p.get_or_add_pPr()
    p_pr.set("marL", str(Emu(PInches(0.48 if numbered else 0.38))))
    p_pr.set("indent", str(-Emu(PInches(0.42 if numbered else 0.32))))
    color = p_pr.makeelement(pptx_qn("a:buClr"), {})
    color.append(color.makeelement(pptx_qn("a:srgbClr"), {"val": ACCENT}))
    p_pr.append(color)
    if numbered:
        p_pr.append(p_pr.makeelement(pptx_qn("a:buFont"), {"typeface": "Calibri"}))
        p_pr.append(p_pr.makeelement(pptx_qn("a:buAutoNum"), {"type": "arabicPeriod"}))
    else:
        p_pr.append(p_pr.makeelement(pptx_qn("a:buChar"), {"char": "•"}))


def paint_background(slide, color):
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = rgb(color)


def slide_footer(slide, number):
    add_text(slide, 0.8, 6.95, 4, 0.3, "Lucere", 10, MUTED)
    add_text(slide, 11.0, 6.95, 1.53, 0.3, str(number), 10, MUTED).paragraphs[0].alignment = PP_ALIGN.RIGHT


def make_slides(title, body, path):
    deck = Presentation()
    deck.slide_width = PInches(13.333)
    deck.slide_height = PInches(7.5)
    blank = deck.slide_layouts[6]

    # Title slide: paper background, red band on the left, big serif title
    first = deck.slides.add_slide(blank)
    paint_background(first, PAPER)
    add_box(first, 0, 0, 0.45, 7.5, ACCENT)
    frame = add_text(first, 1.3, 2.2, 10.8, 2.4, title, 46, INK, font="Georgia")
    frame.vertical_anchor = MSO_ANCHOR.BOTTOM
    add_box(first, 1.3, 4.85, 1.2, 0.07, ACCENT)
    add_text(first, 1.3, 5.1, 10, 0.5, "Made with Lucere  ·  " + today_text(), 16, MUTED)

    slides = slide_sections(title, body)

    # One text size for the whole deck, so slides look consistent (18pt at the smallest)
    def needed_size(points):
        total = sum(len(p["text"]) for p in points)
        return 24 if total <= 280 else 20 if total <= 420 else 18
    sizes = [needed_size(s["points"]) for s in slides if s["points"]]
    deck_size = min(sizes) if sizes else 24

    number = 1
    for section in slides:
        slide = deck.slides.add_slide(blank)
        number += 1
        points = section["points"]
        heading_text = section["heading"]
        heading_size = 34 if len(heading_text) <= 45 else 28 if len(heading_text) <= 80 else 24
        long_heading = len(heading_text) > 45

        if section.get("table"):
            paint_background(slide, PAPER)
            add_box(slide, 0.8, 0.72, 0.9, 0.07, ACCENT)
            add_text(slide, 0.8, 0.9, 11.7, 1.1, heading_text, heading_size, INK, font="Georgia")
            rows = section["table"]
            columns = max(len(row) for row in rows)
            top = 2.6 if long_heading else 2.15
            shape = slide.shapes.add_table(len(rows), columns, PInches(0.8), PInches(top),
                                           PInches(11.7), PInches(0.5 * len(rows)))
            for r, row in enumerate(rows):
                for c in range(columns):
                    cell = shape.table.cell(r, c)
                    cell.text = row[c] if c < len(row) else ""
                    cell.fill.solid()
                    cell.fill.fore_color.rgb = rgb(ACCENT if r == 0 else ("FFFFFF" if r % 2 else "FBF8F2"))
                    for paragraph in cell.text_frame.paragraphs:
                        for run in paragraph.runs:
                            run.font.size = PPt(16 if len(rows) <= 6 else 13)
                            run.font.bold = r == 0
                            run.font.color.rgb = rgb("FFFFFF" if r == 0 else INK)
            slide_footer(slide, number)
            continue

        if not points:
            # A section divider slide
            paint_background(slide, SOFT)
            add_box(slide, 0.8, 3.0, 1.0, 0.07, ACCENT)
            add_text(slide, 0.8, 3.2, 11.7, 1.6, heading_text, 40, INK, font="Georgia")
            slide_footer(slide, number)
            continue

        paint_background(slide, PAPER)
        add_box(slide, 0.8, 0.72, 0.9, 0.07, ACCENT)
        heading = add_text(slide, 0.8, 0.9, 11.7, 1.5, heading_text, heading_size, INK, font="Georgia")
        heading.vertical_anchor = MSO_ANCHOR.TOP

        # Few short points: bigger text, centred in the space
        total = sum(len(p["text"]) for p in points)
        sparse = len(points) <= 3 and total <= 220
        size = 28 if sparse else deck_size
        top = 2.6 if long_heading else 2.15
        box = slide.shapes.add_textbox(PInches(0.8), PInches(top), PInches(11.7), PInches(6.75 - top))
        frame = box.text_frame
        frame.word_wrap = True
        if sparse:
            frame.vertical_anchor = MSO_ANCHOR.MIDDLE

        count = 0
        for index, point in enumerate(points):
            paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
            paragraph.space_after = PPt(14 if sparse else 10)
            is_intro = point["kind"] == "para"
            for piece, is_bold in bold_pieces(point["text"]):
                run = paragraph.add_run()
                run.text = piece
                run.font.size = PPt(size - 2 if is_intro and not sparse else size)
                run.font.bold = is_bold
                run.font.name = "Calibri"
                run.font.color.rgb = rgb(MUTED if is_intro else INK)
            if point["kind"] == "number":
                count += 1
                set_bullet(paragraph, numbered=True)
            elif not is_intro:
                set_bullet(paragraph)
        slide_footer(slide, number)

    deck.save(path)


# ======================================================================
# 6. EXCEL
# ======================================================================

def make_excel(title, body, path, rows=None):
    """Flashcards and quizzes become a table. Other documents: one block per row."""
    book = Workbook()
    sheet = book.active
    sheet.title = "Lucere"
    sheet.sheet_view.showGridLines = False

    sheet["A1"] = title
    sheet["A1"].font = Font(name="Georgia", size=18, color=INK)
    sheet["A2"] = "Made with Lucere  ·  " + today_text()
    sheet["A2"].font = Font(size=9, color=MUTED)

    if not rows:
        rows = [["Type", "Text"]]
        for kind, value in parse_blocks(body):
            if kind == "table":
                for row in value:
                    rows.append(["Table", "   |   ".join(row)])
            else:
                rows.append([kind.capitalize(), value.replace("**", "")])

    thin = Side(style="thin", color=LINE)
    for r, row in enumerate(rows, start=4):
        for c, value in enumerate(row, start=1):
            cell = sheet.cell(row=r, column=c, value=plain_maths(str(value)).replace("**", ""))
            cell.alignment = Alignment(wrap_text=True, vertical="top")
            cell.border = Border(bottom=thin)
            if r == 4:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor=ACCENT)
                cell.alignment = Alignment(vertical="center")
            elif r % 2 == 1:
                cell.fill = PatternFill("solid", fgColor="FBF8F2")

    if rows[0] == ["Type", "Text"]:
        widths = [14, 80]
    elif rows[0] == ["Front", "Back"]:
        widths = [35, 55]
    else:
        widths = [44, 24, 24, 24, 24, 10, 44]
    for index, width in enumerate(widths):
        sheet.column_dimensions["ABCDEFG"[index]].width = width
    sheet.freeze_panes = "A5"
    # Print on one page width, sideways
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    book.save(path)


# ======================================================================
# 7. READING UPLOADED FILES
# ======================================================================

def read_upload(file):
    """Return the text inside an uploaded file, or raise ValueError with a message."""
    name = (file.filename or "").lower()
    if name.endswith((".txt", ".md", ".csv", ".py", ".js", ".html", ".css", ".json")):
        return file.read().decode("utf-8", errors="ignore")
    if name.endswith(".docx"):
        doc = Document(file)
        lines = [paragraph.text for paragraph in doc.paragraphs]
        for table in doc.tables:
            for row in table.rows:
                lines.append("  |  ".join(cell.text for cell in row.cells))
        return "\n".join(lines)
    if name.endswith(".pdf"):
        reader = PdfReader(file)
        return "\n".join((page.extract_text() or "") for page in reader.pages)
    if name.endswith(".pptx"):
        deck = Presentation(file)
        lines = []
        for number, slide in enumerate(deck.slides, start=1):
            lines.append(f"Slide {number}")
            for shape in slide.shapes:
                if shape.has_text_frame:
                    lines.append(shape.text_frame.text)
        return "\n".join(lines)
    raise ValueError("Please choose a PDF, Word, PowerPoint or text file.")
