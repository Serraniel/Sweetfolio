import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchAny, fetchForAsset, fetchSecurity } from './market-data.ts';
import { pacing, resetPacing } from './onvista.ts';
import { sourcesFor } from './sources.ts';
import * as justetf from './justetf.ts';
import * as yahoo from './yahoo.ts';

const settings = { alphaVantageApiKey: '', corsProxyUrl: '', dataSourcePrimary: 'onvista' as const, mainCurrency: 'EUR' };
const ISIN = 'IE00B4L5Y983';

function mockFetch(routes: Array<[RegExp, unknown, number?]>) {
	const calls: string[] = [];
	vi.stubGlobal('fetch', async (url: string) => {
		calls.push(url);
		const route = routes.find(([re]) => re.test(url));
		if (!route) return new Response('not found', { status: 404 });
		return new Response(typeof route[1] === 'string' ? route[1] : JSON.stringify(route[1]), { status: route[2] ?? 200 });
	});
	return calls;
}

const defaultPacing = { ...pacing, backoffMs: [...pacing.backoffMs] };
beforeEach(() => {
	Object.assign(pacing, { minIntervalMs: 0, backoffMs: [], cooldownMs: 0 });
	resetPacing();
	yahoo.resetCooldown();
	yahoo.retry.waitsMs = [1, 1];
});
afterEach(() => {
	vi.unstubAllGlobals();
	Object.assign(pacing, defaultPacing);
});

const SEARCH: [RegExp, unknown] = [
	/search\/facet/,
	{ instrument: { entityType: 'FUND', entitySubType: 'ETF', entityValue: '1', isin: ISIN, name: 'iShares Core MSCI World' } }
];
const REFUSED: [RegExp, unknown, number] = [/api\.onvista\.de.*snapshot/, '', 429];
const JUSTETF: [RegExp, unknown] = [
	/\/proxy\/justetf\/api\/etfs\/IE00B4L5Y983\/performance-chart/,
	{
		series: [
			{ date: '2026-12-18', value: { raw: 130 } },
			{ date: '2026-12-19', value: { raw: 130 } },
			{ date: '2026-12-20', value: { raw: 130 } },
			{ date: '2026-12-21', value: { raw: 131 } },
			{ date: '2026-12-22', value: { raw: null } }
		]
	}
];
const chart = (currency: string, symbol: string, closes: Array<number | null>, type = 'ETF') => ({
	chart: {
		result: [
			{
				meta: { currency, symbol, longName: `${symbol} name`, instrumentType: type, exchangeTimezoneName: 'Europe/Berlin' },
				timestamp: closes.map((_, i) => Date.UTC(2024, 0, 15 + i, 8) / 1000),
				indicators: { quote: [{ close: closes }] }
			}
		],
		error: null
	}
});
const symbols = (...list: Array<[string, string]>) => ({
	quotes: list.map(([symbol, exchange]) => ({ symbol, exchange, quoteType: 'ETF' }))
});

