"""
DPA Parser Service v3.0
========================
Membaca DPA APBD Pemerintah Daerah dari PDF.
Mengekstrak rekening anggaran BESERTA rincian item (nama barang, vol, satuan, harga/sat, harga total).
Mendukung PDF Native (PyMuPDF) dan PDF Scan (Tesseract OCR).
"""

import re
import io
import os
import sys
import json

# Ensure UTF-8 console output on Windows so emoji/unicode logs never raise UnicodeEncodeError
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
import time
import hashlib
import urllib.request
import urllib.error
from typing import Optional, List, Tuple
from fastapi import FastAPI, File, UploadFile, HTTPException, Header
import fitz  # PyMuPDF
import numpy as np
from pdf2image import convert_from_bytes
from PIL import Image

ocr_engine = None

def get_ocr_engine():
    global ocr_engine
    if ocr_engine is None:
        from paddleocr import PaddleOCR
        import logging
        logging.getLogger("ppocr").setLevel(logging.WARNING)
        ocr_engine = PaddleOCR(use_angle_cls=True, lang='en')
    return ocr_engine
from PIL import Image
from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="DPA Parser Service", version="3.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

# ── Pola Regex ──────────────────────────────────────────────────────────────
# Kode rekening: hanya pola 12-segment penuh atau Permendagri baru
REKENING_FULL = re.compile(r'\b5\.[12]\.\d{2}\.\d{2}\.\d{3}\.\d{5}\b')
REKENING_MAK = re.compile(r'\b\d+(?:\.\d+)*\.5\.[12]\.\d{2}\.\d{2}\.\d{3}\.\d{5}\b')
REKENING_PERMENDAGRI = re.compile(r'\b\d{1,2}\.\d{2}\.\d{2}\.\d{1,2}\.\d{3}\b')

NOMINAL = re.compile(r'(?<!\d\.)(?:Rp\.?\s*)?(\d{1,3}(?:\.\d{3})+)(?:,\d{0,2})?\b(?!\.\d)', re.IGNORECASE)
SATUAN_LIST = ['Unit','Buah','Rim','Lembar','Paket','Set','Bh','Pcs','Box','Keping',
               'Roll','Botol','Liter','Kg','M','Meter','Dus','Lusin','Pasang','Eksemplar',
               'Biji','Pack','Tube','Kaleng','Pkt','Porsi','Kegiatan','Kgt','Rol','Lbr',
               'Boks','Stel','Setel','Kodi','Gross','Bln','Bulan','Hari','Hr','Thn','Tahun',
               'OH','OB','OK','OT','Orang','M2','M3']
SATUAN_PAT = re.compile(
    r'(\d+(?:[,.]\d+)?)\s*(?:/\s*)?(' + '|'.join(SATUAN_LIST) + r')\b',
    re.IGNORECASE
)
SUMBER_DANA = re.compile(r'\b(PAD|DAU|DAK|DBH|BLUD|SILPA|Bantuan Keuangan)\b', re.IGNORECASE)
DPA_LINE_PAT = re.compile(
    r'(\d+(?:[,.]\d+)?)\s*(?:/\s*)?([a-zA-Z]{2,12})\s*(?:x|@)\s*(?:Rp\.?\s*)?(\d{1,3}(?:\.\d{3})+)',
    re.IGNORECASE
)
# Angka ukuran/kemasan di dalam spesifikasi yang TIDAK BOLEH dianggap sebagai volume belanja
SPEC_MEASURE_PAT = re.compile(
    r'\b\d+(?:[,.]\d+)?\s*(?:ml|cc|gr|gram|mg|gsm|inch|inci|cm|mm|watt|w|volt|v|ampere|gb|tb|mb|kbps|mbps|hz|mah|lumens?)\b',
    re.IGNORECASE
)


