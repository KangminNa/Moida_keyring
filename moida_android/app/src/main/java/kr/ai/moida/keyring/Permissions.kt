package kr.ai.moida.keyring

import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Intent
import android.content.pm.PackageManager
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat

/**
 * 실행 중 권한 요청과 "블루투스 켜기" 창. Activity가 만들어질 때(onCreate 전/중) 만들어야 한다 (registerForActivityResult 규칙).
 * 요청이 겹치면 줄을 세워 하나씩 띄운다. 푸시 알림 권한(push.requestPermission)도 이것을 쓴다.
 */
class Permissions(private val activity: ComponentActivity) {
    private data class Ask(val perms: Array<String>, val done: (Boolean) -> Unit)

    private val queue = ArrayDeque<Ask>()
    private var asking: Ask? = null

    private val launcher = activity.registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val a = asking
        asking = null
        a?.done?.invoke(granted(a.perms))
        next()
    }

    private val enableWaiters = mutableListOf<(Boolean) -> Unit>()
    private val enableLauncher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        val on = activity.getSystemService(BluetoothManager::class.java)?.adapter?.isEnabled == true
        val w = enableWaiters.toList()
        enableWaiters.clear()
        w.forEach { it(on) }
    }

    fun granted(perms: Array<String>): Boolean =
        perms.all { ContextCompat.checkSelfPermission(activity, it) == PackageManager.PERMISSION_GRANTED }

    /** 없는 권한만 묻는다. 모두 허용되면 true */
    fun request(perms: Array<String>, done: (Boolean) -> Unit) {
        if (granted(perms)) return done(true)
        queue.addLast(Ask(perms, done))
        if (asking == null) next()
    }

    private fun next() {
        val a = queue.removeFirstOrNull() ?: return
        if (granted(a.perms)) {
            a.done(true)
            return next()
        }
        asking = a
        launcher.launch(a.perms.filter { ContextCompat.checkSelfPermission(activity, it) != PackageManager.PERMISSION_GRANTED }.toTypedArray())
    }

    suspend fun request(perms: Array<String>): Boolean = suspendCoroutine { c -> request(perms) { c.resume(it) } }

    suspend fun enableBluetooth(): Boolean = suspendCoroutine { c -> enableBluetooth { c.resume(it) } }

    /** "블루투스를 켜시겠어요?" 창. 켜지면 true */
    @Suppress("MissingPermission")   // Android 12+는 BLUETOOTH_CONNECT를 먼저 받은 뒤에 부른다
    fun enableBluetooth(done: (Boolean) -> Unit) {
        enableWaiters.add(done)
        if (enableWaiters.size == 1) enableLauncher.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
    }
}
