package kr.ai.moida.keyring.ble

import kr.ai.moida.keyring.AppSingleton
import kr.ai.moida.keyring.bridge.BridgeException
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID
import java.util.concurrent.CopyOnWriteArraySet

private const val TAG = "KeyringLink"

/** 연결 실패 이유. code는 웹(nativeBle.ts)이 사용자 문구로 바꾼다 */
class BleError(code: String, message: String? = null) : BridgeException(code, message)

/**
 * 키링과의 BLE 연결 (GATT 클라이언트). 앱 전체에 하나만 있다 (get()).
 * 규격: docs/ARCHITECTURE.md §5 — 서비스 …000, RX …001(쓰기), TX …002(알림), IDENTITY …003(보안 연결 읽기).
 *
 * - 메시지 내용(프로토콜 바이트)은 웹이 만들고, 여기서는 프레임을 RX에 쓰고 TX 알림을 넘겨주기만 한다.
 * - 연결은 KeyringService(foreground service)가 살아 있는 동안 유지된다. 끊기면 키링이 다시 보일 때까지 자동으로 다시 연결한다.
 * - 안드로이드 GATT는 한 번에 한 작업만 받으므로 작업(op)을 하나씩 줄 세운다.
 *
 * 권한(BLUETOOTH_SCAN/CONNECT 또는 위치)은 부르는 쪽(BleMethods)이 확인한다.
 */
@SuppressLint("MissingPermission")
class KeyringLink private constructor(private val ctx: Context) {

    enum class State(val wire: String) { DISCONNECTED("disconnected"), CONNECTING("connecting"), CONNECTED("connected") }

    interface Listener {
        fun onState(state: State, name: String?) {}
        fun onNotify(data: ByteArray) {}
    }

    companion object : AppSingleton<KeyringLink>(::KeyringLink) {
        const val DEVICE_NAME = "MOIDA-KEY"
        private fun uuid(n: Int) = UUID.fromString("4d4f4944-4100-4b45-5900-00000000000$n")
        val SERVICE: UUID = uuid(0)
        val RX: UUID = uuid(1)
        val TX: UUID = uuid(2)
        val IDENTITY: UUID = uuid(3)
        private val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

        private const val SCAN_MS = 10_000L          // 키링을 찾는 최대 시간
        private const val SCAN_SETTLE_MS = 1_500L    // 첫 키링을 본 뒤 더 가까운 키링을 기다리는 시간
        private const val CONNECT_MS = 15_000L
        private const val BOND_MS = 90_000L          // 사용자가 숫자 확인 창을 보는 시간
        private const val RETRY_MS = 5_000L

        private const val PREFS = "moida_ble"
        private const val KEY_LAST = "last_address"
        private const val KEY_WANTED = "wanted"
    }

    private data class GattResult(val status: Int, val value: ByteArray? = null)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val manager = ctx.getSystemService(BluetoothManager::class.java)
    private val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val listeners = CopyOnWriteArraySet<Listener>()
    private val connectLock = Mutex()
    private val opLock = Mutex()

    @Volatile
    var state = State.DISCONNECTED
        private set
    var mtu = 23
        private set

    private var device: BluetoothDevice? = null
    private var gatt: BluetoothGatt? = null
    private var rx: BluetoothGattCharacteristic? = null
    private var identity: BluetoothGattCharacteristic? = null
    private var reconnectJob: Job? = null

    @Volatile
    private var pending: CompletableDeferred<GattResult>? = null
    @Volatile
    private var linkUp: CompletableDeferred<Boolean>? = null

    /** 사용자가 연결을 원하는 상태 (끊기면 다시 연결). 앱을 다시 켜도 유지된다 */
    var wanted: Boolean
        get() = prefs.getBoolean(KEY_WANTED, false)
        private set(v) = prefs.edit().putBoolean(KEY_WANTED, v).apply()

    val name: String get() = device?.name ?: DEVICE_NAME
    val adapter: BluetoothAdapter? get() = manager?.adapter

    fun addListener(l: Listener) = listeners.add(l)
    fun removeListener(l: Listener) = listeners.remove(l)

    private fun setState(s: State) {
        if (state == s) return
        state = s
        Log.i(TAG, "state ${s.wire}")
        listeners.forEach { it.onState(s, if (s == State.DISCONNECTED) null else name) }
    }

    // ---------------------------------------------------------------- 연결

    /** 주변에서 찾은 키링 (키링 고르기 화면) */
    data class Found(val address: String, val name: String, val serial: String?, val rssi: Int, val last: Boolean)

