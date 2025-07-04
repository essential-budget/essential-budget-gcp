#!/bin/bash

# =============================================================================
# Android Development Setup Script for MacBook Pro M1+ with Android Studio
# =============================================================================
#
# Prerequisites:
# - MacBook Pro M1 or higher (ARM64 architecture)
# - Android Studio already installed
# - macOS 12.0 or later
#
# This script automatically:
# - Verifies Android Studio installation and bundled JDK
# - Configures Java environment to use Android Studio's JDK (Java 21)
# - Sets up Android SDK with Command Line Tools
# - Creates ARM64 emulator optimized for M1+ Macs
# - Configures all necessary environment variables
# - Verifies the complete setup
#
# Usage: ./setup-android-sdk-studio.sh
# =============================================================================

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
PURPLE='\033[0;35m'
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

print_step() {
    echo -e "${PURPLE}[STEP]${NC} $1"
}

# Check if running on macOS M1+
check_system_requirements() {
    print_step "Checking system requirements..."
    
    # Check if running on macOS
    if [[ "$OSTYPE" != "darwin"* ]]; then
        print_error "This script is designed for macOS only."
        print_error "You are running: $OSTYPE"
        exit 1
    fi
    
    # Check if running on Apple Silicon (M1+)
    local arch=$(uname -m)
    if [[ "$arch" != "arm64" ]]; then
        print_error "This script requires MacBook Pro M1 or higher (ARM64 architecture)."
        print_error "Detected architecture: $arch"
        exit 1
    fi
    
    # Check macOS version
    local macos_version=$(sw_vers -productVersion)
    print_status "macOS version: $macos_version"
    print_status "Architecture: Apple Silicon (ARM64)"
    
    print_success "System requirements met"
}

# Verify Android Studio installation
verify_android_studio() {
    print_step "Verifying Android Studio installation..."
    
    local android_studio_path="/Applications/Android Studio.app"
    local jdk_path="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
    
    if [ ! -d "$android_studio_path" ]; then
        print_error "Android Studio not found at: $android_studio_path"
        print_error ""
        print_error "Please install Android Studio first:"
        print_error "1. Go to https://developer.android.com/studio"
        print_error "2. Download 'Android Studio for Apple Silicon'"
        print_error "3. Install to Applications folder"
        print_error "4. Complete the initial setup wizard"
        exit 1
    fi
    
    if [ ! -d "$jdk_path" ]; then
        print_error "Android Studio's bundled JDK not found at: $jdk_path"
        print_error "Please reinstall Android Studio or update to the latest version."
        exit 1
    fi
    
    # Check Java version
    local java_version=$("$jdk_path/bin/java" -version 2>&1 | head -n1)
    print_status "Found Android Studio at: $android_studio_path"
    print_status "Bundled JDK: $java_version"
    
    print_success "Android Studio installation verified"
}

