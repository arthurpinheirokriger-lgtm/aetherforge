"""Empacota o programa e o caderno num DMG (ISO9660 + UDIF) que o Mac abre."""

import base64
import json
import struct
import sys
from pathlib import Path

SECTOR = 2048
UDIF = 512


def both16(n: int) -> bytes:
    return struct.pack("<H", n) + struct.pack(">H", n)


def both32(n: int) -> bytes:
    return struct.pack("<I", n) + struct.pack(">I", n)


def be32(n: int) -> bytes:
    return struct.pack(">I", n)


def be64(n: int) -> bytes:
    return struct.pack(">Q", n)


def susp(sig: bytes, payload: bytes) -> bytes:
    return sig + bytes([4 + len(payload), 1]) + payload


def px(mode: int, nlink: int = 1, serial: int = 1) -> bytes:
    payload = b"".join(both32(n) for n in (mode, nlink, 0, 0, serial))
    return susp(b"PX", payload)


def nm(name: str) -> bytes:
    return susp(b"NM", bytes([0]) + name.encode("utf-8"))


def sp() -> bytes:
    return b"SP" + bytes([7, 1, 0xBE, 0xEF, 0])


def er() -> bytes:
    ident, desc, src = b"RRIP_1991A", b"ROCK RIDGE", b"RRIP"
    payload = bytes([len(ident), len(desc), len(src), 1]) + ident + desc + src
    return susp(b"ER", payload)


def stamp() -> bytes:
    return bytes([126, 12, 21, 12, 0, 0, 0])


def long_stamp() -> bytes:
    return b"2026122112000000" + bytes([0])


def dir_record(name: bytes, extent: int, size: int, flags: int, extra: bytes) -> bytes:
    name_len = len(name)
    base = 33 + name_len
    pad = b"\x00" if base % 2 else b""
    rec_len = base + len(pad) + len(extra)
    if rec_len > 255:
        raise SystemExit(f"registro ISO longo demais ({rec_len})")
    rec = bytearray(rec_len)
    rec[0] = rec_len
    rec[2:6] = struct.pack("<I", extent)
    rec[6:10] = struct.pack(">I", extent)
    rec[10:14] = struct.pack("<I", size)
    rec[14:18] = struct.pack(">I", size)
    rec[18:25] = stamp()
    rec[25] = flags
    rec[28:30] = struct.pack("<H", 1)
    rec[30:32] = struct.pack(">H", 1)
    rec[32] = name_len
    rec[33 : 33 + name_len] = name
    rec[33 + name_len + len(pad) :] = extra
    return bytes(rec)


def text(value: str, width: int) -> bytes:
    raw = value.encode("ascii", "replace")[:width]
    return raw + b" " * (width - len(raw))


def build_iso(files: list[tuple[str, str, bytes, int]]) -> bytes:
    """files: (iso name, display name, data, mode)."""
    path_l = bytes([1, 0]) + struct.pack("<I", 20) + struct.pack("<H", 1) + b"\x00\x00"
    path_m = bytes([1, 0]) + struct.pack(">I", 20) + struct.pack(">H", 1) + b"\x00\x00"
    file_sectors: list[tuple[str, str, bytes, int, int]] = []
    cursor = 21
    for iso_name, display, data, mode in files:
        file_sectors.append((iso_name, display, data, mode, cursor))
        cursor += (len(data) + SECTOR - 1) // SECTOR

    def make_dir(size: int) -> bytes:
        parts = [
            dir_record(b"\x00", 20, size, 2, sp() + px(0o040755, nlink=2, serial=1) + er()),
            dir_record(b"\x01", 20, size, 2, px(0o040755, nlink=2, serial=1)),
        ]
        for index, (iso_name, display, data, mode, extent) in enumerate(file_sectors, start=2):
            parts.append(
                dir_record(
                    f"{iso_name};1".encode("ascii"),
                    extent,
                    len(data),
                    0,
                    px(mode, serial=index) + nm(display),
                )
            )
        return b"".join(parts)

    directory = make_dir(0)
    directory = make_dir(len(directory))
    if len(directory) != len(make_dir(0)) or len(directory) > SECTOR:
        raise SystemExit("diretório ISO inválido")

    total = cursor
    pvd = bytearray(SECTOR)
    pvd[0] = 1
    pvd[1:6] = b"CD001"
    pvd[6] = 1
    pvd[8:40] = text("FOLIO", 32)
    pvd[40:72] = text("FOLIO_PROGRAMA", 32)
    pvd[80:88] = both32(total)
    pvd[120:124] = both16(1)
    pvd[124:128] = both16(1)
    pvd[128:132] = both16(SECTOR)
    pvd[132:140] = both32(len(path_l))
    pvd[140:144] = struct.pack("<I", 18)
    pvd[148:152] = struct.pack(">I", 19)
    pvd[156:190] = dir_record(b"\x00", 20, len(directory), 2, b"")
    pvd[190:318] = text("FOLIO", 128)
    pvd[318:446] = text("FOLIO", 128)
    pvd[446:574] = text("FOLIO", 128)
    pvd[574:702] = text("FOLIO", 128)
    pvd[813:830] = long_stamp()
    pvd[830:847] = long_stamp()
    pvd[880] = 1
    term = bytearray(SECTOR)
    term[0] = 255
    term[1:6] = b"CD001"
    term[6] = 1
    blob = bytearray(total * SECTOR)
    blob[16 * SECTOR : 17 * SECTOR] = pvd
    blob[17 * SECTOR : 18 * SECTOR] = term
    blob[18 * SECTOR : 18 * SECTOR + len(path_l)] = path_l
    blob[19 * SECTOR : 19 * SECTOR + len(path_m)] = path_m
    blob[20 * SECTOR : 20 * SECTOR + len(directory)] = directory
    for _iso, _display, data, _mode, extent in file_sectors:
        start = extent * SECTOR
        blob[start : start + len(data)] = data
    return bytes(blob)


