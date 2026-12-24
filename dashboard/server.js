import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createEngine2App, ENGINE2_ROOT } from '../bootstrap.js';
import { ROLES } from '../core/permissions.js';
import { buildInvoiceEmailText, handlePaystackWebhook } from '../human/paymentWebhook.js';

function safeEqual(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function readBody(req, maxBytes = 1_048_576) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error('BODY_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY'
  });
  res.end(body);
}

export function createDashboardServer({ app, password, host = '0.0.0.0', port = 4321, env = process.env }) {
  if (!password || String(password).trim().length < 6) {
    throw new Error('DASHBOARD_PASSWORD_REQUIRED: set DASHBOARD_PASSWORD (min 6 chars) before starting the server');
  }
  const indexHtmlPath = path.join(ENGINE2_ROOT, 'dashboard/index.html');
  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');

  // Ephemeral in-memory drafts queue so human review persists cleanly in server session + DB record
  function checkAuth(req) {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Basic ')) return false;
    let decoded = '';
    try {
      decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    } catch {
      return false;
    }
    const idx = decoded.indexOf(':');
    if (idx === -1) return false;
    const pass = decoded.slice(idx + 1);
    return safeEqual(pass, password);
  }

  function persistDraft(recordId, draftObj) {
    const rec = app.records.getById(recordId);
    if (!rec) return null;
    app.store.updateById('records', 'recordId', recordId, (curr) => {
      curr.pendingDrafts = curr.pendingDrafts || [];
      curr.pendingDrafts.push({ ...draftObj, id: `DRF-${Date.now()}-${Math.floor(Math.random() * 1000)}` });
      return curr;
    });
    return app.records.getById(recordId);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // Public webhook endpoint (signature-verified independently via HMAC-SHA512!)
    if (method === 'POST' && pathname === '/webhooks/payment') {
      try {
        const rawBody = await readBody(req);
        const result = handlePaystackWebhook({
          rawBody,
          signatureHeader: req.headers['x-paystack-signature'],
          env,
          store: app.store,
          paymentGate: app.paymentGate,
          auditLog: app.auditLog
        });
        sendJson(res, result.statusCode, result);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    // All other routes require Basic Auth!
    if (!checkAuth(req)) {
      res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Skyline Engine 2"',
        'Content-Type': 'application/json; charset=utf-8'
      });
      res.end(JSON.stringify({ ok: false, error: 'AUTHENTICATION_REQUIRED' }));
      return;
    }

    try {
      if (method === 'GET' && pathname === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(indexHtml);
        return;
      }

      if (method === 'GET' && pathname === '/api/state') {
        const records = app.records.list();
        const auditLogs = app.store.readAll('audit_log').slice(-200).reverse();
        const suppressions = app.store.readAll('suppression_list');
        const todaySpendUsd = app.auditLog.getDailySpendUsd();
        const verifiedRevenueUsd = records
          .filter((r) => r.payment && Number(r.payment.settledAmountUsd) > 0)
          .reduce((sum, r) => sum + Number(r.payment.settledAmountUsd), 0);

        sendJson(res, 200, {
          ok: true,
          mode: app.mode,
          webhookEnabled: env.ENABLE_PAYMENT_WEBHOOK === 'true',
          pricingCatalog: { version: app.pricingCatalog.version, packages: app.pricingCatalog.list() },
          limits: app.limitsConfig,
          knowledgeBase: app.knowledgeBase,
          stats: {
            totalRecords: records.length,
            awaitingPayment: records.filter((r) => r.status === 'awaiting_payment').length,
            paymentVerified: records.filter((r) => r.status === 'payment_verified').length,
            qaReview: records.filter((r) => r.status === 'quality_review').length,
            delivered: records.filter((r) => r.status === 'delivered' || r.status === 'closed').length,
            suppressed: suppressions.length,
            verifiedRevenueUsd,
            todayApiSpendUsd: Number(todaySpendUsd.toFixed(6)),
            dailyApiBudgetUsd: app.limitsConfig.dailyApiBudgetUsd
          },
          records,
          suppressions,
          auditLogs
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/prospects/intake') {
        const body = JSON.parse(await readBody(req));
        const candidates = Array.isArray(body.candidates) ? body.candidates : [];
        const result = app.prospecting.intakeCandidates({ candidates, dryRun: Boolean(body.dryRun) });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (method === 'POST' && pathname === '/api/conversations/draft') {
        const body = JSON.parse(await readBody(req));
        const out = await app.conversation.draftInitialOutreach(body.recordId);
        persistDraft(body.recordId, { kind: 'initial_outreach', ...out.draft });
        sendJson(res, 200, { ok: true, ...out });
        return;
      }

      if (method === 'POST' && pathname === '/api/conversations/approve-send') {
        const body = JSON.parse(await readBody(req));
        const rec = app.records.getById(body.recordId);
        if (!rec) return sendJson(res, 404, { ok: false, error: 'RECORD_NOT_FOUND' });
        const draft = body.draft || (rec.pendingDrafts || []).slice(-1)[0];
        if (!draft) return sendJson(res, 400, { ok: false, error: 'NO_DRAFT_TO_APPROVE' });
        const updated = app.conversation.markDraftApprovedAndSent({
          recordId: body.recordId,
          draft,
          approvedByHuman: Boolean(body.approvedByHuman)
        });
        sendJson(res, 200, { ok: true, record: updated });
        return;
      }

      if (method === 'POST' && pathname === '/api/conversations/reply') {
        const body = JSON.parse(await readBody(req));
        const out = await app.conversation.handleIncomingReply({
          recordId: body.recordId,
          replyText: body.replyText
        });
        if (out.draftReply) persistDraft(body.recordId, { kind: 'reply', ...out.draftReply });
        sendJson(res, 200, { ok: true, ...out });
        return;
      }

      if (method === 'POST' && pathname === '/api/sales/quote') {
        const body = JSON.parse(await readBody(req));
        const out = await app.sales.buildQuoteDraft({
          recordId: body.recordId,
          customerMessage: body.customerMessage || '',
          scope: body.scope || {}
        });
        sendJson(res, 200, { ok: true, ...out });
        return;
      }

      if (method === 'POST' && pathname === '/api/sales/agree') {
        const body = JSON.parse(await readBody(req));
        const out = app.sales.recordExplicitAgreement({
          recordId: body.recordId,
          sku: body.sku,
          quotedPriceUsd: Number(body.quotedPriceUsd),
          scope: body.scope,
          customerAcceptanceText: body.customerAcceptanceText,
          termsAccepted: Boolean(body.termsAccepted)
        });
        sendJson(res, 200, { ok: true, ...out });
        return;
      }

      if (method === 'POST' && pathname === '/api/orders/prepare') {
        const body = JSON.parse(await readBody(req));
        const out = app.orderPrep.prepareOrder(body.recordId);
        sendJson(res, 200, {
          ok: true,
          ...out,
          invoiceEmailText: buildInvoiceEmailText(out.order)
        });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/orders/invoice-email/')) {
        const recordId = decodeURIComponent(pathname.split('/').pop());
        const rec = app.records.getById(recordId);
        if (!rec || !rec.order) return sendJson(res, 404, { ok: false, error: 'ORDER_NOT_FOUND' });
        sendJson(res, 200, { ok: true, invoiceEmailText: buildInvoiceEmailText(rec.order) });
        return;
      }

      if (method === 'POST' && pathname === '/api/payments/verify') {
        const body = JSON.parse(await readBody(req));
        const updated = app.paymentGate.recordSettledPayment({
          actorRole: ROLES.HUMAN_PAYMENT,
          recordId: body.recordId,
          invoiceId: body.invoiceId,
          provider: body.provider || 'grey_usd_ach',
          providerTxnId: body.providerTxnId,
          settledAmountUsd: Number(body.settledAmountUsd),
          verificationSource: body.confirmedLiveBalance ? 'bank_statement_settled' : 'screenshot'
        });
        sendJson(res, 200, { ok: true, record: updated });
        return;
      }

      if (method === 'POST' && pathname === '/api/engine1/run') {
        const body = JSON.parse(await readBody(req));
        const out = app.engine1.runFulfillment({
          actorRole: ROLES.ENGINE1_BRIDGE,
          recordId: body.recordId,
          rawCandidates: body.rawCandidates || [],
          gateOptions: body.gateOptions || {}
        });
        sendJson(res, 200, { ok: true, record: out.record, report: out.report });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/engine1/download/')) {
        const parts = pathname.split('/');
        const recordId = decodeURIComponent(parts[4] || '');
        const kind = parts[5] || 'csv';
        const rec = app.records.getById(recordId);
        if (!rec || !rec.delivery) return sendJson(res, 404, { ok: false, error: 'DELIVERY_NOT_FOUND' });
        const target = kind === 'ledger' ? rec.delivery.ledgerPath : rec.delivery.csvPath;
        if (!target || !fs.existsSync(target)) return sendJson(res, 404, { ok: false, error: 'FILE_MISSING' });
        res.writeHead(200, {
          'Content-Type': kind === 'ledger' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${path.basename(target)}"`
        });
        res.end(fs.readFileSync(target));
        return;
      }

      if (method === 'POST' && pathname === '/api/qa/deliver') {
        const body = JSON.parse(await readBody(req));
        const updated = app.engine1.approveAndDeliver({
          actorRole: ROLES.HUMAN_QA,
          recordId: body.recordId,
          deliveryNote: body.deliveryNote || '',
          proofRef: body.proofRef || ''
        });
        sendJson(res, 200, { ok: true, record: updated });
        return;
      }

      if (method === 'POST' && pathname === '/api/qa/close') {
        const body = JSON.parse(await readBody(req));
        const updated = app.engine1.closeOrder({
          actorRole: ROLES.HUMAN_QA,
          recordId: body.recordId,
          outcomeNote: body.outcomeNote || 'Completed and closed.'
        });
        sendJson(res, 200, { ok: true, record: updated });
        return;
      }

      if (method === 'POST' && pathname === '/api/suppression/add') {
        const body = JSON.parse(await readBody(req));
        const entry = app.suppressionService.suppress({
          email: body.email || '',
          domain: body.domain || '',
          reason: body.reason || 'manual_opt_out',
          sourceRecordId: body.recordId || null
        });
        sendJson(res, 200, { ok: true, entry });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
  });

  return {
    server,
    start: () =>
      new Promise((resolve) => {
        server.listen(port, host, () => {
          const addr = server.address();
          resolve({ host, port: typeof addr === 'object' ? addr.port : port });
        });
      }),
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

// Direct CLI launch: `node dashboard/server.js`
if (import.meta.url === `file://${process.argv[1]}`) {
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) {
    console.error('ERROR: Set DASHBOARD_PASSWORD env var (min 6 chars) before launching Engine 2 Dashboard.');
    process.exit(1);
  }
  const port = Number(process.env.PORT || 4321);
  const app = createEngine2App({ env: process.env });
  const srv = createDashboardServer({ app, password, host: '0.0.0.0', port, env: process.env });
  srv.start().then((info) => {
    console.log(`Skyline Engine 2 Control Center listening on http://${info.host}:${info.port} (AI_MODE=${app.mode})`);
  });
}
