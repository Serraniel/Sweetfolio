<script lang="ts">
	/** Explains which price sources are asked for which identifier (SC-7). */
	import { SOURCE_LABELS, sourcesFor, type TickerKind } from '#lib/fetchers/sources.ts';
	import type { IdentifierType } from '#lib/parsers/identifiers.ts';
	import { app } from '#lib/state/app.svelte.ts';

	let { type, kind }: { type: IdentifierType | null; kind: TickerKind } = $props();

	const chain = (t: IdentifierType, k: TickerKind = 'security') =>
		sourcesFor(t, app.settings, k)
			.map((s) => SOURCE_LABELS[s])
			.join(' → ');
	const rows = $derived([
		{ label: 'ISIN', example: 'IE00B4L5Y983', sources: chain('isin'), note: 'Best choice: finds most securities.' },
		{
			label: 'WKN',
			example: 'A0RPWH',
			sources: chain('wkn'),
			note: 'Translated into an ISIN by Onvista’s search first; the fallbacks need that ISIN.'
		},
		{
			label: 'Symbol',
			example: 'VGWL.DE',
			sources: chain('symbol'),
			note: 'The suffix selects the exchange, e.g. .DE for Xetra; none for US.'
		},
		{
			label: 'Crypto',
			example: 'BTC',
			sources: chain('ticker', 'crypto'),
			note: `Prices in ${app.settings.mainCurrency} where the source offers it.`
		}
	]);
</script>

{#if type}<p class="hint">Sources: {chain(type, kind)}</p>{/if}
<details>
	<summary class="small">Which sources are used?</summary>
	<p class="small muted">Sources are asked in this order until one has prices. They differ by the kind of identifier:</p>
	<dl>
		{#each rows as r (r.label)}
			<dt>{r.label} <span class="mono muted">{r.example}</span></dt>
			<dd>{r.sources}<br /><span class="muted">{r.note}</span></dd>
		{/each}
	</dl>
</details>

<style>
	summary {
		cursor: pointer;
		color: var(--text-2);
	}
	details p {
		margin: 8px 0;
	}
	dl {
		display: grid;
		gap: 2px;
		margin: 0;
		font-size: 0.85rem;
	}
	dt {
		font-weight: 600;
	}
	dd {
		margin: 0 0 8px;
	}
</style>
