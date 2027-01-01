/**
 * Yahoo Finance (keyless fallback, SC-1e): search ISIN → symbol, then daily
 * closes by symbol (split-adjusted, not dividend-adjusted).
 *
 * Unofficial and without CORS headers, so it goes through the same-origin proxy
 * (`/proxy/yahoo/`). Yahoo answers some requests with HTTP 429 at random, so those
 * are retried; when it keeps refusing it is skipped for a while.
 */
import { instantToZonedDate } from '#lib/core/dates.ts';
import { normalizeSeries } from '#lib/core/series.ts';
import type { AssetClassification, PricePoint } from '#lib/domain/types.ts';
import { getProxiedJSON, HttpError, sleep, type RequestOptions } from './http.ts';
import type { InstrumentData } from './types.ts';

export const retry = { waitsMs: [1_000, 3_000], cooldownMs: 600_000 };
/** Listings tried per ISIN when the currency has to match. */
const MAX_LISTINGS = 3;

interface Quote {
	symbol?: string;
	exchange?: string;
	quoteType?: string;
}

interface ChartResponse {
	chart?: {
		result?: Array<{
			meta?: {
				currency?: string;
				symbol?: string;
				longName?: string;
				shortName?: string;
				instrumentType?: string;
				exchangeTimezoneName?: string;
			};
			timestamp?: number[];
			indicators?: { quote?: Array<{ close?: Array<number | null> }> };
		}> | null;
	};
}

type ChartResult = NonNullable<NonNullable<ChartResponse['chart']>['result']>[number];

const CLASSIFICATIONS: Record<string, AssetClassification> = {
	EQUITY: 'stock',
	ETF: 'etf',
	MUTUALFUND: 'fund',
	CRYPTOCURRENCY: 'crypto'
};

/** Exchanges that quote in minor units (pence, cents, agorot). */
const MINOR_UNITS: Record<string, string> = { GBp: 'GBP', GBX: 'GBP', ZAc: 'ZAR', ILA: 'ILS' };

let blockedUntil = 0;

/** Forget the cooldown (tests). */
export function resetCooldown() {
	blockedUntil = 0;
}

async function get<T>(path: string, opts?: RequestOptions): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		if (Date.now() < blockedUntil) throw new Error('Yahoo Finance is refusing requests (HTTP 429).');
		try {
			return await getProxiedJSON<T>('Yahoo Finance', `/proxy/yahoo${path}`, opts);
		} catch (err) {
			if (!(err instanceof HttpError) || err.status !== 429) throw err;
			const wait = retry.waitsMs[attempt];
			if (wait === undefined) blockedUntil = Date.now() + retry.cooldownMs;
			else await sleep(wait, opts?.signal);
		}
	}
}

/** Symbols for an ISIN, Xetra first. */
export async function findSymbols(isin: string, opts?: RequestOptions): Promise<string[]> {
	const data = await get<{ quotes?: Quote[] }>(`/v1/finance/search?q=${encodeURIComponent(isin)}&quotesCount=10&newsCount=0`, opts);
	const quotes = (data.quotes ?? []).filter((q) => q.symbol && (q.quoteType ?? '') in CLASSIFICATIONS);
	return [...quotes.filter((q) => q.exchange === 'GER'), ...quotes.filter((q) => q.exchange !== 'GER')].map((q) => q.symbol!);
}

/** The last point can be a running trading day, so only days before `now`'s date count. */
export function toPricePoints(r: ChartResult, now = Date.now()): PricePoint[] {
	const zone = r.meta?.exchangeTimezoneName ?? 'UTC';
	const scale = (r.meta?.currency ?? '') in MINOR_UNITS ? 0.01 : 1;
	const closes = r.indicators?.quote?.[0]?.close ?? [];
	const today = instantToZonedDate(now, zone);
	const out: PricePoint[] = [];
	for (const [i, t] of (r.timestamp ?? []).entries()) {
		const close = closes[i];
		if (close == null || !Number.isFinite(close) || close <= 0) continue;
		const date = instantToZonedDate(t * 1000, zone);
		if (date < today) out.push({ date, close: close * scale });
	}
	return normalizeSeries(out);
}

export async function fetchBySymbol(symbol: string, opts?: RequestOptions): Promise<InstrumentData> {
	// `range=max` would return monthly points; explicit dates keep them daily.
	const period2 = Math.floor(Date.now() / 1000);
	const raw = await get<ChartResponse>(`/v8/finance/chart/${encodeURIComponent(symbol)}?period1=0&period2=${period2}&interval=1d`, opts);
	const r = raw.chart?.result?.[0];
	const prices = r ? toPricePoints(r) : [];
	if (!r || !prices.length) throw new Error(`Yahoo Finance has no prices for ${symbol}.`);
	const currency = r.meta?.currency ?? null;
	return {
		prices,
		name: r.meta?.longName ?? r.meta?.shortName ?? null,
		isin: null,
		wkn: null,
		symbol: r.meta?.symbol ?? symbol,
		currency: currency && (MINOR_UNITS[currency] ?? currency),
		classification: CLASSIFICATIONS[r.meta?.instrumentType ?? ''] ?? null,
		source: 'yahoo'
	};
}

/** Prices by ISIN; with `currency`, the first listing quoted in it. */
export async function fetchByISIN(isin: string, currency?: string, opts?: RequestOptions): Promise<InstrumentData> {
	const symbols = await findSymbols(isin, opts);
	if (!symbols.length) throw new Error(`Yahoo Finance found no symbol for ${isin}.`);
	let lastError: unknown = null;
	for (const symbol of symbols.slice(0, MAX_LISTINGS)) {
		try {
			const data = await fetchBySymbol(symbol, opts);
			if (!currency || data.currency === currency) return { ...data, isin };
			lastError = new Error(`Yahoo Finance quotes ${isin} in ${data.currency}, not ${currency}.`);
		} catch (err) {
			if (opts?.signal?.aborted) throw err;
			lastError = err;
		}
	}
	throw lastError;
}
