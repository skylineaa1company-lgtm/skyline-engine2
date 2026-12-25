import { addAlert } from './alerts'
import { appendAudit } from './audit'
import { assertLlmBudget, recordLlmUsage } from './budget'
import type { AppContext } from './context'
import { kbFactsForPrompt, pricingFactsForPrompt } from './kb'
import { finalizeMessage, validateOutboundMessage } from './messaging'
import { AGENT_ROLE_BY_KEY, type AgentKey, type Database } from './types'

export interface ComposeInput {
  agent: AgentKey
  tier: 'fast' | 'sales'
  task: string
  /** Extra task-specific instructions for the live model. */
  system: string
  prompt: string
  /** Deterministic, already-compliant message used in mock/dry-run and as the safe fallback. */
  mockResult: { subject: string; body: string }
}

export interface ComposeResult {
  subject: string
  body: string
  provider: string
  model: string
  simulated: boolean
  paid: boolean
  costUsd: number
  fallbackUsed?: boolean
}

const AGENT_NAMES: Record<AgentKey, string> = {
  prospecting: 'Skyline Prospecting Agent',
  conversation: 'Skyline Conversation Agent',
  sales: 'Skyline Sales Agent',
  order_prep: 'Skyline Order Preparation Agent',
}

export function baseAgentInstructions(extra: string): string {
  return `You are part of Skyline HQ's Engine 2 team. Sender identity is always "Skyline HQ Team". Never claim to be a human. Use ONLY the Knowledge Base and locked pricing facts below. Never invent clients, testimonials, guarantees, results, features, discounts, or prices. Never include links, URLs, HTML, or attachments. Do not write the opt-out footer; the system appends it. Keep the message plain text.

LOCKED PRICING:
${pricingFactsForPrompt()}

KNOWLEDGE BASE:
${kbFactsForPrompt()}

TASK RULES:
${extra}`
}

/**
 * Compose a compliant outbound message.
 * - Mock and dry-run always use the deterministic template (no network, $0).
 * - Live mode checks the budget BEFORE the paid/free call, uses the OpenAI Agents SDK against the
 *   configured OpenAI-compatible provider, and falls back to the deterministic template whenever the
 *   model output fails any safety rule.
 */
export async function composeMessage(
  ctx: AppContext,
  db: Database,
  input: ComposeInput,
): Promise<ComposeResult> {
  const role = AGENT_ROLE_BY_KEY[input.agent]
  const cfg = ctx.cfg
  const mockValidation = validateOutboundMessage(input.mockResult)
  if (!mockValidation.ok) {
    throw new Error(`Deterministic template failed validation: ${mockValidation.errors.join('; ')}`)
  }

  if (!cfg.llm.active) {
    appendAudit(db, {
      actor: role,
      action: 'llm.call',
      target: input.task,
      detail: `provider=mock model=deterministic requestCount=1 costUsd=0`,
      meta: {
        provider: 'mock',
        model: 'deterministic',
        requestCount: 1,
        costUsd: 0,
        simulated: true,
        task: input.task,
        reason: cfg.llm.reason,
      },
    })
    return {
      ...input.mockResult,
      provider: 'mock',
      model: 'deterministic',
      simulated: true,
      paid: false,
      costUsd: 0,
    }
  }

  const model = input.tier === 'sales' ? cfg.llm.modelSales : cfg.llm.modelFast
  const paid = cfg.llm.paid
  const estimatedCost = paid ? cfg.paidEstimatedCostPerCallUsd : 0

  // Budget check happens BEFORE any network call.
  assertLlmBudget(db, { paid, estimatedCostUsd: estimatedCost })

  try {
    const text = await runAgentsSdk({
      modelId: model,
      apiKey: cfg.llm.apiKey,
      baseUrl: cfg.llm.baseUrl,
      agentName: AGENT_NAMES[input.agent],
      instructions: baseAgentInstructions(input.system),
      prompt: input.prompt,
    })

    const body = finalizeMessage(text)
    const validation = validateOutboundMessage({ subject: input.mockResult.subject, body })
    if (!validation.ok) {
      appendAudit(db, {
        actor: role,
        action: 'llm.output_rejected',
        target: input.task,
        detail: validation.errors.join('; '),
        meta: { provider: cfg.llm.provider, model, fallback: 'deterministic' },
      })
      recordLlmUsage(db, { paid, costUsd: estimatedCost })
      return {
        ...input.mockResult,
        provider: String(cfg.llm.provider),
        model,
        simulated: false,
        paid,
        costUsd: estimatedCost,
        fallbackUsed: true,
      }
    }

    recordLlmUsage(db, { paid, costUsd: estimatedCost })
    appendAudit(db, {
      actor: role,
      action: 'llm.call',
      target: input.task,
      detail: `provider=${cfg.llm.provider} model=${model} requestCount=1 costUsd=${estimatedCost}`,
      meta: {
        provider: cfg.llm.provider,
        model,
        requestCount: 1,
        costUsd: estimatedCost,
        estimated: paid,
        task: input.task,
      },
    })
    return {
      subject: input.mockResult.subject,
      body,
      provider: String(cfg.llm.provider),
      model,
      simulated: false,
      paid,
      costUsd: estimatedCost,
    }
  } catch (err) {
    // A budget error is a hard stop and must propagate to the caller.
    if ((err as { code?: string }).code === 'CAP_REACHED') throw err
    const message = (err as Error).message?.slice(0, 300) ?? 'unknown error'
    appendAudit(db, {
      actor: role,
      action: 'llm.error',
      target: input.task,
      detail: message,
      meta: { provider: cfg.llm.provider, model, fallback: 'deterministic' },
    })
    addAlert(db, {
      type: 'system',
      title: 'LLM call failed — deterministic fallback used',
      detail: `${cfg.llm.provider}/${model}: ${message}`,
    })
    return {
      ...input.mockResult,
      provider: String(cfg.llm.provider),
      model,
      simulated: false,
      paid,
      costUsd: 0,
      fallbackUsed: true,
    }
  }
}

async function runAgentsSdk(input: {
  modelId: string
  apiKey: string
  baseUrl: string
  agentName: string
  instructions: string
  prompt: string
}): Promise<string> {
  // Disable SDK tracing so no data leaves the machine except the model call itself.
  process.env.OPENAI_AGENTS_DISABLE_TRACING = '1'
  const { Agent, run, OpenAIChatCompletionsModel } = await import('@openai/agents')
  const { default: OpenAI } = await import('openai')
  const client = new OpenAI({ apiKey: input.apiKey, baseURL: input.baseUrl })
  const model = new OpenAIChatCompletionsModel(client, input.modelId)
  const agent = new Agent({
    name: input.agentName,
    instructions: input.instructions,
    model,
  })
  const result = await run(agent, input.prompt, { maxTurns: 1 })
  const output = result.finalOutput
  if (typeof output === 'string') return output
  if (output === undefined || output === null) throw new Error('Empty model response')
  return JSON.stringify(output)
}