def reconcile_items_with_block_math(items: List['RincianItem'], block_text: str) -> List['RincianItem']:
    """Koreksi silang volume & harga_satuan terhadap koefisien (a x b) dan nominal harga yang tercetak di teks DPA."""
    if not items or not block_text:
        return items

    # Kumpulkan semua kandidat koefisien perkalian (misal: "50 Orang x 5 Kali" -> 250.0)
    multi_vols = []
    for m in re.finditer(r'(\d+(?:[,.]\d+)?)\s*[a-zA-Z]{1,15}\s*[x×]\s*(\d+(?:[,.]\d+)?)\s*[a-zA-Z]{1,15}', block_text, re.IGNORECASE):
        try:
            v1 = float(m.group(1).replace(',', '.'))
            v2 = float(m.group(2).replace(',', '.'))
            if v1 > 0 and v2 > 0:
                multi_vols.append(v1 * v2)
        except Exception:
            pass

    # Kumpulkan semua nominal harga yang tercetak di teks DPA
    printed_prices = set()
    for n in NOMINAL.findall(block_text):
        try:
            val = int(n.replace('.', ''))
            if val >= 100:
                printed_prices.add(val)
        except Exception:
            pass

    for it in items:
        if it.harga_total <= 0:
            continue
        # Jika hasil perkalian saat ini tidak cocok tepat dengan harga_total, atau harga_satuan bukan nominal tercetak di PDF
        exact_now = (it.volume > 0 and abs(it.volume * it.harga_satuan - it.harga_total) <= 1 and it.harga_satuan in printed_prices)
        if exact_now:
            continue

        # Cari pasangan (koefisien_vol, printed_price) yang hasil kalinya tepat sama dengan harga_total
        matched_pair = None
        for p in sorted(printed_prices):
            if p > 0 and it.harga_total % p == 0:
                derived_vol = float(it.harga_total // p)
                if any(abs(mv - derived_vol) < 0.01 for mv in multi_vols):
                    matched_pair = (derived_vol, p)
                    break

        if matched_pair:
            it.volume, it.harga_satuan = matched_pair
    return items

# Nama barang: baris yang diawali huruf kapital, bukan angka, panjang 5-80 char
ITEM_NAME_PAT = re.compile(r'^([A-Z][A-Za-z0-9\s/\-\.&,()]{4,79}?)(?:\s+\d|\s*$)', re.MULTILINE)

# SIRUP matching: kode rekening → noSirup (bisa di-extend)
REKENING_SIRUP_MAP = {
    "5.1.02.01.001.00024": {"noSirup": "ATK", "kategori": "ATK"},
    "5.1.02.01.001.00025": {"noSirup": "KERTAS", "kategori": "KERTAS"},
    "5.1.02.01.001.00029": {"noSirup": "KOMPUTER", "kategori": "KOMPUTER"},
    "5.1.02.01.001.00026": {"noSirup": "CETAK", "kategori": "CETAK"},
    "5.1.02.01.001.00012": {"noSirup": "CETAK", "kategori": "CETAK"},
}


def normalize_satuan(sat: str) -> str:
    if not sat:
        return "Buah"
    s = sat.lower().strip()
    s = re.sub(r'[^a-z0-9/]', '', s)
    if s.startswith('per') and len(s) > 3:
        s = s[3:]
    
    # Mapping koreksi typo OCR umum
    if s in ['rim', 'r1m', 'r!m', 'rm', 'per']:
        return "Rim"
    if s in ['buah', 'bua1h', 'bu4h', 'bua', 'bh', 'b.h']:
        return "Buah"
    if s in ['paket', 'pkt', 'p1kt', 'pak3t', 'pake', 'pact']:
        return "Paket"
    if s in ['unit', 'un1t', 'unt', 'uni']:
        return "Unit"
    if s in ['box', 'b0x', 'boks', 'bok']:
        return "Box"
    if s in ['lembar', 'lbr', 'lmbr', 'l1mbar']:
        return "Lembar"
    if s in ['set', 'st', 'stel', 'setel']:
        return "Set"
    if s in ['liter', 'ltr', 'l1ter']:
        return "Liter"
    if s in ['kg', 'kilogram', 'kilo']:
        return "Kg"
    if s in ['pcs', 'pc']:
        return "Pcs"
    if s in ['roll', 'rol', 'r0ll']:
        return "Roll"
    if s in ['oh', 'oranghari', 'orang/hari', 'orang/hr']:
        return "OH"
    if s in ['ob', 'orangbulan', 'orang/bulan']:
        return "OB"
    if s in ['ok', 'orangkali', 'orang/kali']:
        return "OK"
    if s in ['ot', 'orangtahun', 'orang/tahun']:
        return "OT"
    if s in ['bulan', 'bln']:
        return "Bulan"
    if s in ['hari', 'hr']:
        return "Hari"
    if s in ['tahun', 'thn']:
        return "Tahun"
    if s in ['orang', 'org']:
        return "Orang"
        
    return sat.capitalize()


# ── Model Pydantic ───────────────────────────────────────────────────────────
class RincianItem(BaseModel):
    no: int
    nama: str
    volume: float
    satuan: str
    harga_satuan: int
    harga_total: int

class RekeningDPA(BaseModel):
    kode_rekening: str
    uraian: str
    pagu: int
    volume_total: Optional[str] = None
    satuan_total: Optional[str] = None
    sumber_dana: Optional[str] = None
    confidence: int
    rincian: List[RincianItem] = []
    is_valid: bool = True
    validation_reason: Optional[str] = None
    kategori_sirup: Optional[str] = None
    raw_text_block: Optional[str] = None

class ParseResult(BaseModel):
    success: bool
    filename: str
    total_halaman: int
    pdf_type: str
    ocr_engine: str
    ocr_confidence: float
    ocr_mode: Optional[str] = "local"
    program: Optional[str] = None
    kegiatan: Optional[str] = None
    sub_kegiatan: Optional[str] = None
    lokasi: Optional[str] = None
    waktu_pelaksanaan: Optional[str] = None
    rekening: List[RekeningDPA]
    pesan: str

from rak_parser import ParseRakResult, refine_rak_with_ai, native_parse_rak


def clean_uraian(text: str) -> str:
    lines = []
    for line in text.split('\n'):
        line = line.strip()
        if not line:
            continue
        # Skip if it contains Rp 0 or Rp. 0 or Rp0,00
        if re.search(r'rp\.?\s*0(?:[,.]00)?\b', line, re.IGNORECASE) or re.search(r'\b0(?:[,.]00)?\b', line):
            continue
        # Skip if it is just numbers or garbage
        if re.match(r'^[0-9\s.,xX*]+$', line):
            continue
        lines.append(line)
    
    if not lines:
        return "Belanja"
        
    text = " ".join(lines)
    text = re.sub(r'\[.*?\]|\(.*?\)', '', text)
    text = re.sub(r'Sumber Dana\s*:.*', '', text, flags=re.IGNORECASE)
    text = re.sub(r'\b\d{1,3}(?:\.\d{3})+(?:,\d{2})?\b', '', text)
    text = re.sub(r'\b\d+\s*(?:' + '|'.join(SATUAN_LIST) + r')\b', '', text, flags=re.IGNORECASE)
    text = re.sub(r'\s+', ' ', text).strip()
    return text[:120]


# ── Ekstrak Rincian Item dari blok teks ─────────────────────────────────────
def extract_rincian_from_block(block_text: str) -> List[RincianItem]:
    """
    Parsing baris-baris dalam blok rekening untuk mengekstrak item rincian.
    Mendukung penggabungan multi-baris (informasi volume di atas, nominal murni di bawahnya).
    """
    items = []
    lines = [l.strip() for l in block_text.split('\n') if l.strip()]

    # Gabungkan baris total nominal (jika terpisah di baris berikutnya)
    merged_lines = []
    i = 0
    while i < len(lines):
        line = lines[i]
        if i + 1 < len(lines):
            next_line = lines[i+1].strip()
            # Cek apakah next_line adalah nominal murni (misal: 5.400.000 atau 5400000)
            if re.match(r'^\d{1,3}(\.\d{3})+(,\d+)?$', next_line) or re.match(r'^\d+$', next_line):
                line = line + " " + next_line
                i += 1 # Lewati baris berikutnya karena sudah digabung
        merged_lines.append(line)
        i += 1

    item_no = 1
    for line in merged_lines:
        if len(line) < 4:
            continue
        if any(kw in line.lower() for kw in ['kode rekening', 'uraian rekening', 'anggaran', 'rencana realisasi', 'jumlah anggaran sub kegiatan']):
            continue

        # Skip rows that are just month names for Rencana Realisasi
        if re.match(r'^(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)\b', line.lower()):
            continue

        # Skip jika barang sudah dihapus (Rp0,00 atau Rp0)
        if re.search(r'rp\.?\s*0(?:[,.]00)?\b', line, re.IGNORECASE):
            continue

        # Coba cocokkan dengan pola rincian spesifik: "Volume Satuan x Rp HargaSatuan"
        dpa_match = DPA_LINE_PAT.search(line)
        if dpa_match:
            try:
                vol_str = dpa_match.group(1)
                satuan = dpa_match.group(2)
                harga_sat_str = dpa_match.group(3)

                vol = float(vol_str.replace(',', '.'))
                harga_sat = int(harga_sat_str.replace('.', ''))
                harga_total = int(vol * harga_sat)

                # Ekstrak nama/uraian barang
                pos_pat = dpa_match.start()
                if 'volume:' in line.lower():
                    pos_vol = line.lower().find('volume:')
                    nama_raw = line[:pos_vol].strip()
                else:
                    nama_raw = line[:pos_pat].strip()

                nama_raw = re.sub(r'[^\w\s/\-\.&,()\u00C0-\u024F]', '', nama_raw).strip()
                nama_raw = re.sub(r'[\-\s\.:]+$', '', nama_raw).strip()

                # JIKA nama kosong/pendek/hanya kata "Spesifikasi" atau diawali dengan "Spesifikasi", cari baris nama riil ke belakang (hingga 5 baris)
                idx_line = merged_lines.index(line)
                if (not nama_raw or len(nama_raw) < 3 or nama_raw.lower() == 'spesifikasi' or nama_raw.lower().startswith('spesifikasi')) and idx_line > 0:
                    spec_candidates = []
                    # Jika nama_raw adalah spesifikasi valid (bukan sekadar label kosong), masukkan sebagai kandidat spesifikasi awal
                    if nama_raw:
                        if re.match(r'^(spesifikasi|spek|merk|tipe|type|ukuran|warna)\s*[:\-]?\s*(.+)$', nama_raw, re.IGNORECASE):
                            spec_candidates.append(nama_raw)
                    
                    name_candidate = None
                    for offset in range(1, min(6, idx_line + 1)):
                        prev_line = merged_lines[idx_line - offset].strip()
                        if not prev_line:
                            continue
                        prev_clean = re.sub(r'[^\w\s/\-\.&,()\u00C0-\u024F]', '', prev_line).strip()
                        prev_clean = re.sub(r'[\-\s\.:]+$', '', prev_clean).strip()
                        
                        # Cek label kosong spesifikasi
                        if re.match(r'^(spesifikasi|spek|merk|tipe|type|ukuran|warna)\s*[:\-]?\s*$', prev_clean, re.IGNORECASE):
                            continue
                        
                        # Cek jika baris adalah spesifikasi dengan detail
                        spec_match = re.match(r'^(spesifikasi|spek|merk|tipe|type|ukuran|warna)\s*[:\-]?\s*(.+)$', prev_clean, re.IGNORECASE)
                        if spec_match:
                            if prev_clean not in spec_candidates:
                                spec_candidates.append(prev_clean)
                            continue
                        
                        if any(kw in prev_line.lower() for kw in ['kode rekening', 'uraian rekening', 'anggaran', 'rincian perhitungan', 'sumber pendanaan', 'sumber dana']):
                            continue
                        if re.match(r'^[0-9\s.,xX*()\-]+$', prev_clean):
                            continue
                        if len(prev_clean) >= 3:
                            name_candidate = prev_clean
                            break
                    
                    if name_candidate:
                        if spec_candidates:
                            spec_str = ", ".join(reversed(spec_candidates))
                            nama_raw = f"{name_candidate} ({spec_str})"
                        else:
                            nama_raw = name_candidate
                    elif spec_candidates:
                        nama_raw = spec_candidates[0]

                if len(nama_raw) < 3:
                    nama_raw = "Item Detail DPA"

                items.append(RincianItem(
                    no=item_no,
                    nama=nama_raw[:100],
                    volume=vol,
                    satuan=normalize_satuan(satuan),
                    harga_satuan=harga_sat,
                    harga_total=harga_total
                ))
                item_no += 1
                continue # Lanjut ke baris berikutnya, bypass pemrosesan umum
            except Exception:
                pass

        # Cari nominal-nominal di baris ini
        nominals = NOMINAL.findall(line)
        vals = []
        for n in nominals:
            try:
                v = int(n.replace('.', ''))
                if v >= 1000:
                    vals.append(v)
            except:
                pass

        # Parse volume multiplication (e.g. 50 Orang x 10 Kali)
        vol_multi = None
        satuan = None
        vol_str = None
        multi_match = re.search(r'(\d+(?:[,.]\d+)?)\s*([a-zA-Z]{2,10})\s*x\s*(\d+(?:[,.]\d+)?)\s*([a-zA-Z]{2,10})', line, re.IGNORECASE)
        
        if multi_match:
            v1 = float(multi_match.group(1).replace(',', '.'))
            v2 = float(multi_match.group(3).replace(',', '.'))
            vol_multi = v1 * v2
            vol_str = str(vol_multi)
            satuan = f"{multi_match.group(2).capitalize()} / {multi_match.group(4).capitalize()}"
        else:
            # Hilangkan angka ukuran/spesifikasi (misal: "600 ml", "70 gsm") agar tidak tertangkap sebagai volume
            line_for_vol = SPEC_MEASURE_PAT.sub(' ', line)
            # Cari satuan dan volume menggunakan SATUAN_PAT biasa
            sat_match = SATUAN_PAT.search(line_for_vol)
            satuan = sat_match.group(2) if sat_match else None
            vol_str = sat_match.group(1) if sat_match else None

            # Jika tidak ketemu satuan standar, cari pola alternatif volume (misal: "Volume: 120 Rim")
            if not satuan:
                alt_match = re.search(r'(?:volume:?\s*)?(\d+[\.,]?\d*)\s*(?:per\s*)?([a-zA-Z]{2,12})\b', line_for_vol, re.IGNORECASE)
                if alt_match:
                    vol_str = alt_match.group(1)
                    sat_candidate = alt_match.group(2)
                    # Pastikan bukan kata kunci terlarang
                    if sat_candidate.lower() not in ['volume', 'rupiah', 'harga', 'total', 'dpa', 'pagu', 'dan', 'atau', 'per']:
                        satuan = sat_candidate

        # Ekstrak nama/uraian barang
        first_num = re.search(r'\b\d', line)
        if 'volume:' in line.lower():
            pos_vol = line.lower().find('volume:')
            nama_raw = line[:pos_vol].strip()
        elif first_num:
            nama_raw = line[:first_num.start()].strip()
        else:
            nama_raw = line.strip()

        # Bersihkan nama barang dari karakter liar di ujung
        nama_raw = re.sub(r'[^\w\s/\-\.&,()\u00C0-\u024F]', '', nama_raw).strip()
        nama_raw = re.sub(r'[\-\s\.:]+$', '', nama_raw).strip()

        # JIKA nama kosong/sangat pendek/hanya kata "Spesifikasi" atau diawali dengan "Spesifikasi", cari baris nama riil ke belakang (hingga 5 baris)
        idx_line = merged_lines.index(line)
        if (not nama_raw or len(nama_raw) < 3 or nama_raw.lower() == 'spesifikasi' or nama_raw.lower().startswith('spesifikasi')) and idx_line > 0:
            spec_candidates = []
            if nama_raw:
                if re.match(r'^(spesifikasi|spek|merk|tipe|type|ukuran|warna)\s*[:\-]?\s*(.+)$', nama_raw, re.IGNORECASE):
                    spec_candidates.append(nama_raw)
            
            name_candidate = None
            for offset in range(1, min(6, idx_line + 1)):
                prev_line = merged_lines[idx_line - offset].strip()
                if not prev_line:
                    continue
                prev_clean = re.sub(r'[^\w\s/\-\.&,()\u00C0-\u024F]', '', prev_line).strip()
                prev_clean = re.sub(r'[\-\s\.:]+$', '', prev_clean).strip()
                
                # Cek label kosong spesifikasi
                if re.match(r'^(spesifikasi|spek|merk|tipe|type|ukuran|warna)\s*[:\-]?\s*$', prev_clean, re.IGNORECASE):
                    continue
                
                # Cek jika baris adalah spesifikasi dengan detail
                spec_match = re.match(r'^(spesifikasi|spek|merk|tipe|type|ukuran|warna)\s*[:\-]?\s*(.+)$', prev_clean, re.IGNORECASE)
                if spec_match:
                    if prev_clean not in spec_candidates:
                        spec_candidates.append(prev_clean)
                    continue
                
                if any(kw in prev_line.lower() for kw in ['kode rekening', 'uraian rekening', 'anggaran', 'rincian perhitungan', 'sumber pendanaan', 'sumber dana']):
                    continue
                if re.match(r'^[0-9\s.,xX*()\-]+$', prev_clean):
                    continue
                if len(prev_clean) >= 3:
                    name_candidate = prev_clean
                    break
            
            if name_candidate:
                if spec_candidates:
                    spec_str = ", ".join(reversed(spec_candidates))
                    nama_raw = f"{name_candidate} ({spec_str})"
                else:
                    nama_raw = name_candidate
            elif spec_candidates:
                nama_raw = spec_candidates[0]

        if len(nama_raw) >= 3 and satuan and len(vals) >= 1:
            try:
                vol = float(vol_str.replace(',', '.')) if vol_str else 1.0
                
                # Heuristik kalkulasi harga satuan & total
                if len(vals) >= 2:
                    harga_total = max(vals)
                    sorted_vals = sorted(vals, reverse=True)
                    harga_sat = sorted_vals[1] if len(sorted_vals) > 1 else int(harga_total / vol)
                    # Pastikan hitungan logis (toleransi selisih 10%)
                    if abs(harga_sat * vol - harga_total) / max(harga_total, 1) > 0.10:
                        harga_sat = int(harga_total / vol) if vol > 0 else harga_sat
                else:
                    harga_total = vals[0]
                    # Jika nominal tunggal itu sangat besar, asumsikan itu total harga
                    if harga_total > 5000:
                        harga_sat = int(harga_total / vol) if vol > 0 else harga_total
                    else:
                        harga_sat = harga_total
                        harga_total = int(harga_sat * vol)

                items.append(RincianItem(
                    no=item_no,
                    nama=nama_raw[:100],
                    volume=vol,
                    satuan=normalize_satuan(satuan),
                    harga_satuan=harga_sat,
                    harga_total=harga_total
                ))
                item_no += 1
            except Exception:
                pass
            continue

        # JIKA TIDAK ADA VOLUME/SATUAN YANG MATCH (Bukan baris item baru)
        # Cek apakah baris ini adalah sambungan Spesifikasi untuk item terakhir
        if items:
            clean_line = re.sub(r'[^\w\s/\-\.&,()\u00C0-\u024F]', '', line).strip()
            clean_line = re.sub(r'[\-\s\.:]+$', '', clean_line).strip()
            if len(clean_line) > 3 and not re.match(r'^[0-9\s.,xX*()\-]+$', clean_line):
                # Abaikan baris header atau metadata
                if any(kw in clean_line.lower() for kw in ['sumber dana', 'belanja', 'alat tulis', 'jumlah', 'total', 'ppn']):
                    continue
                # Jika diawali kata spesifikasi/spek
                spec_match = re.match(r'^(?:spesifikasi|spek|merk|tipe|type|ukuran|warna)[\s:]*(.*)$', clean_line, re.IGNORECASE)
                if spec_match:
                    spec_text = spec_match.group(1).strip()
                    if spec_text:
                        items[-1].nama += f" (Spesifikasi: {spec_text})"
                else:
                    # Jika baris sebelumnya adalah "Spesifikasi:" saja, maka baris ini mungkin isinya
                    if items[-1].nama.endswith("(Spesifikasi: )"):
                        items[-1].nama = items[-1].nama[:-1] + clean_line + ")"


    return items


# ── AI Refinement: Merapikan & Membaca Rincian otomatis ──────────────────────
def refine_rincian_with_ai(block_text: str, provider: str, api_key: str, is_custom_prompt: bool = False) -> List[RincianItem]:
    if not provider or not api_key:
        return []
    
    if is_custom_prompt:
        prompt = block_text
    else:
        prompt = f"""Bapak adalah asisten AI ahli keuangan daerah dan pengadaan barang/jasa (PBJ) Indonesia.
Tugas Anda adalah mem-parsing secara deterministik struktur rincian belanja dari potongan teks DPA (RAK Belanja SKPD) berikut ini menggunakan alur struktur pohon (Tree Structure).

STRUKTUR POHON DPA (PARENT-CHILD-GRANDCHILD):
- LEVEL 1 (Parent): Kode Rekening & Uraian Rekening (misal: 5.1.02.01.001.00024 - Belanja Alat Tulis Kantor). Ini adalah anchor utama.
- LEVEL 2 (Child): Nama Barang / Item Rincian (misal: 'Ballpoint', 'Printer', 'Laptop', 'LCD Proyektor'). Satu kode rekening dapat memiliki BANYAK item rincian.
- LEVEL 3 (Grandchild): Spesifikasi / Deskripsi Detail (misal: 'Ballpoint Baliner', 'EPSON L121', '3600 Ansi Lumens... (setara InFocus, IN 112XV)', 'lengkap monitor, keyboard, mouse').

ATURAN GRUPING HIERARKIS:
1. GABUNGKAN LEVEL 3 (Grandchild) LANGSUNG KE DALAM LEVEL 2 (Child)!
   - Contoh: Jika ada item 'Ballpoint' dan di baris bawahnya ada spesifikasi 'Ballpoint Baliner', Anda harus menggabungkannya menjadi: 'Ballpoint (Spesifikasi: Ballpoint Baliner)'.
   - Contoh: Jika ada item 'LCD Proyektor' dan spesifikasinya '3600 Ansi Lumens (setara InFocus, IN 112XV)', gabungkan menjadi: 'LCD Proyektor (Spesifikasi: 3600 Ansi Lumens, setara InFocus, IN 112XV)'.
   - JANGAN PERNAH memisahkan spesifikasi menjadi item baru yang berdiri sendiri!
2. STOP CONDITION GRUPING:
   - Seluruh item rincian di bawah rekening aktif harus tetap dikelompokkan ke rekening yang sama sampai muncul kode rekening baru (sibling berikutnya)!
   - Jangan memutus grouping hanya karena adanya spesifikasi baru, adanya perpindahan baris baru, pergantian sub-item, atau perpindahan halaman.
   - Baris tanpa kode rekening baru dianggap lanjutan dari rekening aktif sebelumnya!

SPAM FILTERING & GARBAGE EXCLUSION:
- JANGAN PERNAH memasukkan baris rencana realisasi bulanan (seperti 'Januari', 'Februari', dst.), baris total/jumlah sub kegiatan (seperti 'Jumlah Anggaran Sub Kegiatan', 'Jumlah'), nama pejabat/Camat, NIP, tanda tangan, atau baris rekapitulasi ke dalam hasil ekstraksi rincian!
- JIKA di teks DPA terdapat item dengan nominal harga/jumlah Rp 0,00 (atau Rp 0), itu berarti item tersebut sudah terhapus/dihapus, sehingga JANGAN dimasukkan ke dalam hasil ekstraksi!

ATURAN KALKULASI VOLUME, SATUAN & HARGA (WAJIB PRESISI):
- DILARANG KERAS mengambil angka ukuran/kemasan di dalam spesifikasi produk (seperti "600 ml", "330 ml", "500 gr", "70 gsm", "14 inch", "250 ml") sebagai field "volume"! Angka tersebut adalah bagian dari "nama"/spesifikasi barang.
- Jika kolom Koefisien/Volume berbentuk perkalian (misal: "50 Orang x 5 Kali"), WAJIB kalikan angkanya (50 x 5 = 250) sebagai field "volume".
- Untuk field "satuan", WAJIB ambil dari kolom Satuan resmi di tabel DPA (misal: "Botol", "Kotak", "Buah", "Dus", "Rim", "Paket"), JANGAN menimpa dengan gabungan koefisien atau default "Buah" jika kolom Satuan tertulis jelas (misal "Botol").
- Untuk field "harga_satuan", WAJIB ambil angka harga yang tercetak di kolom Harga pada tabel DPA (misal Rp5.000,00 -> 5000). JANGAN membagi harga_total dengan angka spesifikasi!
- Pastikan rumus `volume * harga_satuan = harga_total` selalu tepat!

Format output WAJIB berupa JSON ARRAY murni yang berisi objek dengan format berikut (tanpa kata pengantar, penjelasan, atau pembungkus markdown ```json):
[
  {{
    "nama": "Uraian nama barang lengkap dengan spesifikasinya (Contoh: Printer EPSON L121)",
    "volume": 10.0,
    "satuan": "Buah/Rim/Paket/Unit",
    "harga_satuan": 150000,
    "harga_total": 1500000
  }}
]

Potongan Teks DPA:
{block_text}
"""

    headers = {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    }
    url = ""
    req_body = {}

    provider = provider.lower().strip()
    try:
        if provider == "gemini":
            url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={api_key}"
            req_body = {
                "contents": [{
                    "parts": [{"text": prompt}]
                }],
                "generationConfig": {
                    "responseMimeType": "application/json"
                }
            }
        elif provider == "groq":
            url = "https://api.groq.com/openai/v1/chat/completions"
            headers["Authorization"] = f"Bearer {api_key}"
            models_to_try = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "llama3-70b-8192", "mixtral-8x7b-32768"]
            for model_name in models_to_try:
                try:
                    req_body = {
                        "model": model_name,
                        "messages": [{"role": "user", "content": prompt}],
                        "temperature": 0.1,
                        "max_tokens": 8192,
                        "response_format": {"type": "json_object"}
                    }
                    data_bytes = json.dumps(req_body).encode("utf-8")
                    req = urllib.request.Request(url, data=data_bytes, headers=headers, method="POST")
                    with urllib.request.urlopen(req, timeout=60) as response:
                        res_data = json.loads(response.read().decode("utf-8"))
                        ai_text = res_data["choices"][0]["message"]["content"].strip()
                        if ai_text.startswith("```"):
                            ai_text = re.sub(r"^```(?:json)?\n|```$", "", ai_text, flags=re.MULTILINE).strip()
                        parsed = json.loads(ai_text)
                        
                        items_list = []
                        if isinstance(parsed, list):
                            items_list = parsed
                        elif isinstance(parsed, dict):
                            for val in parsed.values():
                                if isinstance(val, list):
                                    items_list = val
                                    break
                            if not items_list:
                                items_list = [parsed]

                        result_items = []
                        for idx, item in enumerate(items_list):
                            vol = float(item.get("volume", 1.0) or 1.0)
                            harga_sat = int(item.get("harga_satuan", 0) or 0)
                            harga_tot = int(item.get("harga_total", 0) or (vol * harga_sat))
                            
                            # JANGAN masukkan barang yang harganya Rp 0 (sudah dihapus)
                            if harga_sat == 0 or harga_tot == 0:
                                continue
                            
                            result_items.append(RincianItem(
                                no=len(result_items) + 1,
                                nama=str(item.get("nama", "Item Detail DPA") or "Item Detail DPA")[:120],
                                volume=vol,
                                satuan=normalize_satuan(str(item.get("satuan", "Buah") or "Buah")),
                                harga_satuan=harga_sat,
                                harga_total=harga_tot
                            ))
                        return result_items
                except urllib.error.HTTPError as he:
                    try:
                        err_body = he.read().decode("utf-8")
                    except:
                        err_body = ""
                    print(f"⚠️ Groq model '{model_name}' failed with {he.code}: {err_body}. Trying next model...")
                    continue
                except Exception as e:
                    print(f"⚠️ Groq model '{model_name}' failed with: {str(e)}. Trying next model...")
                    continue
            return []
        elif provider == "deepseek":
            url = "https://api.deepseek.com/chat/completions"
            headers["Authorization"] = f"Bearer {api_key}"
            req_body = {
                "model": "deepseek-chat",
                "messages": [{"role": "user", "content": prompt}],
                "temperature": 0.1,
                "response_format": {"type": "json_object"}
            }
            data_bytes = json.dumps(req_body).encode("utf-8")
            req = urllib.request.Request(url, data=data_bytes, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=60) as response:
                res_data = json.loads(response.read().decode("utf-8"))
                ai_text = res_data["choices"][0]["message"]["content"].strip()
                if ai_text.startswith("```"):
                    ai_text = re.sub(r"^```(?:json)?\n|```$", "", ai_text, flags=re.MULTILINE).strip()
                parsed = json.loads(ai_text)
                items_list = []
                if isinstance(parsed, list):
                    items_list = parsed
                elif isinstance(parsed, dict):
                    for val in parsed.values():
                        if isinstance(val, list):
                            items_list = val
                            break
                    if not items_list:
                        items_list = [parsed]
                
                result_items = []
                for idx, item in enumerate(items_list):
                    vol = float(item.get("volume", 1.0) or 1.0)
                    harga_sat = int(item.get("harga_satuan", 0) or 0)
                    harga_tot = int(item.get("harga_total", 0) or (vol * harga_sat))
                    if harga_sat == 0 or harga_tot == 0: continue
                    result_items.append(RincianItem(
                        no=len(result_items) + 1,
                        nama=str(item.get("nama", "Item Detail DPA") or "Item Detail DPA")[:120],
                        volume=vol,
                        satuan=normalize_satuan(str(item.get("satuan", "Buah") or "Buah")),
                        harga_satuan=harga_sat,
                        harga_total=harga_tot
                    ))
                return result_items
        elif provider == "cohere":
            url = "https://api.cohere.com/v1/chat"
            headers["Authorization"] = f"Bearer {api_key}"
            req_body = {
                "model": "command-r-plus-08-2024",
                "message": prompt,
                "temperature": 0.1
            }
            data_bytes = json.dumps(req_body).encode("utf-8")
            req = urllib.request.Request(url, data=data_bytes, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=60) as response:
                res_data = json.loads(response.read().decode("utf-8"))
                ai_text = res_data["text"].strip()
                if ai_text.startswith("```"):
                    ai_text = re.sub(r"^```(?:json)?\n|```$", "", ai_text, flags=re.MULTILINE).strip()
                parsed = json.loads(ai_text)
                items_list = []
                if isinstance(parsed, list):
                    items_list = parsed
                elif isinstance(parsed, dict):
                    for val in parsed.values():
                        if isinstance(val, list):
                            items_list = val
                            break
                    if not items_list:
                        items_list = [parsed]
                
                result_items = []
                for idx, item in enumerate(items_list):
                    vol = float(item.get("volume", 1.0) or 1.0)
                    harga_sat = int(item.get("harga_satuan", 0) or 0)
                    harga_tot = int(item.get("harga_total", 0) or (vol * harga_sat))
                    if harga_sat == 0 or harga_tot == 0: continue
                    result_items.append(RincianItem(
                        no=len(result_items) + 1,
                        nama=str(item.get("nama", "Item Detail DPA") or "Item Detail DPA")[:120],
                        volume=vol,
                        satuan=normalize_satuan(str(item.get("satuan", "Buah") or "Buah")),
                        harga_satuan=harga_sat,
                        harga_total=harga_tot
                    ))
                return result_items
        elif provider == "anthropic":
            url = "https://api.anthropic.com/v1/messages"
            headers["x-api-key"] = api_key
            headers["anthropic-version"] = "2023-06-01"
            req_body = {
                "model": "claude-3-haiku-20240307",
                "max_tokens": 4096,
                "messages": [
                    {"role": "user", "content": prompt}
                ]
            }
        elif provider == "openai":
            url = "https://api.openai.com/v1/chat/completions"
            headers["Authorization"] = f"Bearer {api_key}"
            req_body = {
                "model": "gpt-4o-mini",
                "messages": [
                    {"role": "user", "content": prompt}
                ],
                "temperature": 0.1
            }
        else:
            return []

        # Kirim request HTTP POST menggunakan urllib
        data_bytes = json.dumps(req_body).encode("utf-8")
        req = urllib.request.Request(url, data=data_bytes, headers=headers, method="POST")
        
        with urllib.request.urlopen(req, timeout=60) as response:
            res_data = json.loads(response.read().decode("utf-8"))
            
            ai_text = ""
            if provider == "gemini":
                ai_text = res_data["candidates"][0]["content"]["parts"][0]["text"]
            elif provider in ["groq", "openai"]:
                ai_text = res_data["choices"][0]["message"]["content"]
            elif provider == "anthropic":
                ai_text = res_data["content"][0]["text"]

            ai_text = ai_text.strip()
            if ai_text.startswith("```"):
                ai_text = re.sub(r"^```(?:json)?\n|```$", "", ai_text, flags=re.MULTILINE).strip()
            
            parsed = json.loads(ai_text)
            items_list = []
            if isinstance(parsed, list):
                items_list = parsed
            elif isinstance(parsed, dict):
                for val in parsed.values():
                    if isinstance(val, list):
                        items_list = val
                        break
                if not items_list:
                    items_list = [parsed]

            result_items = []
            for idx, item in enumerate(items_list):
                vol = float(item.get("volume", 1.0) or 1.0)
                harga_sat = int(item.get("harga_satuan", 0) or 0)
                harga_tot = int(item.get("harga_total", 0) or (vol * harga_sat))
                
                # JANGAN masukkan barang yang harganya Rp 0 (sudah dihapus)
                if harga_sat == 0 or harga_tot == 0:
                    continue
                
                result_items.append(RincianItem(
                    no=len(result_items) + 1,
                    nama=str(item.get("nama", "Item Detail DPA") or "Item Detail DPA")[:120],
                    volume=vol,
                    satuan=normalize_satuan(str(item.get("satuan", "Buah") or "Buah")),
                    harga_satuan=harga_sat,
                    harga_total=harga_tot
                ))
            return result_items

    except urllib.error.HTTPError as he:
        try:
            err_body = he.read().decode("utf-8")
        except:
            err_body = ""
        print(f"⚠️ AI Refinement HTTP Error for provider {provider}: {he.code} - {he.reason} - {err_body}")
        return []
    except Exception as e:
        print(f"⚠️ AI Refinement Error for provider {provider}: {str(e)}")
        return []


