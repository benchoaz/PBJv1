package handlers

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"pbj/internal/models"
	"gorm.io/gorm"
)

type ReportHandler struct {
	DB *gorm.DB
}

func NewReportHandler(db *gorm.DB) *ReportHandler {
	return &ReportHandler{DB: db}
}

type AbsorptionReportItem struct {
	MAK            string  `json:"mak"`
	Program        string  `json:"program"`
	Kegiatan       string  `json:"kegiatan"`
	SubKegiatan    string  `json:"sub_kegiatan"`
	TotalPagu      float64 `json:"total_pagu"`
	TotalRealisasi float64 `json:"total_realisasi"`
	TotalEfisiensi float64 `json:"total_efisiensi"`
	PackageCount   int     `json:"package_count"`
	Percentage     float64 `json:"percentage"`
}

type MethodBreakdownItem struct {
	Method         string  `json:"method"`
	PackageCount   int     `json:"package_count"`
	TotalPagu      float64 `json:"total_pagu"`
	TotalRealisasi float64 `json:"total_realisasi"`
}

type AbsorptionSummary struct {
	TotalCompletedPackages int                    `json:"total_completed_packages"`
	TotalPagu              float64                `json:"total_pagu"`
	TotalRealisasi         float64                `json:"total_realisasi"`
	TotalEfisiensi         float64                `json:"total_efisiensi"`
	OverallPercentage      float64                `json:"overall_percentage"`
	ActiveMethod           string                 `json:"active_method"`
	ByMethod               []MethodBreakdownItem  `json:"by_method"`
	Breakdown              []AbsorptionReportItem `json:"breakdown"`
}

func normalizeProcurementMethod(raw string) string {
	lower := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case strings.Contains(lower, "dikecualikan") || strings.Contains(lower, "pengecualian"):
		return "Dikecualikan"
	case strings.Contains(lower, "pengadaan langsung"):
		return "Pengadaan Langsung"
	case lower == "" || strings.Contains(lower, "e-purchasing") || strings.Contains(lower, "epurchasing") || strings.Contains(lower, "katalog"):
		return "E-Purchasing"
	default:
		return strings.TrimSpace(raw)
	}
}

