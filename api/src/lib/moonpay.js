function getAssetTokenCode({ treasuryAsset, chainId }) {
  if (treasuryAsset === 'RLUSD') return 'rlusd';
  if (treasuryAsset === 'USDC' && chainId === 'eip155:8453') return 'usdc_base';
  if (treasuryAsset === 'USDC') return 'usdc';
  return null;
}

export class MoonPayService {
  constructor({ env = process.env } = {}) {
    this.env = env;
  }

  getStatus({ walletContext }) {
    return {
      enabled: false,
      mode: 'disabled',
      ready: false,
      reason: 'moonpay_removed_from_active_phase_one',
      currencyCode: walletContext ? getAssetTokenCode(walletContext) : null,
      destinationWallet: walletContext?.fundingAddress || null,
      widgetConfigured: false,
      cliInstalled: false,
      authenticated: false,
      webhookVerificationConfigured: false,
    };
  }

  createCheckout({ walletContext }) {
    return {
      status: 'disabled',
      redirectUrl: null,
      authenticated: false,
      integrationMode: 'disabled',
      currencyCode: walletContext ? getAssetTokenCode(walletContext) : null,
      destinationWallet: walletContext?.fundingAddress || null,
      reason: 'moonpay_removed_from_active_phase_one',
    };
  }

  verifyWebhookSignature() {
    return {
      enforced: false,
      valid: false,
      reason: 'moonpay_removed_from_active_phase_one',
    };
  }
}

export function createMoonPayService(options) {
  return new MoonPayService(options);
}
