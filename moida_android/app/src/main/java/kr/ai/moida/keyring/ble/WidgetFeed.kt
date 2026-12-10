package kr.ai.moida.keyring.ble

import android.content.Context
import android.util.Base64
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kr.ai.moida.keyring.AppSingleton
import kr.ai.moida.keyring.BuildConfig
import kr.ai.moida.keyring.bridge.MoidaBridge
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.TimeZone

/**
 * 백그라운드 위젯 갱신 (docs/ARCHITECTURE.md D2, docs/BRIDGE.md widgets.*).
 *
 * 위젯은 서버가 만든다. 앱 화면이 떠 있을 때는 웹이 GET /widgets를 받아 키링에 보내고,
 * 앱이 백그라운드이거나 꺼져 있으면 여기(KeyringService 안)서 같은 응답을 받아 키링에 보낸다.
 * 네이티브는 정의서를 모르고, 서버가 준 WIDGET_PUT 바이트(message)를 그대로 실어 나른다.
 *
 * 서버 호출에는 웹이 넘겨준 위젯 전용 토큰(POST /widgets/feed-token)을 쓴다. refresh token은 받지 않는다.
 */
class WidgetFeed private constructor(private val ctx: Context) {
    companion object : AppSingleton<WidgetFeed>(::WidgetFeed) {
        private const val TAG = "WidgetFeed"
        private const val PREFS = "moida_widget_feed"
        private const val GATE_HEADER = "X-Moida-Gate"
        private const val TICK_MS = 5_000L
        private const val MIN_REFRESH_SEC = 15L
        private const val MAX_REFRESH_SEC = 1800L
        private const val RETRY_SEC = 60L

        /**
         * 웹이 넘긴 서버 주소를 절대 주소로. 운영 웹은 API가 같은 출처라 ""(또는 "/api" 같은 경로)를 넘길 수 있다
         * (옛 웹 빌드는 실제로 ""를 넘겼다). 그러면 앱 화면 주소(appUrl = WEB_APP_URL) 기준으로 푼다. 끝의 '/'는 뗀다.
         */
        internal fun resolveBaseUrl(baseUrl: String, appUrl: String): String =
            URL(URL(appUrl), baseUrl.ifEmpty { "/" }).toString().trimEnd('/')
    }

    private val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // ---------------------------------------------------------------- 설정 (웹 → widgets.configure)

    /** token = null 이면 지운다 (등록 해제·세션 끊김) */
    fun configure(p: JSONObject) {
        val token = p.optString("token").takeIf { p.has("token") && !p.isNull("token") && it.isNotEmpty() }
        if (token == null) {
            prefs.edit().clear().apply()
            return
        }
        prefs.edit()
            .putString("baseUrl", p.optString("baseUrl").trimEnd('/'))
            .putString("token", token)
            .putLong("expiresAt", p.optLong("expiresAt"))
            .putString("gate", if (p.isNull("gate")) null else p.optString("gate").takeIf { it.isNotEmpty() })
            .putBoolean("invalid", false)
            .apply()
        Log.i(TAG, "configured")
    }

    private val configured: Boolean
        get() = prefs.getString("token", null) != null && prefs.getLong("expiresAt", 0) * 1000 > System.currentTimeMillis()

    /** 서버가 토큰을 거절했으면 true를 한 번 돌려준다 (앱을 열면 웹에 알려 새 토큰을 받는다) */
    fun consumeInvalid(): Boolean {
        if (!prefs.getBoolean("invalid", false)) return false
        prefs.edit().putBoolean("invalid", false).apply()
        return true
    }

    // ---------------------------------------------------------------- 갱신 루프 (KeyringService가 돌린다)

    private var job: Job? = null

