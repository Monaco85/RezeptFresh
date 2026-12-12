plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Signierschlüssel kommt im GitHub-Workflow aus den Repository-Secrets.
val keystorePfad: String? = System.getenv("KEYSTORE_PATH")

android {
    namespace = "de.rezeptfresh"
    compileSdk = 35

    defaultConfig {
        applicationId = "de.rezeptfresh"
        minSdk = 26
        targetSdk = 35
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "0.1.${System.getenv("GITHUB_RUN_NUMBER") ?: "0"}"
    }

    signingConfigs {
        if (keystorePfad != null) {
            create("release") {
                storeFile = file(keystorePfad)
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = System.getenv("KEY_ALIAS") ?: "rezept"
                keyPassword = System.getenv("KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.core:core:1.13.1")
}

// Gemeinsame Logik (Liste zerlegen, Packungen, REWE-Antworten) kommt aus extension/, nicht doppelt pflegen.
val jsKopieren by tasks.registering(Copy::class) {
    from(rootProject.file("../extension")) { include("liste.js", "packungen.js", "rewe.js", "auswahl.js") }
    into("src/main/assets/app")
}
tasks.named("preBuild") { dependsOn(jsKopieren) }