# Check required dependencies
check_dependencies() {
    print_step "Checking dependencies..."
    
    local missing_deps=()
    
    if ! command -v curl >/dev/null 2>&1 && ! command -v wget >/dev/null 2>&1; then
        missing_deps+=("curl or wget")
    fi
    
    if ! command -v unzip >/dev/null 2>&1; then
        missing_deps+=("unzip")
    fi
    
    if [ ${#missing_deps[@]} -ne 0 ]; then
        print_error "Missing required dependencies: ${missing_deps[*]}"
        print_error "Install with: brew install ${missing_deps[*]}"
        exit 1
    fi
    
    print_success "All dependencies found"
}

# Configure Java environment to use Android Studio's JDK
configure_java_environment() {
    print_step "Configuring Java environment..."
    
    local jdk_path="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
    
    # Set for current session
    export JAVA_HOME="$jdk_path"
    export PATH="$jdk_path/bin:$PATH"
    
    # Verify Java is working
    local java_version=$(java -version 2>&1 | head -n1)
    print_status "Active Java version: $java_version"
    
    if [[ "$java_version" != *"21.0"* ]]; then
        print_warning "Expected Java 21, but got: $java_version"
    fi
    
    print_success "Java environment configured"
}

# Download file with fallback from curl to wget
download_file() {
    local url="$1"
    local output="$2"
    
    print_status "Downloading: $(basename "$output")"
    
    if command -v curl >/dev/null 2>&1; then
        curl -L -o "$output" "$url"
    elif command -v wget >/dev/null 2>&1; then
        wget -O "$output" "$url"
    else
        print_error "Neither curl nor wget found"
        exit 1
    fi
}

# Set up Android SDK
setup_android_sdk() {
    print_step "Setting up Android SDK..."
    
    # Set up paths
    local android_sdk_path="$HOME/android_sdk"
    local cmdline_tools_path="$android_sdk_path/cmdline-tools/latest"
    local download_file="$HOME/commandlinetools.zip"
    local download_url="https://dl.google.com/android/repository/commandlinetools-mac-11076708_latest.zip"
    
    # Create directory structure
    print_status "Creating Android SDK directory structure..."
    mkdir -p "$android_sdk_path/cmdline-tools"
    
    # Download Android SDK Command Line Tools
    download_file "$download_url" "$download_file"
    
    # Extract the tools
    print_status "Extracting Android SDK Command Line Tools..."
    unzip -q "$download_file" -d "$android_sdk_path/cmdline-tools/"
    
    # Move to correct location
    if [ -d "$android_sdk_path/cmdline-tools/cmdline-tools" ]; then
        mv "$android_sdk_path/cmdline-tools/cmdline-tools" "$cmdline_tools_path"
    else
        print_error "Extraction failed - unexpected directory structure"
        exit 1
    fi
    
    # Clean up download file
    rm "$download_file"
    
    # Verify extraction
    if [ ! -f "$cmdline_tools_path/bin/sdkmanager" ]; then
        print_error "sdkmanager not found at: $cmdline_tools_path/bin/sdkmanager"
        exit 1
    fi
    
    print_success "Android SDK Command Line Tools installed"
}

# Configure environment variables
configure_environment_variables() {
    print_step "Configuring environment variables..."
    
    local jdk_path="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
    local android_sdk_path="$HOME/android_sdk"
    
    # Set for current session
    export JAVA_HOME="$jdk_path"
    export ANDROID_HOME="$android_sdk_path"
    export ANDROID_SDK_ROOT="$android_sdk_path"
    export PATH="$jdk_path/bin:$android_sdk_path/platform-tools:$android_sdk_path/cmdline-tools/latest/bin:$PATH"
    
    # Define environment variables for shell profiles
    local env_vars="
# Android Development Environment Variables (Generated by setup script)
export JAVA_HOME=\"$jdk_path\"
export ANDROID_HOME=\"$android_sdk_path\"
export ANDROID_SDK_ROOT=\"$android_sdk_path\"
export PATH=\"\$JAVA_HOME/bin:\$ANDROID_HOME/platform-tools:\$ANDROID_HOME/cmdline-tools/latest/bin:\$PATH\"
"
    
    # Function to update shell profile
    update_shell_profile() {
        local profile_file="$1"
        local shell_name="$2"
        
        if [ -f "$profile_file" ]; then
            # Remove old Android configuration
            if grep -q "Android Development Environment Variables" "$profile_file"; then
                print_status "Removing old Android configuration from $profile_file"
                sed -i.bak '/# Android Development Environment Variables/,/^$/d' "$profile_file"
            fi
            
            print_status "Adding Android environment variables to $profile_file"
            echo "$env_vars" >> "$profile_file"
        else
            print_status "Creating $profile_file with Android environment variables"
            echo "$env_vars" > "$profile_file"
        fi
        
        print_success "Updated $shell_name profile"
    }
    
    # Update both bash and zsh profiles
    update_shell_profile "$HOME/.bashrc" "bash"
    update_shell_profile "$HOME/.zshrc" "zsh"
    
    print_success "Environment variables configured"
}

# Install Android SDK components
install_sdk_components() {
    print_step "Installing Android SDK components..."
    
    local sdkmanager="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
    
    # Accept licenses first
    print_status "Accepting Android SDK licenses..."
    yes | "$sdkmanager" --licenses > /dev/null 2>&1 || true
    
    # Core components optimized for M1+ Macs
    local components=(
        "platform-tools"
        "platforms;android-33"
        "platforms;android-34"
        "build-tools;33.0.2"
        "build-tools;34.0.0"
        "emulator"
        "system-images;android-33;google_apis;arm64-v8a"
        "system-images;android-34;google_apis;arm64-v8a"
    )
    
    for component in "${components[@]}"; do
        print_status "Installing: $component"
        "$sdkmanager" "$component"
    done
    
    print_success "Android SDK components installed"
}

# Create Android Virtual Device optimized for M1+ Macs
create_avd() {
    print_step "Creating Android Virtual Device..."
    
    local avdmanager="$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager"
    local avd_name="Pixel_7_API_33_ARM"
    local system_image="system-images;android-33;google_apis;arm64-v8a"
    
    # Create AVD
    print_status "Creating AVD: $avd_name"
    "$avdmanager" create avd \
        -n "$avd_name" \
        -k "$system_image" \
        -d "pixel_7" \
        --force
    
    # Create an additional AVD for API 34
    local avd_name_34="Pixel_7_API_34_ARM"
    local system_image_34="system-images;android-34;google_apis;arm64-v8a"
    
    print_status "Creating AVD: $avd_name_34"
    "$avdmanager" create avd \
        -n "$avd_name_34" \
        -k "$system_image_34" \
        -d "pixel_7" \
        --force
    
    print_success "Android Virtual Devices created"
}

# Verify the complete installation
verify_installation() {
    print_step "Verifying installation..."
    
    # Check Java
    if command -v java > /dev/null 2>&1; then
        local java_version=$(java -version 2>&1 | head -n1)
        print_success "Java: $java_version"
    else
        print_error "Java not accessible"
    fi
    
    # Check ADB
    if command -v adb > /dev/null 2>&1; then
        local adb_version=$(adb version | head -n1)
        print_success "ADB: $adb_version"
    else
        print_warning "ADB not accessible - restart terminal"
    fi
    
    # Check Emulator
    if [ -f "$ANDROID_HOME/emulator/emulator" ]; then
        print_success "Emulator: Available"
        
        # List AVDs
        print_status "Available Android Virtual Devices:"
        "$ANDROID_HOME/emulator/emulator" -list-avds 2>/dev/null || print_warning "AVDs not accessible"
    else
        print_warning "Emulator not accessible - restart terminal"
    fi
    
    # Check Gradle (if available)
    if command -v gradle > /dev/null 2>&1; then
        local gradle_version=$(gradle -version | grep "Gradle " | head -n1)
        print_success "Gradle: $gradle_version"
    fi
    
    print_success "Installation verification completed"
}

# Display final instructions
display_final_instructions() {
    echo ""
    echo "🎉 Android Development Setup Completed Successfully!"
    echo ""
    print_status "📋 What was configured:"
    echo "  ✅ Java 21 (Android Studio's bundled JDK)"
    echo "  ✅ Android SDK Command Line Tools"
    echo "  ✅ Platform Tools (ADB, Fastboot)"
    echo "  ✅ Android API 33 & 34 (ARM64 optimized)"
    echo "  ✅ Build Tools 33.0.2 & 34.0.0"
    echo "  ✅ Android Emulator (ARM64)"
    echo "  ✅ System Images (ARM64 for M1+ Macs)"
    echo "  ✅ Android Virtual Devices (Pixel 7 ARM64)"
    echo ""
    print_status "🔄 IMPORTANT: Restart your terminal or run:"
    echo "   source ~/.zshrc"
    echo ""
    print_status "🚀 Start your emulator:"
    echo "   \$ANDROID_HOME/emulator/emulator -avd Pixel_7_API_33_ARM"
    echo ""
    print_status "📱 Test with your Ionic project:"
    echo "   cd your-project"
    echo "   npx cap sync android"
    echo "   npm run android"
    echo ""
    print_status "🔧 Environment variables set:"
    echo "   JAVA_HOME=/Applications/Android Studio.app/Contents/jbr/Contents/Home"
    echo "   ANDROID_HOME=$HOME/android_sdk"
    echo "   ANDROID_SDK_ROOT=$HOME/android_sdk"
    echo ""
    print_status "📱 Physical device setup:"
    echo "   1. Enable Developer Options"
    echo "   2. Enable USB Debugging"
    echo "   3. Connect device and run: adb devices"
    echo ""
    print_success "🎯 Setup complete! Ready for Android development with Ionic/Capacitor!"
}

# Main function
main() {
    echo "======================================================================="
    echo "  Android Development Setup for MacBook Pro M1+ with Android Studio"
    echo "======================================================================="
    echo ""
    
    check_system_requirements
    verify_android_studio
    check_dependencies
    configure_java_environment
    setup_android_sdk
    configure_environment_variables
    install_sdk_components
    create_avd
    verify_installation
    display_final_instructions
    
    echo ""
    print_success "🏁 All done! Restart your terminal to use the new environment."
}

# Run main function
main "$@"