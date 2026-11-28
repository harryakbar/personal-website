# harryakbar.github.io — Personal Website

[![codecov](https://codecov.io/github/harryakbar/personal-website/graph/badge.svg?token=TLR57M27LA)](https://codecov.io/github/harryakbar/personal-website)

Personal website and blog for Harry Akbar Ali Munir — Software Engineer at NTUC FairPrice.

## Features

- About / bio page
- Markdown-powered blog
- Static site generation (SSG) with Next.js
- Vercel Analytics + Speed Insights
- SEO optimized with canonical URLs and meta tags
- Unit tests with Jest + React Testing Library

## Tech Stack

- **Framework:** Next.js (TypeScript)
- **Styling:** Tailwind CSS
- **Content:** Markdown with frontmatter (`gray-matter`, `remark`)
- **Testing:** Jest + React Testing Library
- **CI:** GitHub Actions
- **Deploy:** Vercel

## Getting Started

```bash
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### Build

```bash
pnpm build
pnpm start
```

### Test

```bash
pnpm test
```

## Writing a Blog Post

Add a `.md` file to `/_posts/` with frontmatter:

```md
---
title: "My Post Title"
date: "2024-01-01"
excerpt: "Short description"
---

Your content here...
```

The post will be automatically picked up on the next build.

## Live Singapore transit (`/transit`)

A full-screen MapLibre map of Singapore with MRT/LRT trains and buses, all drawn
by a custom WebGL layer in one draw call. Code lives in `components/transit/`.

- **Rail:** real track geometry in `public/data/sg-rail.geojson` (copied from
  [cheeaun/sgraildata](https://github.com/cheeaun/sgraildata)). Trains are
  **simulated**, because LTA does not publish live train positions.
- **Buses:** live from the Worker in [`worker/`](worker/README.md), deployed at
  `https://sg-transit-api.harryakbaram.workers.dev` (the default API URL). Override
  it with `NEXT_PUBLIC_TRANSIT_API_URL`. If the API is down, the page falls back
  to simulated buses. The LTA key stays in the Worker.

## Project Structure

```
├── _posts/           # Markdown blog posts
├── components/       # Reusable UI components
├── pages/            # Next.js pages
├── lib/              # Helpers (markdown parsing, constants)
├── public/           # Static assets
└── worker/           # Hono API on Cloudflare Workers (LTA bus proxy)
```
