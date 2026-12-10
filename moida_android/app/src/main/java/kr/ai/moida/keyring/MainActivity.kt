package kr.ai.moida.keyring

import android.Manifest
import android.content.Intent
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
import androidx.lifecycle.lifecycleScope
import kr.ai.moida.keyring.ble.BleMethods
import kr.ai.moida.keyring.ble.WidgetFeed
import kr.ai.moida.keyring.bridge.MoidaBridge
import kr.ai.moida.keyring.notify.NotifyMethods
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

    /** 권한 요청·블루투스 켜기 창 (registerForActivityResult는 onCreate 전에 만들어야 한다) */
    private val permissions = Permissions(this)
    private val ble = BleMethods(this, bridge, permissions)
    private val notify = NotifyMethods(this, bridge)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        // 디버그 빌드: PC Chrome의 chrome://inspect 에서 WebView 콘솔·네트워크를 볼 수 있다
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        Push.ensureChannel(this)
        registerPushMethods()
        ble.register()
        notify.register()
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
        MoidaBridge.active = bridge
        // 백그라운드에서 위젯 토큰이 거절됐으면 웹에 알려 새로 받게 한다
        if (WidgetFeed.get(this).consumeInvalid()) bridge.emit("widgets.tokenInvalid")
    }

    override fun onStop() {
        if (MoidaBridge.active === bridge) MoidaBridge.active = null
        super.onStop()
    }

    override fun onDestroy() {
        ble.release()   // 키링 연결 자체는 KeyringService가 계속 붙잡고 있다
        super.onDestroy()
    }

    private fun handlePushIntent(intent: Intent?) {
        val data = Push.openedData(intent?.extras) ?: return
        bridge.emit("push.opened", Push.dataJson(data))
        // 회전 등으로 다시 만들어질 때 또 보내지 않도록
        intent?.replaceExtras(Bundle())
    }

    /** docs/BRIDGE.md §3 */
    private fun registerPushMethods() {
        bridge.handleAsync("push.requestPermission", lifecycleScope) {
            when {
                !Push.firebaseReady(this) -> JSONObject().put("status", "unavailable")
                else -> {
                    if (Push.needsPermission(this)) permissions.request(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
                    JSONObject().put("status", Push.permissionStatus(this))
                }
            }
        }
        bridge.handleAsync("push.getToken", lifecycleScope) {
            JSONObject().put("token", if (Push.firebaseReady(this)) Push.token() ?: JSONObject.NULL else JSONObject.NULL)
        }
    }
}
