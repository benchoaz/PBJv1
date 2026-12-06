package handlers

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"net/smtp"
	"os"
	"regexp"
	"strings"
	"time"

	"pbj/internal/models"

	"gorm.io/gorm"
)

type BotAuthHandler struct {
	db *gorm.DB
}

func NewBotAuthHandler(db *gorm.DB) *BotAuthHandler {
	return &BotAuthHandler{db: db}
}

func (h *BotAuthHandler) Options(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(http.StatusOK)
}

func hashSecretWithSalt(secret string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	saltHex := hex.EncodeToString(salt)
	sum := sha256.Sum256([]byte(saltHex + ":" + secret))
	return saltHex + ":" + hex.EncodeToString(sum[:]), nil
}

func verifySecretWithSalt(secret, stored string) bool {
	parts := strings.SplitN(stored, ":", 2)
	if len(parts) != 2 {
		return false
	}
	sum := sha256.Sum256([]byte(parts[0] + ":" + secret))
	expectedHex := hex.EncodeToString(sum[:])
	return subtle.ConstantTimeCompare([]byte(expectedHex), []byte(parts[1])) == 1
}

func generateSixDigitOtp() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func sendOtpEmail(toEmail, userName, otp string) error {
	host := strings.TrimSpace(os.Getenv("SMTP_HOST"))
	port := strings.TrimSpace(os.Getenv("SMTP_PORT"))
	user := strings.TrimSpace(os.Getenv("SMTP_USER"))
	pass := strings.TrimSpace(os.Getenv("SMTP_PASS"))
	from := strings.TrimSpace(os.Getenv("SMTP_FROM"))
	if from == "" {
		from = user
	}
	if host == "" || port == "" || user == "" || pass == "" {
		return fmt.Errorf("SMTP not configured")
	}

	subject := "Kode OTP Verifikasi Bot Telegram PBJv1"
	body := fmt.Sprintf(
		"Halo %s,\r\n\r\nKode OTP verifikasi perangkat Bot Telegram PBJv1 Anda adalah: %s\r\nBerlaku selama 5 menit. Jangan berikan kode ini kepada siapapun.\r\n",
		userName, otp,
	)
	msg := []byte("From: " + from + "\r\nTo: " + toEmail + "\r\nSubject: " + subject + "\r\n\r\n" + body)
	auth := smtp.PlainAuth("", user, pass, host)
	return smtp.SendMail(host+":"+port, auth, from, []string{toEmail}, msg)
}

func maskEmail(email string) string {
	parts := strings.SplitN(email, "@", 2)
	if len(parts) != 2 || len(parts[0]) < 2 {
		return email
	}
	return parts[0][:2] + "***@" + parts[1]
}

func (h *BotAuthHandler) logAudit(userID int64, telegramID, action, detail string, success bool) {
	_ = h.db.Create(&models.BotAuditLog{
		UserID:     userID,
		TelegramID: telegramID,
		Action:     action,
		Detail:     detail,
		Success:    success,
	}).Error
}

// GET /api/bot/auth/status?telegram_id=...
func (h *BotAuthHandler) Status(w http.ResponseWriter, r *http.Request) {
	telegramID := strings.TrimSpace(r.URL.Query().Get("telegram_id"))
	if telegramID == "" {
		writeError(w, http.StatusBadRequest, "telegram_id wajib diisi")
		return
	}

	var user models.User
	if err := h.db.Where("telegram_id = ? AND is_active = ?", telegramID, true).First(&user).Error; err != nil {
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"bound":   false,
			"has_pin": false,
		})
		return
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"bound":           true,
		"has_pin":         user.BotPinHash != "",
		"user_id":         user.ID,
		"name":            user.Name,
		"role":            user.Role,
		"department":      user.Department,
		"idSatker":        user.IdSatker,
		"perangkatDaerah": user.PerangkatDaerah,
	})
}

