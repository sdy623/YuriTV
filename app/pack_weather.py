"""Decode local broadcast forecast tables. No archived forecasts."""
from datetime import date, datetime, time, timedelta, timezone
import struct

JST = timezone(timedelta(hours=9))
PID, SID, TSID = 1244, 151, 16400
PAGE, REGION, PAYLOAD = 4096, 4097, 4098


def uint(value):
    return int.from_bytes(value, "big")


def unpack_records(content):
    cursor = 0
    while cursor < len(content):
        size = content[cursor]
        end = cursor + size + 1
        if not size or end > len(content):
            raise ValueError("truncated variable-length record")
        yield content[cursor + 1:end]
        cursor = end


def region_code_ranges(raw):
    """Decode the ARIB STD-B24 volume 2 Annex B base format as inclusive 7-digit ranges."""
    if len(raw) % 4:
        raise ValueError("misaligned postal base record")
    words = [tuple(raw[i:i + 4]) for i in range(0, len(raw), 4)]
    index = 0
    while index < len(words):
        prefix, x, y, z = words[index]
        index += 1
        if prefix < 128:  # One range, or two short ranges when reserved slots are populated.
            for (start, end) in ((prefix, x & 127), (y & 127, z & 127)):
                if start == end == 127:
                    continue
                if not (0 <= start <= end <= 99):
                    raise ValueError("invalid 2-digit postal range")
                yield start * 100000, (end + 1) * 100000 - 1
            continue
        prefix &= 127
        if prefix > 99:
            raise ValueError("invalid postal prefix")
        flag = x >> 4
        a, b, c, d, e = x & 15, y >> 4, y & 15, z >> 4, z & 15
        p3 = prefix * 10

        def decimal(digits):
            if any(n > 9 for n in digits):
                raise ValueError("invalid decimal digit in postal range")
            return int("".join(map(str, digits)))

        if flag == 8:
            for digit in (a, b, c, d, e):
                if digit == 15:
                    continue
                point = p3 + decimal((digit,))
                yield point * 10000, (point + 1) * 10000 - 1
        elif flag == 9:
            for lo, hi in ((b, c), (d, e)):
                if lo == hi == 15:
                    continue
                start, end = p3 + decimal((lo,)), p3 + decimal((hi,))
                if end < start:
                    raise ValueError("descending 3-digit postal range")
                yield start * 10000, (end + 1) * 10000 - 1
        elif flag == 10:
            for pair in ((b, c), (d, e)):
                if pair == (15, 15):
                    continue
                point = (p3 + decimal((a,))) * 100 + decimal(pair)
                yield point * 100, (point + 1) * 100 - 1
        elif flag in (11, 13):
            if index == len(words):
                raise ValueError("unterminated postal range")
            stop_prefix, fx, fy, fz = words[index]
            index += 1
            if stop_prefix < 128 or (stop_prefix & 127) > 99 or fx >> 4 != flag + 1:
                raise ValueError("invalid postal range end")
            end_digits = (fx & 15, fy >> 4, fy & 15, fz >> 4, fz & 15)
            width = 3 if flag == 11 else 5
            scale = 100 if width == 3 else 1
            start = (prefix * 10**width + decimal((a, b, c, d, e)[:width])) * scale
            end = (((stop_prefix & 127) * 10**width + decimal(end_digits[:width])) + 1) * scale - 1
            if end < start:
                raise ValueError("descending postal range")
            yield start, end
        elif flag == 15:
            point = prefix * 100000 + decimal((a, b, c, d, e))
            yield point, point
        else:
            raise ValueError(f"unsupported postal range flag {flag}")


def postal_ranges(raw):
    if not raw or raw[0] != len(raw) - 1:
        raise ValueError("invalid ZipCode field length")
    intervals = []
    for record in unpack_records(raw[1:]):
        n = record[0]
        if n >= len(record):
            raise ValueError("invalid postal exclusion length")
        excluded = list(region_code_ranges(record[1:n + 1]))
        included = list(region_code_ranges(record[n + 1:]))
        for left, right in excluded:
            included = [remainder for start, stop in included for remainder in
                        ((start, min(stop, left - 1)), (max(start, right + 1), stop))
                        if remainder[0] <= remainder[1]]
        intervals.extend(included)
    union = []
    for start, stop in sorted(intervals):
        if union and start <= union[-1][1] + 1:
            union[-1][1] = max(union[-1][1], stop)
        else:
            union.append([start, stop])
    return union


def strings(record, pos, count):
    output = []
    for _ in range(count):
        end = pos + 1 + record[pos]
        if end > len(record):
            raise ValueError("truncated locality name")
        output.append(record[pos + 1:end].decode("euc_jp"))
        pos = end
    return output, pos


def locations(post, areas):
    regions = []
    for row in unpack_records(areas):
        (_, prefecture), end = strings(row, 2, 2)
        if len(row) != end + 6:
            raise ValueError("invalid prefecture bounds")
        regions.append((uint(row[end:end + 3]), uint(row[end + 3:]), prefecture))
    for row in unpack_records(post):
        ident = uint(row[:3])
        (parent, name, _, kana), end = strings(row, 3, 4)
        if len(row) < end + 5:
            raise ValueError("invalid municipality record")
        prefecture = next((n for low, high, n in regions if low <= ident <= high), None)
        yield dict(id=ident, name=name, kana=kana, parent=parent, prefecture=prefecture,
                   stationId=uint(row[end:end + 3]), postalRanges=postal_ranges(row[end + 4:]))


