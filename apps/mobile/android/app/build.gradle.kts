import com.android.build.gradle.internal.api.BaseVariantOutputImpl
import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
}
val hasReleaseKeystore = listOf("keyAlias", "keyPassword", "storeFile", "storePassword").all {
    !keystoreProperties.getProperty(it).isNullOrBlank()
}

android {
    namespace = "com.liuwei.remote_vibecoding_mobile"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.liuwei.remote_vibecoding_mobile"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        manifestPlaceholders["appLabel"] = "rCodex"
    }

    flavorDimensions += "channel"

    productFlavors {
        create("prod") {
            dimension = "channel"
            manifestPlaceholders["appLabel"] = "rCodex"
            // 正式分发只面向现代 Android 真机；扫码等原生依赖仍保留，但只编译 arm64 产物。
            ndk {
                abiFilters += setOf("arm64-v8a")
            }
        }

        create("dev") {
            dimension = "channel"
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
            manifestPlaceholders["appLabel"] = "rCodex Dev"
        }
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = rootProject.file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
                // 显式同时启用 v1（JAR）与 v2 签名，避免一加等系统安装器因缺少 META-INF 签名文件报解析失败。
                enableV1Signing = true
                enableV2Signing = true
            }
        }

        getByName("debug") {
            enableV1Signing = true
            enableV2Signing = true
        }
    }

    buildTypes {
        release {
            // 若本机存在完整 android/key.properties，则使用正式签名配置；否则回退 debug 签名便于本地构建验证。
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }

    packaging {
        jniLibs {
            // ABI filter 负责减少编译；这里再做最终打包防线，拒绝依赖 AAR 混入旧 ABI。
            excludes += setOf(
                "**/armeabi-v7a/**",
                "**/x86/**",
                "**/x86_64/**",
            )
        }
    }

    // 统一 APK 导出命名，避免每次从默认 `app-release.apk` 里再手工改名。
    applicationVariants.all {
        outputs.all {
            val version = versionName ?: defaultConfig.versionName ?: "0.0.0"
            val flavorPrefix = if (flavorName == "dev") "rCodex-Dev" else "rCodex"
            (this as BaseVariantOutputImpl).outputFileName = "$flavorPrefix-$version.apk"
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
