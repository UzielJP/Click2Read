import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.click2read.android"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.click2read.android"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets {
        getByName("main") {
            // Reutiliza mobile/www (assets web offline) + packs/ sincronizados en build/ (una única fuente en repo).
            assets.srcDirs("../../www", layout.buildDirectory.dir("generated/click2readPacksAssets"))
        }
    }

    packaging {
        jniLibs {
            // Necesario en Android 10+ para ejecutar libclick2read.so directamente desde nativeLibraryDir
            // (AGP inyecta automáticamente android:extractNativeLibs="true" en el manifest final).
            useLegacyPackaging = true
            // libclick2read.so ya llega sin símbolos desde Go (-ldflags="-s -w").
            keepDebugSymbols += "**/libclick2read.so"
            keepDebugSymbols += "**/libclick2read.so"
        }
    }
}

val syncBundledPacksAssets by tasks.registering(Sync::class) {
    val repoPacksDir = rootProject.file("../../packs")
    into(layout.buildDirectory.dir("generated/click2readPacksAssets/packs"))
    if (repoPacksDir.isDirectory) {
        from(repoPacksDir) {
            exclude("**/node_modules/**", "**/.git/**", "**/.*", "**/*.key")
        }
    } else {
        // Sin carpeta packs/, limpiar salida previa para que no queden packs viejos en el APK.
        doFirst {
            delete(destinationDir)
        }
    }
}

tasks.named("preBuild") {
    dependsOn(syncBundledPacksAssets)
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.media:media:1.7.0")
}
