package handlers

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"pbj/internal/models"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm"
)

// DSSDistanceHandler evaluates vendor suitability based on geographic distance,
// item time-sensitivity, and logistics risk without relying on LLM guesswork.
type DSSDistanceHandler struct {
	db *gorm.DB
}

func NewDSSDistanceHandler(db *gorm.DB) *DSSDistanceHandler {
	return &DSSDistanceHandler{db: db}
}

func (h *DSSDistanceHandler) Options(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
	w.WriteHeader(http.StatusOK)
}

type geoPoint struct {
	Label    string
	Province string
	Lat      float64
	Lng      float64
}

type dssVendorInput struct {
	VendorName  string  `json:"vendor_name"`
	VendorLink  string  `json:"vendor_link"`
	PostalCode  string  `json:"postal_code"`
	Province    string  `json:"province"`
	Subdistrict string  `json:"subdistrict"`
	VendorType  string  `json:"vendor_type"`
	Price       float64 `json:"price"`
}

type dssEvalRequest struct {
	TargetLocation string           `json:"target_location"`
	ItemName       string           `json:"item_name"`
	Vendors        []dssVendorInput `json:"vendors"`
}

type dssVendorResult struct {
	VendorName      string  `json:"vendor_name"`
	Status          string  `json:"status"` // SANGAT_DIREKOMENDASIKAN | DIREKOMENDASIKAN | PERLU_JUSTIFIKASI_EKSTRA | RISIKO_TINGGI | DATA_LOKASI_BELUM_LENGKAP
	PostalCode      string  `json:"postal_code,omitempty"`
	VendorRegion    string  `json:"vendor_region"`
	TargetRegion    string  `json:"target_region"`
	VendorType      string  `json:"vendor_type,omitempty"`
	DistanceKm      float64 `json:"distance_km"`
	EstimatedRoadKm float64 `json:"estimated_road_km"`
	IsNearest       bool    `json:"is_nearest"`
	IsSameDistrict  bool    `json:"is_same_district"`
	NearestVendor   string  `json:"nearest_vendor,omitempty"`
	NearestRoadKm   float64 `json:"nearest_road_km,omitempty"`
	IsTimeSensitive bool    `json:"is_time_sensitive"`
	Title           string  `json:"title"`
	Summary         string  `json:"summary"`
	Recommendation  string  `json:"recommendation"`
}

// Exact postal codes for Kabupaten Probolinggo (all 24 Kecamatan, verified)
var exactPostalGeo = map[string]geoPoint{
	"67251": {"Kec. Sumberasih, Kab. Probolinggo", "JAWA TIMUR", -7.7685, 113.1536},
	"67252": {"Kec. Tongas, Kab. Probolinggo", "JAWA TIMUR", -7.7347, 113.1128},
	"67253": {"Kec. Wonomerto, Kab. Probolinggo", "JAWA TIMUR", -7.8134, 113.1492},
	"67254": {"Kec. Sukapura, Kab. Probolinggo", "JAWA TIMUR", -7.8825, 113.0581},
	"67255": {"Kec. Lumbang, Kab. Probolinggo", "JAWA TIMUR", -7.8403, 113.0631},
	"67261": {"Kec. Bantaran, Kab. Probolinggo", "JAWA TIMUR", -7.8481, 113.1869},
	"67262": {"Kec. Kuripan, Kab. Probolinggo", "JAWA TIMUR", -7.8872, 113.1367},
	"67263": {"Kec. Sumber, Kab. Probolinggo", "JAWA TIMUR", -7.9347, 113.0589},
	"67271": {"Kec. Dringu, Kab. Probolinggo", "JAWA TIMUR", -7.7717, 113.2572},
	"67272": {"Kec. Gending, Kab. Probolinggo", "JAWA TIMUR", -7.7819, 113.3114},
	"67273": {"Kec. Leces, Kab. Probolinggo", "JAWA TIMUR", -7.8439, 113.2308},
	"67274": {"Kec. Tegalsiwalan, Kab. Probolinggo", "JAWA TIMUR", -7.8714, 113.2664},
	"67275": {"Kec. Banyuanyar, Kab. Probolinggo", "JAWA TIMUR", -7.8342, 113.3106},
	"67276": {"Kec. Maron, Kab. Probolinggo", "JAWA TIMUR", -7.8328, 113.3564},
	"67281": {"Kec. Pajarakan, Kab. Probolinggo", "JAWA TIMUR", -7.7722, 113.3686},
	"67282": {"Kec. Kraksaan, Kab. Probolinggo", "JAWA TIMUR", -7.7625, 113.4150},
	"67283": {"Kec. Besuk, Kab. Probolinggo", "JAWA TIMUR", -7.7683, 113.4831},
	"67284": {"Kec. Krejengan, Kab. Probolinggo", "JAWA TIMUR", -7.7950, 113.4280},
	"67285": {"Kec. Gading, Kab. Probolinggo", "JAWA TIMUR", -7.8264, 113.4375},
	"67287": {"Kec. Tiris, Kab. Probolinggo", "JAWA TIMUR", -7.9175, 113.3964},
	"67288": {"Kec. Krucil, Kab. Probolinggo", "JAWA TIMUR", -7.8936, 113.4975},
	"67290": {"Kec. Pakuniran, Kab. Probolinggo", "JAWA TIMUR", -7.8228, 113.5267},
	"67291": {"Kec. Paiton, Kab. Probolinggo", "JAWA TIMUR", -7.7219, 113.5269},
	"67292": {"Kec. Gading, Kab. Probolinggo", "JAWA TIMUR", -7.8264, 113.4375},
	"67293": {"Kec. Kotaanyar, Kab. Probolinggo", "JAWA TIMUR", -7.7686, 113.5419},
}

