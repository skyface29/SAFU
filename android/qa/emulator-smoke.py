"""Runtime smoke with synthetic records; only run on disposable Android emulator."""
import argparse
import json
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
p.add_argument("--skip-iceberg",action="store_true")
a=p.parse_args()
a.out.mkdir(parents=True,exist_ok=True)
results=[]
def adb(*args,raw=False,data=None,timeout=30):
    r=sp.run([a.adb,"-s",a.serial,*args],input=data,stdout=sp.PIPE,stderr=sp.PIPE,check=True,timeout=timeout)
    return r.stdout if raw else r.stdout.decode("utf-8","replace").strip()
def sh(*args,**kwargs): return adb("shell",*args,**kwargs)
def launch():
    sh("am","force-stop",APP)
    assert "Status: ok" in sh("am","start","-W","-n",APP+"/.MainActivity",timeout=60)
    assert sh("pidof",APP)
def ui():
    sh("uiautomator","dump","/data/local/tmp/arktika-qa.xml",timeout=15)
    return ET.fromstring(sh("cat","/data/local/tmp/arktika-qa.xml"))
def find(tree,names,exact):
    for n in tree.iter("node"):
        if n.get("enabled")!="true": continue
        for t in (n.get("text",""),n.get("content-desc","")):
            if any(name==t if exact else name in t for name in names): return n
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
def scrollfind(*names):
    w,h=map(int,re.findall(r"(\d+)x(\d+)",sh("wm","size"))[-1])
    for _ in range(7):
        n=find(ui(),names,True)
        if n is not None: return click(n)
        sh("input","swipe",str(w//2),str(int(.75*h)),str(w//2),str(int(.32*h)),"350")
    raise AssertionError("Missing scroll UI: "+" / ".join(names))
def screenshot(name):
    b=adb("exec-out","screencap","-p",raw=True)
    assert b.startswith(b"\x89PNG\r\n\x1a\n")
    (a.out/(name+".png")).write_bytes(b)
def case(name,f):
    r={"case":name}
    try:
        f(); screenshot(name); r["result"]="pass"
    except (sp.SubprocessError,ValueError,AssertionError,ET.ParseError) as exc:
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
    tap("Профиль")
    scrollfind("Начать тест")
    tap("Начать тест")
    tap("Отметить сбой")
    wait("Тестер отметил сбой",exact=False)
    screenshot("06-beta-active")
    tap("Завершить тест")
    tap("Поделиться отчётом")
    time.sleep(1)
    screenshot("06-beta-sharesheet")
    sh("input","keyevent","KEYCODE_BACK")
    tap("Удалить отчёт")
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
    adb("exec-in","run-as",APP,"sh","-c","'cat > files/defaults.json'",data=(fixtures/"defaults.json").read_bytes())
case("02-fixture-home",lambda:(launch(),wait("Главная","Пары")))
case("03a-monday-second",lambda:(tap("Пары"),day(("Пн",),"QA: математика","Ко второй паре","10:10")))
case("03b-wednesday-third",lambda:day(("Ср",),"QA: лабораторная","К третьей паре","12:00"))
case("03c-thursday-empty",lambda:day(("Чт",),"Пар нет"))
case("03d-next-week",lambda:(tap("Следующая неделя","Неделя вперёд"),wait("QA: математика"),wait("Ко второй паре",exact=False)))
if not a.skip_iceberg:
    case("04-iceberg-entry-offline",lambda:(tap("Главная","Сайты"),tap("Айсберг",exact=False),wait("Оформление по СТО","Выбрать документ",exact=False)))
    sh("input","keyevent","KEYCODE_BACK")
case("05-beta-local-report",beta)
case("06-night-large-text-relaunch",relaunch)
crashes=sum(APP in line for line in adb("logcat","-d","-b","crash").splitlines())
results.append({"case":"no-app-crash","result":"fail" if crashes else "pass","matches":crashes})
(a.out/"result.json").write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding="utf-8")
sh("settings","put","system","font_scale","1.0")
sh("cmd","uimode","night","no")
sh("cmd","connectivity","airplane-mode","disable")
raise SystemExit(any(row["result"]!="pass" for row in results))
