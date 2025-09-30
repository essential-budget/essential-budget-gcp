#!/bin/bash

# Ensure bun is in PATH (scripts don't load .bashrc/.zshrc by default)
export PATH="$HOME/.bun/bin:$PATH"

(cd packages/shared && bun run build)

# Run turbo with all verification tasks
exec turbo run lint type-check build test "$@"