package kr.ai.moida.keyring.ble

import android.Manifest
import android.os.Build
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import kr.ai.moida.keyring.bridge.MoidaBridge
import kr.ai.moida.keyring.Permissions
import kr.ai.moida.keyring.bridge.BridgeException
import org.json.JSONObject

/**
 * 브릿지의 ble.* 메서드와 이벤트 (docs/BRIDGE.md §3·§4). 웹 쪽: moida_web/front/src/core/bridge/nativeBle.ts
 *
 *  ble.requestPermission → {status: granted|denied|off|unavailable}
 *  ble.scan {ms?}        → {devices: [{address, name, serial, rssi, last}]}   (주변 키링 목록, 가까운 순)
 *  ble.connect {address?} → {name, mtu}            (오류 코드: NO_PERMISSION, BLUETOOTH_OFF, NOT_FOUND, CONNECT_FAILED)
 *  ble.disconnect        → {}
 *  ble.status            → {state, name}
 *  ble.write {data}      → {}                      (data = 프레임 하나, base64)
 *  ble.readIdentity      → {value}                 (등록 정보 JSON. 필요하면 숫자 확인 창을 띄워 본딩)
 *  이벤트: ble.state {state, name}, ble.notify {data(base64)}
 *
 *  widgets.configure {baseUrl, token, expiresAt, gate} → {}   (백그라운드 위젯 갱신용 토큰. token=null이면 지움)
 *  이벤트: widgets.tokenInvalid (서버가 토큰을 거절함 → 웹이 새로 받아 넘긴다)
 *
 * 권한 요청·블루투스 켜기 창은 Activity가 띄운다 (permissions).
 */
class BleMethods(
    private val activity: ComponentActivity,
    private val bridge: MoidaBridge,
    private val permissions: Permissions,
) : KeyringLink.Listener {
    // Activity 필드로 만들어지므로 Context가 붙기 전이다: 처음 쓸 때 가져온다
    private val link by lazy { KeyringLink.get(activity) }

    /** 안드로이드 버전별로 필요한 권한 */
    private val required: Array<String> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)

    fun register() {
        link.addListener(this)
        val scope = activity.lifecycleScope
        bridge.handleAsync("ble.requestPermission", scope) { requestPermission() }
        bridge.handleAsync("ble.status", scope) {
            JSONObject().put("state", link.state.wire).put("name", if (link.state == KeyringLink.State.DISCONNECTED) JSONObject.NULL else link.name)
        }
        bridge.handleAsync("ble.scan", scope) { params ->
            if (!permissions.granted(required)) throw BridgeException("NO_PERMISSION")
            val devices = org.json.JSONArray()
            for (d in link.scan(params.optLong("ms", 4_000L))) {
                devices.put(
                    JSONObject().put("address", d.address).put("name", d.name).put("serial", d.serial ?: JSONObject.NULL)
                        .put("rssi", d.rssi).put("last", d.last),
                )
            }
            JSONObject().put("devices", devices)
        }
        bridge.handleAsync("ble.connect", scope) { params ->
            if (!permissions.granted(required)) throw BridgeException("NO_PERMISSION")
            KeyringService.start(activity)   // 화면이 떠 있을 때 시작해야 한다 (Android 12+ 제한)
            link.connect(params.optString("address").takeIf { it.isNotEmpty() })
            JSONObject().put("name", link.name).put("mtu", link.mtu)
        }
        bridge.handleAsync("ble.disconnect", scope) {
            link.disconnect()
            KeyringService.stop(activity)
            JSONObject()
        }
        bridge.handleAsync("ble.write", scope) { params ->
            val data = try {
                Base64.decode(params.optString("data"), Base64.NO_WRAP)
            } catch (e: IllegalArgumentException) {
                throw BridgeException("BAD_DATA")
            }
            link.write(data)
            JSONObject()
        }
        bridge.handleAsync("ble.readIdentity", scope) { JSONObject().put("value", link.readIdentity()) }
        bridge.handleAsync("widgets.configure", scope) { params ->
            WidgetFeed.get(activity).configure(params)
            JSONObject()
        }
    }

    fun release() {
        link.removeListener(this)
    }

    private suspend fun requestPermission(): JSONObject {
        val adapter = link.adapter ?: return status("unavailable")
        return when {
            !permissions.request(required) -> status("denied")
            adapter.isEnabled -> status("granted")
            // 블루투스가 꺼져 있으면 켜 달라는 창
            else -> status(if (permissions.enableBluetooth()) "granted" else "off")
        }
    }

    private fun status(s: String) = JSONObject().put("status", s)

    // ---- 키링 → 웹 ----

    override fun onState(state: KeyringLink.State, name: String?) {
        bridge.emit("ble.state", JSONObject().put("state", state.wire).apply { name?.let { put("name", it) } })
    }

    override fun onNotify(data: ByteArray) {
        bridge.emit("ble.notify", JSONObject().put("data", Base64.encodeToString(data, Base64.NO_WRAP)))
    }
}
