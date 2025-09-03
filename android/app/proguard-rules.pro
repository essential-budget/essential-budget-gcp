# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# Firebase Authentication - Ignore missing Facebook SDK classes
-dontwarn com.facebook.**
-dontwarn com.facebook.login.**
-dontwarn com.facebook.login.widget.**

# Keep Firebase Authentication classes
-keep class io.capawesome.capacitorjs.plugins.firebase.authentication.** { *; }

# Keep Cordova Purchase Plugin
-keep class cc.fovea.** { *; }
-keep class com.android.billingclient.** { *; }

# General Android/Google rules
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-keepattributes Signature
-keepattributes *Annotation*
