"""Runtime smoke with synthetic records; only run on disposable Android emulator."""
import argparse
import json
import io
import tarfile
import re
import subprocess as sp
import tempfile
import time
from pathlib import Path
from xml.etree import ElementTree as ET
from fixtures import generate
APP = "ru.student.safuhub"
p=argparse.ArgumentParser()
p.add_argument("--adb",default="adb")
p.add_argument("--serial",default="emulator-5554")
p.add_argument("--apk",type=Path,required=True)
p.add_argument("--out",type=Path,required=True)
a=p.parse_args()
a.out.mkdir(parents=True,exist_ok=True)
results=[]
def adb(*args,raw=False,data=None,timeout=30):
    r=sp.run([a.adb,"-s",a.serial,*args],input=data,stdout=sp.PIPE,stderr=sp.PIPE,check=True,timeout=timeout)
    return r.stdout if raw else r.stdout.decode("utf-8","replace").strip()
def sh(*args,**kwargs): return adb("shell",*args,**kwargs)
def launch():
    sh("am","force-stop",APP)
    status=sh("am","start","-W","-n",APP+"/.MainActivity",timeout=75)
    assert "Error:" not in status, status
    # Each journey waits for the expected app UI, not the process-launch stopwatch.
def ui():
    sh("uiautomator","dump","/data/local/tmp/arktika-qa.xml",timeout=15)
    return ET.fromstring(sh("cat","/data/local/tmp/arktika-qa.xml"))
def find(tree,names,exact):
    for n in tree.iter("node"):
        if n.get("enabled")!="true": continue
        for t in (n.get("text",""),n.get("content-desc","")):
            if any(name.casefold()==t.casefold() if exact else name.casefold() in t.casefold() for name in names): return n
def wait(*names,exact=True):
    until=time.monotonic()+18
    while time.monotonic()<until:
        try:
            n=find(ui(),names,exact)
            if n is not None: return n
        except (sp.SubprocessError,ET.ParseError): pass
        time.sleep(.6)
    raise AssertionError("Missing UI: "+" / ".join(names))
