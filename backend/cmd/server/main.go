package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"pbj/internal/handlers"
	"pbj/internal/models"
	"pbj/internal/repository"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func main() {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "host=localhost port=5432 user=postgres password=postgres dbname=pbj sslmode=disable"
	}

	// GORM DB Connection
	gormDB, err := gorm.Open(postgres.Open(dbURL), &gorm.Config{})
	if err != nil {
		log.Fatalf("Failed to connect to database via GORM: %v", err)
	}

	sqlDB, err := gormDB.DB()
	if err != nil {
		log.Fatalf("Failed to get sql.DB from gorm: %v", err)
	}
	defer sqlDB.Close()

	if err := sqlDB.Ping(); err != nil {
		log.Fatalf("Failed to ping database: %v", err)
	}
	log.Println("Connected to PostgreSQL via GORM")

	// Auto Migrate
	err = gormDB.AutoMigrate(
		&models.User{},
		&models.Package{},
		&models.PackageItem{},
		&models.SurveyResult{},
		&models.AppSetting{},
		&models.Project{},
		&models.ProjectItem{},
		&models.ProjectItemSurvey{},
		&models.VendorLocation{},
		// Budget Integration (SIRUP-DPA-RKA)
		&models.RakDocument{},
		&models.BudgetAccount{},
		&models.DpaAccountSaved{},
		&models.DpaItemSaved{},
		&models.SirupPackageSaved{},
		&models.BudgetRealization{},
		&models.ProjectAddendum{},
		&models.BudgetCommitment{},
		&models.OfficialHistory{},
		&models.BotOtpToken{},
		&models.BotAuditLog{},
		&models.BotPairToken{},
	)
	if err != nil {
		log.Fatalf("Failed to auto-migrate models: %v", err)
	}
	// Replace legacy DPA unique index (satker_id, tahun_anggaran, kode_rekening) so identical rekening across different Sub Kegiatan do not overwrite each other
	gormDB.Exec("DROP INDEX IF EXISTS idx_dpa_satker_kode")
	gormDB.Exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_dpa_satker_sub_kode ON dpa_account_saveds (satker_id, tahun_anggaran, sub_kegiatan, kode_rekening)")
	// Normalize legacy GORM snake_case column n_ip -> nip on official_histories and remove duplicate baseline rows
	gormDB.Exec(`
		DO $$
		BEGIN
			IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='official_histories' AND column_name='n_ip') THEN
				IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='official_histories' AND column_name='nip') THEN
					UPDATE official_histories SET nip = COALESCE(NULLIF(nip, ''), n_ip) WHERE COALESCE(nip, '') = '';
					ALTER TABLE official_histories DROP COLUMN n_ip;
				ELSE
					ALTER TABLE official_histories RENAME COLUMN n_ip TO nip;
				END IF;
			END IF;
		END $$;
	`)
	gormDB.Exec(`
		DELETE FROM official_histories a
		USING official_histories b
		WHERE a.id > b.id
		  AND a.satker_id = b.satker_id
		  AND a.tahun_anggaran = b.tahun_anggaran
		  AND UPPER(a.role) = UPPER(b.role)
		  AND COALESCE(a.nip, '') = COALESCE(b.nip, '')
	`)
	// Backfill tahun_anggaran on existing projects/packages so 2026 data is preserved cleanly across year transitions
	gormDB.Exec("UPDATE projects SET tahun_anggaran = EXTRACT(YEAR FROM created_at)::int WHERE tahun_anggaran IS NULL OR tahun_anggaran = 0")
	gormDB.Exec("UPDATE packages SET tahun_anggaran = EXTRACT(YEAR FROM created_at)::int WHERE tahun_anggaran IS NULL OR tahun_anggaran = 0")
	// Backfill PPK/PP identity from stored docSettings JSON on legacy projects for audit filtering
	gormDB.Exec(`
		UPDATE projects
		SET
			ppk_name = COALESCE(NULLIF(ppk_name, ''), description::jsonb->'docSettings'->>'namaPpk', ''),
			ppk_nip  = COALESCE(NULLIF(ppk_nip, ''), description::jsonb->'docSettings'->>'nipPpk', ''),
			pp_name  = COALESCE(NULLIF(pp_name, ''), description::jsonb->'docSettings'->>'namaPp', ''),
			pp_nip   = COALESCE(NULLIF(pp_nip, ''), description::jsonb->'docSettings'->>'nipPp', '')
		WHERE description IS NOT NULL
		  AND description LIKE '{%'
		  AND (COALESCE(ppk_nip, '') = '' OR COALESCE(pp_nip, '') = '')
	`)

	// Seed baseline official_histories from users table (including already-replaced PPK/PP officials for audit continuity)
	var allOfficials []models.User
	gormDB.Where("UPPER(role) IN ?", []string{"PPK", "PP", "KPA"}).Order("created_at ASC, id ASC").Find(&allOfficials)
	currentYr := time.Now().Year()
	// Group by satker+role to link replaced predecessors cleanly
	type satkerRoleKey struct{ satker, role string }
	grouped := map[satkerRoleKey][]models.User{}
	for _, u := range allOfficials {
		satkers := strings.Split(u.IdSatker, ",")
		primarySatker := strings.TrimSpace(satkers[0])
		if primarySatker == "" {
			continue
		}
		k := satkerRoleKey{primarySatker, strings.ToUpper(u.Role)}
		grouped[k] = append(grouped[k], u)
	}
	for k, list := range grouped {
		for idx, u := range list {
			var exists int64
			gormDB.Model(&models.OfficialHistory{}).
				Where("satker_id = ? AND role = ? AND nip = ?", k.satker, k.role, u.NIP).
				Count(&exists)
			if exists > 0 {
				continue
			}
			effFrom := time.Date(currentYr, 1, 1, 0, 0, 0, 0, time.Local)
			if u.CreatedAt != nil && !u.CreatedAt.IsZero() {
				effFrom = *u.CreatedAt
			}
			var effTo *time.Time
			if !u.IsActive {
				if idx+1 < len(list) && list[idx+1].CreatedAt != nil && !list[idx+1].CreatedAt.IsZero() {
					t := *list[idx+1].CreatedAt
					effTo = &t
				} else if u.UpdatedAt != nil && !u.UpdatedAt.IsZero() {
					t := *u.UpdatedAt
					effTo = &t
				}
			}
			var replacedUID *int64
			var replacedName string
			if idx > 0 {
				prev := list[idx-1]
				pid := prev.ID
				replacedUID = &pid
				replacedName = prev.Name
			}
			alasan := "Baseline Pejabat Aktif Awal"
			if !u.IsActive {
				alasan = u.InactiveReason
				if alasan == "" {
					alasan = "Pindah Tugas / Mutasi"
				}
			} else if idx > 0 {
				alasan = "Pengangkatan Pejabat Pengganti"
			}
			uid := u.ID
			gormDB.Create(&models.OfficialHistory{
				SatkerID:       k.satker,
				TahunAnggaran:  effFrom.Year(),
				Role:           k.role,
				UserID:         &uid,
				Nama:           u.Name,
				NIP:            u.NIP,
				Jabatan:        u.Department,
				EffectiveFrom:  effFrom,
				EffectiveTo:    effTo,
				ReplacedUserID: replacedUID,
				ReplacedNama:   replacedName,
				Alasan:         alasan,
				CreatedBy:      "system",
			})
		}
	}

	// Fallback backfill: for legacy projects that had no namaPpk/nipPpk in docSettings JSON,
	// match by created_at within (effective_from, effective_to), then fallback to active PPK/PP.
	gormDB.Exec(`
		UPDATE projects p
		SET
			ppk_user_id = COALESCE(p.ppk_user_id, oh.user_id),
			ppk_name    = COALESCE(NULLIF(p.ppk_name, ''), oh.nama),
			ppk_nip     = COALESCE(NULLIF(p.ppk_nip, ''), oh.nip)
		FROM (
			SELECT DISTINCT ON (p2.id)
				p2.id AS project_id, oh2.user_id, oh2.nama, oh2.nip
			FROM projects p2
			JOIN official_histories oh2
			  ON oh2.satker_id = p2.id_satker
			 AND oh2.tahun_anggaran = p2.tahun_anggaran
			 AND UPPER(oh2.role) = 'PPK'
			 AND (oh2.effective_to IS NULL OR p2.created_at < oh2.effective_to)
			ORDER BY p2.id,
			  CASE WHEN p2.created_at >= oh2.effective_from THEN 0 ELSE 1 END,
			  oh2.effective_from DESC,
			  oh2.id DESC
		) oh
		WHERE p.id = oh.project_id
		  AND COALESCE(p.ppk_nip, '') = ''
	`)
	gormDB.Exec(`
		UPDATE projects p
		SET
			pp_user_id = COALESCE(p.pp_user_id, oh.user_id),
			pp_name    = COALESCE(NULLIF(p.pp_name, ''), oh.nama),
			pp_nip     = COALESCE(NULLIF(p.pp_nip, ''), oh.nip)
		FROM (
			SELECT DISTINCT ON (p2.id)
				p2.id AS project_id, oh2.user_id, oh2.nama, oh2.nip
			FROM projects p2
			JOIN official_histories oh2
			  ON oh2.satker_id = p2.id_satker
			 AND oh2.tahun_anggaran = p2.tahun_anggaran
			 AND UPPER(oh2.role) = 'PP'
			 AND (oh2.effective_to IS NULL OR p2.created_at < oh2.effective_to)
			ORDER BY p2.id,
			  CASE WHEN p2.created_at >= oh2.effective_from THEN 0 ELSE 1 END,
			  oh2.effective_from DESC,
			  oh2.id DESC
		) oh
		WHERE p.id = oh.project_id
		  AND COALESCE(p.pp_nip, '') = ''
	`)

	// Seed default users if none exist
	var count int64
	gormDB.Model(&models.User{}).Count(&count)
	if count == 0 {
		defaultUsers := []models.User{
			{Name: "Handik Hariyanto, S.Kom., M.Si", Role: "PPK", NIP: "197909102002121004", Department: "Kecamatan Besuk", IdSatker: "67081", PerangkatDaerah: "Pemerintah Daerah Kabupaten Probolinggo", Password: "admin"},
			{Name: "Beni Trisna Wijaya, S.Kom", Role: "PP", NIP: "198205192010011010", Department: "Kecamatan Besuk", IdSatker: "67081", PerangkatDaerah: "Pemerintah Daerah Kabupaten Probolinggo", Password: "admin"},
			{Name: "Beni (Super Admin)", Role: "Admin", NIP: "admin", Department: "Unit Kerja Pengadaan Barang/Jasa (UKPBJ)", IdSatker: "308386", PerangkatDaerah: "Pemerintah Daerah Kabupaten Probolinggo", Password: "admin"},
		}
		for _, u := range defaultUsers {
			gormDB.Create(&u)
		}
	}

	// Fix PostgreSQL sequence for users table to prevent duplicate key errors after manual inserts
	gormDB.Exec("SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE(MAX(id), 1)) FROM users")

	projectRepo := repository.NewProjectRepository(sqlDB, gormDB)
	bahpRepo := repository.NewBahpRepository(sqlDB)
	if err := bahpRepo.Initialize(); err != nil {
		log.Fatalf("Failed to initialize BAHP repository: %v", err)
	}

	projectHandler := handlers.NewProjectHandler(projectRepo)
	bahpHandler := handlers.NewBahpHandler(bahpRepo, projectRepo)
	authHandler := handlers.NewAuthHandler()
	pbjHandler := handlers.NewPBJHandler(gormDB)
	userHandler := handlers.NewUserHandler(gormDB)
	settingHandler := handlers.NewSettingHandler(gormDB)
	vendorLocationHandler := handlers.NewVendorLocationHandler(gormDB)
	reportHandler := handlers.NewReportHandler(gormDB)
	vendorReportHandler := handlers.NewVendorReportHandler(gormDB)
	sirupHandler := handlers.NewSirupHandler(gormDB)
	budgetHandler := handlers.NewBudgetHandler(gormDB)
	addendumHandler := handlers.NewAddendumHandler(gormDB)
	refineTextHandler := handlers.NewRefineTextHandler(gormDB)
	validatePPNHandler := handlers.NewValidatePPNHandler(gormDB)
	refineBahpHandler := handlers.NewRefineBahpHandler(gormDB)
	refineExceptionHandler := handlers.NewRefineExceptionHandler(gormDB)
	generateSpecHandler := handlers.NewGenerateSpecHandler(gormDB)
	officialHistoryHandler := handlers.NewOfficialHistoryHandler(gormDB)
	botAuthHandler := handlers.NewBotAuthHandler(gormDB)

	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("OK"))
	})

	mux.HandleFunc("POST /api/auth/login", authHandler.Login)
	mux.HandleFunc("GET /api/auth/me", authHandler.Me)

	// Telegram Bot Auth Routes (Email OTP + 6-digit PIN)
	mux.HandleFunc("OPTIONS /api/bot/auth/status", botAuthHandler.Options)
	mux.HandleFunc("GET /api/bot/auth/status", botAuthHandler.Status)
	mux.HandleFunc("OPTIONS /api/bot/auth/request-otp", botAuthHandler.Options)
	mux.HandleFunc("POST /api/bot/auth/request-otp", botAuthHandler.RequestOTP)
	mux.HandleFunc("OPTIONS /api/bot/auth/verify-otp", botAuthHandler.Options)
	mux.HandleFunc("POST /api/bot/auth/verify-otp", botAuthHandler.VerifyOTP)
	mux.HandleFunc("OPTIONS /api/bot/auth/set-pin", botAuthHandler.Options)
	mux.HandleFunc("POST /api/bot/auth/set-pin", botAuthHandler.SetPIN)
	mux.HandleFunc("OPTIONS /api/bot/auth/verify-pin", botAuthHandler.Options)
	mux.HandleFunc("POST /api/bot/auth/verify-pin", botAuthHandler.VerifyPIN)
	mux.HandleFunc("OPTIONS /api/bot/auth/pair-token", botAuthHandler.Options)
	mux.HandleFunc("POST /api/bot/auth/pair-token", botAuthHandler.CreatePairToken)
	mux.HandleFunc("OPTIONS /api/bot/auth/pair-verify", botAuthHandler.Options)
	mux.HandleFunc("POST /api/bot/auth/pair-verify", botAuthHandler.VerifyPairToken)
	mux.HandleFunc("OPTIONS /api/bot/auth/reconnect-otp", botAuthHandler.Options)
	mux.HandleFunc("POST /api/bot/auth/reconnect-otp", botAuthHandler.RequestReconnectOTP)
	
	// User Routes
	mux.HandleFunc("OPTIONS /api/users", userHandler.Options)
	mux.HandleFunc("OPTIONS /api/users/{id}", userHandler.Options)
	mux.HandleFunc("GET /api/users", userHandler.GetAll)
	mux.HandleFunc("POST /api/users", userHandler.Create)
	mux.HandleFunc("PUT /api/users/{id}", userHandler.Update)
	mux.HandleFunc("DELETE /api/users/{id}", userHandler.Delete)

	// Official History (PPK/PP/KPA Handover) & Fiscal Year Audit Routes
	mux.HandleFunc("OPTIONS /api/official-history", officialHistoryHandler.Options)
	mux.HandleFunc("GET /api/official-history", officialHistoryHandler.GetHistory)
	mux.HandleFunc("OPTIONS /api/official-history/active", officialHistoryHandler.Options)
	mux.HandleFunc("GET /api/official-history/active", officialHistoryHandler.GetActiveOfficials)
	mux.HandleFunc("OPTIONS /api/official-history/handover", officialHistoryHandler.Options)
	mux.HandleFunc("POST /api/official-history/handover", officialHistoryHandler.RecordHandover)
	mux.HandleFunc("OPTIONS /api/fiscal-years", officialHistoryHandler.Options)
	mux.HandleFunc("GET /api/fiscal-years", officialHistoryHandler.GetFiscalYears)
	mux.HandleFunc("OPTIONS /api/fiscal-years/status", officialHistoryHandler.Options)
	mux.HandleFunc("POST /api/fiscal-years/status", officialHistoryHandler.SetFiscalYearStatus)

	// Setting Routes
	mux.HandleFunc("GET /api/settings/{key}", settingHandler.GetSetting)
	mux.HandleFunc("POST /api/settings", settingHandler.SetSetting)

	// Vendor Location Routes
	mux.HandleFunc("OPTIONS /api/vendor-locations", vendorLocationHandler.Options)
	mux.HandleFunc("GET /api/vendor-locations", vendorLocationHandler.GetAll)
	mux.HandleFunc("POST /api/vendor-locations", vendorLocationHandler.SetLocation)

	// DSS Distance & Logistics Evaluation Routes
	dssDistanceHandler := handlers.NewDSSDistanceHandler(gormDB)
	mux.HandleFunc("OPTIONS /api/dss/evaluate-distance", dssDistanceHandler.Options)
	mux.HandleFunc("POST /api/dss/evaluate-distance", dssDistanceHandler.Evaluate)

	mux.HandleFunc("GET /api/projects", projectHandler.GetAll)
	mux.HandleFunc("GET /api/projects/{id}", projectHandler.GetByID)
	mux.HandleFunc("POST /api/projects", projectHandler.Create)
	mux.HandleFunc("PUT /api/projects/{id}", projectHandler.Update)
	mux.HandleFunc("DELETE /api/projects/{id}", projectHandler.Delete)
	mux.HandleFunc("POST /api/projects/{id}/finalize", projectHandler.Finalize)
	mux.HandleFunc("GET /api/projects/stats", projectHandler.Stats)
	
	// Reports Route
	mux.HandleFunc("GET /api/reports/absorption", reportHandler.GetAbsorptionReport)
	mux.HandleFunc("OPTIONS /api/reports/absorption", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-User-Role, X-User-Satker")
		w.WriteHeader(http.StatusOK)
	})
	
	mux.HandleFunc("GET /api/reports/vendor-performance", vendorReportHandler.GetVendorPerformance)
	mux.HandleFunc("OPTIONS /api/reports/vendor-performance", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-User-Role, X-User-Satker")
		w.WriteHeader(http.StatusOK)
	})
	
	// BAHP Routes
	mux.HandleFunc("POST /api/projects/{id}/bahp", bahpHandler.Create)
	mux.HandleFunc("GET /api/projects/{id}/bahp", bahpHandler.GetByProject)

	// Addendum Routes
	mux.HandleFunc("OPTIONS /api/projects/{id}/addendum", addendumHandler.Options)
	mux.HandleFunc("GET /api/projects/{id}/addendum", addendumHandler.GetAddendum)
	mux.HandleFunc("POST /api/projects/{id}/addendum", addendumHandler.SaveAddendum)
	mux.HandleFunc("OPTIONS /api/projects/{id}/addendum/verify", addendumHandler.Options)
	mux.HandleFunc("PUT /api/projects/{id}/addendum/verify", addendumHandler.VerifyAddendum)
	mux.HandleFunc("OPTIONS /api/projects/{id}/addendum/finalize", addendumHandler.Options)
	mux.HandleFunc("PUT /api/projects/{id}/addendum/finalize", addendumHandler.FinalizeAddendum)

	// DPA Parser endpoints - proxy to Python PyMuPDF microservice
	mux.HandleFunc("POST /api/dpa/parse", handlers.ParseDPA)
	mux.HandleFunc("OPTIONS /api/dpa/parse", handlers.ParseDPAOptions)
	mux.HandleFunc("POST /api/dpa/parse-permendagri", handlers.ParseDPAPermendagri)
	mux.HandleFunc("OPTIONS /api/dpa/parse-permendagri", handlers.ParseDPAOptions)
	mux.HandleFunc("POST /api/dpa/parse-permendagri/async", handlers.ParseDPAPermendagriAsync)
	mux.HandleFunc("OPTIONS /api/dpa/parse-permendagri/async", handlers.ParseDPAOptions)
	mux.HandleFunc("GET /api/dpa/parse-permendagri/status/{job_id}", handlers.GetParseDPAPermendagriStatus)
	mux.HandleFunc("POST /api/dpa/align-rincian", handlers.AlignRincian)
	mux.HandleFunc("OPTIONS /api/dpa/align-rincian", handlers.AlignRincianOptions)
	mux.HandleFunc("GET /api/dpa/health", handlers.DpaHealthCheck)

	// PBJ / Package routes (GORM)
	mux.HandleFunc("POST /api/pbj/packages", pbjHandler.CreateOrUpdatePackage)
	mux.HandleFunc("OPTIONS /api/pbj/packages", pbjHandler.Options)
	mux.HandleFunc("PUT /api/pbj/packages/{id}/survey", pbjHandler.UpdateSurvey)
	mux.HandleFunc("OPTIONS /api/pbj/packages/{id}/survey", pbjHandler.Options)
	mux.HandleFunc("GET /api/pbj/packages/{id}", pbjHandler.GetPackage)
	mux.HandleFunc("POST /api/pbj/upload-screenshot", handlers.UploadScreenshot)
	mux.HandleFunc("OPTIONS /api/pbj/upload-screenshot", pbjHandler.Options)

	// SIRUP LKPP live proxy endpoint
	mux.HandleFunc("GET /api/sirup/satker/{id}", sirupHandler.GetSirupPackages)
	mux.HandleFunc("POST /api/sirup/satker/{id}", sirupHandler.ImportSirupPackages)
	mux.HandleFunc("OPTIONS /api/sirup/satker/{id}", sirupHandler.Options)
	mux.HandleFunc("GET /api/sirup/package/{id}", sirupHandler.GetSirupPackageByID)
	mux.HandleFunc("OPTIONS /api/sirup/package/{id}", sirupHandler.Options)

	// ── Budget Integration: DPA saved to DB ──────────────────────────────────
	mux.HandleFunc("POST /api/dpa/accounts/save", budgetHandler.SaveDpaAccounts)
	mux.HandleFunc("GET /api/dpa/accounts", budgetHandler.GetDpaAccounts)
	mux.HandleFunc("DELETE /api/dpa/accounts/{id}", budgetHandler.DeleteDpaAccount)
	mux.HandleFunc("PUT /api/rak/accounts/{id}", budgetHandler.UpdateRakAccount)
	mux.HandleFunc("DELETE /api/rak/accounts/{id}", budgetHandler.DeleteRakAccount)
	mux.HandleFunc("OPTIONS /api/dpa/accounts", budgetHandler.Options)
	mux.HandleFunc("OPTIONS /api/dpa/accounts/{id}", budgetHandler.Options)
	mux.HandleFunc("OPTIONS /api/dpa/accounts/save", budgetHandler.Options)

	// ── INAPROC Tax Assistant Calculator Route ───────────────────────────────
	mux.HandleFunc("GET /api/tax/calculate", budgetHandler.CalculateInaprocTax)
	mux.HandleFunc("OPTIONS /api/tax/calculate", budgetHandler.Options)

	// ── Budget Integration: SIRUP saved to DB ────────────────────────────────
	mux.HandleFunc("POST /api/sirup/save", budgetHandler.SaveSirupPackages)
	mux.HandleFunc("GET /api/sirup/saved", budgetHandler.GetSirupPackagesSaved)
	mux.HandleFunc("OPTIONS /api/sirup/save", budgetHandler.Options)
	mux.HandleFunc("OPTIONS /api/sirup/saved", budgetHandler.Options)

	// ── Budget Integration: RKA Anggaran Kas ─────────────────────────────────
	mux.HandleFunc("POST /api/rak/accounts", budgetHandler.SaveRakAccounts)
	mux.HandleFunc("GET /api/rak/accounts", budgetHandler.GetRakAccounts)
	mux.HandleFunc("POST /api/rak/parse-ai", budgetHandler.ParseRakAi)
	mux.HandleFunc("GET /api/rak/parse-status", budgetHandler.GetRakParseStatus)
	mux.HandleFunc("OPTIONS /api/rak/accounts", budgetHandler.Options)
	mux.HandleFunc("OPTIONS /api/rak/parse-ai", budgetHandler.Options)
	mux.HandleFunc("OPTIONS /api/rak/parse-status", budgetHandler.Options)

	// ── Budget Integration: Realization ──────────────────────────────────────
	mux.HandleFunc("POST /api/rak/realization", budgetHandler.SaveRealization)
	mux.HandleFunc("OPTIONS /api/rak/realization", budgetHandler.Options)

	// ── Budget Integration: Rekening Dashboard ───────────────────────────────
	mux.HandleFunc("GET /api/rekening/{kode}", budgetHandler.GetRekeningSummary)
	mux.HandleFunc("OPTIONS /api/rekening/{kode}", budgetHandler.Options)

	// AI Survey endpoint
	mux.HandleFunc("POST /api/survey/run", handlers.RunSurvey)
	mux.HandleFunc("OPTIONS /api/survey/run", handlers.RunSurveyOptions)

	// AI BAHP Refinement endpoint
	mux.HandleFunc("POST /api/ai/refine-bahp", refineBahpHandler.Handle)
	mux.HandleFunc("OPTIONS /api/ai/refine-bahp", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-AI-Provider, X-AI-Key")
		w.WriteHeader(http.StatusOK)
	})

	// AI Exception Refinement endpoint
	mux.HandleFunc("POST /api/ai/refine-exception", refineExceptionHandler.Handle)
	mux.HandleFunc("OPTIONS /api/ai/refine-exception", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-AI-Provider, X-AI-Key")
		w.WriteHeader(http.StatusOK)
	})

	// AI Generic Text Refinement endpoint (with DB-based key fallback)
	mux.HandleFunc("POST /api/ai/refine-text", refineTextHandler.Handle)
	mux.HandleFunc("OPTIONS /api/ai/refine-text", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-AI-Provider, X-AI-Key")
		w.WriteHeader(http.StatusOK)
	})

	// AI Generate Spec endpoint
	mux.HandleFunc("POST /api/ai/generate-spec", generateSpecHandler.Handle)
	mux.HandleFunc("OPTIONS /api/ai/generate-spec", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-AI-Provider, X-AI-Key")
		w.WriteHeader(http.StatusOK)
	})

	// AI Validate PPN endpoint (with Multi-tier DPA & Contextual Fallback)
	mux.HandleFunc("POST /api/ai/validate-ppn", validatePPNHandler.Handle)
	mux.HandleFunc("OPTIONS /api/ai/validate-ppn", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-AI-Provider, X-AI-Key")
		w.WriteHeader(http.StatusOK)
	})

	// Native Chromium PDF Render endpoint (via pbj-survey-service Puppeteer)
	mux.HandleFunc("POST /api/pdf/render", handlers.RenderPDF)
	mux.HandleFunc("OPTIONS /api/pdf/render", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.WriteHeader(http.StatusOK)
	})

	// Debug logs reader endpoint
	mux.HandleFunc("GET /api/debug-logs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Content-Type", "text/plain")
		http.ServeFile(w, r, "./api_debug.log")
	})


	addr := ":8080"
	if port := os.Getenv("PORT"); port != "" {
		addr = ":" + port
	}

	var rootHandler http.Handler = mux
	if frontendDist := os.Getenv("FRONTEND_DIST"); frontendDist != "" {
		if info, statErr := os.Stat(frontendDist); statErr == nil && info.IsDir() {
			surveyURLStr := os.Getenv("SURVEY_SERVICE_URL")
			if surveyURLStr == "" {
				surveyURLStr = "http://127.0.0.1:3001"
			}
			surveyURL, parseErr := url.Parse(surveyURLStr)
			var surveyProxy *httputil.ReverseProxy
			if parseErr == nil {
				surveyProxy = httputil.NewSingleHostReverseProxy(surveyURL)
			}
			fileServer := http.FileServer(http.Dir(frontendDist))
			rootHandler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if surveyProxy != nil && (strings.HasPrefix(r.URL.Path, "/api/survey/") || strings.HasPrefix(r.URL.Path, "/screenshots/")) {
					surveyProxy.ServeHTTP(w, r)
					return
				}
				if strings.HasPrefix(r.URL.Path, "/api/") {
					mux.ServeHTTP(w, r)
					return
				}
				reqPath := filepath.Clean(r.URL.Path)
				fullPath := filepath.Join(frontendDist, reqPath)
				if fi, err := os.Stat(fullPath); err == nil && !fi.IsDir() {
					fileServer.ServeHTTP(w, r)
					return
				}
				http.ServeFile(w, r, filepath.Join(frontendDist, "index.html"))
			})
			log.Printf("Lite mode: serving frontend from %s (survey proxy -> %s)", frontendDist, surveyURLStr)
		}
	}

	log.Printf("Server starting on %s", addr)
	if err := http.ListenAndServe(addr, rootHandler); err != nil {
		log.Fatalf("Server failed: %v", err)
	}
}