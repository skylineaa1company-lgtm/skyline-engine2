export type AppMode = 'mock' | 'dryrun' | 'live'
export type EmailTransportMode = 'manual' | 'dryrun' | 'smtp'
export type InboxMode = 'manual' | 'file' | 'imap' | 'smartlead'
export type LlmProvider = 'groq' | 'openrouter' | 'ollama' | 'openai'

export type EnvMap = Record<string, string | undefined>

export interface LlmConfig {
  /** Provider requested by env. */
  provider: LlmProvider | null
  /** True only when mode is live and the provider slot is fully configured. */
  active: boolean
  baseUrl: string
  apiKey: string
  modelFast: string
  modelSales: string
  paid: boolean
  reason: string
}

export interface ResolvedConfig {
  mode: AppMode
  dataDir: string
  dbAdapter: 'json' | 'mongodb'
  mongoUri?: string
  mongoConfigured: boolean
  engine1OutputDir?: string
  llm: LlmConfig
  openaiApiKeyPresent: boolean
  smtp: {
    host?: string
    port?: number
    user?: string
    pass?: string
    fromName: string
    fromAddress?: string
    configured: boolean
  }
  imap: {
    host?: string
    port?: number
    user?: string
    pass?: string
    configured: boolean
  }
  emailTransport: EmailTransportMode
  inboxMode: InboxMode
  inboxFilePath?: string
  dashboardPasswordPresent: boolean
  dashboardPort: number
  ownerAlertEmail?: string
  secondaryDomain?: string
  greyAccountDetails?: string
  supportFromAddress: string
  paidEstimatedCostPerCallUsd: number
  defaultCaps: {
    paidDailyUsd: number
    freeDailyRequests: number
    perInboxDailySends: number
    bounceRateAutoPause: number
  }
  phase2: {
    smartleadKeyPresent: boolean
    smartleadWebhookEnabled: boolean
    paystackKeyPresent: boolean
    paystackWebhookEnabled: boolean
    verifierKeyPresent: boolean
    productionHost?: string
  }
  env: EnvMap
}

export const PRIMARY_DOMAIN = 'skylinehq.app'
export const SUPPORT_FROM_ADDRESS_DEFAULT = 'support@skylinehq.app'
export const LLM_GROQ_MODEL = 'openai/gpt-oss-120b'
export const LLM_OPENROUTER_MODEL = 'openrouter/free'

function clean(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const v = value.trim()
  return v.length > 0 ? v : undefined
}

function bool(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test((value ?? '').trim())
}

