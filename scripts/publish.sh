#!/usr/bin/env bash
# Build and publish dist/ to the gh-pages branch (GitHub Pages serves it at pranavgudise.dev/agent-accountability/).
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
touch dist/.nojekyll
export GIT_INDEX_FILE="$PWD/.git/publish-index"
rm -f "$GIT_INDEX_FILE"
git --work-tree=dist add -A
tree=$(git write-tree)
unset GIT_INDEX_FILE
rm -f "$PWD/.git/publish-index"
git fetch -q origin gh-pages 2>/dev/null || true
parent=$(git rev-parse -q --verify origin/gh-pages || true)
c=$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "Publish the app")
git push origin "$c:refs/heads/gh-pages"
