"""Desktop BDA tuner discovery and stable tuning plans. No automatic device access."""
from pathlib import Path
import secrets
import subprocess

import receiver_scan as scan


# tools/isdbs-b2/service/stations/networks.tsv (ONID 4). Retain the TSID,
# not the list offset: several transports share one BS carrier.
BS = (0x4010, 0x4011, 0x4012, 0x4030, 0x4631, 0x4632, 0x4450, 0x4451,
      0x4090, 0x4092, 0x40d0, 0x40d1, 0x46d2, 0x40f1, 0x40f2, 0x48f3,
      0x4730, 0x4731, 0x4732, 0x4733, 0x4750, 0x4751, 0x4752, 0x4770, 0x4971, 0x4973)
MODES = {"Terrestrial": ("ISDB-T", "6MHz"), "BS": ("BS",)}
ERRORS = {
    21: "The selected Windows BDA tuner was not found.",
    22: "This BDA tuning profile is not available.",
    23: "Windows could not create the DirectShow transport filter.",
    24: "Windows could not open this BDA tuner.",
    25: "No direct TS output. Use the manufacturer's BonDriver or a compatible BDA bridge.",
    26: "BDA transport buffer overflow. Stop playback and try again.",
    27: "Check the capture filter paired with this BDA tuner.",
}
DISCOVERY_ERROR = "Windows could not list BDA tuners."
CHOOSE = "Choose a listed BDA tuner."


def plan(band):
    if band == "Terrestrial":
        return [(0, 13+n, label) for n, label in enumerate(scan.UHF.values())]
    return [(4, tid & 0xfff, f"BS-{tid >> 4 & 31:02} · TSID {tid}") for tid in BS]


def validate(slot, band):
    if (slot["mode"] not in MODES[band] or not isinstance(slot["device"], str)
            or not isinstance(slot["name"], str) or not 0 < len(slot["device"]) <= 2048
            or not 0 < len(slot["name"]) <= 256
            or not (slot["name"]+slot["device"]).isprintable()):
        raise ValueError(CHOOSE)
    result = dict(kind="BDA", mode=slot["mode"], arch="x64", device=slot["device"], name=slot["name"])
    if "capture" in slot:
        for key, limit in (("capture",2048),("captureName",256)):
            if not isinstance(slot[key],str) or not 0<len(slot[key])<=limit or not slot[key].isprintable():
                raise ValueError(CHOOSE)
            result[key]=slot[key]
    return result


def enumerate_devices(runtime):
    # Only the native host resolves a moniker. No device paths in web content.
    result = subprocess.run([Path(runtime)/"BonHost-x64.exe", "--bda-list"],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            creationflags=subprocess.CREATE_NO_WINDOW, check=True, timeout=5)
    if len(result.stdout) > 1 << 20:
        raise ValueError(DISCOVERY_ERROR)
    choices = {}
    for line in result.stdout.decode("utf-16-le").splitlines():
        category, name, key = line.split("\t")
        if len(choices) >= 256 or category not in ("C","T"):
            raise ValueError(DISCOVERY_ERROR)
        choices[secrets.token_hex(12)] = (name, key, category)
    return choices
