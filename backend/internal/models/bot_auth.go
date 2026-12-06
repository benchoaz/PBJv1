package models

import "time"

type BotOtpToken struct {
	ID         int64     `json:"id" gorm:"primaryKey;autoIncrement"`
	UserID     int64     `json:"userId" gorm:"index"`
	TelegramID string    `json:"telegramId" gorm:"index"`
	Email      string    `json:"email"`
	OtpHash    string    `json:"-"`
	Attempts   int       `json:"attempts" gorm:"default:0"`
	Used       bool      `json:"used" gorm:"default:false"`
	ExpiresAt  time.Time `json:"expiresAt"`
	CreatedAt  time.Time `json:"createdAt" gorm:"autoCreateTime"`
}

type BotAuditLog struct {
	ID         int64     `json:"id" gorm:"primaryKey;autoIncrement"`
	UserID     int64     `json:"userId" gorm:"index"`
	TelegramID string    `json:"telegramId" gorm:"index"`
	Action     string    `json:"action"`
	Detail     string    `json:"detail"`
	Success    bool      `json:"success"`
	CreatedAt  time.Time `json:"createdAt" gorm:"autoCreateTime"`
}

type BotPairToken struct {
	ID        int64     `json:"id" gorm:"primaryKey;autoIncrement"`
	UserID    int64     `json:"userId" gorm:"index"`
	TokenHash string    `json:"-" gorm:"index"`
	Used      bool      `json:"used" gorm:"default:false"`
	ExpiresAt time.Time `json:"expiresAt"`
	CreatedAt time.Time `json:"createdAt" gorm:"autoCreateTime"`
}
