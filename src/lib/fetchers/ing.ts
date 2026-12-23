/**
 * ING Wertpapiere chart data (keyless fallback for securities, SC-1).
 *
 * The endpoint behind ING's own instrument pages returns daily closes by ISIN
 * for stocks, ETFs and funds. It sends no CORS headers, so the browser calls it
 * through Sweetfolio's same-origin proxy (`/proxy/ing/`, see nginx.conf and
 * vite.config.ts), which forwards only to this one host. Prices are quoted in
 * EUR. The history starts when ING lists the instrument, which can be later
 * than Onvista's.
 */
import type { PricePoint } from '#lib/domain/types.ts';
import { instantToBerlinDate } from '#lib/core/dates.ts';
import { normalizeSeries } from '#lib/core/series.ts';
import { getJSON, type RequestOptions } from './http.ts';
import type { InstrumentData } from './types.ts';

export const ING_PROXY_PATH = '/proxy/ing/api/v1';

type RawPoint = [number, number | null];

interface ChartResponse {
	instruments?: Array<{ data?: RawPoint[]; isin?: string; name?: string }>;
}

function baseUrl(): string {
	const origin = typeof location === 'undefined' ? 'http://localhost' : location.origin;
	return origin + ING_PROXY_PATH;
}

export function toPricePoints(data: readonly RawPoint[] | undefined): PricePoint[] {
	const out: PricePoint[] = [];
	for (const [t, close] of data ?? []) {
		if (close == null || !Number.isFinite(close) || close <= 0) continue;
		out.push({ date: instantToBerlinDate(t), close });
	}
	return normalizeSeries(out);
}

export async function fetchByISIN(isin: string, opts?: RequestOptions): Promise<InstrumentData> {
	const raw = await getJSON<ChartResponse>(`${baseUrl()}/charts/shm/${encodeURIComponent(isin)}?timeRange=Maximum`, opts);
	const inst = raw.instruments?.[0];
	const prices = toPricePoints(inst?.data);
	if (!inst || prices.length === 0) throw new Error(`ING has no prices for ${isin}.`);
	return {
		prices,
		name: inst.name ?? null,
		isin: inst.isin ?? isin,
		wkn: null,
		currency: 'EUR',
		classification: null,
		source: 'ing'
	};
}
