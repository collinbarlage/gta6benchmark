"""Convert fixtures/reddit.json rows into seedable BenchmarkInput rows (fixtures/init.json).

usage: python3 -I convert.py <reddit.json> <hardware.ts> <out.json>
"""
import collections
import json
import re
import sys

src, hw_path, out_path = sys.argv[1:4]
data = json.load(open(src))
hw = open(hw_path).read()
gpu_block = hw[hw.index("GPU_MODELS"):hw.index("CPU_MODELS")]
cpu_block = hw[hw.index("CPU_MODELS"):]
GPUS = set(re.findall(r'"([^"]+)"', gpu_block))
CPUS = set(re.findall(r'"([^"]+)"', cpu_block))

RES = {"1080p": "1080p", "1440p": "1440p", "4K": "4K",
       "3440x1440": "1440p", "5120x1440": "1440p", "5120x2160": "4K", "3840x1080": "1080p"}
RAM_SIZES = {8, 16, 32, 64, 128}  # keep in step with RAM_SIZES in src/shared/constants.ts
UPS = {"DLSS": "DLSS", "FSR": "FSR", "Native": "Native", "DLAA": "Native", "XeSS": "XeSS"}

def runtime(name, version):
    n = (name or "").lower()
    v = (version or "").lower()
    if not n:
        return None
    if n.startswith("vodka-rdna"):
        return "VODKA-RDNA"
    if n.startswith("vodka") and "larp" not in n:
        return "VODKA"
    if n.startswith("foxhound"):
        return "Foxhound"
    if n.startswith(("larpcity", "cnf", "larp community", "larp (linux")):
        return "LarpCity"
    if n.startswith("larp-amd"):
        # The 1.x-amd builds track LarpCity releases; the 4.x line is its own fork (not a listed layer).
        return "LarpCity" if v.startswith("1.") else None
    if n.startswith("victory-nvidia") or n.startswith("victory (") or n == "victory":
        return "VIctory"
    return None  # not a layer we list; the submit form has no "Other"

def version(v):
    if v is None:
        return "unknown"
    v = v.strip()
    if re.fullmatch(r"\d+\.\d+\.\d+-\d+\.\d+\.\d+", v) or v.endswith(".x"):
        return "unknown"  # a range, not one build
    v = re.sub(r"\s*\(.*\)$", "", v)  # "0.8.2+17 (94c3c5f)" -> "0.8.2+17"
    v = re.sub(r"^main@", "", v)
    if v == "0.7":
        v = "0.7.0"
    return v.lower().removeprefix("v") if re.match(r"v\d", v.lower()) else v.lower()

AMBIGUOUS_GPU = {"NVIDIA GeForce RTX 4060 Ti", "NVIDIA GeForce RTX 5060 Ti", "AMD Radeon RX 9060 XT"}

def gpu(name):
    if name in AMBIGUOUS_GPU:
        return None  # VRAM variant matters and wasn't stated
    n = re.sub(r"\s*\((?:eGPU|\d+GB)\)$", "", name)
    n = re.sub(r"^(.*Laptop GPU) \d+GB$", r"\1", n)
    if n in GPUS:
        return n
    stripped = re.sub(r" \d+GB$", "", n)
    if stripped in GPUS:
        return stripped
    return None

CPU_ALIASES = {
    "AMD Ryzen 9 5950X (OC 4.7 GHz)": "AMD Ryzen 9 5950X",
    "Intel Core i9-13900HK (ES)": "Intel Core i9-13900HK",
}

def cpu(name):
    n = CPU_ALIASES.get(name, name)
    return n if n in CPUS else None

MULT_RE = re.compile(r"\b([234])\s*x\b", re.I)

def fg_multiplier(r):
    text = " ".join(filter(None, [r.get("fps_reported"), r.get("caveats")]))
    m = MULT_RE.search(text)
    if m:
        return int(m.group(1))
    if re.search(r"(?i)dlss fg|dlss 3|fsr ?3|fsr fg|adrenalin|afmf|frame gen", text):
        return 2  # single-frame interpolation unless a higher multiplier is stated
    return None

