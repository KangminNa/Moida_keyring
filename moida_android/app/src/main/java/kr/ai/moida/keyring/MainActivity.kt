package kr.ai.moida.keyring

import android.Manifest
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.ui.Modifier
import kr.ai.moida.keyring.bridge.MoidaBridge
import kr.ai.moida.keyring.bridge.Reply
import kr.ai.moida.keyring.push.Push
import kr.ai.moida.keyring.ui.theme.Moida_AndroidTheme
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    /** 브릿지를 쓸 수 있는 주소: 앱 화면(운영 서버)과, 디버그일 때 개발 서버 */
    private val bridge = MoidaBridge(
        setOfNotNull(
            MoidaBridge.originOf(BuildConfig.WEB_APP_URL),
            BuildConfig.WEB_DEV_URL.takeIf { it.isNotEmpty() }?.let(MoidaBridge::originOf),
        ),
    )

    /** 알림 권한 대화상자 결과를 기다리는 요청들 */
    private val waitingPermission = mutableListOf<Reply>()
    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        val status = Push.permissionStatus(this)
        waitingPermission.forEach { it.ok(JSONObject().put("status", status)) }
        waitingPermission.clear()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        // 디버그 빌드: PC Chrome의 chrome://inspect 에서 WebView 콘솔·네트워크를 볼 수 있다
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        Push.ensureChannel(this)
        registerPushMethods()
        handlePushIntent(intent)   // 알림을 눌러 앱이 처음 열린 경우

        // 앱 화면은 서버(BuildConfig.WEB_APP_URL)에서 받는다
        setContent {
            Moida_AndroidTheme {
                Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->
                    MoidaWebView(bridge, Modifier.padding(innerPadding).fillMaxSize())
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handlePushIntent(intent)   // 앱이 떠 있을 때 알림을 누른 경우
    }

    override fun onStart() {
        super.onStart()
        Push.bridge = bridge
    }

    override fun onStop() {
        if (Push.bridge === bridge) Push.bridge = null
        super.onStop()
    }

    private fun handlePushIntent(intent: Intent?) {
        val data = Push.openedData(intent?.extras) ?: return
        bridge.emit("push.opened", Push.dataJson(data))
        // 회전 등으로 다시 만들어질 때 또 보내지 않도록
        intent?.replaceExtras(Bundle())
    }

    /** docs/BRIDGE.md §3 */
    private fun registerPushMethods() {
        bridge.handle("push.requestPermission") { _, reply ->
            when {
                !Push.firebaseReady(this) -> reply.ok(JSONObject().put("status", "unavailable"))
                Push.needsPermission(this) -> {
                    waitingPermission.add(reply)
                    if (waitingPermission.size == 1) permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
                else -> reply.ok(JSONObject().put("status", Push.permissionStatus(this)))
            }
        }
        bridge.handle("push.getToken") { _, reply ->
            if (!Push.firebaseReady(this)) {
                reply.ok(JSONObject().put("token", JSONObject.NULL))
                return@handle
            }
            Push.token { r ->
                r.onSuccess { reply.ok(JSONObject().put("token", it ?: JSONObject.NULL)) }
                r.onFailure { reply.fail("TOKEN_FAILED", it.message) }
            }
        }
    }
}
