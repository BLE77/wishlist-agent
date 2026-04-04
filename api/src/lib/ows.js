import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

function defaultWalletName(userId) {
  return `${userId}-treasury`;
}

function defaultPolicyId(userId) {
  return `${userId}-treasury-policy`;
}

function defaultAgentKeyName(userId) {
  return `${userId}-shopper-agent`;
}

function sanitizeFileSegment(value) {
  return String(value || 'user').replace(/[^a-zA-Z0-9._-]+/g, '-');
}

function isPlaceholder(value) {
  return !value || String(value).includes('demo');
}

function isMeaningfulValue(value) {
  return value !== undefined && value !== null && value !== '';
}

function parseCliBlocks(stdout = '') {
  const lines = stdout.split('\n');
  const blocks = [];
  let current = null;

  for (const line of lines) {
    const trimmed = line.trimEnd();

    if (trimmed.startsWith('ID:')) {
      if (current) blocks.push(current);
      current = {
        id: trimmed.replace(/^ID:\s+/, '').trim(),
        name: null,
        addresses: {},
      };
      continue;
    }

    if (!current) continue;

    if (trimmed.startsWith('Name:')) {
      current.name = trimmed.replace(/^Name:\s+/, '').trim();
      continue;
    }

    const addressMatch = trimmed.match(/^\s*([a-z0-9:.-]+)(?:\s+\([^)]+\))?\s+(?:→|->)\s+(.+)$/i);
    if (addressMatch) {
      current.addresses[addressMatch[1]] = addressMatch[2].trim();
    }
  }

  if (current) blocks.push(current);
  return blocks;
}

function parseWalletCreateOutput(stdout = '') {
  const walletId = stdout.match(/Wallet created:\s+([^\n]+)/)?.[1]?.trim() || null;
  const walletName = stdout.match(/Name:\s+([^\n]+)/)?.[1]?.trim() || null;
  const addresses = {};

  for (const line of stdout.split('\n')) {
    const match = line.match(/^\s*([a-z0-9:.-]+)\s+(?:→|->)\s+(.+)$/i);
    if (match) {
      addresses[match[1]] = match[2].trim();
    }
  }

  return {
    id: walletId,
    name: walletName,
    addresses,
  };
}

function parseKeyCreateOutput(stdout = '') {
  return {
    id: stdout.match(/API key created:\s+([^\n]+)/)?.[1]?.trim() || null,
    token: stdout.match(/(ows_key_[a-zA-Z0-9_-]+)/)?.[1] || null,
  };
}

function parsePolicyList(stdout = '') {
  const policies = [];
  const lines = stdout.split('\n');
  let current = null;

  for (const line of lines) {
    const trimmed = line.trimEnd();

    if (trimmed.startsWith('ID:')) {
      if (current) policies.push(current);
      current = {
        id: trimmed.replace(/^ID:\s+/, '').trim(),
        name: null,
      };
      continue;
    }

    if (!current) continue;
    if (trimmed.startsWith('Name:')) {
      current.name = trimmed.replace(/^Name:\s+/, '').trim();
    }
  }

  if (current) policies.push(current);
  return policies;
}

function parseKeyList(stdout = '') {
  const keys = [];
  const lines = stdout.split('\n');
  let current = null;

  for (const line of lines) {
    const trimmed = line.trimEnd();

    if (trimmed.startsWith('ID:')) {
      if (current) keys.push(current);
      current = {
        id: trimmed.replace(/^ID:\s+/, '').trim(),
        name: null,
      };
      continue;
    }

    if (!current) continue;
    if (trimmed.startsWith('Name:')) {
      current.name = trimmed.replace(/^Name:\s+/, '').trim();
    }
  }

  if (current) keys.push(current);
  return keys;
}

export function deriveOwsChainId(treasuryAsset) {
  return treasuryAsset === 'USDC' ? 'eip155:8453' : 'xrpl:mainnet';
}