function num(value: string | undefined, fallback: number): number {
  if (!value) return fallback
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function resolveMode(env: EnvMap): AppMode {
  const raw = (clean(env.APP_MODE) ?? 'mock').toLowerCase()
  if (raw === 'dryrun' || raw === 'dry-run' || raw === 'dry_run') return 'dryrun'
  if (raw === 'live') return 'live'
  return 'mock'
}

export function resolveConfig(env: EnvMap, dataDirOverride?: string): ResolvedConfig {
  const mode = resolveMode(env)
  const dataDir = clean(env.DATA_DIR) ?? dataDirOverride ?? './data'

  const smtpHost = clean(env.SMTP_HOST)
  const smtpUser = clean(env.SMTP_USER)
  const smtpPass = clean(env.SMTP_PASS)
  const smtpFrom = clean(env.SMTP_FROM_ADDRESS)
  const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass && smtpFrom)

  const imapHost = clean(env.IMAP_HOST)
  const imapUser = clean(env.IMAP_USER)
  const imapPass = clean(env.IMAP_PASS)
  const imapConfigured = Boolean(imapHost && imapUser && imapPass)

  const pref = clean(env.LLM_PROVIDER)?.toLowerCase() as LlmProvider | undefined
  const llmProvider: LlmProvider | null =
    pref === 'groq' || pref === 'openrouter' || pref === 'ollama' || pref === 'openai' ? pref : null
  const openaiKey = clean(env.OPENAI_API_KEY)

  let baseUrl = ''
  let apiKey = ''
  let modelFast = clean(env.LLM_MODEL_FAST) ?? ''
  let paid = false
  let reason = ''

  if (!llmProvider) {
    reason = 'LLM_PROVIDER slot is blank — mock brain in use'
  } else if (llmProvider === 'groq') {
    baseUrl = clean(env.LLM_BASE_URL) ?? 'https://api.groq.com/openai/v1'
    apiKey = clean(env.LLM_API_KEY) ?? ''
    modelFast = modelFast || LLM_GROQ_MODEL
    reason = apiKey ? '' : 'LLM_API_KEY slot is blank — mock brain in use'
  } else if (llmProvider === 'openrouter') {
    baseUrl = clean(env.LLM_BASE_URL) ?? 'https://openrouter.ai/api/v1'
    apiKey = clean(env.LLM_API_KEY) ?? ''
    modelFast = modelFast || LLM_OPENROUTER_MODEL
    reason = apiKey ? '' : 'LLM_API_KEY slot is blank — mock brain in use'
  } else if (llmProvider === 'ollama') {
    baseUrl = clean(env.LLM_BASE_URL) ?? 'http://127.0.0.1:11434/v1'
    apiKey = clean(env.LLM_API_KEY) ?? 'ollama'
    reason = modelFast ? '' : 'LLM_MODEL_FAST slot is blank — mock brain in use'
  } else {
    // openai
    baseUrl = clean(env.LLM_BASE_URL) ?? 'https://api.openai.com/v1'
    apiKey = clean(env.LLM_API_KEY) ?? openaiKey ?? ''
    paid = true
    reason =
      !apiKey
        ? 'OPENAI_API_KEY / LLM_API_KEY slot is blank — mock brain in use'
        : !modelFast
          ? 'LLM_MODEL_FAST slot is blank — mock brain in use'
          : ''
  }

  const modelSales = clean(env.LLM_MODEL_SALES) ?? modelFast
  if (llmProvider && !reason && !modelSales) reason = 'LLM_MODEL_SALES slot is blank — mock brain in use'

  if (mode !== 'live') {
    reason = mode === 'mock' ? 'Mock mode — deterministic brain, $0' : 'Dry-run — deterministic brain, zero network'
  }

  const active = mode === 'live' && Boolean(llmProvider) && reason === ''

  // Email transport: explicit manual/dryrun wins; smtp only ever in live mode with all slots present.
  const transportPref = clean(env.EMAIL_TRANSPORT)?.toLowerCase()
  let emailTransport: EmailTransportMode
  if (transportPref === 'manual') emailTransport = 'manual'
  else if (mode !== 'live') emailTransport = 'dryrun'
  else if (transportPref === 'smtp' && smtpConfigured) emailTransport = 'smtp'
  else if (transportPref === 'dryrun') emailTransport = 'dryrun'
  else emailTransport = 'manual'

  const inboxPref = clean(env.INBOX_MODE)?.toLowerCase()
  const inboxFilePath = clean(env.INBOX_FILE_PATH)
  let inboxMode: InboxMode = 'manual'
  if (inboxPref === 'file' && inboxFilePath) inboxMode = 'file'
  else if (inboxPref === 'imap' && imapConfigured) inboxMode = 'imap'
  else if (inboxPref === 'smartlead') inboxMode = 'smartlead'
  else if (mode === 'live' && imapConfigured && !inboxPref) inboxMode = 'imap'

  const port = num(clean(env.DASHBOARD_PORT), 3000)

  return {
    mode,
    dataDir,
    dbAdapter: (clean(env.DB_ADAPTER)?.toLowerCase() === 'mongodb' ? 'mongodb' : 'json') as 'json' | 'mongodb',
    mongoUri: clean(env.MONGODB_URI),
    mongoConfigured: Boolean(clean(env.MONGODB_URI)),
    engine1OutputDir: clean(env.ENGINE1_OUTPUT_DIR),
    llm: {
      provider: llmProvider,
      active,
      baseUrl,
      apiKey,
      modelFast,
      modelSales,
      paid,
      reason: reason || 'Live LLM active',
    },
    openaiApiKeyPresent: Boolean(openaiKey),
    smtp: {
      host: smtpHost,
      port: num(clean(env.SMTP_PORT), 587),
      user: smtpUser,
      pass: smtpPass,
      fromName: clean(env.SMTP_FROM_NAME) ?? 'Skyline HQ Team',
      fromAddress: smtpFrom,
      configured: smtpConfigured,
    },
    imap: {
      host: imapHost,
      port: num(clean(env.IMAP_PORT), 993),
      user: imapUser,
      pass: imapPass,
      configured: imapConfigured,
    },
    emailTransport,
    inboxMode,
    inboxFilePath,
    dashboardPasswordPresent: Boolean(clean(env.DASHBOARD_PASSWORD)),
    dashboardPort: port,
    ownerAlertEmail: clean(env.OWNER_ALERT_EMAIL),
    secondaryDomain: clean(env.SECONDARY_DOMAIN),
    greyAccountDetails: clean(env.GREY_ACCOUNT_DETAILS),
    supportFromAddress: clean(env.SUPPORT_FROM_ADDRESS) ?? SUPPORT_FROM_ADDRESS_DEFAULT,
    paidEstimatedCostPerCallUsd: num(clean(env.LLM_PAID_EST_COST_PER_CALL_USD), 0.02),
    defaultCaps: {
      paidDailyUsd: num(clean(env.LLM_PAID_DAILY_CAP_USD), 2.0),
      freeDailyRequests: num(clean(env.LLM_FREE_DAILY_REQUEST_CAP), 100),
      perInboxDailySends: num(clean(env.PER_INBOX_DAILY_SEND_CAP), 5),
      bounceRateAutoPause: num(clean(env.BOUNCE_RATE_AUTO_PAUSE), 0.05),
    },
    phase2: {
      smartleadKeyPresent: Boolean(clean(env.SMARTLEAD_API_KEY)),
      smartleadWebhookEnabled:
        bool(env.SMARTLEAD_WEBHOOK_ENABLED) && Boolean(clean(env.SMARTLEAD_API_KEY)),
      paystackKeyPresent: Boolean(clean(env.PAYSTACK_SECRET_KEY)),
      paystackWebhookEnabled:
        bool(env.PAYSTACK_WEBHOOK_ENABLED) && Boolean(clean(env.PAYSTACK_SECRET_KEY)),
      verifierKeyPresent: Boolean(clean(env.EMAIL_VERIFIER_KEY)),
      productionHost: clean(env.PRODUCTION_HOST),
    },
    env,
  }
}

