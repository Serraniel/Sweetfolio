import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { defineConfig } from 'vitest/config';
import type { ProxyOptions } from 'vite';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8')) as { version: string };

function gitTagVersion(): string | undefined {
	try {
		return execFileSync('git', ['describe', '--tags', '--abbrev=0'], { encoding: 'utf-8' }).trim();
	} catch {
		return undefined;
	}
}

const appVersion = (process.env.APP_VERSION || gitTagVersion() || pkg.version).replace(/^v/, '');

/** Same-origin proxies for price sources without CORS; nginx.conf does the same in the image. */
const priceProxy = (name: string, host: string): ProxyOptions => ({
	target: `https://${host}`,
	changeOrigin: true,
	headers: { 'User-Agent': 'Sweetfolio' },
	rewrite: (path) => path.replace(`/proxy/${name}`, ''),
	configure: (server) =>
		server.on('proxyReq', (req) => {
			for (const h of ['cookie', 'referer', 'origin', 'authorization']) req.removeHeader(h);
		})
});
const proxy = {
	'/proxy/ing/api/v1/charts/shm/': priceProxy('ing', 'component-api.wertpapiere.ing.de'),
	'/proxy/justetf/api/etfs/': priceProxy('justetf', 'www.justetf.com'),
	'/proxy/yahoo/v1/finance/search': priceProxy('yahoo', 'query1.finance.yahoo.com'),
	'/proxy/yahoo/v8/finance/chart/': priceProxy('yahoo', 'query1.finance.yahoo.com')
};

export default defineConfig({
	server: { proxy },
	preview: { proxy },
	plugins: [
		sveltekit({
			adapter: adapter({ fallback: 'index.html', precompress: false }),
			version: { name: appVersion }
		})
	],
	define: {
		__APP_VERSION__: JSON.stringify(appVersion)
	},
	worker: {
		format: 'es'
	},
	test: {
		include: ['src/**/*.test.ts', 'tools/*/src/**/*.test.ts'],
		environment: 'node',
		setupFiles: ['src/test/setup.ts']
	}
});
