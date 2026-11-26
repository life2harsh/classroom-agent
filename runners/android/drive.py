import glob, os, re, subprocess, time
import xml.etree.ElementTree as ET

def adb(*a):
    return subprocess.run(["adb", *a], capture_output=True, timeout=90).stdout

def node(key):
    adb("shell", "uiautomator", "dump", "/sdcard/u.xml")
    nodes = list(ET.fromstring(adb("shell", "cat", "/sdcard/u.xml").decode(errors="ignore") or "<x/>").iter("node"))
    for match in (lambda n: key in (n.get("text"), n.get("content-desc")) or (n.get("resource-id") or "").endswith("/" + key),
                  lambda n: key.lower() in ((n.get("text") or "") + " " + (n.get("content-desc") or "")).lower()):
        for n in nodes:
            if match(n):
                x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
                return str((x1 + x2) // 2), str((y1 + y2) // 2)
    raise LookupError(f"no element '{key}' on screen")

os.makedirs("out", exist_ok=True)
for apk in sorted(glob.glob("*/build/outputs/apk/debug/*.apk")):
    q = apk.split("/")[0]
    pkg, log, shots = f"com.lab.{q}", [], 0

    def shot(name):
        global shots
        shots += 1
        open(f"out/{q}-{shots:02d}-{re.sub(r'[^A-Za-z0-9]+', '_', name)[:30]}.png", "wb").write(adb("exec-out", "screencap", "-p"))

    adb("install", "-r", "-g", apk)
    adb("logcat", "-c")
    adb("shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1")
    time.sleep(5)
    shot("launch")
    steps = open(f"{q}/steps.txt").read().splitlines() if os.path.exists(f"{q}/steps.txt") else []
    for line in filter(None, map(str.strip, steps)):
        cmd, _, rest = line.partition(" ")
        try:
            if cmd == "tap": adb("shell", "input", "tap", *node(rest))
            elif cmd == "type":
                key, _, text = rest.partition(" ")
                adb("shell", "input", "tap", *node(key))
                adb("shell", "input", "text", text.replace(" ", "%s"))
                adb("shell", "input", "keyevent", "111")
            elif cmd == "sensor": adb("emu", "sensor", "set", *rest.split())
            elif cmd == "geo": adb("emu", "geo", "fix", *rest.split())
            elif cmd == "back": adb("shell", "input", "keyevent", "4")
            elif cmd == "scroll": adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
            elif cmd == "rotate": adb("shell", "settings", "put", "system", "user_rotation", rest or "1")
            elif cmd == "wait": time.sleep(min(float(rest or 1), 15))
            elif cmd == "shot": shot(rest or "step")
            log.append(f"> {line}")
            time.sleep(1.5)
        except Exception as e:
            log.append(f"> {line}  FAILED: {e}")
    if not steps or not steps[-1].startswith("shot"): shot("final")
    cat = adb("logcat", "-d", "-v", "tag").decode(errors="ignore").splitlines()
    crash = [l for l in cat if l.startswith("E/AndroidRuntime")]
    for l in [l for l in cat if l[2:].startswith(("Lab", "System.out"))] + crash:
        if log and log[-1].split(" (x")[0] == l: n = int(log[-1].rsplit("(x", 1)[1][:-1]) + 1 if "(x" in log[-1] else 2; log[-1] = f"{l} (x{n})"
        else: log.append(l)
    log = log[:150]
    alive = bool(adb("shell", "pidof", pkg).strip())
    open(f"out/{q}.txt", "w").write("\n".join(log) or "(no log output)")
    if alive and not any("FATAL EXCEPTION" in l for l in crash): open(f"out/{q}.ok", "w").close()
    adb("uninstall", pkg)