// 3-digit postal prefix mapping for East Java & major Indonesian cities
var prefix3Geo = map[string]geoPoint{
	"672": {"Probolinggo", "JAWA TIMUR", -7.7543, 113.2159},
	"671": {"Pasuruan", "JAWA TIMUR", -7.6453, 112.9075},
	"673": {"Lumajang", "JAWA TIMUR", -8.1335, 113.2248},
	"681": {"Jember", "JAWA TIMUR", -8.1845, 113.6681},
	"682": {"Bondowoso", "JAWA TIMUR", -7.9135, 113.8214},
	"683": {"Situbondo", "JAWA TIMUR", -7.7063, 114.0095},
	"684": {"Banyuwangi", "JAWA TIMUR", -8.2192, 114.3691},
	"601": {"Surabaya", "JAWA TIMUR", -7.2575, 112.7521},
	"602": {"Surabaya", "JAWA TIMUR", -7.2575, 112.7521},
	"612": {"Sidoarjo", "JAWA TIMUR", -7.4478, 112.7183},
	"611": {"Gresik", "JAWA TIMUR", -7.1566, 112.6555},
	"613": {"Mojokerto", "JAWA TIMUR", -7.4705, 112.4401},
	"614": {"Jombang", "JAWA TIMUR", -7.5460, 112.2331},
	"651": {"Malang", "JAWA TIMUR", -7.9666, 112.6326},
	"652": {"Malang / Batu", "JAWA TIMUR", -7.8712, 112.5283},
	"641": {"Kediri", "JAWA TIMUR", -7.8480, 112.0178},
	"661": {"Blitar", "JAWA TIMUR", -8.0955, 112.1609},
	"662": {"Tulungagung", "JAWA TIMUR", -8.0657, 111.9025},
	"631": {"Madiun", "JAWA TIMUR", -7.6298, 111.5239},
	"621": {"Bojonegoro", "JAWA TIMUR", -7.1502, 111.8817},
	"623": {"Tuban", "JAWA TIMUR", -6.8976, 112.0649},
	"622": {"Lamongan", "JAWA TIMUR", -7.1167, 112.4167},
	"691": {"Bangkalan", "JAWA TIMUR", -7.0455, 112.7351},
	"692": {"Sampang", "JAWA TIMUR", -7.1872, 113.2394},
	"693": {"Pamekasan", "JAWA TIMUR", -7.1568, 113.4746},
	"694": {"Sumenep", "JAWA TIMUR", -7.0083, 113.8575},
}

