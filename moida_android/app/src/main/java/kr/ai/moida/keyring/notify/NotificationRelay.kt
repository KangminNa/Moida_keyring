package kr.ai.moida.keyring.notify

import android.app.Notification
import android.content.pm.PackageManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kr.ai.moida.keyring.ble.KeyringLink
import kr.ai.moida.keyring.ble.KeyringMessenger
import kr.ai.moida.keyring.bridge.MoidaBridge
import org.json.JSONObject

/**
 * 폰 알림 → 키링 ALERT (docs/ARCHITECTURE.md D7, Android Notification Listener).
 *
 * 사용자가 설정 > 알림 접근에서 허용해야 OS가 이 서비스를 붙인다.
 * 고른 앱(NotifySettings.apps)의 새 알림만 보낸다. 진행 중 알림(음악·통화·다운로드)·묶음 요약·같은 내용 반복은 건너뛴다.
 *
 * 보내는 길은 위젯과 같다 (둘이 동시에 키링에 쓰지 않게):
 *  - 앱 화면이 떠 있으면 웹에 notify.posted 이벤트 → 웹이 키링에 보낸다
 *  - 백그라운드면 여기서 ALERT 바이트를 만들어 KeyringMessenger로 보낸다
 * 키링이 연결돼 있지 않으면 버린다 (나중에 몰아서 보여 주지 않는다).
 */
class NotificationRelay : NotificationListenerService() {
    companion object {
        private const val TAG = "NotificationRelay"
        const val DWELL_SEC = 6
        private const val TITLE_MAX = 40
        private const val TEXT_MAX = 120
        private const val REPEAT_MS = 10_000L
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val recent = LinkedHashMap<String, Long>()   // 같은 알림 반복 거르기: 내용 → 보낸 시각

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val settings = NotifySettings.get(this)
        if (!settings.enabled || sbn.packageName == packageName || sbn.packageName !in settings.apps) return
        val n = sbn.notification
        if (sbn.isOngoing || n.flags and Notification.FLAG_GROUP_SUMMARY != 0 || n.flags and Notification.FLAG_FOREGROUND_SERVICE != 0) return

        val link = KeyringLink.get(this)
        if (link.state != KeyringLink.State.CONNECTED) return

        val title = text(n, Notification.EXTRA_TITLE)?.take(TITLE_MAX)
        val body = (text(n, Notification.EXTRA_TEXT) ?: text(n, Notification.EXTRA_BIG_TEXT))?.take(TEXT_MAX)
        if (title.isNullOrEmpty() && body.isNullOrEmpty()) return
        if (isRepeat("${sbn.packageName}|$title|$body")) return

        val label = appLabel(sbn.packageName)
        val value = if (settings.senderOnly) null else body
        val active = MoidaBridge.active
        if (active != null) {
            active.emit(
                "notify.posted",
                JSONObject().put("dwell", DWELL_SEC).put("label", label).put("title", title ?: "").put("value", value ?: ""),
            )
            return
        }
        scope.launch {
            val ack = KeyringMessenger.get(this@NotificationRelay).send(AlertMessage.encode(DWELL_SEC, label, title, value))
            Log.i(TAG, "alert from ${sbn.packageName}: ack $ack")
        }
    }

    private fun text(n: Notification, key: String): String? =
        n.extras.getCharSequence(key)?.toString()?.replace(Regex("\\s+"), " ")?.trim()?.takeIf { it.isNotEmpty() }

    private fun appLabel(pkg: String): String = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (e: PackageManager.NameNotFoundException) {
        pkg
    }

    private fun isRepeat(key: String): Boolean {
        val now = System.currentTimeMillis()
        recent.entries.removeAll { now - it.value > REPEAT_MS }
        if (recent.containsKey(key)) return true
        recent[key] = now
        return false
    }
}
