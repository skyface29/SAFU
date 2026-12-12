#!/usr/bin/env python3
"""Build a public-safe cross-product of document type, content and layout."""
import argparse
import io
import json
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION_START
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt
from PIL import Image, ImageDraw

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
CT = 'http://schemas.openxmlformats.org/package/2006/content-types'
REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
TYPES = ['Практическая работа', 'Лабораторная работа', 'Реферат']
LEVELS = ['body', 'table', 'landscape', 'formula', 'footnote', 'raster-plot', 'native-toc', 'combined']


def append(parent, tag, val=None, text=None):
    e = OxmlElement(tag)
    if val is not None:
        e.set(qn(tag.split(':')[0] + ':val'), str(val))
    if text is not None:
        e.text = text
    parent.append(e)
    return e


def geom(section, landscape):
    section.orientation = WD_ORIENT.LANDSCAPE if landscape else WD_ORIENT.PORTRAIT
    section.page_width = Mm(297 if landscape else 210)
    section.page_height = Mm(210 if landscape else 297)
    section.left_margin = Mm(25)
    section.right_margin = Mm(15)
    section.top_margin = section.bottom_margin = Mm(20)


def field(p, kind, value=None):
    r = append(p, 'w:r')
    e = append(r, 'w:fldChar')
    e.set(qn('w:fldCharType'), kind)
    if value:
        append(append(p, 'w:r'), 'w:instrText', text=' '+value+' ')


def stable_archive(path, buffer):
    # Fix ZIP metadata as well as payloads so reruns use byte-identical inputs.
    with zipfile.ZipFile(buffer) as src, zipfile.ZipFile(path, 'w') as dst:
        for name in sorted(src.namelist()):
            meta=zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            meta.compress_type=zipfile.ZIP_DEFLATED
            dst.writestr(meta, src.read(name))