// POST /api/bot/auth/request-otp
func (h *BotAuthHandler) RequestOTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		NipOrEmail string `json:"nip_or_email"`
		TelegramID string `json:"telegram_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Request body tidak valid")
		return
	}
	ident := strings.TrimSpace(req.NipOrEmail)
	tgID := strings.TrimSpace(req.TelegramID)
	if ident == "" || tgID == "" {
		writeError(w, http.StatusBadRequest, "nip_or_email dan telegram_id wajib diisi")
		return
	}

	var activeUsers []models.User
	if err := h.db.Where("is_active = ?", true).Find(&activeUsers).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal membaca data user")
		return
	}
	var user models.User
	found := false
	for _, u := range activeUsers {
		if strings.EqualFold(strings.TrimSpace(u.Email), ident) || strings.TrimSpace(u.NIP) == ident || strings.EqualFold(strings.TrimSpace(u.Username), ident) {
			user = u
			found = true
			break
		}
	}
	if !found {
		h.logAudit(0, tgID, "REQUEST_OTP", "User tidak ditemukan/nonaktif: "+ident, false)
		writeError(w, http.StatusNotFound, "Akun aktif dengan NIP/Email tersebut tidak ditemukan")
		return
	}
	if strings.TrimSpace(user.Email) == "" {
		h.logAudit(user.ID, tgID, "REQUEST_OTP", "Email belum terdaftar pada user", false)
		writeError(w, http.StatusBadRequest, "Akun ini belum memiliki Email di Manajemen User. Hubungi Admin.")
		return
	}

	otp, err := generateSixDigitOtp()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal membuat OTP")
		return
	}
	otpHash, err := hashSecretWithSalt(otp)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal memproses OTP")
		return
	}

	token := models.BotOtpToken{
		UserID:     user.ID,
		TelegramID: tgID,
		Email:      user.Email,
		OtpHash:    otpHash,
		ExpiresAt:  time.Now().Add(5 * time.Minute),
	}
	if err := h.db.Create(&token).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan token OTP")
		return
	}

	smtpErr := sendOtpEmail(user.Email, user.Name, otp)
	if smtpErr != nil {
		log.Printf("[BOT_AUTH][DEV_FALLBACK] OTP untuk %s (%s): %s (SMTP err: %v)", user.Name, user.Email, otp, smtpErr)
	}
	h.logAudit(user.ID, tgID, "REQUEST_OTP", "OTP dikirim ke "+maskEmail(user.Email), true)

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success":      true,
		"masked_email": maskEmail(user.Email),
		"smtp_sent":    smtpErr == nil,
		"expires_in":   300,
	})
}

// POST /api/bot/auth/verify-otp
func (h *BotAuthHandler) VerifyOTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TelegramID string `json:"telegram_id"`
		OTP        string `json:"otp"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Request body tidak valid")
		return
	}
	tgID := strings.TrimSpace(req.TelegramID)
	otp := strings.TrimSpace(req.OTP)
	if tgID == "" || otp == "" {
		writeError(w, http.StatusBadRequest, "telegram_id dan otp wajib diisi")
		return
	}

	var token models.BotOtpToken
	if err := h.db.Where("telegram_id = ? AND used = ?", tgID, false).Order("id desc").First(&token).Error; err != nil {
		writeError(w, http.StatusNotFound, "Permintaan OTP tidak ditemukan. Minta OTP baru.")
		return
	}
	if time.Now().After(token.ExpiresAt) {
		writeError(w, http.StatusBadRequest, "Kode OTP sudah kedaluwarsa. Silakan minta ulang.")
		return
	}
	if token.Attempts >= 5 {
		writeError(w, http.StatusTooManyRequests, "Terlalu banyak percobaan OTP salah. Minta OTP baru.")
		return
	}

	if !verifySecretWithSalt(otp, token.OtpHash) {
		h.db.Model(&token).Update("attempts", token.Attempts+1)
		h.logAudit(token.UserID, tgID, "VERIFY_OTP", "OTP salah", false)
		writeError(w, http.StatusUnauthorized, "Kode OTP salah")
		return
	}

	h.db.Model(&token).Update("used", true)

	var user models.User
	if err := h.db.First(&user, token.UserID).Error; err != nil {
		writeError(w, http.StatusNotFound, "User tidak ditemukan")
		return
	}
	user.TelegramID = tgID
	if err := h.db.Save(&user).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal mengikat Telegram ID")
		return
	}

	h.logAudit(user.ID, tgID, "VERIFY_OTP", "Telegram berhasil diikat", true)
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success":         true,
		"has_pin":         user.BotPinHash != "",
		"user_id":         user.ID,
		"name":            user.Name,
		"role":            user.Role,
		"department":      user.Department,
		"idSatker":        user.IdSatker,
		"perangkatDaerah": user.PerangkatDaerah,
	})
}

var sixDigitPinRegex = regexp.MustCompile(`^\d{6}$`)

