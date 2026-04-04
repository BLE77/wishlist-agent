const FIRECRAWL_ENDPOINT = 'https://api.firecrawl.dev/v1/scrape';

function parsePrice(input) {
  if (input === null || input === undefined || input === '') return null;
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  const match = String(input).match(/\$?\s?(\d+(?:\.\d{1,2})?)/);
  return match ? Number(match[1]) : null;
}

function inferAvailabilityFromText(text = '') {
  const lower = String(text).toLowerCase();
  if (/(out of stock|sold out|unavailable|currently unavailable)/.test(lower)) {
    return 'out_of_stock';
  }
  return 'in_stock';
}

function extractPriceFromText(text = '') {
  return parsePrice(String(text));
}

async function scrapeWithFirecrawl(sourceUrl, apiKey) {
  const response = await fetch(FIRECRAWL_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      url: sourceUrl,
      formats: ['markdown', 'html'],
      onlyMainContent: true,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false) {
    const message = payload.error || payload.message || `Firecrawl request failed with ${response.status}`;
    throw new Error(message);
  }

  const data = payload.data || {};
  const metadata = data.metadata || {};
  const text = `${metadata.title || ''}\n${metadata.description || ''}\n${data.markdown || ''}`;

  return {
    availabilityStatus: inferAvailabilityFromText(text),
    currentPrice: extractPriceFromText(text),
  };
}

async function scrapeDirect(sourceUrl, fetchImpl) {
  const response = await fetchImpl(sourceUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'user-agent': 'WishlistAgentMonitor/1.0',
    },
  });

  if (!response.ok) {
    return {
      availabilityStatus: response.status === 404 || response.status === 410 ? 'unavailable' : 'unknown',
      currentPrice: null,
      responseStatus: response.status,
    };
  }

  const text = await response.text();
  return {
    availabilityStatus: inferAvailabilityFromText(text),
    currentPrice: extractPriceFromText(text),
    responseStatus: response.status,
  };
}

export function createSourceMonitor({
  fetchImpl = fetch,
  firecrawlApiKey = process.env.FIRECRAWL_API_KEY || null,
  now = () => new Date().toISOString(),
} = {}) {
  return {
    async refresh(item) {
      if (!item?.sourceUrl) {
        return {
          status: 'skipped',
          patch: {
            lastCheckedAt: now(),
            lastCheckedAvailability: item?.availabilityStatus || 'unknown',
          },
          reason: 'missing_source_url',
        };
      }

      try {
        const observed = firecrawlApiKey
          ? await scrapeWithFirecrawl(item.sourceUrl, firecrawlApiKey)
          : await scrapeDirect(item.sourceUrl, fetchImpl);

        const nextAvailability = observed.availabilityStatus || 'unknown';
        const nextPrice = observed.currentPrice ?? item.currentPrice ?? null;

        return {
          status: 'succeeded',
          patch: {
            availabilityStatus: nextAvailability,
            lastCheckedAvailability: nextAvailability,
            lastCheckedPrice: nextPrice,
            lastCheckedAt: now(),
            ...(nextPrice !== null ? { currentPrice: nextPrice } : {}),
          },
          observed,
        };
      } catch (error) {
        return {
          status: 'retryable',
          error: error.message,
          patch: {
            lastCheckedAt: now(),
            lastCheckedAvailability: item.availabilityStatus || 'unknown',
          },
        };
      }
    },
  };
}
