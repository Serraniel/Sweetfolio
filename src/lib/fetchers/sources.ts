/** Which price sources are asked for which kind of identifier, in order (SC-7). */
import type { Settings } from '#lib/domain/types.ts';
import type { IdentifierType } from '#lib/parsers/identifiers.ts';

export type SourceId = 'onvista' | 'ing' | 'justetf' | 'yahoo' | 'alphavantage' | 'coingecko';
/** A plain ticker such as `SAP` can be a security or a cryptocurrency. */
export type TickerKind = 'security' | 'crypto';
export type SourceSettings = Pick<Settings, 'alphaVantageApiKey' | 'corsProxyUrl' | 'dataSourcePrimary' | 'mainCurrency'>;

export const SOURCE_LABELS: Record<SourceId, string> = {
	onvista: 'Onvista',
	ing: 'ING',
	justetf: 'justETF',
	yahoo: 'Yahoo Finance',
	alphavantage: 'Alpha Vantage',
	coingecko: 'CoinGecko'
};

export function sourcesFor(type: IdentifierType, settings: SourceSettings, kind: TickerKind = 'crypto'): SourceId[] {
	if (type === 'symbol' || (type === 'ticker' && kind === 'security')) return ['yahoo'];
	if (type === 'ticker') return settings.corsProxyUrl ? ['onvista', 'coingecko', 'yahoo'] : ['onvista', 'yahoo'];
	const keyless: SourceId[] = ['onvista', 'ing', 'justetf', 'yahoo'];
	if (!settings.alphaVantageApiKey) return keyless;
	return settings.dataSourcePrimary === 'alphavantage' ? ['alphavantage', ...keyless] : [...keyless, 'alphavantage'];
}
