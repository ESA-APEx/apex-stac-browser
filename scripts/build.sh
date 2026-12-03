#!/bin/sh
set -eu
. ./scripts/utils.sh

### PARAMETER EVAL
if [ -z "${1:-}" ]; then
    echo "Error: The 'theme' parameter is required."
    exit 1
fi

# Assign theme parameter
theme="$1"

if [ -n "${2:-}" ]; then
    version="$2"
else
    version=$(get_latest_version)
fi

### MAIN
log "Building the STAC browser with $theme theme and base version $version"

temp_dir=$(mktemp -d)
trap 'rm -rf "$temp_dir"' EXIT
log "Created temporary directory $temp_dir"

log "Cloning repository"
git clone --branch "$version" --depth 1 https://github.com/radiantearth/stac-browser.git "$temp_dir"

log "Copy $theme theme to repository"
cp -R "themes/$theme/." "$temp_dir/"

log "Creating new image for the STAC browser"
cd "$temp_dir"
docker build --no-cache -t "apex-$theme-stac-browser" .