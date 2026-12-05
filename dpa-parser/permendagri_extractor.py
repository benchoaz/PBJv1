"""
Permendagri 77/2020 DPA-SKPD Structured Extractor
=================================================
Memecah dokumen PDF DPA-SKPD per formulir "DPA RINCIAN BELANJA SKPD" (per Sub Kegiatan),
menjalankan ekstraksi AI dengan skema JSON baku, dan melakukan validasi silang berjenjang (a-e).
"""

import json
import re
from typing import Callable, Dict, List, Any, Optional

PERMENDAGRI_77_2020_PROMPT = """Kamu adalah AI ahli keuangan daerah Indonesia (Permendagri 77/2020). Tugasmu MENGEKSTRAK dokumen DPA-SKPD dari teks PDF menjadi data terstruktur JSON.

PRINSIP UTAMA
1. AKURASI MUTLAK: salin kode, uraian, dan angka PERSIS seperti di dokumen. Jangan meringkas, membulatkan, menerjemahkan, atau memperbaiki ejaan. Jika tidak terbaca, isi null dan catat di "peringatan".
2. LENGKAP: seluruh program, kegiatan, sub kegiatan, kode rekening, paket, komponen, dan rincian perhitungan harus terambil. Tidak boleh ada yang dilewati.
3. Pertahankan urutan sesuai dokumen asli.
4. HANYA keluarkan JSON valid sesuai skema. Tanpa penjelasan dan tanpa markdown.

HALAMAN YANG DIPROSES
Hanya formulir "DPA RINCIAN BELANJA SKPD". ABAIKAN bagian "Indikator dan Tolak Ukur Kinerja Kegiatan", "Keluaran", "Hasil", dan output kinerja lainnya pada tiap formulir, serta abaikan header/footer halaman berulang. Fokus utama pada Program, Kegiatan, Sub Kegiatan, Sumber Pendanaan / Sumber Dana, dan rincian rekening belanja.

ATURAN KHUSUS
1. LANJUTAN ANTAR HALAMAN: gabungkan tabel yang terpotong ke induk yang benar ("[ - ]" di halaman sebelumnya, rincian di halaman berikutnya). Jangan buat item duplikat atau yatim.
2. TEKS TERPOTONG BARIS: gabungkan nama kegiatan, uraian, dan lokasi yang terbagi 2-3 baris menjadi satu string spasi tunggal.
3. ANGKA FORMAT INDONESIA: "Rp2.750.000,00" -> 2750000 (titik = ribuan, koma = desimal). Koefisien desimal tetap persis, simpan juga teks aslinya di "koefisien_teks".
4. KODE selalu STRING agar angka nol tidak hilang (mis. "7.01.02.2.01.0001", "5.1.02.01.001.00052").
5. SUMBER DANA bisa berbeda per paket "[ # ]" — simpan di level paket.
6. Rekening bernilai Rp0,00 tetap diambil dengan nilai 0.
7. Pertahankan tiga level: paket ("[ # ]") > komponen ("[ - ]") > rincian walaupun hanya 1 baris.
8. VALIDASI SEBELUM OUTPUT: cek a. jumlah rincian = koefisien * harga (+ PPN), b. jumlah komponen = total rincian, c. jumlah paket = total komponen, d. jumlah rekening = total paket, e. jumlah sub kegiatan = total rekening = Jumlah Anggaran Sub Kegiatan = Alokasi Tahun = total Rencana Realisasi per Bulan. Catat setiap ketidaksesuaian di "peringatan" TANPA mengubah angka asli.

SKEMA JSON WAJIB (untuk 1 formulir Sub Kegiatan):
{
  "header": {
    "nomor_dpa": "string|null",
    "urusan_pemerintahan": "string|null",
    "bidang_urusan": "string|null",
    "program": { "kode": "string|null", "nama": "string|null" },
    "kegiatan": { "kode": "string|null", "nama": "string|null" },
    "organisasi": "string|null",
    "unit": "string|null",
    "alokasi_tahun_minus_1": 0,
    "alokasi_tahun": 0,
    "alokasi_tahun_plus_1": 0
  },
  "sub_kegiatan": {
    "kode": "string|null",
    "nama": "string|null",
    "halaman_pdf": [1, 2],
    "sumber_pendanaan": ["string"],
    "lokasi": "string|null",
    "waktu_pelaksanaan": "string|null",
    "keterangan": "string|null",
    "jumlah_anggaran_sub_kegiatan": 0,
    "rekening": [
      {
        "kode": "5.1.02.01.001.00052",
        "uraian": "string",
        "jumlah": 0,
        "paket": [
          {
            "nama": "string",
            "sumber_dana": "string|null",
            "jumlah": 0,
            "komponen": [
              {
                "nama": "string",
                "jumlah": 0,
                "rincian": [
                  {
                    "uraian": "string",
                    "spesifikasi": "string|null",
                    "koefisien_teks": "50 Orang x 6 Kali",
                    "koefisien": 300,
                    "satuan": "string|null",
                    "harga": 0,
                    "ppn_persen": 0,
                    "jumlah": 0
                  }
                ]
              }
            ]
          }
        ]
      }
    ],
    "rencana_realisasi_bulanan": {
      "januari": 0, "februari": 0, "maret": 0, "april": 0,
      "mei": 0, "juni": 0, "juli": 0, "agustus": 0,
      "september": 0, "oktober": 0, "november": 0, "desember": 0,
      "jumlah": 0
    },
    "tanda_tangan": {
      "tanggal": "string|null",
      "pengguna_anggaran": { "nama": "string|null", "nip": "string|null" },
      "ppkd": { "nama": "string|null", "nip": "string|null" }
    }
  },
  "peringatan": [
    { "halaman": 1, "kode": "string|null", "pesan": "string", "nilai_dokumen": 0, "nilai_hitung": 0 }
  ]
}"""