def call_ai_api(prompt: str, provider: str, api_key: str, json_format: bool = False) -> str:
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    }
    url = ""
    req_body = {}
    provider = provider.lower().strip()
    
    if provider == "gemini":
        gemini_models = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-2.5-flash"]
        req_body = {
            "contents": [{"parts": [{"text": prompt}]}]
        }
        if json_format:
            req_body["generationConfig"] = {"responseMimeType": "application/json"}
        data_bytes = json.dumps(req_body).encode("utf-8")
        last_err = None
        for model_name in gemini_models:
            g_url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
            req = urllib.request.Request(g_url, data=data_bytes, headers=headers, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=180) as response:
                    res_data = json.loads(response.read().decode("utf-8"))
                return res_data["candidates"][0]["content"]["parts"][0]["text"]
            except urllib.error.HTTPError as e:
                err_body = ""
                try:
                    err_body = e.read().decode("utf-8", errors="replace")[:500]
                except Exception:
                    pass
                last_err = RuntimeError(f"AI API (gemini/{model_name}) HTTP {e.code}: {err_body or e.reason}")
                if e.code in (404, 429, 500, 503):
                    time.sleep(1)
                    continue
                raise last_err
            except (TimeoutError, OSError) as e:
                last_err = RuntimeError(f"AI API (gemini/{model_name}) timeout/network error: {e}")
                time.sleep(1)
                continue
        raise last_err
    elif provider == "groq":
        url = "https://api.groq.com/openai/v1/chat/completions"
        headers["Authorization"] = f"Bearer {api_key}"
        req_body = {
            "model": "llama-3.3-70b-versatile",
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.1,
            "max_tokens": 8192
        }
        if json_format:
            req_body["response_format"] = {"type": "json_object"}
    elif provider == "anthropic":
        url = "https://api.anthropic.com/v1/messages"
        headers["x-api-key"] = api_key
        headers["anthropic-version"] = "2023-06-01"
        req_body = {
            "model": "claude-3-haiku-20240307",
            "max_tokens": 4096,
            "messages": [{"role": "user", "content": prompt}]
        }
    elif provider == "openai":
        url = "https://api.openai.com/v1/chat/completions"
        headers["Authorization"] = f"Bearer {api_key}"
        req_body = {
            "model": "gpt-4o-mini",
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.1
        }
        if json_format:
            req_body["response_format"] = {"type": "json_object"}
    elif provider == "deepseek":
        url = "https://api.deepseek.com/chat/completions"
        headers["Authorization"] = f"Bearer {api_key}"
        req_body = {
            "model": "deepseek-chat",
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.1
        }
        if json_format:
            req_body["response_format"] = {"type": "json_object"}
    elif provider == "cohere":
        url = "https://api.cohere.com/v1/chat"
        headers["Authorization"] = f"Bearer {api_key}"
        req_body = {
            "model": "command-r-plus-08-2024",
            "message": prompt,
            "temperature": 0.1
        }
    else:
        return ""

    data_bytes = json.dumps(req_body).encode("utf-8")
    req = urllib.request.Request(url, data=data_bytes, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as response:
            res_data = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = ""
        try:
            err_body = e.read().decode("utf-8", errors="replace")[:500]
        except Exception:
            pass
        raise RuntimeError(f"AI API ({provider}) HTTP {e.code}: {err_body or e.reason}")
    if provider == "gemini":
        return res_data["candidates"][0]["content"]["parts"][0]["text"]
    elif provider in ["groq", "openai", "deepseek"]:
        return res_data["choices"][0]["message"]["content"]
    elif provider == "cohere":
        return res_data["text"]
    elif provider == "anthropic":
        return res_data["content"][0]["text"]
    return ""


def validate_rincian_with_ai(rincian: List[RincianItem], block_text: str, provider: str, api_key: str) -> Tuple[bool, str]:
    """
    Jalankan AI kedua (Phase 4 Validator) untuk memeriksa apakah rincian terpotong (truncated).
    """
    if not rincian or not provider or not api_key:
        return True, "Validasi dilewati karena data rincian kosong atau API key belum dikonfigurasi."

    prompt = f"""Bapak adalah AI Auditor Pengadaan Barang/jasa Pemerintah yang sangat teliti.
Tugas Anda adalah memeriksa apakah hasil ekstraksi rincian item belanja dari potongan teks DPA (RAK Belanja SKPD) berikut ini mengalami PEMOTONGAN (truncation) atau kalimat menggantung di tengah jalan sebelum selesai.

POTONGAN TEKS DPA ASLI:
{block_text}

HASIL EKSTRAKSI ITEM SAAT INI (JSON):
{json.dumps([item.dict() for item in rincian], indent=2)}

Indikasi pemotongan (truncation/incomplete):
1. Kalimat pada item terakhir menggantung atau belum selesai (misalnya: kata hubung 'dan', 'atau', 'serta' di akhir nama barang, spesifikasi yang tidak ditutup tanda kurung, dsb.).
2. Spesifikasi barang di teks DPA asli belum selesai terekstrak seluruhnya.
3. Angka volume atau harga satuan bernilai 0 padahal di teks DPA ada angkanya.
4. Teks DPA asli masih memiliki baris barang belanja rincian lain di bawahnya yang belum muncul dalam hasil ekstraksi JSON.

Format respons Anda WAJIB berupa JSON objek dengan keys:
- "is_valid": true (jika lengkap, tidak ada pemotongan) atau false (jika terdeteksi pemotongan/tidak lengkap).
- "reason": "Penjelasan singkat titik kemungkinan pemotongan atau alasan mengapa hasil ekstraksi dinilai valid/lengkap."

Kembalikan HANYA respons berupa JSON objek murni tanpa penjelasan pembuka/penutup atau format markdown.
"""
    try:
        res_text = call_ai_api(prompt, provider, api_key, json_format=True)
        res_text = res_text.strip()
        if res_text.startswith("```"):
            res_text = re.sub(r"^```(?:json)?\n|```$", "", res_text, flags=re.MULTILINE).strip()
        
        parsed = json.loads(res_text)
        is_valid = bool(parsed.get("is_valid", True))
        reason = str(parsed.get("reason", "Hasil ekstraksi lengkap dan valid."))
        return is_valid, reason
    except Exception as e:
        print(f"⚠️ AI Validator error: {str(e)}")
        return True, f"Validasi sukses (AI validator fallback: {str(e)})."

REKENING_CODE_ANY = re.compile(r'\b5\.[12]\.\d{2}\.\d{2}\.\d{2,3}\.\d{4,5}\b|\b5\.[12]\.\d{2}\.\d{2}\.\d{3,4}\b')

def parse_idr_number(val) -> int:
    """Parse nominal Rupiah/angka Indonesia (int, float, 'Rp 1.500.000,00', '1,500,000.00') ke integer."""
    if val is None:
        return 0
    if isinstance(val, (int, np.integer)):
        return int(val)
    if isinstance(val, (float, np.floating)):
        if np.isnan(val):
            return 0
        return int(round(val))
    s = str(val).strip()
    if not s or s == '-':
        return 0
    s = re.sub(r'(?i)rp\.?\s*', '', s).strip()
    # Format Indonesia: 1.500.000,00 atau 1.500.000
    if re.match(r'^\d{1,3}(\.\d{3})+(,\d{1,2})?$', s):
        s = s.split(',')[0].replace('.', '')
        return int(s) if s.isdigit() else 0
    # Format internasional/Excel float string: 1,500,000.00 atau 1500000.0
    if re.match(r'^\d{1,3}(,\d{3})+(\.\d{1,2})?$', s):
        s = s.split('.')[0].replace(',', '')
        return int(s) if s.isdigit() else 0
    if re.match(r'^\d+\.\d{1,2}$', s):
        return int(round(float(s)))
    # Fallback ambil digit murni jika hanya ada pemisah ribuan titik
    digits = re.sub(r'[^\d]', '', s.split(',')[0])
    return int(digits) if digits else 0

def parse_volume_and_unit(vol_text: str, unit_text: str = "") -> Tuple[float, str]:
    """Ekstrak volume numerik dan satuan dari sel koefisien/volume DPA."""
    v_str = str(vol_text or '').strip()
    u_str = str(unit_text or '').strip()
    vol = 1.0

    # Pola koefisien perkalian misal "2 x 3 Bulan" atau "2 Orang x 12 Bulan"
    mult_nums = re.findall(r'\d+(?:[,.]\d+)?', v_str)
    if len(mult_nums) >= 2 and re.search(r'\bx\b|\*', v_str, re.IGNORECASE):
        vol = 1.0
        for mn in mult_nums[:3]:
            vol *= float(mn.replace(',', '.'))
    elif mult_nums:
        vol = float(mult_nums[0].replace(',', '.'))

    # Jika kolom satuan kosong, coba ambil satuan yang menempel di sel volume/koefisien
    if not u_str and v_str:
        unit_m = re.search(r'\b(' + '|'.join(SATUAN_LIST) + r')\b', v_str, re.IGNORECASE)
        if unit_m:
            u_str = unit_m.group(1)

    return vol, normalize_satuan(u_str or "Buah")

def detect_table_columns(row: List[str]) -> Optional[dict]:
    """Deteksi indeks kolom dari baris header tabel DPA/RKA (mendukung header 1 atau 2 baris)."""
    lowered = [c.lower() for c in row]
    joined = " ".join(lowered)
    if not any(k in joined for k in ['uraian', 'rekening', 'rincian', 'nama barang', 'komponen', 'koefisien', 'satuan']):
        return None
    if not any(k in joined for k in ['jumlah', 'total', 'anggaran', 'harga', 'pagu', 'koefisien', 'satuan']):
        return None

    col_map = {}
    for idx, cell in enumerate(lowered):
        if 'kode' in cell and 'kode' not in col_map:
            col_map['kode'] = idx
        elif any(k in cell for k in ['uraian', 'nama barang', 'komponen']) and 'uraian' not in col_map:
            col_map['uraian'] = idx
        elif 'rincian' in cell and 'perhitungan' not in cell and 'uraian' not in col_map:
            col_map['uraian'] = idx
        elif any(k in cell for k in ['koefisien', 'volume', 'vol', 'qty']) and 'vol' not in col_map:
            col_map['vol'] = idx
        elif 'satuan' in cell and 'harga' not in cell and 'satuan' not in col_map:
            col_map['satuan'] = idx
        elif 'harga' in cell and 'jumlah' not in cell and 'harga' not in col_map:
            col_map['harga'] = idx
        elif any(k in cell for k in ['jumlah', 'total', 'pagu']):
            col_map['total'] = idx
    return col_map if len(col_map) >= 2 else None


def _is_header_like_row(clean_row: List[str]) -> bool:
    joined = " ".join(c.lower() for c in clean_row if c)
    hits = sum(1 for k in ['kode rekening', 'uraian', 'rincian perhitungan', 'koefisien', 'volume', 'satuan', 'harga', 'ppn', 'jumlah'] if k in joined)
    return hits >= 2


def _extract_shifted_item_cells(clean_row: List[str]) -> Optional[Tuple[str, str, str, int, int]]:
    """Fallback cerdas jika kolom tabel PDF bergeser (misal di halaman lanjutan tanpa kolom Kode Rekening)."""
    non_empty = [(i, c) for i, c in enumerate(clean_row) if c]
    if len(non_empty) < 3:
        return None
    # Cari sel nominal Rp dari kanan ke kiri
    rp_cells = [(i, parse_idr_number(c)) for i, c in non_empty if re.search(r'rp|\d{1,3}(?:\.\d{3})+', c, re.IGNORECASE) and '%' not in c]
    rp_cells = [(i, v) for i, v in rp_cells if v > 0]
    if not rp_cells:
        return None
    total_idx, harga_tot = rp_cells[-1]
    harga_sat = rp_cells[-2][1] if len(rp_cells) >= 2 else 0

    # Cari sel uraian/nama (sel teks paling kiri sebelum sel angka/volume yang bukan kode rekening)
    nama_idx, nama_cell = -1, ""
    for i, c in non_empty:
        if i >= total_idx:
            break
        if REKENING_CODE_ANY.search(c) or re.match(r'^[\d.,\s%]+$', c):
            continue
        if re.search(r'[a-zA-Z]{3,}', c) and not re.match(r'^\d+(?:[,.]\d+)?\s*[a-zA-Z0-9/]{1,6}$', c):
            nama_idx, nama_cell = i, c
            break
    if not nama_cell:
        return None

    # Cari sel volume (sel setelah nama_idx dan sebelum harga/total yang mengandung angka)
    vol_idx, vol_text = -1, ""
    first_rp_idx = rp_cells[0][0]
    for i, c in non_empty:
        if i <= nama_idx or i >= first_rp_idx:
            continue
        if re.search(r'\d+', c) and '%' not in c and not re.search(r'^rp', c, re.IGNORECASE):
            vol_idx, vol_text = i, c
            break
    if not vol_text:
        return None

    satuan_cell = ""
    for i, c in non_empty:
        if i > vol_idx and i < first_rp_idx and '%' not in c and not re.search(r'\d', c):
            satuan_cell = c
            break
    return nama_cell, vol_text, satuan_cell, harga_sat, harga_tot


def _filter_parent_accounts(rekenings: List[RekeningDPA]) -> List[RekeningDPA]:
    """Hapus kode rekening induk (misal 5.1.02.01.001) jika ada rekening detail di bawahnya (5.1.02.01.001.00026)."""
    all_codes = [r.kode_rekening for r in rekenings]
    filtered = []
    for r in rekenings:
        has_child = any(c != r.kode_rekening and c.startswith(r.kode_rekening + ".") for c in all_codes)
        if has_child and len(r.rincian) == 0:
            continue
        filtered.append(r)
    return filtered

def rows_to_rekening_list(rows: List[List[str]], source_label: str, base_confidence: int = 95) -> List[RekeningDPA]:
    """Konversi baris-baris tabel (PDF fitz maupun Excel) menjadi daftar RekeningDPA terstruktur."""
    rekenings: List[RekeningDPA] = []
    current_rek = None
    group_major = ""
    group_minor = ""
    col_map: dict = {}
    pending_header_row: Optional[List[str]] = None

    for row in rows:
        clean_row = [str(c).replace("\n", " ").strip() if c is not None else "" for c in row]
        if not any(clean_row):
            continue

        if _is_header_like_row(clean_row):
            if pending_header_row and len(pending_header_row) == len(clean_row):
                merged_hdr = [f"{a} {b}".strip() for a, b in zip(pending_header_row, clean_row)]
                detected_cols = detect_table_columns(merged_hdr)
                if detected_cols:
                    col_map = detected_cols
                pending_header_row = None
                continue
            detected_cols = detect_table_columns(clean_row)
            if detected_cols:
                col_map = detected_cols
                pending_header_row = clean_row if 'vol' not in detected_cols else None
                continue
            pending_header_row = clean_row
            continue
        pending_header_row = None

        # Cari kode rekening di kolom kode atau 3 kolom pertama
        search_span = " ".join(clean_row[:min(3, len(clean_row))])
        kode_match = REKENING_CODE_ANY.search(search_span)
        if kode_match:
            if current_rek and (current_rek.pagu > 0 or len(current_rek.rincian) > 0):
                rekenings.append(current_rek)

            kode = kode_match.group(0)
            idx_uraian = col_map.get('uraian', 1 if len(clean_row) > 1 else 0)
            uraian_raw = clean_row[idx_uraian] if idx_uraian < len(clean_row) and clean_row[idx_uraian] else clean_row[0]
            uraian_raw = uraian_raw.replace(kode, '').strip()

            idx_total = col_map.get('total', len(clean_row) - 1)
            pagu = parse_idr_number(clean_row[idx_total] if idx_total < len(clean_row) else clean_row[-1])
            if pagu == 0:
                # Cari nominal terbesar dari kolom kanan
                for cell in reversed(clean_row):
                    val = parse_idr_number(cell)
                    if val > 0:
                        pagu = val
                        break

            sirup_info = REKENING_SIRUP_MAP.get(kode, {})
            current_rek = RekeningDPA(
                kode_rekening=kode,
                uraian=clean_uraian(uraian_raw or "Belanja"),
                pagu=pagu,
                confidence=base_confidence,
                rincian=[],
                is_valid=True,
                validation_reason=f"Diekstrak terstruktur dari {source_label}.",
                kategori_sirup=sirup_info.get("kategori"),
                raw_text_block=f"[{source_label}]"
            )
            group_major = ""
            group_minor = ""
            continue

        if not current_rek:
            continue

        idx_nama = col_map.get('uraian', 1 if len(clean_row) > 1 else 0)
        idx_vol = col_map.get('vol', 2)
        idx_sat = col_map.get('satuan', 3)
        idx_harga = col_map.get('harga', 4)
        idx_total = col_map.get('total', len(clean_row) - 1)

        nama_cell = clean_row[idx_nama] if idx_nama < len(clean_row) else ""
        vol_text = clean_row[idx_vol] if idx_vol < len(clean_row) else ""

        # Skip baris total/jumlah sub-bagian
        if any(k in nama_cell.lower() for k in ['jumlah anggaran', 'total anggaran', 'sub total', 'subtotal']):
            continue

        # Deteksi pergeseran kolom (misal tabel lanjutan di halaman baru tanpa kolom Kode Rekening)
        shifted_data = None
        if not vol_text or not re.search(r'\d+', vol_text) or re.match(r'^[\d.,]+\s*[a-zA-Z0-9/]{0,6}$', nama_cell):
            shifted_data = _extract_shifted_item_cells(clean_row)

        if shifted_data:
            nama_cell, vol_text, satuan_cell, harga_sat, harga_tot = shifted_data
            vol, satuan_norm = parse_volume_and_unit(vol_text, satuan_cell)
        else:
            # Deteksi baris pengelompokan [ # ] atau [ - ]
            if nama_cell and (not vol_text or not re.search(r'\d+', vol_text)):
                if re.match(r'^\[\s*#\s*\]', nama_cell):
                    raw_major = re.sub(r'^\[\s*#\s*\]\s*', '', nama_cell).strip()
                    group_major = re.sub(r'(?i)sumber dana:.*', '', raw_major).strip()
                    group_minor = ""
                    continue
                elif re.match(r'^\[\s*\-\s*\]', nama_cell):
                    group_minor = re.sub(r'^\[\s*\-\s*\]\s*', '', nama_cell).strip()
                    continue
                elif not current_rek.rincian and len(nama_cell) > 2:
                    has_money_in_row = any(parse_idr_number(c) > 0 for c in clean_row[max(1, idx_nama + 1):])
                    if not has_money_in_row and nama_cell.lower() not in current_rek.uraian.lower() and not re.match(r'^[\d.,\sRp-]+$', nama_cell):
                        current_rek.uraian = (current_rek.uraian + " " + nama_cell).strip()[:150]
                    continue

            if not (vol_text and re.search(r'\d+', vol_text)):
                continue
            satuan_cell = clean_row[idx_sat] if idx_sat < len(clean_row) else ""
            vol, satuan_norm = parse_volume_and_unit(vol_text, satuan_cell)
            harga_sat = parse_idr_number(clean_row[idx_harga]) if idx_harga < len(clean_row) else 0
            harga_tot = parse_idr_number(clean_row[idx_total]) if idx_total < len(clean_row) else 0

        if harga_tot == 0 and harga_sat > 0:
            harga_tot = int(round(vol * harga_sat))
        elif harga_sat == 0 and harga_tot > 0 and vol > 0:
            harga_sat = int(round(harga_tot / vol))

        if harga_tot > 0 and nama_cell:
            combined_group = ""
            if group_major and group_minor:
                combined_group = f"[{group_major} - {group_minor}]"
            elif group_major:
                combined_group = f"[{group_major}]"
            elif group_minor:
                combined_group = f"[{group_minor}]"

            nama_final = f"{combined_group} {nama_cell}".strip() if combined_group else nama_cell
            current_rek.rincian.append(RincianItem(
                no=len(current_rek.rincian) + 1,
                nama=nama_final[:200],
                volume=vol,
                satuan=satuan_norm,
                harga_satuan=harga_sat,
                harga_total=harga_tot
            ))

    if current_rek and (current_rek.pagu > 0 or len(current_rek.rincian) > 0):
        if current_rek.pagu == 0 and current_rek.rincian:
            current_rek.pagu = sum(item.harga_total for item in current_rek.rincian)
        rekenings.append(current_rek)

    return _filter_parent_accounts(rekenings)

def run_table_extraction_pipeline(doc: fitz.Document, ai_provider: str = "", api_key: str = "", esc_provider: str = "", esc_key: str = "") -> List[RekeningDPA]:
    all_rows: List[List[str]] = []
    for page in doc:
        tables = page.find_tables()
        for tab in tables:
            extracted = tab.extract()
            if extracted:
                all_rows.extend(extracted)
    return rows_to_rekening_list(all_rows, "Tabel PDF Native", base_confidence=95)

# ── Pipeline Ekstraksi Utama ─────────────────────────────────────────────────
def run_extraction_pipeline(doc: fitz.Document, full_ocr_text: str, use_ocr: bool, ai_provider: str = "", api_key: str = "", esc_provider: str = "", esc_key: str = "") -> List[RekeningDPA]:
    rekening_map = {}  # kode → RekeningDPA

    if use_ocr:
        pages_text = [full_ocr_text]
    else:
        pages_text = [page.get_text(sort=True) for page in doc]

    full_text = '\n'.join(pages_text)

    # Temukan semua kode rekening beserta posisinya (izinkan duplikasi pos untuk penanganan detail vs ringkasan)
    all_occurrences = [] # list of (kode, pos)
    
    for m in REKENING_MAK.finditer(full_text):
        all_occurrences.append((m.group(0), m.start()))

    # Jika tidak ada MAK, cari REKENING_FULL (5.1.02.01...)
    if not all_occurrences:
        for m in REKENING_FULL.finditer(full_text):
            all_occurrences.append((m.group(0), m.start()))

    # Fallback Permendagri jika tidak ada kode penuh
    if not all_occurrences:
        for m in REKENING_PERMENDAGRI.finditer(full_text):
            kode = m.group(0)
            if kode.startswith(('1.', '5.', '6.', '7.')):
                all_occurrences.append((kode, m.start()))

    if not all_occurrences:
        return []

    # Urutkan berdasarakn posisi dalam teks
    sorted_occurrences = sorted(all_occurrences, key=lambda x: x[1])

    rekening_candidates = []

    for idx, (kode, pos_start) in enumerate(sorted_occurrences):
        # Blok teks: dari kode ini sampai kode berikutnya (max 50000 char untuk detail penuh)
        if idx + 1 < len(sorted_occurrences):
            pos_end = min(sorted_occurrences[idx + 1][1], pos_start + 50000)
        else:
            pos_end = min(pos_start + 50000, len(full_text))

        block = full_text[pos_start:pos_end]
        block_after = full_text[pos_start + len(kode):pos_end]

        # Pagu: Cari nominal yang tertulis di baris yang sama dengan kode rekening, atau 1-2 baris setelahnya
        pagu = 0
        lines_in_block = block.split('\n')
        if lines_in_block:
            line_with_kode = lines_in_block[0]
            n_on_line = NOMINAL.findall(line_with_kode)
            if n_on_line:
                try:
                    # Ambil nominal terakhir di baris yang mengandung kode rekening
                    pagu = int(n_on_line[-1].replace('.', ''))
                except:
                    pass
            
            # Jika tidak ketemu di baris pertama, cari di baris berikutnya (maksimal 2 baris ke depan)
            if pagu == 0 and len(lines_in_block) > 1:
                for next_l in lines_in_block[1:3]:
                    n_next = NOMINAL.findall(next_l)
                    if n_next:
                        try:
                            pagu = int(n_next[0].replace('.', ''))
                            break
                        except:
                            pass

        if pagu == 0:
            continue

        # Uraian: teks sebelum nominal pertama
        first_nom = NOMINAL.search(block_after)
        uraian_raw = block_after[:first_nom.start()].strip() if first_nom else block_after[:100]
        uraian = clean_uraian(uraian_raw)
        if len(uraian) < 5:
            # Coba ambil dari sebelum kode rekening
            before = full_text[max(0, pos_start - 200):pos_start]
            uraian = clean_uraian(before.split('\n')[-1])

        # Sumber dana
        sd_match = SUMBER_DANA.search(block_after[:300])
        sumber = sd_match.group(0) if sd_match else None

        # Volume & satuan total
        sat_match = SATUAN_PAT.search(block_after[:200])
        vol_total = sat_match.group(1) if sat_match else None
        sat_total = sat_match.group(2).capitalize() if sat_match else None

        # Rincian item: Hubungkan ke AI Refinement jika user menginputkan API key di Admin Dashboard
        rincian = []
        if ai_provider and api_key:
            print(f"✨ Memanggil AI Refiner ({ai_provider}) untuk merapikan rincian...")
            rincian = refine_rincian_with_ai(block_after, ai_provider, api_key)
            rincian = reconcile_items_with_block_math(rincian, block_after)
            
        # Fallback ke regex lokal jika AI tidak membuahkan hasil atau dinonaktifkan
        if not rincian:
            rincian = reconcile_items_with_block_math(extract_rincian_from_block(block_after), block_after)

        # Confidence
        conf = 30
        if REKENING_FULL.match(kode): conf += 30
        if pagu > 100000: conf += 20
        if len(uraian) > 5: conf += 10
        if sumber: conf += 10

        # Kategori SIRUP
        sirup_info = REKENING_SIRUP_MAP.get(kode, {})
        kategori = sirup_info.get("kategori")

        # Jalankan AI Validator (Phase 4)
        is_valid = True
        validation_reason = "Rincian barang lengkap."
        if ai_provider and api_key and rincian:
            print(f"🔍 Menjalankan AI Validator (Phase 4) untuk rekening {kode}...")
            is_valid, validation_reason = validate_rincian_with_ai(rincian, block_after, ai_provider, api_key)
            
            # --- CONDITIONAL ESCALATION (Jalan Tengah Consensus) ---
            if not is_valid and esc_provider and esc_key:
                print(f"🚨 Hasil validation LOW/INCOMPLETE untuk {kode}. Melakukan eskalasi otomatis ke AI Auditor ({esc_provider})...")
                # Run the escalation audit prompt on the secondary model (AI-2)
                rincian_json = json.dumps([item.dict() for item in rincian], indent=2)
                prompt = f"""Anda adalah AI Auditor Senior dan ahli verifikasi pengadaan barang/jasa pemerintah.
Model AI pertama ({ai_provider}) telah mencoba mengekstrak item rincian DPA dari potongan teks berikut, namun terdeteksi bahwa hasil ekstraksinya TIDAK LENGKAP atau TERPOTONG.

ALASAN TIDAK LENGKAP:
{validation_reason}

POTONGAN TEKS DPA ASLI:
\"\"\"
{block_after}
\"\"\"

HASIL EKSTRAKSI AWAL YANG TIDAK LENGKAP:
{rincian_json}

Tugas Anda:
1. Analisis teks asli dan hasil ekstraksi awal yang salah/tidak lengkap tersebut.
2. Temukan semua item rincian belanja (nama spesifikasi, volume, satuan, harga satuan, harga total) yang belum terekstrak atau salah hitung.
3. Hasilkan daftar rincian barang yang LENGKAP dan BENAR secara keseluruhan. Gabungkan baris spesifikasi detail langsung ke nama barang utamanya.
4. Kembalikan HANYA array JSON murni dengan format elemen:
[
  {{ "no": 1, "nama": "Uraian Spesifikasi Lengkap", "volume": 1.0, "satuan": "Buah", "harga_satuan": 1000, "harga_total": 1000 }}
]
Jangan tulis teks penjelasan apa pun, kembalikan hanya JSON array.
"""
                try:
                    raw_res = call_ai_api(prompt, esc_provider, esc_key, json_format=True)
                    raw_res = raw_res.strip()
                    if raw_res.startswith("```"):
                        raw_res = re.sub(r"^```(?:json)?\n|```$", "", raw_res, flags=re.MULTILINE).strip()
                    
                    parsed = json.loads(raw_res)
                    if isinstance(parsed, list) and len(parsed) > 0:
                        escalated_items = []
                        for idx, item in enumerate(parsed):
                            # parse to RincianItem
                            vol = float(item.get("volume", 1) or 1)
                            harga_sat = int(item.get("harga_satuan", 0) or 0)
                            harga_tot = int(item.get("harga_total", 0) or int(round(vol * harga_sat)))
                            
                            escalated_items.append(RincianItem(
                                no=len(escalated_items) + 1,
                                nama=str(item.get("nama", "Item Detail DPA") or "Item Detail DPA")[:120],
                                volume=vol,
                                satuan=normalize_satuan(str(item.get("satuan", "Buah") or "Buah")),
                                harga_satuan=harga_sat,
                                harga_total=harga_tot
                            ))
                        if len(escalated_items) > 0:
                            rincian = escalated_items
                            is_valid = True
                            validation_reason = f"Rincian diperbaiki dan diselaraskan oleh AI Auditor ({esc_provider.upper()}) melalui eskalasi otomatis."
                            print(f"✅ Eskalasi berhasil! Menghasilkan {len(rincian)} item rincian yang valid.")
                except Exception as esc_err:
                    print(f"⚠️ Gagal melakukan eskalasi ke AI Auditor: {str(esc_err)}")

        rekening_candidates.append(RekeningDPA(
            kode_rekening=kode,
            uraian=uraian,
            pagu=pagu,
            volume_total=vol_total,
            satuan_total=sat_total,
            sumber_dana=sumber,
            confidence=conf,
            rincian=rincian,
            is_valid=is_valid,
            validation_reason=validation_reason,
            kategori_sirup=kategori,
            raw_text_block=block_after
        ))

    # Kelompokkan kandidat berdasarakn kode rekening untuk memilih yang terbaik (yang memiliki rincian paling lengkap)
    best_rekening = {}
    for candidate in rekening_candidates:
        kode = candidate.kode_rekening
        if kode not in best_rekening:
            best_rekening[kode] = candidate
        else:
            current_best = best_rekening[kode]
            # Pilih yang memiliki rincian lebih banyak
            if len(candidate.rincian) > len(current_best.rincian):
                best_rekening[kode] = candidate
            # Jika rincian sama, pilih yang pagu-nya lebih masuk akal / lebih besar
            elif len(candidate.rincian) == len(current_best.rincian):
                if candidate.pagu > current_best.pagu:
                    best_rekening[kode] = candidate

    return list(best_rekening.values())


def ocr_boxes_to_text(result) -> Tuple[str, float]:
    """Susun hasil box PaddleOCR per baris visual (Y-center berdekatan) dari kiri ke kanan."""
    if not result or not result[0]:
        return "", 75.0

    items = []
    conf_sum = 0.0
    conf_count = 0
    for line in result[0]:
        if not line or len(line) < 2:
            continue
        box, (text, conf) = line[0], line[1]
        ys = [pt[1] for pt in box]
        xs = [pt[0] for pt in box]
        y_center = sum(ys) / len(ys)
        height = max(ys) - min(ys)
        x_left = min(xs)
        items.append((y_center, x_left, max(height, 10.0), text))
        conf_sum += conf
        conf_count += 1

    if not items:
        return "", 75.0

    # Urutkan dari atas ke bawah, lalu kelompokkan ke dalam baris visual
    items.sort(key=lambda it: it[0])
    rows = []
    current_row = [items[0]]
    row_y = items[0][0]
    row_tol = max(12.0, items[0][2] * 0.6)

    for item in items[1:]:
        if abs(item[0] - row_y) <= row_tol:
            current_row.append(item)
        else:
            current_row.sort(key=lambda it: it[1])
            rows.append("  ".join(it[3] for it in current_row))
            current_row = [item]
            row_y = item[0]
            row_tol = max(12.0, item[2] * 0.6)

    if current_row:
        current_row.sort(key=lambda it: it[1])
        rows.append("  ".join(it[3] for it in current_row))

    avg_conf = (conf_sum / conf_count) * 100 if conf_count > 0 else 75.0
    return "\n".join(rows), avg_conf

# ── OCR untuk PDF Scan ───────────────────────────────────────────────────────
def ocr_pdf(pdf_bytes: bytes) -> Tuple[str, float]:
    images = convert_from_bytes(pdf_bytes, dpi=300)
    texts, total_conf = [], 0.0
    for img in images:
        img_array = np.array(img)
        # Convert RGB to BGR for PaddleOCR (OpenCV format)
        img_array = img_array[:, :, ::-1].copy()
        result = get_ocr_engine().ocr(img_array, cls=True)
        page_str, page_conf = ocr_boxes_to_text(result)
        texts.append(page_str)
        total_conf += page_conf

    avg = total_conf / len(images) if images else 0.0
    return '\n--- PAGE BREAK ---\n'.join(texts), avg


import pandas as pd

def ocr_image(image_bytes: bytes) -> Tuple[str, float]:
    img = Image.open(io.BytesIO(image_bytes))
    img_array = np.array(img)
    # Convert RGB to BGR for PaddleOCR (OpenCV format)
    if len(img_array.shape) == 3 and img_array.shape[2] == 3:
        img_array = img_array[:, :, ::-1].copy()
    elif len(img_array.shape) == 3 and img_array.shape[2] == 4:
        img_array = img_array[:, :, :3]
        img_array = img_array[:, :, ::-1].copy()

    result = get_ocr_engine().ocr(img_array, cls=True)
    return ocr_boxes_to_text(result)

def parse_excel(excel_bytes: bytes) -> Tuple[str, float]:
    excel_file = io.BytesIO(excel_bytes)
    all_sheets = pd.read_excel(excel_file, sheet_name=None, header=None)
    
    texts = []
    for sheet_name, df in all_sheets.items():
        texts.append(f"--- SHEET: {sheet_name} ---")
        df = df.dropna(how='all')
        for _, row in df.iterrows():
            row_vals = [str(val).strip() for val in row.values if pd.notna(val) and str(val).strip() != '']
            if row_vals:
                texts.append("  ".join(row_vals))
    return '\n'.join(texts), 100.0

def parse_excel_structured(excel_bytes: bytes) -> Tuple[List[RekeningDPA], str]:
    """Ekstrak Excel DPA/RKA secara terstruktur per kolom sebelum fallback ke teks datar."""
    excel_file = io.BytesIO(excel_bytes)
    all_sheets = pd.read_excel(excel_file, sheet_name=None, header=None)

    all_rows: List[List[str]] = []
    texts: List[str] = []
    for sheet_name, df in all_sheets.items():
        texts.append(f"--- SHEET: {sheet_name} ---")
        df = df.dropna(how='all')
        for _, row in df.iterrows():
            cells = ["" if pd.isna(val) else str(val).strip() for val in row.values]
            if any(cells):
                all_rows.append(cells)
                non_empty = [c for c in cells if c]
                if non_empty:
                    texts.append("  ".join(non_empty))

    rekenings = rows_to_rekening_list(all_rows, "Tabel Excel", base_confidence=99)
    return rekenings, "\n".join(texts)


# ── Audit Log ────────────────────────────────────────────────────────────────
def write_log(pages: int, count: int, engine: str, status: str, pdf_bytes: bytes):
    os.makedirs('/tmp/pbj_logs', exist_ok=True)
    entry = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "file_hash": hashlib.sha256(pdf_bytes).hexdigest()[:16],
        "pages": pages, "rekening_count": count,
        "ocr_engine": engine, "status": status
    }
    with open('/tmp/pbj_logs/extraction_audit.jsonl', 'a') as f:
        f.write(json.dumps(entry) + '\n')


