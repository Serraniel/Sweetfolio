# Self-hosting

Sweetfolio is a static site. The Docker image serves it with an unprivileged nginx on **port 8080**.

```bash
docker run -d --name sweetfolio -p 8080:8080 --read-only --tmpfs /tmp ghcr.io/serraniel/sweetfolio:latest
```

or with `docker compose up -d` using the bundled [docker-compose.yml](../docker-compose.yml).

## Image tags

| Tag                 | Meaning                                   |
| ------------------- | ----------------------------------------- |
| `latest`            | Latest release                            |
| `X.Y.Z`, `X.Y`, `X` | Specific release (major tags from 1.0 on) |
| `edge`              | Newest build of `main` (may be unstable)  |
| `edge-<sha>`        | A specific `main` commit                  |

`latest`, `X.Y` and `X` are rebuilt every Monday from the latest release with the newest nginx base image, so security fixes in the base image arrive without a new release. `X.Y.Z` stays exactly the image published with the release.

Images are built for `linux/amd64` and `linux/arm64`.

> **Upgrading from ≤ 0.5.x:** the container now listens on port **8080** instead of 80 (it runs as non-root). Change your port mapping from `-p X:80` to `-p X:8080`.

## Runtime configuration

Mount a `config.json` to `/usr/share/nginx/html/config.json`:

```json
{
	"parqetClientId": "",
	"parqetScope": "portfolio:read"
}
```

- `parqetClientId` — enables Parqet Connect. Register an OAuth client with Parqet and add `https://<your-host>/callback` as redirect URI.

## Reverse proxy

Serve over HTTPS (clipboard, Web Share and the File System Access API require a secure context). The image sends security headers including a Content-Security-Policy that allows outbound `https:` connections, because price data, ECB rates, Parqet and an optional user-configured CORS proxy are called directly from the browser.

Some price sources send no CORS headers, so the image forwards these paths (GET only, and none of the browser's request headers are passed on):

| Path                                                               | Forwarded to                       |
| ------------------------------------------------------------------ | ---------------------------------- |
| `/proxy/ing/api/v1/charts/shm/`                                    | `component-api.wertpapiere.ing.de` |
| `/proxy/justetf/api/etfs/{ISIN}/performance-chart`                 | `www.justetf.com`                  |
| `/proxy/yahoo/v1/finance/search`, `/proxy/yahoo/v8/finance/chart/` | `query1.finance.yahoo.com`         |

These are unofficial interfaces that can change or stop at any time, and Yahoo's data is meant for personal use. If you host Sweetfolio publicly, check the providers' terms; to turn a source off, answer its path with 404 in your reverse proxy and the app uses the next one.

The container needs outbound HTTPS and DNS for them; the DNS servers are taken from `/etc/resolv.conf` at startup and written to `/tmp`, so a read-only root filesystem needs a writable `/tmp` (as in the compose file). A reverse proxy in front must pass `/proxy/` through to the container.

Health check endpoint: `/healthz`.

## Building yourself

```bash
docker build --build-arg APP_VERSION=1.2.3 -t sweetfolio .
# or without Docker
npm ci && npm run build   # static files in build/ — serve with any web server using index.html as SPA fallback
```