describe('SC-1d justETF fallback', () => {
	it('is used after ING, without the weekend copies, with name and type from the search', async () => {
		const calls = mockFetch([SEARCH, REFUSED, JUSTETF]);
		const r = await fetchSecurity(ISIN, settings);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.data).toMatchObject({ source: 'justetf', name: 'iShares Core MSCI World', classification: 'etf', currency: 'EUR' });
		expect(r.data.prices).toEqual([
			{ date: '2026-12-18', close: 130 },
			{ date: '2026-12-21', close: 131 }
		]);
		expect(calls.findIndex((c) => c.includes('/proxy/ing/'))).toBeLessThan(calls.findIndex((c) => c.includes('/proxy/justetf/')));
		expect(calls.filter((c) => c.includes('search/facet'))).toHaveLength(2); // Onvista itself + once for all fallbacks
	});
	it('resolves a WKN to the ISIN', async () => {
		mockFetch([SEARCH, REFUSED, JUSTETF]);
		const r = await fetchSecurity('A0RPWH', settings);
		expect(r.ok && r.data).toMatchObject({ source: 'justetf', isin: ISIN, wkn: 'A0RPWH' });
	});
	it('still finds the ISIN of a WKN while Onvista prices are in cooldown', async () => {
		pacing.cooldownMs = 60_000;
		const calls = mockFetch([SEARCH, REFUSED, JUSTETF]);
		await fetchSecurity(ISIN, settings);
		const r = await fetchSecurity('A0RPWH', settings);
		expect(r.ok && r.data).toMatchObject({ source: 'justetf', classification: 'etf' });
		expect(calls.filter((c) => c.includes('snapshot'))).toHaveLength(1);
	});
	it('asks for the currency of the asset and refuses unsupported ones', async () => {
		const calls = mockFetch([JUSTETF]);
		expect((await justetf.fetchByISIN(ISIN, 'USD')).currency).toBe('USD');
		expect(calls[0]).toContain('currency=USD');
		await expect(justetf.fetchByISIN(ISIN, 'JPY')).rejects.toThrow('no prices in JPY');
	});
	it('explains a missing proxy (static hosting answers with the app shell)', async () => {
		mockFetch([[/\/proxy\//, '<!doctype html><html></html>']]);
		await expect(justetf.fetchByISIN(ISIN)).rejects.toThrow('no price proxy');
	});
});

describe('SC-1e Yahoo Finance', () => {
	it('prefers Xetra and reads daily closes', async () => {
		const calls = mockFetch([
			[/finance\/search/, symbols(['IWDA.L', 'LSE'], ['EUNL.DE', 'GER'])],
			[/chart\/EUNL\.DE/, chart('EUR', 'EUNL.DE', [80, null, 81])]
		]);
		const d = await yahoo.fetchByISIN(ISIN);
		expect(d).toMatchObject({ symbol: 'EUNL.DE', isin: ISIN, currency: 'EUR', classification: 'etf' });
		expect(d.prices).toEqual([
			{ date: '2024-01-15', close: 80 },
			{ date: '2024-01-17', close: 81 }
		]);
		expect(calls[1]).toMatch(/period1=0&period2=\d+&interval=1d/);
	});
	it('only accepts a listing in the currency of the asset', async () => {
		mockFetch([
			[/finance\/search/, symbols(['IWDA.L', 'LSE'], ['IWDA.AS', 'AMS'])],
			[/IWDA\.L/, chart('USD', 'IWDA.L', [100])],
			[/IWDA\.AS/, chart('EUR', 'IWDA.AS', [80])]
		]);
		expect((await yahoo.fetchByISIN(ISIN, 'EUR')).symbol).toBe('IWDA.AS');
		await expect(yahoo.fetchByISIN(ISIN, 'CHF')).rejects.toThrow('not CHF');
	});
	it('converts pence to pounds', async () => {
		mockFetch([[/VOD\.L/, chart('GBp', 'VOD.L', [250], 'EQUITY')]]);
		const d = await yahoo.fetchBySymbol('VOD.L');
		expect(d).toMatchObject({ currency: 'GBP', classification: 'stock' });
		expect(d.prices[0]!.close).toBeCloseTo(2.5);
	});
	it('leaves out the running trading day', () => {
		const r = chart('EUR', 'X.DE', [80, 81]).chart.result[0]!;
		expect(yahoo.toPricePoints(r, Date.UTC(2024, 0, 16, 12))).toEqual([{ date: '2024-01-15', close: 80 }]);
	});
	it('retries a single 429', async () => {
		let refused = 1;
		vi.stubGlobal('fetch', async () =>
			refused-- > 0 ? new Response('', { status: 429 }) : new Response(JSON.stringify(chart('EUR', 'A.DE', [80])))
		);
		expect((await yahoo.fetchBySymbol('A.DE')).prices).toHaveLength(1);
	});
	it('stops asking when it keeps answering 429', async () => {
		const calls = mockFetch([[/yahoo/, 'Too Many Requests', 429]]);
		await expect(yahoo.fetchBySymbol('A.DE')).rejects.toThrow('429');
		await expect(yahoo.fetchBySymbol('B.DE')).rejects.toThrow('429');
		expect(calls).toHaveLength(3);
	});
});

describe('SC-7 sources per identifier', () => {
	it('lists the order that is used', () => {
		expect(sourcesFor('isin', settings)).toEqual(['onvista', 'ing', 'justetf', 'yahoo']);
		expect(sourcesFor('wkn', { ...settings, alphaVantageApiKey: 'k' }).at(-1)).toBe('alphavantage');
		expect(sourcesFor('isin', { ...settings, alphaVantageApiKey: 'k', dataSourcePrimary: 'alphavantage' })[0]).toBe('alphavantage');
		expect(sourcesFor('symbol', settings)).toEqual(['yahoo']);
		expect(sourcesFor('ticker', settings, 'security')).toEqual(['yahoo']);
		expect(sourcesFor('ticker', { ...settings, corsProxyUrl: 'x' }, 'crypto')).toEqual(['onvista', 'coingecko', 'yahoo']);
	});
	it('a plain ticker is a security or crypto, as chosen', async () => {
		mockFetch([
			[/chart\/SAP\?/, chart('USD', 'SAP', [150], 'EQUITY')],
			[/chart\/BTC-EUR/, chart('EUR', 'BTC-EUR', [40000], 'CRYPTOCURRENCY')]
		]);
		const stock = await fetchAny('sap', settings, { kind: 'security' });
		expect(stock.ok && stock.data).toMatchObject({ symbol: 'SAP', classification: 'stock' });
		const crypto = await fetchAny('BTC', settings, { kind: 'crypto' });
		expect(crypto.ok && crypto.data).toMatchObject({ symbol: 'BTC-EUR', classification: 'crypto', source: 'yahoo' });
	});
});

describe('SC-5 refresh of an asset', () => {
	const asset = { isin: ISIN as string | null, wkn: null, symbol: null as string | null, currency: 'EUR' };
	it('does not merge prices in another currency', async () => {
		mockFetch([
			REFUSED,
			[/\/proxy\/ing\//, { instruments: [{ data: [[Date.UTC(2024, 0, 15), 80]] }] }],
			[/finance\/search/, symbols(['IWDA.L', 'LSE'])],
			[/IWDA\.L/, chart('USD', 'IWDA.L', [100])]
		]);
		const r = await fetchForAsset({ ...asset, currency: 'USD' }, settings);
		expect(r.ok && r.data).toMatchObject({ source: 'yahoo', currency: 'USD' });
	});
	it('uses the symbol when there is no ISIN, or the ISIN has no prices', async () => {
		mockFetch([[/chart\/EUNL\.DE/, chart('EUR', 'EUNL.DE', [80])]]);
		expect((await fetchForAsset({ ...asset, isin: null, symbol: 'EUNL.DE' }, settings)).ok).toBe(true);
		expect((await fetchForAsset({ ...asset, symbol: 'EUNL.DE' }, settings)).ok).toBe(true);
		expect((await fetchForAsset(asset, settings)).ok).toBe(false);
	});
});