function resolveFundingAddress(addresses = {}, chainId) {
  if (!chainId) return null;
  if (addresses[chainId]) return addresses[chainId];

  const normalizedChainId = String(chainId).trim().toLowerCase();
  if (normalizedChainId.startsWith('eip155:')) {
    const evmAddress = Object.entries(addresses).find(([key]) => {
      const normalizedKey = String(key).trim().toLowerCase();
      return normalizedKey === 'eip155'
        || normalizedKey === 'evm'
        || normalizedKey.startsWith('eip155:');
    });

    return evmAddress?.[1] || null;
  }

  return null;
}

function buildPolicyDocument({ policyId, chainId, expiresAt }) {
  const policy = {
    id: policyId,
    name: 'Wishlist Agent Treasury Guardrails',
    version: 1,
    created_at: new Date().toISOString(),
    rules: [
      {
        type: 'allowed_chains',
        chain_ids: [chainId],
      },
    ],
    action: 'deny',
  };

  if (expiresAt) {
    policy.rules.push({
      type: 'expires_at',
      timestamp: expiresAt,
    });
  }

  return policy;
}

function classifyWalletSecret(secret = '') {
  const trimmed = String(secret || '').trim();
  if (!trimmed) return null;
  const mnemonicWords = trimmed.split(/\s+/).filter(Boolean);
  if (mnemonicWords.length >= 12 && mnemonicWords.length <= 24) {
    return 'mnemonic';
  }

  if (/^(0x)?[a-fA-F0-9]{32,}$/.test(trimmed)) {
    return 'private_key';
  }

  return null;
}

function shellEscapeArg(value = '') {
  return `'${String(value).replace(/'/g, `'\"'\"'`)}'`;
}

function normalizeCliText(value = '') {
  return String(value || '')
    .replace(/\r/g, '\n')
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');
}

function extractWalletSecret(stdout = '') {
  const lines = normalizeCliText(stdout)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const candidate = lines[index];
    const kind = classifyWalletSecret(candidate);
    if (kind) {
      return {
        secret: candidate,
        kind,
      };
    }
  }

  return {
    secret: null,
    kind: null,
  };
}

export class OwsService {
  constructor({
    env = process.env,
    fileExists = existsSync,
    runCommand = null,
  } = {}) {
    this.env = env;
    this.backend = 'ows';
    this.fileExists = fileExists;
    this.runCommand = runCommand;
  }

  getMode() {
    return this.env.OWS_MODE || 'mock';
  }

  getCliPath() {
    return this.env.OWS_CLI_PATH || 'ows';
  }

  getWalletName(profile, walletContext = null) {
    if (isMeaningfulValue(walletContext?.walletName)) {
      return walletContext.walletName;
    }

    return this.env.OWS_WALLET_NAME || defaultWalletName(profile.userId);
  }

  getPolicyId(profile, walletContext = null) {
    if (isMeaningfulValue(walletContext?.owsPolicyId) && !isPlaceholder(walletContext.owsPolicyId)) {
      return walletContext.owsPolicyId;
    }

    return this.env.OWS_POLICY_ID || defaultPolicyId(profile.userId);
  }

  getAgentKeyName(profile, walletContext = null) {
    if (isMeaningfulValue(walletContext?.agentKeyName)) {
      return walletContext.agentKeyName;
    }

    return this.env.OWS_AGENT_KEY_NAME || defaultAgentKeyName(profile.userId);
  }

  getAgentTokenPath(profile, walletContext = null) {
    if (isMeaningfulValue(walletContext?.agentTokenPath)) {
      return walletContext.agentTokenPath;
    }

    const explicit = this.env.OWS_AGENT_TOKEN_PATH || null;
    if (explicit && explicit.includes('{userId}')) {
      return explicit.replaceAll('{userId}', sanitizeFileSegment(profile.userId));
    }

    const dir = this.env.OWS_AGENT_TOKEN_DIR || null;
    if (dir) {
      return join(dir, `${sanitizeFileSegment(profile.userId)}-ows-agent-token.txt`);
    }

    return explicit;
  }

  getMissingLiveEnv(profile = { userId: 'user' }) {
    const missing = [];

    if (!this.getAgentTokenPath(profile)) {
      missing.push('OWS_AGENT_TOKEN_DIR or OWS_AGENT_TOKEN_PATH');
    }

    return missing;
  }

