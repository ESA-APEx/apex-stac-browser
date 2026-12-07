# Theme development and upgrade guide

This repository provides overlays for [STAC Browser](https://github.com/radiantearth/stac-browser), not a standalone
application. A build checks out upstream and copies the contents of `themes/<theme>/` over its root. Only files that
are added or intentionally differ from upstream belong in an overlay.

## What belongs where

| Area | APEx | Project |
| --- | --- | --- |
| Upstream base version | [`build_apex.yml`](../.github/workflows/build_apex.yml) | [`build_project.yml`](../.github/workflows/build_project.yml) |
| Theme/image version | [`version.txt`](../themes/apex/version.txt) | [`version.txt`](../themes/project/version.txt) |
| HTML and Vue mount | [`index.html`](../themes/apex/index.html), [`src/init.js`](../themes/apex/src/init.js) | [`index.html`](../themes/project/index.html), [`src/init.js`](../themes/project/src/init.js) |
| Configuration | [`config.js`](../themes/apex/config.js) | [`config.js`](../themes/project/config.js) |
| Browser styling | [`_browser.scss`](../themes/apex/src/theme/components/_browser.scss), [`_popover.scss`](../themes/apex/src/theme/components/_popover.scss) | [`_browser.scss`](../themes/project/src/theme/components/_browser.scss) |
| Theme variables | [`variables.scss`](../themes/apex/src/theme/variables.scss), [`custom.scss`](../themes/apex/src/theme/custom.scss) | [`variables.scss`](../themes/project/src/theme/variables.scss), [`custom.scss`](../themes/project/src/theme/custom.scss) |

Both overlays currently target STAC Browser v5.2.1. The root HTML and `src/init.js` mount Vue inside
`#stac-browser-app`, leaving the surrounding theme markup outside Vue's mount. The APEx
[`router`](../themes/apex/src/router/index.js) adds a preconfigured catalogue selector to the upstream routes; changes
to upstream routes must not remove that selector or the upstream search, favourites and management routes.

The APEx theme uses a dark page and light metadata surfaces. The project theme loads CSS variables from
`APEX_CONFIG.brandUrl` via [`apex-brand-loader.js`](../themes/project/public/apex-brand-loader.js), with fallback
variables defined in `custom.scss`. [`apex-nav-loader.js`](../themes/project/public/apex-nav-loader.js) fetches
`APEX_CONFIG.portalUrl` and copies the portal's `nav.navbar` into `#project-navigation`, which must stay outside the
Vue mount: content injected inside it is replaced when Vue mounts. The portal's scripts and stylesheets are not
loaded, so the loader and `_header.scss` reproduce its Bootstrap 5 submenus: they open on hover or focus at 992px
and wider, where parent links navigate, and toggle on click below that. The ESA header, portal navigation and
`#stac-browser` share a 1320px maximum width; upstream 5.x would otherwise widen the browser to 100% or 75vw. The
browser header uses the page background with project-primary buttons. `defaultCollectionSort` is `null` because
project catalogues advertise collection sorting but reject `sortby=title` with HTTP 400. Preserve dynamic
project colours rather than hard-coding the APEx palette. Both configurations default to light mode but allow
`enforcedColorMode` to be overridden.

## Upgrade to another upstream release

1. Read each theme workflow's `base_version` and release notes for the target version. Inspect both overlays, including files
   added and removed by the new upstream release.
2. Compare overridden files with their old and new upstream equivalents. Pay particular attention to entry points,
   Vue mounting, routing, configuration, CSS imports, Bootstrap/component APIs and runtime configuration.
3. Apply each overlay to a fresh, separate target-version checkout. Do not copy into an existing checkout that may
   contain someone else's changes. Adapt the overlays while retaining each theme's intended branding and behavior.
4. Build and test both themes as described below. Exercise catalogue selection, configured and external catalogues,
   routing, root and subpath deployment, and the relevant browser views.
5. Update the applicable workflow `base_version` inputs and directly related docs and tests after verifying the
   upgrade. Manage each theme's release version in `version.txt` independently; the shared workflow uses that version
   for image tags, not for selecting upstream. The local [`build.sh`](../scripts/build.sh) accepts a base version
   argument and otherwise fetches the latest upstream tag.

## Build and smoke-test

The smoke test needs two separately built upstream checkouts, Node.js, upstream dependencies including Playwright, and
a Chromium executable. From this repository's root, create new directories outside the repository and replace the
example paths below. Use the `base_version` in each theme's workflow; `v5.2.1` is the current value for both.

```sh
git clone --branch v5.2.1 --depth 1 https://github.com/radiantearth/stac-browser.git /tmp/stac-apex-test
git clone --branch v5.2.1 --depth 1 https://github.com/radiantearth/stac-browser.git /tmp/stac-project-test
cp -R themes/apex/. /tmp/stac-apex-test/
cp -R themes/project/. /tmp/stac-project-test/

(cd /tmp/stac-apex-test && npm ci && DYNAMIC_CONFIG=true npm run build)
(cd /tmp/stac-project-test && npm ci && DYNAMIC_CONFIG=true npm run build)
node tests/theme-smoke.cjs /tmp/stac-apex-test /tmp/stac-project-test
```

Choose unused paths; do not overwrite existing directories. Install dependencies according to the target upstream
version if its package manager or lockfile changes. `DYNAMIC_CONFIG=true` is required for the smoke test's runtime
configuration and subpath cases. The test server enables the runtime-config tags in the built HTML, as the upstream
Docker build does. Playwright is loaded from the APEx checkout; install its matching browser if necessary, or set
`CHROMIUM_PATH` to an existing Chromium/Chrome executable:

```sh
CHROMIUM_PATH=/path/to/chromium node tests/theme-smoke.cjs /tmp/stac-apex-test /tmp/stac-project-test
```

The deterministic suite uses mocked catalogue, item, portal and branding responses. It checks both themes at `/` and
`/browser/`, runtime configuration, APEx routing, authentication, and representative styling and interactions.
It is not a substitute for checking a real catalogue or a Docker image when the change affects those integrations.
To build an image, use `sh scripts/build.sh <theme> [version]` as described in the [README](../README.md).

## Review styling and behavior

Start the upstream development server in an isolated checkout with the desired overlay. For example, from that
checkout run `npm run start -- --host 127.0.0.1 --port 5184`; use an unused port. Verify that the server is ready
and stop it after the review. Rebuild or recopy the overlay for any separately running server or Docker image: a
change in this repository does not update those automatically.

Review the affected views at desktop and mobile widths, and with a dark system colour preference as well as a light
one. Check:

- Catalogue resources and collection/item cards: typography, links, layout and contrast.
- Browser header, sidebar, buttons, grouped controls and their hover, active and disabled states.
- Search tabs, text and number fields, checkboxes, multiselects and date picker; confirm opaque, readable surfaces
  and that controls and icons are aligned.
- Share popovers, dropdowns and authentication/modal forms, including backgrounds, text and button contrast.
- Item asset accordions and metadata tables, including long histogram values, sorting and both scroll directions.
- Project-specific branding overrides as well as fallback styling; check that custom colours propagate to controls.

Prefer component-scoped selectors and upstream Bootstrap/component variables to global `.btn`, `.card`, `.title` or
`input` rules, which can unintentionally restyle unrelated controls. For raster metadata tables, inspect the computed
cell colour, background **and inset striped shadow**: Bootstrap's table variables can otherwise produce dark text on a
dark background. Check sort indicators under dark system preferences and retain responsive horizontal and vertical
scrolling. Test visible text/background contrast and behavior, not just CSS declarations.

Some real items link to large GeoTIFFs that can make browser previews unresponsive. When reviewing the rest of the
page, block the raster requests in the browser or test harness rather than changing the application; separately test
raster loading if it is in scope. Add representative mocked fixtures and assertions to
[`tests/theme-smoke.cjs`](../tests/theme-smoke.cjs) for regressions you fix.
