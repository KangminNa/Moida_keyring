package kr.ai.moida.keyring.bridge

import android.net.Uri
import android.util.Log
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val TAG = "MoidaBridge"

/** 메서드 하나의 결과를 돌려주는 콜백. 요청마다 정확히 한 번 부른다 */
class Reply internal constructor(private val send: (JSONObject) -> Unit) {
    private var done = false

    fun ok(result: JSONObject = JSONObject()) = finish(JSONObject().put("ok", true).put("result", result))

    fun fail(code: String, message: String? = null) =
        finish(JSONObject().put("ok", false).put("error", JSONObject().put("code", code).apply { message?.let { put("message", it) } }))

    @Synchronized
    private fun finish(body: JSONObject) {
        if (done) return
        done = true
        send(body)
    }
}

typealias Handler = (params: JSONObject, reply: Reply) -> Unit

/** 메서드 실패: code는 웹이 사용자 문구로 바꾼다 (docs/BRIDGE.md 오류 코드) */
open class BridgeException(val code: String, message: String? = null) : Exception(message ?: code)

/**
 * 웹 ↔ 네이티브 브릿지 (네이티브 쪽). 약속은 docs/BRIDGE.md, JS 쪽은 moida_web/front/src/core/bridge/native.ts.
 *
 *  JS → 네이티브: window.MoidaAndroid.postMessage('{"id":1,"method":"push.getToken","params":{}}')
 *  네이티브 → JS: window.__moidaBridge.receive({...})
 *
 * 보안: window.MoidaAndroid는 trustedOrigins(앱 화면 주소, 개발 서버)의 메인 프레임에만 넣는다
 *       (WebViewCompat.addWebMessageListener). 다른 사이트나 iframe은 브릿지를 쓸 수 없다.
 *
 * 이벤트(push.opened 등)는 웹이 app.ready를 부르기 전까지 모아 두었다가 그때 보낸다.
 * 페이지를 다시 불러오면 다시 app.ready를 기다린다.
 */
class MoidaBridge(private val trustedOrigins: Set<String>) {
    private val handlers = mutableMapOf<String, Handler>()
    private val queued = mutableListOf<JSONObject>()
    private var webView: WebView? = null
    private var ready = false

    init {
        handle("app.ready") { _, reply ->
            reply.ok()
            ready = true
            val events = synchronized(queued) { queued.toList().also { queued.clear() } }
            events.forEach(::send)
        }
    }

    /** 메서드 등록. handler는 메인 스레드에서 불린다 */
    fun handle(method: String, handler: Handler) {
        handlers[method] = handler
    }

    /**
     * 코루틴 메서드 등록: 돌려준 JSON이 결과, BridgeException을 던지면 그 code로 실패, 다른 예외는 NATIVE_ERROR.
     * scope는 보통 Activity의 lifecycleScope (화면이 없어지면 함께 취소된다)
     */
    fun handleAsync(method: String, scope: CoroutineScope, block: suspend (params: JSONObject) -> JSONObject) {
        handle(method) { params, reply ->
            scope.launch {
                try {
                    reply.ok(block(params))
                } catch (e: CancellationException) {
                    throw e
                } catch (e: BridgeException) {
                    reply.fail(e.code, e.message)
                } catch (e: Exception) {
                    reply.fail("NATIVE_ERROR", e.message)
                }
            }
        }
    }

    /** WebView를 만든 직후, 첫 loadUrl 전에 부른다 */
    fun attach(view: WebView): Boolean {
        webView = view
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Log.w(TAG, "WebView가 너무 오래돼 브릿지를 쓸 수 없습니다 (WEB_MESSAGE_LISTENER 없음)")
            return false
        }
        WebViewCompat.addWebMessageListener(view, "MoidaAndroid", trustedOrigins) { _, message, origin, isMainFrame, _ ->
            if (!isMainFrame) return@addWebMessageListener
            Log.d(TAG, "from $origin: ${message.data?.take(200)}")
            onMessage(message.data ?: return@addWebMessageListener)
        }
        return true
    }

    fun detach() {
        webView = null
        ready = false
    }

    /** 새 페이지를 불러오기 시작할 때 (WebViewClient.onPageStarted) */
    fun onPageStarted() {
        ready = false
    }

    /** 네이티브 → 웹 이벤트. 메인 스레드가 아니어도 된다 */
    fun emit(event: String, data: JSONObject = JSONObject()) {
        val msg = JSONObject().put("event", event).put("data", data)
        val view = webView
        if (view == null) {
            synchronized(queued) { queued.add(msg) }
            return
        }
        view.post {
            if (ready) send(msg) else synchronized(queued) { queued.add(msg) }
        }
    }

    private fun onMessage(json: String) {
        val msg = try {
            JSONObject(json)
        } catch (e: Exception) {
            Log.w(TAG, "잘못된 메시지: $json")
            return
        }
        val id = msg.optInt("id", -1)
        if (id < 0) return
        val reply = Reply { body -> webView?.post { send(body.put("id", id)) } }
        val handler = handlers[msg.optString("method")]
        if (handler == null) {
            reply.fail("UNKNOWN_METHOD", msg.optString("method"))
            return
        }
        try {
            handler(msg.optJSONObject("params") ?: JSONObject(), reply)
        } catch (e: Exception) {
            Log.e(TAG, "${msg.optString("method")} 실패", e)
            reply.fail("NATIVE_ERROR", e.message)
        }
    }

    /** 메인 스레드에서만 */
    private fun send(msg: JSONObject) {
        val view = webView ?: return
        // 앱 화면이 아닌 곳(오프라인 안내 등)에는 보내지 않는다
        val origin = view.url?.let(::originOf)
        if (origin == null || origin !in trustedOrigins) return
        view.evaluateJavascript("window.__moidaBridge && window.__moidaBridge.receive($msg)", null)
    }

    companion object {
        /** 지금 화면에 떠 있는 앱의 브릿지 (MainActivity onStart~onStop). 없으면 앱이 백그라운드이거나 꺼져 있다 */
        @Volatile
        var active: MoidaBridge? = null

        /** "https://keyring.moida.ai.kr/path" → "https://keyring.moida.ai.kr" */
        fun originOf(url: String): String? {
            val u = Uri.parse(url)
            val scheme = u.scheme ?: return null
            val host = u.host ?: return null
            return if (u.port == -1) "$scheme://$host" else "$scheme://$host:${u.port}"
        }
    }
}