    /**
     * 키링에 연결한다. 이미 연결돼 있으면 그대로 둔다.
     * address를 주면 그 키링(ble.scan으로 고른 것), 아니면 전에 쓰던 키링이 보이면 그것, 아니면 가장 가까운 MOIDA-KEY.
     * 다른 키링을 고르면 지금 연결을 끊고 새로 연결한다.
     */
    suspend fun connect(address: String? = null) = connectLock.withLock {
        if (state == State.CONNECTED && (address == null || address == device?.address)) return@withLock
        val adapter = adapter ?: throw BleError("UNAVAILABLE")
        if (!adapter.isEnabled) throw BleError("BLUETOOTH_OFF")
        reconnectJob?.cancel()
        if (state == State.CONNECTED) {
            gatt?.disconnect()
            closeGatt()
        }
        wanted = true
        setState(State.CONNECTING)
        try {
            val dev = if (address != null) {
                if (!BluetoothAdapter.checkBluetoothAddress(address)) throw BleError("NOT_FOUND")
                adapter.getRemoteDevice(address)
            } else {
                findDevice(adapter)
            }
            open(dev, autoConnect = false, timeoutMs = CONNECT_MS)
        } catch (e: Exception) {
            closeGatt()
            wanted = false
            setState(State.DISCONNECTED)
            throw if (e is BleError) e else BleError("CONNECT_FAILED", e.message)
        }
    }

    /** 주변 키링 목록 (가까운 순). 연결 중에도 부를 수 있다 */
    suspend fun scan(ms: Long): List<Found> {
        val adapter = adapter ?: throw BleError("UNAVAILABLE")
        if (!adapter.isEnabled) throw BleError("BLUETOOTH_OFF")
        val last = prefs.getString(KEY_LAST, null)
        val found = runScan(adapter, ms.coerceIn(1_000L, SCAN_MS)) { false }
        val list = found.values.map { r ->
            Found(r.device.address, r.device.name ?: DEVICE_NAME, serialOf(r), r.rssi, r.device.address == last)
        }.toMutableList()
        // 지금 연결된 키링은 광고를 멈춰서 검색에 안 잡힌다: 목록 맨 위에 넣는다
        val cur = device
        if (state == State.CONNECTED && cur != null && list.none { it.address == cur.address }) {
            list.add(0, Found(cur.address, name, null, 0, true))
        }
        return list.sortedByDescending { if (it.rssi == 0) Int.MAX_VALUE else it.rssi }
    }

    /** 광고 제조사 데이터(회사 ID 0xFFFF) = serial 뒷자리 6글자 */
    private fun serialOf(r: ScanResult): String? {
        val b = r.scanRecord?.getManufacturerSpecificData(0xFFFF) ?: return null
        if (b.isEmpty()) return null
        return String(b, Charsets.US_ASCII).trim().takeIf { s -> s.all { it.isLetterOrDigit() } }
    }

    /** 사용자가 끊음: 다시 연결하지 않는다 */
    fun disconnect() {
        wanted = false
        reconnectJob?.cancel()
        reconnectJob = null
        gatt?.disconnect()
        closeGatt()
        setState(State.DISCONNECTED)
    }

    /** 앱(서비스)이 다시 살아났을 때: 사용자가 연결을 원했으면 전에 쓰던 키링에 다시 연결한다 */
    fun resume() {
        if (!wanted || state != State.DISCONNECTED) return
        val address = prefs.getString(KEY_LAST, null) ?: return
        val dev = adapter?.takeIf { it.isEnabled }?.getRemoteDevice(address) ?: return
        device = dev
        startReconnect()
    }

    private suspend fun findDevice(adapter: BluetoothAdapter): BluetoothDevice {
        val last = prefs.getString(KEY_LAST, null)
        val found = runScan(adapter, SCAN_MS) { it == last }
        if (found.isEmpty()) throw BleError("NOT_FOUND")
        val pick = found[last] ?: found.values.maxBy { it.rssi }
        Log.i(TAG, "found ${found.size} keyring(s), picked ${pick.device.address} (rssi ${pick.rssi})")
        return pick.device
    }

    /**
     * MOIDA-KEY 검색. 첫 키링을 본 뒤 SCAN_SETTLE_MS 더 기다려 주변 키링을 모은다.
     * stopWhen(주소)이 true인 키링을 보면 바로 끝낸다. 아무것도 못 찾으면 빈 목록.
     */
    private suspend fun runScan(adapter: BluetoothAdapter, ms: Long, stopWhen: (String) -> Boolean): Map<String, ScanResult> {
        val scanner = adapter.bluetoothLeScanner ?: throw BleError("BLUETOOTH_OFF")
        val found = java.util.concurrent.ConcurrentHashMap<String, ScanResult>()
        val first = CompletableDeferred<Unit>()
        val wanted = CompletableDeferred<Unit>()
        val cb = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, r: ScanResult) {
                found[r.device.address] = r
                first.complete(Unit)
                if (stopWhen(r.device.address)) wanted.complete(Unit)
            }

