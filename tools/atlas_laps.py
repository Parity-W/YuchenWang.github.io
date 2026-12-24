# SPDX-License-Identifier: MIT
"""In-memory lap reader for the portable Run Atlas connector."""
import io
import struct
import zipfile
import zlib


MAX_BYTES = 24 * 1024 * 1024
# FIT lap message 19. Each entry specifies the field size and FIT base type.
# See the matching browser decoder in run/fit-import.js.
_FIELDS = {8: (4, 134), 9: (4, 134), 17: (1, 2), 80: (1, 2)}


def _crc_entry(value):
    for _ in range(8):
        value = (value >> 1) ^ (0xA001 if value & 1 else 0)
    return value


_CRC = tuple(map(_crc_entry, range(256)))


def _unzip(raw):
    # Bound the central directory before ZipFile allocates entries. A Garmin
    # download has one FIT member. Never extract files to the filesystem.
    end = raw.rfind(b"PK\x05\x06", max(0, len(raw) - 65557))
    if end < 0 or end + 22 > len(raw):
        return b""
    disk, directory, count, total, size, offset, comment = struct.unpack_from("<4H2IH", raw, end + 4)
    if (disk or directory or count != total or total > 128 or size > 65536 or
            offset + size != end or end + 22 + comment != len(raw)):
        return b""
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        fits = [m for m in archive.infolist() if m.filename.lower().endswith(".fit")]
        if len(fits) != 1:
            return b""
        item = fits[0]
        if (item.file_size > MAX_BYTES or item.flag_bits & 1 or
                item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
            return b""
        with archive.open(item) as stream:
            data = stream.read(MAX_BYTES + 1)
        return data if len(data) == item.file_size else b""


def _lap(raw, base, order, fields):
    values = {}
    for field, offset, length in fields:
        start = base + offset
        value = int.from_bytes(raw[start:start + length], order)
        if value != (1 << (8 * length)) - 1:
            values[field] = value
    meters = values.get(9, 0) / 100
    seconds = values.get(8, 0) / 1000
    if meters < 1 or seconds < 1:
        return None
    result = {"dist": round(meters / 1000, 5), "pace": round(seconds * 1000 / meters, 3)}
    if values.get(17):
        # Garmin records cycles per minute, including an optional 1/128 fraction.
        cadence = 2 * (values[17] + values.get(80, 0) / 128)
        if cadence <= 350:
            result["cad"] = round(cadence, 2)
    return result


def _decode(raw):
    if len(raw) < 14 or raw[0] not in (12, 14) or raw[8:12] != b".FIT":
        return []
    pos, end = raw[0], len(raw) - 2
    if pos + int.from_bytes(raw[4:8], "little") != end:
        return []
    crc = 0
    for byte in raw:
        crc = (crc >> 8) ^ _CRC[(crc ^ byte) & 255]
    if crc:
        return []

    slots = {}
    laps = []
    definitions = records = 0
    while pos < end:
        header = raw[pos]
        pos += 1
        records += 1
        if records > 500000:
            return []
        # Compressed headers encode the local slot in bits 5 and 6. No clock
        # reconstruction is needed to read lap timer duration and distance.
        compressed = header & 0x80
        slot = (header >> 5) & 3 if compressed else header & 15
        if not compressed and header & 0x40:
            definitions += 1
            if definitions > 4096 or pos + 5 > end or raw[pos + 1] > 1:
                return []
            order = "big" if raw[pos + 1] else "little"
            message = int.from_bytes(raw[pos + 2:pos + 4], order)
            count = raw[pos + 4]
            pos += 5
            size = 0
            selected = []
            for i in range(count):
                field, length, kind = struct.unpack_from("BBB", raw, pos)
                pos += 3
                if not length:
                    return []
                if message == 19 and field in _FIELDS:
                    if (length, kind) != _FIELDS[field]:
                        return []
                    selected.append((field, size, length))
                size += length
            if header & 0x20:  # Skip developer data by its declared size.
                extra = raw[pos]
                pos += 1
                for i in range(extra):
                    size += raw[pos + 1]
                    pos += 3
            if not size or pos > end:
                return []
            slots[slot] = size, order, selected
            continue
        if slot not in slots:
            return []
        size, order, selected = slots[slot]
        if pos + size > end:
            return []
        if selected:
            lap = _lap(raw, pos, order, selected)
            if lap:
                laps.append(lap)
                if len(laps) > 1024:
                    return []
        pos += size
    return laps


def extract_laps(raw):
    """Return distance, pace and optional cadence per lap or [] for unusable files."""
    if not isinstance(raw, (bytes, bytearray)) or len(raw) > MAX_BYTES:
        return []
    try:
        if raw.startswith(b"PK"):
            raw = _unzip(raw)
        return _decode(raw)
    except (ValueError, IndexError, OverflowError, RuntimeError, OSError, EOFError,
            struct.error, zipfile.BadZipFile, zlib.error):
        return []
