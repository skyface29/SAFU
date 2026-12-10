from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH as A
from docx.shared import Cm, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from PIL import Image, ImageDraw
from pathlib import Path
from io import BytesIO

out=Path(__file__).parent / 'input'
out.mkdir(exist_ok=True)
types=['Курсовая работа', 'Практическая работа № 3', 'Лабораторная работа № 8', 'Реферат']
modes=['captions','table','hierarchy','review','structure','sections','typography']
def p(d,t):
    a=d.add_paragraph()
    a.paragraph_format.space_before=Pt(12)
    a.paragraph_format.space_after=Pt(16)
    a.paragraph_format.line_spacing=.9
    a.paragraph_format.first_line_indent=Cm(.25)
    a.alignment=A.RIGHT
    r=a.add_run(t); r.font.name='Arial'; r.font.size=Pt(10); r.font.color.rgb=RGBColor(0x47,0x24,0x75)
    return a
def t(d,id):
    tbl=d.add_table(rows=6, cols=4); tbl.style='Light Shading Accent 1'; tbl.autofit=False
    for i,c in enumerate(tbl.columns): c.width=Cm(6)
    for i,row in enumerate(tbl.rows):
        for j,c in enumerate(row.cells):
            c.width=Cm(6); c.text=f'Ячейка {id}-{i}-{j}'
    return tbl
def image(d,w,h,cm):
    im=Image.new('RGB',(w,h),'white')
    j=ImageDraw.Draw(im); j.line([(10,10),(w-10,h-10)],fill='#145b90',width=12)
    b=BytesIO(); im.save(b,'PNG'); b.seek(0)
    d.add_picture(b,width=Cm(cm))
def breaks(d,count=1):
    for _ in range(count): d.add_page_break()
for k,title in enumerate(types):
    for i,mode in enumerate(modes):
        id=f'F{k:02}{i:02}'; d=Document()
        s=d.sections[0]; s.left_margin=Cm(.5); s.right_margin=Cm(.5); s.top_margin=Cm(.8); s.bottom_margin=Cm(.7)
        p(d,title); p(d,'Тема: Измерение длины условной волны')
        p(d,'Введение')
        p(d,f'Начальная контрольная фраза {id}. Некоторые значения получены в повторных опытах, а результат проверен на трёх выборках.')
        if mode=='captions':
            p(d,'Рисунок 1 - Синтетический график'); image(d,900,440,22)
            t(d,id); p(d,'Таблица 1 - Сводка результатов')
        elif mode=='table':
            p(d,'Таблица 1 - Сводка результатов'); tbl=t(d,id)
            tbl.cell(2,0).merge(tbl.cell(2,1))
            p(d,'Исходные значения таблицы 1 сохранены.')
        elif mode=='hierarchy':
            for n in ('1. наблюдения','1.1. измерения','1.1.1. зависимость','2. выводы измерений'):
                a=p(d,n); a.runs[0].bold=True; a.runs[0].font.size=Pt(16)
                p(d,f'Авторские результаты {id} описывают изменение значения при повторном лабораторном наблюдении.')
        elif mode=='review':
            a=p(d,f'Содержательный раздел {id}. Осмотр глубины показал отличие при равных условиях.')
            d.add_comment(a.runs[0],text=f'Проверить единицы {id}',author='Синтетический рецензент',initials='СР')
            a=p(d,'Пояснение к черновику оставлено для сверки.')
        elif mode=='structure':
            p(d,'Содержание (с пометками проверяющего)')
            p(d,'Сверить раздел    .......... B3')
            p(d,'Полевые наблюдения')
            for n in range(10): p(d,f'Протокол измерения {n} записан отдельно и оставлен для проверки; номер опыта {id}.')
        elif mode=='sections':
            breaks(d,2); p(d,f'Промежуточный текст {id}.'); image(d,400,960,12)
            p(d,'Рисунок 1 - Вертикальный образец'); breaks(d,2)
            p(d,'В документе есть старые ручные переносы.')
        elif mode=='typography':
            a=p(d,'Дистанция  -  25 %   при t = 10 °C ;  результат "условный".')
            a.add_run(' Дата: 2026 г.'); a.add_run(' Слово с пробелами.')
        p(d,'Заключение.')
        p(d,f'Конечная контрольная фраза {id}. Численные результаты сохранены без исправления авторских данных.')
        d.save(out / f'{id}-{mode}.docx')