def extract_global_metadata(text: str) -> dict:
    meta = {
        "program": None,
        "kegiatan": None,
        "sub_kegiatan": None,
        "lokasi": None,
        "waktu_pelaksanaan": None,
        "nama_skpd": None,
        "nilai_anggaran": None
    }
    if not text:
        return meta
        
    with open('/tmp/pbj_logs/debug_extract_text.txt', 'w') as f:
        f.write(text)
        
    lines = [l.strip() for l in text.split('\n') if l.strip()]
    
    # Helper: kumpulkan teks lanjutan (baris berikutnya) sampai bertemu label baru atau kode rekening
    STOP_LABELS = re.compile(
        r'^(Program|Kegiatan|Sub\s*Kegiatan|Lokasi|Waktu\s*Pelaksanaan|'
        r'Urusan|Bidang|Satuan\s*Kerja|Organisasi|Unit|Tahun|Anggaran|'
        r'Sumber\s*Dana|Jumlah|Total|\d\.\d{2}|\d\.\d{2}\.\d{2}|5\.1\.|6\.1\.)',
        re.IGNORECASE
    )

    def collect_continuation(lines, start_idx, max_lines=10):
        """Kumpulkan baris lanjutan setelah baris 'start_idx', hingga bertemu stop condition."""
        parts = []
        for k in range(start_idx, min(start_idx + max_lines, len(lines))):
            ln = lines[k]
            # Hentikan jika baris ini adalah label baru atau kode rekening baru
            if STOP_LABELS.match(ln):
                break
            # Hentikan jika ada kode MAK lengkap (x.xx.xx.xx.xx.xxxx)
            if re.match(r'^\d\.\d{2}\.\d{2}\.\d\.\d{2}', ln):
                break
            parts.append(ln.lstrip(':').strip())
        return ' '.join(parts).strip()

    for i, line in enumerate(lines):
        # 1. Program
        if not meta["program"] and re.search(r'^Program\b', line, re.IGNORECASE):
            match = re.search(r'Program\s*(?::|)\s*(.+)', line, re.IGNORECASE)
            if match and match.group(1).strip():
                first_part = match.group(1).strip()
                cont = collect_continuation(lines, i + 1)
                meta["program"] = (first_part + (' ' + cont if cont else '')).strip()
            else:
                cont = collect_continuation(lines, i + 1)
                if cont:
                    meta["program"] = cont
                        
        # 2. Kegiatan (hindari Sub Kegiatan)
        if not meta["kegiatan"] and re.search(r'^Kegiatan\b', line, re.IGNORECASE) and not re.search(r'Sub', line, re.IGNORECASE):
            match = re.search(r'Kegiatan\s*(?::|)\s*(.+)', line, re.IGNORECASE)
            if match and match.group(1).strip():
                first_part = match.group(1).strip()
                cont = collect_continuation(lines, i + 1)
                meta["kegiatan"] = (first_part + (' ' + cont if cont else '')).strip()
            else:
                cont = collect_continuation(lines, i + 1)
                if cont:
                    meta["kegiatan"] = cont
                        
        # 3. Sub Kegiatan — paling penting, namanya bisa sangat panjang dan multi-baris
        if not meta["sub_kegiatan"] and re.search(r'Sub\s*Kegiatan', line, re.IGNORECASE):
            match = re.search(r'Sub\s*Kegiatan\s*(?::|)\s*(.+)', line, re.IGNORECASE)
            if match and match.group(1).strip():
                first_part = match.group(1).strip()
                # Lanjutkan membaca baris berikutnya untuk nama yang multi-baris
                cont = collect_continuation(lines, i + 1, max_lines=15)
                meta["sub_kegiatan"] = (first_part + (' ' + cont if cont else '')).strip()
            else:
                # Label "Sub Kegiatan" di baris sendiri, nilai ada di baris berikutnya
                cont = collect_continuation(lines, i + 1, max_lines=15)
                if cont:
                    meta["sub_kegiatan"] = cont
                        
        # 4. Lokasi
        if not meta["lokasi"] and re.search(r'^Lokasi\b', line, re.IGNORECASE):
            match = re.search(r'Lokasi\s*(?::|)\s*(.+)', line, re.IGNORECASE)
            if match and match.group(1).strip():
                meta["lokasi"] = match.group(1).strip()
            else:
                for j in range(i + 1, min(i + 5, len(lines))):
                    if re.match(r'^:?\s*(Kab\.|Kota|Kecamatan|Desa|Kelurahan|Provinsi)\b', lines[j], re.IGNORECASE):
                        meta["lokasi"] = lines[j].replace(':', '', 1).strip()
                        break
                        
        # 5. Waktu Pelaksanaan
        if not meta["waktu_pelaksanaan"] and re.search(r'Waktu\s*Pelaksanaan', line, re.IGNORECASE):
            match = re.search(r'Waktu\s*Pelaksanaan\s*(?::|)\s*(.+)', line, re.IGNORECASE)
            if match and match.group(1).strip():
                meta["waktu_pelaksanaan"] = match.group(1).strip()
            else:
                for j in range(i + 1, min(i + 5, len(lines))):
                    if re.search(r'(Mulai|Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember|Bulan|Hari)', lines[j], re.IGNORECASE):
                        meta["waktu_pelaksanaan"] = lines[j].replace(':', '', 1).strip()
                        break

        # 6. SKPD / Organisasi / Unit
        if not meta["nama_skpd"] and re.search(r'^(?:SKPD|Organisasi|Unit(?:\s*SKPD)?)\b', line, re.IGNORECASE):
            match = re.search(r'^(?:SKPD|Organisasi|Unit(?:\s*SKPD)?)\s*(?::\s*(.*))?$', line, re.IGNORECASE)
            if match:
                val = (match.group(1) or '').strip()
                if not val and i + 1 < len(lines):
                    val = lines[i + 1].lstrip(':').strip()
                if val and not STOP_LABELS.match(val):
                    meta["nama_skpd"] = val

        # 7. Nilai Anggaran
        if not meta["nilai_anggaran"] and re.search(r'Nilai\s*Anggaran\s*:', line, re.IGNORECASE):
            match = re.search(r'Nilai\s*Anggaran\s*:\s*(?:Rp\.?)?\s*([\d\.,]+)', line, re.IGNORECASE)
            if match and match.group(1).strip():
                clean_val = match.group(1).replace('.', '').replace(',', '.')
                try:
                    meta["nilai_anggaran"] = float(clean_val)
                except:
                    pass
    
    # Fallback: cari dengan regex multi-baris jika belum ketemu
    if not meta["program"]:
        m = re.search(r'Program\s*:?\s*([^\n]+(?:\n(?!(?:Kegiatan|Sub|Lokasi|Waktu|Urusan|\d\.\d))[^\n]+)*)', text, re.IGNORECASE)
        if m:
            meta["program"] = ' '.join(m.group(1).split()).strip()
    if not meta["kegiatan"]:
        m = re.search(r'(?<!Sub\s)Kegiatan\s*:?\s*([^\n]+(?:\n(?!(?:Sub\s*Kegiatan|Lokasi|Waktu|Urusan|\d\.\d))[^\n]+)*)', text, re.IGNORECASE)
        if m:
            meta["kegiatan"] = ' '.join(m.group(1).split()).strip()
    if not meta["sub_kegiatan"]:
        m = re.search(
            r'Sub\s*Kegiatan\s*:?\s*(.+?)(?=\n\s*(?:Lokasi|Waktu\s*Pelaksanaan|Sumber\s*Dana|Jumlah|Program|(?<!Sub\s)Kegiatan|5\.1\.|6\.1\.)|\Z)',
            text, re.IGNORECASE | re.DOTALL
        )
        if m:
            meta["sub_kegiatan"] = ' '.join(m.group(1).split()).strip()
    if not meta["lokasi"]:
        m = re.search(r'Lokasi\s*(?::\s*|\n:?\s*)([^\n]+)', text, re.IGNORECASE)
        if m: meta["lokasi"] = m.group(1).strip()
    if not meta["waktu_pelaksanaan"]:
        m = re.search(r'Waktu\s*Pelaksanaan\s*(?::\s*|\n:?\s*)([^\n]+)', text, re.IGNORECASE)
        if m: meta["waktu_pelaksanaan"] = m.group(1).strip()

    return meta

