package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"gorm.io/gorm"
)

// providerOrder defines the priority order for fallback across all 8 supported engines
var providerOrder = []string{"gemini", "groq", "openai", "anthropic", "deepseek", "mistral", "cohere", "ollama"}

// AIKeyEntry holds a provider name and its API key (or base URL for Ollama)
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
		if key, ok := keysMap[prov]; ok && strings.TrimSpace(key) != "" {
			entries = append(entries, AIKeyEntry{Provider: prov, Key: strings.TrimSpace(key)})
		}
	}
	return entries
}

// getAIKeysFromDB reads and merges all available AI keys from the database settings.
// Priority order: satker-specific keys -> global admin keys -> other satker keys.
func getAIKeysFromDB(db *gorm.DB, satkerId ...string) []AIKeyEntry {
	if db == nil {
		return nil
	}

	var merged []AIKeyEntry
	seen := make(map[string]bool)
	appendUnique := func(entries []AIKeyEntry) {
		for _, e := range entries {
			dedupKey := e.Provider + "::" + e.Key
			if !seen[dedupKey] {
				seen[dedupKey] = true
				merged = append(merged, e)
			}
		}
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
		if err := db.Table("app_settings").Select("value").Where("key = ?", settingKey).First(&setting).Error; err == nil {
			appendUnique(parseAIKeysMap(setting.Value))
		}
	}

	// Merge any satker-specific keys saved by PPK/PP users as additional backup
	var satkerSettings []struct {
		Value string
	}
	if err := db.Table("app_settings").Select("value").Where("key LIKE ? AND value <> '' AND value <> '{}'", "ocr_api_keys_satker_%").Find(&satkerSettings).Error; err == nil {
		for _, s := range satkerSettings {
			appendUnique(parseAIKeysMap(s.Value))
		}
	}

	return merged
}

// callSingleAIProvider calls only the specified provider+key without falling back to other providers.
// Used for strict API key connection testing.
func callSingleAIProvider(provider, key, prompt string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "gemini":
		return callGeminiAPI(key, prompt)
	case "groq":
		return callGroqCompatAPI(key, prompt)
	case "deepseek":
		return callDeepSeekAPI(key, prompt)
	case "openai":
		return callOpenAIAPI(key, prompt)
	case "anthropic":
		return callAnthropicAPI(key, prompt)
	case "mistral":
		return callMistralAPI(key, prompt)
	case "cohere":
		return callCohereAPI(key, prompt)
	case "ollama":
		return callOllamaAPI(key, prompt)
	default:
		return "", fmt.Errorf("provider AI tidak dikenal: %s", provider)
	}
}

// callAIWithFallback tries each available AI provider in order until one succeeds.
// It merges requested provider+key, all DB-stored keys (satker + global), and env keys.
func callAIWithFallback(db *gorm.DB, requestedProvider, requestedKey, prompt string) (string, error) {
	var providers []AIKeyEntry
	seen := make(map[string]bool)
	addCandidate := func(prov, key string) {
		prov = strings.ToLower(strings.TrimSpace(prov))
		key = strings.TrimSpace(key)
		if prov == "" || key == "" {
			return
		}
		dedup := prov + "::" + key
		if !seen[dedup] {
			seen[dedup] = true
			providers = append(providers, AIKeyEntry{Provider: prov, Key: key})
		}
	}

	// 1. Requested provider+key first
	addCandidate(requestedProvider, requestedKey)

	// 2. All DB-stored keys (merged satker + global + backup satker)
	if db != nil {
		for _, dbKey := range getAIKeysFromDB(db) {
			addCandidate(dbKey.Provider, dbKey.Key)
		}
	}

	// 3. Environment variables as final fallback
	envMap := map[string]string{
		"gemini":    "GEMINI_API_KEY",
		"groq":      "GROQ_API_KEY",
		"openai":    "OPENAI_API_KEY",
		"anthropic": "ANTHROPIC_API_KEY",
		"deepseek":  "DEEPSEEK_API_KEY",
		"mistral":   "MISTRAL_API_KEY",
		"cohere":    "COHERE_API_KEY",
		"ollama":    "OLLAMA_URL",
	}
	for _, prov := range providerOrder {
		if envVal := os.Getenv(envMap[prov]); envVal != "" {
			addCandidate(prov, envVal)
		}
	}

	if len(providers) == 0 {
		return "", fmt.Errorf("tidak ada AI API key tersedia. Silakan atur di menu Pemindai Dokumen (AI)")
	}

	var errs []string
	for _, p := range providers {
		log.Printf("[AI Fallback] Mencoba provider: %s", p.Provider)
		result, err := callSingleAIProvider(p.Provider, p.Key, prompt)
		if err == nil && strings.TrimSpace(result) != "" {
			log.Printf("[AI Fallback] Berhasil dengan provider: %s", p.Provider)
			return result, nil
		}
		log.Printf("[AI Fallback] Provider %s gagal: %v", p.Provider, err)
		errs = append(errs, fmt.Sprintf("%s: %v", p.Provider, err))
	}

	return "", fmt.Errorf("semua AI provider gagal (%s)", strings.Join(errs, " | "))
}

func callModelsWithFallback(url string, models []string, apiKey, prompt string) (string, error) {
	var lastErr error
	for _, model := range models {
		res, err := callOpenAICompatibleAPI(url, model, apiKey, prompt)
		if err == nil && strings.TrimSpace(res) != "" {
			return res, nil
		}
		lastErr = err
	}
	return "", lastErr
}

