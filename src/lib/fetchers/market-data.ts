/** Source orchestration for price lookups (SC-1 … SC-4, SC-7). */
import type { Asset } from '#lib/domain/types.ts';
import { detectIdentifier, isValidISIN, isValidWKN } from '#lib/parsers/identifiers.ts';
import * as alphavantage from './alphavantage.ts';
import * as coingecko from './coingecko.ts';
import * as ing from './ing.ts';
import * as justetf from './justetf.ts';
import * as onvista from './onvista.ts';
import { sourcesFor, type SourceId, type SourceSettings, type TickerKind } from './sources.ts';
import type { FetchOutcome, InstrumentData } from './types.ts';
import * as yahoo from './yahoo.ts';

export type { SourceSettings } from './sources.ts';

export interface LookupOptions {
	signal?: AbortSignal;
	/** Currency the prices must be in, because they are merged into existing ones. */
	currency?: string;
}

type Attempts = Partial<Record<SourceId, () => Promise<InstrumentData>>>;

async function firstSuccess(order: SourceId[], attempts: Attempts, fallbackMessage: string): Promise<FetchOutcome> {
	const errors: string[] = [];
	let rateLimited = false;
	for (const id of order) {
		try {
			return { ok: true, data: await attempts[id]!() };
		} catch (err) {
			if (err instanceof onvista.RateLimitError) rateLimited = true;
			errors.push(err instanceof Error ? err.message : String(err));
		}
	}
	return { ok: false, error: [fallbackMessage, ...errors].join(' '), rateLimited };
}

export async function fetchSecurity(identifier: string, settings: SourceSettings, options: LookupOptions = {}): Promise<FetchOutcome> {
	const { signal, currency } = options;
	const id = identifier.trim().toUpperCase();
	if (!isValidISIN(id) && !isValidWKN(id)) return { ok: false, error: `"${identifier}" is not a valid ISIN or WKN.` };

	/** What Onvista's search still knows (WKN → ISIN, name, type), asked once. Optional: an ISIN gets prices without it. */
	let search: Promise<Awaited<ReturnType<typeof onvista.findInstrument>>> | null = null;
	const findHit = () =>
		(search ??= onvista.findInstrument(id, { signal, timeoutMs: 8000 }).catch((err) => {
			if (signal?.aborted) throw err;
			return null;
		}));

	const byISIN = async (label: string, run: (isin: string) => Promise<InstrumentData>): Promise<InstrumentData> => {
		const hit = await findHit();
		const isin = isValidISIN(id) ? id : hit?.isin?.toUpperCase();
		if (!isin) throw new Error(`${label} needs an ISIN; none was found for ${id}.`);
		const data = await run(isin);
		if (currency && data.currency !== currency) throw new Error(`${label} quotes ${isin} in ${data.currency}, not ${currency}.`);
		return {
			...data,
			wkn: isValidWKN(id) ? id : null,
			name: data.name ?? hit?.name ?? null,
			classification: hit ? onvista.classificationFor(hit.entityType, hit.entitySubType) : data.classification
		};
	};

	return firstSuccess(
		sourcesFor(isValidISIN(id) ? 'isin' : 'wkn', settings),
		{
			onvista: () => onvista.fetchByIdentifier(id, { signal }),
			ing: () => byISIN('ING', (isin) => ing.fetchByISIN(isin, { signal })),
			justetf: () => byISIN('justETF', (isin) => justetf.fetchByISIN(isin, currency, { signal })),
			yahoo: () => byISIN('Yahoo Finance', (isin) => yahoo.fetchByISIN(isin, currency, { signal })),
			alphavantage: () => alphavantage.fetchSymbol(id, settings.alphaVantageApiKey, { signal })
		},
		`Could not fetch prices for ${id}. You can upload a CSV file instead.`
	);
}

/** Securities, indices and crypto pairs by Yahoo symbol, e.g. `VGWL.DE`. */
export async function fetchSymbol(symbol: string, options: LookupOptions = {}): Promise<FetchOutcome> {
	const s = symbol.trim().toUpperCase();
	const run = async () => {
		const data = await yahoo.fetchBySymbol(s, { signal: options.signal });
		if (options.currency && data.currency !== options.currency)
			throw new Error(`Yahoo Finance quotes ${s} in ${data.currency}, not ${options.currency}.`);
		return data;
	};
	return firstSuccess(['yahoo'], { yahoo: run }, `Could not fetch prices for ${s}. You can upload a CSV file instead.`);
}

export async function fetchCrypto(ticker: string, settings: SourceSettings, signal?: AbortSignal): Promise<FetchOutcome> {
	const t = ticker.trim().toUpperCase();
	const hint = settings.corsProxyUrl ? '' : ' Configure a CORS proxy in Settings to enable the CoinGecko fallback.';
	return firstSuccess(
		sourcesFor('ticker', settings, 'crypto'),
		{
			onvista: () => onvista.fetchCrypto(t, { signal }),
			coingecko: () => coingecko.fetchCrypto(t, settings.mainCurrency, settings.corsProxyUrl, { signal }),
			yahoo: () => yahoo.fetchBySymbol(`${t}-${settings.mainCurrency}`, { signal })
		},
		`Could not fetch prices for ${t}.${hint}`
	);
}

/** Lookup by any identifier (AM-7). `kind` decides what a plain ticker means. */
export async function fetchAny(
	identifier: string,
	settings: SourceSettings,
	options: { signal?: AbortSignal; kind?: TickerKind } = {}
): Promise<FetchOutcome> {
	const { signal, kind = 'crypto' } = options;
	const type = detectIdentifier(identifier);
	if (type === 'isin' || type === 'wkn') return fetchSecurity(identifier, settings, { signal });
	if (type === 'symbol' || (type === 'ticker' && kind === 'security')) return fetchSymbol(identifier, { signal });
	if (type === 'ticker') return fetchCrypto(identifier, settings, signal);
	return { ok: false, error: `"${identifier}" is not a valid ISIN, WKN or symbol.` };
}

type Refreshable = Pick<Asset, 'isin' | 'wkn' | 'symbol' | 'currency'>;

export function isRefreshable(a: Pick<Asset, 'isin' | 'wkn' | 'symbol'>): boolean {
	return !!(a.isin || a.wkn || a.symbol);
}

/** New prices for an existing asset, in its currency (SC-5). */
export async function fetchForAsset(a: Refreshable, settings: SourceSettings): Promise<FetchOutcome> {
	const id = a.isin ?? a.wkn;
	const bySymbol = () => fetchSymbol(a.symbol!, { currency: a.currency });
	if (!id) return a.symbol ? bySymbol() : { ok: false, error: 'The asset has no ISIN, WKN or symbol.' };
	const outcome = await fetchSecurity(id, settings, { currency: a.currency });
	if (outcome.ok || !a.symbol) return outcome;
	const other = await bySymbol();
	return other.ok ? other : outcome;
}

export { onvista };