def generate(index, out):
    out.mkdir(parents=True, exist_ok=True)
    kind = TYPES[index // 64]
    mode = LEVELS[index // 8 % 8]
    variant = index % 8
    serial = f'QZ{index:03}'
    filename = f'{kind} № 7 {serial}.docx'
    data = {'index':index,'id':serial,'type':kind,'mode':mode,'file':filename,
            'width':390 if variant % 2 == 0 else 1280,'markers':[],'targets':[],
            'notes':[],'math':[],'retainedCover':variant % 2 != 0,'rows':0,'raster':False,'landscape':False,'requireToc':mode in ['native-toc','combined']}
    doc = Document()
    geom(doc.sections[0], False)
    doc.styles['Normal'].font.size = Pt(11 + variant % 5)
    doc.styles['Normal'].paragraph_format.space_after = Pt(3 + variant % 4)

    def paragraph(token, text='', parent=doc):
        data['markers'].append(token)
        return parent.add_paragraph(token + ' ' + text)

    # Realistic but invented metadata; both 1-line and wrapping titles.
    if variant % 2:
        for label in ('Испытательная лаборатория синтетических макетов', kind+' № 7',
                      'На тему «Проверка вёрстки без персональных данных '+serial+
                      (' и устойчивости длинных заголовков при переносах' if variant >= 5 else '')+'»',
                      'Выполнил: Тестовый Р. Р.', 'Группа: МАКЕТ-07', 'Проверил: Проверочный А. А.',
                      'Архангельск 2026'):
            p = doc.add_paragraph(label)
            p.alignment = 1
        doc.add_page_break()
    if data['requireToc']:
        doc.add_paragraph('Оглавление')
        for n in range(1,4):
            p = doc.add_paragraph()._p
            pp = append(p,'w:pPr')
            append(pp,'w:pageBreakBefore')
            append(pp,'w:outlineLvl',0)
            if n==1:
                field(p,'begin','TOC '+chr(92)+'o "1-3" '+chr(92)+'h')
                field(p,'separate')
            a=append(p,'w:hyperlink')
            a.set(qn('w:anchor'),'target'+str(n))
            name = ['Введение','Методика измерений','Заключение'][n-1]
            append(append(a,'w:r'),'w:t',text=name)
            append(append(a,'w:r'),'w:tab')
            field(a,'begin','PAGEREF target'+str(n)+' '+chr(92)+'h')
            field(a,'separate')
            append(append(a,'w:r'),'w:t',text=str(n+2))
            field(a,'end')
            if n==3:
                field(p,'end')
    heads = ['Введение','Методика измерений','Заключение']
    for n, title in enumerate(heads, 1):
        p = doc.add_heading(title if n != 2 else '1 '+title,1)
        if data['requireToc']:
            p.paragraph_format.page_break_before = n > 1
            q=OxmlElement('w:bookmarkStart')
            q.set(qn('w:id'),str(n)); q.set(qn('w:name'),'target'+str(n))
            p._p.insert(1,q)
            append(p._p,'w:bookmarkEnd').set(qn('w:id'),str(n))
        token=serial+'B'+str(n)
        paragraph(token,'Проверяем сохранность текста, смысловых блоков и полей.')
        data['targets'].append({'label':title,'token':token})
        for j in range((variant + n) % 4):
            paragraph(serial+f'P{n}{j}', 'Контрольный блок. '*((variant+1)*3))
        if n != 2:
            continue
        if mode in ['table','landscape','combined']:
            landscape = mode in ['landscape','combined']
            if landscape:
                geom(doc.add_section(WD_SECTION_START.NEW_PAGE), True)
            columns = (8 if landscape else (3+variant%3))
            rows=(26+variant*3) if landscape else (7+variant*2)
            data.update({'rows':rows,'landscape':landscape})
            t=doc.add_table(rows=rows+1,cols=columns)
            t.style='Table Grid'
            t.autofit=False
            for col in t.columns:
                col.width=Mm((255 if landscape else 168)/columns)
            append(t.rows[0]._tr.get_or_add_trPr(),'w:tblHeader')
            for j,c in enumerate(t.rows[0].cells):
                c.text='Шапка измерений' if j==0 else f'Параметр {j}'
            for i,row in enumerate(t.rows[1:]):
                for j,cell in enumerate(row.cells):
                    cell.width=Mm((255 if landscape else 168)/columns)
                    tok=serial+f'R{i:02}C{j}'
                    cell.text=tok
                    data['markers'].append(tok)
            if landscape:
                geom(doc.add_section(WD_SECTION_START.NEW_PAGE), False)
        if mode in ['formula','combined']:
            p=doc.add_paragraph()
            om=append(p._p,'m:oMath')
            ss=append(om,'m:sSub')
            var=serial+'FORM'
            append(append(append(ss,'m:e'),'m:r'),'m:t',text=var)
            append(append(append(ss,'m:sub'),'m:r'),'m:t',text='7')
            data['math'].append(var)
        if mode in ['footnote','combined']:
            for i in range(1,3):
                p=paragraph(serial+'A'+str(i),'Ссылка на нижнюю сноску.')
                append(append(p._p,'w:r'),'w:footnoteReference').set(qn('w:id'),str(i))
                data['notes'].append(serial+'N'+str(i))
        if mode in ['raster-plot','combined']:
            data['raster']=True
            im=Image.new('RGB',(140+variant,80+variant),'white')
            draw=ImageDraw.Draw(im)
            draw.rectangle((8, 15, 34, 67),fill='#214778')
            draw.rectangle((55, 30, 75, 67),fill='#2ea881')
            draw.line((5,67,120,67),fill='black',width=2)
            png=io.BytesIO(); im.save(png,format='PNG'); png.seek(0)
            doc.add_picture(png,width=Mm(52+variant*4))
            paragraph(serial+'CAP','Рисунок 1. Контрольная диаграмма.')
    paragraph(serial+'END','Контрольная последняя строка.')
    buf=io.BytesIO(); doc.save(buf); buf.seek(0)
    if not data['notes']:
        stable_archive(out/filename, buf)
        return data
    with_notes=io.BytesIO()
    with zipfile.ZipFile(buf) as zin, zipfile.ZipFile(with_notes,'w',zipfile.ZIP_DEFLATED) as zout:
        for name in zin.namelist():
            raw=zin.read(name)
            if name in ['[Content_Types].xml','word/_rels/document.xml.rels']:
                root=ET.fromstring(raw)
                if name.startswith('['):
                    ET.SubElement(root,'{'+CT+'}Override',PartName='/word/footnotes.xml',
                                  ContentType='application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml')
                else:
                    ET.SubElement(root,'{'+REL+'}Relationship',Id='rIdQualityNotes',Type=R+'/footnotes',Target='footnotes.xml')
                raw=ET.tostring(root, encoding='utf-8')
            zout.writestr(name,raw)
        notes=OxmlElement('w:footnotes')
        for i, tok in enumerate(data['notes'],1):
            note=append(notes,'w:footnote'); note.set(qn('w:id'),str(i))
            p=append(note,'w:p')
            append(append(p,'w:r'),'w:footnoteRef')
            append(append(p,'w:r'),'w:t',text=tok+' Текст нижней сноски.')
        from lxml.etree import tostring
        zout.writestr('word/footnotes.xml',tostring(notes))
    stable_archive(out/filename, with_notes)
    return data


def inspect(docx, pdf):
    import fitz
    with zipfile.ZipFile(docx) as z:
        main=ET.fromstring(z.read('word/document.xml'))
        word=''.join(e.text or '' for e in main.iter('{'+W+'}t'))
        formula=''.join(e.text or '' for e in main.iter('{'+M+'}t'))
        notes=''
        if 'word/footnotes.xml' in z.namelist():
            root=ET.fromstring(z.read('word/footnotes.xml'))
            notes=''.join(e.text or '' for e in root.iter('{'+W+'}t'))
        parts = sum(n.startswith('word/media/') for n in z.namelist())
        toc_links=len([e for e in main.iter('{'+W+'}hyperlink') if e.get('{'+W+'}anchor')])
        bookmarks=[e.get('{'+W+'}name') for e in main.iter('{'+W+'}bookmarkStart')]
    with fitz.open(pdf) as doc:
        pages=[]
        for p in doc:
            pages.append({'size':[round(p.rect.width),round(p.rect.height)], 'text':p.get_text(),
                          'images':len(p.get_image_info()),'links':[{'page':l.get('page'),'kind':l['kind'],'destination':l.get('nameddest') or str(l.get('to')),'rect':[float(v) for v in l['from']]} for l in p.get_links()]})
    return {'word':word,'formula':formula,'notes':notes,'mediaParts':parts,'tocLinks':toc_links,'bookmarks':bookmarks,'pages':pages}


if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--output',type=Path)
    p.add_argument('--start',type=int,default=0)
    p.add_argument('--count',type=int,default=192)
    p.add_argument('--inspect',nargs=2,type=Path)
    args=p.parse_args()
    if args.inspect:
        print(json.dumps(inspect(*args.inspect),ensure_ascii=False))
    else:
        if not args.output or args.start < 0 or args.count < 1 or args.start+args.count>192:
            p.error('supply --output and a valid range within 192 cases')
        print(json.dumps([generate(i,args.output) for i in range(args.start,args.start+args.count)],ensure_ascii=False))
