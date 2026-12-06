package com.example.moida_android

import android.annotation.SuppressLint
import android.util.Log
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader

private const val TAG = "MoidaWebView"

/**
 * 앱에 묶인 웹 앱(moida_web/front/dist).
 * assets를 file:///android_asset/ 로 열면 <script type="module">이 CORS로 막히므로,
 * WebViewAssetLoader로 https://appassets.androidplatform.net/assets/ 주소에서 제공한다.
 */
const val BUNDLED_WEB_APP_URL = "https://appassets.androidplatform.net/assets/index.html"

/**
 * 디버그 빌드: Vite 개발 서버(BuildConfig.WEB_DEV_URL)를 먼저 열고, 연결되지 않으면 묶인 웹 앱으로 넘어간다.
 * 릴리스 빌드: WEB_DEV_URL이 비어 있으므로 항상 묶인 웹 앱.
 *
 * 주의: localStorage는 주소(origin)별로 따로 저장되므로 개발 서버와 묶인 웹 앱의 설치 목록은 서로 다르다.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun MoidaWebView(modifier: Modifier = Modifier) {
    AndroidView(
        modifier = modifier,
        factory = { context ->
            val assetLoader = WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
                .build()
            val devUrl = BuildConfig.WEB_DEV_URL
            var fellBack = false

            WebView(context).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true      // localStorage: 설치한 기능 목록 저장
                settings.allowFileAccess = false
                settings.allowContentAccess = false

                webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView,
                        request: WebResourceRequest,
                    ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

                    override fun onReceivedError(
                        view: WebView,
                        request: WebResourceRequest,
                        error: WebResourceError,
                    ) {
                        // 개발 서버에 연결하지 못하면 (서버 꺼짐, adb reverse 안 함) 묶인 웹 앱으로
                        if (request.isForMainFrame && !fellBack && devUrl.isNotEmpty() &&
                            request.url.toString().startsWith(devUrl)
                        ) {
                            fellBack = true
                            Log.w(TAG, "dev server $devUrl unreachable (${error.description}); using bundled web app")
                            view.loadUrl(BUNDLED_WEB_APP_URL)
                        }
                    }
                }
                // 기본 WebChromeClient가 있어야 confirm()/alert() 대화상자가 뜬다 (위젯 삭제 확인 등)
                webChromeClient = WebChromeClient()

                val start = devUrl.ifEmpty { BUNDLED_WEB_APP_URL }
                Log.i(TAG, "loading $start")
                loadUrl(start)
            }
        },
        onRelease = { it.destroy() },
    )
}