def table_rows(content, size):
    if len(content) % size:
        raise ValueError("truncated fixed-length forecast row")
    seen = set()
    for pos in range(0, len(content), size):
        row = content[pos:pos + size]
        station = uint(row[:3])
        if station in seen:
            raise ValueError("duplicate forecast station")
        seen.add(station)
        yield station, row[3:]


def anchor(day, capture):
    """BML uses broadcast clock month/year. Use the supplied capture date for this archive."""
    if capture is None:
        return None
    target = next((capture + timedelta(days=i) for i in range(3)
                   if (capture + timedelta(days=i)).day == day), None)
    if target is None:
        raise ValueError(f"day-of-month {day} does not match capture date {capture}")
    return target


def temperature(value):
    return value if -99 <= value <= 99 else None


def forecast_tables(short, week, capture, *, include_today=False):
    rows = {}
    for station, row in table_rows(short, 37):
        first = anchor(row[0], capture)
        if row[1] not in range(0, 24, 3):
            raise ValueError("invalid forecast start hour")
        times = datetime.combine(first, time(row[1]), JST) if first else None
        rows[station] = {"periods": [
            dict(at=(times + timedelta(hours=3 * i)).isoformat() if times else None,
                 dayOfMonth=(first + timedelta(hours=row[1] + 3 * i)).day if first else
                            (row[0] if row[1] + 3 * i < 24 else None),
                 hour=(row[1] + 3 * i) % 24, code=None if code == 255 else code,
                 tempC=temperature(value), precipMm=rain if rain < 9999 else None)
            for i, (code, value, rain) in enumerate(zip(
                row[2:10], struct.unpack("8b", row[10:18]), struct.unpack(">8H", row[18:])))],
            "days": []}
    for station, row in table_rows(week, 34):
        first = anchor(row[2], capture)
        low, high = struct.unpack("7b", row[10:17]), struct.unpack("7b", row[17:24])
        entry = rows.setdefault(station, {"periods": [], "days": []})
        if include_today:
            entry["today"] = dict(date=first.isoformat() if first else None,
                                  code=None if row[3] == 255 else row[3],
                                  lowC=temperature(low[0]), highC=temperature(high[0]))
        entry["days"] = [
            dict(date=(first + timedelta(days=i)).isoformat() if first else None,
                 offsetDays=i, code=None if row[3 + i] == 255 else row[3 + i],
                 lowC=temperature(low[i]), highC=temperature(high[i]),
                 precipPct=row[24 + i] if row[24 + i] <= 100 else None)
            for i in range(1, 7)]
    return rows


def summary_text(raw):
    if len(raw) < 5 or raw[0] != len(raw) - 1 or raw[3] != len(raw) - 4:
        raise ValueError("invalid national weather bulletin")
    return raw[4:].decode("euc_jp")


def forecast_from_modules(modules, capture, bml, *, captured_at=None, include_today=False):
    """Read only BS Asahi's known binary tables, not its executable documents."""

    def unpack(mid):
        return {name: payload for name, _, payload in bml.parts(modules.get(mid, b""))}

    page, region, payload = unpack(PAGE), unpack(REGION), unpack(PAYLOAD)
    if "bsa-wxcd.btb" not in payload:
        raise ValueError("national bulletin missing; the carousel is absent or incomplete")
    summary = summary_text(payload["bsa-wxcd.btb"])
    geo = list(locations(payload["bsa-yubin-amedas.btb"], region["area.btb"])) if (
        "bsa-yubin-amedas.btb" in payload and "area.btb" in region) else []
    wx = forecast_tables(payload.get("bsa-jikeiretsu.btb", b""),
                         payload.get("bsa-week.btb", b""), capture, include_today=include_today)
    used = {item["code"] for series in wx.values() for group in ("periods", "days")
            for item in series[group] if item["code"] is not None}
    palette = bml.colors(page.get("common.clt", b""))
    icons = {}
    if "common.clt" in page:
        for code in sorted(used):
            asset = page.get(f"top_weather_icon_{code}.png")
            if asset and (processed := bml.image(asset, palette)):
                icons[code] = processed[2]
    source_info = dict(name="BS Asahi", sid=SID, tsid=TSID)
    result = dict(version=1, captureDate=capture.isoformat() if capture else None,
                  capturedAt=captured_at and captured_at.isoformat(), issuedAt=None,
                  source=source_info, summary=summary, locations=geo, forecasts=wx, icons=icons)
    diagnostics = dict(forecastStations=len(wx), locations=len(geo),
                       tableBytes={k: len(v) for k, v in payload.items() if k.endswith(".btb")},
                       bulletinHeader=payload["bsa-wxcd.btb"][:4].hex(" "),
                       orphanLocations=[l["id"] for l in geo if l["stationId"] not in wx],
                       weatherCodes=sorted(used), missingIcons=sorted(used - icons.keys()),
                       postalRanges=sum(len(l["postalRanges"]) for l in geo))
    return result, diagnostics
