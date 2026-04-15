import { spawnSync } from 'node:child_process';

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_NAVIGATION_TIMEOUT_MS = 30000;
const ADD_TO_CART_SELECTORS = [
  'button:has-text("Add to cart")',
  'button:has-text("Add to Cart")',
  'button:has-text("Add bag")',
  'button:has-text("Add to bag")',
  'button:has-text("Buy now")',
  'button:has-text("Buy Now")',
  'button:has-text("Checkout")',
  'button:has-text("Check out")',
  '[data-testid*="add-to-cart"]',
  '[name="add"]',
  'input[type="submit"][value*="Add"]',
];
const CHECKOUT_SELECTORS = [
  'button:has-text("Checkout")',
  'button:has-text("Check out")',
  'a:has-text("Checkout")',
  'a:has-text("Check out")',
  'button:has-text("Continue to checkout")',
  'button:has-text("Secure checkout")',
  'a[href*="/checkout"]',
  'button[name="checkout"]',
];
const SUBMIT_ORDER_SELECTORS = [
  'button:has-text("Place order")',
  'button:has-text("Place Order")',
  'button:has-text("Submit order")',
  'button:has-text("Complete order")',
  'button:has-text("Complete purchase")',
  'button:has-text("Pay now")',
  'button:has-text("Pay Now")',
  'button:has-text("Order now")',
  'button:has-text("Order Now")',
  'input[type="submit"][value*="Place"]',
  'input[type="submit"][value*="Pay"]',
];
const COOKIE_DISMISS_SELECTORS = [
  'button:has-text("Accept")',
  'button:has-text("Accept all")',
  'button:has-text("Allow all")',
  'button:has-text("Got it")',
  'button:has-text("Close")',
];
const EMAIL_SELECTORS = [
  'input[type="email"]',
  'input[name*="email" i]',
  'input[id*="email" i]',
];
const FULL_NAME_SELECTORS = [
  'input[name*="name" i]',
  'input[id*="name" i]',
  'input[autocomplete="name"]',
];
const FIRST_NAME_SELECTORS = [
  'input[name*="first" i]',
  'input[id*="first" i]',
  'input[autocomplete="given-name"]',
];
const LAST_NAME_SELECTORS = [
  'input[name*="last" i]',
  'input[id*="last" i]',
  'input[autocomplete="family-name"]',
];
const ADDRESS1_SELECTORS = [
  'input[name*="address1" i]',
  'input[name*="address_1" i]',
  'input[id*="address1" i]',
  'input[autocomplete="address-line1"]',
  'input[name*="street" i]',
];
const ADDRESS2_SELECTORS = [
  'input[name*="address2" i]',
  'input[name*="address_2" i]',
  'input[id*="address2" i]',
  'input[autocomplete="address-line2"]',
  'input[name*="apartment" i]',
];
const CITY_SELECTORS = [
  'input[name*="city" i]',
  'input[id*="city" i]',
  'input[autocomplete="address-level2"]',
];
const STATE_SELECTORS = [
  'select[name*="state" i]',
  'select[id*="state" i]',
  'select[name*="province" i]',
  'select[id*="province" i]',
  'input[name*="state" i]',
  'input[id*="state" i]',
  'input[autocomplete="address-level1"]',
];
const POSTAL_CODE_SELECTORS = [
  'input[name*="zip" i]',
  'input[id*="zip" i]',
  'input[name*="postal" i]',
  'input[id*="postal" i]',
  'input[autocomplete="postal-code"]',
];
const COUNTRY_SELECTORS = [
  'select[name*="country" i]',
  'select[id*="country" i]',
  'input[name*="country" i]',
  'input[id*="country" i]',
  'input[autocomplete="country-name"]',
];
const PHONE_SELECTORS = [
  'input[type="tel"]',
  'input[name*="phone" i]',
  'input[id*="phone" i]',
  'input[autocomplete="tel"]',
];
const CARD_NUMBER_SELECTORS = [
  'input[name*="cardnumber" i]',
  'input[id*="cardnumber" i]',
  'input[autocomplete="cc-number"]',
  'input[placeholder*="Card number" i]',
];
const CARD_NAME_SELECTORS = [
  'input[name*="cardholder" i]',
  'input[id*="cardholder" i]',
  'input[name*="nameoncard" i]',
  'input[autocomplete="cc-name"]',
];
const CARD_EXP_SELECTORS = [
  'input[name*="exp" i]',
  'input[id*="exp" i]',
  'input[autocomplete="cc-exp"]',
];
const CARD_EXP_MONTH_SELECTORS = [
  'input[name*="expmonth" i]',
  'input[id*="expmonth" i]',
  'select[name*="expmonth" i]',
  'select[id*="expmonth" i]',
  'input[autocomplete="cc-exp-month"]',
];
const CARD_EXP_YEAR_SELECTORS = [
  'input[name*="expyear" i]',
  'input[id*="expyear" i]',
  'select[name*="expyear" i]',
  'select[id*="expyear" i]',
  'input[autocomplete="cc-exp-year"]',
];
const CARD_CVV_SELECTORS = [
  'input[name*="cvv" i]',
  'input[id*="cvv" i]',
  'input[name*="cvc" i]',
  'input[id*="cvc" i]',
  'input[autocomplete="cc-csc"]',
  'input[placeholder*="CVV" i]',
  'input[placeholder*="CVC" i]',
];

