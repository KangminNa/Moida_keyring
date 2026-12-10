package kr.ai.moida.keyring.ble

import org.junit.Assert.assertEquals
import org.junit.Test

/** 웹이 넘긴 서버 주소를 절대 주소로 푸는지 (옛 웹 빌드는 ""를 넘겨 `no protocol`로 실패했다) */
class WidgetFeedTest {
    private val app = "https://keyring.moida.ai.kr/"

    @Test
    fun resolvesRelativeAgainstAppUrl() {
        assertEquals("https://keyring.moida.ai.kr", WidgetFeed.resolveBaseUrl("", app))
        assertEquals("https://keyring.moida.ai.kr/api", WidgetFeed.resolveBaseUrl("/api", app))
        assertEquals("https://keyring.moida.ai.kr/api", WidgetFeed.resolveBaseUrl("/api/", app))
    }

    @Test
    fun keepsAbsolute() {
        assertEquals("https://keyring.moida.ai.kr", WidgetFeed.resolveBaseUrl("https://keyring.moida.ai.kr", app))
        assertEquals("http://localhost:8787", WidgetFeed.resolveBaseUrl("http://localhost:8787/", app))
    }
}
