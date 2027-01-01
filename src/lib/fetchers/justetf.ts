/**
 * justETF chart data (keyless fallback for securities, SC-1d).
 *
 * Returns daily market values by ISIN for ETFs, ETCs and ETNs since listing and
 * for many stocks since 2015. The endpoint is undocumented and sends no CORS
 * headers, so it goes through the same-origin proxy (`/proxy/justetf/`).
 */
import { isWeekend, toDayNumber } from '#lib/core/dates.ts';
import { normalizeSeries } from '#lib/core/series.ts';
import type { PricePoint } from '#lib/domain/types.ts';
import { getProxiedJSON, type RequestOptions } from './http.ts';
import type { InstrumentData } from './types.ts';

const CURRENCIES = ['EUR', 'USD', 'CHF', 'GBP'];

interface ChartResponse {
	series?: Array<{ date?: string; value?: { raw?: number | null } }>;
}

/** justETF repeats Friday's value on weekends; those points are not trading days. */
export function toPricePoints(series: ChartResponse['series']): PricePoint[] {
	const out: PricePoint[] = [];
	for (const p of series ?? []) {
		const close = p.value?.raw;
		if (!p.date || close == null || !Number.isFinite(close) || close <= 0) continue;
		if (!isWeekend(toDayNumber(p.date))) out.push({ date: p.date, close });
	}
	return normalizeSeries(out);
}

export async function fetchByISIN(isin: string, currency = 'EUR', opts?: RequestOptions): Promise<InstrumentData> {
	if (!CURRENCIES.includes(currency)) throw new Error(`justETF has no prices in ${currency}.`);
	const query = `locale=en&currency=${currency}&valuesType=MARKET_VALUE&reduceData=false&includeDividends=false`;
	const raw = await getProxiedJSON<ChartResponse>(
		'justETF',
		`/proxy/justetf/api/etfs/${encodeURIComponent(isin)}/performance-chart?${query}`,
		opts
	);
	const prices = toPricePoints(raw.series);
	if (!prices.length) throw new Error(`justETF has no prices for ${isin}.`);
	return { prices, name: null, isin, wkn: null, currency, classification: null, source: 'justetf' };
}
