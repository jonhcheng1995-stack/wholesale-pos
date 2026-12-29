const express = require('express');
const { db } = require('../db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const DEFAULT_OPENAI_MODEL = 'qwen-vl-max';
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

// Simple per-user scan rate limiter (30 scans / 10 min)
const scanBuckets = new Map();
const SCAN_LIMIT = 30;
const SCAN_WINDOW_MS = 10 * 60 * 1000;

function checkScanRateLimit(userId) {
  const now = Date.now();
  const bucket = scanBuckets.get(userId);
  if (!bucket || now - bucket.startAt >= SCAN_WINDOW_MS) {
    scanBuckets.set(userId, { count: 1, startAt: now });
    return true;
  }
  if (bucket.count >= SCAN_LIMIT) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function roundMoney(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function roundQty(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 1000) / 1000;
}

function getMeta(key) {
  const row = db.prepare('SELECT value FROM system_meta WHERE key = ?').get(key);
  return row ? String(row.value) : '';
}

function setMeta(key, value) {
  db.prepare('INSERT OR REPLACE INTO system_meta (key, value) VALUES (?, ?)').run(
    key,
    String(value ?? '')
  );
}

function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}****`;
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

function getAiConfig() {
  const dbProvider = getMeta('ai_provider');
  const dbApiKey = getMeta('ai_api_key');
  const dbModel = getMeta('ai_model');
  const dbBaseUrl = getMeta('ai_base_url');

  const provider =
    (dbProvider || process.env.AI_PROVIDER || 'gemini').toLowerCase() === 'openai'
      ? 'openai'
      : 'gemini';

  const envKey =
    provider === 'gemini'
      ? process.env.GEMINI_API_KEY || process.env.AI_API_KEY || ''
      : process.env.OPENAI_API_KEY || process.env.AI_API_KEY || '';

  const apiKey = (dbApiKey || envKey || '').trim();

  const defaultModel = provider === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL;
  const model = (dbModel || process.env.AI_MODEL || defaultModel).trim() || defaultModel;

  const envBase =
    provider === 'gemini'
      ? process.env.AI_BASE_URL || ''
      : process.env.OPENAI_BASE_URL || process.env.AI_BASE_URL || '';
  const baseUrl = (dbBaseUrl || envBase || '').trim();

  return {
    provider,
    apiKey,
    model,
    baseUrl,
    enabled: Boolean(apiKey),
    source: dbApiKey ? 'web' : envKey ? 'env' : 'none',
  };
}

const BILL_JSON_SCHEMA = {
  type: 'object',
  properties: {
    customer_name: {
      type: 'string',
      description: '识别到的客户/购货单位名称，未出现则填空字符串',
    },
    matched_customer_id: {
      type: ['integer', 'null'],
      description: '若能匹配参考客户库中的客户，填对应 id，否则为 null',
    },
    business_date: {
      type: 'string',
      description: '单据业务日期 YYYY-MM-DD，若图片未写明日期则填空字符串',
    },
    delivery_method: {
      type: 'string',
      description: '发货方式：仅填 "自提"、"配送" 或空字符串',
    },
    rounding_amount: {
      type: 'number',
      description: '抹零/优惠金额（非负数），未提及则填 0',
    },
    remark: {
      type: 'string',
      description: '单据备注或送货时间/地址要求，未提及则填空字符串',
    },
    items: {
      type: 'array',
      description: '识别到的商品明细列表',
      items: {
        type: 'object',
        properties: {
          raw_name: {
            type: 'string',
            description: '图片上的原始商品文字或编号',
          },
          matched_product_id: {
            type: ['integer', 'null'],
            description: '若与参考商品库匹配，填对应 id，否则填 null',
          },
          product_code: {
            type: 'string',
            description: '商品编号，未识别到可留空',
          },
          product_name: {
            type: 'string',
            description: '规范化后的商品名称',
          },
          qty: {
            type: 'number',
            description: '数量/重量（支持小数，如 126.5；若图片未写数量则填 1）',
          },
          unit_price: {
            type: ['number', 'null'],
            description: '单价（元）；仅当图片明确写了单价时填写，否则填 null',
          },
          line_amount: {
            type: ['number', 'null'],
            description: '该行总金额（元）；若图片写了金额则填写，否则填 null',
          },
          note: {
            type: 'string',
            description: '该行特别说明或模糊提示，没有则填空字符串',
          },
        },
        required: ['raw_name', 'product_name', 'qty'],
      },
    },
    warnings: {
      type: 'array',
      description: '识别过程中的不确定提示（例如某行手写较模糊需要人工核对）',
      items: { type: 'string' },
    },
  },
  required: ['items'],
};

const SYSTEM_PROMPT = [
  '你是一名专业且严谨的中国农贸/冻品/生鲜批发开单识别助手。',
  '你的任务是从用户上传的手写报货单、微信聊天报货截图、磅单、或纸质旧销售单图片中，精准提取开单信息，并尽量匹配用户提供的【商品库】和【客户库】。',
  '规则：',
  '1. 数量支持小数（如 126.5、35.2），遇到“半斤”记为 0.5，“两斤半”记为 2.5，不要把重量单位（斤/公斤/kg/件/箱）混进数字里。',
  '2. 如果图片上的商品称呼有简写、别名或错别字（如“圆提”对应“圆蹄”，“连头腩”对应“连头腩肉”，“骨头”对应“骨”），请优先匹配参考【商品库】中最合理的商品并填入其 matched_product_id、product_code 和 product_name。',
  '3. 如果图片上明确写了单价，把单价填入 unit_price；如果图片只写了数量没写单价，unit_price 必须填 null（后端会自动从商品库补齐默认单价），切勿编造单价。',
  '4. 如果图片上出现了参考商品库里没有的新商品，仍然要如实提取 raw_name、product_name、qty、unit_price，并将 matched_product_id 设为 null。',
  '5. 不要把“合计/总计/实收/抹零”当成商品行；若某些手写字迹模糊，请在 warnings 中简短提醒人工核对。',
  '6. 仅输出严格合法的 JSON 对象，不要包含多余解释。',
].join('\n');

function buildUserPrompt(products, customers, extraHint) {
  const prodLines = products
    .slice(0, 200)
    .map((p) => `- id:${p.id} | 编号:${p.code} | 名称:${p.name} | 默认单价:${p.default_price}`)
    .join('\n');

  const custLines = customers
    .slice(0, 120)
    .map((c) => `- id:${c.id} | 名称:${c.name}${c.phone ? ` | 电话:${c.phone}` : ''}`)
    .join('\n');

  return [
    '请识别这张图片中的批发报货/销售单内容，并返回严格符合要求的 JSON。',
    extraHint ? `用户补充说明：${extraHint}` : '',
    '',
    '【当前店铺参考商品库】',
    prodLines || '（当前商品库为空）',
    '',
    '【当前店铺参考客户库】',
    custLines || '（当前客户库为空）',
    '',
    'JSON 字段格式要求：',
    '{',
    '  "customer_name": "客户名或空字符串",',
    '  "matched_customer_id": 客户id或null,',
    '  "business_date": "YYYY-MM-DD或空字符串",',
    '  "delivery_method": "自提" | "配送" | "",',
    '  "rounding_amount": 0,',
    '  "remark": "备注或空字符串",',
    '  "items": [',
    '    { "raw_name": "原文字", "matched_product_id": 商品id或null, "product_code": "编号", "product_name": "商品名称", "qty": 数量, "unit_price": 单价或null, "line_amount": 行金额或null, "note": "" }',
    '  ],',
    '  "warnings": ["提示"]',
    '}',
  ]
    .filter(Boolean)
    .join('\n');
}

function parseJsonLoose(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    throw new Error('AI 未返回任何识别结果');
  }
  try {
    return JSON.parse(text);
  } catch {
    // Strip markdown code fences or surrounding prose
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('AI 返回格式无法解析，请重试或换一张更清晰的照片');
  }
}

function normalizeMatchText(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[\s/\\\-_.,，。:：()（）【】[\]]+/g, '');
}

function findMatchingProduct(rawItem, products, byId) {
  const aiId = Number(rawItem.matched_product_id);
  if (Number.isInteger(aiId) && byId.has(aiId)) {
    return byId.get(aiId);
  }

  const code = String(rawItem.product_code || '').trim();
  if (code) {
    const exactCode = products.find((p) => p.code.toLowerCase() === code.toLowerCase());
    if (exactCode) return exactCode;
  }

  const candidates = [rawItem.product_name, rawItem.raw_name]
    .map(normalizeMatchText)
    .filter(Boolean);

  for (const cand of candidates) {
    const exact = products.find((p) => normalizeMatchText(p.name) === cand);
    if (exact) return exact;
  }

  // Fuzzy containment match (longest catalog name match wins)
  let best = null;
  let bestScore = 0;
  for (const p of products) {
    const pNorm = normalizeMatchText(p.name);
    if (!pNorm) continue;
    for (const cand of candidates) {
      if (cand.includes(pNorm) || pNorm.includes(cand)) {
        const overlap = Math.min(cand.length, pNorm.length);
        if (overlap > bestScore) {
          bestScore = overlap;
          best = p;
        }
      }
    }
  }
  return best;
}

function findMatchingCustomer(parsed, customers) {
  const aiId = Number(parsed.matched_customer_id);
  if (Number.isInteger(aiId)) {
    const byId = customers.find((c) => c.id === aiId);
    if (byId) return byId;
  }
  const cname = normalizeMatchText(parsed.customer_name);
  if (!cname) return null;

  const exact = customers.find((c) => normalizeMatchText(c.name) === cname);
  if (exact) return exact;

  return (
    customers.find((c) => {
      const n = normalizeMatchText(c.name);
      return n && n !== '散客' && (cname.includes(n) || n.includes(cname));
    }) || null
  );
}

function normalizeAndMatchResult(parsed, products, customers) {
  const productById = new Map(products.map((p) => [p.id, p]));
  const warnings = Array.isArray(parsed.warnings)
    ? parsed.warnings.map((w) => String(w || '').trim()).filter(Boolean)
    : [];

  const matchedCustomer = findMatchingCustomer(parsed, customers);
  const customerName = matchedCustomer
    ? matchedCustomer.name
    : String(parsed.customer_name || '').trim();

  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items = [];
  let unmatchedCount = 0;
  let missingPriceCount = 0;

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const rawName = String(raw.raw_name || raw.product_name || '').trim();
    const matchedProd = findMatchingProduct(raw, products, productById);

    const qtyNum = Number(raw.qty);
    const qty = Number.isFinite(qtyNum) && qtyNum > 0 ? roundQty(qtyNum) : 1;

    const photoPriceNum =
      raw.unit_price !== null && raw.unit_price !== undefined && raw.unit_price !== ''
        ? Number(raw.unit_price)
        : NaN;
    const lineAmtNum =
      raw.line_amount !== null && raw.line_amount !== undefined && raw.line_amount !== ''
        ? Number(raw.line_amount)
        : NaN;

    let unitPrice = 0;
    let priceSource = 'missing';

    if (Number.isFinite(photoPriceNum) && photoPriceNum > 0) {
      unitPrice = roundMoney(photoPriceNum);
      priceSource = 'photo';
    } else if (Number.isFinite(lineAmtNum) && lineAmtNum > 0 && qty > 0) {
      unitPrice = roundMoney(lineAmtNum / qty);
      priceSource = 'computed';
    } else if (matchedProd && Number(matchedProd.default_price) >= 0) {
      unitPrice = roundMoney(matchedProd.default_price);
      priceSource = 'catalog';
    } else {
      unitPrice = 0;
      priceSource = 'missing';
      missingPriceCount += 1;
    }

    const productName = matchedProd
      ? matchedProd.name
      : String(raw.product_name || rawName || '').trim();
    if (!productName) continue;

    if (!matchedProd) unmatchedCount += 1;

    items.push({
      raw_name: rawName || productName,
      matched: Boolean(matchedProd),
      product_id: matchedProd ? matchedProd.id : null,
      product_code: matchedProd ? matchedProd.code : String(raw.product_code || '').trim(),
      product_name: productName,
      default_price: matchedProd ? roundMoney(matchedProd.default_price) : unitPrice,
      qty,
      unit_price: unitPrice,
      line_amount: roundMoney(qty * unitPrice),
      price_source: priceSource,
      note: String(raw.note || '').trim(),
    });
  }

  if (unmatchedCount > 0) {
    warnings.push(`有 ${unmatchedCount} 项商品未在商品库中匹配到，将以临时商品形式填入，可随时修改`);
  }
  if (missingPriceCount > 0) {
    warnings.push(`有 ${missingPriceCount} 项商品单价未识别到且无商品库默认价，填入后请补充单价`);
  }

  const businessDateRaw = String(parsed.business_date || '').trim();
  const businessDate = /^\d{4}-\d{2}-\d{2}$/.test(businessDateRaw) ? businessDateRaw : '';

  const deliveryRaw = String(parsed.delivery_method || '').trim();
  const deliveryMethod = deliveryRaw === '配送' || deliveryRaw === '自提' ? deliveryRaw : '';

  const roundingRaw = Number(parsed.rounding_amount || 0);
  const roundingAmount = Number.isFinite(roundingRaw) && roundingRaw > 0 ? roundMoney(roundingRaw) : 0;

  return {
    customer_id: matchedCustomer ? matchedCustomer.id : null,
    customer_name: customerName,
    customer_matched: Boolean(matchedCustomer),
    business_date: businessDate,
    delivery_method: deliveryMethod,
    rounding_amount: roundingAmount,
    remark: String(parsed.remark || '').trim(),
    items,
    warnings,
  };
}

async function callGeminiVision(cfg, { base64Data, mimeType, userPrompt }) {
  const { GoogleGenAI } = require('@google/genai');
  const httpOptions = { timeout: 60000 };
  if (cfg.baseUrl) {
    httpOptions.baseUrl = cfg.baseUrl.replace(/\/+$/, '');
  }
  const client = new GoogleGenAI({
    apiKey: cfg.apiKey,
    httpOptions,
  });

  const interaction = await client.interactions.create({
    model: cfg.model || DEFAULT_GEMINI_MODEL,
    system_instruction: SYSTEM_PROMPT,
    input: [
      { type: 'text', text: userPrompt },
      { type: 'image', data: base64Data, mime_type: mimeType },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: BILL_JSON_SCHEMA,
    },
    generation_config: {
      temperature: 0.1,
    },
    store: false,
  });

  return interaction.output_text || '';
}

async function callOpenAiCompatibleVision(cfg, { base64Data, mimeType, userPrompt }) {
  const base = (cfg.baseUrl || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: cfg.model || DEFAULT_OPENAI_MODEL,
        temperature: 0.1,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: userPrompt },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${mimeType};base64,${base64Data}`,
                },
              },
            ],
          },
        ],
      }),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || `HTTP ${res.status}`;
      throw new Error(msg);
    }

    const content = data?.choices?.[0]?.message?.content;
    if (Array.isArray(content)) {
      return content.map((c) => c.text || '').join('\n');
    }
    return String(content || '');
  } finally {
    clearTimeout(timer);
  }
}

