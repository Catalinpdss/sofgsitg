const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const dotenv = require('dotenv');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';
const OPENROUTER_APP_NAME = process.env.OPENROUTER_APP_NAME || 'Voice Prompt Backend';
const OPENROUTER_SITE_URL = process.env.OPENROUTER_SITE_URL || 'https://localhost';

const JWT_SECRET = process.env.JWT_SECRET || '';
const JWT_TTL = process.env.JWT_TTL || '30d';
const APP_BOOTSTRAP_KEY = process.env.APP_BOOTSTRAP_KEY || '';

if (!OPENROUTER_API_KEY) console.warn('[WARN] OPENROUTER_API_KEY is not set');
if (!JWT_SECRET) console.warn('[WARN] JWT_SECRET is not set');
if (!APP_BOOTSTRAP_KEY) console.warn('[WARN] APP_BOOTSTRAP_KEY is not set');

app.use(helmet());
app.use(cors({ origin: true }));
app.use(express.json({ limit: '1024kb' }));

const deviceTokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
});

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
});

function issueDeviceToken(deviceId, installKey) {
  return jwt.sign({ sub: deviceId, kind: 'device', ik: installKey.slice(0, 32) }, JWT_SECRET, {
    expiresIn: JWT_TTL,
  });
}

function authRequired(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const [type, token] = authHeader.split(' ');
  if (type !== 'Bearer' || !token) return res.status(401).json({ error: 'Missing bearer token' });

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (payload.kind !== 'device') return res.status(401).json({ error: 'Invalid token type' });
    req.device = payload;
    return next();
  } catch (_err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function healthHandler(_req, res) {
  res.json({ ok: true, model: OPENROUTER_MODEL });
}

function deviceTokenHandler(req, res) {
  const bootstrap = req.header('X-App-Bootstrap') || '';
  if (!APP_BOOTSTRAP_KEY || bootstrap !== APP_BOOTSTRAP_KEY) {
    return res.status(401).json({ error: 'Invalid bootstrap key' });
  }

  if (!JWT_SECRET) {
    return res.status(500).json({ error: 'JWT is not configured on server' });
  }

  const deviceId = String(req.body?.device_id || '').trim();
  const installKey = String(req.body?.install_key || '').trim();

  if (!deviceId || deviceId.length < 10) return res.status(400).json({ error: 'Invalid device_id' });
  if (!installKey || installKey.length < 24) return res.status(400).json({ error: 'Invalid install_key' });

  const token = issueDeviceToken(deviceId, installKey);
  return res.json({ token });
}

async function chatHandler(req, res) {
  const text = String(req.body?.text || '').trim();
  const contextPrompt = String(req.body?.context_prompt || '').trim();

  if (!OPENROUTER_API_KEY) return res.status(500).json({ error: 'OPENROUTER_API_KEY is not set' });
  if (!text) return res.status(400).json({ error: 'text is empty' });
  if (contextPrompt.length > 120000) return res.status(400).json({ error: 'context_prompt is too large' });

  const messages = [];

  if (contextPrompt) {
    messages.push({
      role: 'system',
      content:
        'Ты юридический/технический ассистент. Отвечай на русском. Используй ТОЛЬКО информацию из предоставленного контекста. Если данных в контексте не хватает, явно напиши, что в контексте нет нужной нормы.',
    });
    messages.push({ role: 'system', content: `Контекст:\n${contextPrompt}` });
  } else {
    messages.push({ role: 'system', content: 'Отвечай кратко и по делу на русском языке.' });
  }

  messages.push({ role: 'user', content: text });

  const payload = {
    model: OPENROUTER_MODEL,
    messages,
    temperature: 0.2,
    max_tokens: 450,
  };

  try {
    const response = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': OPENROUTER_SITE_URL,
        'X-Title': OPENROUTER_APP_NAME,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const details = await response.text();
      return res.status(502).json({ error: `OpenRouter HTTP ${response.status}`, details: details.slice(0, 250) });
    }

    const data = await response.json();
    const answer = data?.choices?.[0]?.message?.content?.trim();
    if (!answer) return res.status(502).json({ error: 'Invalid OpenRouter response format' });

    return res.json({ answer });
  } catch (err) {
    return res.status(502).json({ error: 'OpenRouter request failed', details: String(err) });
  }
}

app.get('/ping', (_req, res) => res.json({ ok: true, ts: Date.now() }));
app.get('/api/ping', (_req, res) => res.json({ ok: true, ts: Date.now() }));

app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

app.post('/device/token', deviceTokenLimiter, deviceTokenHandler);
app.post('/api/device/token', deviceTokenLimiter, deviceTokenHandler);

app.post('/chat', chatLimiter, authRequired, chatHandler);
app.post('/api/chat', chatLimiter, authRequired, chatHandler);

app.listen(PORT, () => {
  console.log(`Backend running on port ${PORT}`);
});
