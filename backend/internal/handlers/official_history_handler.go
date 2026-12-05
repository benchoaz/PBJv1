package handlers

import (
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"pbj/internal/models"
	"gorm.io/gorm"
)

type OfficialHistoryHandler struct {
	DB *gorm.DB
}

func NewOfficialHistoryHandler(db *gorm.DB) *OfficialHistoryHandler {
	return &OfficialHistoryHandler{DB: db}
}

func (h *OfficialHistoryHandler) Options(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-User-Role, X-User-Satker, Authorization")
	w.WriteHeader(http.StatusOK)
}

func parseDateOrNow(dateStr string) time.Time {
	s := strings.TrimSpace(dateStr)
	if s != "" {
		if t, err := time.Parse("2006-01-02", s); err == nil {
			return t
		}
		if t, err := time.Parse(time.RFC3339, s); err == nil {
			return t
		}
	}
	return time.Now()
}

// GetHistory returns PPK/PP/KPA assignment & handover history filtered by satker, tahun, role.
// GET /api/official-history?satker_id=67081&tahun=2026&role=PPK
func (h *OfficialHistoryHandler) GetHistory(w http.ResponseWriter, r *http.Request) {
	satkerID := strings.TrimSpace(r.URL.Query().Get("satker_id"))
	tahun, _ := strconv.Atoi(r.URL.Query().Get("tahun"))
	role := strings.TrimSpace(r.URL.Query().Get("role"))

	q := h.DB.Model(&models.OfficialHistory{})
	if satkerID != "" {
		satkers := strings.Split(satkerID, ",")
		for i := range satkers {
			satkers[i] = strings.TrimSpace(satkers[i])
		}
		q = q.Where("satker_id IN ?", satkers)
	}
	if tahun > 0 {
		q = q.Where("tahun_anggaran = ?", tahun)
	}
	if role != "" {
		q = q.Where("UPPER(role) = UPPER(?)", role)
	}

	var list []models.OfficialHistory
	if err := q.Order("effective_from DESC, id DESC").Find(&list).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal memuat riwayat pejabat: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success": true,
		"history": list,
	})
}

// GetActiveOfficials resolves the active PPK & PP on a given date and fiscal year.
// GET /api/official-history/active?satker_id=67081&tahun=2026&date=2026-12-05
func (h *OfficialHistoryHandler) GetActiveOfficials(w http.ResponseWriter, r *http.Request) {
	satkerID := strings.TrimSpace(r.URL.Query().Get("satker_id"))
	tahun, _ := strconv.Atoi(r.URL.Query().Get("tahun"))
	if tahun == 0 {
		tahun = time.Now().Year()
	}
	targetDate := parseDateOrNow(r.URL.Query().Get("date"))

	var rows []models.OfficialHistory
	q := h.DB.Where("tahun_anggaran = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)",
		tahun, targetDate, targetDate)
	if satkerID != "" {
		q = q.Where("satker_id = ?", satkerID)
	}
	q.Order("effective_from DESC, id DESC").Find(&rows)

	activeByRole := map[string]*models.OfficialHistory{}
	for i := range rows {
		roleKey := strings.ToUpper(rows[i].Role)
		if _, exists := activeByRole[roleKey]; !exists {
			activeByRole[roleKey] = &rows[i]
		}
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success": true,
		"tahun":   tahun,
		"date":    targetDate.Format("2006-01-02"),
		"active":  activeByRole,
	})
}

type handoverRequest struct {
	SatkerID        string `json:"satker_id"`
	TahunAnggaran   int    `json:"tahun_anggaran"`
	Role            string `json:"role"`
	ReplacedUserID  *int64 `json:"replaced_user_id,omitempty"`
	ReplacedNama    string `json:"replaced_nama,omitempty"`
	NewUserID       *int64 `json:"new_user_id,omitempty"`
	Nama            string `json:"nama"`
	NIP             string `json:"nip"`
	Jabatan         string `json:"jabatan,omitempty"`
	Department      string `json:"department,omitempty"`
	PerangkatDaerah string `json:"perangkat_daerah,omitempty"`
	Password        string `json:"password,omitempty"`
	NomorSK         string `json:"nomor_sk,omitempty"`
	TanggalSK       string `json:"tanggal_sk,omitempty"`
	EffectiveFrom   string `json:"effective_from,omitempty"`
	Alasan          string `json:"alasan,omitempty"`
	CreatedBy       string `json:"created_by,omitempty"`
	CreateUser      bool   `json:"create_user,omitempty"`
}