async function testAiProvider(cfg) {
  if (cfg.provider === 'gemini') {
    const { GoogleGenAI } = require('@google/genai');
    const httpOptions = { timeout: 25000 };
    if (cfg.baseUrl) httpOptions.baseUrl = cfg.baseUrl.replace(/\/+$/, '');
    const client = new GoogleGenAI({ apiKey: cfg.apiKey, httpOptions });
    const interaction = await client.interactions.create({
      model: cfg.model || DEFAULT_GEMINI_MODEL,
      input: '请只回复 OK 两个字母。',
      store: false,
    });
    return (interaction.output_text || 'OK').trim();
  }

  const base = (cfg.baseUrl || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: cfg.model || DEFAULT_OPENAI_MODEL,
        max_tokens: 16,
        messages: [{ role: 'user', content: '请只回复 OK 两个字母。' }],
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error?.message || data?.message || `HTTP ${res.status}`);
    }
    return String(data?.choices?.[0]?.message?.content || 'OK').trim();
  } finally {
    clearTimeout(timer);
  }
}

function formatFriendlyAiError(err) {
  const msg = String(err?.message || err || '');
  if (/abort|timeout/i.test(msg)) {
    return 'AI 识别超时，请检查服务器网络或稍后重试';
  }
  if (/401|403|api.?key|invalid.?key|unauthorized|permission/i.test(msg)) {
    return `AI API Key 无效或无权限，请在「我的 -> AI 拍照识单设置」中核对 Key（${msg.slice(0, 120)}）`;
  }
  if (/429|quota|rate|resource_exhausted/i.test(msg)) {
    return 'AI 接口额度已满或请求过于频繁，请稍后再试';
  }
  if (/not.?found|404|model/i.test(msg)) {
    return `所选模型不可用或接口地址有误，请检查模型名称与 Base URL（${msg.slice(0, 120)}）`;
  }
  return `AI 识别失败：${msg.slice(0, 180) || '未知错误'}`;
}

