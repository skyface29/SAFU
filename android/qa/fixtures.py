"""Synthetic data for Arktika Android QA. No real names, group or attendance."""
import base64
import datetime as dt
import json
import zipfile
from pathlib import Path

def generate(out: Path):
    out.mkdir(parents=True, exist_ok=True)
    ref = dt.datetime.combine(dt.date.today() - dt.timedelta(days=21), dt.time(), dt.timezone.utc)
    ref = (ref - dt.datetime(2001, 1, 1, tzinfo=dt.timezone.utc)).total_seconds()
    classes = [(1,2,'QA: математика'),(3,4,'QA: физика'),(3,3,'QA: лабораторная')]
    schedule = {"source":0,"semesterStart":ref,"lessons":[
        {"id":f"00000000-0000-4000-8000-{i:012d}","weekday":day,"pair":pair,"subject":text}
        for i,(day,pair,text) in enumerate(classes,1)]}
    b64 = base64.b64encode(json.dumps(schedule,ensure_ascii=False).encode()).decode()
    prefs = {"schedule.v1":{"t":"data","v":b64},"onboarded":{"t":"b","v":True},"lock.app":{"t":"b","v":False}}
    (out/"defaults.json").write_text(json.dumps(prefs,ensure_ascii=False),encoding="utf-8")
    with zipfile.ZipFile(out/"QA-lab.docx","w",compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Лабораторная работа</w:t></w:r></w:p><w:p><w:r><w:t>ARKTIKA_QA_SYNTHETIC_2026</w:t></w:r></w:p><w:sectPr/></w:body></w:document>')
    stream = b'BT /F1 14 Tf 50 770 Td (ARKTIKA_QA_SYNTHETIC_2026) Tj ET'
    objects = [b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
        b'<< /Length %d >>\nstream\n'%len(stream)+stream+b'\nendstream',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    pdf=bytearray(b'%PDF-1.4\n')
    offsets=[]
    for i,obj in enumerate(objects,1):
        offsets.append(len(pdf))
        pdf.extend(b'%d 0 obj\n'%i+obj+b'\nendobj\n')
    start=len(pdf)
    pdf.extend(b'xref\n0 6\n0000000000 65535 f \n')
    for x in offsets: pdf.extend(b'%010d 00000 n \n'%x)
    pdf.extend(b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n'%start)
    (out/"QA-lab.pdf").write_bytes(pdf)

if __name__ == "__main__":
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument('destination',type=Path)
    generate(p.parse_args().destination)
