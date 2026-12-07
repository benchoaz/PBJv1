const fs = require('fs');
const path = require('path');
const http = require('http');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'bot-ai-config.json');

let runtimeBotUsername = process.env.TELEGRAM_BOT_USERNAME || '';

function setBotUsername(username) {
  if (username) runtimeBotUsername = String(username).replace(/^@/, '');
}

function getBotAiConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        provider: parsed.provider || 'openai',
        apiKey: parsed.apiKey || process.env.AI_API_KEY || '',
        model: parsed.model || process.env.AI_MODEL || 'gpt-4o-mini',
        apiUrl: parsed.apiUrl || process.env.AI_API_URL || 'https://api.openai.com/v1/chat/completions',
        updatedAt: parsed.updatedAt || null,
      };
    }
  } catch {
    // Fallback to env if file is unreadable
  }
  return {
    provider: 'openai',
    apiKey: process.env.AI_API_KEY || '',
    model: process.env.AI_MODEL || 'gpt-4o-mini',
    apiUrl: process.env.AI_API_URL || 'https://api.openai.com/v1/chat/completions',
    updatedAt: null,
  };
}

function saveBotAiConfig({ provider, apiKey, model, apiUrl }) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const current = getBotAiConfig();
  const next = {
    provider: provider || current.provider || 'openai',
    apiKey: typeof apiKey === 'string' ? apiKey.trim() : current.apiKey,
    model: (model || current.model || 'gpt-4o-mini').trim(),
    apiUrl: (apiUrl || current.apiUrl || 'https://api.openai.com/v1/chat/completions').trim(),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function maskKey(key) {
  if (!key || key.length < 10) return key ? '****' : '';
  return `${key.slice(0, 7)}...${key.slice(-4)}`;
}

function startConfigServer() {
  const port = Number(process.env.BOT_CONFIG_PORT) || 3002;
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-user-role, x-user-id, x-satker-id, *');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/api/bot-ai-config' && req.method === 'GET') {
      const cfg = getBotAiConfig();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          provider: cfg.provider,
          hasKey: Boolean(cfg.apiKey),
          maskedKey: maskKey(cfg.apiKey),
          model: cfg.model,
          apiUrl: cfg.apiUrl,
          updatedAt: cfg.updatedAt,
          botUsername: runtimeBotUsername,
        })
      );
      return;
    }

    if (req.url === '/api/bot-ai-config' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        try {
          const payload = JSON.parse(body || '{}');
          const saved = saveBotAiConfig(payload);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              provider: saved.provider,
              hasKey: Boolean(saved.apiKey),
              maskedKey: maskKey(saved.apiKey),
              model: saved.model,
              apiUrl: saved.apiUrl,
              updatedAt: saved.updatedAt,
            })
          );
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(port, () => {
    console.log(`Bot AI Config server listening on port ${port}`);
  });
  return server;
}

module.exports = { getBotAiConfig, saveBotAiConfig, startConfigServer, setBotUsername };
