import { describe, expect, it } from 'vitest';
import { applyPriceResolutions, mergeFallbackPrices, mergePrices } from './price-merge.ts';

describe('SC-5 price merge', () => {
	it('adds new dates and reports >1 % deviations as conflicts', () => {
		const r = mergePrices(
			[
				{ date: '2024-01-01', close: 100 },
				{ date: '2024-01-02', close: 100 }
			],
			[
				{ date: '2024-01-02', close: 105 },
				{ date: '2024-01-01', close: 100.5 },
				{ date: '2024-01-03', close: 101 }
			]
		);
		expect(r.addedCount).toBe(1);
		expect(r.conflicts).toEqual([{ date: '2024-01-02', existingClose: 100, fetchedClose: 105 }]);
		expect(r.merged.map((p) => p.close)).toEqual([100, 100, 101]);
		expect(applyPriceResolutions(r.merged, new Map([['2024-01-02', 105]]))[1]!.close).toBe(105);
	});
});

describe('SC-5 merge from a fallback source', () => {
	const stored = [
		{ date: '2024-01-01', close: 100 },
		{ date: '2024-01-02', close: 100 },
		{ date: '2024-01-03', close: 100 }
	];
	it('only appends newer days when both series agree', () => {
		const r = mergeFallbackPrices(stored, [
			{ date: '2023-12-29', close: 90 },
			{ date: '2024-01-01', close: 102 },
			{ date: '2024-01-02', close: 100.1 },
			{ date: '2024-01-03', close: 99.9 },
			{ date: '2024-01-04', close: 101 }
		]);
		expect(r.conflicts).toEqual([]);
		expect(r.addedCount).toBe(1);
		expect(r.merged.at(-1)).toEqual({ date: '2024-01-04', close: 101 });
	});
	it('reports conflicts when the series differ, e.g. after a split', () => {
		const split = stored.map((p) => ({ ...p, close: p.close / 2 }));
		expect(mergeFallbackPrices(stored, split).conflicts).toHaveLength(3);
	});
	it('takes everything for an asset without prices', () => {
		expect(mergeFallbackPrices([], stored).addedCount).toBe(3);
	});
});
