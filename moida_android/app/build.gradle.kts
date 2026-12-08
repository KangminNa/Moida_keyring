plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// Firebase(푸시): app/google-services.json이 있을 때만 켠다.
// 없으면 빌드는 되고, 앱은 푸시를 "unavailable"로 알린다 (docs/BRIDGE.md §6).
val hasFirebaseConfig = file("google-services.json").exists()
if (hasFirebaseConfig) {
    apply(plugin = "com.google.gms.google-services")
} else {
    logger.warn("app/google-services.json 없음: 푸시 없이 빌드합니다 (docs/BRIDGE.md §6)")
}

android {
    namespace = "kr.ai.moida.keyring"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        applicationId = "kr.ai.moida.keyring"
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
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    // Firebase가 끌고 오는 옛 Fragment(1.1)는 권한 요청(registerForActivityResult)과 맞지 않는다 → 새 버전으로 고정
    implementation(libs.androidx.fragment)
    testImplementation(libs.junit)
    testImplementation(libs.org.json)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.junit)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
    debugImplementation(libs.androidx.compose.ui.tooling)
}