def click(n):
    x,y,x2,y2=map(int,re.findall(r"\d+",n.get("bounds","")))
    sh("input","tap",str((x+x2)//2),str((y+y2)//2))
def tap(*names,exact=True): click(wait(*names,exact=exact))
def open_profile():
    launch()
    for _ in range(3):
        profiles=[n for n in ui().iter("node") if any(
            n.get(a,"").casefold()=="профиль" for a in ("text","content-desc"))]
        if profiles:
            click(max(profiles,key=lambda n:int(re.findall(r"\d+",n.get("bounds",""))[1])))
            try:
                wait("Сменить группу","Открыть каталог",exact=False)
                return
            except AssertionError: pass
        time.sleep(1)
    raise AssertionError("Profile tab never opened")
def back(): sh("input","keyevent","KEYCODE_BACK")
def arrow(desc):
    until=time.monotonic()+20
    while time.monotonic()<until:
        for n in ui().iter("node"):
            if desc in n.get("content-desc","") and n.get("enabled")=="true":
                return click(n)
        time.sleep(.5)
    raise AssertionError("Missing week arrow: "+desc)
def scrollfind(*names, reverse=False):
    w,h=map(int,re.findall(r"(\d+)x(\d+)",sh("wm","size"))[-1])
    start,end=(.34,.71) if reverse else (.71,.34)
    tree=None
    for _ in range(12):
        tree=ui()
        n=find(tree,names,False)
        if n is not None:
            _,top,_,bottom=map(int,re.findall(r"\d+",n.get("bounds","")))
            if top>=.12*h and bottom<=.90*h and top<bottom:
                return click(n)
            if top<.12*h:
                start,end=(.35,.65)
            else:
                start,end=(.71,.46)
        sh("input","swipe",str(w//2),str(int(start*h)),str(w//2),str(int(end*h)),"420")
    labels=[n.get("text","") or n.get("content-desc","") for n in tree.iter("node")]
    raise AssertionError("Missing scroll UI: "+" / ".join(names)+". Visible: "+str([x for x in labels if x])[:200])
def screenshot(name):
    b=adb("exec-out","screencap","-p",raw=True)
    assert b.startswith(b"\x89PNG\r\n\x1a\n")
    (a.out/(name+".png")).write_bytes(b)
def case(name,f):
    r={"case":name}
    try:
        f(); screenshot(name); r["result"]="pass"
    except (sp.SubprocessError,ValueError,AssertionError,ET.ParseError,tarfile.TarError) as exc:
        r.update(result="fail",detail=str(exc)[:220])
        try: screenshot(name+"-FAIL")
        except Exception: pass
    finally:
        results.append(r); print(json.dumps(r,ensure_ascii=False),flush=True)
def day(names,title,chip=None,hour=None):
    tap(*names,exact=False)
    wait(title)
    if chip:
        wait(chip,exact=False)
        wait(hour,exact=False)
    else:
        assert find(ui(),("К первой паре","Ко второй паре","К третьей паре","Начало в"),False) is None
def beta():
    open_profile()
    scrollfind("Начать тест")
    tap("Начать тест",exact=False)
    tap("Отметить сбой",exact=False)
    wait("Тестер отметил сбой",exact=False)
    screenshot("06-beta-active")
    tap("Завершить тест",exact=False)
    tap("Поделиться отчётом",exact=False)
    time.sleep(1)
    screenshot("06-beta-sharesheet")
    back()
    tap("Удалить отчёт",exact=False)
    assert find(ui(),("Тестер отметил сбой",),False) is None
    back()
def title_pdf():
    open_profile()
    scrollfind("Открыть каталог")
    tap("Титульный лист",exact=False)
    tap("Предпросмотр A4",exact=False)
    wait("Назад к настройкам")
    screenshot("07-title-preview-a4")
    tap("Назад к настройкам")
    scrollfind("Сохранить PDF")
    wait("Готово:",exact=False)
    archive=adb("exec-out","run-as",APP,"tar","-cf","-","files/Documents",raw=True)
    with tarfile.open(fileobj=io.BytesIO(archive)) as bundle:
        pdfs=[m for m in bundle if m.isfile() and m.name.startswith("files/Documents/Отчёты/") and m.name.endswith(".pdf")]
        assert len(pdfs)==1, f"Expected one title PDF, found {len(pdfs)}"
        pdf=bundle.extractfile(pdfs[0]).read()
    assert pdf.startswith(b"%PDF-") and b"%%EOF" in pdf[-128:], "Title export did not create a complete PDF"
    assert re.search(rb"/MediaBox\s*\[0\s+0\s+595\s+842\]",pdf), "Expected a 595×842 point A4 PDF"
    (a.out/"QA-title.pdf").write_bytes(pdf)
    back()
    back()
def relaunch():
    sh("cmd","uimode","night","yes")
    sh("settings","put","system","font_scale","1.35")
    launch()
    wait("Главная","Пары","Профиль")
if not a.serial.startswith("emulator-") or sh("getprop","ro.kernel.qemu")!="1":
    p.error("A clean Android emulator is required; physical devices refused")
sh("cmd","connectivity","airplane-mode","enable")
sh("svc","wifi","disable")
sh("svc","data","disable")
sh("cmd","uimode","night","no")
sh("settings","put","system","font_scale","1.0")
sh("input","keyevent","KEYCODE_WAKEUP")
sh("wm","dismiss-keyguard")
adb("install","-r",str(a.apk.resolve()),timeout=150)
sh("pm","clear",APP)
adb("logcat","-c")
case("01-clean-onboarding",lambda:(launch(),wait("Начать")))
with tempfile.TemporaryDirectory() as td:
    fixtures=Path(td)
    generate(fixtures)
    sh("am","force-stop",APP)
    sh("run-as",APP,"mkdir","-p","files")
    fixture_bytes=(fixtures/"defaults.json").read_bytes()
    adb("shell","-T",f"run-as {APP} sh -c 'cat > files/defaults.json'",data=fixture_bytes)
    assert adb("exec-out","run-as",APP,"cat","files/defaults.json",raw=True)==fixture_bytes, "Synthetic defaults were not written"
    sh("pm","grant",APP,"android.permission.POST_NOTIFICATIONS")
case("02-fixture-home",lambda:(launch(),wait("Главная","Пары")))
case("03a-monday-second",lambda:(tap("Пары"),day(("Пн",),"QA: математика","Ко второй паре","10:10")))
case("03b-wednesday-third",lambda:day(("Ср",),"QA: лабораторная","К третьей паре","12:00"))
case("03c-thursday-empty",lambda:day(("Чт",),"Пар нет"))
case("03d-next-week",lambda:(arrow("Следующая неделя"),wait("Следующая неделя"),day(("Пн",),"QA: математика","Ко второй паре","10:10")))
def iceberg():
    tap("Главная")
    tap("Айсберг",exact=False)
    try:
        tap("Выбрать документ")
        chooser = ui()
        assert any("documentsui" in n.get("package", "").lower() for n in chooser.iter("node")), "Tap did not open Android DocumentsUI"
        screenshot("04-iceberg-system-file-picker")
        back()
        wait("Повторить",exact=False)
        screenshot("04-iceberg-native-offline")
    finally:
        back()
    wait("Главная",exact=False)
case("04-iceberg-entry-offline",iceberg)
case("05-beta-local-report",beta)
case("06-title-export",title_pdf)
case("07-night-large-text-relaunch",relaunch)
crashes=sum(APP in line for line in adb("logcat","-d","-b","crash").splitlines())
results.append({"case":"no-app-crash","result":"fail" if crashes else "pass","matches":crashes})
(a.out/"result.json").write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding="utf-8")
sh("settings","put","system","font_scale","1.0")
sh("cmd","uimode","night","no")
sh("cmd","connectivity","airplane-mode","disable")
raise SystemExit(any(row["result"]!="pass" for row in results))