_SUB_KEG_CODE_RE = re.compile(r'\b(\d\.\d{2}\.\d{2}\.\d\.\d{2}\.\d{4})\b')


def split_dpa_rincian_forms(doc) -> List[Dict[str, Any]]:
    """
    Memecah PDF DPA-SKPD menjadi daftar formulir 'DPA RINCIAN BELANJA SKPD' per Sub Kegiatan.
    Mengabaikan halaman sampul, persetujuan, ringkasan, TAPD, dan rekapitulasi.
    """
    forms: List[Dict[str, Any]] = []
    current_form: Optional[Dict[str, Any]] = None

    for idx in range(len(doc)):
        page_num = idx + 1
        text = doc[idx].get_text("text") or ""
        upper = text.upper()

        # Lewati halaman non-rincian belanja SKPD
        if "DPA RINCIAN BELANJA SKPD" not in upper:
            if current_form is not None and (
                "RENCANA REALISASI BELANJA" in upper
                or "KODE REKENING" in upper
                or "[ # ]" in text
                or "[ - ]" in text
            ):
                pass
            else:
                continue

        # Deteksi kode sub kegiatan pada halaman ini untuk menandai awal formulir baru
        sub_match = _SUB_KEG_CODE_RE.search(text)
        sub_code = sub_match.group(1) if sub_match else None
        is_new_header = "NOMOR DPA" in upper or (
            sub_code and current_form and current_form.get("sub_code") and sub_code != current_form["sub_code"]
        )

        if current_form is None or is_new_header:
            if current_form is not None:
                forms.append(current_form)
            current_form = {
                "sub_code": sub_code,
                "pages": [page_num],
                "text": f"--- HALAMAN {page_num} ---\n{text}",
            }
        else:
            current_form["pages"].append(page_num)
            current_form["text"] += f"\n--- HALAMAN {page_num} ---\n{text}"

    if current_form is not None:
        forms.append(current_form)

    return forms


