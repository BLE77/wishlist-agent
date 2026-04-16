const FIRECRAWL_ENDPOINT = 'https://api.firecrawl.dev/v1/scrape';

function extractPriceFromMetadata(metadata = {}) {
  // Check standard OG + product meta tags (set by most Shopify/e-commerce sites)
  const metaKeys = [
    'og:price:amount',
    'product:price:amount',
    'twitter:data1',
    'price',
    'og:price',
    'product:price',
  ];
  for (const key of metaKeys) {
    const raw = metadata[key];
    if (raw !== undefined && raw !== null && raw !== '') {
      const num = Number(String(raw).replace(/[^0-9.]/g, ''));
      if (Number.isFinite(num) && num > 0) return num;
    }
  }
  return null;
}

function extractPriceFromJsonLd(html = '') {
  // Shopify and most e-commerce use JSON-LD Product schema with offers.price
  const scripts = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const block of scripts) {
    const innerMatch = block.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
    if (!innerMatch) continue;
    try {
      const data = JSON.parse(innerMatch[1].trim());
      const candidates = Array.isArray(data) ? data : [data];
      for (const node of candidates) {
        const type = node?.['@type'];
        const isProduct = type === 'Product' || (Array.isArray(type) && type.includes('Product'));
        if (!isProduct) continue;
        const offers = node.offers;
        const offerList = Array.isArray(offers) ? offers : [offers];
        const prices = offerList
          .map((o) => Number(o?.price ?? o?.lowPrice ?? 0))
          .filter((p) => Number.isFinite(p) && p > 0);
        if (prices.length) return Math.min(...prices);
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return null;
}

function extractPriceFromText(text = '') {
  // Find all $X.XX patterns and pick the lowest legit price (avoids bundles/shipping costs winning)
  const matches = Array.from(text.matchAll(/\$\s?(\d{1,6}(?:\.\d{1,2})?)/g));
  const prices = matches
    .map((m) => Number(m[1]))
    .filter((p) => Number.isFinite(p) && p >= 1 && p <= 10000);
  if (!prices.length) return null;
  // Pick the MOST COMMON price (typically the actual product price appears in cart, summary, etc.)
  const freq = new Map();
  for (const p of prices) freq.set(p, (freq.get(p) || 0) + 1);
  const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return sorted[0][0];
}

function extractPrice({ metadata = {}, html = '', text = '' } = {}) {
  const fromMeta = extractPriceFromMetadata(metadata);
  if (fromMeta) return fromMeta;
  const fromJsonLd = extractPriceFromJsonLd(html);
  if (fromJsonLd) return fromJsonLd;
  return extractPriceFromText(text);
}

function parseVariantFromUrl(sourceUrl = '') {
  if (!sourceUrl) return null;
  try {
    const url = new URL(sourceUrl);
    const params = url.searchParams;
    const pathname = url.pathname;

    // Shopify: ?variant=12345
    const variant = params.get('variant');
    if (variant && /^\d+$/.test(variant)) {
      return { platform: 'shopify', variantId: variant, source: 'query:variant' };
    }

    // Best Buy: ?skuId=6502345
    const skuId = params.get('skuId') || params.get('sku');
    if (skuId) {
      return { platform: 'bestbuy', variantId: skuId, source: 'query:skuId' };
    }

    // Amazon: /dp/BXXXXXXXXX or /gp/product/BXXXXXXXXX
    const amazonMatch = pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    if (amazonMatch) {
      return { platform: 'amazon', variantId: amazonMatch[1].toUpperCase(), source: 'path:asin' };
    }

    // Target: /-/A-94683904
    const targetMatch = pathname.match(/\/A-(\d+)/);
    if (targetMatch) {
      return { platform: 'target', variantId: targetMatch[1], source: 'path:A-code' };
    }

    // Walmart: /ip/...-/XXXXXXXXX (last path segment is digits)
    if (url.hostname.includes('walmart.com')) {
      const walmartMatch = pathname.match(/\/ip\/.+\/(\d{6,})/);
      if (walmartMatch) {
        return { platform: 'walmart', variantId: walmartMatch[1], source: 'path:itemId' };
      }
    }

    // Nike: style-color segment like /t/shoe-name/ABC-DEF123
    if (url.hostname.includes('nike.com')) {
      const nikeMatch = pathname.match(/\/([A-Z0-9]{2,4}-[A-Z0-9]{3,6})(?:\/|$)/);
      if (nikeMatch) {
        return { platform: 'nike', variantId: nikeMatch[1], source: 'path:style-color' };
      }
    }

    return null;
  } catch {
    return null;
  }
}

function cleanTitle(rawTitle = '', merchantHost = '') {
  if (!rawTitle) return rawTitle;
  let title = String(rawTitle).trim();
  // Remove common suffixes: " | Brand", " - Brand", " – Brand", " — Brand"
  title = title.replace(/\s*[|\-–—]\s*[^|\-–—]+$/u, '').trim();
  // If still contains trailing merchant name that survived (e.g., "Foo US"), try once more
  if (merchantHost) {
    const brand = merchantHost.replace(/^www\./, '').split('.')[0];
    if (brand) {
      const brandPattern = new RegExp(`\\s*[|\\-–—]?\\s*${brand}(\\s+US|\\s+Inc\\.?|\\s+Official)?$`, 'i');
      title = title.replace(brandPattern, '').trim();
    }
  }
  return title || rawTitle.trim();
}

function extractShopifyVariantDetails(html = '', variantId = null) {
  if (!html) return null;
  // Shopify themes embed product JSON in one of several patterns
  const patterns = [
    // Older themes: <script id="ProductJson-xxx" type="application/json">
    /<script[^>]*id=["']ProductJson[^"']*["'][^>]*>([\s\S]*?)<\/script>/i,
    // Newer themes: <script data-product-json type="application/json">
    /<script[^>]*data-product-json[^>]*>([\s\S]*?)<\/script>/i,
    // Dawn theme: <script type="application/json" id="product-data-xxx">
    /<script[^>]*id=["']product-data[^"']*["'][^>]*>([\s\S]*?)<\/script>/i,
    // window.ShopifyAnalytics.meta.product = {...}
    /ShopifyAnalytics\.meta\.product\s*=\s*({[\s\S]*?});/i,
    // Inline product JSON with "variants" key — fallback scan
    /(?:var|const|let)\s+product\s*=\s*({[\s\S]*?"variants"[\s\S]*?});/i,
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (!match) continue;
    try {
      const product = JSON.parse(match[1]);
      if (!product || !Array.isArray(product.variants)) continue;

      // Find the specific variant if variantId is provided
      let variant = null;
      if (variantId) {
        variant = product.variants.find((v) => String(v.id) === String(variantId));
      }
      // Fall back to the first available variant
      if (!variant) variant = product.variants[0];
      if (!variant) continue;

      return {
        title: product.title || null,
        variantId: variant.id ? String(variant.id) : null,
        variantTitle: variant.title || null,
        option1: variant.option1 || null,
        option2: variant.option2 || null,
        option3: variant.option3 || null,
        price: typeof variant.price === 'string' ? Number(variant.price) : variant.price,
        compareAtPrice: typeof variant.compare_at_price === 'string' ? Number(variant.compare_at_price) : variant.compare_at_price,
        imageSrc: variant.featured_image?.src
          || variant.featured_media?.preview_image?.src
          || (product.images && product.images[0])
          || null,
        available: variant.available !== false,
      };
    } catch {
      // try next pattern
    }
  }
  return null;
}

function inferCategory(text = '', metadata = {}) {
  const lower = String(text || '').toLowerCase();
  // Match category strictly from page title/description, NOT combined metadata
  // (Shopify sites have 'shopify-digital-wallet' metadata that false-triggered 'digital')
  const titleDesc = `${metadata.title || metadata.ogTitle || ''} ${metadata.description || metadata.ogDescription || ''}`.toLowerCase();
  if (/\b(ebook|pdf download|digital download|printable template|software license|subscription plan|gift card|egift)\b/.test(titleDesc)) {
    return 'digital download';
  }
  if (/\b(sock|jean|shirt|shoe|dress|hoodie|sneaker|apparel|clothing|t-shirt|pants|jacket|hat|cap)\b/.test(lower)) {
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
  const html = data.html || '';
  const combinedText = `${metadata.title || ''}\n${metadata.description || ''}\n${markdown}`;

  const variant = parseVariantFromUrl(sourceUrl);
  const shopifyVariant = variant?.platform === 'shopify'
    ? extractShopifyVariantDetails(html, variant.variantId)
    : null;

  // Prefer variant-specific data when available, otherwise fall back to OG / JSON-LD / text
  const variantPrice = shopifyVariant?.price ?? null;
  const price = variantPrice ?? extractPrice({ metadata, html, text: combinedText });

  // Derive merchant host for title cleanup
  let merchantHost = '';
  try { merchantHost = new URL(sourceUrl).hostname; } catch { /* ignore */ }

  const rawTitle = shopifyVariant?.title || metadata.ogTitle || metadata.title || null;
  const cleanedTitle = cleanTitle(rawTitle, merchantHost);

  const imageUrl = shopifyVariant?.imageSrc
    ? (shopifyVariant.imageSrc.startsWith('//') ? `https:${shopifyVariant.imageSrc}` : shopifyVariant.imageSrc)
    : (metadata.ogImage || metadata.image || null);

  return {
    title: cleanedTitle,
    price: price !== null && price !== undefined ? `$${price}` : null,
    imageUrl,
    category: inferCategory(combinedText, metadata),
    currency: 'USD',
    confidenceScore: shopifyVariant ? 0.97 : (metadata.title ? 0.92 : 0.72),
    variant: variant
      ? {
        ...variant,
        // Enrich with variant details if we found them in the product JSON
        ...(shopifyVariant
          ? {
            variantTitle: shopifyVariant.variantTitle,
            option1: shopifyVariant.option1,
            option2: shopifyVariant.option2,
            option3: shopifyVariant.option3,
            available: shopifyVariant.available,
          }
          : {}),
      }
      : null,
    raw: {
      metadata,
      markdown,
    },
  };
}
