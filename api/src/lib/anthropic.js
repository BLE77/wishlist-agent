const ANTHROPIC_MESSAGES_ENDPOINT = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = 'claude-3-5-haiku-latest';
const DEFAULT_VERSION = '2023-06-01';
const MAX_MARKDOWN_CHARS = 6000;

function safeTrim(value, maxLength = 240) {
  const next = String(value ?? '').trim();
  return next ? next.slice(0, maxLength) : null;
}

function normalizeProductType(value, fallback = 'physical') {
  const next = String(value ?? '').trim().toLowerCase();
  if (next === 'digital') return 'digital';
  if (next === 'physical') return 'physical';
  return fallback;
}

function normalizeMerchant(value, sourceUrl) {
  const candidate = safeTrim(value, 120);
  if (!candidate) {
    try {
      return new URL(sourceUrl).hostname.toLowerCase();
    } catch {
      return null;
    }
  }

  return candidate.replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
}

function normalizeColor(value) {
  const next = safeTrim(value, 64);
  return next || null;
}

function normalizeSearchQuery(value, title) {
  const next = safeTrim(value, 180);
  if (next) return next;
  return safeTrim(title, 180);
}

function normalizeNotes(value) {
  return safeTrim(value, 280);
}

function parseJsonBlock(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function buildPrompt({ sourceUrl, scraped = {}, profile = {} }) {
  const metadata = scraped.raw?.metadata || {};
  const markdown = String(scraped.raw?.markdown || '').slice(0, MAX_MARKDOWN_CHARS);

  return [
    'You normalize shopping product previews for a wishlist app.',
    'Return JSON only with these keys:',
    'normalizedTitle, merchant, productType, detectedColor, fallbackSearchQuery, notes.',
    'Rules:',
    '- normalizedTitle: short clean product title',
    '- merchant: store domain or merchant name',
    '- productType: "physical" or "digital"',
    '- detectedColor: likely color if obvious, otherwise null',
    '- fallbackSearchQuery: useful query for finding the same item elsewhere',
    '- notes: one short sentence describing what matters about the item',
    '- do not include markdown fences',
    '',
    `Source URL: ${sourceUrl}`,
    `Scraped title: ${scraped.title || ''}`,
    `Scraped price: ${scraped.price || ''}`,
    `Scraped category: ${scraped.category || ''}`,
    `Profile size context: jeans ${profile.jeansSize || ''}, shirt ${profile.shirtSize || ''}, shoe ${profile.shoeSize || ''}`,
    `Metadata title: ${metadata.title || ''}`,
    `Metadata description: ${metadata.description || ''}`,
    '',
    'Page excerpt:',
    markdown,
  ].join('\n');
}

export function createAnthropicPreviewEnricher({
  apiKey = process.env.ANTHROPIC_API_KEY || '',
  model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
  version = process.env.ANTHROPIC_VERSION || DEFAULT_VERSION,
  fetchImpl = fetch,
} = {}) {
  const configured = Boolean(String(apiKey).trim());

  return {
    configured,
    model,
    async enrichProductPreview({ sourceUrl, scraped, profile }) {
      if (!configured) return null;

      const response = await fetchImpl(ANTHROPIC_MESSAGES_ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': version,
        },
        body: JSON.stringify({
          model,
          max_tokens: 300,
          temperature: 0,
          messages: [
            {
              role: 'user',
              content: buildPrompt({ sourceUrl, scraped, profile }),
            },
          ],
        }),
      });

      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        const message = payload?.error?.message || payload?.message || `Anthropic request failed with ${response.status}`;
        throw new Error(message);
      }

      const text = Array.isArray(payload.content)
        ? payload.content
          .filter((entry) => entry?.type === 'text')
          .map((entry) => entry.text)
          .join('\n')
        : '';
      const parsed = parseJsonBlock(text);
      if (!parsed || typeof parsed !== 'object') return null;

      const normalizedTitle = safeTrim(parsed.normalizedTitle || scraped.title, 160);
      const merchant = normalizeMerchant(parsed.merchant, sourceUrl);
      const productType = normalizeProductType(parsed.productType, scraped.category === 'digital download' ? 'digital' : 'physical');
      const detectedColor = normalizeColor(parsed.detectedColor);
      const fallbackSearchQuery = normalizeSearchQuery(parsed.fallbackSearchQuery, normalizedTitle || scraped.title || '');
      const notes = normalizeNotes(parsed.notes);

      return {
        provider: 'anthropic',
        model,
        normalizedTitle,
        merchant,
        productType,
        detectedColor,
        fallbackSearchQuery,
        notes,
      };
    },
  };
}
