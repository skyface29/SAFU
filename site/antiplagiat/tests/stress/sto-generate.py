#!/usr/bin/env python3
"""Generate exactly 800 addressable fictional STO cases, in caller-selected shards."""
import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import struct
import zlib

from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor

KINDS = [
    ('referat', 'РЕФЕРАТ'),
    ('esse', 'ЭССЕ'),
    ('kontrol', 'КОНТРОЛЬНАЯ РАБОТА'),
    ('rgr', 'РАСЧЕТНО-ГРАФИЧЕСКАЯ РАБОТА'),
    ('kursovaya', 'КУРСОВАЯ РАБОТА'),
    ('kproekt', 'КУРСОВОЙ ПРОЕКТ'),
    ('laba', 'ЛАБОРАТОРНАЯ РАБОТА'),
    ('prakt', 'ПРАКТИЧЕСКАЯ РАБОТА'),
    ('doklad', 'ДОКЛАД'),
    ('referat', 'РЕФЕРАТ'),
]
SHAPES = ('merged-table', 'oversized-image', 'math', 'landscape', 'bookmarked-link',
          'comments', 'typography', 'appendix', 'numeric-layout', 'tall-table')
COVERS = ('new', 'paragraphs', 'table-city-out', 'ambiguous', 'framed-source',
          'table-no-city', 'table-city-in', 'mixed-cover-table')
A4 = (210, 297)
TOTAL = 800


def make_png(seed, wide):
    """Small valid RGB content, no dependency on an image service or Pillow."""
    width, height = (104 + seed % 19, 62) if wide else (61, 110 + seed % 23)
    values = bytes((60 + seed % 70, 114, 191))
    rows = []
    for y in range(height):
        points = bytearray(b'\x00')
        for x in range(width):
            points.extend(values if abs(y - (x * height // width + seed % 9)) < 3 else b'\xf1\xf4\xf9')
        rows.append(points)

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))

    return (b'\x89PNG\r\n\x1a\n' +
            chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) +
            chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b''))


def page_size(section, landscape=False):
    section.orientation = WD_ORIENT.LANDSCAPE if landscape else WD_ORIENT.PORTRAIT
    w, h = A4[::-1] if landscape else A4
    section.page_width, section.page_height = Mm(w), Mm(h)


def styled(d, text, seed, paragraph=None):
    p = paragraph if paragraph is not None else d.add_paragraph()
    p.alignment = [WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.CENTER][seed % 3]
    p.paragraph_format.space_before = Pt(2 + seed % 10)
    p.paragraph_format.space_after = Pt(4 + seed % 13)
    p.paragraph_format.line_spacing = [0.85, 1, 1.15][seed % 3]
    p.paragraph_format.first_line_indent = Mm(2 + seed % 6)
    r = p.add_run(text)
    r.font.name = ['Arial', 'Calibri', 'Liberation Serif'][seed % 3]
    r.font.size = Pt(9 + seed % 8)
    r.font.color.rgb = RGBColor(0x43, 0x31, 0x64)
    return p


def formula(p, token):
    p._p.append(parse_xml('<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
                          '<m:f><m:num><m:r><m:t>' + token + '</m:t></m:r></m:num>'
                          '<m:den><m:r><m:t>17</m:t></m:r></m:den></m:f></m:oMath>'))


