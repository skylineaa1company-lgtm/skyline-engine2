import fs from 'node:fs';
import path from 'node:path';
import { createJsonStore } from './core/db.js';
import { createAuditLog } from './core/auditLog.js';
import { createSuppressionService } from './core/suppressionService.js';
import { loadLifecycleConfig, createStateMachine } from './core/stateMachine.js';
import { createRecordService } from './core/recordService.js';
import { loadPricingCatalog } from './core/pricingCatalog.js';
import { createLlmClient } from './agents/llmClient.js';
import { createProspectingAgent } from './agents/01_prospectingAgent.js';
import { createConversationAgent } from './agents/02_conversationAgent.js';
import { createSalesAgent } from './agents/03_salesAgent.js';
import { createOrderPrepAgent } from './agents/04_orderPrepAgent.js';
import { createPaymentGate } from './human/paymentGate.js';
import { createEngine1Bridge } from './human/engine1Bridge.js';

export const ENGINE2_ROOT = path.dirname(new URL(import.meta.url).pathname);

export function createEngine2App({ dataDir = path.join(ENGINE2_ROOT, 'data'), env = process.env } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const limitsConfig = JSON.parse(fs.readFileSync(path.join(ENGINE2_ROOT, 'config/limits.json'), 'utf8'));
  const lifecycleConfig = loadLifecycleConfig(path.join(ENGINE2_ROOT, 'config/lifecycle.states.json'));
  const knowledgeBase = fs.readFileSync(path.join(ENGINE2_ROOT, 'config/knowledge.base.md'), 'utf8');
  const pricingCatalog = loadPricingCatalog(path.join(ENGINE2_ROOT, 'config/pricing.catalog.json'));

  const store = createJsonStore(dataDir);
  const auditLog = createAuditLog(store, { dailyApiBudgetUsd: limitsConfig.dailyApiBudgetUsd });
  const suppressionService = createSuppressionService(store, auditLog);
  const stateMachine = createStateMachine(lifecycleConfig);
  const records = createRecordService({ store, stateMachine, suppressionService, auditLog });

  const mode = env.AI_MODE === 'live' ? 'live' : 'mock';
  const llmClient = createLlmClient({
    mode,
    apiKey: env.OPENAI_API_KEY || '',
    auditLog,
    models: {
      prospecting: env.OPENAI_MODEL_PROSPECTING || 'gpt-6-luna',
      conversation: env.OPENAI_MODEL_CONVERSATION || 'gpt-6-luna',
      sales: env.OPENAI_MODEL_SALES || 'gpt-5.4-mini'
    }
  });

  const prospecting = createProspectingAgent({ records, suppressionService, limitsConfig, auditLog });
  const conversation = createConversationAgent({ records, suppressionService, llmClient, auditLog, limitsConfig, knowledgeBase });
  const sales = createSalesAgent({ records, pricingCatalog, llmClient, auditLog, limitsConfig });
  const orderPrep = createOrderPrepAgent({ store, records, limitsConfig, auditLog });
  const paymentGate = createPaymentGate({ store, recordService: records, auditLog });
  const engine1 = createEngine1Bridge({ dataDir, recordService: records, auditLog });

  return {
    root: ENGINE2_ROOT,
    dataDir,
    mode,
    limitsConfig,
    lifecycleConfig,
    knowledgeBase,
    pricingCatalog,
    store,
    auditLog,
    suppressionService,
    stateMachine,
    records,
    llmClient,
    prospecting,
    conversation,
    sales,
    orderPrep,
    paymentGate,
    engine1
  };
}
