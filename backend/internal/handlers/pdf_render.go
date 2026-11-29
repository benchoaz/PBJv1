package handlers

import (
	"bytes"
	"io"
	"net/http"
	"os"
	"time"
)

// RenderPDF forwards HTML payload to pbj-survey-service (Chromium Puppeteer)
// and streams back a native vector PDF binary.
func RenderPDF(w http.ResponseWriter, r *http.Request) {
	setCORSHeaders(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}

	bodyBytes, err := io.ReadAll(io.LimitReader(r.Body, 50*1024*1024))
	if err != nil {
		writeError(w, http.StatusBadRequest, "Gagal membaca body request")
		return
	}

	surveyURL := os.Getenv("SURVEY_SERVICE_URL")
	if surveyURL == "" {
		surveyURL = "http://localhost:3001"
	}

	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Post(surveyURL+"/render-pdf", "application/json", bytes.NewReader(bodyBytes))
	if err != nil {
		writeError(w, http.StatusBadGateway, "Gagal menghubungi layanan PDF Chromium: "+err.Error())
		return
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		writeError(w, http.StatusBadGateway, "Gagal membaca hasil PDF: "+err.Error())
		return
	}

	if resp.StatusCode != http.StatusOK {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(resp.StatusCode)
		w.Write(respBytes)
		return
	}

	w.Header().Set("Content-Type", "application/pdf")
	w.WriteHeader(http.StatusOK)
	w.Write(respBytes)
}
