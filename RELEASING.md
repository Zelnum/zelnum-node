# Releasing `zelnum` on npm

The package is published as the bare name **`zelnum`** (no scope, no language
suffix). Repository names carry the language (`zelnum-node`), package names do
not — `npm install zelnum` is the intended end state.

## TL;DR

```bash
# 1. Bump the version in THREE places (see below), then:
npm run typecheck && npm test && npm run check:dist
# 2. Commit, tag, push
git commit -am "chore(release): 0.1.1"
git tag v0.1.1 && git push origin main --tags
```

From the second release onward, CI publishes through npm trusted publishing and
no token is involved. The **first** release has to be published from a machine
(see "One-time setup").

## One-time setup

npm trusted publishing has a chicken-and-egg requirement: **a package must
already exist on the registry before a trusted publisher can be configured for
it**. The first version is therefore published manually.

1. **Claim the name.** On a machine logged in to npm:

   ```bash
   npm login          # opens the browser; one click
   npm run check:dist # must pass
   npm publish        # claims `zelnum` forever
   ```

   `npm publish` will refuse if the version already exists. Verified
   2026-12-15: the npm registry returned "Not found" for `zelnum`, so the
   package has never been published despite earlier notes claiming a
   2026-10-10 release — treat `npm publish` of the current version as the
   genuine first release.

2. **Register the trusted publisher.** Open
   `https://www.npmjs.com/package/zelnum/access`, find **Trusted Publisher**,
   choose **GitHub Actions** and fill in:

   | Field | Value |
   | --- | --- |
   | Organization or user | `Zelnum` |
   | Repository | `zelnum-node` |
   | Workflow filename | `ci.yml` |
   | Environment name | `npm` |
   | Allowed actions | `npm publish` |

   The **workflow filename is case-sensitive** and must match exactly — this is
   the most common cause of a 401/404 on the first trusted publish.

3. **Lock the package to trusted publishing.** In the same settings page, set
   **Publishing access** to require two-factor authentication and disallow
   tokens. After this, only the `ci.yml` workflow can publish.

4. **Verify.** Push a tag and confirm the publish job succeeds without any
   `NPM_TOKEN` secret existing in the repository.

## Version bumps touch three files

Missing any one of them fails CI:

1. `package.json` → `version`
2. `src/version.ts` → `VERSION` (so `check-dist.mjs` can compare it against the manifest)
3. `CHANGELOG.md` → add a `## [x.y.z] - YYYY-MM-DD` section

The git tag must be exactly `v{version}`. `scripts/check-dist.mjs` asserts this
when `GITHUB_REF` is a tag, and the local pre-publish run can be exercised the
same way:

```bash
GITHUB_REF=refs/tags/v0.1.1 npm run check:dist   # must pass
GITHUB_REF=refs/tags/v9.9.9 npm run check:dist   # must FAIL
```

The negative control matters: a guard that has never been seen to fail is not
known to work.

## How CI publishes

`.github/workflows/ci.yml` runs `test` on Node 22 and 24, then `build`, then a
`publish` job that only runs on `v*` tags. The publish job declares
`permissions: id-token: write` so npm can verify the workflow identity through
OIDC.

**Do not set `registry-url` on the `actions/setup-node` step.** It looks
harmless, but it exports a placeholder `NODE_AUTH_TOKEN`; the npm CLI then
assumes token auth and the OIDC exchange never happens.

npm generates the provenance attestation automatically, so `--provenance` is not
passed explicitly.

## Local fallback

If CI is unavailable, publish from a machine that is still allowed to publish
(that is, before step 3 above), or temporarily re-enable token access:

```bash
npm login
npm run prepublishOnly   # typecheck + tests + dist guard
npm publish
```

Provenance attestations are only generated in CI; a local publish has none.

## External links in published material

Every URL that ships in `package.json`, `README.md` or `CHANGELOG.md` must
resolve before a release:

```bash
for u in https://zelnum.com https://zelnum.com/pricing/ https://docs.zelnum.com \
         https://docs.zelnum.com/authentication/ https://docs.zelnum.com/errors/ \
         https://github.com/Zelnum/zelnum-node; do
  printf '%-52s ' "$u"
  curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' "$u"
done
```

Requirements: **200, no redirect.**

Link policy — the published surface only ever points at the apex domain:

- ✅ `https://zelnum.com`, `https://zelnum.com/pricing/`, `https://docs.zelnum.com`, `https://api.zelnum.com/...`
- ❌ `https://www.zelnum.com` (301s to the apex, so it would hand link equity to a redirect)
- ❌ the signed-in console subdomain (a login wall with no indexable value)

`scripts/check-dist.mjs` fails the build if either forbidden host appears in the
published surface.