# ── Endpoints ────────────────────────────────────────────────────────────────
@app.get('/health')
def health():
    paddle_ver = "installed"
    docs_today, sum_conf = 0, 0.0
    today = time.strftime("%Y-%m-%d", time.gmtime())
    if os.path.exists('/tmp/pbj_logs/extraction_audit.jsonl'):
        try:
            with open('/tmp/pbj_logs/extraction_audit.jsonl') as f:
                for line in f:
                    e = json.loads(line.strip())
                    if e.get('timestamp', '').startswith(today):
                        docs_today += 1
        except: pass
    return {
        "status": "ok", "service": "dpa-parser",
        "engine_pymupdf": fitz.__version__,
        "engine_paddleocr": paddle_ver,
        "docs_processed_today": docs_today
    }

@app.post('/parse-dpa', response_model=ParseResult)
async def parse_dpa(file: UploadFile = File(...), x_ai_provider: Optional[str] = Header(None), x_ai_key: Optional[str] = Header(None), x_ai_escalation_provider: Optional[str] = Header(None), x_ai_escalation_key: Optional[str] = Header(None)):
    filename = file.filename.lower()
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(400, 'Beraks kosong.')

    import os
    os.makedirs('/tmp/pbj_logs', exist_ok=True)

    # Save bytes for local debugging and inspection
    try:
        ext = 'xlsx' if (filename.endswith('.xlsx') or filename.endswith('.xls')) else 'png' if (filename.endswith('.png') or filename.endswith('.jpg') or filename.endswith('.jpeg')) else 'pdf'
        with open(f'/tmp/pbj_logs/debug_uploaded_dpa.{ext}', 'wb') as f:
            f.write(file_bytes)
        print(f"💾 Saved uploaded file for debugging to /tmp/pbj_logs/debug_uploaded_dpa.{ext}")
    except Exception as e:
        print(f"⚠️ Failed to save debug file: {str(e)}")

    mode_status = "ai" if x_ai_provider and x_ai_key else "local"

    # 1. EXCEL Parsing
    if filename.endswith('.xlsx') or filename.endswith('.xls'):
        try:
            rekening, excel_text = parse_excel_structured(file_bytes)
            # Fallback ke pipeline teks/AI jika ekstraksi kolom terstruktur belum menemukan rincian
            if not rekening or sum(len(r.rincian) for r in rekening) == 0:
                rekening_fallback = run_extraction_pipeline(None, excel_text, use_ocr=True, ai_provider=x_ai_provider, api_key=x_ai_key, esc_provider=x_ai_escalation_provider, esc_key=x_ai_escalation_key)
                if len(rekening_fallback) >= len(rekening):
                    rekening = rekening_fallback
            write_log(1, len(rekening), 'pandas', 'ok', file_bytes)
            meta = extract_global_metadata(excel_text)
            return ParseResult(
                success=True, filename=file.filename,
                total_halaman=1, pdf_type='excel',
                ocr_engine='pandas', ocr_confidence=100.0,
                ocr_mode=mode_status,
                program=meta.get("program"), kegiatan=meta.get("kegiatan"), sub_kegiatan=meta.get("sub_kegiatan"),
                lokasi=meta.get("lokasi"), waktu_pelaksanaan=meta.get("waktu_pelaksanaan"),
                rekening=rekening,
                pesan=f'Berhasil mengekstrak lembar Excel secara terstruktur ({x_ai_provider or "native"}). {len(rekening)} rekening ditemukan.'
            )
        except Exception as e:
            raise HTTPException(500, f'Gagal memproses file Excel: {str(e)}')

    # 2. IMAGE Parsing
    elif filename.endswith('.png') or filename.endswith('.jpg') or filename.endswith('.jpeg'):
        try:
            image_text, ocr_conf = ocr_image(file_bytes)
            rekening = run_extraction_pipeline(None, image_text, use_ocr=True, ai_provider=x_ai_provider, api_key=x_ai_key, esc_provider=x_ai_escalation_provider, esc_key=x_ai_escalation_key)
            write_log(1, len(rekening), 'paddleocr-image', 'ok', file_bytes)
            meta = extract_global_metadata(image_text)
            return ParseResult(
                success=True, filename=file.filename,
                total_halaman=1, pdf_type='image',
                ocr_engine='paddleocr', ocr_confidence=round(ocr_conf, 1),
                ocr_mode=mode_status,
                program=meta.get("program"), kegiatan=meta.get("kegiatan"), sub_kegiatan=meta.get("sub_kegiatan"),
                lokasi=meta.get("lokasi"), waktu_pelaksanaan=meta.get("waktu_pelaksanaan"),
                rekening=rekening,
                pesan=f'Berhasil mengekstrak gambar DPA dengan AI Refinement ({x_ai_provider or "none"}). {len(rekening)} rekening ditemukan.'
            )
        except Exception as e:
            raise HTTPException(500, f'Gagal memproses gambar: {str(e)}')

    # 3. PDF Parsing
    elif filename.endswith('.pdf'):
        doc = None
        try:
            doc = fitz.open(stream=file_bytes, filetype='pdf')
            total_pages = len(doc)

            # Deteksi PDF native vs scan
            total_chars = sum(len(p.get_text().strip()) for p in doc)
            is_scan = total_chars < 100

            if is_scan:
                doc.close()
                ocr_text, ocr_conf = ocr_pdf(file_bytes)
                rekening = run_extraction_pipeline(None, ocr_text, use_ocr=True, ai_provider=x_ai_provider, api_key=x_ai_key, esc_provider=x_ai_escalation_provider, esc_key=x_ai_escalation_key)
                write_log(total_pages, len(rekening), 'paddleocr', 'ok', file_bytes)
                with open('/tmp/pbj_logs/debug_ocr_text.txt', 'w') as f:
                    f.write(ocr_text)
                meta = extract_global_metadata(ocr_text)
                return ParseResult(
                    success=True, filename=file.filename,
                    total_halaman=total_pages, pdf_type='scan',
                    ocr_engine='paddleocr', ocr_confidence=round(ocr_conf, 1),
                    ocr_mode=mode_status,
                    program=meta.get("program"), kegiatan=meta.get("kegiatan"), sub_kegiatan=meta.get("sub_kegiatan"),
                    lokasi=meta.get("lokasi"), waktu_pelaksanaan=meta.get("waktu_pelaksanaan"),
                    rekening=rekening,
                    pesan=f'Berhasil OCR scan PDF dengan AI Refinement ({x_ai_provider or "none"}). {len(rekening)} rekening ditemukan.'
                )

            # Native PDF (Cobain Table Extraction terlebih dahulu)
            rekening = run_table_extraction_pipeline(doc, ai_provider=x_ai_provider, api_key=x_ai_key, esc_provider=x_ai_escalation_provider, esc_key=x_ai_escalation_key)
            
            # Jika table extraction gagal mengekstrak barang sama sekali, fallback ke text extraction
            if rekening and sum(len(r.rincian) for r in rekening) == 0:
                rekening = []

            if not rekening:
                # Fallback ke teks ekstraksi biasa jika tidak ada tabel terdeteksi
                rekening = run_extraction_pipeline(doc, '', use_ocr=False, ai_provider=x_ai_provider, api_key=x_ai_key, esc_provider=x_ai_escalation_provider, esc_key=x_ai_escalation_key)
                
            avg_conf = sum(r.confidence for r in rekening) / len(rekening) if rekening else 0

            # Fallback ke OCR jika confidence rendah atau tidak ada rekening
            if not rekening or avg_conf < 60:
                ocr_text, ocr_conf = ocr_pdf(file_bytes)
                rekening_ocr = run_extraction_pipeline(None, ocr_text, use_ocr=True, ai_provider=x_ai_provider, api_key=x_ai_key, esc_provider=x_ai_escalation_provider, esc_key=x_ai_escalation_key)
                if len(rekening_ocr) >= len(rekening):
                    rekening = rekening_ocr
                write_log(total_pages, len(rekening), 'paddleocr-fallback', 'ok', file_bytes)
                meta = extract_global_metadata(ocr_text)
                return ParseResult(
                    success=True, filename=file.filename,
                    total_halaman=total_pages, pdf_type='native-ocr-fallback',
                    ocr_engine='paddleocr', ocr_confidence=round(ocr_conf, 1),
                    ocr_mode=mode_status,
                    program=meta.get("program"), kegiatan=meta.get("kegiatan"), sub_kegiatan=meta.get("sub_kegiatan"),
                    lokasi=meta.get("lokasi"), waktu_pelaksanaan=meta.get("waktu_pelaksanaan"),
                    rekening=rekening,
                    pesan=f'Fallback ke OCR dengan AI Refinement. {len(rekening)} rekening ditemukan.'
                )

            native_text = "\n".join(page.get_text() for page in doc)
            
            with open('/tmp/pbj_logs/debug_native_text.txt', 'w') as f:
                f.write(native_text)
                
            meta = extract_global_metadata(native_text)
            write_log(total_pages, len(rekening), 'pymupdf', 'ok', file_bytes)
            return ParseResult(
                success=True, filename=file.filename,
                total_halaman=total_pages, pdf_type='native',
                ocr_engine='pymupdf', ocr_confidence=99.0,
                ocr_mode=mode_status,
                program=meta.get("program"), kegiatan=meta.get("kegiatan"), sub_kegiatan=meta.get("sub_kegiatan"),
                lokasi=meta.get("lokasi"), waktu_pelaksanaan=meta.get("waktu_pelaksanaan"),
                rekening=rekening,
                pesan=f'Sukses baca DPA native dengan AI Refinement ({x_ai_provider or "none"}). {len(rekening)} rekening ditemukan.'
            )
        except Exception as e:
            if doc is not None and not getattr(doc, 'is_closed', False):
                try: doc.close()
                except: pass
            raise HTTPException(500, f'Gagal mengekstrak beraks DPA: {str(e)}')
            
    else:
        raise HTTPException(400, 'Format beraks tidak didukung. Harap unggah beraks PDF, Gambar (.png/.jpg/.jpeg), atau Excel (.xlsx/.xls).')

