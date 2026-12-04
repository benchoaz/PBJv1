package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"gorm.io/gorm"
)

type AIRefineTextRequest struct {
	RawText          string `json:"raw_text"`
	Context          string `json:"context"`           // e.g., "Spesifikasi Layanan Tambahan DPP", "Justifikasi Standar Suku Cadang & Oli"
	MaintenanceType  string `json:"maintenance_type"`  // e.g., "kendaraan", "gedung", "ac", "komputer", "lainnya"
	TemplateID       string `json:"template_id"`       // e.g., "TPL-006F", "TPL-006B", "TPL-006C"
	TemplateName     string `json:"template_name"`     // e.g., "DPP Pemeliharaan"
	TemplateCategory string `json:"template_category"` // e.g., "Pemeliharaan", "Mamin-Prasmanan", "Modal"
	PackageName      string `json:"package_name"`      // Nama paket pengadaan aktif
	Mode             string `json:"mode"`              // "refine" (default) atau "suggest"
	AIProvider       string `json:"ai_provider"`
	AIKey            string `json:"ai_key"`
	TestOnly         bool   `json:"test_only"`
}

type AIRefineTextResponse struct {
	Success     bool   `json:"success"`
	RefinedText string `json:"refined_text"`
	Provider    string `json:"provider,omitempty"`
	Error       string `json:"error,omitempty"`
}

type RefineTextHandler struct {
	db *gorm.DB
}

func NewRefineTextHandler(db *gorm.DB) *RefineTextHandler {
	return &RefineTextHandler{db: db}
}

