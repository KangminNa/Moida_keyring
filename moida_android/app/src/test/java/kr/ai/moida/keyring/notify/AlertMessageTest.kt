package kr.ai.moida.keyring.notify

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** ALERT 바이트가 웹(@moida/shared encodeAlert)과 같은지: 공용 테스트 벡터로 확인 */
class AlertMessageTest {
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    @Test
    fun matchesSharedVectors() {
        val cases = JSONObject(File("../../moida_web/shared/test-vectors/alert.json").readText()).getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val got = AlertMessage.encode(c.getInt("dwell"), c.getString("label"), c.getString("title"), c.getString("value"))
            assertEquals("case $i", c.getString("msg"), hex(got))
        }
    }

    @Test
    fun cutsLongTextOnCharacterBoundary() {
        val b = AlertMessage.utf8Max("가".repeat(100), 255)   // 300바이트 → 85글자(255바이트)
        assertEquals(255, b.size)
        assertEquals("가".repeat(85), String(b, Charsets.UTF_8))
        assertEquals("ab", String(AlertMessage.utf8Max("ab가", 4), Charsets.UTF_8))   // 가(3바이트)는 통째로 뺀다
    }
}