  isLiveConfigured(profile) {
    return this.getMissingLiveEnv(profile).length === 0;
  }

  canProvision(profile) {
    return this.getMode() === 'live' && this.hasCliInstalled() && this.isLiveConfigured(profile);
  }

  executeCli(args) {
    if (this.runCommand) {
      return this.runCommand(this.getCliPath(), args);
    }

    const result = spawnSync(this.getCliPath(), args, {
      encoding: 'utf8',
      env: this.env,
    });

    return {
      status: result.status ?? 1,
      stdout: result.stdout || '',
      stderr: result.stderr || '',
      error: result.error || null,
    };
  }

  executeInteractiveCli(args) {
    const cliPath = this.getCliPath();
    const linuxResult = spawnSync('script', [
      '-q',
      '-c',
      [cliPath, ...args].map(shellEscapeArg).join(' '),
      '/dev/null',
    ], {
      encoding: 'utf8',
      env: this.env,
    });

    if (!linuxResult.error && linuxResult.status === 0) {
      return {
        status: linuxResult.status ?? 1,
        stdout: linuxResult.stdout || '',
        stderr: linuxResult.stderr || '',
        error: null,
      };
    }

    const bsdResult = spawnSync('script', ['-q', '/dev/null', cliPath, ...args], {
      encoding: 'utf8',
      env: this.env,
    });

    return {
      status: bsdResult.status ?? linuxResult.status ?? 1,
      stdout: bsdResult.stdout || linuxResult.stdout || '',
      stderr: bsdResult.stderr || linuxResult.stderr || '',
      error: bsdResult.error || linuxResult.error || null,
    };
  }

  hasCliInstalled() {
    const cliPath = this.getCliPath();
    if (cliPath.includes('/') && !this.fileExists(cliPath)) {
      return false;
    }

    const result = this.executeCli(['--help']);
    return result.status === 0;
  }

  inspectRuntime({ profile, walletContext = null, walletName, walletId, policyId, agentKeyName }) {
    const tokenPath = this.getAgentTokenPath(profile, walletContext);
    const cliInstalled = this.hasCliInstalled();
    const liveEnvConfigured = this.isLiveConfigured(profile);
    const tokenPathConfigured = Boolean(tokenPath);
    const tokenPresent = tokenPathConfigured ? this.fileExists(tokenPath) : false;

    const runtime = {
      cliPath: this.getCliPath(),
      cliInstalled,
      liveEnvConfigured,
      tokenPath,
      tokenPathConfigured,
      tokenPresent,
      walletExists: false,
      policyExists: false,
      agentKeyExists: false,
      readyForWorker: false,
      provisioningAvailable: this.canProvision(profile),
    };

    if (this.getMode() === 'mock' || !cliInstalled) {
      return runtime;
    }

    const walletList = this.executeCli(['wallet', 'list']);
    const policyList = this.executeCli(['policy', 'list']);
    const keyList = this.executeCli(['key', 'list']);

    const wallets = walletList.status === 0 ? parseCliBlocks(walletList.stdout) : [];
    const policies = policyList.status === 0 ? parsePolicyList(policyList.stdout) : [];
    const keys = keyList.status === 0 ? parseKeyList(keyList.stdout) : [];

    runtime.walletExists = wallets.some((wallet) => wallet.name === walletName || wallet.id === walletId);
    runtime.policyExists = policies.some((policy) => policy.id === policyId);
    runtime.agentKeyExists = keys.some((key) => key.name === agentKeyName);
    runtime.readyForWorker = runtime.walletExists
      && runtime.policyExists
      && runtime.agentKeyExists
      && runtime.tokenPresent;

    return runtime;
  }