            override fun onScanFailed(errorCode: Int) {
                first.completeExceptionally(BleError("SCAN_FAILED", "scan error $errorCode"))
            }
        }
        val filters = listOf(ScanFilter.Builder().setDeviceName(DEVICE_NAME).build())
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        scanner.startScan(filters, settings, cb)
        try {
            withTimeoutOrNull(ms) { first.await() } ?: return emptyMap()
            withTimeoutOrNull(SCAN_SETTLE_MS) { wanted.await() }
        } finally {
            scanner.stopScan(cb)
        }
        return found.toMap()
    }

    /** GATT 연결 → MTU → 서비스 찾기 → TX 알림 켜기 */
    private suspend fun open(dev: BluetoothDevice, autoConnect: Boolean, timeoutMs: Long?) {
        closeGatt()
        device = dev
        val up = CompletableDeferred<Boolean>()
        linkUp = up
        gatt = dev.connectGatt(ctx, autoConnect, callback, BluetoothDevice.TRANSPORT_LE)
        val ok = if (timeoutMs != null) withTimeoutOrNull(timeoutMs) { up.await() } else up.await()
        if (ok != true) throw BleError("CONNECT_FAILED")
        val g = gatt ?: throw BleError("CONNECT_FAILED")

        op { g.requestMtu(517) }       // 결과 MTU는 onMtuChanged에서 저장
        if (op { g.discoverServices() }.status != BluetoothGatt.GATT_SUCCESS) throw BleError("CONNECT_FAILED", "discover")
        val svc = g.getService(SERVICE) ?: throw BleError("CONNECT_FAILED", "not a MOIDA KEY")
        val tx = svc.getCharacteristic(TX) ?: throw BleError("CONNECT_FAILED", "no TX")
        rx = svc.getCharacteristic(RX) ?: throw BleError("CONNECT_FAILED", "no RX")
        identity = svc.getCharacteristic(IDENTITY)   // 옛 펌웨어에는 없다

        g.setCharacteristicNotification(tx, true)
        val cccd = tx.getDescriptor(CCCD) ?: throw BleError("CONNECT_FAILED", "no CCCD")
        if (op { writeDescriptor(g, cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) }.status != BluetoothGatt.GATT_SUCCESS) {
            throw BleError("CONNECT_FAILED", "notify")
        }
        prefs.edit().putString(KEY_LAST, dev.address).apply()
        Log.i(TAG, "ready: ${dev.address} mtu $mtu")
        setState(State.CONNECTED)
    }

    /** 끊긴 뒤: 키링이 다시 보이면 안드로이드가 알아서 붙도록(autoConnect) 기다린다 */
    private fun startReconnect() {
        if (reconnectJob?.isActive == true) return
        val dev = device ?: return
        setState(State.CONNECTING)
        reconnectJob = scope.launch {
            while (isActive && wanted && state != State.CONNECTED) {
                try {
                    connectLock.withLock { open(dev, autoConnect = true, timeoutMs = null) }
                } catch (e: Exception) {
                    Log.w(TAG, "reconnect failed: ${e.message}")
                    closeGatt()
                    delay(RETRY_MS)
                }
            }
        }
    }

    private fun closeGatt() {
        pending?.complete(GattResult(-1))
        linkUp?.complete(false)
        gatt?.close()
        gatt = null
        rx = null
        identity = null
    }

    // ---------------------------------------------------------------- 주고받기

    /** 프레임 하나를 RX에 쓴다 (응답 있는 쓰기) */
    suspend fun write(data: ByteArray) {
        val g = gatt
        val ch = rx
        if (state != State.CONNECTED || g == null || ch == null) throw BleError("NOT_CONNECTED")
        val r = op { writeCharacteristic(g, ch, data) }
        if (r.status != BluetoothGatt.GATT_SUCCESS) throw BleError("WRITE_FAILED", "status ${r.status}")
    }

    /**
     * 등록 정보(IDENTITY) 읽기. 본딩이 안 돼 있으면 먼저 본딩한다 → 안드로이드가 숫자 확인 창을 띄운다.
     * 키링은 "등록 대기" 중이거나 본딩한 폰이 없을 때만 본딩을 받는다 (hardware/main/ble_link.c).
     */
    suspend fun readIdentity(): String {
        val g = gatt
        val dev = device
        if (state != State.CONNECTED || g == null || dev == null) throw BleError("NOT_CONNECTED")
        val ch = identity ?: throw BleError("NOT_SUPPORTED")
        if (dev.bondState != BluetoothDevice.BOND_BONDED) bond(dev)
        val r = op(timeoutMs = 30_000) { g.readCharacteristic(ch) }
        val value = r.value
        if (r.status != BluetoothGatt.GATT_SUCCESS || value == null) {
            // 5 = 인증 부족, 15 = 암호화 부족, 137 = 인증 실패
            throw BleError(if (r.status == 5 || r.status == 15 || r.status == 137) "BOND_FAILED" else "READ_FAILED", "status ${r.status}")
        }
        return String(value, Charsets.UTF_8)
    }

    private suspend fun bond(dev: BluetoothDevice) {
        val done = CompletableDeferred<Boolean>()
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                @Suppress("DEPRECATION")
                val d: BluetoothDevice? = i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                if (d?.address != dev.address) return
                when (i.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, -1)) {
                    BluetoothDevice.BOND_BONDED -> done.complete(true)
                    BluetoothDevice.BOND_NONE -> done.complete(false)
                }
            }
        }
        ContextCompat.registerReceiver(ctx, receiver, IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED), ContextCompat.RECEIVER_EXPORTED)
        try {
            if (!dev.createBond() && dev.bondState != BluetoothDevice.BOND_BONDING) throw BleError("BOND_FAILED", "createBond refused")
            val ok = withTimeoutOrNull(BOND_MS) { done.await() } ?: false
            if (!ok) throw BleError("BOND_FAILED")
            Log.i(TAG, "bonded ${dev.address}")
        } finally {
            ctx.unregisterReceiver(receiver)
        }
    }

    // ---------------------------------------------------------------- GATT 작업 줄 세우기

    private suspend fun op(timeoutMs: Long = 10_000, start: () -> Boolean): GattResult = opLock.withLock {
        val d = CompletableDeferred<GattResult>()
        pending = d
        try {
            if (!start()) throw BleError("GATT_BUSY")
            withTimeout(timeoutMs) { d.await() }
        } catch (e: TimeoutCancellationException) {
            throw BleError("GATT_TIMEOUT")
        } finally {
            pending = null
        }
    }

    @Suppress("DEPRECATION")
    private fun writeCharacteristic(g: BluetoothGatt, ch: BluetoothGattCharacteristic, v: ByteArray): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeCharacteristic(ch, v, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS
        } else {
            ch.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
            ch.value = v
            g.writeCharacteristic(ch)
        }

    @Suppress("DEPRECATION")
    private fun writeDescriptor(g: BluetoothGatt, d: BluetoothGattDescriptor, v: ByteArray): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeDescriptor(d, v) == BluetoothStatusCodes.SUCCESS
        } else {
            d.value = v
            g.writeDescriptor(d)
        }

    /** 안드로이드가 바인더 스레드에서 부른다: 상태 변경은 메인 스레드로 넘긴다 */
    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            Log.i(TAG, "connection state $newState (status $status)")
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                linkUp?.complete(true)
                return
            }
            if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                // 다른 키링으로 바꿀 때 예전 연결의 끊김 알림이 새 연결을 실패시키지 않게
                if (g === gatt) {
                    linkUp?.complete(false)
                    pending?.complete(GattResult(-1))
                }
                scope.launch {
                    if (g !== gatt && gatt != null) return@launch    // 예전 연결의 알림
                    val wasConnected = state == State.CONNECTED
                    if (wasConnected && wanted) {
                        closeGatt()
                        startReconnect()
                    } else if (wasConnected) {
                        closeGatt()
                        setState(State.DISCONNECTED)
                    }
                    // 연결하는 중(connect/재연결)이면 그쪽이 linkUp=false를 보고 처리한다
                }
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) this@KeyringLink.mtu = mtu
            pending?.complete(GattResult(status))
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            pending?.complete(GattResult(status))
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            pending?.complete(GattResult(status))
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, ch: BluetoothGattCharacteristic, status: Int) {
            pending?.complete(GattResult(status))
        }

        override fun onCharacteristicRead(g: BluetoothGatt, ch: BluetoothGattCharacteristic, value: ByteArray, status: Int) {
            pending?.complete(GattResult(status, value))
        }

        @Deprecated("Android 12 이하")
        @Suppress("DEPRECATION")
        override fun onCharacteristicRead(g: BluetoothGatt, ch: BluetoothGattCharacteristic, status: Int) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) pending?.complete(GattResult(status, ch.value))
        }

        override fun onCharacteristicChanged(g: BluetoothGatt, ch: BluetoothGattCharacteristic, value: ByteArray) {
            if (ch.uuid == TX) listeners.forEach { it.onNotify(value) }
        }

        @Deprecated("Android 12 이하")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, ch: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU && ch.uuid == TX) {
                val v = ch.value ?: return
                listeners.forEach { it.onNotify(v) }
            }
        }
    }
}
