package com.example.moida_android

import android.content.pm.ApplicationInfo
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.moida_android.ui.theme.Moida_AndroidTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        // 디버그 빌드: PC Chrome의 chrome://inspect 에서 WebView 콘솔·네트워크를 볼 수 있다
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        // 묶인 웹 앱이 없어도 디버그 빌드는 개발 서버로 열 수 있다
        val webAppBundled = assets.list("")?.contains("index.html") == true ||
            BuildConfig.WEB_DEV_URL.isNotEmpty()

        setContent {
            Moida_AndroidTheme {
                Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->
                    if (webAppBundled) {
                        MoidaWebView(Modifier.padding(innerPadding).fillMaxSize())
                    } else {
                        Text(
                            text = "웹 앱이 없습니다.\nmoida_web 폴더에서 `npm run build:front`를 실행한 뒤 다시 빌드하세요.",
                            modifier = Modifier.padding(innerPadding).padding(24.dp),
                        )
                    }
                }
            }
        }
    }
}
