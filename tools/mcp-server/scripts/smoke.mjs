/**
 * Smoke test of the built server (CI): starts dist/index.js over stdio with a
 * small export, lists the tools and calls one with valid and invalid input.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const file = join(mkdtempSync(join(tmpdir(), 'sweetfolio-mcp-')), 'export.json');
writeFileSync(
	file,
	JSON.stringify({
		format: 'sweetfolio-ai',
		version: '2',
		exportedAt: '2024-02-01T00:00:00Z',
		description: '',
		manifest: {},
		data: {
			portfolios: [
				{
					id: 'p1',
					name: 'Depot',
					mode: 'tracked',
					currency: 'EUR',
					targetAllocations: [],
					holdings: [{ assetId: 'a1', assetName: 'World', quantity: 2, averageCost: 10, marketValue: 24, weight: 1 }],
					transactions: [
						{ id: 't1', date: '2024-01-01', type: 'buy', assetId: 'a1' },
						{ id: 't2', date: '2024-02-01', type: 'dividend', assetId: 'a1' }
					]
				}
			],
			assets: [
				{
					id: 'a1',
					name: 'World',
					isin: 'IE00B4L5Y983',
					wkn: null,
					currency: 'EUR',
					classification: 'etf',
					latestPrice: 12,
					latestPriceDate: '2024-02-01',
					priceHistory: [
						{ date: '2024-01-01', close: 10 },
						{ date: '2024-02-01', close: 12 }
					]
				}
			]
		}
	})
);

const client = new Client({ name: 'smoke', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ['dist/index.js', file] }));

function check(ok, message) {
	if (!ok) {
		console.error(`Smoke test failed: ${message}`);
		process.exit(1);
	}
}

const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
const expected = ['get_asset_prices', 'get_assets', 'get_holdings', 'get_portfolios', 'get_transactions'];
check(JSON.stringify(names) === JSON.stringify(expected), `tools ${names.join(', ')}`);

const filtered = await client.callTool({ name: 'get_transactions', arguments: { portfolio: 'Depot', from: '2024-01-15' } });
const rows = JSON.parse(filtered.content[0].text);
check(!filtered.isError && rows.length === 1 && rows[0].id === 't2', `get_transactions returned ${filtered.content[0].text}`);

const invalid = await client.callTool({ name: 'get_transactions', arguments: { portfolio: 42 } }).catch((err) => ({ isError: true, err }));
check(invalid.isError, 'invalid input was accepted');

await client.close();
console.log(`MCP server smoke test passed (${names.length} tools).`);
