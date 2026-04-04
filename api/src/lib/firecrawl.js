const FIRECRAWL_ENDPOINT = 'https://api.firecrawl.dev/v1/scrape';

function extractPrice(text = '') {
  const match = text.match(/\$\s?(\d+(?:\.\d{1,2})?)/);
  return match ? `$${match[1]}` : null;
}

function inferCategory(text = '') {
  const lower = text.toLowerCase();
  if (/(digital|download|ebook|pdf|template|license|gift card|subscription)/.test(lower)) {
    return 'digital download';
  }
  if (/(jean|shirt|shoe|dress|hoodie|sneaker|apparel|clothing)/.test(lower)) {
    return 'apparel';
  }
  return 'product';
}

export async function scrapeProductPage(sourceUrl) {
  const apiKey = process.env.FIRECRAWL_API_KEY;

  if (!apiKey) {
    throw new Error('FIRECRAWL_API_KEY is missing');
  }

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
  const markdown = data.markdown || '';
  const combinedText = `${metadata.title || ''}\n${metadata.description || ''}\n${markdown}`;

  return {
    title: metadata.ogTitle || metadata.title || null,
    price: extractPrice(combinedText),
    imageUrl: metadata.ogImage || metadata.image || null,
    category: inferCategory(combinedText),
    currency: 'USD',
    confidenceScore: metadata.title ? 0.92 : 0.72,
    raw: {
      metadata,
      markdown,
    },
  };
}