// 2-digit postal prefix fallback across Indonesia
var prefix2Geo = map[string]geoPoint{
	"10": {"Jakarta Pusat", "DKI JAKARTA", -6.1862, 106.8341},
	"11": {"Jakarta Barat", "DKI JAKARTA", -6.1683, 106.7588},
	"12": {"Jakarta Selatan", "DKI JAKARTA", -6.2615, 106.8106},
	"13": {"Jakarta Timur", "DKI JAKARTA", -6.2250, 106.9004},
	"14": {"Jakarta Utara", "DKI JAKARTA", -6.1384, 106.8639},
	"15": {"Tangerang", "BANTEN", -6.1783, 106.6319},
	"16": {"Bogor / Depok", "JAWA BARAT", -6.5971, 106.8060},
	"17": {"Bekasi", "JAWA BARAT", -6.2383, 106.9756},
	"40": {"Bandung", "JAWA BARAT", -6.9175, 107.6191},
	"45": {"Cirebon", "JAWA BARAT", -6.7320, 108.5523},
	"50": {"Semarang", "JAWA TENGAH", -6.9667, 110.4167},
	"55": {"Yogyakarta", "DI YOGYAKARTA", -7.7956, 110.3695},
	"57": {"Surakarta / Solo", "JAWA TENGAH", -7.5755, 110.8243},
	"80": {"Denpasar / Bali", "BALI", -8.6705, 115.2126},
	"83": {"Mataram / Lombok", "NUSA TENGGARA BARAT", -8.5833, 116.1167},
	"20": {"Medan", "SUMATERA UTARA", 3.5952, 98.6722},
	"25": {"Padang", "SUMATERA BARAT", -0.9471, 100.4172},
	"28": {"Pekanbaru", "RIAU", 0.5071, 101.4478},
	"30": {"Palembang", "SUMATERA SELATAN", -2.9761, 104.7754},
	"35": {"Bandar Lampung", "LAMPUNG", -5.3971, 105.2668},
	"70": {"Banjarmasin", "KALIMANTAN SELATAN", -3.3194, 114.5908},
	"75": {"Samarinda / Balikpapan", "KALIMANTAN TIMUR", -0.5022, 117.1536},
	"78": {"Pontianak", "KALIMANTAN BARAT", -0.0263, 109.3425},
	"90": {"Makassar", "SULAWESI SELATAN", -5.1477, 119.4327},
	"95": {"Manado", "SULAWESI UTARA", 1.4748, 124.8421},
}