export interface PlugStatus {
  key: string
  group: 'core' | 'brain' | 'email' | 'engine' | 'phase2'
  label: string
  status: 'PRESENT' | 'MISSING'
  detail: string
  phase2: boolean
  enabled?: boolean
}

/** PRESENT/MISSING only. Never returns env values for secret slots. */
export function plugStatuses(cfg: ResolvedConfig, hasLocalPassword: boolean): PlugStatus[] {
  const p = (present: boolean) => (present ? 'PRESENT' : 'MISSING')
  return [
    {
      key: 'dashboard_password',
      group: 'core',
      label: 'Dashboard password',
      status: p(cfg.dashboardPasswordPresent || hasLocalPassword),
      detail: cfg.dashboardPasswordPresent
        ? 'Set in .env (DASHBOARD_PASSWORD)'
        : hasLocalPassword
          ? 'Set locally in Control Center'
          : 'First-run setup available in mock / dry-run',
      phase2: false,
    },
    {
      key: 'llm_provider',
      group: 'brain',
      label: 'Brain provider (LLM_PROVIDER)',
      status: p(Boolean(cfg.llm.provider)),
      detail: cfg.llm.provider ? cfg.llm.provider : 'Not selected — mock brain',
      phase2: false,
    },
    {
      key: 'llm_api_key',
      group: 'brain',
      label: 'Brain API key (LLM_API_KEY)',
      status: p(
        cfg.llm.provider === 'ollama'
          ? true
          : Boolean(cfg.llm.apiKey && cfg.llm.provider && cfg.llm.provider !== 'openai') ||
              (cfg.llm.provider === 'openai' && cfg.llm.active),
      ),
      detail:
        cfg.llm.provider === 'ollama'
          ? 'Local Ollama needs no key'
          : 'Required for the selected provider',
      phase2: false,
    },
    {
      key: 'llm_models',
      group: 'brain',
      label: 'Model IDs (LLM_MODEL_FAST / LLM_MODEL_SALES)',
      status: p(Boolean(cfg.llm.modelFast && cfg.llm.modelSales)),
      detail: cfg.llm.modelFast ? `${cfg.llm.modelFast}${cfg.llm.modelSales !== cfg.llm.modelFast ? ' / ' + cfg.llm.modelSales : ''}` : 'Not set',
      phase2: false,
    },
    {
      key: 'openai_api_key',
      group: 'brain',
      label: 'OpenAI backup key (OPENAI_API_KEY)',
      status: p(cfg.openaiApiKeyPresent),
      detail: 'Paid fallback provider',
      phase2: false,
    },
    {
      key: 'smtp',
      group: 'email',
      label: 'SMTP secondary mailbox',
      status: p(cfg.smtp.configured),
      detail: cfg.smtp.configured
        ? `${cfg.smtp.host}:${cfg.smtp.port} · from ${cfg.smtp.fromAddress}`
        : 'SMTP_HOST / SMTP_USER / SMTP_PASS / SMTP_FROM_ADDRESS',
      phase2: false,
    },
    {
      key: 'imap',
      group: 'email',
      label: 'IMAP secondary mailbox',
      status: p(cfg.imap.configured),
      detail: cfg.imap.configured ? `${cfg.imap.host}:${cfg.imap.port}` : 'IMAP_HOST / IMAP_USER / IMAP_PASS',
      phase2: false,
    },
    {
      key: 'secondary_domain',
      group: 'email',
      label: 'Secondary saving domain',
      status: p(Boolean(cfg.secondaryDomain)),
      detail: cfg.secondaryDomain ? cfg.secondaryDomain : 'Owner purchase + DNS records',
      phase2: false,
    },
    {
      key: 'owner_alert_email',
      group: 'email',
      label: 'Owner alert email',
      status: p(Boolean(cfg.ownerAlertEmail)),
      detail: 'Where owner alerts are emailed when transport is live',
      phase2: false,
    },
    {
      key: 'grey_account',
      group: 'engine',
      label: 'Grey account details (human payment)',
      status: p(Boolean(cfg.greyAccountDetails)),
      detail: 'Used only in the human-prepared payment instructions draft',
      phase2: false,
    },
    {
      key: 'engine1_output_dir',
      group: 'engine',
      label: 'Engine 1 output directory (ENGINE1_OUTPUT_DIR)',
      status: p(Boolean(cfg.engine1OutputDir)),
      detail: cfg.engine1OutputDir ? 'Bridge writes orders to <dir>/inbox and reads <dir>/out' : 'Blank — mock bridge in use',
      phase2: false,
    },
    {
      key: 'mongodb',
      group: 'engine',
      label: 'MongoDB adapter (DB_ADAPTER=mongodb + MONGODB_URI)',
      status: p(cfg.mongoConfigured && cfg.dbAdapter === 'mongodb'),
      detail: `Active adapter: ${cfg.mongoConfigured && cfg.dbAdapter === 'mongodb' ? 'mongodb' : 'json'}`,
      phase2: true,
    },
    {
      key: 'smartlead_api_key',
      group: 'phase2',
      label: 'Smartlead API key',
      status: p(cfg.phase2.smartleadKeyPresent),
      detail: 'Phase 2 — disabled',
      phase2: true,
      enabled: cfg.phase2.smartleadWebhookEnabled,
    },
    {
      key: 'paystack_secret_key',
      group: 'phase2',
      label: 'Paystack secret key + webhook flag',
      status: p(cfg.phase2.paystackKeyPresent),
      detail: 'Phase 2 — human release lock always stays',
      phase2: true,
      enabled: cfg.phase2.paystackWebhookEnabled,
    },
    {
      key: 'email_verifier_key',
      group: 'phase2',
      label: 'Email verifier key',
      status: p(cfg.phase2.verifierKeyPresent),
      detail: 'Phase 2 — disabled',
      phase2: true,
    },
    {
      key: 'production_host',
      group: 'phase2',
      label: 'Production host settings',
      status: p(Boolean(cfg.phase2.productionHost)),
      detail: 'Phase 2 — Codespace now',
      phase2: true,
    },
  ]
}

export const MODE_LABEL: Record<AppMode, string> = {
  mock: 'MOCK',
  dryrun: 'DRY-RUN',
  live: 'LIVE',
}
