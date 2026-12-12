# Vendored packages

## `xlsx-0.20.3.tgz` (SheetJS Community Edition, Apache-2.0)

Official, unmodified package from <https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz>.

SheetJS no longer publishes to npm: the last version there, 0.18.5, is affected by
GHSA-4r6h-8v6p-xvw6 and GHSA-5pgg-2g8v-p4x9. The package is kept here so installs and CI do not
depend on the SheetJS site. `pnpm-lock.yaml` pins its integrity hash.

`pnpm audit` does not track this package, so check <https://cdn.sheetjs.com/xlsx/> for new releases.
To update it, replace the file, change the path in `packages/client/package.json`, and run
`pnpm install`.
