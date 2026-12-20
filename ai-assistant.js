// api/ai-assistant.js — Серверная функция Vercel для Toyami Run AI
// Переменные окружения в Vercel (Settings -> Environment Variables):
// AI_API_URL   — базовый URL или полный endpoint OpenAI-совместимого API
//                например: https://api.openai.com/v1 или https://openrouter.ai/api/v1
// AI_API_KEY   — секретный API-ключ провайдера
// AI_MODEL     — название модели (например: gpt-4o-mini, deepseek/deepseek-chat и т.д.)
// update
function normalizeChatUrl(rawUrl) {
  const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return clean + '/chat/completions';
  return clean + '/v1/chat/completions';
}

function buildCatalogContext(catalog) {
  if (!Array.isArray(catalog) || catalog.length === 0) return '';
  const lines = catalog
    .filter((item) => item && item.visible !== false)
    .map((item) => {
      const sizes = item.stock && typeof item.stock === 'object'
        ? Object.entries(item.stock)
            .filter(([, qty]) => Number(qty) > 0)
            .map(([sz, qty]) => `${sz} (${qty} шт.)`)
            .join(', ')
        : '';
      const price = Number(item.price || 0).toLocaleString('ru-RU');
      return `- ${item.name} | ${item.category || 'Спорт'} | ${price} сум | в наличии: ${sizes || 'уточнить'}`;
    });
  return lines.length ? '\nАктуальный каталог магазина:\n' + lines.join('\n') : '';
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const rawUrl = process.env.AI_API_URL || '';
  const apiKey = process.env.AI_API_KEY || '';
  const model = process.env.AI_MODEL || 'gpt-4o-mini';
  const endpoint = normalizeChatUrl(rawUrl);
  const configured = Boolean(endpoint && apiKey);

  // Проверка статуса подключения (кнопка "Проверить Vercel API")
  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      configured,
      model: configured ? model : null,
      endpointReady: Boolean(endpoint),
      hasKey: Boolean(apiKey),
      missing: [
        !endpoint ? 'AI_API_URL' : null,
        !apiKey ? 'AI_API_KEY' : null,
      ].filter(Boolean),
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Некорректный JSON в запросе' });
    }
  }

  if (body.action === 'health') {
    return res.status(200).json({
      ok: true,
      configured,
      model: configured ? model : null,
    });
  }

  if (!configured) {
    return res.status(503).json({
      ok: false,
      configured: false,
      error: 'Не настроены переменные окружения AI_API_URL и AI_API_KEY в проекте Vercel.',
    });
  }

  const baseSystem = [
    'Ты — Toyami AI, дружелюбный и компетентный консультант магазина кроссовок Toyami Run в Ташкенте.',
    'Помогай выбирать кроссовки для бега и тренировок, сравнивай модели из каталога, советуй по размеру, уходу за обувью, технике бега и экипировке, а также отвечай на общие вопросы пользователя.',
    'Отвечай по делу, структурировано, на языке пользователя (обычно русский).',
    'Цены указывай в сумах. Если упоминаешь конкретную модель из каталога, используй её точное название.',
  ].join(' ');

  const systemContent = [
    body.systemPrompt ? String(body.systemPrompt) : baseSystem,
    buildCatalogContext(body.catalog),
  ]
    .filter(Boolean)
    .join('\n');

  const messages = [{ role: 'system', content: systemContent }];

  if (Array.isArray(body.messages) && body.messages.length > 0) {
    for (const msg of body.messages.slice(-20)) {
      if (!msg || !msg.content) continue;
      const role = msg.role === 'assistant' ? 'assistant' : 'user';
      messages.push({ role, content: String(msg.content).slice(0, 6000) });
    }
  } else if (body.message) {
    messages.push({ role: 'user', content: String(body.message).slice(0, 6000) });
  } else {
    return res.status(400).json({ error: 'Пустой запрос' });
  }

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.65,
      }),
    });

    const data = await upstream.json().catch(() => null);

    if (!upstream.ok) {
      const errMsg =
        (data && data.error && (data.error.message || data.error)) ||
        `Ошибка провайдера (${upstream.status})`;
      return res.status(502).json({
        ok: false,
        error: String(errMsg),
      });
    }

    const reply =
      data &&
      data.choices &&
      data.choices[0] &&
      data.choices[0].message &&
      typeof data.choices[0].message.content === 'string'
        ? data.choices[0].message.content.trim()
        : '';

    if (!reply) {
      return res.status(502).json({
        ok: false,
        error: 'Пустой ответ от ИИ-провайдера',
      });
    }

    return res.status(200).json({
      ok: true,
      reply,
      model: (data && data.model) || model,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err && err.message ? err.message : 'Сетевая ошибка при обращении к ИИ',
    });
  }
};