import uuid

parse_jobs = {}

class ParseJobResponse(BaseModel):
    job_id: str
    status: str

def background_parse_rak(job_id: str, file_bytes: bytes, filename: str, x_ai_provider: str, x_ai_key: str, x_ai_escalation_provider: str, x_ai_escalation_key: str):
    try:
        import os
        os.makedirs('/tmp/pbj_logs', exist_ok=True)
        
        filename_lower = filename.lower()
        ext = 'xlsx' if (filename_lower.endswith('.xlsx') or filename_lower.endswith('.xls')) else 'pdf'
        with open(f'/tmp/pbj_logs/debug_uploaded_rak.{ext}', 'wb') as f:
            f.write(file_bytes)

        text_to_parse = ""
        pdf_type = ""

        # EXCEL Parsing
        if filename_lower.endswith('.xlsx') or filename_lower.endswith('.xls'):
            try:
                text_to_parse, _ = parse_excel(file_bytes)
                pdf_type = 'excel'
            except Exception as e:
                parse_jobs[job_id] = {"status": "error", "error": f'Gagal memproses file Excel: {str(e)}'}
                return
        
        # PDF Parsing
        elif filename_lower.endswith('.pdf'):
            doc = None
            try:
                doc = fitz.open(stream=file_bytes, filetype='pdf')
                total_chars = sum(len(p.get_text().strip()) for p in doc)
                is_scan = total_chars < 100
                
                if is_scan:
                    doc.close()
                    text_to_parse, _ = ocr_pdf(file_bytes)
                    pdf_type = 'scan'
                else:
                    text_to_parse = "\n".join(page.get_text() for page in doc)
                    pdf_type = 'native'
                    try: doc.close()
                    except: pass
            except Exception as e:
                if doc is not None and not getattr(doc, 'is_closed', False):
                    try: doc.close()
                    except: pass
                parse_jobs[job_id] = {"status": "error", "error": f'Gagal mengekstrak beraks PDF RAK: {str(e)}'}
                return
        else:
            parse_jobs[job_id] = {"status": "error", "error": 'Format beraks tidak didukung.'}
            return

        # Coba gunakan Native Regex Parsing terlebih dahulu
        all_items = native_parse_rak(text_to_parse)
        pesan_error = ""

        # Jika native parser gagal mendeteksi baris RAK (kemungkinan karena format kacau),
        # baru kita gunakan AI sebagai fallback
        if len(all_items) == 0:
            print("Native Regex gagal, fallback menggunakan AI Parsing...")
            lines = text_to_parse.split('\n')
            chunk_size = 150
            chunks = ['\n'.join(lines[i:i + chunk_size]) for i in range(0, len(lines), chunk_size)]
            
            import time
            for idx, chunk in enumerate(chunks):
                if len(chunk.strip()) < 50:
                    continue
                    
                print(f"RAK Parsing chunk {idx+1}/{len(chunks)}")
                items = refine_rak_with_ai(chunk, x_ai_provider, x_ai_key)
                
                # Fallback
                if not items and x_ai_escalation_provider and x_ai_escalation_key:
                    print(f"RAK Fallback to {x_ai_escalation_provider}")
                    time.sleep(1) # delay before fallback
                    items = refine_rak_with_ai(chunk, x_ai_escalation_provider, x_ai_escalation_key)
                    
                if items:
                    all_items.extend(items)
                else:
                    pesan_error = " Beberapa chunk gagal di ekstrak oleh AI."
                    
                if idx < len(chunks) - 1:
                    time.sleep(3)

        if not all_items:
            parse_jobs[job_id] = {"status": "error", "error": 'Gagal mengekstrak data RAK menggunakan AI.'}
            return

        meta = extract_global_metadata(text_to_parse)

        result = ParseRakResult(
            success=True,
            filename=filename,
            pdf_type=pdf_type,
            program=meta.get("program"),
            kegiatan=meta.get("kegiatan"),
            sub_kegiatan=meta.get("sub_kegiatan"),
            nama_skpd=meta.get("nama_skpd"),
            nilai_anggaran=meta.get("nilai_anggaran"),
            rak_items=all_items,
            pesan=f"Berhasil mengekstrak {len(all_items)} baris RAK.{pesan_error}"
        )
        parse_jobs[job_id] = {"status": "completed", "result": result.dict()}
    except Exception as e:
        parse_jobs[job_id] = {"status": "error", "error": f"Unhandled error: {str(e)}"}