// RecordHandover atomically closes the previous official's tenure and records the incoming official.
// POST /api/official-history/handover
func (h *OfficialHistoryHandler) RecordHandover(w http.ResponseWriter, r *http.Request) {
	var req handoverRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid request body")
		return
	}
	if strings.TrimSpace(req.SatkerID) == "" || strings.TrimSpace(req.Nama) == "" || strings.TrimSpace(req.Role) == "" {
		writeError(w, http.StatusBadRequest, "satker_id, role, dan nama wajib diisi")
		return
	}
	if req.TahunAnggaran == 0 {
		req.TahunAnggaran = time.Now().Year()
	}
	effDate := parseDateOrNow(req.EffectiveFrom)
	roleUpper := strings.ToUpper(strings.TrimSpace(req.Role))

	var createdEntry models.OfficialHistory
	var createdUser *models.User

	err := h.DB.Transaction(func(tx *gorm.DB) error {
		// 1. Deactivate replaced user if requested
		if req.ReplacedUserID != nil && *req.ReplacedUserID > 0 {
			reason := strings.TrimSpace(req.Alasan)
			if reason == "" {
				reason = "Pindah Tugas / Mutasi"
			}
			if err := tx.Model(&models.User{}).Where("id = ?", *req.ReplacedUserID).Updates(map[string]interface{}{
				"is_active":       false,
				"inactive_reason": reason,
			}).Error; err != nil {
				return err
			}
			if req.ReplacedNama == "" {
				var oldUser models.User
				if tx.First(&oldUser, *req.ReplacedUserID).Error == nil {
					req.ReplacedNama = oldUser.Name
				}
			}
		}

		// 2. Close any open OfficialHistory for this satker + tahun + role
		if err := tx.Model(&models.OfficialHistory{}).
			Where("satker_id = ? AND tahun_anggaran = ? AND UPPER(role) = ? AND effective_to IS NULL",
				req.SatkerID, req.TahunAnggaran, roleUpper).
			Update("effective_to", effDate).Error; err != nil {
			return err
		}

		// 3. Optionally create new User account
		userID := req.NewUserID
		if req.CreateUser && strings.TrimSpace(req.Password) != "" {
			u := models.User{
				Name:            strings.TrimSpace(req.Nama),
				NIP:             strings.TrimSpace(req.NIP),
				Role:            strings.TrimSpace(req.Role),
				Department:      strings.TrimSpace(req.Department),
				IdSatker:        strings.TrimSpace(req.SatkerID),
				PerangkatDaerah: strings.TrimSpace(req.PerangkatDaerah),
				Password:        strings.TrimSpace(req.Password),
				IsActive:        true,
			}
			if err := tx.Create(&u).Error; err != nil {
				return err
			}
			userID = &u.ID
			createdUser = &u
		}

		// 4. Insert append-only OfficialHistory record
		createdEntry = models.OfficialHistory{
			SatkerID:       strings.TrimSpace(req.SatkerID),
			TahunAnggaran:  req.TahunAnggaran,
			Role:           roleUpper,
			UserID:         userID,
			Nama:           strings.TrimSpace(req.Nama),
			NIP:            strings.TrimSpace(req.NIP),
			Jabatan:        strings.TrimSpace(req.Jabatan),
			NomorSK:        strings.TrimSpace(req.NomorSK),
			TanggalSK:      strings.TrimSpace(req.TanggalSK),
			EffectiveFrom:  effDate,
			ReplacedUserID: req.ReplacedUserID,
			ReplacedNama:   strings.TrimSpace(req.ReplacedNama),
			Alasan:         strings.TrimSpace(req.Alasan),
			CreatedBy:      strings.TrimSpace(req.CreatedBy),
		}
		return tx.Create(&createdEntry).Error
	})

	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan serah terima pejabat: "+err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, map[string]interface{}{
		"success": true,
		"history": createdEntry,
		"user":    createdUser,
	})
}

