package kr.ai.moida.keyring.notify

/**
 * 키링 ALERT 메시지 (docs/ARCHITECTURE.md §5.3): [0x20][dwell][필드 목록]. 필드 = [key][len][UTF-8].
 * 폰 알림은 폰에서만 생기므로(§3 on_notification) 앱이 백그라운드일 때는 네이티브가 직접 만든다.
 * 웹 encodeAlert(@moida/shared protocol.ts)와 같은 바이트: shared/test-vectors/alert.json (AlertMessageTest)
 */
object AlertMessage {
    private const val MSG_ALERT = 0x20
    private const val FIELD_TITLE = 1
    private const val FIELD_VALUE = 2
    private const val FIELD_LABEL = 6
    private const val FIELD_MAX = 255

    fun encode(dwell: Int, label: String?, title: String?, value: String?): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        out.write(MSG_ALERT)
        out.write(dwell.coerceIn(0, 255))
        // 웹과 같은 순서: LABEL → TITLE → VALUE. 빈 값은 보내지 않는다
        for ((key, v) in listOf(FIELD_LABEL to label, FIELD_TITLE to title, FIELD_VALUE to value)) {
            if (v.isNullOrEmpty()) continue
            val b = utf8Max(v, FIELD_MAX)
            out.write(key)
            out.write(b.size)
            out.write(b)
        }
        return out.toByteArray()
    }

    /** UTF-8로 max 바이트 안에 들어가게 글자 단위로 자른다 (글자 중간에서 끊지 않는다) */
    fun utf8Max(s: String, max: Int): ByteArray {
        val b = s.toByteArray(Charsets.UTF_8)
        if (b.size <= max) return b
        var n = max
        while (n > 0 && (b[n].toInt() and 0xC0) == 0x80) n--
        return b.copyOf(n)
    }
}