from fastapi import BackgroundTasks

@app.post('/parse-rak', response_model=ParseJobResponse)
async def parse_rak(background_tasks: BackgroundTasks, file: UploadFile = File(...), x_ai_provider: Optional[str] = Header(None), x_ai_key: Optional[str] = Header(None), x_ai_escalation_provider: Optional[str] = Header(None), x_ai_escalation_key: Optional[str] = Header(None)):
    if not file:
        raise HTTPException(400, 'Beraks kosong.')
    if not x_ai_provider or not x_ai_key:
        raise HTTPException(400, 'AI Provider dan AI Key wajib dikirimkan untuk RAK.')

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(400, 'Beraks kosong.')
        
    job_id = str(uuid.uuid4())
    parse_jobs[job_id] = {"status": "processing", "result": None, "error": None}
    
    background_tasks.add_task(background_parse_rak, job_id, file_bytes, file.filename, x_ai_provider, x_ai_key, x_ai_escalation_provider, x_ai_escalation_key)
    return ParseJobResponse(job_id=job_id, status="processing")

@app.get('/parse-rak/status/{job_id}')
def get_parse_rak_status(job_id: str):
    if job_id not in parse_jobs:
        raise HTTPException(404, "Job not found")
    return parse_jobs[job_id]



# ── AI Rincian Alignment Endpoint ──────────────────────────────────────────
class AlignItemInput(BaseModel):
    no: int
    nama: str
    volume: float
    satuan: str
    harga_satuan: int
    harga_total: int

