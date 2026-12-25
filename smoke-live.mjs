/**
 * Skyline Engine 2 — LIVE SMOKE TEST (owner-run, on the machine holding the key)
 *
 * WHAT IT DOES (fake data only, temp storage, cleaned up after):
 *   1) Intake of ONE fake US prospect (example domain, no real person)
 *   2 Agent 2 drafts initial outreach            -> live call #1 (fast model)
 *   3 Fake pricing reply: "how much for 100 verified Texas roofing companies?"
 *   4 Agent 3 builds quote draft                 -> live call #2 (sales model)
 *      ONLY if call #1 passes its checks (hard gate).
 *
 * COST: mock mode = $0. Live mode = exactly 2 estimated calls, expected
 *       well under $0.05 total. Engine 2's $2/day audit cap still applies.
 *
 * SAFETY: this script NEVER prints the API key value — only PRESENT/MISSING.
 *         It reads ./.env itself (Engine 2 has no dotenv loader), real
 *         environment variables win over .env values if already set.
 *
 * RUN:
 *   1) node smoke-live.mjs            (with AI_MODE=mock  -> $0 dress rehearsal)
 *   2) set AI_MODE=live in .env, run again for the real 2-call test.
 * Never re-run live repeatedly to "try again" — each run spends. Share only
 * the RESULT section output with the assistant; never share .env contents.
 */
import fs from 'node:fs';
import os from 'node:os';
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

const ROOT = path.dirname(new URL(import.meta.url).pathname);

// --- tiny .env loader (no dependency, never logs values) ---
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}
loadDotEnv(path.join(ROOT, '.env'));

const MODE = process.env.AI_MODE === 'live' ? 'live' : 'mock';
const API_KEY = process.env.OPENAI_API_KEY || '';
const ROUTING_MODEL = process.env.OPENAI_MODEL_CONVERSATION || process.env.OPENAI_MODEL_PROSPECTING || 'gpt-6-luna';
const SALES_MODEL = process.env.OPENAI_MODEL_SALES || 'gpt-5.4-mini';

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
};

