package kr.ai.moida.keyring.ble

import kr.ai.moida.keyring.AppSingleton
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.ConcurrentHashMap

/**
 * 네이티브가 직접 키링에 메시지를 보낼 때 (백그라운드 위젯 갱신): 프레임으로 나눠 쓰고 ACK를 기다린다.
 * 메시지 내용은 모른다: 서버가 만든 바이트를 그대로 보낸다 (GET /widgets의 sync·message).
 * 규격: docs/ARCHITECTURE.md §5.2. 웹 쪽 같은 일: moida_web/front/src/core/bridge/frames.ts
 *
 * 앱 화면이 떠 있을 때는 웹이 보내고, 백그라운드일 때만 이쪽이 보낸다 (둘이 동시에 보내지 않는다).
 * 앱 전체에 하나: 위젯 갱신(WidgetFeed)과 폰 알림(NotificationRelay)이 같은 순번·잠금을 쓴다.
 */
class KeyringMessenger private constructor(private val link: KeyringLink) : KeyringLink.Listener {
    init {
        link.addListener(this)
    }

    companion object : AppSingleton<KeyringMessenger>({ KeyringMessenger(KeyringLink.get(it)) }) {
        const val ACK_OK = 0
        const val ACK_TIMEOUT = -1
        private const val MSG_ACK = 0x81
        private const val ACK_TIMEOUT_MS = 3000L
        private const val MAX_CHUNK = 180
        private const val HEADERS = 6   // ATT 3 + 프레임 머리 3

        /** 메시지를 [seq][index][count][chunk] 프레임으로 나눈다 (웹 @moida/shared toFrames와 같은 결과: shared/test-vectors/frames.json) */
        fun split(msg: ByteArray, seq: Int, chunk: Int): List<ByteArray> {
            val count = maxOf(1, (msg.size + chunk - 1) / chunk)
            require(count <= 255) { "message too large" }
            return (0 until count).map { i ->
                byteArrayOf(seq.toByte(), i.toByte(), count.toByte()) + msg.copyOfRange(minOf(msg.size, i * chunk), minOf(msg.size, (i + 1) * chunk))
            }
        }
    }

    private val lock = Mutex()
    private val pending = ConcurrentHashMap<Int, CompletableDeferred<Int>>()
    // 웹(0부터)과 겹치지 않게 128부터
    private var seq = 128

    override fun onNotify(data: ByteArray) {
        if (data.size >= 3 && (data[0].toInt() and 0xff) == MSG_ACK) {
            pending.remove(data[1].toInt() and 0xff)?.complete(data[2].toInt() and 0xff)
        }
    }

    override fun onState(state: KeyringLink.State, name: String?) {
        if (state != KeyringLink.State.CONNECTED) {
            pending.values.forEach { it.complete(ACK_TIMEOUT) }
            pending.clear()
        }
    }

    /** 메시지 하나를 보내고 ACK 상태를 돌려준다 (ACK_TIMEOUT = 응답 없음·연결 끊김) */
    suspend fun send(msg: ByteArray): Int = lock.withLock {
        val s = seq
        seq = if (seq == 255) 128 else seq + 1
        val ack = CompletableDeferred<Int>()
        pending[s] = ack
        try {
            for (f in split(msg, s, (link.mtu - HEADERS).coerceIn(20, MAX_CHUNK))) link.write(f)
            withTimeoutOrNull(ACK_TIMEOUT_MS) { ack.await() } ?: ACK_TIMEOUT
        } catch (e: Exception) {
            ACK_TIMEOUT
        } finally {
            pending.remove(s)
        }
    }
}