// GET /api/reports/absorption
func (h *ReportHandler) GetAbsorptionReport(w http.ResponseWriter, r *http.Request) {
	userRole := r.Header.Get("X-User-Role")
	userSatker := r.Header.Get("X-User-Satker")
	methodFilter := strings.TrimSpace(r.URL.Query().Get("method"))

	// 1. Fetch finished projects
	var projects []models.Project
	query := h.DB.Where("status = ? OR status = ? OR status = ? OR status = ? OR status = ?", "Selesai", "Selesai (Arsip Lengkap)", "Selesai (Arsip Belum Lengkap)", "Selesai (Adendum)", "Verifikasi Adendum oleh PP")

	if tahun, _ := strconv.Atoi(r.URL.Query().Get("tahun")); tahun > 0 {
		query = query.Where("COALESCE(tahun_anggaran, EXTRACT(YEAR FROM created_at)::int) = ?", tahun)
	}
	if ppkNip := strings.TrimSpace(r.URL.Query().Get("ppk_nip")); ppkNip != "" {
		query = query.Where("ppk_nip = ?", ppkNip)
	}
	if ppNip := strings.TrimSpace(r.URL.Query().Get("pp_nip")); ppNip != "" {
		query = query.Where("pp_nip = ?", ppNip)
	}

	// Enforce Satker access constraints
	if userRole != "" && strings.ToLower(userRole) != "admin" {
		if userSatker == "" {
			writeJSON(w, http.StatusOK, AbsorptionSummary{Breakdown: []AbsorptionReportItem{}})
			return
		}
		satkers := strings.Split(userSatker, ",")
		query = query.Where("id_satker IN ?", satkers)
	}

	if err := query.Find(&projects).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Failed to retrieve projects: "+err.Error())
		return
	}

	// 2. Fetch BAHP documents for realization numbers
	var projectIDs []int64
	for _, p := range projects {
		projectIDs = append(projectIDs, p.ID)
	}

	var bahps []models.BahpDocument
	if len(projectIDs) > 0 {
		h.DB.Where("project_id IN ?", projectIDs).Find(&bahps)
	}

	bahpMap := make(map[int64]models.BahpDocument)
	for _, b := range bahps {
		bahpMap[b.ProjectID] = b
	}

	// 3. Process aggregation
	breakdownMap := make(map[string]*AbsorptionReportItem)
	methodMap := make(map[string]*MethodBreakdownItem)
	var totalPagu, totalRealisasi float64
	completedCount := 0

	for _, p := range projects {
		// Parse description JSON
		var descData struct {
			NamaAcara       string `json:"namaAcara"`
			PackageMetadata struct {
				Program     string `json:"program"`
				Kegiatan    string `json:"kegiatan"`
				SubKegiatan string `json:"sub_kegiatan"`
			} `json:"packageMetadata"`
			SelectedPack struct {
				Mak            string `json:"mak"`
				Method         string `json:"method"`
				NoSirup        string `json:"noSirup"`
				LinkedRekening string `json:"linkedRekening"`
			} `json:"selectedPack"`
			NegotiatedPrices map[string]float64 `json:"negotiatedPrices"`
			HpsPrices        map[string]float64 `json:"hpsPrices"`
			SurveyData       struct {
				Products []struct {
					Name  string  `json:"name"`
					Price float64 `json:"price"`
				} `json:"products"`
			} `json:"surveyData"`
			DpaRincian map[string][]struct {
				Nama   string  `json:"nama"`
				Name   string  `json:"name"`
				Qty    float64 `json:"qty"`
				Volume float64 `json:"volume"`
			} `json:"dpaRincian"`
			Items []struct {
				Name   string  `json:"name"`
				Qty    float64 `json:"qty"`
				Volume float64 `json:"volume"`
				Price  float64 `json:"price"`
			} `json:"items"`
			AgreedSnapshot *struct {
				AgreedTotal float64 `json:"agreedTotal"`
			} `json:"agreedSnapshot"`
		}

		if p.Description != "" {
			_ = json.Unmarshal([]byte(p.Description), &descData)
		}

		pkgMethod := normalizeProcurementMethod(descData.SelectedPack.Method)

		// Calculate realization from BAHP (NegotiatedPrice + ShippingCost)
		var realisasi float64
		if b, ok := bahpMap[p.ID]; ok {
			var items []models.BahpItem
			if b.ItemsJSON != "" && json.Unmarshal([]byte(b.ItemsJSON), &items) == nil && len(items) > 0 {
				for _, item := range items {
					realisasi += (item.NegotiatedPrice * item.QtyConfirmed) + item.ShippingCost
				}
			} else {
				realisasi = float64(b.NegotiatedPrice + b.ShippingCost)
			}
		} else if descData.AgreedSnapshot != nil && descData.AgreedSnapshot.AgreedTotal > 0 {
			realisasi = descData.AgreedSnapshot.AgreedTotal
		} else {
			// Fallback: hitung dari items atau surveyData.products + dpaRincian jika record BAHP terpisah belum ada
			if len(descData.Items) > 0 {
				for _, it := range descData.Items {
					qty := it.Qty
					if qty <= 0 {
						qty = it.Volume
					}
					if qty <= 0 {
						qty = 1
					}
					unitPrice := descData.NegotiatedPrices[it.Name]
					if unitPrice <= 0 {
						unitPrice = descData.HpsPrices[it.Name]
					}
					if unitPrice <= 0 {
						unitPrice = it.Price
					}
					realisasi += unitPrice * qty
				}
			} else if len(descData.SurveyData.Products) > 0 {
				var rincian []struct {
					Nama   string  `json:"nama"`
					Name   string  `json:"name"`
					Qty    float64 `json:"qty"`
					Volume float64 `json:"volume"`
				}
				for _, k := range []string{descData.SelectedPack.LinkedRekening, descData.SelectedPack.Mak, "nosirup_" + descData.SelectedPack.NoSirup} {
					if k != "" {
						if arr, ok := descData.DpaRincian[k]; ok && len(arr) > 0 {
							rincian = append(rincian, arr...)
							break
						}
					}
				}
				if len(rincian) == 0 {
					for _, arr := range descData.DpaRincian {
						rincian = append(rincian, arr...)
					}
				}
				for _, sp := range descData.SurveyData.Products {
					qty := 0.0
					target := strings.ToLower(sp.Name)
					for _, r := range rincian {
						rName := strings.ToLower(strings.TrimSpace(r.Nama))
						if rName == "" {
							rName = strings.ToLower(strings.TrimSpace(r.Name))
						}
						if rName != "" && (rName == target || strings.Contains(target, rName) || strings.Contains(rName, target)) {
							if r.Qty > 0 {
								qty = r.Qty
							} else if r.Volume > 0 {
								qty = r.Volume
							}
							break
						}
					}
					if qty <= 0 && len(rincian) == 0 {
						qty = 1
					}
					if qty <= 0 {
						continue
					}
					unitPrice := descData.NegotiatedPrices[sp.Name]
					if unitPrice <= 0 {
						unitPrice = descData.HpsPrices[sp.Name]
					}
					if unitPrice <= 0 {
						unitPrice = sp.Price
					}
					realisasi += unitPrice * qty
				}
			}
		}

		pagu := p.Budget
		if mEntry, ok := methodMap[pkgMethod]; ok {
			mEntry.PackageCount++
			mEntry.TotalPagu += pagu
			mEntry.TotalRealisasi += realisasi
		} else {
			methodMap[pkgMethod] = &MethodBreakdownItem{
				Method:         pkgMethod,
				PackageCount:   1,
				TotalPagu:      pagu,
				TotalRealisasi: realisasi,
			}
		}

		if methodFilter != "" && !strings.EqualFold(methodFilter, "Semua") && !strings.EqualFold(pkgMethod, methodFilter) {
			continue
		}

		completedCount++

		// Fallback defaults if not set in DPA JSON
		mak := descData.SelectedPack.Mak
		if mak == "" {
			mak = "5.1.02.01.01.0024" // default generic belanja barang/jasa
		}
		program := descData.PackageMetadata.Program
		if program == "" {
			program = "Program Penunjang Urusan Pemerintahan Daerah"
		}
		kegiatan := descData.PackageMetadata.Kegiatan
		if kegiatan == "" {
			kegiatan = "Penyediaan Jasa Penunjang Urusan Pemerintahan Daerah"
		}
		subKegiatan := descData.PackageMetadata.SubKegiatan
		if subKegiatan == "" {
			subKegiatan = "Penyediaan Makanan dan Minuman"
		}

		efisiensi := pagu - realisasi

		totalPagu += pagu
		totalRealisasi += realisasi

		// Group by Kegiatan + MAK key
		key := kegiatan + "||" + mak
		if item, ok := breakdownMap[key]; ok {
			item.TotalPagu += pagu
			item.TotalRealisasi += realisasi
			item.TotalEfisiensi += efisiensi
			item.PackageCount++
		} else {
			breakdownMap[key] = &AbsorptionReportItem{
				MAK:            mak,
				Program:        program,
				Kegiatan:       kegiatan,
				SubKegiatan:    subKegiatan,
				TotalPagu:      pagu,
				TotalRealisasi: realisasi,
				TotalEfisiensi: efisiensi,
				PackageCount:   1,
			}
		}
	}

	// 4. Convert map to slice and calculate percentages
	var breakdown []AbsorptionReportItem
	for _, item := range breakdownMap {
		if item.TotalPagu > 0 {
			item.Percentage = (item.TotalRealisasi / item.TotalPagu) * 100
		} else {
			item.Percentage = 0
		}
		breakdown = append(breakdown, *item)
	}

	var overallPercentage float64
	if totalPagu > 0 {
		overallPercentage = (totalRealisasi / totalPagu) * 100
	}

	byMethod := make([]MethodBreakdownItem, 0, len(methodMap))
	for _, m := range methodMap {
		byMethod = append(byMethod, *m)
	}

	summary := AbsorptionSummary{
		TotalCompletedPackages: completedCount,
		TotalPagu:              totalPagu,
		TotalRealisasi:         totalRealisasi,
		TotalEfisiensi:         totalPagu - totalRealisasi,
		OverallPercentage:      overallPercentage,
		ActiveMethod:           methodFilter,
		ByMethod:               byMethod,
		Breakdown:              breakdown,
	}

	writeJSON(w, http.StatusOK, summary)
}