// Public (authenticated) status check so frontend knows if AI scan is configured
router.get('/status', (req, res) => {
  const cfg = getAiConfig();
  res.json({
    enabled: cfg.enabled,
    provider: cfg.provider,
    model: cfg.model,
  });
});

// Admin-only: read masked AI config
router.get('/config', requireAdmin, (req, res) => {
  const cfg = getAiConfig();
  res.json({
    provider: cfg.provider,
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    hasApiKey: Boolean(cfg.apiKey),
    maskedApiKey: maskApiKey(cfg.apiKey),
    source: cfg.source,
  });
});

// Admin-only: update AI config in SQLite system_meta
router.put('/config', requireAdmin, (req, res) => {
  const body = req.body || {};
  const provider = String(body.provider || 'gemini').toLowerCase() === 'openai' ? 'openai' : 'gemini';
  const defaultModel = provider === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL;
  let model = String(body.model || '').trim() || defaultModel;

  // Automatically replace deprecated legacy Gemini 1.5/2.0/2.5 model names with gemini-helium
  if (provider === 'gemini' && /^gemini-(1\.5|2\.0|2\.5)-/i.test(model)) {
    model = DEFAULT_GEMINI_MODEL;
  }

  const baseUrl = String(body.baseUrl || '').trim();
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
    return res.status(400).json({ error: '自定义接口地址必须以 http:// 或 https:// 开头' });
  }

  setMeta('ai_provider', provider);
  setMeta('ai_model', model);
  setMeta('ai_base_url', baseUrl);

  if (body.clearApiKey === true) {
    setMeta('ai_api_key', '');
  } else if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
    setMeta('ai_api_key', body.apiKey.trim());
  }

  const updated = getAiConfig();
  return res.json({
    provider: updated.provider,
    model: updated.model,
    baseUrl: updated.baseUrl,
    hasApiKey: Boolean(updated.apiKey),
    maskedApiKey: maskApiKey(updated.apiKey),
    source: updated.source,
  });
});

