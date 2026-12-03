package handlers

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

func getSurveyServiceURL() string {
	if u := strings.TrimRight(os.Getenv("SURVEY_SERVICE_URL"), "/"); u != "" {
		return u
	}
	return "http://127.0.0.1:3001"
}

// SirupPackage represents a parsed package from LKPP SIRUP
type SirupPackage struct {
	NoSirup         string `json:"noSirup"`
	PackName        string `json:"packName"`
	Pagu            int    `json:"pagu"`
	Method          string `json:"method"`
	SumberDana      string `json:"sumberDana"`
	Tahun           string `json:"tahun"`
	JadwalPemilihan string `json:"jadwalPemilihan"`
}

type SirupHandler struct {
	DB *gorm.DB
}

func NewSirupHandler(db *gorm.DB) *SirupHandler {
	return &SirupHandler{DB: db}
}

// fetchFromInaproc fetches RUP data directly from sirup.inaproc.id with browser-like headers
func fetchFromInaproc(satkerID, tahun string) ([]SirupPackage, error) {
	inaprocURL := fmt.Sprintf(
		"https://sirup.inaproc.id/sirup/datatablectr/dataruppenyediasatker?tahun=%s&idSatker=%s&sEcho=1&iColumns=7&iDisplayStart=0&iDisplayLength=2000",
		tahun, satkerID,
	)

	req, err := http.NewRequest(http.MethodGet, inaprocURL, nil)
	if err != nil {
		return nil, fmt.Errorf("gagal membuat request: %w", err)
	}
	// Set headers yang menyerupai browser asli agar tidak diblokir Cloudflare
	req.Header.Set("Accept", "application/json, text/javascript, */*; q=0.01")
	req.Header.Set("Accept-Language", "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.Header.Set("Referer", fmt.Sprintf("https://sirup.inaproc.id/sirup/home/filterSatker/%s", satkerID))
	req.Header.Set("Origin", "https://sirup.inaproc.id")
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36")

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request gagal: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status HTTP: %d", resp.StatusCode)
	}

	bodyBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("gagal baca response: %w", err)
	}

	var lkppResponse struct {
		AaData [][]string `json:"aaData"`
	}
	if err := json.Unmarshal(bodyBytes, &lkppResponse); err != nil {
		return nil, fmt.Errorf("response bukan JSON valid dari inaproc: %w", err)
	}
	if len(lkppResponse.AaData) == 0 {
		return nil, fmt.Errorf("aaData kosong dari inaproc")
	}

	var packages []SirupPackage
	for _, raw := range lkppResponse.AaData {
		if len(raw) < 5 {
			continue
		}
		var paguVal int
		fmt.Sscanf(raw[2], "%d", &paguVal)
		method := raw[3]
		if method == "" || method == "null" {
			method = "Pengadaan Langsung"
		}
		jadwal := ""
		if len(raw) >= 7 {
			jadwal = raw[6]
		}
		packages = append(packages, SirupPackage{
			NoSirup:         raw[0],
			PackName:        raw[1],
			Pagu:            paguVal,
			Method:          method,
			SumberDana:      raw[4],
			Tahun:           tahun,
			JadwalPemilihan: jadwal,
		})
	}
	return packages, nil
}

func isNumericSatkerID(id string) bool {
	if id == "" {
		return false
	}
	for i := 0; i < len(id); i++ {
		if id[i] < '0' || id[i] > '9' {
			return false
		}
	}
	return true
}

func firstSatkerID(raw string) string {
	for _, part := range strings.Split(raw, ",") {
		trimmed := strings.TrimSpace(part)
		if isNumericSatkerID(trimmed) {
			return trimmed
		}
	}
	return ""
}