// POST /api/bot/auth/set-pin
func (h *BotAuthHandler) SetPIN(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TelegramID string `json:"telegram_id"`
		PIN        string `json:"pin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Request body tidak valid")
		return
	}
	tgID := strings.TrimSpace(req.TelegramID)
	pin := strings.TrimSpace(req.PIN)
	if !sixDigitPinRegex.MatchString(pin) {
		writeError(w, http.StatusBadRequest, "PIN harus tepat 6 digit angka")
		return
	}

	var user models.User
	if err := h.db.Where("telegram_id = ? AND is_active = ?", tgID, true).First(&user).Error; err != nil {
		writeError(w, http.StatusNotFound, "Akun Telegram belum terhubung")
		return
	}

	pinHash, err := hashSecretWithSalt(pin)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal memproses PIN")
		return
	}
	user.BotPinHash = pinHash
	if err := h.db.Save(&user).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan PIN")
		return
	}

	h.logAudit(user.ID, tgID, "SET_PIN", "PIN bot diatur", true)
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true})
}

// POST /api/bot/auth/verify-pin
func (h *BotAuthHandler) VerifyPIN(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TelegramID string `json:"telegram_id"`
		PIN        string `json:"pin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Request body tidak valid")
		return
	}
	tgID := strings.TrimSpace(req.TelegramID)
	pin := strings.TrimSpace(req.PIN)

	var user models.User
	if err := h.db.Where("telegram_id = ? AND is_active = ?", tgID, true).First(&user).Error; err != nil {
		writeError(w, http.StatusNotFound, "Akun Telegram belum terhubung")
		return
	}
	if user.BotPinHash == "" {
		writeError(w, http.StatusBadRequest, "PIN belum diatur")
		return
	}

	// Rate-limit: check failed attempts in last 15 minutes
	var recentFailures int64
	h.db.Model(&models.BotAuditLog{}).
		Where("telegram_id = ? AND action = ? AND success = ? AND created_at > ?",
			tgID, "VERIFY_PIN", false, time.Now().Add(-15*time.Minute)).
		Count(&recentFailures)
	if recentFailures >= 5 {
		writeError(w, http.StatusTooManyRequests, "Terlalu banyak percobaan PIN salah. Coba lagi 15 menit lagi.")
		return
	}

	if !verifySecretWithSalt(pin, user.BotPinHash) {
		h.logAudit(user.ID, tgID, "VERIFY_PIN", "PIN salah", false)
		writeError(w, http.StatusUnauthorized, "PIN salah")
		return
	}

	h.logAudit(user.ID, tgID, "VERIFY_PIN", "Sesi bot dibuka", true)
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success":         true,
		"user_id":         user.ID,
		"name":            user.Name,
		"role":            user.Role,
		"department":      user.Department,
		"idSatker":        user.IdSatker,
		"perangkatDaerah": user.PerangkatDaerah,
	})
}

