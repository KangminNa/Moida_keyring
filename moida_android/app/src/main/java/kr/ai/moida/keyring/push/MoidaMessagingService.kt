package kr.ai.moida.keyring.push

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kr.ai.moida.keyring.bridge.MoidaBridge
import org.json.JSONObject

/**
 * FCM 수신 (docs/BRIDGE.md §4·§5).
 * - 앱이 백그라운드: notification이 있는 푸시는 OS가 알림을 띄우고 여기는 불리지 않는다.
 *   알림을 누르면 MainActivity가 extras로 data를 받아 push.opened를 보낸다.
 * - 앱이 켜져 있음: 여기가 불린다 → 웹에 push.received, 그리고 알림도 직접 띄운다.
 */
class MoidaMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        Log.i("MoidaPush", "새 FCM 토큰")
        // 앱이 꺼져 있으면 다음에 켤 때 웹이 push.getToken으로 다시 받아 서버에 보낸다
        MoidaBridge.active?.emit("push.tokenRefresh", JSONObject().put("token", token))
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        MoidaBridge.active?.emit("push.received", Push.dataJson(data))
        val title = message.notification?.title ?: data["title"] ?: return
        val body = message.notification?.body ?: data["body"] ?: ""
        val id = data["noticeId"]?.toIntOrNull() ?: (System.currentTimeMillis() and 0x7fffffff).toInt()
        Push.showNotification(this, id, title, body, data)
    }
}
