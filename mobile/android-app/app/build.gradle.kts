import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val releaseVersionName = providers.gradleProperty("fiderVersionName").orElse("1.0.0").get()
val releaseVersionCode = providers.gradleProperty("fiderVersionCode").orElse("1").get().toInt()
val signRelease = providers.gradleProperty("fiderSignRelease").orElse("false").get().toBooleanStrict()
val engineFile = layout.projectDirectory.file("src/main/jniLibs/arm64-v8a/libfider.so")

fun requiredSigningValue(name: String): String =
    providers.environmentVariable(name).orNull?.takeIf { it.isNotBlank() }
        ?: error("Falta la variable de firma $name")

android {
    namespace = "app.fider.android"
    compileSdk = 36
    ndkVersion = "28.2.13676358"

    defaultConfig {
        applicationId = "app.click2read.android"
        minSdk = 26
        targetSdk = 36
        versionCode = releaseVersionCode
        versionName = releaseVersionName
        ndk.abiFilters.add("arm64-v8a")
    }

    if (signRelease) {
        signingConfigs.create("playUpload") {
            storeFile = rootProject.file(requiredSigningValue("FIDER_KEYSTORE"))
            storePassword = requiredSigningValue("FIDER_STORE_PASSWORD")
            keyAlias = requiredSigningValue("FIDER_KEY_ALIAS")
            keyPassword = requiredSigningValue("FIDER_KEY_PASSWORD")
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = false
            if (signRelease) signingConfig = signingConfigs.getByName("playUpload")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets {
        getByName("main") {
            // Reutiliza mobile/www (assets web offline) + packs/ sincronizados en build/ (una única fuente en repo).
            assets.srcDirs("../../www", layout.buildDirectory.dir("generated/fiderPacksAssets"))
        }
    }

    packaging {
        jniLibs {
            // Necesario en Android 10+ para ejecutar libfider.so directamente desde nativeLibraryDir
            // (AGP inyecta automáticamente android:extractNativeLibs="true" en el manifest final).
            useLegacyPackaging = true
            // libfider.so ya llega sin símbolos desde Go (-ldflags="-s -w").
            keepDebugSymbols += "**/libfider.so"
        }
    }
}

androidComponents {
    onVariants { variant ->
        // Los APK generados por Play también deben extraer el ejecutable a nativeLibraryDir.
        variant.packaging.jniLibs.useLegacyPackagingFromBundle.set(true)
    }
}

val syncBundledPacksAssets by tasks.registering(Sync::class) {
    val repoPacksDir = rootProject.file("../../packs")
    into(layout.buildDirectory.dir("generated/fiderPacksAssets/packs"))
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
    doFirst {
        check(engineFile.asFile.isFile && engineFile.asFile.length() > 0) {
            "Falta libfider.so para arm64-v8a. Compilá el motor con scripts/build-android-apk.sh."
        }
    }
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