// GetSirupPackages fetches live RUP data with 3-layer fallback:
//  1. Direct fetch to sirup.inaproc.id (fastest, browser-headers to bypass Cloudflare)
//  2. Puppeteer proxy via survey-service (fallback if inaproc blocks server IP)
//  3. Local database (final fallback)
func (h *SirupHandler) GetSirupPackages(w http.ResponseWriter, r *http.Request) {
	satkerID := strings.TrimSpace(r.PathValue("id"))
	if !isNumericSatkerID(satkerID) {
		http.Error(w, "ID Satker harus berupa angka yang valid dari SIRUP LKPP", http.StatusBadRequest)
		return
	}

	userSatker := r.Header.Get("X-User-Satker")
	userRole := r.Header.Get("X-User-Role")
	if userSatker != "" && !hasAccessToSatker(userRole, userSatker, satkerID) {
		http.Error(w, "Forbidden: Anda tidak memiliki akses ke data SIRUP satker ini", http.StatusForbidden)
		return
	}

	tahun := r.URL.Query().Get("tahun")
	if tahun == "" {
		tahun = strconv.Itoa(time.Now().Year())
	}

	packages := make([]SirupPackage, 0)
	var useFallback bool

	// ── Layer 1: Fetch langsung dari sirup.inaproc.id ─────────────────────────
	pkgs, err := fetchFromInaproc(satkerID, tahun)
	if err != nil {
		log.Printf("[SIRUP] inaproc.id gagal: %v — mencoba survey-service", err)
		useFallback = true
	} else {
		packages = pkgs
		log.Printf("[SIRUP] inaproc.id berhasil: %d paket untuk satker %s", len(packages), satkerID)
	}

	// ── Layer 2: Survey-service (Puppeteer) ───────────────────────────────────
	if useFallback {
		lkppURL := fmt.Sprintf("%s/api/survey/sirup/%s?tahun=%s", getSurveyServiceURL(), satkerID, tahun)
		req, err2 := http.NewRequest(http.MethodGet, lkppURL, nil)
		if err2 == nil {
			client := &http.Client{Timeout: 60 * time.Second}
			resp, err2 := client.Do(req)
			if err2 != nil || resp.StatusCode != http.StatusOK {
				if err2 != nil {
					log.Printf("[SIRUP] survey-service error: %v", err2)
				} else {
					log.Printf("[SIRUP] survey-service status: %d", resp.StatusCode)
				}
			} else {
				defer resp.Body.Close()
				bodyBytes, _ := io.ReadAll(resp.Body)
				var lkppResponse struct {
					AaData [][]string `json:"aaData"`
				}
				if jsonErr := json.Unmarshal(bodyBytes, &lkppResponse); jsonErr == nil && len(lkppResponse.AaData) > 0 {
					useFallback = false
					for _, raw := range lkppResponse.AaData {
						if len(raw) < 5 {
							continue
						}
						var paguVal int
						fmt.Sscanf(raw[2], "%d", &paguVal)
						method := raw[3]
						if method == "" || method == "null" {
							method = "Pengadaan Langsung"
						}
						jadwal := ""
						if len(raw) >= 7 {
							jadwal = raw[6]
						}
						packages = append(packages, SirupPackage{
							NoSirup:         raw[0],
							PackName:        raw[1],
							Pagu:            paguVal,
							Method:          method,
							SumberDana:      raw[4],
							Tahun:           tahun,
							JadwalPemilihan: jadwal,
						})
					}
					log.Printf("[SIRUP] survey-service berhasil: %d paket", len(packages))
				} else {
					log.Printf("[SIRUP] survey-service JSON error: %v", jsonErr)
				}
			}
		}
	}

	if useFallback {
		// Fetch from local database table procurement_packs
		var dbPackages []struct {
			NoSirup           string `gorm:"column:no_sirup"`
			PackName          string `gorm:"column:pack_name"`
			BudgetAllocation  int    `gorm:"column:budget_allocation"`
			ProcurementMethod string `gorm:"column:procurement_method"`
			BudgetSource      string `gorm:"column:budget_source"`
			Year              int    `gorm:"column:year"`
		}
		
		err := h.DB.Raw("SELECT no_sirup, pack_name, budget_allocation, procurement_method, budget_source, year FROM procurement_packs WHERE satker_id = ? AND year = ?", satkerID, tahun).Scan(&dbPackages).Error
		if err == nil {
			for _, dp := range dbPackages {
				packages = append(packages, SirupPackage{
					NoSirup:         dp.NoSirup,
					PackName:        dp.PackName,
					Pagu:            dp.BudgetAllocation,
					Method:          dp.ProcurementMethod,
					SumberDana:      dp.BudgetSource,
					Tahun:           strconv.Itoa(dp.Year),
					JadwalPemilihan: "",
				})
			}
		} else {
			// If fallback also fails, return original connection error
			http.Error(w, fmt.Sprintf("Gagal menghubungi server SIRUP LKPP. Err: %v", err), http.StatusBadGateway)
			return
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	if packages == nil {
		packages = make([]SirupPackage, 0)
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":  true,
		"satkerId": satkerID,
		"tahun":    tahun,
		"total":    len(packages),
		"packages": packages,
	})
}

// ImportSirupPackages allows frontend to upload and save RUP packages to the local database
func (h *SirupHandler) ImportSirupPackages(w http.ResponseWriter, r *http.Request) {
	satkerID := strings.TrimSpace(r.PathValue("id"))
	if !isNumericSatkerID(satkerID) {
		http.Error(w, "ID Satker harus berupa angka yang valid dari SIRUP LKPP", http.StatusBadRequest)
		return
	}

	userSatker := r.Header.Get("X-User-Satker")
	userRole := r.Header.Get("X-User-Role")
	if userSatker != "" && !hasAccessToSatker(userRole, userSatker, satkerID) {
		http.Error(w, "Forbidden: Anda tidak memiliki akses untuk mengimpor data satker ini", http.StatusForbidden)
		return
	}

	var body struct {
		AaData [][]string `json:"aaData"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "Format JSON tidak valid: "+err.Error(), http.StatusBadRequest)
		return
	}

	tahun := r.URL.Query().Get("tahun")
	if tahun == "" {
		tahun = strconv.Itoa(time.Now().Year())
	}
	tahunInt, _ := strconv.Atoi(tahun)
	if tahunInt == 0 {
		tahunInt = time.Now().Year()
	}

	tx := h.DB.Begin()
	// Clear old entries for this satker & year
	if err := tx.Exec("DELETE FROM procurement_packs WHERE satker_id = ? AND year = ?", satkerID, tahunInt).Error; err != nil {
		tx.Rollback()
		http.Error(w, "Gagal membersihkan data lama: "+err.Error(), http.StatusInternalServerError)
		return
	}

	for _, raw := range body.AaData {
		if len(raw) < 5 {
			continue
		}

		var paguVal int64
		fmt.Sscanf(raw[2], "%d", &paguVal)

		method := raw[3]
		if method == "" || method == "null" {
			method = "Pengadaan Langsung"
		}

		err := tx.Exec(
			`INSERT INTO procurement_packs (no_sirup, pack_name, budget_allocation, procurement_method, budget_source, year, satker_id, pack_status, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 'Live', NOW(), NOW())
			 ON CONFLICT (no_sirup) DO UPDATE SET
				pack_name = EXCLUDED.pack_name,
				budget_allocation = EXCLUDED.budget_allocation,
				procurement_method = EXCLUDED.procurement_method,
				budget_source = EXCLUDED.budget_source,
				pack_status = 'Live',
				updated_at = NOW()`,
			raw[0], raw[1], paguVal, method, raw[4], tahunInt, satkerID,
		).Error

		if err != nil {
			tx.Rollback()
			http.Error(w, "Gagal mengimpor paket "+raw[0]+": "+err.Error(), http.StatusInternalServerError)
			return
		}
	}

	if err := tx.Commit().Error; err != nil {
		http.Error(w, "Gagal menyimpan transaksi: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success": true,
		"message": fmt.Sprintf("Berhasil mengimpor %d paket", len(body.AaData)),
	})
}

// GetSirupPackageByID fetches a single package by its RUP ID from DB or LKPP detail page
func (h *SirupHandler) GetSirupPackageByID(w http.ResponseWriter, r *http.Request) {
	paketID := r.PathValue("id")
	if paketID == "" {
		http.Error(w, "ID RUP wajib diisi", http.StatusBadRequest)
		return
	}

	// 1. Coba cari di database lokal terlebih dahulu
	reqSatkerID := firstSatkerID(r.Header.Get("X-User-Satker"))
	var dbPackage struct {
		NoSirup           string `gorm:"column:no_sirup"`
		PackName          string `gorm:"column:pack_name"`
		BudgetAllocation  int    `gorm:"column:budget_allocation"`
		ProcurementMethod string `gorm:"column:procurement_method"`
		BudgetSource      string `gorm:"column:budget_source"`
		Year              int    `gorm:"column:year"`
		SatkerID          string `gorm:"column:satker_id"`
	}

	query := "SELECT no_sirup, pack_name, budget_allocation, procurement_method, budget_source, year, satker_id FROM procurement_packs WHERE no_sirup = ?"
	var err error
	if reqSatkerID != "" {
		err = h.DB.Raw(query+" AND satker_id = ?", paketID, reqSatkerID).Scan(&dbPackage).Error
	} else {
		err = h.DB.Raw(query, paketID).Scan(&dbPackage).Error
	}
	log.Printf("[GetSirupPackageByID] Cache check for %s: err=%v, no_sirup=%s", paketID, err, dbPackage.NoSirup)
	if err == nil && dbPackage.NoSirup != "" {
		// Ensure it also exists in sirup_package_saveds table
		var exists int64
		h.DB.Table("sirup_package_saveds").Where("no_sirup = ? AND tahun_anggaran = ?", dbPackage.NoSirup, dbPackage.Year).Count(&exists)
		log.Printf("[GetSirupPackageByID] Checking if %s exists in sirup_package_saveds: exists=%d", dbPackage.NoSirup, exists)
		if exists == 0 {
			sourceURL := fmt.Sprintf("https://sirup.inaproc.id/sirup/home/detailPaketPenyediaPublic2017?idPaket=%s", dbPackage.NoSirup)
			satkerID := dbPackage.SatkerID
			if satkerID == "" {
				satkerID = reqSatkerID
			}
			if satkerID == "" {
				satkerID = "67081" // Default Kecamatan Besuk
			}
			log.Printf("[GetSirupPackageByID] Syncing cached package %s to sirup_package_saveds for satker=%s", dbPackage.NoSirup, satkerID)
			dbResult := h.DB.Exec(
				`INSERT INTO sirup_package_saveds (satker_id, tahun_anggaran, no_sirup, nama_paket, pagu_sirup, sumber_dana, metode_pemilihan, jenis_pengadaan, mak, klpd, satker_nama, volume_pekerjaan, lokasi, uraian, spesifikasi, status_sirup, raw_json, source_url, scraped_at, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, '', '', '', '', '', '', '', '', 'Live', NULL, ?, NOW(), NOW(), NOW())
				 ON CONFLICT (no_sirup) DO NOTHING`,
				satkerID, dbPackage.Year, dbPackage.NoSirup, dbPackage.PackName, dbPackage.BudgetAllocation, dbPackage.BudgetSource, dbPackage.ProcurementMethod, sourceURL,
			)
			if dbResult.Error != nil {
				log.Printf("[GetSirupPackageByID] Error syncing cached package: %v", dbResult.Error)
			}
		}

		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Access-Control-Allow-Origin", "*")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success": true,
			"package": SirupPackage{
				NoSirup:         dbPackage.NoSirup,
				PackName:        dbPackage.PackName,
				Pagu:            dbPackage.BudgetAllocation,
				Method:          dbPackage.ProcurementMethod,
				SumberDana:      dbPackage.BudgetSource,
				Tahun:           strconv.Itoa(dbPackage.Year),
				JadwalPemilihan: "",
			},
		})
		return
	}

	// 2. Jika tidak ada di lokal, coba cari di inaproc langsung berdasarkan Satker
	satkerID := reqSatkerID
	if satkerID == "" {
		satkerID = "67081" // Default Kecamatan Besuk
	}
	tahunVal := time.Now().Year()

	log.Printf("[GetSirupPackageByID] Attempting fetchFromInaproc for satker %s to find package %s", satkerID, paketID)
	pkgs, err := fetchFromInaproc(satkerID, strconv.Itoa(tahunVal))
	var foundPackage *SirupPackage

	if err == nil {
		for _, p := range pkgs {
			if p.NoSirup == paketID {
				foundPackage = &p
				break
			}
		}
	} else {
		log.Printf("[GetSirupPackageByID] fetchFromInaproc error: %v", err)
	}

	// 3. Jika ketemu di inaproc, simpan ke database lokal
	if foundPackage != nil {
		sourceURL := fmt.Sprintf("https://sirup.inaproc.id/sirup/home/detailPaketPenyediaPublic2017?idPaket=%s", foundPackage.NoSirup)
		
		// Save to procurement_packs
		h.DB.Exec(
			`INSERT INTO procurement_packs (no_sirup, pack_name, budget_allocation, procurement_method, budget_source, year, satker_id, pack_status, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 'Live', NOW(), NOW())
			 ON CONFLICT (no_sirup) DO UPDATE SET
				pack_name = EXCLUDED.pack_name,
				budget_allocation = EXCLUDED.budget_allocation,
				procurement_method = EXCLUDED.procurement_method,
				budget_source = EXCLUDED.budget_source,
				pack_status = 'Live',
				updated_at = NOW()`,
			foundPackage.NoSirup, foundPackage.PackName, foundPackage.Pagu, foundPackage.Method, foundPackage.SumberDana, tahunVal, satkerID,
		)

		satkerNama := satkerMap[satkerID]
		// Save to sirup_package_saveds
		h.DB.Exec(
			`INSERT INTO sirup_package_saveds (satker_id, tahun_anggaran, no_sirup, nama_paket, pagu_sirup, sumber_dana, metode_pemilihan, jenis_pengadaan, mak, klpd, satker_nama, volume_pekerjaan, lokasi, uraian, spesifikasi, status_sirup, raw_json, source_url, scraped_at, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, '', '', '', ?, '', '', '', '', 'Live', NULL, ?, NOW(), NOW(), NOW())
			 ON CONFLICT (no_sirup) DO UPDATE SET
				nama_paket = EXCLUDED.nama_paket,
				pagu_sirup = EXCLUDED.pagu_sirup,
				sumber_dana = EXCLUDED.sumber_dana,
				metode_pemilihan = EXCLUDED.metode_pemilihan,
				status_sirup = 'Live',
				source_url = EXCLUDED.source_url,
				scraped_at = NOW(),
				updated_at = NOW()`,
			satkerID, tahunVal, foundPackage.NoSirup, foundPackage.PackName, foundPackage.Pagu, foundPackage.SumberDana, foundPackage.Method, satkerNama, sourceURL,
		)

		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Access-Control-Allow-Origin", "*")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success": true,
			"package": foundPackage,
		})
		return
	}

	// 4. Jika tetap tidak ada, hubungi survey-service proxy sebagai last resort
	lkppURL := fmt.Sprintf("%s/api/survey/sirup/package/%s", getSurveyServiceURL(), paketID)
	req, err := http.NewRequest(http.MethodGet, lkppURL, nil)
	if err != nil {
		http.Error(w, "Gagal membuat request ke LKPP proxy: "+err.Error(), http.StatusInternalServerError)
		return
	}

	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		msg := "Gagal menghubungi LKPP proxy atau data RUP tidak ditemukan"
		if err != nil {
			msg += ": " + err.Error()
		}
		http.Error(w, msg, http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	var scraped struct {
		NoSirup    string `json:"noSirup"`
		PackName   string `json:"packName"`
		Pagu       int    `json:"pagu"`
		Method     string `json:"method"`
		SumberDana string `json:"sumberDana"`
		Tahun      string `json:"tahun"`
		SatkerID   string `json:"satkerId"`
		Satker     string `json:"satker"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&scraped); err != nil {
		http.Error(w, "Gagal mengurai response RUP detail: "+err.Error(), http.StatusBadGateway)
		return
	}

	if scraped.Tahun != "" {
		t, _ := strconv.Atoi(scraped.Tahun)
		if t != 0 {
			tahunVal = t
		}
	}

	// Default satker id if empty
	if scraped.SatkerID != "" {
		satkerID = scraped.SatkerID
	}

	// Save to database procurement_packs table
	h.DB.Exec(
		`INSERT INTO procurement_packs (no_sirup, pack_name, budget_allocation, procurement_method, budget_source, year, satker_id, pack_status, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 'Live', NOW(), NOW())
		 ON CONFLICT (no_sirup) DO UPDATE SET
			pack_name = EXCLUDED.pack_name,
			budget_allocation = EXCLUDED.budget_allocation,
			procurement_method = EXCLUDED.procurement_method,
			budget_source = EXCLUDED.budget_source,
			pack_status = 'Live',
			updated_at = NOW()`,
		scraped.NoSirup, scraped.PackName, scraped.Pagu, scraped.Method, scraped.SumberDana, tahunVal, satkerID,
	)

	// Save to database sirup_package_saveds table to make it visible on the page
	sourceURL := fmt.Sprintf("https://sirup.inaproc.id/sirup/home/detailPaketPenyediaPublic2017?idPaket=%s", scraped.NoSirup)
	h.DB.Exec(
		`INSERT INTO sirup_package_saveds (satker_id, tahun_anggaran, no_sirup, nama_paket, pagu_sirup, sumber_dana, metode_pemilihan, jenis_pengadaan, mak, klpd, satker_nama, volume_pekerjaan, lokasi, uraian, spesifikasi, status_sirup, raw_json, source_url, scraped_at, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, '', '', '', ?, '', '', '', '', 'Live', NULL, ?, NOW(), NOW(), NOW())
		 ON CONFLICT (no_sirup) DO UPDATE SET
			nama_paket = EXCLUDED.nama_paket,
			pagu_sirup = EXCLUDED.pagu_sirup,
			sumber_dana = EXCLUDED.sumber_dana,
			metode_pemilihan = EXCLUDED.metode_pemilihan,
			satker_nama = EXCLUDED.satker_nama,
			status_sirup = 'Live',
			source_url = EXCLUDED.source_url,
			scraped_at = NOW(),
			updated_at = NOW()`,
		satkerID, tahunVal, scraped.NoSirup, scraped.PackName, scraped.Pagu, scraped.SumberDana, scraped.Method, scraped.Satker, sourceURL,
	)

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success": true,
		"package": SirupPackage{
			NoSirup:         scraped.NoSirup,
			PackName:        scraped.PackName,
			Pagu:            scraped.Pagu,
			Method:          scraped.Method,
			SumberDana:      scraped.SumberDana,
			Tahun:           scraped.Tahun,
			JadwalPemilihan: "",
		},
	})
}

// Options handles CORS preflight requests
func (h *SirupHandler) Options(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-User-Role, X-User-Satker")
	w.WriteHeader(http.StatusOK)
}

