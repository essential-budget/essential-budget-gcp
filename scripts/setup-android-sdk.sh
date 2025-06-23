#!/bin/bash

# =============================================================================
# Complete Android SDK Setup Script for Ionic Development
# =============================================================================
#
# This script automatically:
# - Detects your operating system (macOS, Linux, Windows/WSL)
# - Downloads the latest Android SDK Command Line Tools
# - Creates the correct directory structure
# - Sets up environment variables in .bashrc and .zshrc
# - Installs all required Android SDK components
# - Verifies the installation
#
# No manual downloads required - just run: ./setup-android-sdk.sh
# =============================================================================

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Function to print colored output
print_status() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

print_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

print_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

print_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Detect operating system
detect_os() {
    if [[ "$OSTYPE" == "darwin"* ]]; then
        echo "mac"
    elif [[ "$OSTYPE" == "linux-gnu"* ]] || [[ "$OSTYPE" == "linux"* ]]; then
        echo "linux"
    elif [[ "$OSTYPE" == "msys" ]] || [[ "$OSTYPE" == "cygwin" ]] || [[ "$OSTYPE" == "win32" ]]; then
        echo "win"
    else
        echo "unknown"
    fi
}

# Detect CPU architecture
detect_arch() {
    local arch=$(uname -m)
    case "$arch" in
        "arm64"|"aarch64")
            echo "arm64"
            ;;
        "x86_64"|"amd64")
            echo "x86_64"
            ;;
        *)
            echo "unknown"
            ;;
    esac
}

# Check if required commands exist
check_dependencies() {
    print_status "Checking dependencies..."
    
    local missing_deps=()
    
    if ! command -v curl >/dev/null 2>&1 && ! command -v wget >/dev/null 2>&1; then
        missing_deps+=("curl or wget")
    fi
    
    if ! command -v unzip >/dev/null 2>&1; then
        missing_deps+=("unzip")
    fi
    
    if ! command -v java >/dev/null 2>&1; then
        missing_deps+=("java")
    fi
    
    if [ ${#missing_deps[@]} -ne 0 ]; then
        print_error "Missing required dependencies: ${missing_deps[*]}"
        print_error "Please install them and try again."
        exit 1
    fi
    
    print_success "All dependencies found"
}

# Download file with fallback from curl to wget
download_file() {
    local url="$1"
    local output="$2"
    
    if command -v curl >/dev/null 2>&1; then
        curl -L -o "$output" "$url"
    elif command -v wget >/dev/null 2>&1; then
        wget -O "$output" "$url"
    else
        print_error "Neither curl nor wget found"
        exit 1
    fi
}

# Main setup function
main() {
    print_status "Starting Android SDK setup..."
    
    # Check dependencies
    check_dependencies
    
    # Detect OS
    OS=$(detect_os)
    ARCH=$(detect_arch)
    print_status "Detected OS: $OS"
    print_status "Detected Architecture: $ARCH"
    
    # Set download URL based on OS
    case "$OS" in
        "mac")
            DOWNLOAD_URL="https://dl.google.com/android/repository/commandlinetools-mac-11076708_latest.zip"
            ;;
        "linux")
            DOWNLOAD_URL="https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"
            ;;
        "win")
            DOWNLOAD_URL="https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip"
            ;;
        *)
            print_error "Unsupported operating system: $OSTYPE"
            print_error "Please download the Android SDK Command Line Tools manually from:"
            print_error "https://developer.android.com/studio#command-tools"
            exit 1
            ;;
    esac
    
    # Set up paths
    ANDROID_SDK_PATH="$HOME/android_sdk"
    CMDLINE_TOOLS_PATH="$ANDROID_SDK_PATH/cmdline-tools/latest"
    DOWNLOAD_FILE="$HOME/commandlinetools.zip"
    
    # Create directory structure
    print_status "Creating directory structure..."
    mkdir -p "$ANDROID_SDK_PATH/cmdline-tools"
    
    # Download Android SDK Command Line Tools
    print_status "Downloading Android SDK Command Line Tools..."
    print_status "Download URL: $DOWNLOAD_URL"
    download_file "$DOWNLOAD_URL" "$DOWNLOAD_FILE"
    print_success "Download completed"
    
    # Extract the tools
    print_status "Extracting Android SDK Command Line Tools..."
    unzip -q "$DOWNLOAD_FILE" -d "$ANDROID_SDK_PATH/cmdline-tools/"
    
    # Move to correct location (the zip creates a 'cmdline-tools' folder, we need to rename it to 'latest')
    if [ -d "$ANDROID_SDK_PATH/cmdline-tools/cmdline-tools" ]; then
        mv "$ANDROID_SDK_PATH/cmdline-tools/cmdline-tools" "$CMDLINE_TOOLS_PATH"
    else
        print_error "Extraction failed - unexpected directory structure"
        exit 1
    fi
    
    # Clean up download file
    rm "$DOWNLOAD_FILE"
    print_success "Android SDK Command Line Tools extracted successfully"
    
    # Verify extraction
    if [ ! -f "$CMDLINE_TOOLS_PATH/bin/sdkmanager" ]; then
        print_error "sdkmanager not found at expected location: $CMDLINE_TOOLS_PATH/bin/sdkmanager"
        exit 1
    fi
    
    print_success "SDK Manager found and ready"
    
    # Define environment variables
    ENV_VARS="