def validate_sub_kegiatan_math(form_json: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Validasi berjenjang a-e pada hasil ekstraksi tanpa mengubah angka asli dokumen."""
    warnings = list(form_json.get("peringatan") or [])
    sub = form_json.get("sub_kegiatan") or {}
    header = form_json.get("header") or {}
    pages = sub.get("halaman_pdf") or []
    first_page = pages[0] if pages else None

    total_rek = 0.0
    for rek in sub.get("rekening") or []:
        rek_doc = float(rek.get("jumlah") or 0)
        total_pkt = 0.0
        for pkt in rek.get("paket") or []:
            pkt_doc = float(pkt.get("jumlah") or 0)
            total_komp = 0.0
            for komp in pkt.get("komponen") or []:
                komp_doc = float(komp.get("jumlah") or 0)
                total_rinc = 0.0
                for rinc in komp.get("rincian") or []:
                    rinc_doc = float(rinc.get("jumlah") or 0)
                    koef = float(rinc.get("koefisien") or 0)
                    harga = float(rinc.get("harga") or 0)
                    ppn = float(rinc.get("ppn_persen") or 0)
                    calc_rinc = round(koef * harga * (1 + ppn / 100.0), 2)
                    if koef > 0 and harga > 0 and abs(rinc_doc - calc_rinc) > 5:
                        warnings.append({
                            "halaman": first_page,
                            "kode": rek.get("kode"),
                            "pesan": f"Selisih rincian '{rinc.get('uraian')}'",
                            "nilai_dokumen": rinc_doc,
                            "nilai_hitung": calc_rinc,
                        })
                    total_rinc += rinc_doc
                if abs(komp_doc - total_rinc) > 5:
                    warnings.append({
                        "halaman": first_page,
                        "kode": rek.get("kode"),
                        "pesan": f"Selisih komponen '{komp.get('nama')}'",
                        "nilai_dokumen": komp_doc,
                        "nilai_hitung": total_rinc,
                    })
                total_komp += komp_doc
            if abs(pkt_doc - total_komp) > 5:
                warnings.append({
                    "halaman": first_page,
                    "kode": rek.get("kode"),
                    "pesan": f"Selisih paket '{pkt.get('nama')}'",
                    "nilai_dokumen": pkt_doc,
                    "nilai_hitung": total_komp,
                })
            total_pkt += pkt_doc
        if abs(rek_doc - total_pkt) > 5:
            warnings.append({
                "halaman": first_page,
                "kode": rek.get("kode"),
                "pesan": "Selisih jumlah rekening terhadap total paket",
                "nilai_dokumen": rek_doc,
                "nilai_hitung": total_pkt,
            })
        total_rek += rek_doc

    sub_doc = float(sub.get("jumlah_anggaran_sub_kegiatan") or 0)
    if sub_doc > 0 and abs(sub_doc - total_rek) > 5:
        warnings.append({
            "halaman": first_page,
            "kode": sub.get("kode"),
            "pesan": "Selisih Jumlah Anggaran Sub Kegiatan terhadap total rekening",
            "nilai_dokumen": sub_doc,
            "nilai_hitung": total_rek,
        })

    alokasi = float(header.get("alokasi_tahun") or 0)
    if alokasi > 0 and sub_doc > 0 and abs(alokasi - sub_doc) > 5:
        warnings.append({
            "halaman": first_page,
            "kode": sub.get("kode"),
            "pesan": "Selisih Alokasi Tahun terhadap Jumlah Anggaran Sub Kegiatan",
            "nilai_dokumen": alokasi,
            "nilai_hitung": sub_doc,
        })

    return warnings


def extract_dpa_permendagri(
    doc,
    ai_provider: str,
    api_key: str,
    call_ai_fn: Callable[[str, str, str, bool], str],
) -> Dict[str, Any]:
    """Ekstrak seluruh formulir DPA Rincian Belanja SKPD dan kelompokkan per Program > Kegiatan > Sub Kegiatan."""
    forms = split_dpa_rincian_forms(doc)
    programs_map: Dict[str, Dict[str, Any]] = {}
    all_warnings: List[Dict[str, Any]] = []

    for form in forms:
        prompt = (
            f"{PERMENDAGRI_77_2020_PROMPT}\n\n"
            f"HALAMAN PDF FORMULIR INI: {form['pages']}\n\n"
            f"TEKS DOKUMEN:\n{form['text']}"
        )
        raw_resp = call_ai_fn(prompt, ai_provider, api_key, True)
        cleaned = (raw_resp or "").strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r'^```(?:json)?\s*', '', cleaned)
            cleaned = re.sub(r'\s*```$', '', cleaned)

        parsed = json.loads(cleaned)
        header = parsed.get("header") or {}
        sub = parsed.get("sub_kegiatan") or {}
        if not sub.get("halaman_pdf"):
            sub["halaman_pdf"] = form["pages"]

        warnings = validate_sub_kegiatan_math(parsed)
        all_warnings.extend(warnings)

        prog_info = header.get("program") or {}
        keg_info = header.get("kegiatan") or {}
        prog_key = f"{prog_info.get('kode') or ''}|{prog_info.get('nama') or ''}"
        keg_key = f"{keg_info.get('kode') or ''}|{keg_info.get('nama') or ''}"

        if prog_key not in programs_map:
            programs_map[prog_key] = {
                "kode": prog_info.get("kode"),
                "nama": prog_info.get("nama"),
                "kegiatan": {},
            }
        if keg_key not in programs_map[prog_key]["kegiatan"]:
            programs_map[prog_key]["kegiatan"][keg_key] = {
                "kode": keg_info.get("kode"),
                "nama": keg_info.get("nama"),
                "header": header,
                "sub_kegiatan": [],
            }
        programs_map[prog_key]["kegiatan"][keg_key]["sub_kegiatan"].append(sub)

    program_list = []
    for p in programs_map.values():
        p["kegiatan"] = list(p["kegiatan"].values())
        program_list.append(p)

    return {
        "success": True,
        "total_formulir_sub_kegiatan": len(forms),
        "program": program_list,
        "peringatan": all_warnings,
    }