  buildSetupPlan({ profile, walletContext }) {
    const walletName = this.getWalletName(profile, walletContext);
    const policyId = isPlaceholder(walletContext.owsPolicyId)
      ? this.getPolicyId(profile, walletContext)
      : walletContext.owsPolicyId;
    const agentKeyName = this.getAgentKeyName(profile, walletContext);
    const policyDocument = buildPolicyDocument({
      policyId,
      chainId: walletContext.chainId,
      expiresAt: this.env.OWS_POLICY_EXPIRES_AT || null,
    });

    return {
      mode: this.getMode(),
      configured: this.isLiveConfigured(profile),
      missingLiveEnv: this.getMissingLiveEnv(profile),
      wallet: {
        userId: profile.userId,
        walletId: walletContext.owsWalletId,
        walletName,
        chainId: walletContext.chainId,
        treasuryAsset: walletContext.treasuryAsset,
        fundingAddress: walletContext.fundingAddress,
      },
      policy: {
        policyId,
        policyDocument,
        attachesToWalletId: walletContext.owsWalletId,
      },
      agentKey: {
        agentKeyId: walletContext.agentApiKeyId,
        agentKeyName,
        tokenPrefix: 'ows_key_',
        attachesToWalletId: walletContext.owsWalletId,
        attachesToPolicyId: policyId,
        tokenPath: this.getAgentTokenPath(profile, walletContext),
      },
      runtime: this.inspectRuntime({
        profile,
        walletContext,
        walletName,
        walletId: walletContext.owsWalletId,
        policyId,
        agentKeyName,
      }),
      bootstrap: [
        {
          step: 'create_wallet',
          command: `ows wallet create --name "${walletName}"`,
        },
        {
          step: 'create_policy',
          command: 'ows policy create --file policy.json',
          file: 'policy.json',
          contents: policyDocument,
        },
        {
          step: 'create_agent_key',
          command: `ows key create --name "${agentKeyName}" --wallet "${walletName}" --policy "${policyId}"`,
        },
      ],
      notes: [
        'One user gets one treasury wallet.',
        'The policy is attached to that wallet and denies anything outside the allowed chain.',
        'The agent key is the only credential the worker should use for signing.',
        'Direct crypto funding is the active Phase 1 path; MoonPay is optional launch onboarding.',
      ],
    };
  }

  findWalletByName(walletName) {
    const walletList = this.executeCli(['wallet', 'list']);
    if (walletList.status !== 0) {
      throw new Error(walletList.stderr || 'Unable to list OWS wallets');
    }

    return parseCliBlocks(walletList.stdout).find((wallet) => wallet.name === walletName) || null;
  }

  ensurePolicy({ profile, policyId, chainId }) {
    const policyList = this.executeCli(['policy', 'list']);
    if (policyList.status !== 0) {
      throw new Error(policyList.stderr || 'Unable to list OWS policies');
    }

    const existing = parsePolicyList(policyList.stdout).find((policy) => policy.id === policyId);
    if (existing) {
      return { id: existing.id, created: false };
    }

    const policyDocument = buildPolicyDocument({
      policyId,
      chainId,
      expiresAt: this.env.OWS_POLICY_EXPIRES_AT || null,
    });

    return {
      id: policyId,
      created: true,
      create: async () => {
        const tmpPrefix = join(tmpdir(), `wishlist-agent-policy-${sanitizeFileSegment(profile.userId)}-`);
        const tmpDir = await mkdtemp(tmpPrefix);
        const filePath = join(tmpDir, `${policyId}.json`);

        try {
          await writeFile(filePath, JSON.stringify(policyDocument, null, 2), 'utf8');
          const result = this.executeCli(['policy', 'create', '--file', filePath]);
          if (result.status !== 0) {
            throw new Error(result.stderr || 'Unable to create OWS policy');
          }
          return {
            id: policyId,
            created: true,
          };
        } finally {
          await rm(tmpDir, { recursive: true, force: true });
        }
      },
    };
  }

