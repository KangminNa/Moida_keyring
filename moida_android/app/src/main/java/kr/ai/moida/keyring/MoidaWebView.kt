package kr.ai.moida.keyring

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.util.Log
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import kr.ai.moida.keyring.bridge.MoidaBridge

private const val TAG = "MoidaWebView"

/**
 * 앱 화면은 서버에서 받는다: BuildConfig.WEB_APP_URL (기본 https://keyring.moida.ai.kr/).
 * 화면을 고치면 서버에 배포하는 것만으로 앱에 반영된다 (docs/ARCHITECTURE.md D1).
 *
 * 디버그 빌드: Vite 개발 서버(BuildConfig.WEB_DEV_URL)를 먼저 열고, 연결되지 않으면 WEB_APP_URL로 넘어간다.
 * 릴리스 빌드: WEB_DEV_URL이 비어 있으므로 항상 WEB_APP_URL.
 * 서버에 연결하지 못하면 다시 시도 버튼이 있는 안내 화면을 보여 준다.
 *
 * 웹 ↔ 네이티브 브릿지(푸시 등)는 앱 화면 주소에서만 열린다 (MoidaBridge).
 *
 * 주의: localStorage는 주소(origin)별로 따로 저장되므로 개발 서버와 운영 서버의 설치 목록은 서로 다르다.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun MoidaWebView(bridge: MoidaBridge, modifier: Modifier = Modifier) {
    AndroidView(
        modifier = modifier,
        factory = { context ->
            val devUrl = BuildConfig.WEB_DEV_URL
            val appUrl = BuildConfig.WEB_APP_URL
            val appHost = Uri.parse(appUrl).host
            val devHost = devUrl.takeIf { it.isNotEmpty() }?.let { Uri.parse(it).host }
            var fellBack = false

            WebView(context).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true      // localStorage: 설치한 기능 목록 저장
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

                // loadUrl 전에 붙여야 첫 페이지부터 window.MoidaAndroid가 있다
                bridge.attach(this)

                webViewClient = object : WebViewClient() {
                    override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                        bridge.onPageStarted()
                    }

                    /** 앱 화면 주소 안에서만 이동하고, 바깥 링크(약관 등)는 브라우저로 연다 */
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                        val host = request.url.host
                        if (host == appHost || (devHost != null && host == devHost)) return false
                        try {
                            context.startActivity(Intent(Intent.ACTION_VIEW, request.url))
                        } catch (e: ActivityNotFoundException) {
                            Log.w(TAG, "no app to open ${request.url}")
                        }
                        return true
                    }

                    override fun onReceivedError(
                        view: WebView,
                        request: WebResourceRequest,
                        error: WebResourceError,
                    ) {
                        if (!request.isForMainFrame) return
                        val failed = request.url.toString()
                        // 개발 서버에 연결하지 못하면 (서버 꺼짐, adb reverse 안 함) 운영 서버 화면으로
                        if (!fellBack && devUrl.isNotEmpty() && failed.startsWith(devUrl)) {
                            fellBack = true
                            Log.w(TAG, "dev server $devUrl unreachable (${error.description}); using $appUrl")
                            view.loadUrl(appUrl)
                            return
                        }
                        Log.w(TAG, "cannot load $failed (${error.description})")
                        view.loadDataWithBaseURL(null, offlinePage(appUrl), "text/html", "utf-8", null)
                    }
                }
                // 기본 WebChromeClient가 있어야 confirm()/alert() 대화상자가 뜬다 (위젯 삭제 확인 등)
                webChromeClient = WebChromeClient()

                val start = devUrl.ifEmpty { appUrl }
                Log.i(TAG, "loading $start")
                loadUrl(start)
            }
        },
        onRelease = {
            bridge.detach()
            it.destroy()
        },
    )
}

/** 서버에 연결하지 못했을 때 보여 줄 화면 (폰의 밝은/어두운 모드를 따른다) */
private fun offlinePage(retryUrl: String) = """
<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: light dark; --bg:#f4f4f1; --text:#1b1c1a; --muted:#6e706b; --accent:#3a45b8; --on:#fff; }
  @media (prefers-color-scheme: dark) { :root { --bg:#131412; --text:#ecece6; --muted:#9a9c95; --accent:#9ea6f7; --on:#10133a; } }
  body { margin:0; min-height:100vh; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px;
         padding:24px; box-sizing:border-box; text-align:center; background:var(--bg); color:var(--text);
         font-family:-apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif; }
  h1 { font-size:20px; margin:0; } p { margin:0; color:var(--muted); line-height:1.6; }
  a { margin-top:8px; padding:12px 24px; border-radius:10px; background:var(--accent); color:var(--on); text-decoration:none; font-weight:600; }
</style></head><body>
  <h1>서버에 연결할 수 없어요</h1>
  <p>인터넷 연결을 확인한 뒤<br>다시 시도해 주세요.</p>
  <a href="$retryUrl">다시 시도</a>
</body></html>
""".trimIndent()