// callGroqCompatAPI calls Groq Cloud with model fallback (without brittle json_object enforcement)
func callGroqCompatAPI(apiKey, prompt string) (string, error) {
	return callModelsWithFallback(
		"https://api.groq.com/openai/v1/chat/completions",
		[]string{"llama-3.3-70b-versatile", "llama-3.1-8b-instant"},
		apiKey,
		prompt,
	)
}

// callDeepSeekAPI calls the DeepSeek Chat API
func callDeepSeekAPI(apiKey, prompt string) (string, error) {
	return callModelsWithFallback(
		"https://api.deepseek.com/v1/chat/completions",
		[]string{"deepseek-chat"},
		apiKey,
		prompt,
	)
}

// callOpenAIAPI calls the OpenAI Chat Completions API
func callOpenAIAPI(apiKey, prompt string) (string, error) {
	return callModelsWithFallback(
		"https://api.openai.com/v1/chat/completions",
		[]string{"gpt-4o-mini", "gpt-4.1-mini"},
		apiKey,
		prompt,
	)
}

// callCohereAPI calls Cohere's OpenAI-compatible endpoint with current models
func callCohereAPI(apiKey, prompt string) (string, error) {
	return callModelsWithFallback(
		"https://api.cohere.com/compatibility/v1/chat/completions",
		[]string{"command-a-03-2025", "command-r-plus-08-2024", "command-r-08-2024"},
		apiKey,
		prompt,
	)
}

// callMistralAPI calls Mistral AI's Chat Completions API with model fallback
func callMistralAPI(apiKey, prompt string) (string, error) {
	return callModelsWithFallback(
		"https://api.mistral.ai/v1/chat/completions",
		[]string{"mistral-small-latest", "mistral-large-latest", "open-mistral-nemo"},
		apiKey,
		prompt,
	)
}

// callAnthropicAPI calls Anthropic's Messages API with model fallback
func callAnthropicAPI(apiKey, prompt string) (string, error) {
	models := []string{"claude-sonnet-4-20250514", "claude-3-5-sonnet-latest", "claude-3-5-haiku-latest"}
	client := &http.Client{Timeout: 30 * time.Second}
	var lastErr error

	for _, model := range models {
		body := map[string]interface{}{
			"model":      model,
			"max_tokens": 2048,
			"messages": []map[string]string{
				{"role": "user", "content": prompt},
			},
		}
		bodyBytes, _ := json.Marshal(body)
		req, err := http.NewRequest("POST", "https://api.anthropic.com/v1/messages", bytes.NewReader(bodyBytes))
		if err != nil {
			lastErr = err
			continue
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("x-api-key", apiKey)
		req.Header.Set("anthropic-version", "2023-06-01")

		resp, err := client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		respBytes, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil {
			lastErr = err
			continue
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
			lastErr = fmt.Errorf("parse error: %v", err)
			continue
		}
		if antResp.Error != nil {
			lastErr = fmt.Errorf("Anthropic error: %s", antResp.Error.Message)
			continue
		}
		if len(antResp.Content) == 0 || antResp.Content[0].Text == "" {
			lastErr = fmt.Errorf("no response from Anthropic")
			continue
		}
		return antResp.Content[0].Text, nil
	}
	return "", lastErr
}

// callOllamaAPI calls a local Ollama instance by auto-discovering the first available model
func callOllamaAPI(baseURL, prompt string) (string, error) {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if baseURL == "" {
		baseURL = "http://localhost:11434"
	}

	client := &http.Client{Timeout: 30 * time.Second}
	model := "llama3.2"

	// Discover installed models
	tagsReq, err := http.NewRequest("GET", baseURL+"/api/tags", nil)
	if err == nil {
		tagsClient := &http.Client{Timeout: 4 * time.Second}
		if tagsResp, err := tagsClient.Do(tagsReq); err == nil {
			defer tagsResp.Body.Close()
			if tagsResp.StatusCode == http.StatusOK {
				var tagsData struct {
					Models []struct {
						Name string `json:"name"`
					} `json:"models"`
				}
				if b, err := io.ReadAll(tagsResp.Body); err == nil {
					if json.Unmarshal(b, &tagsData) == nil && len(tagsData.Models) > 0 {
						model = tagsData.Models[0].Name
					}
				}
			}
		}
	}

	body := map[string]interface{}{
		"model":  model,
		"prompt": prompt,
		"stream": false,
	}
	bodyBytes, _ := json.Marshal(body)
	req, err := http.NewRequest("POST", baseURL+"/api/generate", bytes.NewReader(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("Ollama status %d: %s", resp.StatusCode, string(respBytes[:min(200, len(respBytes))]))
	}

	var ollamaResp struct {
		Response string `json:"response"`
		Error    string `json:"error"`
	}
	if err := json.Unmarshal(respBytes, &ollamaResp); err != nil {
		return "", fmt.Errorf("Ollama parse error: %v", err)
	}
	if ollamaResp.Error != "" {
		return "", fmt.Errorf("Ollama error: %s", ollamaResp.Error)
	}
	if strings.TrimSpace(ollamaResp.Response) == "" {
		return "", fmt.Errorf("empty response from Ollama")
	}
	return ollamaResp.Response, nil
}
