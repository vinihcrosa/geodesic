#!/bin/sh
# Publishes pull request images in the orphan branch "pr-media" and prints their Markdown.
# It does not touch the working tree or the current branch.
#
#   tools/publish-media.sh <pull request number> <image>...
set -eu

pr=$1
shift
repository=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
GIT_INDEX_FILE=$(mktemp -u)
export GIT_INDEX_FILE
trap 'rm -f "$GIT_INDEX_FILE"' EXIT

parent=
if git fetch --quiet origin pr-media 2>/dev/null; then
    parent=$(git rev-parse FETCH_HEAD)
    git read-tree "$parent"
fi
for file in "$@"; do
    blob=$(git hash-object -w "$file")
    git update-index --add --cacheinfo "100644,$blob,pr-$pr/$(basename "$file")"
done
commit=$(git commit-tree "$(git write-tree)" ${parent:+-p "$parent"} -m "Add images of pull request $pr")
git push --quiet origin "$commit:refs/heads/pr-media"

for file in "$@"; do
    url="https://raw.githubusercontent.com/$repository/$commit/pr-$pr/$(basename "$file")"
    status=$(curl --silent --output /dev/null --write-out '%{http_code}' --retry 5 --retry-all-errors --fail "$url")
    echo "![$(basename "$file")]($url) <!-- HTTP $status -->"
done
