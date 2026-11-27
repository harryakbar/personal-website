# sg-transit-api

A small [Hono](https://hono.dev) API on Cloudflare Workers. It proxies LTA DataMall
bus arrivals for the `/transit` page on harryakbar.dev, so the DataMall key never
reaches the browser.

```
GET /api/buses?stop=75009,84009
→ [{ "service": "10", "lat": 1.3521, "lng": 103.9447 }, ...]
```

- Calls DataMall **v3 BusArrival** for each stop (max 30), with the `AccountKey` header from the `LTA_KEY` secret.
- Collects `Latitude`/`Longitude` from `NextBus`, `NextBus2` and `NextBus3`, drops empty or out-of-Singapore points, and removes duplicates (the same bus can appear at several stops).
- Caches each stop set for **20 s** with the Cache API (`X-Cache: HIT|MISS`).
- CORS allows `https://harryakbar.dev`, `https://www.harryakbar.dev` and `http://localhost:*`. Add more origins in `ALLOWED_ORIGINS` in `wrangler.toml`.

## Setup

1. **Get a DataMall key.** Request API access at
   <https://datamall.lta.gov.sg/content/datamall/en/request-for-api.html>. LTA emails you an AccountKey.
2. **Install and log in.**
   ```bash
   cd worker
   npm install
   npx wrangler login
   ```
3. **Store the key as a secret** (it is never committed):
   ```bash
   npx wrangler secret put LTA_KEY
   ```
4. **Deploy.**
   ```bash
   npm run deploy
   ```
   Wrangler prints the URL, for example `https://sg-transit-api.<you>.workers.dev`.
5. **Point the site at it.** In Vercel, set
   `NEXT_PUBLIC_TRANSIT_API_URL=https://sg-transit-api.<you>.workers.dev` and redeploy.
   Without this variable, `/transit` runs in demo mode.

## Local dev

```bash
echo "LTA_KEY=your-key" > .dev.vars   # git-ignored
npm run dev                           # http://localhost:8787
curl "http://localhost:8787/api/buses?stop=75009"
```

Run the site with `NEXT_PUBLIC_TRANSIT_API_URL=http://localhost:8787 pnpm dev`.

## Errors

| Status | Meaning                                         |
| ------ | ----------------------------------------------- |
| 400    | `stop` is missing, or not 1–30 five-digit codes |
| 502    | Every DataMall request failed                   |
| 503    | `LTA_KEY` is not set                            |

If the API fails on the first load, the page falls back to simulated buses.
