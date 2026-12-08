package kr.ai.moida.keyring.ble

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import kr.ai.moida.keyring.MainActivity
import kr.ai.moida.keyring.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

/**
 * 키링 연결을 붙잡고 있는 foreground service (알림 표시줄에 "키링과 연결됨").
 * 앱이 백그라운드로 가거나 화면이 꺼져도 프로세스와 BLE 연결이 살아 있게 한다.
 * 앱이 백그라운드일 때 서버가 만든 위젯을 받아 키링에 보내는 일(WidgetFeed)도 이 서비스 안에서 돈다 (docs/ARCHITECTURE.md D1·D2).
 *
 * - 사용자가 키링에 연결하면 시작(start), 연결을 끊으면 멈춘다(stop).
 * - 시스템이 프로세스를 죽였다가 다시 살리면(START_STICKY) 전에 쓰던 키링에 다시 연결한다.
 */
class KeyringService : Service(), KeyringLink.Listener {
    companion object {
        private const val TAG = "KeyringService"
        const val CHANNEL_ID = "moida_keyring"
        private const val NOTIFICATION_ID = 1001

        fun start(ctx: Context) {
            try {
                ContextCompat.startForegroundService(ctx, Intent(ctx, KeyringService::class.java))
            } catch (e: Exception) {
                // 백그라운드에서는 foreground service를 시작할 수 없다 (Android 12+). 앱을 열면 다시 시도된다
                Log.w(TAG, "cannot start service: ${e.message}")
            }
        }

        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, KeyringService::class.java))
        }
    }

    private lateinit var link: KeyringLink
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        link = KeyringLink.get(this)
        link.addListener(this)
        ensureChannel()
        WidgetFeed.get(this).start(scope, link)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification(link.state), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
            } else {
                startForeground(NOTIFICATION_ID, notification(link.state))
            }
        } catch (e: Exception) {
            // 권한(BLUETOOTH_CONNECT)이 없거나 백그라운드 시작 제한
            Log.w(TAG, "startForeground failed: ${e.message}")
            stopSelf()
            return START_NOT_STICKY
        }
        if (!link.wanted) {
            stopSelf()
            return START_NOT_STICKY
        }
        link.resume()   // 시스템이 다시 살린 경우 전에 쓰던 키링에 다시 연결
        return START_STICKY
    }

    override fun onDestroy() {
        link.removeListener(this)
        WidgetFeed.get(this).stop()
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onState(state: KeyringLink.State, name: String?) {
        if (state == KeyringLink.State.DISCONNECTED && !link.wanted) {
            stopSelf()
            return
        }
        try {
            NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, notification(state))
        } catch (e: SecurityException) {
            // 알림 권한이 없으면 표시줄에는 안 보이지만 서비스는 계속 돈다
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "키링 연결", NotificationManager.IMPORTANCE_LOW).apply {
                description = "키링과 연결을 유지하는 동안 표시됩니다"
                setShowBadge(false)
            },
        )
    }

    private fun notification(state: KeyringLink.State): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val text = when (state) {
            KeyringLink.State.CONNECTED -> "키링과 연결되어 있어요"
            KeyringLink.State.CONNECTING -> "키링을 찾는 중이에요"
            KeyringLink.State.DISCONNECTED -> "키링 연결이 끊겼어요"
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_moida)
            .setContentTitle("MOIDA KEY")
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(open)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }
}
