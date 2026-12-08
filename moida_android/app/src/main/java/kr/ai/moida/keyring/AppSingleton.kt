package kr.ai.moida.keyring

import android.content.Context

/**
 * 앱 전체에 하나만 있는 객체 (KeyringLink, WidgetFeed). 처음 get()할 때 applicationContext로 만든다.
 *   companion object : AppSingleton<Foo>(::Foo)
 */
open class AppSingleton<T>(private val create: (Context) -> T) {
    @Volatile
    private var instance: T? = null

    fun get(ctx: Context): T =
        instance ?: synchronized(this) { instance ?: create(ctx.applicationContext).also { instance = it } }
}