def cover(d, style, title, topic, token):
    rows = ['Учебный синтетический университет', title, 'На тему: ' + topic,
            'Выполнил: Макетов Аркадий Гипотетикович', 'Руководитель: Примеров Пётр Примерович']
    city = 'Архангельск 2026'

    if style == 'new':
        return
    if style in ('table-city-out', 'table-no-city', 'table-city-in', 'mixed-cover-table'):
        table = d.add_table(rows=0, cols=1)
        if style == 'mixed-cover-table':
            rows.append('Авторский фрагмент ' + token + ' не входит в поля шаблона.')
        if style in ('table-city-in', 'mixed-cover-table'):
            rows.append(city)
        for label in rows:
            table.add_row().cells[0].text = label
    else:
        for i, label in enumerate(rows):
            styled(d, label, i).alignment = WD_ALIGN_PARAGRAPH.CENTER
    if style in ('paragraphs', 'table-city-out', 'framed-source'):
        p = d.add_paragraph(city)
        if style == 'framed-source':
            frame = OxmlElement('w:framePr')
            for k, v in [('w', '9638'), ('wrap', 'around'), ('vAnchor', 'margin'),
                         ('hAnchor', 'margin'), ('xAlign', 'center'), ('yAlign', 'bottom')]:
                frame.set(qn('w:' + k), v)
            p._p.get_or_add_pPr().insert(0, frame)
    if style == 'ambiguous':
        styled(d, 'Авторский вводный фрагмент ' + token + ' перед первым разделом.', 2)
    if style not in ('ambiguous', 'framed-source'):
        d.add_page_break()


def body_table(d, body_key, seed, tall):
    rows, cols = (19 + seed % 17, 4) if tall else (5 + seed % 7, 3)
    t = d.add_table(rows=rows, cols=cols)
    t.autofit = False
    markers = []
    for i, row in enumerate(t.rows):
        props = row._tr.get_or_add_trPr()
        props.append(OxmlElement('w:cantSplit'))
        if i == 0:
            props.append(OxmlElement('w:tblHeader'))
        for j, c in enumerate(row.cells):
            token = f'{body_key}R{i:02}C{j}'
            c.width = Mm(33 + seed % 6)
            c.text = f'Данные {token}, значение {i * cols + j + seed}.'
            markers.append(token)
    t.cell(0, 0).merge(t.cell(0, 1))
    t.cell(1, 0).merge(t.cell(2, 0))
    return markers