  async ensureAgentKey({ profile, walletContext = null, walletName, policyId, agentKeyName }) {
    const tokenPath = this.getAgentTokenPath(profile, walletContext);
    if (!tokenPath) {
      throw new Error('OWS agent token path is not configured');
    }

    const keyList = this.executeCli(['key', 'list']);
    if (keyList.status !== 0) {
      throw new Error(keyList.stderr || 'Unable to list OWS API keys');
    }

    const existing = parseKeyList(keyList.stdout).find((key) => key.name === agentKeyName);
    if (existing) {
      if (!this.fileExists(tokenPath)) {
        throw new Error(`OWS key ${agentKeyName} already exists, but token file is missing at ${tokenPath}`);
      }

      return {
        id: existing.id,
        tokenPath,
        created: false,
      };
    }

    const result = this.executeCli([
      'key',
      'create',
      '--name',
      agentKeyName,
      '--wallet',
      walletName,
      '--policy',
      policyId,
    ]);

    if (result.status !== 0) {
      throw new Error(result.stderr || 'Unable to create OWS agent key');
    }

    const parsed = parseKeyCreateOutput(result.stdout);
    if (!parsed.id || !parsed.token) {
      throw new Error('Unable to parse OWS agent key output');
    }

    await mkdir(dirname(tokenPath), { recursive: true });
    await writeFile(tokenPath, `${parsed.token}\n`, 'utf8');
    await chmod(tokenPath, 0o600);

    return {
      id: parsed.id,
      tokenPath,
      created: true,
    };
  }

  exportWalletSecret(walletName) {
    let result = this.executeCli(['wallet', 'export', '--wallet', walletName]);
    const requiresInteractiveTerminal = String(result.stderr || result.stdout || '')
      .toLowerCase()
      .includes('requires an interactive terminal');

    if (result.status !== 0 && requiresInteractiveTerminal) {
      result = this.executeInteractiveCli(['wallet', 'export', '--wallet', walletName]);
    }

    if (result.status !== 0) {
      throw new Error(result.stderr || `Unable to export OWS wallet secret for ${walletName}`);
    }

    const { secret, kind } = extractWalletSecret(result.stdout);
    if (!secret || !kind) {
      throw new Error(`OWS wallet export for ${walletName} returned an empty secret`);
    }

    return { secret, kind };
  }

  async provisionWalletContext({ profile, walletContext }) {
    if (!this.canProvision(profile)) {
      throw new Error('OWS live provisioning is not available in the current environment');
    }

    const walletName = this.getWalletName(profile, walletContext);
    const policyId = isPlaceholder(walletContext.owsPolicyId)
      ? this.getPolicyId(profile, walletContext)
      : walletContext.owsPolicyId;
    const agentKeyName = this.getAgentKeyName(profile, walletContext);

    let wallet = this.findWalletByName(walletName);
    let walletCreated = false;

    if (!wallet) {
      const createResult = this.executeCli(['wallet', 'create', '--name', walletName]);
      if (createResult.status !== 0) {
        throw new Error(createResult.stderr || 'Unable to create OWS wallet');
      }
      wallet = parseWalletCreateOutput(createResult.stdout);
      walletCreated = true;
    }

    if (!wallet?.id) {
      throw new Error(`Unable to resolve OWS wallet for ${walletName}`);
    }

    const fundingAddress = resolveFundingAddress(wallet.addresses, walletContext.chainId);
    if (!fundingAddress) {
      throw new Error(`OWS wallet ${walletName} does not expose an address for ${walletContext.chainId}`);
    }

    const policyState = this.ensurePolicy({
      profile,
      policyId,
      chainId: walletContext.chainId,
    });
    const policy = policyState.created ? await policyState.create() : policyState;

    const agentKey = await this.ensureAgentKey({
      profile,
      walletContext,
      walletName,
      policyId,
      agentKeyName,
    });
    const walletSecret = this.exportWalletSecret(walletName);

    return {
      walletContext: {
        ...walletContext,
        userId: profile.userId,
        owsWalletId: wallet.id,
        owsPolicyId: policy.id,
        agentApiKeyId: agentKey.id,
        walletName,
        agentKeyName,
        agentTokenPath: agentKey.tokenPath,
        walletSecret: walletSecret.secret,
        walletSecretKind: walletSecret.kind,
        fundingAddress,
        provisionedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      provisioned: true,
      walletCreated,
      policyCreated: Boolean(policy.created),
      agentKeyCreated: agentKey.created,
      tokenPath: agentKey.tokenPath,
      walletName,
      agentKeyName,
      policyId,
    };
  }
}

export function createOwsService(options) {
  return new OwsService(options);
}