function parseBool(value, fallback = false) {
  if (value === null || value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseList(value = '') {
  return String(value)
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeMerchant(value = '') {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return raw.replace(/^www\./, '');
  }
}

function merchantAllowed(merchant, allowlist = []) {
  if (!allowlist.length) return true;
  const normalized = normalizeMerchant(merchant);
  if (!normalized) return false;
  return allowlist.some((entry) => normalized === entry || normalized.endsWith(`.${entry}`));
}

function splitFullName(fullName = '') {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return {
      firstName: parts[0] || '',
      lastName: '',
    };
  }

  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

function parseShippingAddress(shippingAddress = '') {
  const raw = String(shippingAddress || '').trim();
  if (!raw) {
    return {
      address1: '',
      address2: '',
      city: '',
      state: '',
      postalCode: '',
      country: 'US',
    };
  }

  const match = raw.match(/^(.+?)(?:,\s*(.+?))?,\s*([^,]+),\s*([A-Z]{2})(?:\s+(\d{5}(?:-\d{4})?))?(?:,\s*([^,]+))?$/i);
  if (!match) {
    return {
      address1: raw,
      address2: '',
      city: '',
      state: '',
      postalCode: '',
      country: 'US',
    };
  }

  return {
    address1: match[1] || '',
    address2: match[2] || '',
    city: match[3] || '',
    state: String(match[4] || '').toUpperCase(),
    postalCode: match[5] || '',
    country: match[6] || 'US',
  };
}

function sanitizeCheckoutSummary(result = {}) {
  return {
    step: result.step || null,
    currentUrl: result.currentUrl || null,
    orderId: result.orderId || null,
    merchant: result.merchant || null,
    submitted: Boolean(result.submitted),
    success: Boolean(result.success),
  };
}

function findExecutable(candidates = []) {
  for (const candidate of candidates) {
    const command = String(candidate || '').trim();
    if (!command) continue;
    const result = spawnSync('which', [command], { encoding: 'utf8' });
    if (result.status === 0) {
      const resolved = String(result.stdout || '').trim();
      if (resolved) return resolved;
    }
  }

  return null;
}

async function withContexts(page) {
  const frames = page.frames().filter((frame) => frame !== page.mainFrame());
  return [page, ...frames];
}

async function maybePause(page, ms = 750) {
  try {
    await page.waitForTimeout(ms);
  } catch {}
}

async function clickFirstVisible(contexts, selectors = [], { timeout = 1000 } = {}) {
  for (const context of contexts) {
    for (const selector of selectors) {
      try {
        const locator = context.locator(selector).first();
        if (await locator.count() === 0) continue;
        if (!(await locator.isVisible({ timeout }))) continue;
        await locator.click({ timeout });
        return true;
      } catch {}
    }
  }

  return false;
}

async function fillFirstVisible(contexts, selectors = [], value, { timeout = 1000, slow = false } = {}) {
  const normalized = value === null || value === undefined ? '' : String(value);
  if (!normalized.trim()) return false;

  for (const context of contexts) {
    for (const selector of selectors) {
      try {
        const locator = context.locator(selector).first();
        if (await locator.count() === 0) continue;
        if (!(await locator.isVisible({ timeout }))) continue;
        await locator.click({ timeout });
        await locator.fill('');
        if (slow) {
          await locator.type(normalized, { delay: 20, timeout });
        } else {
          await locator.fill(normalized, { timeout });
        }
        return true;
      } catch {}
    }
  }

  return false;
}

async function selectOrFill(contexts, selectors = [], value, { timeout = 1000 } = {}) {
  const normalized = value === null || value === undefined ? '' : String(value).trim();
  if (!normalized) return false;

  for (const context of contexts) {
    for (const selector of selectors) {
      try {
        const locator = context.locator(selector).first();
        if (await locator.count() === 0) continue;
        if (!(await locator.isVisible({ timeout }))) continue;

        const tagName = await locator.evaluate((node) => node.tagName.toLowerCase());
        if (tagName === 'select') {
          try {
            await locator.selectOption({ label: normalized }, { timeout });
          } catch {
            try {
              await locator.selectOption({ value: normalized }, { timeout });
            } catch {
              await locator.selectOption({ index: 1 }, { timeout });
            }
          }
        } else {
          await locator.click({ timeout });
          await locator.fill(normalized, { timeout });
        }

        return true;
      } catch {}
    }
  }

  return false;
}

async function clickTextMatch(contexts, value, { timeout = 1000 } = {}) {
  const normalized = String(value || '').trim();
  if (!normalized) return false;

  for (const context of contexts) {
    try {
      const locator = context.getByText(normalized, { exact: true }).first();
      if (!(await locator.isVisible({ timeout }))) continue;
      await locator.click({ timeout });
      return true;
    } catch {}
  }

  return false;
}

async function selectVariantOptions(page, item = {}) {
  const contexts = await withContexts(page);
  const size = String(item.selectedVariant?.size || item.desiredVariant?.size || '').trim();
  const color = String(item.selectedVariant?.color || item.desiredVariant?.color || '').trim();

  if (size) {
    await clickTextMatch(contexts, size);
    await selectOrFill(contexts, ['select[name*="size" i]', 'select[id*="size" i]'], size);
  }

  if (color) {
    await clickTextMatch(contexts, color);
    await selectOrFill(contexts, ['select[name*="color" i]', 'select[id*="color" i]'], color);
  }
}

async function dismissOverlays(page) {
  const contexts = await withContexts(page);
  await clickFirstVisible(contexts, COOKIE_DISMISS_SELECTORS, { timeout: 500 });
}

async function fillCheckoutContact(page, profile = {}) {
  const contexts = await withContexts(page);
  const shipping = parseShippingAddress(profile.shippingAddress);
  const { firstName, lastName } = splitFullName(profile.fullName);

  await fillFirstVisible(contexts, EMAIL_SELECTORS, profile.email);
  if (!(await fillFirstVisible(contexts, FIRST_NAME_SELECTORS, firstName))) {
    await fillFirstVisible(contexts, FULL_NAME_SELECTORS, profile.fullName);
  }
  await fillFirstVisible(contexts, LAST_NAME_SELECTORS, lastName);
  await fillFirstVisible(contexts, ADDRESS1_SELECTORS, shipping.address1);
  await fillFirstVisible(contexts, ADDRESS2_SELECTORS, shipping.address2);
  await fillFirstVisible(contexts, CITY_SELECTORS, shipping.city);
  await selectOrFill(contexts, STATE_SELECTORS, shipping.state);
  await fillFirstVisible(contexts, POSTAL_CODE_SELECTORS, shipping.postalCode);
  await selectOrFill(contexts, COUNTRY_SELECTORS, shipping.country);
  await fillFirstVisible(contexts, PHONE_SELECTORS, profile.phoneNumber || profile.notificationPreferences?.phoneNumber || '');
}

async function fillPaymentInstrument(page, paymentInstrument = {}, profile = {}) {
  const contexts = await withContexts(page);
  const expirationMonth = String(paymentInstrument.expMonth || '').padStart(2, '0');
  const expirationYear = String(paymentInstrument.expYear || '');
  const expirationYearShort = expirationYear.length >= 2 ? expirationYear.slice(-2) : expirationYear;
  const fullExpiration = expirationMonth && expirationYearShort ? `${expirationMonth} / ${expirationYearShort}` : '';

  const cardNumberFilled = await fillFirstVisible(contexts, CARD_NUMBER_SELECTORS, paymentInstrument.cardNumber, {
    slow: true,
  });
  const cardNameFilled = await fillFirstVisible(
    contexts,
    CARD_NAME_SELECTORS,
    paymentInstrument.holderName || profile.fullName,
  );
  const expirationFilled = await fillFirstVisible(contexts, CARD_EXP_SELECTORS, fullExpiration);
  const expirationMonthFilled = expirationFilled || await selectOrFill(contexts, CARD_EXP_MONTH_SELECTORS, expirationMonth);
  const expirationYearFilled = expirationFilled || await selectOrFill(contexts, CARD_EXP_YEAR_SELECTORS, expirationYear);
  const cvvFilled = await fillFirstVisible(contexts, CARD_CVV_SELECTORS, paymentInstrument.cvv || '');

  return {
    cardNumberFilled,
    cardNameFilled,
    expirationFilled: expirationFilled || (expirationMonthFilled && expirationYearFilled),
    cvvFilled,
  };
}

function detectCheckoutSuccess(currentUrl = '', bodyText = '') {
  const url = String(currentUrl || '').toLowerCase();
  const body = String(bodyText || '').toLowerCase();

  return (
    /thank|order-received|thank_you|confirmation|success/.test(url)
    || /thank you|order confirmed|order number|your order/.test(body)
  );
}

function extractOrderId(bodyText = '') {
  const match = String(bodyText || '').match(/order\s*(?:number|#)?[:\s]+([A-Z0-9-]{5,})/i);
  return match ? match[1] : null;
}

export class BrowserCheckoutService {
  constructor({ env = process.env, launchBrowser = null, logger = console } = {}) {
    this.env = env;
    this.launchBrowserImpl = launchBrowser;
    this.logger = logger;
  }

  getReadiness() {
    const enabled = parseBool(this.env.WORKER_BROWSER_CHECKOUT_ENABLED, true);
    const confirmOrder = parseBool(this.env.WORKER_BROWSER_CHECKOUT_CONFIRM_ORDER, true);
    const headless = parseBool(this.env.WORKER_BROWSER_CHECKOUT_HEADLESS, true);
    const allowlist = parseList(this.env.WORKER_BROWSER_CHECKOUT_ALLOWED_MERCHANTS);
    const executablePath = String(
      this.env.PLAYWRIGHT_CHROMIUM_PATH
      || findExecutable(['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'])
      || '',
    ).trim() || null;

    return {
      enabled,
      confirmOrder,
      headless,
      allowlist,
      executablePath,
      configured: enabled && (Boolean(this.launchBrowserImpl) || Boolean(executablePath)),
    };
  }

  async launchBrowser() {
    if (this.launchBrowserImpl) {
      return this.launchBrowserImpl();
    }

    const readiness = this.getReadiness();
    if (!readiness.executablePath) {
      throw new Error('Chromium is not installed for browser checkout.');
    }

    const { chromium } = await import('playwright-core');
    return chromium.launch({
      headless: readiness.headless,
      executablePath: readiness.executablePath,
      args: ['--disable-dev-shm-usage', '--no-sandbox'],
    });
  }

  async runCheckout({ item, profile, paymentInstrument }) {
    const readiness = this.getReadiness();
    if (!readiness.enabled) {
      return {
        ok: false,
        status: 'unavailable',
        code: 'browser_checkout_disabled',
        message: 'Browser checkout is disabled in the worker config.',
      };
    }

    if (!readiness.configured) {
      return {
        ok: false,
        status: 'unavailable',
        code: 'browser_checkout_runtime_unavailable',
        message: 'Chromium or the browser checkout runtime is not configured.',
      };
    }

    if (!item?.sourceUrl) {
      return {
        ok: false,
        status: 'unsupported',
        code: 'browser_checkout_source_missing',
        message: 'Browser checkout requires a real source URL for the merchant page.',
      };
    }

    if (!merchantAllowed(item.merchant || item.sourceUrl, readiness.allowlist)) {
      return {
        ok: false,
        status: 'unsupported',
        code: 'browser_checkout_merchant_not_allowed',
        message: `Merchant ${item.merchant || item.sourceUrl} is outside the browser checkout allowlist.`,
      };
    }

    if (!paymentInstrument?.cardNumber || !paymentInstrument?.expMonth || !paymentInstrument?.expYear) {
      return {
        ok: false,
        status: 'unsupported',
        code: 'browser_checkout_card_incomplete',
        message: 'The prepaid card is missing one or more secure payment fields required for checkout.',
      };
    }

    let browser = null;

    try {
      browser = await this.launchBrowser();
      const context = await browser.newContext({
        locale: 'en-US',
        ignoreHTTPSErrors: true,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(DEFAULT_TIMEOUT_MS);
      page.setDefaultNavigationTimeout(DEFAULT_NAVIGATION_TIMEOUT_MS);

      await page.goto(item.sourceUrl, { waitUntil: 'domcontentloaded' });
      await maybePause(page);
      await dismissOverlays(page);
      await selectVariantOptions(page, item);

      const contexts = await withContexts(page);
      await clickFirstVisible(contexts, ADD_TO_CART_SELECTORS);
      await maybePause(page);
      await clickFirstVisible(contexts, CHECKOUT_SELECTORS);
      await maybePause(page, 1200);

      await fillCheckoutContact(page, profile);
      const paymentState = await fillPaymentInstrument(page, paymentInstrument, profile);

      if (!paymentState.cardNumberFilled || !paymentState.expirationFilled) {
        return {
          ok: false,
          status: 'failed',
          code: 'browser_checkout_payment_fields_unavailable',
          message: 'The merchant checkout page did not expose fillable payment fields for autonomous checkout.',
          step: 'payment',
          currentUrl: page.url(),
          merchant: item.merchant || null,
        };
      }

      if (readiness.confirmOrder) {
        await clickFirstVisible(await withContexts(page), SUBMIT_ORDER_SELECTORS);
        await maybePause(page, 2500);
      }

      const bodyText = await page.locator('body').innerText().catch(() => '');
      const currentUrl = page.url();
      const success = detectCheckoutSuccess(currentUrl, bodyText);
      const submitted = readiness.confirmOrder;

      if (!success) {
        return {
          ok: false,
          status: 'failed',
          code: submitted ? 'browser_checkout_submission_unconfirmed' : 'browser_checkout_review_ready',
          message: submitted
            ? 'The browser submitted checkout actions, but the merchant confirmation page was not detected.'
            : 'The browser reached checkout and filled payment, but order submission is disabled.',
          step: submitted ? 'submit' : 'review',
          currentUrl,
          merchant: item.merchant || null,
          submitted,
          success: false,
        };
      }

      return {
        ok: true,
        status: 'succeeded',
        code: 'browser_checkout_succeeded',
        message: `Browser checkout completed for ${item.normalizedTitle}.`,
        externalRef: extractOrderId(bodyText) || currentUrl,
        merchant: item.merchant || null,
        currentUrl,
        orderId: extractOrderId(bodyText),
        submitted,
        success: true,
      };
    } catch (error) {
      this.logger.error?.('[browser-checkout] failed', error);
      return {
        ok: false,
        status: 'failed',
        code: 'browser_checkout_failed',
        message: error.message || 'Browser checkout failed.',
      };
    } finally {
      await browser?.close().catch(() => {});
    }
  }
}

export function createBrowserCheckoutServiceFromEnv(env = process.env) {
  return new BrowserCheckoutService({ env });
}

export { sanitizeCheckoutSummary };
