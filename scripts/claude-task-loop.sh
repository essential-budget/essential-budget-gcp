#!/bin/bash

# Claude Task Loop Script
# Continuously processes Asana tasks through Claude until no more tasks remain
#
# Requirements:
# - expect (pre-installed on macOS)
# - Claude Code CLI installed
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

# Create expect script to automate Claude interaction
create_expect_script() {
    cat > /tmp/claude-task-expect.exp <<'EXPECT_SCRIPT'
#!/usr/bin/expect -f

# Disable output buffering
exp_internal 0
log_user 1

set timeout -1
set project_dir [lindex $argv 0]
set iteration [lindex $argv 1]

puts "\n========================================="
puts "EXPECT SCRIPT STARTED"
puts "Project: $project_dir"
puts "Iteration: $iteration"
puts "=========================================\n"
flush stdout

# Start Claude (output will be shown)
spawn claude

puts "\n\[AUTOMATION\] Spawned Claude, waiting for prompt...\n"
flush stdout

# Wait for Claude to be ready (look for prompt)
expect {
    "›" {
        puts "\n\[AUTOMATION\] Claude ready, sending task...\n"
        flush stdout
    }
    timeout {
        puts "\n\[ERROR\] Timeout waiting for Claude prompt\n"
        flush stdout
        exit 1
    }
}

# Send the task workflow prompt
send "Read /docs/claude-asana-workflow.md and complete the top task in Doing status. When finished, write the final status (TASK_SUCCEEDED, TASK_FAILED, or TASK_STOPPED) to .claude-task-status file.\r"

# Continuously display output and watch for completion status
set status_detected ""
expect {
    -re "(TASK_SUCCEEDED|TASK_FAILED|TASK_STOPPED)" {
        set status_detected $expect_out(1,string)
        send_user "\n\n\[AUTOMATION\] Task completed with status: $status_detected\n"

        # Write status to file
        set status_file [open "$project_dir/.claude-task-status" w]
        puts $status_file $status_detected
        close $status_file

        # Give Claude a moment to finish any final output
        sleep 2

        # Exit Claude gracefully
        send "exit\r"
        expect eof
    }
    timeout {
        send_user "\n\[ERROR\] Timeout waiting for completion status\n"
        set status_file [open "$project_dir/.claude-task-status" w]
        puts $status_file "TASK_FAILED"
        close $status_file
        send "exit\r"
        expect eof
        exit 1
    }
    eof {
        send_user "\n\[ERROR\] Claude exited unexpectedly - check if task wrote status file\n"
        # Check if status file exists (Claude may have written it before exiting)
        if {[file exists "$project_dir/.claude-task-status"]} {
            send_user "\[INFO\] Status file found, task may have completed\n"
        } else {
            set status_file [open "$project_dir/.claude-task-status" w]
            puts $status_file "TASK_FAILED"
            close $status_file
        }
        exit 0
    }
}
EXPECT_SCRIPT

    chmod +x /tmp/claude-task-expect.exp
}

# Run Claude task and wait for completion
# This function runs the expect script and lets all output go to terminal
# Status is written to STATUS_FILE by the expect script
run_claude_task() {
    local iteration=$1

    log_info "Iteration $iteration: Starting Claude task..."
    echo ""  # Blank line for readability

    # Run expect script - ALL output goes directly to terminal (not captured)
    /tmp/claude-task-expect.exp "$PROJECT_DIR" "$iteration"

    # Expect script has finished, just return success/failure
    return $?
}

# Main loop
main() {
    log_info "Starting Claude Task Loop"
    log_info "Project directory: $PROJECT_DIR"
    log_info "Log file: $LOG_FILE"

    # Initialize
    init_logs
    create_expect_script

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

        # Run task (output goes directly to terminal)
        run_claude_task "$iteration"

        # Read status from file (written by expect script)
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
    rm -f /tmp/claude-task-expect.exp
    rm -f "$STATUS_FILE"

    log_info "========================================="
    log_info "Claude Task Loop finished"
    log_info "Total iterations: $iteration"
    log_info "Log file: $LOG_FILE"
    log_info "========================================="
}

# Run main function
main "$@"
