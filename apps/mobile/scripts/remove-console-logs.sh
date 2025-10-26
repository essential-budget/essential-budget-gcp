#!/bin/bash

# Script to remove console.log/warn/info/debug statements
# Keeps console.error but only in catch blocks

set -e

echo "Removing console.log/warn/info/debug statements from src..."

# Find all TypeScript/TSX files and remove console statements
# This uses sed to remove lines containing console.log, console.warn, console.info, console.debug
find apps/mobile/src -type f \( -name "*.ts" -o -name "*.tsx" \) -not -path "*/node_modules/*" | while read -r file; do
  # Skip the aiDebugLogger.ts file (it's meant to have console statements)
  if [[ "$file" == *"aiDebugLogger.ts" ]]; then
    echo "Skipping $file (debug logger)"
    continue
  fi

  # Skip the Logger.ts file (it's the utility we just created)
  if [[ "$file" == *"Logger.ts" ]]; then
    echo "Skipping $file (logger utility)"
    continue
  fi

  # Remove lines with console.log/warn/info/debug/table/dir
  # This preserves console.error for now
  sed -i.bak '/console\.log(/d; /console\.warn(/d; /console\.info(/d; /console\.debug(/d; /console\.table(/d; /console\.dir(/d' "$file"

  # Clean up backup files
  rm -f "${file}.bak"
done

echo "Console statements removed! Running lint to check..."
cd apps/mobile
$HOME/.bun/bin/bun run lint --max-warnings 600
