package kr.ai.moida.keyring.ble

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** 프레임 나누기가 웹(@moida/shared toFrames)과 같은지: 공용 테스트 벡터로 확인 */
class FramesTest {
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }
    private fun bytes(h: String) = ByteArray(h.length / 2) { h.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    @Test
    fun matchesSharedVectors() {
        val file = File("../../moida_web/shared/test-vectors/frames.json")
        val cases = JSONObject(file.readText()).getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val got = KeyringMessenger.split(bytes(c.getString("msg")), c.getInt("seq"), c.getInt("chunk")).map(::hex)
            val want = c.getJSONArray("frames").let { a -> List(a.length()) { a.getString(it) } }
            assertEquals("case $i", want, got)
        }
    }
}
