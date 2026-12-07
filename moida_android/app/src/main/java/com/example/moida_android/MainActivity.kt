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
import androidx.compose.ui.Modifier
import com.example.moida_android.ui.theme.Moida_AndroidTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        // 디버그 빌드: PC Chrome의 chrome://inspect 에서 WebView 콘솔·네트워크를 볼 수 있다
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        // 앱 화면은 서버(BuildConfig.WEB_APP_URL)에서 받는다
        setContent {
            Moida_AndroidTheme {
                Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->
                    MoidaWebView(Modifier.padding(innerPadding).fillMaxSize())
                }
            }
        }
    }
}