var keywordGeo = map[string]geoPoint{
	"besuk":        {"Kec. Besuk, Kab. Probolinggo", "JAWA TIMUR", -7.7683, 113.4831},
	"kraksaan":     {"Kec. Kraksaan, Kab. Probolinggo", "JAWA TIMUR", -7.7625, 113.4150},
	"krejengan":    {"Kec. Krejengan, Kab. Probolinggo", "JAWA TIMUR", -7.7950, 113.4280},
	"paiton":       {"Kec. Paiton, Kab. Probolinggo", "JAWA TIMUR", -7.7219, 113.5269},
	"maron":        {"Kec. Maron, Kab. Probolinggo", "JAWA TIMUR", -7.8328, 113.3564},
	"leces":        {"Kec. Leces, Kab. Probolinggo", "JAWA TIMUR", -7.8439, 113.2308},
	"dringu":       {"Kec. Dringu, Kab. Probolinggo", "JAWA TIMUR", -7.7717, 113.2572},
	"gending":      {"Kec. Gending, Kab. Probolinggo", "JAWA TIMUR", -7.7819, 113.3114},
	"pajarakan":    {"Kec. Pajarakan, Kab. Probolinggo", "JAWA TIMUR", -7.7722, 113.3686},
	"tongas":       {"Kec. Tongas, Kab. Probolinggo", "JAWA TIMUR", -7.7347, 113.1128},
	"pakuniran":    {"Kec. Pakuniran, Kab. Probolinggo", "JAWA TIMUR", -7.8228, 113.5267},
	"kotaanyar":    {"Kec. Kotaanyar, Kab. Probolinggo", "JAWA TIMUR", -7.7686, 113.5419},
	"gading":       {"Kec. Gading, Kab. Probolinggo", "JAWA TIMUR", -7.8264, 113.4375},
	"tiris":        {"Kec. Tiris, Kab. Probolinggo", "JAWA TIMUR", -7.9175, 113.3964},
	"krucil":       {"Kec. Krucil, Kab. Probolinggo", "JAWA TIMUR", -7.8936, 113.4975},
	"bantaran":     {"Kec. Bantaran, Kab. Probolinggo", "JAWA TIMUR", -7.8481, 113.1869},
	"banyuanyar":   {"Kec. Banyuanyar, Kab. Probolinggo", "JAWA TIMUR", -7.8342, 113.3106},
	"wonomerto":    {"Kec. Wonomerto, Kab. Probolinggo", "JAWA TIMUR", -7.8134, 113.1492},
	"sumberasih":   {"Kec. Sumberasih, Kab. Probolinggo", "JAWA TIMUR", -7.7685, 113.1536},
	"sukapura":     {"Kec. Sukapura, Kab. Probolinggo", "JAWA TIMUR", -7.8825, 113.0581},
	"kuripan":      {"Kec. Kuripan, Kab. Probolinggo", "JAWA TIMUR", -7.8872, 113.1367},
	"tegalsiwalan": {"Kec. Tegalsiwalan, Kab. Probolinggo", "JAWA TIMUR", -7.8714, 113.2664},
	"lumbang":      {"Kec. Lumbang, Kab. Probolinggo", "JAWA TIMUR", -7.8403, 113.0631},
	"probolinggo":  {"Kab. Probolinggo", "JAWA TIMUR", -7.7625, 113.4150},
	"lumajang":     {"Kab. Lumajang", "JAWA TIMUR", -8.1335, 113.2248},
	"pasuruan":     {"Pasuruan", "JAWA TIMUR", -7.6453, 112.9075},
	"situbondo":    {"Kab. Situbondo", "JAWA TIMUR", -7.7063, 114.0095},
	"jember":       {"Kab. Jember", "JAWA TIMUR", -8.1845, 113.6681},
	"bondowoso":    {"Kab. Bondowoso", "JAWA TIMUR", -7.9135, 113.8214},
	"surabaya":     {"Kota Surabaya", "JAWA TIMUR", -7.2575, 112.7521},
	"sidoarjo":     {"Kab. Sidoarjo", "JAWA TIMUR", -7.4478, 112.7183},
	"malang":       {"Malang", "JAWA TIMUR", -7.9666, 112.6326},
	"jakarta":      {"DKI Jakarta", "DKI JAKARTA", -6.2088, 106.8456},
	"bandung":      {"Kota Bandung", "JAWA BARAT", -6.9175, 107.6191},
	"semarang":     {"Kota Semarang", "JAWA TENGAH", -6.9667, 110.4167},
	"yogyakarta":   {"DI Yogyakarta", "DI YOGYAKARTA", -7.7956, 110.3695},
}

func resolveGeo(postalCode, subdistrict, province string) (geoPoint, bool) {
	pc := strings.TrimSpace(postalCode)
	if len(pc) >= 5 {
		pc5 := pc[:5]
		if pt, ok := exactPostalGeo[pc5]; ok {
			return pt, true
		}
		if pt, ok := prefix3Geo[pc5[:3]]; ok {
			return pt, true
		}
		if pt, ok := prefix2Geo[pc5[:2]]; ok {
			return pt, true
		}
	}

	combined := strings.ToLower(strings.TrimSpace(subdistrict + " " + province))
	for k, pt := range keywordGeo {
		if strings.Contains(combined, k) {
			return pt, true
		}
	}
	return geoPoint{}, false
}

func haversineKm(lat1, lon1, lat2, lon2 float64) float64 {
	const earthRadiusKm = 6371.0
	dLat := (lat2 - lat1) * math.Pi / 180.0
	dLon := (lon2 - lon1) * math.Pi / 180.0
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180.0)*math.Cos(lat2*math.Pi/180.0)*
			math.Sin(dLon/2)*math.Sin(dLon/2)
	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
	return earthRadiusKm * c
}

