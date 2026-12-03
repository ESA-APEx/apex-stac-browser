# Agent guidance

This repository contains overlays, not a standalone STAC Browser application. Read
[the theme development guide](docs/theme-development.md) before changing, upgrading, or validating a theme.

- Each theme's `version.txt` is its release/image version, not an upstream tag. Use the `base_version` in its build
  workflow to identify upstream; compare overridden files against that version and, when upgrading, the target version.
- Work in a fresh, separate upstream checkout for each overlay. Never overwrite or clean a pre-existing checkout
  without permission, and preserve unrelated changes in this repository.
- Preserve the distinct APEx and project branding, the external page around the Vue mount, and APEx's catalogue
  selection and upstream routes. Scope CSS to the intended components instead of broad element or utility selectors.
- For changes to styling or compatibility, verify the affected views in a browser and extend the regression tests
  where practical. Follow the build and smoke-test instructions in the guide, including runtime configuration and
  subpath checks when relevant.
- Document behavior or workflow changes in the relevant documentation. Report any validation that could not be run.