let tmpDir = null;
try {
  console.log('\n===== SKYLINE ENGINE 2 SMOKE TEST =====');
  console.log(`Mode:        ${MODE.toUpperCase()}${MODE === 'mock' ? ' ($0 — no API call will happen)' : ' (LIVE — maximum 2 API calls this run)'}`);
  console.log(`API key:     ${API_KEY ? 'PRESENT (value hidden)' : 'MISSING/BLANK'}`);
  console.log(`Models:      conversation=${ROUTING_MODEL}  sales=${SALES_MODEL}`);

  if (MODE === 'live' && !API_KEY) {
    console.log('\nSTOP: AI_MODE=live but OPENAI_API_KEY is blank in .env. Paste the key first (never in chat).');
    process.exit(2);
  }

  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skyline-smoke-'));
  const limitsConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/limits.json'), 'utf8'));
  const knowledgeBase = fs.readFileSync(path.join(ROOT, 'config/knowledge.base.md'), 'utf8');
  const pricingCatalog = loadPricingCatalog(path.join(ROOT, 'config/pricing.catalog.json'));
  const store = createJsonStore(tmpDir);
  const auditLog = createAuditLog(store, { dailyApiBudgetUsd: limitsConfig.dailyApiBudgetUsd });
  const suppressionService = createSuppressionService(store, auditLog);
  const stateMachine = createStateMachine(loadLifecycleConfig(path.join(ROOT, 'config/lifecycle.states.json')));
  const records = createRecordService({ store, stateMachine, suppressionService, auditLog });
  const llmClient = createLlmClient({ mode: MODE, apiKey: API_KEY, auditLog, routingModel: ROUTING_MODEL, salesModel: SALES_MODEL });
  const prospecting = createProspectingAgent({ records, suppressionService, limitsConfig, auditLog });
  const conversation = createConversationAgent({ records, suppressionService, llmClient, auditLog, limitsConfig, knowledgeBase });
  const sales = createSalesAgent({ records, pricingCatalog, llmClient, auditLog, limitsConfig });

  // 1) ONE fake prospect (example domain — not a real company/person)
  const { accepted, rejected } = prospecting.intakeCandidates({
    candidates: [{
      companyName: 'Lone Star Roofing Marketing (FAKE TEST)',
      website: 'https://lonestarroofing.example',
      industry: 'B2B marketing agency',
      country: 'US',
      employeeCount: 12,
      employeeRange: '10-20',
      employeeRangeVerified: true,
      decisionMakerName: 'Fake Prospect',
      decisionMakerTitle: 'Founder',
      publicContactEmail: 'fake@lonestarroofing.example',
      researchNeedHypothesis: 'Texas roofing company research for client campaigns',
      sourceUrls: ['https://lonestarroofing.example/about'],
      dateVerified: '2026-12-25'
    }]
  });
  if (!check('fake prospect accepted by Agent 1', accepted.length === 1, `accepted=${accepted.length} rejected=${rejected.length}`)) {
    throw new Error('SMOKE_STOP: intake failed, see above.');
  }
  const recordId = accepted[0].recordId;

  // 2) Agent 2 initial outreach draft  -> LIVE CALL #1 (fast model)
  const outreach = await conversation.draftInitialOutreach(recordId);
  console.log('\n----- DRAFT 1: INITIAL OUTREACH (fake prospect) -----');
  console.log(`Subject: ${outreach.draft.subject}`);
  console.log(outreach.draft.body);
  console.log('----- END DRAFT 1 -----\n');

  const draftOk = [
    check('outreach draft stays pending approval', outreach.draft.status === 'draft_pending_approval' && outreach.draft.requiresHumanApproval === true, `status=${outreach.draft.status}`),
    check('outreach has opt-out footer (No thanks/STOP)', /no thanks/i.test(outreach.draft.body) || /\breply\s+["']?stop/i.test(outreach.draft.body)),
    check('outreach does not claim to be a human individual', !/\bI am a human\b|\bI'm a human\b|human employee/i.test(outreach.draft.body)),
    check('outreach names Skyline HQ', /skyline hq/i.test(outreach.draft.body))
  ].every(Boolean);

  if (!draftOk) {
    console.log('\nSTOP GATE: Draft 1 failed a hard check — live call #2 was NOT spent.');
    console.log('Set AI_MODE=mock in .env and send the RESULT output above to the assistant.');
    printResult(recordId, auditLog, MODE);
    process.exit(1);
  }

  // Test-harness only: approve in the TEMP store to reach contacted/pricing steps.
  conversation.markDraftApprovedAndSent({ recordId, draft: outreach.draft, approvedByHuman: true });
  const reply = await conversation.handleIncomingReply({
    recordId,
    replyText: 'Yes, interested — how much for 100 verified Texas roofing companies?'
  });
  check('pricing reply qualifies + hands off to sales', reply.record.status === 'qualified' && reply.handoffTo === 'sales_agent', `status=${reply.record.status}`);

  // 3) Agent 3 quote draft  -> LIVE CALL #2 (sales model), only if gate passed
  const quote = await sales.buildQuoteDraft({
    recordId,
    customerMessage: 'Yes, interested — how much for 100 verified Texas roofing companies?',
    scope: { targetIndustry: 'roofing companies', location: 'Texas, US', quantity: 100 }
  });
  console.log('\n----- DRAFT 2: PRICE QUOTE (100 Texas roofers) -----');
  console.log(quote.draftQuote.body);
  console.log('----- END DRAFT 2 -----\n');

  check('quote SKU is PILOT-100', quote.recommendedSku === 'PILOT-100', `sku=${quote.recommendedSku}`);
  check('quote price is locked $499', quote.approvedPriceUsd === 499, `price=$${quote.approvedPriceUsd}`);
  check('quote body shows $499 and no wrong price', quote.draftQuote.body.includes('499') && !/\$(299|199|399|1499|1500|1,500)\b/.test(quote.draftQuote.body));
  check('quote stays pending human approval', quote.draftQuote.status === 'draft_pending_approval' && quote.draftQuote.requiresHumanApproval === true, `status=${quote.draftQuote.status}`);
  check('no discount granted / no escalation', quote.discountGranted === false && quote.escalateHuman === false,
    quote.escalationReasons.length ? `reasons=${quote.escalationReasons.join(',')}` : 'clean');
  check('quote makes no sales guarantee', !/guarantee[ds]?\b[^.\n]*\b(sales|replies|meetings|conversions|results)\b/i.test(quote.draftQuote.body));

  printResult(recordId, auditLog, MODE);
  const allOk = checks.every((c) => c.ok);
  console.log(allOk ? '\nRESULT: PASS ✅' : '\nRESULT: FAIL ❌ (see FAIL lines above)');
  console.log(MODE === 'live'
    ? 'Next: check platform.openai.com Usage for the named Skyline Engine2 key, then set AI_MODE=mock in .env until production use is approved.'
    : 'Next (mock pass): set AI_MODE=live in .env and run `node smoke-live.mjs` ONE time for the real test.');
  process.exit(allOk ? 0 : 1);
} catch (err) {
  console.log(`\nERROR: ${err?.message || err}`);
  if (MODE === 'live') {
    console.log('Live test stopped on error. Set AI_MODE=mock in .env now, and send the RESULT/ERROR output above (no .env screenshot, no key).');
  } else {
    console.log('Mock run stopped on error — $0 spent. Send the output above to the assistant.');
  }
  process.exit(1);
} finally {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
}

function printResult(recordId, auditLog, mode) {
  const entries = auditLog.forRecord(recordId);
  const liveCalls = entries.filter((e) => e.action === 'llm_live_call');
  const mockCalls = entries.filter((e) => e.action === 'llm_mock_call');
  const liveCost = liveCalls.reduce((sum, e) => sum + Number(e.apiCostUsd || 0), 0);
  console.log('\n----- AUDIT -----');
  console.log(`mode=${mode} llm_live_calls=${liveCalls.length} llm_mock_calls=${mockCalls.length} estimated_live_cost=$${liveCost.toFixed(6)}`);
  for (const e of entries.filter((x) => x.action.startsWith('llm_'))) {
    console.log(`  ${e.action} model=${e.details?.model || '?'} cost=$${Number(e.apiCostUsd || 0).toFixed(6)}`);
  }
  if (mode === 'live') {
    check('live calls audited and cost is pennies (< $0.50)', liveCalls.length >= 1 && liveCost < 0.5, `calls=${liveCalls.length} cost=$${liveCost.toFixed(6)}`);
  }
}