// Admin-only: test configured AI API connection
router.post('/test', requireAdmin, async (req, res) => {
  const cfg = getAiConfig();
  if (!cfg.apiKey) {
    return res.status(400).json({ error: '请先填写并保存 AI API Key' });
  }
  try {
    const reply = await testAiProvider(cfg);
    return res.json({
      ok: true,
      provider: cfg.provider,
      model: cfg.model,
      reply: reply.slice(0, 60),
    });
  } catch (err) {
    return res.status(502).json({ error: formatFriendlyAiError(err) });
  }
});

// Authenticated: scan bill photo & match against current user's isolated catalog
router.post('/scan-bill', async (req, res) => {
  const cfg = getAiConfig();
  if (!cfg.enabled) {
    return res.status(503).json({
      error:
        req.user.role === 'admin'
          ? '尚未配置 AI API Key，请先到「我的 -> AI 拍照识单设置」中填入 Key'
          : '管理员尚未开通 AI 拍照识单功能，请联系管理员配置',
    });
  }

  if (!checkScanRateLimit(req.user.id)) {
    return res.status(429).json({ error: '识图过于频繁，请稍等几分钟再试' });
  }

  const rawImage = String(req.body?.image || '').trim();
  const extraHint = String(req.body?.hint || '').trim().slice(0, 200);

  if (!rawImage) {
    return res.status(400).json({ error: '请先拍摄或选择一张单据图片' });
  }

  let mimeType = 'image/jpeg';
  let base64Data = rawImage;

  const dataUrlMatch = rawImage.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    base64Data = dataUrlMatch[2].replace(/\s+/g, '');
  } else {
    base64Data = rawImage.replace(/\s+/g, '');
  }

  const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  if (!allowedMimes.includes(mimeType)) {
    return res.status(400).json({ error: '仅支持 JPG / PNG / WebP 格式图片' });
  }
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';

  // Limit decoded image size to ~5MB
  const approxBytes = Math.floor((base64Data.length * 3) / 4);
  if (approxBytes < 100 || approxBytes > 5 * 1024 * 1024) {
    return res.status(400).json({ error: '图片体积异常或过大（请控制在 5MB 以内）' });
  }

  // Strictly fetch only current tenant's products and customers for context-aware matching
  const products = db
    .prepare('SELECT id, code, name, default_price FROM products WHERE user_id = ? ORDER BY code ASC')
    .all(req.user.id);
  const customers = db
    .prepare('SELECT id, name, phone FROM customers WHERE user_id = ? ORDER BY id DESC')
    .all(req.user.id);

  const userPrompt = buildUserPrompt(products, customers, extraHint);

  try {
    const rawOutput =
      cfg.provider === 'gemini'
        ? await callGeminiVision(cfg, { base64Data, mimeType, userPrompt })
        : await callOpenAiCompatibleVision(cfg, { base64Data, mimeType, userPrompt });

    const parsed = parseJsonLoose(rawOutput);
    const result = normalizeAndMatchResult(parsed, products, customers);

    return res.json({
      provider: cfg.provider,
      model: cfg.model,
      result,
    });
  } catch (err) {
    console.error('[AI Scan Error]', err?.message || err);
    return res.status(502).json({ error: formatFriendlyAiError(err) });
  }
});

module.exports = router;
module.exports._internals = {
  normalizeAndMatchResult,
  parseJsonLoose,
  maskApiKey,
};
