#!/bin/bash
# loop-ui.sh - polished terminal output for the dev loop, plus a clean per-run log.
# Flat style: full-width rules + status icons + indentation, NO right borders, so it
# renders identically across terminals/locales. Each run gets a uniquely-named clean log
# under logs/loop-runs/ (the header prints its path). Open a second terminal and
#   tail -f <that path>
# to watch the run live with zero working noise. Used by loop-gate.sh and prescribed by
# the run-loop skill + workflow. Color auto-disables when stdout is not a TTY.
# Docs: docs/core-platform/development/loop-driven-development.md
set -uo pipefail

if [ -t 1 ]; then
  DIM=$'\e[2m'; B=$'\e[1m'; GRN=$'\e[32m'; RED=$'\e[31m'; CYN=$'\e[36m'; YEL=$'\e[33m'; RST=$'\e[0m'
else
  DIM=''; B=''; GRN=''; RED=''; CYN=''; YEL=''; RST=''
fi
ESC=$(printf '\033'); strip() { sed "s/${ESC}\[[0-9;]*m//g"; }   # drop color for the log file

heavy() { printf '━%.0s' $(seq 1 "${1:-58}"); }
light() { printf '─%.0s' $(seq 1 "${1:-28}"); }

cmd="${1:-}"; [ $# -gt 0 ] && shift

# Resolve this run's clean log: `header` mints a unique name + records it; the rest follow
# the pointer. (One run at a time; concurrent runs would share the latest pointer.)
PTR="logs/.loop-current"
if [ "$cmd" = header ]; then
  mkdir -p logs/loop-runs
  TS=$(date +%Y%m%d-%H%M%S)
  SLUG=$(printf '%s' "${1:-run}" | tr 'A-Z' 'a-z' | tr -cs 'a-z0-9' '-' | sed 's/^-*//; s/-*$//' | cut -c1-40)
  LOGFILE="logs/loop-runs/${TS}-${SLUG:-run}.log"
  printf '%s\n' "$LOGFILE" > "$PTR"
else
  LOGFILE=$(cat "$PTR" 2>/dev/null || true)
fi

emit() {  # print to stdout (colored if TTY) + append a clean, color-stripped copy to the run log
  printf '%s\n' "$1"
  [ -n "${LOGFILE:-}" ] && printf '%s\n' "$1" | strip >> "$LOGFILE" 2>/dev/null
  return 0
}

case "$cmd" in
  header)   # <scope> <plan> <meta>
    emit "${CYN}$(heavy 58)${RST}"
    emit "${CYN}${B}  ▶  DEV LOOP${RST}${CYN}   ${1:-}${RST}"
    [ -n "${2:-}" ] && emit "${CYN}     plan  ${2}${RST}"
    [ -n "${3:-}" ] && emit "${CYN}     ${3}${RST}"
    emit "${CYN}     log   ${LOGFILE}${RST}"
    emit "${CYN}$(heavy 58)${RST}"
    ;;
  slice)    # <id name> <layer>
    emit ""
    emit "${B}  ▸ ${1:-}${RST}${DIM}   ${2:-}${RST}"
    ;;
  step)     # <done|fail|run|pend> <label> <detail>
    case "${1:-}" in
      done) ic='✓'; cc="$GRN";;
      fail) ic='✗'; cc="$RED";;
      run)  ic='▸'; cc="$YEL";;
      *)    ic='·'; cc="$DIM";;
    esac
    emit "$(printf '%s      %s %-9s%s %s' "$cc" "$ic" "${2:-}" "$RST" "${3:-}")"
    ;;
  slice-done)  # <DONE|BLOCKED>
    cc="$GRN"; [ "${1:-}" = BLOCKED ] && cc="$RED"
    emit "${cc}${DIM}      $(light 28)  ${1:-DONE}${RST}"
    ;;
  footer)   # <ok|fail> <line...>
    st="${1:-ok}"; [ $# -gt 0 ] && shift
    cc="$GRN"; sym='✓'; word='COMPLETE'; [ "$st" = fail ] && { cc="$RED"; sym='✗'; word='STOPPED'; }
    emit ""
    emit "${cc}$(heavy 58)${RST}"
    emit "${cc}${B}  ${sym}  DEV LOOP ${word}${RST}"
    for ln in "$@"; do emit "${cc}     ${ln}${RST}"; done
    emit "${cc}     log   ${LOGFILE}${RST}"
    emit "${cc}$(heavy 58)${RST}"
    ;;
  banner)   # <ok|fail> <text>
    st="${1:-ok}"; [ $# -gt 0 ] && shift
    cc="$GRN"; sym='✓'; [ "$st" = fail ] && { cc="$RED"; sym='✗'; }
    emit "${cc}${B}  ${sym}  ${1:-}${RST}"
    ;;
  status-start)  # <feature> <branch> <plan>  -> begin/resume the PLAIN-LANGUAGE status feed
    # logs/loop-status.md is a separate, human-glanceable feed: ONE plain line per event,
    # newest at the bottom, NO jargon (no G2b/D-numbers/lcov/coverage talk). It answers
    # "what is the loop doing right now, and where did it stop?" without decoding the
    # engineering log. Append (never truncate) so a resume keeps the whole history.
    mkdir -p logs
    {
      printf '\n## %s  %s\n' "$(date '+%Y-%m-%d %H:%M')" "${1:-dev loop}"
      ln="branch ${2:-?}"; [ -n "${3:-}" ] && ln="$ln  ·  plan ${3}"
      printf '%s\n\n' "$ln"
    } >> logs/loop-status.md
    echo "logs/loop-status.md"
    ;;
  status)  # <done|work|warn|stop|info> <plain message>  -> append ONE plain line to the feed
    mkdir -p logs
    case "${1:-info}" in
      done|ok)   ic='✅';;
      work|run)  ic='⏳';;
      warn)      ic='⚠️ ';;
      stop|fail) ic='🛑';;
      *)         ic='•';;
    esac
    [ $# -gt 0 ] && shift
    printf '%s %s  %s\n' "$ic" "$(date '+%H:%M')" "${1:-}" >> logs/loop-status.md
    ;;
  *)
    echo "usage: loop-ui.sh {header|slice|step|slice-done|footer|banner|status-start|status} ..." >&2; exit 2;;
esac
