/** Merging freshly fetched prices into stored ones (SC-5). */
import type { PricePoint } from '#lib/domain/types.ts';
import { normalizeSeries } from './series.ts';

export interface PriceConflict {
	date: string;
	existingClose: number;
	fetchedClose: number;
}

export interface PriceMergeResult {
	merged: PricePoint[];
	conflicts: PriceConflict[];
	addedCount: number;
}

export const PRICE_CONFLICT_THRESHOLD = 0.01;

export function mergePrices(existing: readonly PricePoint[], fetched: readonly PricePoint[]): PriceMergeResult {
	const map = new Map(existing.map((p) => [p.date, p.close]));
	const conflicts: PriceConflict[] = [];
	let addedCount = 0;
	for (const f of fetched) {
		const e = map.get(f.date);
		if (e === undefined) {
			map.set(f.date, f.close);
			addedCount++;
		} else if (e !== 0 && Math.abs(f.close - e) / Math.abs(e) > PRICE_CONFLICT_THRESHOLD) {
			conflicts.push({ date: f.date, existingClose: e, fetchedClose: f.close });
		}
	}
	const merged = normalizeSeries([...map.entries()].map(([date, close]) => ({ date, close })));
	return { merged, conflicts, addedCount };
}

/** Common days compared, and how far two sources may differ, to count as the same price series. */
const COMPARE_DAYS = 20;
const SAME_SERIES_THRESHOLD = 0.03;

/**
 * Merge prices from a fallback source. Exchanges and closing times differ, so
 * overlapping days would report conflicts that are none: when both series agree
 * on the latest common days, only days after the stored history are added.
 * Otherwise (e.g. a split) it is a normal merge, so the user sees the conflicts.
 */
export function mergeFallbackPrices(existing: readonly PricePoint[], fetched: readonly PricePoint[]): PriceMergeResult {
	const stored = new Map(existing.map((p) => [p.date, p.close]));
	const deviations = fetched
		.filter((f) => stored.get(f.date))
		.sort((a, b) => a.date.localeCompare(b.date))
		.slice(-COMPARE_DAYS)
		.map((f) => Math.abs(f.close / stored.get(f.date)! - 1))
		.sort((a, b) => a - b);
	const median = deviations[Math.floor(deviations.length / 2)];
	if (median === undefined || median > SAME_SERIES_THRESHOLD) return mergePrices(existing, fetched);
	const last = existing.reduce((max, p) => (p.date > max ? p.date : max), '');
	return mergePrices(
		existing,
		fetched.filter((f) => f.date > last)
	);
}

/** Apply chosen conflict resolutions (dates for which the fetched value should be used). */
export function applyPriceResolutions(prices: readonly PricePoint[], useFetched: ReadonlyMap<string, number>): PricePoint[] {
	return prices.map((p) => (useFetched.has(p.date) ? { date: p.date, close: useFetched.get(p.date)! } : p));
}
