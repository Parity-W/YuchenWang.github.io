# SPDX-License-Identifier: MIT
"""Synthetic data only. No installed Garmin SDK or network required."""
import base64
import io
import struct
import unittest
import zipfile
from unittest.mock import patch

import atlas_laps
from atlas_laps import extract_laps


# The same synthetic FIT activity as tools/test_fit.cjs. Includes deliberately
# irrelevant record fields, two laps and fractional cadence.
SDK = base64.b64decode(
    "DiDnUsUAAAAuRklUAAVAAAAAAAQAAQABAoQCAoQEBIYABAEAewAox45FQQAAFAAE/QSGAwECAASFAQSF"
    "ASjHjkWZh9YSAFzqBgBCAAATAAX+AoQIBIYJBIYRAQJQAQICAADQbAQAoIYBAFVAAgEA8LoEAKCGAQBV"
    "QEMAABIADP4ChAgEhgkEhhIBAlwBAgIEhgUBAAYBABkChBoChFsChIYChAMAAMAnCQBADQMAVUAox45F"
    "AQQAAAIACgnILUQAACIAAv0EhgUEhgSAyY5FADqPRc1U")
LAPS = [{"dist": 1, "pace": 290, "cad": 171}, {"dist": 1, "pace": 310, "cad": 171}]


def fit(payload):
    data = struct.pack("<BBHI4s", 12, 32, 0, len(payload), b".FIT") + payload
    crc = 0
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0xA001 if crc & 1 else 0)
    return data + struct.pack("<H", crc)


def archive(*files, method=zipfile.ZIP_DEFLATED):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", method) as z:
        for i, data in enumerate(files):
            z.writestr(f"activity/{i}.FIT", data)
    return output.getvalue()


class PortableLaps(unittest.TestCase):
    def test_original_and_zip_return_only_public_lap_metrics(self):
        for raw in [SDK, archive(SDK), archive(SDK, method=zipfile.ZIP_STORED)]:
            self.assertEqual(extract_laps(raw), LAPS)

    def test_compressed_records_and_big_endian_lap_with_extensions(self):
        # Full timestamp in slot 1, compressed records in slot 3 spanning
        # rollover, then slot 3 is redefined for big-endian laps.
        records = bytes([65, 0, 0, 20, 0, 1, 253, 4, 134, 1, 29, 0, 0, 64,
                         67, 0, 0, 20, 0, 1, 3, 1, 2, 0xfe, 152, 0xe1, 155])
        fields = bytes([0x63, 0, 1, 0, 19, 5, 9, 4, 134, 17, 1, 2, 15, 1, 2,
                        8, 4, 134, 80, 1, 2, 1, 20, 2, 0])
        row = struct.pack(">IBBIBH", 123456, 79, 140, 290123, 17, 103)
        self.assertEqual(extract_laps(fit(records + fields + b"\xe2" + row)),
                         [{"dist": 1.23456, "pace": round(290.123 * 1000 / 1234.56, 3),
                           "cad": 158.27}])

    def test_missing_cadence_and_invalid_laps(self):
        fields = bytes([0x40, 0, 0, 19, 0, 3, 8, 4, 134, 9, 4, 134, 17, 1, 2])
        payload = fields + b"".join(struct.pack("<BIIB", 0, 300000, distance, cadence)
                                    for distance, cadence in ((0, 80), (0xffffffff, 80),
                                                              (100000, 255), (50000, 204)))
        self.assertEqual(extract_laps(fit(payload)),
                         [{"dist": 1, "pace": 300}, {"dist": .5, "pace": 600}])

    def test_rejects_damaged_unknown_and_ambiguous_inputs(self):
        for raw in (b"", b"PK", SDK[:-1], SDK[:-1] + bytes([SDK[-1] ^ 1]),
                    fit(b"\x01"), fit(b"\x60\x00\x00\x13\x00\x00"),
                    archive(SDK, SDK), archive(SDK)[:-20]):
            self.assertEqual(extract_laps(raw), [])

    def test_bounds_raw_and_expanded_sizes(self):
        with patch.object(atlas_laps, "MAX_BYTES", len(SDK) - 1):
            self.assertEqual(extract_laps(SDK), [])
        compressed = archive(bytes(10000))
        with patch.object(atlas_laps, "MAX_BYTES", len(compressed)):
            with patch.object(zipfile.ZipFile, "open", side_effect=AssertionError):
                self.assertEqual(extract_laps(compressed), [])