# Android SDK Environment Variables
export ANDROID_HOME=$ANDROID_SDK_PATH
export ANDROID_SDK_ROOT=$ANDROID_SDK_PATH
export PATH=\$PATH:\$ANDROID_HOME/platform-tools:\$ANDROID_HOME/cmdline-tools/latest/bin
"
    
    # Function to update shell profile
    update_shell_profile() {
        local profile_file="$1"
        local shell_name="$2"
        
        if [ -f "$profile_file" ]; then
            # Check if Android variables are already set
            if grep -q "ANDROID_HOME" "$profile_file"; then
                print_warning "Android environment variables already exist in $profile_file"
                print_status "Removing old Android SDK configuration..."
                # Remove old Android SDK lines
                sed -i.bak '/# Android SDK Environment Variables/,/^$/d' "$profile_file"
            fi
            
            print_status "Adding Android SDK environment variables to $profile_file"
            echo "$ENV_VARS" >> "$profile_file"
            print_success "Updated $shell_name profile"
        else
            print_status "Creating $profile_file and adding Android SDK environment variables"
            echo "$ENV_VARS" > "$profile_file"
            print_success "Created $shell_name profile with Android SDK variables"
        fi
    }
    
    # Update bash profile
    update_shell_profile "$HOME/.bashrc" "bash"
    
    # Update zsh profile  
    update_shell_profile "$HOME/.zshrc" "zsh"
    
    # Source the current shell profile
    print_status "Loading environment variables..."
    export ANDROID_HOME="$ANDROID_SDK_PATH"
    export ANDROID_SDK_ROOT="$ANDROID_SDK_PATH"
    export PATH="$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin"
    
    # Accept Android SDK licenses
    print_status "Accepting Android SDK licenses..."
    yes | "$CMDLINE_TOOLS_PATH/bin/sdkmanager" --licenses > /dev/null 2>&1 || true
    
    # Install required Android SDK components
    print_status "Installing Android SDK components..."
    
    # Choose system image based on architecture
    if [[ "$OS" == "mac" && "$ARCH" == "arm64" ]]; then
        SYSTEM_IMAGE="system-images;android-33;google_apis;arm64-v8a"
        AVD_ARCH="arm64-v8a"
        print_status "Apple Silicon Mac detected - using ARM64 system image"
    else
        SYSTEM_IMAGE="system-images;android-33;google_apis;x86_64"
        AVD_ARCH="x86_64"
        print_status "Using x86_64 system image"
    fi
    
    # Core components
    COMPONENTS=(
        "platform-tools"
        "platforms;android-33"
        "platforms;android-34"
        "build-tools;33.0.2"
        "build-tools;34.0.0"
        "emulator"
        "$SYSTEM_IMAGE"
    )
    
    for component in "${COMPONENTS[@]}"; do
        print_status "Installing $component..."
        "$CMDLINE_TOOLS_PATH/bin/sdkmanager" "$component"
    done
    
    print_success "Android SDK components installed successfully"
    
    # Create Android Virtual Device (AVD)
    print_status "Creating Android Virtual Device..."
    AVD_NAME="Pixel_7_API_33"
    if [[ "$ARCH" == "arm64" ]]; then
        AVD_NAME="Pixel_7_API_33_ARM"
    fi
    
    "$CMDLINE_TOOLS_PATH/bin/avdmanager" create avd \
        -n "$AVD_NAME" \
        -k "$SYSTEM_IMAGE" \
        -d "pixel_7" \
        --force
    
    print_success "Created AVD: $AVD_NAME"
    
    # Verify installation
    print_status "Verifying installation..."
    
    # Check if adb is accessible
    if command -v adb > /dev/null 2>&1; then
        ADB_VERSION=$(adb version | head -n1)
        print_success "ADB is accessible: $ADB_VERSION"
    else
        print_warning "ADB is not accessible in current session. Please restart your terminal."
    fi
    
    # Check if emulator is accessible
    if command -v emulator > /dev/null 2>&1; then
        print_success "Emulator is accessible"
    else
        print_warning "Emulator may not be accessible in current session. Please restart your terminal."
    fi
    
    # List available AVDs
    print_status "Available Android Virtual Devices:"
    if [ -f "$ANDROID_HOME/emulator/emulator" ]; then
        "$ANDROID_HOME/emulator/emulator" -list-avds 2>/dev/null || print_warning "No AVDs found."
    else
        print_warning "Emulator not yet accessible. Please restart your terminal."
    fi
    
    # Final instructions
    echo ""
    print_success "🎉 Android SDK setup completed successfully!"
    echo ""
    print_status "📋 Summary of what was installed:"
    echo "  ✅ Android SDK Command Line Tools"
    echo "  ✅ Platform Tools (ADB, Fastboot)"
    echo "  ✅ Android API 33 & 34"
    echo "  ✅ Build Tools 33.0.2 & 34.0.0"
    echo "  ✅ Android Emulator"
    echo "  ✅ System Images for testing ($AVD_ARCH)"
    echo "  ✅ Android Virtual Device: $AVD_NAME"
    echo ""
    print_status "🚀 How to run your Android emulator:"
    echo ""
    print_status "📱 Start the emulator manually:"
    echo "   \$ANDROID_HOME/emulator/emulator -avd $AVD_NAME"
    echo ""
    print_status "🔄 Or start in background:"
    echo "   \$ANDROID_HOME/emulator/emulator -avd $AVD_NAME &"
    echo ""
    print_status "📋 Check available devices:"
    echo "   adb devices"
    echo ""
    print_status "🚀 Run your Ionic app:"
    echo "   npx cap run android --target=$AVD_NAME"
    echo ""
    print_status "🔧 Other useful commands:"
    echo "1. 🔄 Restart your terminal or run: source ~/.bashrc (or source ~/.zshrc for zsh)"
    echo "2. 📱 List available AVDs: \$ANDROID_HOME/emulator/emulator -list-avds"
    echo "3. 🔌 Or connect a physical Android device with USB debugging enabled"
    echo ""
    print_status "📍 SDK Location: $ANDROID_SDK_PATH"
    print_status "🌍 Environment variables set:"
    echo "  ANDROID_HOME=$ANDROID_SDK_PATH"
    echo "  ANDROID_SDK_ROOT=$ANDROID_SDK_PATH"
    echo ""
    print_success "🎯 Setup complete! You're ready to build Android apps with Ionic!"
}

# Run main function
main "$@"