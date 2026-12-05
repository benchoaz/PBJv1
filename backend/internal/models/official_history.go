package models

import "time"

// OfficialHistory records append-only assignment and handover history for PPK, PP, KPA, and PA.
type OfficialHistory struct {
	ID              int64      `json:"id" gorm:"primaryKey;autoIncrement"`
	SatkerID        string     `json:"satker_id" gorm:"index;not null"`
	TahunAnggaran   int        `json:"tahun_anggaran" gorm:"index;not null"`
	Role            string     `json:"role" gorm:"index;not null"` // PPK, PP, KPA, PA
	UserID          *int64     `json:"user_id,omitempty" gorm:"index"`
	Nama            string     `json:"nama" gorm:"not null"`
	NIP             string     `json:"nip" gorm:"column:nip;index"`
	Jabatan         string     `json:"jabatan,omitempty"`
	NomorSK         string     `json:"nomor_sk,omitempty"`
	TanggalSK       string     `json:"tanggal_sk,omitempty"`
	EffectiveFrom   time.Time  `json:"effective_from" gorm:"not null"`
	EffectiveTo     *time.Time `json:"effective_to,omitempty"`
	ReplacedUserID  *int64     `json:"replaced_user_id,omitempty"`
	ReplacedNama    string     `json:"replaced_nama,omitempty"`
	Alasan          string     `json:"alasan,omitempty"`
	CreatedBy       string     `json:"created_by,omitempty"`
	CreatedAt       time.Time  `json:"created_at" gorm:"autoCreateTime"`
}

type OfficialHistoryCreate struct {
	SatkerID       string `json:"satker_id"`
	TahunAnggaran  int    `json:"tahun_anggaran"`
	Role           string `json:"role"`
	UserID         *int64 `json:"user_id,omitempty"`
	Nama           string `json:"nama"`
	NIP            string `json:"nip"`
	Jabatan        string `json:"jabatan,omitempty"`
	NomorSK        string `json:"nomor_sk,omitempty"`
	TanggalSK      string `json:"tanggal_sk,omitempty"`
	EffectiveFrom  string `json:"effective_from,omitempty"` // YYYY-MM-DD
	ReplacedUserID *int64 `json:"replaced_user_id,omitempty"`
	ReplacedNama   string `json:"replaced_nama,omitempty"`
	Alasan         string `json:"alasan,omitempty"`
	CreatedBy      string `json:"created_by,omitempty"`
}