func isTimeSensitiveItem(itemName string) bool {
	lower := strings.ToLower(itemName)
	keywords := []string{
		"ready mix", "readymix", "hotmix", "aspal", "beton", "cor ",
		"nasi kotak", "nasi box", "snack", "kue", "catering", "makan", "minum",
		"segar", "sayur", "buah", "daging", "ikan", "susu", "roti", "es ",
	}
	for _, kw := range keywords {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

var (
	reNonSlug   = regexp.MustCompile(`[^a-z0-9]+`)
	rePostalSSR = regexp.MustCompile(`(?i)Kode\s*Pos(?:<[^>]*>|<!--[^>]*-->|\s|:)*(\d{5})`)
	reProvSSR   = regexp.MustCompile(`(?i)Provinsi(?:<[^>]*>|<!--[^>]*-->|\s|:)*([A-Z][A-Z\s]{2,35})<`)
	reTypeSSR   = regexp.MustCompile(`(?i)Tipe\s*Penyedia(?:<[^>]*>|<!--[^>]*-->|\s|:)*([A-Z0-9\-\s]{2,20})<`)
)

func deriveVendorSlug(vendorName, vendorLink string) string {
	if vendorLink != "" && strings.Contains(vendorLink, "katalog.inaproc.id/") {
		if u, err := url.Parse(vendorLink); err == nil {
			parts := strings.Split(strings.Trim(u.Path, "/"), "/")
			if len(parts) > 0 && parts[0] != "search" && parts[0] != "produk" && parts[0] != "product" {
				return strings.ToLower(parts[0])
			}
		}
	}
	slug := strings.ToLower(strings.TrimSpace(vendorName))
	slug = reNonSlug.ReplaceAllString(slug, "-")
	return strings.Trim(slug, "-")
}

func fetchVendorPostalFromInaproc(vendorName, vendorLink string) (postalCode, province, vendorType string) {
	slug := deriveVendorSlug(vendorName, vendorLink)
	if slug == "" {
		return "", "", ""
	}
	client := &http.Client{Timeout: 4 * time.Second}
	req, err := http.NewRequest(http.MethodGet, "https://katalog.inaproc.id/"+slug, nil)
	if err != nil {
		return "", "", ""
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
	resp, err := client.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		if resp != nil {
			resp.Body.Close()
		}
		return "", "", ""
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return "", "", ""
	}
	html := string(body)
	if m := rePostalSSR.FindStringSubmatch(html); len(m) > 1 {
		postalCode = strings.TrimSpace(m[1])
	}
	if m := reProvSSR.FindStringSubmatch(html); len(m) > 1 {
		province = strings.TrimSpace(m[1])
	}
	if m := reTypeSSR.FindStringSubmatch(html); len(m) > 1 {
		vendorType = strings.TrimSpace(m[1])
	}
	return postalCode, province, vendorType
}

func (h *DSSDistanceHandler) Evaluate(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	var req dssEvalRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	targetPt, ok := resolveGeo("", req.TargetLocation, "")
	if !ok {
		targetPt = geoPoint{Label: "Kab. Probolinggo", Province: "JAWA TIMUR", Lat: -7.7625, Lng: 113.4150}
	}

	timeSensitive := isTimeSensitiveItem(req.ItemName)

	// Load existing DB mappings for quick lookup
	dbLocations := map[string]models.VendorLocation{}
	if h.db != nil {
		var rows []models.VendorLocation
		if err := h.db.Find(&rows).Error; err == nil {
			for _, row := range rows {
				dbLocations[strings.ToLower(strings.TrimSpace(row.VendorName))] = row
			}
		}
	}

	type resolvedEntry struct {
		input      dssVendorInput
		pt         geoPoint
		hasGeo     bool
		distanceKm float64
	}

	entries := make([]resolvedEntry, 0, len(req.Vendors))
	minDist := math.MaxFloat64
	nearestVendorName := ""
	resolvedCount := 0

	for _, v := range req.Vendors {
		pc := strings.TrimSpace(v.PostalCode)
		prov := strings.TrimSpace(v.Province)
		sub := strings.TrimSpace(v.Subdistrict)
		vType := strings.TrimSpace(v.VendorType)

		if existing, found := dbLocations[strings.ToLower(strings.TrimSpace(v.VendorName))]; found {
			if pc == "" {
				pc = existing.PostalCode
			}
			if prov == "" {
				prov = existing.Province
			}
			if sub == "" {
				sub = existing.Subdistrict
			}
			if vType == "" {
				vType = existing.VendorType
			}
		}

		// Auto-fetch Kode Pos directly from katalog.inaproc.id SSR page if missing
		if pc == "" && v.VendorName != "" {
			if fetchedPC, fetchedProv, fetchedType := fetchVendorPostalFromInaproc(v.VendorName, v.VendorLink); fetchedPC != "" {
				pc = fetchedPC
				if prov == "" {
					prov = fetchedProv
				}
				if vType == "" {
					vType = fetchedType
				}
			}
		}

		pt, hasGeo := resolveGeo(pc, sub, prov)
		dist := 0.0
		if hasGeo {
			dist = math.Round(haversineKm(targetPt.Lat, targetPt.Lng, pt.Lat, pt.Lng)*10) / 10
			if dist < minDist {
				minDist = dist
				nearestVendorName = v.VendorName
			}
			resolvedCount++

			// Persist newly discovered postal code / region asynchronously to vendor_locations
			if h.db != nil && v.VendorName != "" && (pc != "" || sub != "") {
				if _, exists := dbLocations[strings.ToLower(strings.TrimSpace(v.VendorName))]; !exists {
					loc := models.VendorLocation{
						VendorName:  v.VendorName,
						Subdistrict: pt.Label,
						PostalCode:  pc,
						Province:    pt.Province,
						VendorType:  vType,
						Lat:         pt.Lat,
						Lng:         pt.Lng,
					}
					_ = h.db.Create(&loc).Error
				}
			}
		}

		v.PostalCode = pc
		v.Province = prov
		v.Subdistrict = sub
		v.VendorType = vType
		entries = append(entries, resolvedEntry{input: v, pt: pt, hasGeo: hasGeo, distanceKm: dist})
	}

	results := make([]dssVendorResult, 0, len(entries))
	for _, e := range entries {
		if !e.hasGeo {
			results = append(results, dssVendorResult{
				VendorName:      e.input.VendorName,
				Status:          "DATA_LOKASI_BELUM_LENGKAP",
				PostalCode:      e.input.PostalCode,
				VendorRegion:    "Lokasi belum terdeteksi",
				TargetRegion:    targetPt.Label,
				VendorType:      e.input.VendorType,
				IsTimeSensitive: timeSensitive,
				Title:           "Lokasi Penyedia Belum Terpetakan",
				Summary:         "Kode pos/wilayah penyedia belum ditemukan di profil e-Katalog.",
				Recommendation:  "Periksa alamat toko di katalog.inaproc.id sebelum menetapkan penyedia.",
			})
			continue
		}

		roadKm := math.Round(e.distanceKm*1.25*10) / 10
		nearestRoadKm := math.Round(minDist*1.25*10) / 10
		isNearest := resolvedCount > 1 && e.distanceKm <= minDist+2.0
		sameDistrict := e.pt.Label == targetPt.Label || e.distanceKm <= 2.0
		hasCloserOption := resolvedCount > 1 && nearestVendorName != "" &&
			!strings.EqualFold(strings.TrimSpace(nearestVendorName), strings.TrimSpace(e.input.VendorName)) &&
			(e.distanceKm-minDist) >= 3.0

		umkkNote := ""
		if strings.Contains(strings.ToUpper(e.input.VendorType), "UMKK") {
			umkkNote = " (UMKK Lokal)"
		}

		var status, title, summary, rec string
		switch {
		case e.distanceKm > 120 || (timeSensitive && e.distanceKm > 35):
			status = "RISIKO_TINGGI"
			title = fmt.Sprintf("Risiko Logistik Tinggi (±%.0f km)", roadKm)
			if timeSensitive {
				summary = fmt.Sprintf("Lokasi penyedia di %s (±%.0f km dari %s) berisiko tinggi terhadap ketepatan waktu serah terima dan terjaganya mutu/kesegaran barang.", e.pt.Label, roadKm, targetPt.Label)
				rec = "Disarankan memprioritaskan penyedia lokal terdekat guna menjamin pemenuhan mutu; apabila tetap dipilih, wajibkan jaminan ketepatan waktu, kesegaran barang, serta kejelasan ongkos kirim dalam surat pesanan dan tuangkan pertimbangannya pada DPP/BAHP."
			} else {
				summary = fmt.Sprintf("Lokasi penyedia di %s (±%.0f km dari %s) berpotensi meningkatkan total biaya pengiriman dan memperlambat layanan purna jual/garansi.", e.pt.Label, roadKm, targetPt.Label)
				rec = "Evaluasi total biaya sampai tujuan (harga + ongkos kirim) dibandingkan penyedia terdekat sesuai prinsip efisiensi pengadaan, serta cantumkan pertimbangan objektifnya pada BAHP."
			}
		case sameDistrict:
			status = "SANGAT_DIREKOMENDASIKAN"
			if timeSensitive {
				title = "Prioritas Utama • 1 Kecamatan (Ideal untuk Mamin/Cepat Rusak)"
				summary = fmt.Sprintf("Penyedia%s berdomisili dalam satu kecamatan dengan lokasi tujuan (%s), sehingga mendukung ketepatan waktu serah terima, penjagaan mutu barang, serta efisiensi biaya distribusi.", umkkNote, e.pt.Label)
			} else {
				title = "Sangat Direkomendasikan • 1 Kecamatan"
				summary = fmt.Sprintf("Penyedia%s berdomisili dalam satu kecamatan dengan lokasi tujuan (%s), sehingga mendukung efisiensi ongkos kirim, percepatan pengiriman, dan kemudahan layanan purna jual.", umkkNote, e.pt.Label)
			}
			rec = "Memenuhi aspek efisiensi lokasi/logistik; tetap pastikan pemenuhan spesifikasi teknis, prioritas PDN/TKDN, serta kewajaran total harga terhadap HPS."
		case e.distanceKm > 35 || (resolvedCount > 1 && e.distanceKm-minDist > 30):
			status = "PERLU_JUSTIFIKASI_EKSTRA"
			title = fmt.Sprintf("Perlu Justifikasi Teknis (±%.0f km)", roadKm)
			if hasCloserOption {
				summary = fmt.Sprintf("Penyedia berlokasi di %s (±%.0f km), sementara tersedia alternatif penyedia pembanding yang lebih dekat (%s, ±%.0f km).", e.pt.Label, roadKm, nearestVendorName, nearestRoadKm)
			} else {
				summary = fmt.Sprintf("Penyedia berlokasi di luar radius distribusi dekat (%s, ±%.0f km dari %s).", e.pt.Label, roadKm, targetPt.Label)
			}
			rec = "Apabila tetap dipilih, PPK/PP disarankan mencantumkan justifikasi objektif pada DPP/BAHP (misalnya: pemenuhan TKDN/PDN, ketersediaan stok, spesifikasi teknis khusus, atau total biaya termasuk ongkos kirim tetap lebih efisien)."
		default:
			status = "DIREKOMENDASIKAN"
			title = fmt.Sprintf("Direkomendasikan • Radius Dekat (±%.0f km)", roadKm)
			summary = fmt.Sprintf("Penyedia%s di %s berada dalam radius distribusi dekat dari %s dengan risiko pengiriman rendah dan biaya logistik relatif efisien.", umkkNote, e.pt.Label, targetPt.Label)
			rec = "Layak dipilih sepanjang memenuhi spesifikasi teknis, ketentuan PDN/TKDN, dan kewajaran total harga (harga + ongkos kirim) terhadap HPS."
		}

		if hasCloserOption && status != "PERLU_JUSTIFIKASI_EKSTRA" {
			rec = fmt.Sprintf("%s Catatan pembanding: Terdapat penyedia dengan jarak lebih dekat (%s, ±%.0f km) yang dapat dipertimbangkan apabila spesifikasi, TKDN, dan total biayanya setara.", rec, nearestVendorName, nearestRoadKm)
		}

		results = append(results, dssVendorResult{
			VendorName:      e.input.VendorName,
			Status:          status,
			PostalCode:      e.input.PostalCode,
			VendorRegion:    e.pt.Label,
			TargetRegion:    targetPt.Label,
			VendorType:      e.input.VendorType,
			DistanceKm:      e.distanceKm,
			EstimatedRoadKm: roadKm,
			IsNearest:       isNearest,
			IsSameDistrict:  sameDistrict,
			NearestVendor:   nearestVendorName,
			NearestRoadKm:   nearestRoadKm,
			IsTimeSensitive: timeSensitive,
			Title:           title,
			Summary:         summary,
			Recommendation:  rec,
		})
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"target_region":     targetPt.Label,
		"is_time_sensitive": timeSensitive,
		"results":           results,
	})
}
