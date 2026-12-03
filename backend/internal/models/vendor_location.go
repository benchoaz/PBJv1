package models

import "time"

type VendorLocation struct {
	ID          uint      `gorm:"primaryKey;autoIncrement" json:"id"`
	VendorName  string    `gorm:"uniqueIndex;not null" json:"vendor_name"`
	Subdistrict string    `gorm:"not null" json:"subdistrict"`
	PostalCode  string    `json:"postal_code,omitempty"`
	Province    string    `json:"province,omitempty"`
	City        string    `json:"city,omitempty"`
	VendorType  string    `json:"vendor_type,omitempty"`
	Lat         float64   `json:"lat,omitempty"`
	Lng         float64   `json:"lng,omitempty"`
	UpdatedAt   time.Time `gorm:"autoUpdateTime" json:"updated_at"`
}
