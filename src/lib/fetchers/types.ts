import type { AssetClassification, Exposure, PricePoint } from '#lib/domain/types.ts';

export interface InstrumentData {
	prices: PricePoint[];
	name: string | null;
	isin: string | null;
	wkn: string | null;
	/** Yahoo symbol the prices came from. */
	symbol?: string | null;
	currency: string | null;
	classification: AssetClassification | null;
	/** Economic exposure, when the source describes it (Onvista). */
	exposure?: Exposure | null;
	source: string;
}

export interface InstrumentInfo {
	name: string;
	isin: string | null;
	wkn: string | null;
	currency: string | null;
	classification: AssetClassification | null;
	exposure?: Exposure | null;
}

export type FetchOutcome =
	| { ok: true; data: InstrumentData }
	/** `rateLimited`: the source keeps refusing requests; further lookups now would fail too. */
	| { ok: false; error: string; rateLimited?: boolean };
