plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "studio.ai.fantafutsal"
    compileSdk = 35

    defaultConfig {
        applicationId = "studio.ai.fantafutsal"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0-test"
        buildConfigField("String", "APP_URL", "\"https://fanta-futsal-autonomo.ai.studio/\"")
        buildConfigField("String", "APP_HOST", "\"fanta-futsal-autonomo.ai.studio\"")
    }

    buildFeatures {
        buildConfig = true
    }

    // Nessuna chiave di firma permanente creata o salvata nel repository.
    // La variante debug usa la firma automatica temporanea di Android SDK per APK di test.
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
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
