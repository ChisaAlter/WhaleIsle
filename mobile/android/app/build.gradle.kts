plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "ai.deepseek.harness.mobile"
    compileSdk = 36
    defaultConfig {
        applicationId = "ai.deepseek.harness.mobile"
        minSdk = 26
        targetSdk = 36
        versionCode = 6
        versionName = "0.3.17"
        providers.gradleProperty("dshTestApplicationId").orNull?.takeIf { it.isNotBlank() }?.let {
            testApplicationId = it
        }
        testInstrumentationRunner = providers.gradleProperty("dshTestRunner")
            .orElse("ai.deepseek.harness.mobile.NativeUpgradeInstrumentation").get()
    }
    signingConfigs {
        val signingStore = providers.environmentVariable("ANDROID_KEYSTORE_PATH").orNull
        if (!signingStore.isNullOrBlank()) {
            create("distribution") {
                storeFile = file(signingStore)
                storePassword = providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD").get()
                keyAlias = providers.environmentVariable("ANDROID_KEY_ALIAS").get()
                keyPassword = storePassword
            }
        }
    }
    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("distribution")
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
    }
    sourceSets {
        getByName("main") {
            assets.srcDir(layout.buildDirectory.dir("generated/whaleUiAssets"))
        }
    }
    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
            excludes += "DebugProbesKt.bin"
        }
    }
}

val whaleUiSourceDir = rootProject.file("../../src/renderer/whale-ui")
val verifyWhaleUiAssets by tasks.registering {
    doLast {
        val viewer = file("$whaleUiSourceDir/viewer.html")
        val echarts = file("$whaleUiSourceDir/assets/echarts-core.js")
        if (!viewer.isFile || !echarts.isFile) {
            throw GradleException(
                "Missing Whale UI assets at $whaleUiSourceDir. Run 'npm run prepare:whale-ui' from the repo root first."
            )
        }
    }
}

val syncWhaleUiAssets by tasks.registering(Sync::class) {
    dependsOn(verifyWhaleUiAssets)
    from(whaleUiSourceDir) {
        include("viewer.html", "build.json", "THIRD_PARTY_NOTICES.txt", "assets/**")
    }
    into(layout.buildDirectory.dir("generated/whaleUiAssets/whale-ui"))
}

tasks.named("preBuild") {
    dependsOn(syncWhaleUiAssets)
}

dependencies {
    implementation(project(":protocol"))
    implementation("androidx.exifinterface:exifinterface:1.3.7")
    implementation("io.getstream:stream-webrtc-android:1.3.10")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("io.noties.markwon:core:4.6.2")
    implementation("io.noties.markwon:linkify:4.6.2")
    implementation("io.noties.markwon:ext-tables:4.6.2")
    implementation("io.noties.markwon:ext-latex:4.6.2")
    implementation("io.noties.markwon:ext-strikethrough:4.6.2")
    implementation("io.noties.markwon:ext-tasklist:4.6.2")
    implementation("io.noties.markwon:inline-parser:4.6.2")
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation("androidx.camera:camera-core:1.4.1")
    implementation("androidx.camera:camera-camera2:1.4.1")
    implementation("androidx.camera:camera-lifecycle:1.4.1")
    implementation("androidx.camera:camera-view:1.4.1")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
    debugImplementation("androidx.compose.ui:ui-tooling")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
}
