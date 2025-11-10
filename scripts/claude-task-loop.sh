#!/bin/bash

# Claude Task Loop Script
# Continuously processes Asana tasks through Claude until no more tasks remain
#
# Requirements:
# - Claude Code CLI installed (with --print mode support)
#
# Usage:
#   ./scripts/claude-task-loop.sh

set -euo pipefail

# Configuration
PROJECT_DIR="/Users/j/eb/src/my-eb-app"
LOG_FILE="$PROJECT_DIR/.claude-task-loop.log"
STATUS_FILE="$PROJECT_DIR/.claude-task-status"
MAX_RETRIES=3

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Logging functions
log_info() {
    echo -e "${BLUE}[INFO]${NC} $(date '+%Y-%m-%d %H:%M:%S') - $1" | tee -a "$LOG_FILE"
}

log_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $(date '+%Y-%m-%d %H:%M:%S') - $1" | tee -a "$LOG_FILE"
}

log_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $(date '+%Y-%m-%d %H:%M:%S') - $1" | tee -a "$LOG_FILE"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $(date '+%Y-%m-%d %H:%M:%S') - $1" | tee -a "$LOG_FILE"
}

# Initialize log files
init_logs() {
    echo "=== Claude Task Loop Started at $(date) ===" > "$LOG_FILE"
    rm -f "$STATUS_FILE"
}

# No need for expect script - Claude has --print mode!

# Run Claude task and wait for completion
run_claude_task() {
    local iteration=$1

    log_info "Iteration $iteration: Starting Claude task..."
    log_info "All Claude output will be logged to: $LOG_FILE"
    echo ""  # Blank line for readability

    # Use Claude's non-interactive mode with the workflow prompt
    # All output (tool calls, thinking, file operations) goes to log
    claude --print \
        --permission-mode bypassPermissions \
        "Read /docs/claude-asana-workflow.md and complete the top task in Doing status. When finished, write the final status (TASK_SUCCEEDED, TASK_FAILED, or TASK_STOPPED) to .claude-task-status file." \
        2>&1 | tee -a "$LOG_FILE"

    local exit_code=${PIPESTATUS[0]}

    # Check if status file was created
    if [[ ! -f "$STATUS_FILE" ]]; then
        log_error "No status file created, marking as failed"
        echo "TASK_FAILED" > "$STATUS_FILE"
    fi

    return $exit_code
}

# Main loop
main() {
    log_info "Starting Claude Task Loop"
    log_info "Project directory: $PROJECT_DIR"
    log_info "Log file: $LOG_FILE"

    # Initialize
    init_logs

    cd "$PROJECT_DIR" || {
        log_error "Failed to change to project directory"
        exit 1
    }

    local iteration=1
    local consecutive_failures=0

    while true; do
        log_info "========================================="
        log_info "Starting iteration $iteration"
        log_info "========================================="

        # Run task (output goes to log file via tee)
        run_claude_task "$iteration"

        # Read status from file (written by Claude during task execution)
        if [[ -f "$STATUS_FILE" ]]; then
            status=$(cat "$STATUS_FILE")
            rm -f "$STATUS_FILE"
        else
            status="TASK_FAILED"
        fi

        case "$status" in
            TASK_SUCCEEDED)
                log_success "Iteration $iteration: Task completed successfully"
                consecutive_failures=0
                iteration=$((iteration + 1))

                # Brief pause before next iteration
                sleep 5
                ;;

            TASK_STOPPED)
                log_info "Iteration $iteration: No more tasks to process"
                log_success "Task loop completed successfully"
                break
                ;;

            TASK_FAILED)
                log_error "Iteration $iteration: Task failed"
                consecutive_failures=$((consecutive_failures + 1))

                if [[ $consecutive_failures -ge $MAX_RETRIES ]]; then
                    log_error "Maximum consecutive failures ($MAX_RETRIES) reached. Stopping."
                    break
                fi

                log_warning "Retrying... (attempt $consecutive_failures of $MAX_RETRIES)"
                iteration=$((iteration + 1))
                sleep 10
                ;;

            *)
                log_error "Iteration $iteration: Unknown status: $status"
                consecutive_failures=$((consecutive_failures + 1))

                if [[ $consecutive_failures -ge $MAX_RETRIES ]]; then
                    log_error "Maximum consecutive failures ($MAX_RETRIES) reached. Stopping."
                    break
                fi

                iteration=$((iteration + 1))
                sleep 10
                ;;
        esac
    done

    # Cleanup
    rm -f "$STATUS_FILE"

    log_info "========================================="
    log_info "Claude Task Loop finished"
    log_info "Total iterations: $iteration"
    log_info "Log file: $LOG_FILE"
    log_info "========================================="
}

# Run main function
main "$@"
