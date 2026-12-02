import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Strict cost guard enforcing a hard monthly USD cap before any paid API call.
 */
export class CostGuard {
  constructor(dataDir, maxMonthlyUsd = 10) {
    this.dataDir = dataDir;
    this.ledgerPath = path.join(dataDir, 'ledger.json');
    this.maxMonthlyUsd = Number.isFinite(Number(maxMonthlyUsd)) ? Number(maxMonthlyUsd) : 10;
  }

  static currentMonthKey(date = new Date()) {
    return date.toISOString().slice(0, 7);
  }

  async readLedger() {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.ledgerPath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        months: parsed.months || {},
        events: Array.isArray(parsed.events) ? parsed.events : []
      };
    } catch {
      return { months: {}, events: [] };
    }
  }

  async getSummary(monthKey = CostGuard.currentMonthKey()) {
    const ledger = await this.readLedger();
    const spentUsd = Number((ledger.months[monthKey]?.spentUsd || 0).toFixed(4));
    const remainingUsd = Number(Math.max(0, this.maxMonthlyUsd - spentUsd).toFixed(4));
    return {
      month: monthKey,
      maxMonthlyUsd: this.maxMonthlyUsd,
      spentUsd,
      remainingUsd,
      callsCount: ledger.months[monthKey]?.callsCount || 0,
      recentEvents: ledger.events.slice(-15).reverse()
    };
  }

  async assertWithinBudget(estimatedCostUsd, monthKey = CostGuard.currentMonthKey()) {
    const cost = Math.max(0, Number(estimatedCostUsd) || 0);
    if (cost === 0) return { allowed: true, summary: await this.getSummary(monthKey) };

    const summary = await this.getSummary(monthKey);
    if (summary.spentUsd + cost > this.maxMonthlyUsd) {
      const err = new Error(
        `Monthly budget cap reached: spent $${summary.spentUsd.toFixed(4)} + est. $${cost.toFixed(4)} > limit $${this.maxMonthlyUsd.toFixed(2)}.`
      );
      err.code = 'BUDGET_LIMIT_EXCEEDED';
      err.statusCode = 402;
      throw err;
    }
    return { allowed: true, summary };
  }

  async recordCost({ action, provider, model, costUsd, packId = null, tokens = null }, monthKey = CostGuard.currentMonthKey()) {
    const cost = Math.max(0, Number(costUsd) || 0);
    const ledger = await this.readLedger();
    if (!ledger.months[monthKey]) {
      ledger.months[monthKey] = { spentUsd: 0, callsCount: 0 };
    }
    ledger.months[monthKey].spentUsd = Number((ledger.months[monthKey].spentUsd + cost).toFixed(6));
    ledger.months[monthKey].callsCount += 1;

    ledger.events.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      month: monthKey,
      packId,
      action,
      provider,
      model,
      costUsd: cost,
      tokens
    });

    if (ledger.events.length > 500) {
      ledger.events = ledger.events.slice(-500);
    }

    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.writeFile(this.ledgerPath, JSON.stringify(ledger, null, 2), 'utf8');
    return this.getSummary(monthKey);
  }
}

export function estimateLlmCostUsd(provider, model, inputTokens = 1800, outputTokens = 2600) {
  if (!provider || provider === 'offline') return 0;
  const m = String(model || '').toLowerCase();
  if (m.includes('flash-lite')) {
    return Number((((inputTokens * 0.075) + (outputTokens * 0.30)) / 1_000_000).toFixed(5));
  }
  if (m.includes('flash') || m.includes('mini') || m.includes('haiku')) {
    return Number((((inputTokens * 0.15) + (outputTokens * 0.60)) / 1_000_000).toFixed(5));
  }
  return Number((((inputTokens * 1.25) + (outputTokens * 5.0)) / 1_000_000).toFixed(5));
}