func hashTokenDeterministic(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// POST /api/bot/auth/pair-token (called by logged-in Web UI to generate 5-min QR token)
func (h *BotAuthHandler) CreatePairToken(w http.ResponseWriter, r *http.Request) {
	var req struct {
		UserID          int64  `json:"user_id"`
		NIP             string `json:"nip"`
		Username        string `json:"username"`
		Name            string `json:"name"`
		Role            string `json:"role"`
		Department      string `json:"department"`
		IdSatker        string `json:"idSatker"`
		PerangkatDaerah string `json:"perangkatDaerah"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Request body tidak valid")
		return
	}

	var user models.User
	err := h.db.Where("id = ? AND is_active = ?", req.UserID, true).First(&user).Error
	if err != nil {
		var activeUsers []models.User
		_ = h.db.Where("is_active = ?", true).Find(&activeUsers).Error
		for _, u := range activeUsers {
			if (strings.TrimSpace(req.NIP) != "" && strings.TrimSpace(u.NIP) == strings.TrimSpace(req.NIP)) ||
				(strings.TrimSpace(req.Name) != "" && strings.EqualFold(strings.TrimSpace(u.Name), strings.TrimSpace(req.Name))) {
				user = u
				err = nil
				break
			}
		}
	}
	if err != nil {
		// Auto-provision logged-in Admin/session user if not yet persisted in users table
		if strings.TrimSpace(req.Name) != "" || strings.TrimSpace(req.Username) != "" {
			user = models.User{
				Name:            strings.TrimSpace(req.Name),
				Username:        strings.TrimSpace(req.Username),
				NIP:             strings.TrimSpace(req.NIP),
				Role:            strings.TrimSpace(req.Role),
				Department:      strings.TrimSpace(req.Department),
				IdSatker:        strings.TrimSpace(req.IdSatker),
				PerangkatDaerah: strings.TrimSpace(req.PerangkatDaerah),
				IsActive:        true,
			}
			if user.Name == "" {
				user.Name = user.Username
			}
			if user.Role == "" {
				user.Role = "Admin"
			}
			if createErr := h.db.Create(&user).Error; createErr != nil {
				writeError(w, http.StatusInternalServerError, "Gagal mendaftarkan user ke DB")
				return
			}
		} else {
			writeError(w, http.StatusNotFound, "User aktif tidak ditemukan")
			return
		}
	}

	rawBytes := make([]byte, 16)
	if _, err := rand.Read(rawBytes); err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal membuat token pairing")
		return
	}
	rawToken := hex.EncodeToString(rawBytes)

	pair := models.BotPairToken{
		UserID:    user.ID,
		TokenHash: hashTokenDeterministic(rawToken),
		ExpiresAt: time.Now().Add(5 * time.Minute),
	}
	if err := h.db.Create(&pair).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan token pairing")
		return
	}

	botUsername := strings.TrimPrefix(strings.TrimSpace(os.Getenv("TELEGRAM_BOT_USERNAME")), "@")
	if botUsername == "" {
		var setting models.AppSetting
		if err := h.db.Where("key = ?", "telegram_bot_username").First(&setting).Error; err == nil {
			botUsername = strings.TrimPrefix(strings.TrimSpace(setting.Value), "@")
		}
	}

	deepLink := ""
	if botUsername != "" {
		deepLink = fmt.Sprintf("https://t.me/%s?start=%s", botUsername, rawToken)
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success":      true,
		"pair_token":   rawToken,
		"bot_username": botUsername,
		"deep_link":    deepLink,
		"expires_in":   300,
	})
}

// POST /api/bot/auth/pair-verify (called by bot-service on /start <pair_token>)
func (h *BotAuthHandler) VerifyPairToken(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PairToken  string `json:"pair_token"`
		TelegramID string `json:"telegram_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Request body tidak valid")
		return
	}
	tok := strings.TrimSpace(req.PairToken)
	tgID := strings.TrimSpace(req.TelegramID)
	if tok == "" || tgID == "" {
		writeError(w, http.StatusBadRequest, "pair_token dan telegram_id wajib diisi")
		return
	}

	var pair models.BotPairToken
	if err := h.db.Where("token_hash = ? AND used = ?", hashTokenDeterministic(tok), false).First(&pair).Error; err != nil {
		writeError(w, http.StatusNotFound, "QR / link pairing tidak valid atau sudah digunakan")
		return
	}
	if time.Now().After(pair.ExpiresAt) {
		writeError(w, http.StatusBadRequest, "QR / link pairing sudah kedaluwarsa. Silakan buat ulang di Web.")
		return
	}

	h.db.Model(&pair).Update("used", true)

	var user models.User
	if err := h.db.Where("id = ? AND is_active = ?", pair.UserID, true).First(&user).Error; err != nil {
		writeError(w, http.StatusNotFound, "User tidak ditemukan atau nonaktif")
		return
	}
	user.TelegramID = tgID
	if err := h.db.Save(&user).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal mengikat Telegram ID")
		return
	}

	h.logAudit(user.ID, tgID, "QR_PAIR", "Telegram terhubung via QR/Link", true)
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success":         true,
		"user_id":         user.ID,
		"name":            user.Name,
		"role":            user.Role,
		"department":      user.Department,
		"idSatker":        user.IdSatker,
		"perangkatDaerah": user.PerangkatDaerah,
		"email":           user.Email,
	})
}

// POST /api/bot/auth/reconnect-otp (send OTP to already-bound user's email after 20-min idle)
func (h *BotAuthHandler) RequestReconnectOTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TelegramID string `json:"telegram_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Request body tidak valid")
		return
	}
	tgID := strings.TrimSpace(req.TelegramID)
	if tgID == "" {
		writeError(w, http.StatusBadRequest, "telegram_id wajib diisi")
		return
	}

	var user models.User
	if err := h.db.Where("telegram_id = ? AND is_active = ?", tgID, true).First(&user).Error; err != nil {
		writeError(w, http.StatusNotFound, "Akun Telegram belum terhubung. Scan QR dari Web terlebih dahulu.")
		return
	}
	if strings.TrimSpace(user.Email) == "" {
		writeError(w, http.StatusBadRequest, "Email belum terdaftar pada akun ini. Lengkapi Email di Web atau scan QR ulang.")
		return
	}

	otp, err := generateSixDigitOtp()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal membuat OTP")
		return
	}
	otpHash, err := hashSecretWithSalt(otp)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal memproses OTP")
		return
	}

	token := models.BotOtpToken{
		UserID:     user.ID,
		TelegramID: tgID,
		Email:      user.Email,
		OtpHash:    otpHash,
		ExpiresAt:  time.Now().Add(5 * time.Minute),
	}
	if err := h.db.Create(&token).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal menyimpan OTP")
		return
	}

	smtpErr := sendOtpEmail(user.Email, user.Name, otp)
	if smtpErr != nil {
		log.Printf("[BOT_AUTH][DEV_FALLBACK] Reconnect OTP untuk %s (%s): %s (SMTP err: %v)", user.Name, user.Email, otp, smtpErr)
	}
	h.logAudit(user.ID, tgID, "RECONNECT_OTP", "OTP reconnect dikirim ke "+maskEmail(user.Email), true)

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success":      true,
		"masked_email": maskEmail(user.Email),
		"smtp_sent":    smtpErr == nil,
		"expires_in":   300,
	})
}
