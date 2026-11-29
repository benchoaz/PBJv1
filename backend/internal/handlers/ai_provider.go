package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"

	"gorm.io/gorm"
)

// providerOrder defines the priority order for fallback
var providerOrder = []string{"gemini", "groq", "openai", "anthropic", "deepseek", "mistral", "cohere"}

// AIKeyEntry holds a provider name and its API key
type AIKeyEntry struct {
	Provider string
	Key      string
}

func parseAIKeysMap(raw string) []AIKeyEntry {
	if raw == "" {
		return nil
	}
	var keysMap map[string]string
	if err := json.Unmarshal([]byte(raw), &keysMap); err != nil {
		return nil
	}
	var entries []AIKeyEntry
	for _, prov := range providerOrder {
		if key, ok := keysMap[prov]; ok && key != "" {
			entries = append(entries, AIKeyEntry{Provider: prov, Key: key})
		}
	}
	return entries
}

// getAIKeysFromDB reads all available AI keys from the database settings.
// It tries satker-specific key first (if satkerId provided), then global admin key,
// then any satker-specific key stored in app_settings.
func getAIKeysFromDB(db *gorm.DB, satkerId ...string) []AIKeyEntry {
	if db == nil {
		return nil
	}

	tryKeys := []string{}
	if len(satkerId) > 0 && satkerId[0] != "" {
		tryKeys = append(tryKeys, "ocr_api_keys_satker_"+satkerId[0])
	}
	tryKeys = append(tryKeys, "ocr_api_keys")

	for _, settingKey := range tryKeys {
		var setting struct {
			Value string
		}
		if err := db.Table("app_settings").Select("value").Where("key = ?", settingKey).First(&setting).Error; err != nil {
			continue
		}
		if entries := parseAIKeysMap(setting.Value); len(entries) > 0 {
			return entries
		}
	}

	// Fallback: check any satker-specific key saved by PPK/PP users
	var satkerSettings []struct {
		Value string
	}
	if err := db.Table("app_settings").Select("value").Where("key LIKE ? AND value <> '' AND value <> '{}'", "ocr_api_keys_satker_%").Find(&satkerSettings).Error; err == nil {
		for _, s := range satkerSettings {
			if entries := parseAIKeysMap(s.Value); len(entries) > 0 {
				return entries
			}
		}
	}

	return nil
}

// callAIWithFallback tries each available AI provider in order until one succeeds.
// It accepts an optional requestedProvider to try first.
// db is used to fetch stored API keys from the database.
func callAIWithFallback(db *gorm.DB, requestedProvider, requestedKey, prompt string) (string, error) {
	// Build list of providers to try
	var providers []AIKeyEntry

	// If a specific provider+key was requested, try it first
	if requestedProvider != "" && requestedKey != "" {
		providers = append(providers, AIKeyEntry{Provider: requestedProvider, Key: requestedKey})
	}

	// Add DB-stored keys as fallback options
	if db != nil {
		dbKeys := getAIKeysFromDB(db)
		for _, dbKey := range dbKeys {
			// Avoid duplicating the explicitly requested provider
			if dbKey.Provider != requestedProvider {
				providers = append(providers, dbKey)
			}
		}
	}

	// Add environment variable keys as final fallback if not already listed
	hasProvider := func(name string) bool {
		for _, p := range providers {
			if p.Provider == name {
				return true
			}
		}
		return false
	}
	if envGem := os.Getenv("GEMINI_API_KEY"); envGem != "" && !hasProvider("gemini") {
		providers = append(providers, AIKeyEntry{Provider: "gemini", Key: envGem})
	}
	if envGroq := os.Getenv("GROQ_API_KEY"); envGroq != "" && !hasProvider("groq") {
		providers = append(providers, AIKeyEntry{Provider: "groq", Key: envGroq})
	}

	if len(providers) == 0 {
		return "", fmt.Errorf("tidak ada AI API key tersedia. Silakan atur di menu Pemindai Dokumen (AI) → Pengaturan Kunci API")
	}

	// Try each provider in order
	var lastErr error
	for _, p := range providers {
		log.Printf("[AI Fallback] Mencoba provider: %s", p.Provider)
		var result string
		var err error

		switch p.Provider {
		case "gemini":
			result, err = callGeminiAPI(p.Key, prompt)
		case "groq":
			result, err = callGroqAPI(p.Key, prompt)
		case "deepseek":
			result, err = callDeepSeekAPI(p.Key, prompt)
		case "openai":
			result, err = callOpenAIAPI(p.Key, prompt)
		case "anthropic":
			result, err = callAnthropicAPI(p.Key, prompt)
		case "mistral":
			result, err = callMistralAPI(p.Key, prompt)
		case "cohere":
			result, err = callCohereAPI(p.Key, prompt)
		default:
			// Unknown provider, skip
			continue
		}

		if err == nil && result != "" {
			log.Printf("[AI Fallback] Berhasil dengan provider: %s", p.Provider)
			return result, nil
		}
		log.Printf("[AI Fallback] Provider %s gagal: %v", p.Provider, err)
		lastErr = err
	}

	return "", fmt.Errorf("semua AI provider gagal. Error terakhir: %v", lastErr)
}

// callDeepSeekAPI calls the DeepSeek Chat API (compatible with OpenAI format)
func callDeepSeekAPI(apiKey, prompt string) (string, error) {
	return callOpenAICompatibleAPI("https://api.deepseek.com/v1/chat/completions", "deepseek-chat", apiKey, prompt)
}

// callOpenAIAPI calls the OpenAI Chat Completions API
func callOpenAIAPI(apiKey, prompt string) (string, error) {
	return callOpenAICompatibleAPI("https://api.openai.com/v1/chat/completions", "gpt-4o-mini", apiKey, prompt)
}

// callCohereAPI calls Cohere's Command model
func callCohereAPI(apiKey, prompt string) (string, error) {
	return callOpenAICompatibleAPI("https://api.cohere.com/compatibility/v1/chat/completions", "command-r-plus", apiKey, prompt)
}

// callMistralAPI calls Mistral AI's Chat Completions API
func callMistralAPI(apiKey, prompt string) (string, error) {
	return callOpenAICompatibleAPI("https://api.mistral.ai/v1/chat/completions", "mistral-small-latest", apiKey, prompt)
}

// callAnthropicAPI calls Anthropic's Messages API
func callAnthropicAPI(apiKey, prompt string) (string, error) {
	body := map[string]interface{}{
		"model":      "claude-3-5-sonnet-latest",
		"max_tokens": 2048,
		"messages": []map[string]string{
			{"role": "user", "content": prompt},
		},
	}
	bodyBytes, _ := json.Marshal(body)
	req, err := http.NewRequest("POST", "https://api.anthropic.com/v1/messages", bytes.NewReader(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", apiKey)
	req.Header.Set("anthropic-version", "2023-06-01")

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}

	var antResp struct {
		Content []struct {
			Text string `json:"text"`
		} `json:"content"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(respBytes, &antResp); err != nil {
		return "", fmt.Errorf("parse error: %v", err)
	}
	if antResp.Error != nil {
		return "", fmt.Errorf("Anthropic error: %s", antResp.Error.Message)
	}
	if len(antResp.Content) == 0 || antResp.Content[0].Text == "" {
		return "", fmt.Errorf("no response from Anthropic")
	}
	return antResp.Content[0].Text, nil
}