skips = collections.Counter()
unmatched = collections.Counter()
out = []
seen = collections.Counter()
for r in data["rows"]:
    url = r["source_url"]
    rt = runtime(r["port_runtime"], r["runtime_version"])
    if rt is None:
        skips["no listed layer"] += 1; continue
    res = RES.get(r["resolution"] or "")
    if res is None:
        skips["no usable resolution"] += 1; continue
    if r["upscaling"] and r["upscaling"] not in UPS:
        skips["upscaler not in list (e.g. TAAU)"] += 1; continue

    # FPS: stated average, else the midpoint of the stated range (a single figure is its own
    # midpoint). 1% low: stated, else the bottom of the stated range, else null (shown as "—").
    lo_r, hi_r = r["fps_min"], r["fps_max"]
    avg = r["avg_fps"]
    if avg is None and lo_r is not None and hi_r is not None:
        avg = (lo_r + hi_r) / 2
    low = r["one_percent_low"]
    if low is None and lo_r is not None and avg is not None and lo_r < avg:
        low = lo_r
    if avg is None:
        skips["no average (open-ended like '35+', or no figure)"] += 1; continue

    # Frame gen was on but we can't tell whether the figure is real or generated frames.
    if re.search(r"(?i)unclear (whether|if)|poster didn't say", r["caveats"] or ""):
        skips["fps unclear (base vs frame-gen output)"] += 1; continue

    missing = [k for k in ("runtime_version", "upscaling", "preset", "frame_gen") if r[k] is None]
    if len(missing) > 2:
        skips["3+ of version/upscaling/preset/frame_gen missing"] += 1; continue

    g, c = gpu(r["gpu_model"]), cpu(r["cpu_model"])
    if g is None: unmatched["GPU: " + r["gpu_model"]] += 1
    if c is None: unmatched["CPU: " + r["cpu_model"]] += 1
    if g is None or c is None:
        skips["hardware not in list"] += 1; continue

    if r["ram_gb"] not in RAM_SIZES:
        skips["RAM size not in list"] += 1; continue

    fg = bool(r["frame_gen"])
    mult = fg_multiplier(r) if fg else None
    if fg and mult is None:
        skips["frame gen without known multiplier"] += 1; continue

    row = {
        "device_token": r["device_token"],
        "port_runtime": rt,
        "runtime_version": version(r["runtime_version"]),
        "launcher": "VODKA Launcher" if r["launcher"] == "VODKA Launcher" else "Other",
        "gpu_model": g,
        "cpu_model": c,
        "ram_gb": r["ram_gb"],
        "resolution": res,
        "upscaling": UPS.get(r["upscaling"] or "", "Native"),
        "frame_gen": fg,
    }
    if fg:
        row["frame_gen_multiplier"] = mult
    row.update({
        "preset": r["preset"] if r["preset"] in ("Series S", "Series X") else "Custom",
        "avg_fps": round(avg, 1),
        "one_percent_low": round(low, 1) if low is not None else None,
        "source_url": url,
    })
    # Same post, layer, version and resolution would overwrite each other on seed.
    key = (row["device_token"], rt, row["runtime_version"], res)
    seen[key] += 1
    if seen[key] > 1:
        row["device_token"] += f"-{seen[key]}"
    out.append(row)

with open(out_path, "w") as f:
    f.write("[\n" + ",\n".join("  " + json.dumps(o, ensure_ascii=False) for o in out) + "\n]\n")

print(f"kept {len(out)} of {len(data['rows'])}")
for k, v in skips.most_common(): print(f"  skip {k}: {v}")
print("unmatched hardware (in otherwise usable rows):")
for k, v in unmatched.most_common(): print(f"  {k}: {v}")
print("by layer:", collections.Counter(o["port_runtime"] for o in out).most_common())
