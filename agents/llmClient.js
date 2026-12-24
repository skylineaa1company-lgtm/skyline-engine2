/**
 * Pluggable LLM Client for Skyline Engine 2.
 * - mode: 'mock' ($0.00 dev/test, deterministic, zero API key required)
 * - mode: 'live' (dynamic import of MIT @openai/agents on Node >=22 + OPENAI_API_KEY)
 *
 * Enforces the owner-confirmed hard daily API spending limit ($2.00/day default)
 * BEFORE every live call and records cost into the immutable audit log.
 */
export function createLlmClient({
  mode = process.env.LLM_MODE || 'mock',
  apiKey = process.env.OPENAI_API_KEY || '',
  routingModel = process.env.MODEL_ROUTING_FAST || 'gpt-6-luna',
  salesModel = process.env.MODEL_SALES_REASONING || 'gpt-5.4-mini',
  auditLog
} = {}) {
  // Dec 2026 published token pricing ($ per 1M tokens) for pre-flight budget estimation
  const RATES_PER_1M = {
    'gpt-6-luna': { input: 0.1, output: 0.5 },
    'gpt-5.4-mini': { input: 0.75, output: 4.5 }
  };

  function estimateCostUsd(model, estInputTokens = 600, estOutputTokens = 250) {
    const rate = RATES_PER_1M[model] || RATES_PER_1M['gpt-5.4-mini'];
    return Number(((estInputTokens / 1e6) * rate.input + (estOutputTokens / 1e6) * rate.output).toFixed(6));
  }

  async function runAgent({ actorRole, modelTier = 'fast', instructions, input, mockHandler, recordId = null }) {
    const model = modelTier === 'sales' ? salesModel : routingModel;

    if (mode === 'mock') {
      const text = typeof mockHandler === 'function' ? await mockHandler({ model, input }) : '';
      auditLog?.record({
        actorRole,
        action: 'llm_mock_call',
        recordId,
        apiCostUsd: 0,
        details: { model, mode: 'mock' }
      });
      return { mode: 'mock', model, text, estimatedCostUsd: 0 };
    }

    if (mode !== 'live') {
      throw new Error(`INVALID_LLM_MODE: "${mode}" (expected "mock" or "live")`);
    }
    if (!apiKey) {
      throw new Error('MISSING_OPENAI_API_KEY: set OPENAI_API_KEY in .env before switching LLM_MODE=live');
    }

    const estInput = Math.ceil(((instructions?.length || 0) + (String(input || '').length)) / 4);
    const estCost = estimateCostUsd(model, estInput, 300);
    auditLog?.assertApiBudgetAvailable(estCost);

    // Dynamic load of MIT-licensed @openai/agents (install on Node >=22 at Step 10)
    let sdk;
    try {
      sdk = await import('@openai/agents');
    } catch {
      throw new Error(
        'OPENAI_AGENTS_SDK_NOT_INSTALLED: run "npm install @openai/agents zod" on Node >=22 for live mode'
      );
    }

    const agent = new sdk.Agent({
      name: actorRole,
      model,
      instructions
    });
    const result = await sdk.run(agent, input);
    const actualCost = estCost; // Replace with result.usage exact tokens when live provider returns usage

    auditLog?.record({
      actorRole,
      action: 'llm_live_call',
      recordId,
      apiCostUsd: actualCost,
      details: { model, mode: 'live' }
    });
    return { mode: 'live', model, text: result.finalOutput || '', estimatedCostUsd: actualCost };
  }

  return { mode, routingModel, salesModel, estimateCostUsd, runAgent };
}
