# MeowMovies UI

Frontend UI, routing, themes, watch-party interface, and Android Capacitor shell for MeowMovies.

## Contributor Quick Start (Demo Mode)

Contributors do **not** need backend access, API keys, or streaming configuration to work on the UI.

```bash
bun install
bun run dev
```

When `BACKEND_URL` is unset, `meow-movies-ui` automatically runs in **Demo Mode** using a built-in sample catalog and demo HTML5 video player so all pages, themes, navigation, watchlists, and responsive layouts work out of the box.

## Connecting `meow-movies-backend` (Serverless Deployment)

When deploying serverlessly on **Vercel** or **Netlify**:

1. Set `BACKEND_URL=https://your-backend.example.com` in your serverless project's Environment Variables.
2. Deploy `meow-movies-ui` normally (`bun run build` for Vercel, or `bun run build:netlify` for Netlify).

### How Native Integration Works
- **Serverless API Proxy ([src/routes/api/$.ts](src/routes/api/$.ts)):** Forwards `/api/*` requests natively from the serverless function to `BACKEND_URL` with zero browser CORS overhead.
- **SSR Loaders:** Call `BACKEND_URL` directly on the server when rendering pages.
- **Hosted Player ([src/components/BackendVideoPlayer.tsx](src/components/BackendVideoPlayer.tsx)):** Embeds the hosted player served by `meow-movies-backend` at `/player/movie/:id` and `/player/tv/:id`, communicating playback state over `postMessage`.
- **Android / Static Builds:** Set `VITE_BACKEND_URL=https://your-backend.example.com` before running `bun run build:mobile`.

## Scripts

- `bun run dev` — Start local dev server
- `bun run build` — Build for Vercel serverless SSR
- `bun run build:netlify` — Build for Netlify serverless SSR
- `bun run build:mobile` — Build Capacitor static bundle (`dist-mobile/`)
- `bun test` — Run UI unit tests
- `bun run lint` — Run ESLint
- `bunx tsc --noEmit` — Type-check
