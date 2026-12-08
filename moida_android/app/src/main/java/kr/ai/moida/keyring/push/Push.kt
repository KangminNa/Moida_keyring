package kr.ai.moida.keyring.push

import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine
import kr.ai.moida.keyring.bridge.BridgeException
import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kr.ai.moida.keyring.MainActivity
import kr.ai.moida.keyring.R
import org.json.JSONObject

private const val TAG = "MoidaPush"

/**
 * 푸시(FCM) 공통. 서버가 보내는 내용과 흐름은 docs/BRIDGE.md §5.
 *
 * - 채널 ID는 관리자 > 환경설정 > 푸시의 값과 같아야 한다 (기본 moida_notices).
 * - app/google-services.json 없이 빌드하면 Firebase가 없으므로 권한 요청은 unavailable, 토큰은 null.
 */
object Push {
    const val CHANNEL_ID = "moida_notices"

    fun firebaseReady(context: Context): Boolean = FirebaseApp.getApps(context).isNotEmpty()

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "공지 알림", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "모이다 키링 공지와 안내"
            },
        )
    }

    /** Android 13+에서 알림 권한이 필요한지 (아직 허용 안 됨) */
    fun needsPermission(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    /** granted | denied (알림을 꺼 둔 경우 포함) */
    fun permissionStatus(context: Context): String =
        if (!needsPermission(context) && NotificationManagerCompat.from(context).areNotificationsEnabled()) "granted" else "denied"

    /** FCM 토큰. 실패하면 null이 아니라 TOKEN_FAILED (서버의 기존 토큰을 지우지 않도록) */
    suspend fun token(): String? = suspendCoroutine { c ->
        FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
            if (task.isSuccessful) c.resume(task.result)
            else c.resumeWithException(BridgeException("TOKEN_FAILED", task.exception?.message))
        }
    }

    /** 푸시 data → JSON (브릿지 이벤트용) */
    fun dataJson(data: Map<String, String>): JSONObject = JSONObject().apply { data.forEach { (k, v) -> put(k, v) } }

    /**
     * 알림을 눌러 Activity가 열렸을 때 intent extras에서 푸시 data를 꺼낸다.
     * OS가 띄운 알림은 data를 extras에 그대로 넣고, google.* / gcm.* / from / collapse_key 같은 FCM 값도 함께 넣는다.
     * 서버가 보내는 data에는 항상 type이 있으므로 type이 없으면 푸시로 열린 것이 아니다.
     */
    fun openedData(extras: Bundle?): Map<String, String>? {
        if (extras == null || !extras.containsKey("type")) return null
        return extras.keySet()
            .filterNot { it.startsWith("google.") || it.startsWith("gcm.") || it == "from" || it == "collapse_key" }
            .mapNotNull { k -> extras.getString(k)?.let { k to it } }
            .toMap()
    }

    /** 앱이 켜져 있을 때 받은 푸시를 알림으로도 띄운다 (OS는 앱이 켜져 있으면 알림을 띄우지 않는다) */
    fun showNotification(context: Context, id: Int, title: String, body: String, data: Map<String, String>) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled() || needsPermission(context)) return
        ensureChannel(context)
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            data.forEach { (k, v) -> putExtra(k, v) }
        }
        val pending = PendingIntent.getActivity(context, id, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_moida)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(id, n)
        } catch (e: SecurityException) {
            Log.w(TAG, "알림 권한 없음", e)
        }
    }
}
