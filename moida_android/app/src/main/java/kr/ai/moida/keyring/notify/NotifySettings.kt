package kr.ai.moida.keyring.notify

import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import kr.ai.moida.keyring.AppSingleton
import org.json.JSONArray
import org.json.JSONObject

/**
 * 폰 알림 → 키링 설정 (웹 설정 화면이 notify.configure로 바꾼다). 백그라운드(NotificationRelay)에서도 읽어야 하므로 네이티브에 둔다.
 *  enabled    알림 전달 켜기
 *  apps       전달할 앱 패키지 (여기에 없는 앱은 보내지 않는다)
 *  senderOnly 내용은 빼고 앱 이름·보낸 사람만
 */
class NotifySettings private constructor(private val ctx: Context) {
    companion object : AppSingleton<NotifySettings>(::NotifySettings) {
        private const val PREFS = "moida_notify"

        /** 처음 켤 때 미리 골라 두는 메신저 (설치돼 있을 때만) */
        val DEFAULT_APPS = setOf(
            "com.kakao.talk",
            "com.google.android.apps.messaging",
            "com.samsung.android.messaging",
            "com.android.mms",
        )
    }

    private val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    val enabled: Boolean get() = prefs.getBoolean("enabled", false)
    val senderOnly: Boolean get() = prefs.getBoolean("senderOnly", false)
    val apps: Set<String> get() = prefs.getStringSet("apps", null) ?: installedDefaults()

    /** 사용자가 알림 접근을 허용했는지 (설정 > 알림 > 기기 및 앱 알림) */
    val hasAccess: Boolean get() = NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.packageName)

    fun toJson(): JSONObject = JSONObject()
        .put("access", hasAccess)
        .put("enabled", enabled)
        .put("senderOnly", senderOnly)
        .put("apps", JSONArray(apps.sorted()))

    /** 웹이 준 값 중 있는 것만 바꾼다 */
    fun update(p: JSONObject) {
        val e = prefs.edit()
        if (p.has("enabled")) e.putBoolean("enabled", p.optBoolean("enabled"))
        if (p.has("senderOnly")) e.putBoolean("senderOnly", p.optBoolean("senderOnly"))
        p.optJSONArray("apps")?.let { a -> e.putStringSet("apps", (0 until a.length()).map { a.optString(it) }.filter { it.isNotEmpty() }.toSet()) }
        e.apply()
    }

    /** 알림 접근 설정 화면 (Android 11+: 이 앱의 상세 화면) */
    fun accessIntent(): Intent {
        val component = android.content.ComponentName(ctx, NotificationRelay::class.java)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component.flattenToString())
        } else {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
        }
    }

    private fun installedDefaults(): Set<String> = DEFAULT_APPS.filter {
        try {
            ctx.packageManager.getApplicationInfo(it, 0)
            true
        } catch (e: Exception) {
            false
        }
    }.toSet()
}
