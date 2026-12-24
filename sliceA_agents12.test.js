import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createJsonStore } from '../core/db.js';
import { ROLES } from '../core/permissions.js';
import { createAuditLog } from '../core/auditLog.js';
import { createSuppressionService } from '../core/suppressionService.js';
import { loadLifecycleConfig, createStateMachine } from '../core/stateMachine.js';
import { createRecordService } from '../core/recordService.js';
import { createLlmClient } from '../agents/llmClient.js';
import { createProspectingAgent } from '../agents/01_prospectingAgent.js';
import { createConversationAgent } from '../agents/02_conversationAgent.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function setupEnv(tmpDir) {
  const store = createJsonStore(tmpDir);
  const limitsConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/limits.json'), 'utf8'));
  const knowledgeBase = fs.readFileSync(path.join(ROOT, 'config/knowledge.base.md'), 'utf8');
  const auditLog = createAuditLog(store, { dailyApiBudgetUsd: limitsConfig.dailyApiBudgetUsd });
  const suppressionService = createSuppressionService(store, auditLog);
  const lifecycleConfig = loadLifecycleConfig(path.join(ROOT, 'config/lifecycle.states.json'));
  const stateMachine = createStateMachine(lifecycleConfig);
  const records = createRecordService({ store, stateMachine, suppressionService, auditLog });
  const llmClient = createLlmClient({ mode: 'mock', auditLog });
  const prospecting = createProspectingAgent({ records, suppressionService, limitsConfig, auditLog });
  const conversation = createConversationAgent({ records, suppressionService, llmClient, auditLog, limitsConfig, knowledgeBase });
  return { store, auditLog, suppressionService, records, llmClient, prospecting, conversation };
}

const candidates = [
  {
    companyName: 'Redwood Demand Partners',
    website: 'https://redwooddemand.example',
    industry: 'B2B marketing agency',
    country: 'US',
    employeeCount: 12,
    employeeRange: '10-20',
    employeeRangeVerified: true,
    decisionMakerName: 'Jordan Lee',
    decisionMakerTitle: 'Founder',
    publicContactEmail: 'jordan@redwooddemand.example',
    researchNeedHypothesis: 'client market-entry campaigns across SaaS verticals',
    sourceUrls: ['https://redwooddemand.example/about'],
    dateVerified: '2026-12-24'
  },
  {
    companyName: 'Thames ABM Group',
    website: 'https://thamesabm.example.co.uk',
    industry: 'Account-based marketing agency',
    country: 'UK',
    employeeCount: 8,
    employeeRange: '5-10',
    employeeRangeVerified: true,
    decisionMakerName: 'Hannah Clarke',
    decisionMakerTitle: 'Managing Director',
    publicContactEmail: 'hannah@thamesabm.example.co.uk',
    researchNeedHypothesis: 'targeted UK enterprise account lists for B2B clients',
    sourceUrls: ['https://thamesabm.example.co.uk/team'],
    dateVerified: '2026-12-24'
  },
  {
    // Outside Phase 1 countries -> MUST be rejected
    companyName: 'Random Shop',
    website: 'https://randomshop.example',
    industry: 'B2B marketing agency',
    country: 'BR',
    decisionMakerTitle: 'Founder',
    publicContactEmail: 'hi@randomshop.example',
    sourceUrls: ['https://randomshop.example'],
    dateVerified: '2026-12-24'
  },
  {
    // Missing sourceUrls -> MUST be rejected
    companyName: 'No Source Agency',
    website: 'https://nosource.example',
    industry: 'B2B marketing agency',
    country: 'CA',
    decisionMakerTitle: 'Agency Owner',
    publicContactEmail: 'owner@nosource.example',
    sourceUrls: [],
    dateVerified: '2026-12-24'
  }
];

