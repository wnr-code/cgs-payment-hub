# Upstream provenance

- JSR package: [`@fomnn/trakteer@0.0.3`](https://jsr.io/@fomnn/trakteer/0.0.3)
- Source mirror: [`fomnn/trakteer` tag `v0.0.3`](https://github.com/fomnn/trakteer/tree/v0.0.3)
- Pinned upstream commit: `f059654fee6aae58ee79bd74bf5790b6987fdde5`
- License: MIT; the upstream `LICENSE` file is included.

The `src/` TypeScript files are copied from that pinned tag. `package.json` is a small local packaging shim that exposes the TypeScript entry point to this npm/Workers build. `src/cache.ts` replaces the upstream `@zap-studio/cache`/`@epic-web/cachified` dependency pair with a bounded, single-flight TTL cache of the same scope because `@zap-studio/cache` is not available from the npm registry used in this build environment. Other upstream source modules are unchanged.

This is an unofficial client. Its payment-creation flow uses undocumented Trakteer web endpoints and may stop working or be blocked by Trakteer/Cloudflare without notice. The package creates a pending payment session; it does not verify settlement. CGS separately authenticates and validates provider webhooks before changing a payment to `PAID`.