    fun start(scope: CoroutineScope, link: KeyringLink) {
        if (job?.isActive == true) return
        job = scope.launch {
            val messenger = KeyringMessenger.get(ctx)
            var synced = false               // 키링이 지금 서버 위젯 전체를 갖고 있나
            val sent = mutableMapOf<Int, String>()   // 칸 → 마지막으로 보낸 message
            var nextAt = 0L
            while (isActive) {
                val background = MoidaBridge.active == null
                val connected = link.state == KeyringLink.State.CONNECTED
                // 앱 화면이 떠 있는 동안·끊긴 동안 키링 상태는 웹·재연결이 바꾼다: 다시 맡을 때 전체를 보낸다
                if (!background || !connected) {
                    synced = false
                    nextAt = 0   // 다시 맡으면 바로
                }
                if (background && connected && configured && System.currentTimeMillis() >= nextAt) {
                    val waitSec = try {
                        val r = fetch()
                        if (r == null) RETRY_SEC else {
                            synced = deliver(messenger, r, synced, sent)
                            r.optLong("nextRefreshSec", RETRY_SEC)
                        }
                    } catch (e: Exception) {
                        Log.w(TAG, "update failed: ${e.message}")
                        RETRY_SEC
                    }
                    // 다 보내지 못했으면(응답 없음) 잠시 뒤 전체를 다시
                    val sec = if (synced) waitSec.coerceIn(MIN_REFRESH_SEC, MAX_REFRESH_SEC) else MIN_REFRESH_SEC
                    nextAt = System.currentTimeMillis() + sec * 1000
                }
                delay(TICK_MS)
            }
        }
    }

    fun stop() {
        job?.cancel()
        job = null
    }

    /** GET /widgets. 토큰이 거절되면 지우고 null */
    private suspend fun fetch(): JSONObject? = withContext(Dispatchers.IO) {
        val base = resolveBaseUrl(prefs.getString("baseUrl", null) ?: return@withContext null, BuildConfig.WEB_APP_URL)
        val token = prefs.getString("token", null) ?: return@withContext null
        val tz = TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60_000
        val conn = URL("$base/widgets?tz=$tz").openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            conn.setRequestProperty("Authorization", "Bearer $token")
            prefs.getString("gate", null)?.let { conn.setRequestProperty(GATE_HEADER, it) }
            val code = conn.responseCode
            if (code == 401 || code == 403) {
                Log.w(TAG, "token rejected ($code)")
                prefs.edit().remove("token").putBoolean("invalid", true).apply()
                MoidaBridge.active?.emit("widgets.tokenInvalid")
                return@withContext null
            }
            if (code !in 200..299) throw IllegalStateException("HTTP $code")
            JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun send(m: KeyringMessenger, b64: String): Boolean =
        m.send(Base64.decode(b64, Base64.NO_WRAP)) != KeyringMessenger.ACK_TIMEOUT

    /**
     * 서버 응답을 키링에 보낸다. 처음이거나 칸 구성이 바뀌었으면 sync(시계 → 전체 삭제) 뒤 모든 위젯, 아니면 바뀐 칸만.
     * 메시지는 모두 서버가 만든 바이트 그대로다. 다 보냈으면 true (하나라도 응답이 없으면 다음 번에 처음부터)
     */
    private suspend fun deliver(m: KeyringMessenger, r: JSONObject, synced: Boolean, sent: MutableMap<Int, String>): Boolean {
        val items = r.optJSONArray("items") ?: return synced
        val next = mutableMapOf<Int, String>()
        for (i in 0 until items.length()) {
            val it = items.getJSONObject(i)
            val slot = it.optInt("slot", -1)
            val msg = if (it.isNull("message")) null else it.optString("message")
            if (slot >= 0 && !msg.isNullOrEmpty()) next[slot] = msg
        }

        // 처음이거나 다른 곳에서 기능을 지웠으면 처음부터
        if (!synced || !next.keys.containsAll(sent.keys)) {
            sent.clear()
            val reset = r.optJSONArray("sync") ?: return false
            for (i in 0 until reset.length()) if (!send(m, reset.getString(i))) return false
            Log.i(TAG, "full sync: ${next.size} widgets")
        }
        var ok = true
        for ((slot, msg) in next) {
            if (sent[slot] == msg) continue
            if (send(m, msg)) sent[slot] = msg else ok = false
        }
        return ok
    }
}