describe('Skyline Engine 2 — Slice A (Agents 1 & 2)', () => {
  let tmpDir;
  let env;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skyline-sliceA-'));
    env = setupEnv(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Agent 1 scores valid US/UK B2B agencies and rejects non-ICP / missing-source candidates', () => {
    const res = env.prospecting.intakeCandidates({ candidates });
    assert.equal(res.accepted.length, 2);
    assert.equal(res.rejected.length, 2);
    assert.equal(res.accepted[0].status, 'contact_approved');
    assert.equal(res.accepted[1].status, 'contact_approved');
    assert.equal(res.accepted[0].employeeRangeVerified, true);
    assert.equal(res.accepted[0].researchNeedVerified, false); // never falsely marked verified
  });

  it('2. Agent 2 produces approved "The Skyline HQ Team" drafts with opt-out footer and blocks unapproved sends', async () => {
    const { accepted } = env.prospecting.intakeCandidates({ candidates: candidates.slice(0, 2) });
    const usDraft = await env.conversation.draftInitialOutreach(accepted[0].recordId);
    const ukDraft = await env.conversation.draftInitialOutreach(accepted[1].recordId);

    assert.equal(usDraft.draft.toneProfile, 'US_professional_concise');
    assert.equal(ukDraft.draft.toneProfile, 'UK_professional_polite');
    assert.equal(usDraft.draft.senderIdentity, 'The Skyline HQ Team');
    assert.equal(usDraft.draft.claimsHumanIdentity, false);
    assert.equal(usDraft.draft.hasOptOutFooter, true);
    assert.equal(ukDraft.draft.hasOptOutFooter, true);
    assert.equal(usDraft.draft.requiresHumanApproval, true);
    assert.ok(usDraft.draft.body.includes('https://www.skylinehq.app'));
    assert.ok(usDraft.draft.body.includes("I'm reaching out from the Skyline HQ team."));

    // Must block sending without human approval in draft_only mode!
    assert.throws(
      () => env.conversation.markDraftApprovedAndSent({ recordId: accepted[0].recordId, draft: usDraft.draft, approvedByHuman: false }),
      /HUMAN_APPROVAL_REQUIRED/
    );

    // Print both sample drafts for founder inspection
    console.log('\n===== SAMPLE US DRAFT =====\nSubject:', usDraft.draft.subject, '\n\n' + usDraft.draft.body);
    console.log('\n===== SAMPLE UK DRAFT =====\nSubject:', ukDraft.draft.subject, '\n\n' + ukDraft.draft.body, '\n===========================\n');
  });

  it('3. Handles "No thanks" opt-out permanently, honest AI identity reply, and positive handoff to Sales', async () => {
    const { accepted } = env.prospecting.intakeCandidates({ candidates: candidates.slice(0, 2) });
    const us = accepted[0];
    const uk = accepted[1];

    const usDraft = await env.conversation.draftInitialOutreach(us.recordId);
    env.conversation.markDraftApprovedAndSent({ recordId: us.recordId, draft: usDraft.draft, approvedByHuman: true });

    // Asked directly "Are you an AI?" -> MUST answer honestly!
    const aiQ = await env.conversation.handleIncomingReply({
      recordId: us.recordId,
      replyText: 'Quick question — are you an AI or a human?'
    });
    assert.equal(aiQ.classification.intent, 'ai_identity_question');
    assert.ok(aiQ.draftReply.body.includes("I'm an AI assistant supporting the Skyline HQ team"));

    // Positive reply -> qualified + handoff to sales_agent
    const pos = await env.conversation.handleIncomingReply({
      recordId: us.recordId,
      replyText: 'Yes, interested — can you send a free sample for Austin SaaS?'
    });
    assert.equal(pos.record.status, 'qualified');
    assert.equal(pos.handoffTo, 'sales_agent');

    // "No thanks" on UK -> permanent suppression (matches promise verbatim!)
    const ukDraft = await env.conversation.draftInitialOutreach(uk.recordId);
    env.conversation.markDraftApprovedAndSent({ recordId: uk.recordId, draft: ukDraft.draft, approvedByHuman: true });
    const stopRes = await env.conversation.handleIncomingReply({
      recordId: uk.recordId,
      replyText: 'No thanks.'
    });
    assert.equal(stopRes.record.status, 'opted_out');
    assert.ok(env.suppressionService.isSuppressed({ email: 'hannah@thamesabm.example.co.uk' }));

    // Re-importing same UK email MUST be blocked by Safety Gate before creating record
    const reAdded = env.prospecting.intakeCandidates({
      candidates: [{ ...candidates[1], website: 'https://thamesabm-new.example.co.uk' }]
    });
    assert.equal(reAdded.suppressed.length, 1);
    assert.equal(reAdded.accepted.length, 0);
  });

  it('4. Hostile/GDPR reply suppresses entire domain and escalates to human', async () => {
    const { accepted } = env.prospecting.intakeCandidates({ candidates: [candidates[1]] });
    const uk = accepted[0];
    const draft = await env.conversation.draftInitialOutreach(uk.recordId);
    env.conversation.markDraftApprovedAndSent({ recordId: uk.recordId, draft: draft.draft, approvedByHuman: true });

    const res = await env.conversation.handleIncomingReply({
      recordId: uk.recordId,
      replyText: 'Remove this — reporting this GDPR spam complaint to the ICO.'
    });
    assert.equal(res.record.status, 'opted_out');
    assert.equal(res.escalateHuman, true);
    assert.ok(env.suppressionService.isSuppressed({ domain: 'thamesabm.example.co.uk' }));
  });
});
