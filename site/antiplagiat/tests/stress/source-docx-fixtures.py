#!/usr/bin/env python3
"""Build a deterministic layout matrix, with no names or student material."""
import argparse
import json
import random
import struct
import zlib
from pathlib import Path

from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION_START
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt


def png(path, seed):
    def chunk(kind, raw):
        return struct.pack('>I', len(raw)) + kind + raw + struct.pack('>I', zlib.crc32(kind + raw))
    width, height = 80 + seed % 29, 48 + seed % 25
    rgb = bytes(((33 + seed) % 256, (59 + 3 * seed) % 256, (142 + seed) % 256))
    content = b'\x89PNG\r\n\x1a\n'
    content += chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
    content += chunk(b'IDAT', zlib.compress((b'\0' + rgb * width) * height))
    content += chunk(b'IEND', b'')
    path.write_bytes(content)
    return width, height


SIZES = [(8.5, 11), (11, 8.5), (8.2677, 11.6929), (8.5, 14)]
LABELS = ['short-cover', 'explicit-pages', 'mixed-paper', 'flowing-text',
          'tables-and-picture', 'long-table', 'running-headers', 'landscape-table',
          'nested-table', 'page-fields']


def make(index, directory):
    rng = random.Random(144_2026 + index)
    mode = index % len(LABELS)
    doc = Document()
    sect = doc.sections[0]
    letter = 0 if mode not in (7,) else 1
    markers, per_page, images = [], [], []
    key = f'Z{index:03}'
    serial = 0
    sizes = [letter]
    has_page_field = False
    expected_explicit = mode in (0, 1, 2, 4, 6, 7, 8, 9)

    def geometry(s, size):
        w, h = SIZES[size]
        s.orientation = WD_ORIENT.LANDSCAPE if w > h else WD_ORIENT.PORTRAIT
        s.page_width, s.page_height = Inches(w), Inches(h)
        s.left_margin = Inches(rng.uniform(.74, 1.04))
        s.right_margin = Inches(rng.uniform(.74, 1.04))
        s.top_margin = s.bottom_margin = Inches(.72)

    def mark():
        nonlocal serial
        serial += 1
        value = key + f'X{serial:04}Q'
        markers.append(value)
        return value

    def para(text='', parent=doc):
        token = mark()
        par = parent.add_paragraph(token + ' ' + text)
        par.paragraph_format.space_after = Pt(rng.choice((4, 6, 8, 10)))
        return token, par

    def table(rows, cols):
        t = doc.add_table(rows=rows, cols=cols)
        t.style = 'Table Grid'
        for i, row in enumerate(t.rows):
            row.cells[0].text = mark()
            for j, cell in enumerate(row.cells[1:], 1):
                cell.text = f'Ячейка {i + 1}.{j}: {index + j}'
            if i == 0:
                row._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
        return t

    geometry(sect, letter)
    title, p = para('Учебный макет №' + str(index) + ' «Проверка оформления»')
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.runs[0].font.size = Pt(rng.randrange(17, 26))
    p.runs[0].bold = True
    per_page.append(title)
    if mode == 0:
        para('Места и даты вымышлены. Цитата «содержимое без правок».')
    elif mode == 1:
        for j in range(rng.randrange(2, 6)):
            doc.add_page_break()
            sizes.append(letter)
            per_page.append(para(f'Явный разрыв страницы {j + 1}')[0])
    elif mode == 2:
        variants = [1, rng.choice((2, 3)), 0]
        for j, size in enumerate(variants[:rng.choice((2, 3))]):
            now = doc.add_section(WD_SECTION_START.NEW_PAGE)
            geometry(now, size); sizes.append(size)
            per_page.append(para(f'Раздел со своим форматом бумаги {j + 1}')[0])
    elif mode == 3:
        for j in range(rng.randrange(48, 101)):
            para(('Длинный абзац с переносом в браузере. ' * rng.randrange(3, 10)).strip())
    elif mode in (4, 5, 7):
        if mode in (4, 5):
            f = directory / f'{key}.png'
            images.append(png(f, index))
            doc.add_picture(str(f), width=Inches(rng.uniform(3.2, 4.9)))
            f.unlink()
        rows = rng.randrange(45, 99) if mode == 5 else rng.randrange(5, 11)
        table(rows, rng.randrange(5, 9) if mode == 7 else rng.randrange(2, 5))
        para('После таблицы.')
    elif mode in (6, 9):
        sect.different_first_page_header_footer = True
        sect.first_page_header.paragraphs[0].text = key + 'TOPFIRST'
        sect.first_page_footer.paragraphs[0].text = key + 'BOTTOMFIRST'
        sect.header.paragraphs[0].text = key + 'TOPNEXT'
        footer = sect.footer.paragraphs[0]
        footer.text = key + 'BOTTOMNEXT'
        if mode == 9:
            has_page_field = True
            if (index // 10) % 2:
                field = OxmlElement('w:fldSimple')
                field.set(qn('w:instr'), rng.choice(('PAGE', 'NUMPAGES', 'SECTIONPAGES')))
                footer._p.append(field)
            else:
                start = OxmlElement('w:fldChar'); start.set(qn('w:fldCharType'), 'begin')
                footer.add_run()._r.append(start)
                for fragment in ('SEC', 'TIONPAGES'):
                    node = OxmlElement('w:instrText'); node.text = fragment
                    footer.add_run()._r.append(node)
                stop = OxmlElement('w:fldChar'); stop.set(qn('w:fldCharType'), 'end')
                footer.add_run()._r.append(stop)
        for j in range(rng.randrange(2, 5)):
            doc.add_page_break()
            sizes.append(letter)
            per_page.append(para(f'Основная страница {j + 1}')[0])
    elif mode == 8:
        outer = table(rng.randrange(2, 5), 2)
        nested = outer.cell(0, 1).add_table(rows=2, cols=2)
        for row in nested.rows:
            for cell in row.cells:
                cell.text = mark()
        para('Текст после вложенной таблицы.')

    file = directory / f'{key}.docx'
    doc.save(file)
    return dict(id=f'source-{index:03}', mode=LABELS[mode], width=[360, 390, 768, 1280][(index // 3) % 4],
                document=file.name, markers=markers, paper=[[round(w * 72), round(h * 72)] for w, h in map(SIZES.__getitem__, sizes)],
                explicit=expected_explicit, perPage=per_page, images=images,
                running=mode in (6, 9), field=has_page_field, stamp=key)


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('--start', type=int, required=True)
    args.add_argument('--count', type=int, required=True)
    args.add_argument('--output', type=Path, required=True)
    opts = args.parse_args()
    if not (0 <= opts.start < 200 and 0 < opts.count <= 200 - opts.start):
        args.error('expected 0 ≤ start < 200 and 1 ≤ count ≤ 200 - start')
    opts.output.mkdir(parents=True, exist_ok=True)
    print(json.dumps([make(i, opts.output) for i in range(opts.start, opts.start + opts.count)]))