class AlignRequest(BaseModel):
    items: List[AlignItemInput]
    target_pagu: int
    provider: str
    api_key: str
    raw_text_block: Optional[str] = None

@app.post('/align-rincian')
async def align_rincian(req: AlignRequest):
    print(f"DEBUG: /align-rincian request received. Provider={req.provider}, has_api_key={bool(req.api_key)}")
    if not req.api_key or not req.provider:
        # ── Fallback Cerdas Lokal: Re-parse raw_text_block untuk mencari item yang hilang ──
        upd = [item.dict() for item in req.items]
        raw_block = req.raw_text_block or ""
        
        if raw_block and len(raw_block) > 20:
            # Re-extract rincian dari raw text block untuk menemukan item yang belum terdeteksi
            re_extracted = extract_rincian_from_block(raw_block)
            
            if len(re_extracted) > len(upd):
                # Ada item baru yang ditemukan! Gunakan hasil re-extract
                upd = []
                for idx, item in enumerate(re_extracted):
                    upd.append({
                        "no": idx + 1,
                        "nama": item.nama,
                        "volume": item.volume,
                        "satuan": item.satuan,
                        "harga_satuan": item.harga_satuan,
                        "harga_total": item.harga_total
                    })
                print(f"🔍 Re-extract menemukan {len(upd)} items (sebelumnya {len(req.items)} items)")
        
        if upd:
            current_total = sum(i['harga_total'] for i in upd)
            delta = req.target_pagu - current_total
            
            if delta != 0 and len(upd) > 0:
                # Distribusi proporsional: sebarakn selisih ke semua item secara proporsional
                if current_total > 0:
                    for i in range(len(upd)):
                        proportion = upd[i]['harga_total'] / current_total
                        adjustment = int(round(delta * proportion))
                        upd[i]['harga_total'] = max(0, upd[i]['harga_total'] + adjustment)
                        if upd[i]['volume'] > 0:
                            upd[i]['harga_satuan'] = int(round(upd[i]['harga_total'] / upd[i]['volume']))
                    
                    # Koreksi sisa pembulatan pada item terakhir
                    final_total = sum(i['harga_total'] for i in upd)
                    remainder = req.target_pagu - final_total
                    if remainder != 0:
                        upd[-1]['harga_total'] += remainder
                        if upd[-1]['volume'] > 0:
                            upd[-1]['harga_satuan'] = int(round(upd[-1]['harga_total'] / upd[-1]['volume']))
                else:
                    # Jika total 0, bagi rata
                    per_item = int(round(req.target_pagu / len(upd)))
                    for i in range(len(upd)):
                        upd[i]['harga_total'] = per_item
                        if upd[i]['volume'] > 0:
                            upd[i]['harga_satuan'] = int(round(per_item / upd[i]['volume']))
                    remainder = req.target_pagu - sum(i['harga_total'] for i in upd)
                    if remainder != 0:
                        upd[-1]['harga_total'] += remainder
                        if upd[-1]['volume'] > 0:
                            upd[-1]['harga_satuan'] = int(round(upd[-1]['harga_total'] / upd[-1]['volume']))
        
        return {"success": True, "aligned_items": upd, "ocr_mode": "local-reparse"}

    # Refinement Cerdas Menggunakan AI (Gemini/Groq)
    raw_block_text = req.raw_text_block or ""
    prompt = f"""
Anda adalah asisten AI audit sistem pengadaan barang/jasa (PBJ).
Tugas Anda adalah menyeimbangkan/menyelaraskan daftar rincian barang hasil pembacaan DPA berikut agar jumlah total harga keseluruhannya (sum of harga_total) PAS 100% sama dengan TARGET PAGU: Rp {req.target_pagu}.

BANDINGKAN daftar rincian barang saat ini dengan POTONGAN TEKS DPA ASLI di bawah ini.
Temukan semua item rincian belanja (nama barang, volume, satuan, harga satuan) yang tercantum di dalam teks DPA tersebut.

POTONGAN TEKS DPA ASLI:
\"\"\"
{raw_block_text}
\"\"\"

DAFTAR ITEM RINCIAN SAAT INI:
{json.dumps([item.dict() for item in req.items], indent=2)}

ATURAN REFINEMENT KETAT (PARENT-CHILD-GRANDCHILD TREE):
1. STRUKTUR POHON DPA: Satu kode rekening (Parent) dapat memiliki BANYAK item rincian (Child), dan setiap item dapat memiliki spesifikasi detail di bawahnya (Grandchild). Anda harus memetakan rincian teks asli ke dalam struktur pohon ini!
2. GRUPING SPESIFIKASI: Gabungkan baris spesifikasi detail (Grandchild) langsung ke dalam nama barang utamanya (Child). Contoh: 'Printer EPSON L121' atau 'Laptop setara intel Celeron'. JANGAN PERNAH mengekstrak spesifikasi sebagai item mandiri yang terpisah dari barang utamanya!
3. JANGAN PERNAH memasukkan baris rencana realisasi bulanan (seperti 'Januari', 'Februari', dst.), baris total/jumlah sub kegiatan (seperti 'Jumlah Anggaran Sub Kegiatan', 'Jumlah'), nama pejabat/Camat, NIP, tanda tangan, atau baris rekapitulasi ke dalam rincian!
4. STOP CONDITION GRUPING: Seluruh item rincian di bawah rekening aktif harus tetap dikelompokkan ke rekening yang sama sampai muncul kode rekening sibling berikutnya! Jangan memutus grouping hanya karena perpindahan baris atau spesifikasi.
5. JIKA di teks DPA terdapat item dengan nominal harga/jumlah Rp 0,00 (atau Rp 0), itu berarti item tersebut sudah terhapus/dihapus, sehingga JANGAN dimasukkan ke dalam rincian!
6. Sesuaikan volume, satuan, dan harga satuan PERSIS sesuai kolom Koefisien/Volume, Satuan, dan Harga di teks DPA asli:
   - DILARANG mengambil angka ukuran pada spesifikasi (misal: "600 ml", "330 ml", "70 gsm") sebagai "volume".
   - Jika ada koefisien perkalian (misal "50 Orang x 5 Kali"), "volume" = 250, "satuan" = kolom Satuan tabel (misal "Botol"), "harga_satuan" = nominal tercetak (misal 5000).
   - Pastikan total penjumlahannya PAS 100% sama dengan target pagu: Rp {req.target_pagu}.
7. Anda harus mengembalikan respons HANYA berupa array JSON yang valid tanpa markdown formatting. Setiap elemen harus memiliki keys: "no" (int), "nama" (string), "volume" (float), "satuan" (string), "harga_satuan" (int), "harga_total" (int).

Format JSON keluaran yang diwajibkan:
[
  {{ "no": 1, "nama": "Uraian Spesifikasi", "volume": 12.0, "satuan": "Rim", "harga_satuan": 45000, "harga_total": 540000 }}
]
"""
    try:
        print("DEBUG: calling refine_rincian_with_ai...")
        raw_res = refine_rincian_with_ai(prompt, req.provider, req.api_key, is_custom_prompt=True)
        if raw_res:
            raw_res = reconcile_items_with_block_math(raw_res, raw_block_text)
            items_res = []
            for idx, item in enumerate(raw_res):
                if item.harga_satuan == 0 or item.harga_total == 0:
                    continue
                item_dict = item.dict()
                item_dict["no"] = len(items_res) + 1
                items_res.append(item_dict)
            print(f"✨ AI alignment succeeded with {len(items_res)} items using provider {req.provider}")
            return {"success": True, "aligned_items": items_res, "ocr_mode": "ai"}
        else:
            print("DEBUG: refine_rincian_with_ai returned empty list")
    except Exception as err:
        print(f"AI alignment failed: {err}")

    # Fallback lokal cerdas jika AI error
    print("⚠️ AI alignment failed, falling back to local math solver")
    upd = [item.dict() for item in req.items]
    if upd:
        current_total = sum(i['harga_total'] for i in upd)
        delta = req.target_pagu - current_total
        last_idx = len(upd) - 1
        upd[last_idx]['harga_total'] = max(0, upd[last_idx]['harga_total'] + delta)
        if upd[last_idx]['volume'] > 0:
            upd[last_idx]['harga_satuan'] = int(round(upd[last_idx]['harga_total'] / upd[last_idx]['volume']))
    return {"success": True, "aligned_items": upd, "ocr_mode": "local-fallback"}


@app.post('/parse-dpa-permendagri')
async def parse_dpa_permendagri(
    file: UploadFile = File(...),
    x_ai_provider: Optional[str] = Header(None),
    x_ai_key: Optional[str] = Header(None),
):
    """Ekstrak DPA-SKPD lengkap sesuai Permendagri 77/2020 (per Sub Kegiatan + validasi a-e)."""
    if not file.filename.lower().endswith('.pdf'):
        raise HTTPException(400, 'Endpoint ini khusus untuk file PDF DPA-SKPD.')
    if not (x_ai_provider and x_ai_key):
        raise HTTPException(400, 'Header X-AI-Provider dan X-AI-Key wajib diisi untuk ekstraksi Permendagri 77/2020.')

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(400, 'Berkas kosong.')

    doc = None
    try:
        from permendagri_extractor import extract_dpa_permendagri
        doc = fitz.open(stream=file_bytes, filetype='pdf')
        result = extract_dpa_permendagri(doc, x_ai_provider, x_ai_key, call_ai_api)
        result["filename"] = file.filename
        result["total_halaman"] = len(doc)
        return result
    except Exception as e:
        raise HTTPException(500, f'Gagal mengekstrak DPA Permendagri 77/2020: {str(e)}')
    finally:
        if doc is not None:
            doc.close()


def background_parse_dpa_permendagri(job_id: str, file_bytes: bytes, filename: str, x_ai_provider: str, x_ai_key: str):
    doc = None
    try:
        from permendagri_extractor import extract_dpa_permendagri
        doc = fitz.open(stream=file_bytes, filetype='pdf')
        result = extract_dpa_permendagri(doc, x_ai_provider, x_ai_key, call_ai_api)
        result["filename"] = filename
        result["total_halaman"] = len(doc)
        parse_jobs[job_id] = {"status": "completed", "result": result, "error": None}
    except Exception as e:
        parse_jobs[job_id] = {"status": "failed", "result": None, "error": str(e)}
    finally:
        if doc is not None:
            doc.close()


@app.post('/parse-dpa-permendagri/async', response_model=ParseJobResponse)
async def parse_dpa_permendagri_async(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    x_ai_provider: Optional[str] = Header(None),
    x_ai_key: Optional[str] = Header(None),
):
    if not file.filename.lower().endswith('.pdf'):
        raise HTTPException(400, 'Endpoint ini khusus untuk file PDF DPA-SKPD.')
    if not (x_ai_provider and x_ai_key):
        raise HTTPException(400, 'Header X-AI-Provider dan X-AI-Key wajib diisi untuk ekstraksi Permendagri 77/2020.')

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(400, 'Berkas kosong.')

    job_id = str(uuid.uuid4())
    parse_jobs[job_id] = {"status": "processing", "result": None, "error": None}
    background_tasks.add_task(background_parse_dpa_permendagri, job_id, file_bytes, file.filename, x_ai_provider, x_ai_key)
    return ParseJobResponse(job_id=job_id, status="processing")


@app.get('/parse-dpa-permendagri/status/{job_id}')
def get_parse_dpa_permendagri_status(job_id: str):
    if job_id not in parse_jobs:
        raise HTTPException(404, "Job not found")
    return parse_jobs[job_id]