def plist(mish: bytes) -> bytes:
    encoded = base64.b64encode(mish).decode("ascii")
    wrapped = "\n".join(encoded[i : i + 68] for i in range(0, len(encoded), 68))
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
<key>resource-fork</key>
<dict>
<key>blkx</key>
<array>
<dict>
<key>Attributes</key>
<string>0x0050</string>
<key>CFName</key>
<string>whole disk (Apple_ISO : 0)</string>
<key>Data</key>
<data>
{wrapped}
</data>
<key>ID</key>
<string>0</string>
<key>Name</key>
<string>whole disk (Apple_ISO : 0)</string>
</dict>
</array>
</dict>
</dict>
</plist>
"""
    return xml.encode("utf-8")


def mish_table(sectors: int, length: int) -> bytes:
    runs = [
        be32(1) + be32(0) + be64(0) + be64(sectors) + be64(0) + be64(length),
        be32(0xFFFFFFFF) + be32(0) + be64(sectors) + be64(0) + be64(0) + be64(0),
    ]
    head = bytearray(204)
    head[0:4] = b"mish"
    head[4:8] = be32(1)
    head[16:24] = be64(sectors)
    head[36:40] = be32(len(runs))
    head[200:204] = be32(len(runs))
    return bytes(head) + b"".join(runs)


def koly(data_length: int, plist_off: int, plist_len: int, sectors: int) -> bytes:
    buf = bytearray(512)
    buf[0:4] = b"koly"
    buf[4:8] = be32(4)
    buf[8:12] = be32(512)
    buf[12:16] = be32(1)
    buf[32:40] = be64(data_length)
    buf[56:60] = be32(1)
    buf[60:64] = be32(1)
    buf[216:224] = be64(plist_off)
    buf[224:232] = be64(plist_len)
    buf[488:492] = be32(1)
    buf[492:500] = be64(sectors)
    return bytes(buf)


def wrap_dmg(iso: bytes) -> bytes:
    if len(iso) % UDIF:
        iso += b"\x00" * (UDIF - (len(iso) % UDIF))
    sectors = len(iso) // UDIF
    table = mish_table(sectors, len(iso))
    xml = plist(table)
    out = iso + xml + koly(len(iso), len(iso), len(xml), sectors)
    if out[-512:-508] != b"koly":
        raise SystemExit("koly fora do lugar")
    return out


README = """Folio — o programa e o caderno

Esta imagem traz o programa de treino e o mesmo caderno que está no Folio.
Não é a Wikipédia inteira. É o texto inteiro destes artigos, fora do navegador.

Para usar no Mac:
1. Abra esta imagem.
2. Arraste os arquivos para uma pasta sua, ou clique duas vezes em Iniciar.command.
3. Iniciar.command copia tudo para a pasta Folio, dentro da sua pasta pessoal.
4. Se o PyTorch já estiver instalado, o treino começa e grava pesos/modelo.pt.
   Se não estiver, o caderno e o programa ficam copiados. O treino é:
   python3 forja.py --text caderno.txt --out pesos --steps 40

O modelo tem milhões de parâmetros, o tamanho que cabe numa máquina comum.
Os artigos estão em caderno.txt e, um a um, em artigos.json.
"""

LAUNCHER = """#!/bin/bash
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/Folio"
mkdir -p "$DEST/pesos"
cp -f "$HERE/forja.py" "$HERE/caderno.txt" "$HERE/artigos.json" "$HERE/Leia-me.txt" "$DEST/"
if [ -f "$HERE/modelo.pt" ]; then
  cp -f "$HERE/modelo.pt" "$DEST/pesos/modelo.pt"
fi
echo "O programa e o caderno estão em $DEST"
if python3 -c "import torch" >/dev/null 2>&1; then
  python3 "$DEST/forja.py" --text "$DEST/caderno.txt" --out "$DEST/pesos" --steps 40
  echo "Modelo gravado em $DEST/pesos/modelo.pt"
else
  echo "Para treinar: python3 forja.py --text caderno.txt --out pesos --steps 40"
fi
"""


def main() -> None:
    text_path, json_path, model_path, dest = sys.argv[1:5]
    files = [
        ("LEIA-ME.TXT", "Leia-me.txt", README.encode("utf-8"), 0o100644),
        ("INICIAR.COMMAND", "Iniciar.command", LAUNCHER.encode("utf-8"), 0o100755),
        ("FORJA.PY", "forja.py", Path("/workspace/programa/forja.py").read_bytes(), 0o100644),
        ("CADERNO.TXT", "caderno.txt", Path(text_path).read_bytes(), 0o100644),
        ("ARTIGOS.JSON", "artigos.json", Path(json_path).read_bytes(), 0o100644),
    ]
    model = Path(model_path)
    if model.exists() and model.stat().st_size > 0:
        files.append(("MODELO.PT", "modelo.pt", model.read_bytes(), 0o100644))
    iso = build_iso(files)
    if iso[16 * SECTOR + 1 : 16 * SECTOR + 6] != b"CD001":
        raise SystemExit("ISO sem descritor")
    blob = wrap_dmg(iso)
    dest_path = Path(dest)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    dest_path.write_bytes(blob)
    print("dmg", dest_path, blob.__len__(), "arquivos", len(files))


if __name__ == "__main__":
    main()