// GetFiscalYears returns available fiscal years for a satker along with their audit lock status.
// GET /api/fiscal-years?satker_id=67081
func (h *OfficialHistoryHandler) GetFiscalYears(w http.ResponseWriter, r *http.Request) {
	satkerID := strings.TrimSpace(r.URL.Query().Get("satker_id"))
	yearSet := map[int]bool{
		time.Now().Year():     true,
		time.Now().Year() + 1: true,
	}

	collectYears := func(table string) {
		var ys []int
		q := h.DB.Table(table).Distinct("tahun_anggaran").Where("tahun_anggaran > 2000")
		if satkerID != "" {
			if table == "projects" {
				q = q.Where("id_satker = ?", satkerID)
			} else {
				q = q.Where("satker_id = ?", satkerID)
			}
		}
		q.Pluck("tahun_anggaran", &ys)
		for _, y := range ys {
			if y > 2000 {
				yearSet[y] = true
			}
		}
	}

	collectYears("rak_documents")
	collectYears("dpa_accounts_saved")
	collectYears("projects")
	collectYears("official_histories")

	years := make([]int, 0, len(yearSet))
	for y := range yearSet {
		years = append(years, y)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(years)))

	statuses := loadFiscalYearStatuses(h.DB, satkerID)

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success":  true,
		"years":    years,
		"statuses": statuses,
	})
}

// SetFiscalYearStatus sets a fiscal year status (ACTIVE or AUDIT_LOCKED) for a satker.
// POST /api/fiscal-years/status
func (h *OfficialHistoryHandler) SetFiscalYearStatus(w http.ResponseWriter, r *http.Request) {
	userRole := strings.ToLower(strings.TrimSpace(r.Header.Get("X-User-Role")))
	if userRole != "" && userRole != "admin" && userRole != "kpa" && userRole != "ppk" {
		writeError(w, http.StatusForbidden, "Hanya Admin/KPA/PPK yang dapat mengubah status kunci tahun anggaran")
		return
	}

	var req struct {
		SatkerID string `json:"satker_id"`
		Tahun    int    `json:"tahun"`
		Status   string `json:"status"` // ACTIVE | AUDIT_LOCKED
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid request body")
		return
	}
	if req.Tahun <= 2000 {
		writeError(w, http.StatusBadRequest, "Tahun anggaran tidak valid")
		return
	}
	status := strings.ToUpper(strings.TrimSpace(req.Status))
	if status != "ACTIVE" && status != "AUDIT_LOCKED" {
		writeError(w, http.StatusBadRequest, "Status harus ACTIVE atau AUDIT_LOCKED")
		return
	}

	satker := strings.TrimSpace(req.SatkerID)
	if satker == "" {
		satker = "global"
	}
	statuses := loadFiscalYearStatuses(h.DB, satker)
	statuses[strconv.Itoa(req.Tahun)] = status

	rawBytes, _ := json.Marshal(statuses)
	key := "fiscal_year_status_" + satker
	var setting models.AppSetting
	if h.DB.Where("key = ?", key).First(&setting).Error == nil {
		setting.Value = string(rawBytes)
		h.DB.Save(&setting)
	} else {
		h.DB.Create(&models.AppSetting{Key: key, Value: string(rawBytes)})
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success":  true,
		"statuses": statuses,
	})
}

func loadFiscalYearStatuses(db *gorm.DB, satkerID string) map[string]string {
	statuses := map[string]string{}
	if db == nil {
		return statuses
	}
	satker := strings.TrimSpace(satkerID)
	if satker == "" {
		satker = "global"
	}
	var setting models.AppSetting
	if db.Where("key = ?", "fiscal_year_status_"+satker).First(&setting).Error == nil && setting.Value != "" {
		_ = json.Unmarshal([]byte(setting.Value), &statuses)
	}
	return statuses
}

func isFiscalYearLocked(db *gorm.DB, satkerID string, tahun int) bool {
	if db == nil || tahun <= 0 {
		return false
	}
	statuses := loadFiscalYearStatuses(db, satkerID)
	return strings.ToUpper(statuses[strconv.Itoa(tahun)]) == "AUDIT_LOCKED"
}
