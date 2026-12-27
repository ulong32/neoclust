# Contributing to neoclust

Contributions, bug reports, and feature suggestions are welcome.

## Development Setup

`neoclust` uses [Vite+](https://viteplus.dev/) (`vp`) for formatting, linting, testing, and packaging.

```bash
vp install
vp check
pnpm run typecheck
vp test --run
vp pack
```

To run the local performance benchmark:

```bash
pnpm run bench
```

## Pull Requests

1. Fork the repository and create a branch from `main`.
2. Add or update unit tests in `test/` for any behavioral changes.
3. Ensure `vp check`, `pnpm run typecheck`, `vp test --run`, and `vp pack` all pass before opening a PR.
4. Keep changes focused and preserve zero runtime dependencies.