// RefineText handles POST /api/ai/refine-text
// Uses AI with automatic fallback to refine/improve Indonesian procurement text.
func (h *RefineTextHandler) Handle(w http.ResponseWriter, r *http.Request) {
	setCORSHeaders(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}

	var req AIRefineTextRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	if req.RawText == "" && req.Mode != "suggest" {
		writeError(w, http.StatusBadRequest, "raw_text tidak boleh kosong")
		return
	}

	templateGuideline := buildTemplateGuideline(req)

	var taskSection string
	if req.Mode == "suggest" || req.RawText == "" {
		taskSection = fmt.Sprintf(`Pengguna meminta SARAN DRAF OTOMATIS untuk bagian "%s" pada paket "%s".
TUGAS & ATURAN WAJIB:
1. Susun draf teks resmi berbahasa Indonesia baku (3-5 poin bernomor atau paragraf terstruktur) yang langsung siap pakai dan SESUAI SEPENUHNYA dengan template dokumen & jenis pengadaan di atas.
2. Gunakan istilah teknis, prosedur pelaksanaan, standar mutu, dan ketentuan administrasi yang relevan dengan template tersebut.
3. Jangan mengarang nominal rupiah/nomor kontrak fiktif; gunakan standar normatif atau placeholder wajar jika perlu.
4. Jangan menambahkan pembuka/penutup basa-basi atau judul tambahan dalam refined_text.`, req.Context, req.PackageName)
	} else {
		taskSection = fmt.Sprintf(`Teks draf/mentah yang diinput pengguna:
"%s"

TUGAS & ATURAN WAJIB:
1. Rapikan tata bahasa menjadi bahasa Indonesia baku yang profesional, lugas, dan bernada hukum administrasi pemerintahan resmi.
2. Sesuaikan gaya penulisan, istilah teknis, dan penekanannya agar selaras dengan template dokumen & kategori pengadaan di atas.
3. JANGAN menambah angka nominal atau durasi kontrak fiktif yang bertentangan dengan input pengguna.
4. Pertahankan seluruh makna, maksud teknis, dan informasi aslinya tanpa menghilangkan poin penting.
5. Jangan menambahkan pembuka/penutup basa-basi atau judul tambahan dalam refined_text.`, req.RawText)
	}

	prompt := fmt.Sprintf(`Anda adalah auditor dan ahli hukum pengadaan barang/jasa pemerintah (Peraturan Presiden tentang Pengadaan Barang/Jasa Pemerintah).
Pejabat Pembuat Komitmen (PPK) / Pejabat Pengadaan (PP) sedang menyusun bagian "%s" untuk Dokumen Persiapan Pengadaan (DPP) / Dokumen Pemilihan.
Template Dokumen Aktif: %s (%s) | Kategori: %s | Paket: "%s".

%s

%s

Hasilkan HANYA teks akhir yang sudah disusun/disempurnakan dalam Bahasa Indonesia baku.
JANGAN gunakan format JSON, JANGAN gunakan blok markdown, dan JANGAN tambahkan kata pengantar atau penutup.`, req.Context, req.TemplateName, req.TemplateID, req.TemplateCategory, req.PackageName, templateGuideline, taskSection)

	var aiResponse string
	var err error
	if req.TestOnly || req.Context == "Test Koneksi" {
		aiResponse, err = callSingleAIProvider(req.AIProvider, req.AIKey, prompt)
	} else {
		aiResponse, err = callAIWithFallback(h.db, req.AIProvider, req.AIKey, prompt)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	// Clean markdown fences and unwrap JSON if model still returned {"refined_text": "..."}
	cleaned := extractRefinedTextValue(aiResponse)

	writeJSON(w, http.StatusOK, AIRefineTextResponse{
		Success:     true,
		RefinedText: cleaned,
	})
}

func extractRefinedTextValue(raw string) string {
	cleaned := stripMarkdownJSON(raw)
	var refined struct {
		RefinedText string `json:"refined_text"`
	}
	if err := json.Unmarshal([]byte(cleaned), &refined); err == nil && strings.TrimSpace(refined.RefinedText) != "" {
		return strings.TrimSpace(refined.RefinedText)
	}
	// Fallback if JSON had unescaped newlines or was truncated mid-string
	trimmed := strings.TrimSpace(cleaned)
	if idx := strings.Index(trimmed, `"refined_text"`); idx != -1 {
		rest := trimmed[idx+len(`"refined_text"`):]
		if colonIdx := strings.Index(rest, ":"); colonIdx != -1 {
			val := strings.TrimSpace(rest[colonIdx+1:])
			val = strings.TrimPrefix(val, `"`)
			val = strings.TrimSuffix(val, "}")
			val = strings.TrimSpace(val)
			val = strings.TrimSuffix(val, `"`)
			val = strings.ReplaceAll(val, `\n`, "\n")
			val = strings.ReplaceAll(val, `\"`, `"`)
			return strings.TrimSpace(val)
		}
	}
	return trimmed
}

func buildTemplateGuideline(req AIRefineTextRequest) string {
	switch req.MaintenanceType {
	case "kendaraan":
		return `KONTEKS TEMPLATE (PEMELIHARAAN KENDARAAN DINAS):
Pastikan istilah teknis otomotif (pemeriksaan awal/work order, servis berkala, tune-up, oli/pelumas, suku cadang OEM/genuine, konfirmasi penggantian komponen, uji fungsi/test drive, garansi pekerjaan/jarak tempuh, dan penyerahan suku cadang bekas) digunakan secara tepat, akurat, dan formal.`
	case "gedung":
		return `KONTEKS TEMPLATE (PEMELIHARAAN GEDUNG / BANGUNAN):
Pastikan istilah pemeliharaan bangunan (survei titik nol/0%, pengecatan, atap/plafon, sanitasi, standar material SNI/setara, K3 kerja, pembersihan sisa/puing, opname fisik, foto dokumentasi 0%-100%, serta masa pemeliharaan) digunakan secara tepat dan tegas terbedakan dari pekerjaan konstruksi baru.`
	case "ac":
		return `KONTEKS TEMPLATE (PEMELIHARAAN AC / TATA UDARA):
Pastikan istilah teknis tata udara (pencucian unit indoor/outdoor, pengecekan tekanan freon R32/R410A dan ampere kompresor, konfirmasi penggantian komponen PCB/kapasitor/sensor, pengukuran suhu hembusan udara, uji operasi minimal 15 menit, dan garansi kebocoran freon) digunakan secara tepat dan formal.`
	case "komputer":
		return `KONTEKS TEMPLATE (PEMELIHARAAN KOMPUTER / PERANGKAT IT / PRINTER):
Pastikan istilah pemeliharaan perangkat IT (diagnosa kerusakan perangkat keras/lunak, konfirmasi penggantian suku cadang OEM seperti SSD/RAM/printhead/roller, perlindungan kerahasiaan & keutuhan data operasional kantor, uji nyala/test print, penyerahan komponen bekas, dan garansi servis) digunakan secara tepat dan formal.`
	case "lainnya":
		return `KONTEKS TEMPLATE (PEMELIHARAAN PERALATAN & MESIN LAINNYA):
Pastikan prosedur pemeliharaan peralatan (pemeriksaan kondisi awal bersama petugas/PPK, konfirmasi sebelum penggantian suku cadang, pelaksanaan tanpa mengganggu operasional kantor, uji fungsi, garansi purna jual, dan laporan dokumentasi) digunakan secara tepat dan formal.`
	}

	switch req.TemplateID {
	case "TPL-006B":
		return `KONTEKS TEMPLATE (PENGADAAN MAKANAN & MINUMAN / KONSUMSI):
Tekankan standar higienitas pangan (BPOM/PIRT/Halal), kesesuaian menu dan porsi, penyajian segar/hangat tepat waktu sebelum acara, kemasan food-grade, serta berita acara serah terima konsumsi.`
	case "TPL-006C":
		return `KONTEKS TEMPLATE (BELANJA MODAL / PERALATAN & MESIN):
Tekankan keaslian barang baru 100% (bukan rekondisi), pemenuhan PDN/TKDN, garansi resmi pabrikan/distributor, kelengkapan buku manual & kartu garansi, uji fungsi/commissioning, instalasi di lokasi, dan pencatatan BAST aset.`
	case "TPL-006D":
		return `KONTEKS TEMPLATE (PENGADAAN JASA LAINNYA / KONSTRUKSI):
Tekankan ruang lingkup pekerjaan, kualifikasi tenaga kerja & penerapan K3, jadwal pelaksanaan, pelaporan progres/dokumentasi, serta pemeriksaan hasil pekerjaan sebelum penandatanganan BAST.`
	case "TPL-006E":
		return `KONTEKS TEMPLATE (PENGADAAN KONSOLIDASI):
Tekankan keseragaman standar spesifikasi lintas unit kerja, efisiensi harga melalui penggabungan volume, serta jadwal distribusi dan serah terima di masing-masing lokasi satuan kerja.`
	case "TPL-006F":
		return `KONTEKS TEMPLATE (JASA PEMELIHARAAN / PERAWATAN):
Tekankan prosedur pemeriksaan awal, persetujuan penggantian suku cadang/material, SLA waktu respon & penyelesaian, uji fungsi, garansi hasil pekerjaan, dan kelengkapan laporan dokumentasi.`
	default:
		return `KONTEKS TEMPLATE (PENGADAAN BARANG / UMUM):
Tekankan kesesuaian spesifikasi teknis, kuantitas dan satuan, kondisi barang baru 100%, prioritas Produk Dalam Negeri (PDN/TKDN), ketepatan waktu pengiriman sampai tujuan, serta pemeriksaan fisik sebelum BAST.`
	}
}

// RefineText is kept as a package-level function for backward compatibility with existing routes.
// New code should use RefineTextHandler.Handle instead.
func RefineText(w http.ResponseWriter, r *http.Request) {
	setCORSHeaders(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}

	var req AIRefineTextRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	prompt := fmt.Sprintf(`Anda adalah auditor dan ahli hukum pengadaan barang/jasa pemerintah (Perpres 12/2021).
Pejabat Pengadaan (PP) sedang menulis bagian "%s" untuk dokumen pengadaan.

Teks draf/mentah dari PP: "%s"

Tugas Anda:
Perbaiki teks tersebut agar baku, profesional, dan bernada hukum/resmi yang pantas masuk ke dokumen pengadaan pemerintah Indonesia.
Pertahankan makna dan informasi aslinya, hanya perbaiki gaya bahasa, tata kalimat, dan keformalan.

Hasilkan JSON persis seperti ini:
{
  "refined_text": "Teks yang sudah disempurnakan"
}
Output HANYA JSON murni tanpa blok markdown.`, req.Context, req.RawText)

	// Use fallback with nil DB — will return error if no key provided inline
	aiResponse, err := callAIWithFallback(nil, req.AIProvider, req.AIKey, prompt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	cleaned := stripMarkdownJSON(aiResponse)

	var refined struct {
		RefinedText string `json:"refined_text"`
	}
	if jsonErr := json.Unmarshal([]byte(cleaned), &refined); jsonErr != nil {
		writeJSON(w, http.StatusOK, AIRefineTextResponse{
			Success:     true,
			RefinedText: aiResponse,
		})
		return
	}

	writeJSON(w, http.StatusOK, AIRefineTextResponse{
		Success:     true,
		RefinedText: refined.RefinedText,
	})
}

func stripMarkdownJSON(s string) string {
	if len(s) > 7 && s[:7] == "```json" {
		s = s[7:]
		if len(s) > 3 && s[len(s)-3:] == "```" {
			s = s[:len(s)-3]
		}
	} else if len(s) > 3 && s[:3] == "```" {
		s = s[3:]
		if len(s) > 3 && s[len(s)-3:] == "```" {
			s = s[:len(s)-3]
		}
	}
	return s
}
