# License and provenance notes

`fomnn-trakteer-MIT.txt` preserves the MIT notice for the upstream client that was previously vendored in this repository.

- Package: `@fomnn/trakteer@0.0.3`
- Upstream source tag: [`v0.0.3`](https://github.com/fomnn/trakteer/tree/v0.0.3)
- Pinned commit: `f059654fee6aae58ee79bd74bf5790b6987fdde5`

The vendored package has been removed. `src/worker/trakteer-client.ts` is now a focused, repository-maintained implementation of the small checkout subset CGS uses; it has no package import or npm dependency. The client still relies on Trakteer's undocumented web endpoints, so removing the package dependency does not eliminate the risk that Trakteer changes those endpoints.
