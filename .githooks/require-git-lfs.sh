#!/usr/bin/env bash
# Shared guard for the Git LFS hooks in this directory. Sourced, not run:
#   . "$(dirname "${BASH_SOURCE[0]}")/require-git-lfs.sh" <hook-name>
#
# This repository stores docs/user-documentation/screenshots/*.png in Git
# LFS, so every hook that hands work to git-lfs first checks the client is on
# PATH. The message is OURS, not the one `git lfs install --manual` prints:
# that one tells the reader to "delete the pre-push file", which here would
# also delete the SQL security scan that lives in .githooks/pre-push.
#
# Exit code 2 matches git-lfs's own prescribed hooks.

if ! command -v git-lfs >/dev/null 2>&1; then
  printf >&2 '%s\n' \
    "${1:-hook}: git-lfs is not installed, and this repository stores its help-doc screenshots in Git LFS." \
    "  Install it once per machine (Homebrew on macOS: brew install git-lfs; your distribution's package manager on Linux). Until then pre-push refuses every push; the post-* hooks only report it." \
    "  Do NOT delete or bypass this hook: .githooks/pre-push also runs the SQL security scan." \
    "  See docs/core-platform/development/screenshot-automation.md, section \"Git LFS\"."
  exit 2
fi
