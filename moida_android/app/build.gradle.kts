plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.example.moida_android"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        applicationId = "com.example.moida_android"
        minSdk = 24
        targetSdk = 37
        versionCode = 1
        versionName = "1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // 앱 화면을 받아 올 서버 (moida_web Docker의 nginx가 화면과 앱 API를 같은 도메인으로 제공)
        // 바꾸려면 gradle.properties 등에 moida.webAppUrl=https://...
        val webAppUrl = providers.gradleProperty("moida.webAppUrl").getOrElse("https://keyring.moida.ai.kr/")
        buildConfigField("String", "WEB_APP_URL", "\"$webAppUrl\"")
    }

    buildTypes {
        debug {
            // 디버그 빌드도 기본은 운영 서버(WEB_APP_URL)를 연다 (관리자 로그인 게이트·실제 메일 그대로 테스트).
            // PC의 개발 화면을 열고 싶을 때만 ~/.gradle/gradle.properties 등에
            //   moida.webDevUrl=http://localhost:5173/
            // 을 넣고 `adb reverse tcp:5173 tcp:5173 && adb reverse tcp:8787 tcp:8787`, `cd moida_web && npm run dev:all`.
            // (개발 서버는 MAIL_TRANSPORT=console이라 메일은 PC 서버 로그에만 찍힌다)
            val devUrl = providers.gradleProperty("moida.webDevUrl").getOrElse("")
            buildConfigField("String", "WEB_DEV_URL", "\"$devUrl\"")
        }
        release {
            buildConfigField("String", "WEB_DEV_URL", "\"\"")
            optimization {
                enable = false
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.webkit)
    testImplementation(libs.junit)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.junit)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
    debugImplementation(libs.androidx.compose.ui.tooling)
}