def make(index, target):
    scenario = index % len(SHAPES)
    cover_index = (index // 10) % len(COVERS)
    seed = (index * 3571 + 2957) % 65521
    shape, cover_style = SHAPES[scenario], COVERS[cover_index]
    kind, title = KINDS[scenario]
    key = f'CASE{index:04}'
    theme_word = f'COVER{index:04}'
    theme = 'Синтетический контроль ' + theme_word
    prefix_token = key + 'PREFACE'
    doc = Document()
    doc.core_properties.author = 'Синтетический автор стресс-теста'
    doc.core_properties.title = theme
    section = doc.sections[0]
    page_size(section)
    section.left_margin = Mm(8 + seed % 12)
    section.right_margin = Mm(8 + seed % 11)
    section.top_margin = Mm(9 + seed % 7)
    section.bottom_margin = Mm(8 + seed % 10)
    cover(doc, cover_style, title, theme, prefix_token)
    expected_markers = [prefix_token] if cover_style in ('ambiguous', 'mixed-cover-table') else []
    # On a subset of date-terminated covers the next paragraph is already an equation.
    equation = key + 'MATH' if shape == 'math' else None
    math_immediately_after = equation is not None and cover_style in ('paragraphs', 'table-city-out', 'framed-source')
    if math_immediately_after:
        formula(doc.add_paragraph(), equation)

    doc.add_heading('Введение', 1)
    for i in range(3 + seed % 15):
        token = f'{key}TEXT{i:02}'
        expected_markers.append(token)
        styled(doc, f'Авторский абзац {token}: условное наблюдение {seed + i} проверено в серии {i % 5 + 1}.', seed + i)

    doc.add_heading('1 Синтетические результаты', 1)
    image_sha = None
    anchor = None
    if shape in ('merged-table', 'tall-table'):
        styled(doc, 'Таблица 1 - Контрольные значения', seed)
        expected_markers += body_table(doc, key, seed, shape == 'tall-table')
    elif shape == 'oversized-image':
        png = make_png(seed, seed % 2 == 0)
        doc.add_picture(BytesIO(png), width=Mm(202 + seed % 29))
        image_sha = hashlib.sha256(png).hexdigest()
        styled(doc, 'Рисунок 1 - Контрольная кривая', seed)
    elif shape == 'math' and not math_immediately_after:
        formula(doc.add_paragraph(), equation)
    elif shape == 'landscape':
        section = doc.add_section(WD_SECTION.NEW_PAGE)
        page_size(section, True)
        doc.add_heading('Дополнительные измерения', 1)
        expected_markers += body_table(doc, key, seed, False)
    elif shape == 'bookmarked-link':
        p = doc.add_paragraph('Описание закладки ')
        anchor = 'SyntheticBookmark' + key
        start = OxmlElement('w:bookmarkStart')
        start.set(qn('w:id'), '31')
        start.set(qn('w:name'), anchor)
        p._p.append(start)
        p.add_run('Опорная точка ' + key + 'ANCHOR').bold = True
        end = OxmlElement('w:bookmarkEnd')
        end.set(qn('w:id'), '31')
        p._p.append(end)
        p = doc.add_paragraph('См. внутреннюю ссылку: ')
        link = OxmlElement('w:hyperlink')
        link.set(qn('w:anchor'), anchor)
        link.append(parse_xml('<w:r xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                              '<w:t>' + key + 'LINK</w:t></w:r>'))
        p._p.append(link)
        expected_markers += [key + 'ANCHOR', key + 'LINK']
    elif shape == 'comments':
        p = styled(doc, 'Описание рецензируемой точки ' + key + 'NOTE.', seed)
        doc.add_comment(p.runs[0], text='Синтетический комментарий ' + key, author='Макетов Рецензент', initials='СР')
        expected_markers.append(key + 'NOTE')
    elif shape == 'typography':
        styled(doc, f'Проверка {key}TYPO: интервал  -  25 %   при t = 10 °C ;  результат "условный".', seed)
        expected_markers.append(key + 'TYPO')
    elif shape == 'appendix':
        doc.add_heading('ПРИЛОЖЕНИЕ А', 1)
        styled(doc, 'Образец записи ' + key + 'APPX.', seed)
        expected_markers.append(key + 'APPX')
    else:
        for n in range(1, 2 + seed % 5):
            doc.add_heading(f'1.{n} Частное наблюдение {n}', 2)
            token = f'{key}NUM{n:02}'
            styled(doc, f'Значение {token} записано в поле номер {n}.', seed + n)
            expected_markers.append(token)
    doc.add_heading('Заключение', 1)
    styled(doc, 'Итог автора ' + key + 'END.', seed)
    expected_markers.append(key + 'END')
    fl = target / (key + '.docx')
    doc.save(fl)
    return {
        'id': key, 'file': fl.name, 'inputSha256': hashlib.sha256(fl.read_bytes()).hexdigest(),
        'shape': shape, 'cover': cover_style, 'kind': kind, 'themeWord': theme_word, 'topic': theme,
        'expectedMarkers': expected_markers, 'math': equation, 'imageSha256': image_sha, 'bookmark': anchor,
        'landscape': shape == 'landscape', 'generateCover': cover_style != 'framed-source',
        'expectPreservedCover': cover_style in ('ambiguous', 'mixed-cover-table', 'framed-source'),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--start', type=int, required=True)
    parser.add_argument('--count', type=int, required=True)
    parser.add_argument('--out', type=Path, required=True, help='Fixture directory')
    args = parser.parse_args()
    if args.start < 0 or args.count < 1 or args.start + args.count > TOTAL:
        parser.error('the requested interval must be within 0..799 and nonempty')
    args.out.mkdir(parents=True, exist_ok=True)
    cases = [make(i, args.out) for i in range(args.start, args.start + args.count)]
    assert len({c['inputSha256'] for c in cases}) == args.count
    (args.out / 'manifest.json').write_text(json.dumps({'start': args.start, 'count': args.count, 'cases': cases},
                                                     ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Generated {len(cases)} unique synthetic DOCX files ({args.start}..{args.start + args.count - 1})')


if __name__ == '__main__':
    main()
