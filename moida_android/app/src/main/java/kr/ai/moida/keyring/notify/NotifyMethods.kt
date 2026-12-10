package kr.ai.moida.keyring.notify

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kr.ai.moida.keyring.bridge.MoidaBridge
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * 브릿지의 notify.* 메서드 (docs/BRIDGE.md §3). 웹 화면: moida_web/front/src/ui/NotifyScreen.tsx
 *
 *  notify.status              → {access, enabled, senderOnly, apps:[패키지]}
 *  notify.configure {enabled?, senderOnly?, apps?} → 같은 모양 (바뀐 뒤)
 *  notify.openAccess          → {}   (알림 접근 설정 화면을 띄운다. 돌아오면 웹이 notify.status를 다시 부른다)
 *  notify.apps                → {apps:[{package, label, icon}]}   (실행할 수 있는 앱, icon = PNG data URL)
 *  이벤트: notify.posted {dwell, label, title, value}  (앱 화면이 떠 있을 때 새 알림 → 웹이 키링에 보낸다)
 */
class NotifyMethods(private val activity: ComponentActivity, private val bridge: MoidaBridge) {
    private val settings by lazy { NotifySettings.get(activity) }

    fun register() {
        val scope = activity.lifecycleScope
        bridge.handleAsync("notify.status", scope) { settings.toJson() }
        bridge.handleAsync("notify.configure", scope) { p ->
            settings.update(p)
            settings.toJson()
        }
        bridge.handleAsync("notify.openAccess", scope) {
            activity.startActivity(settings.accessIntent().addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            JSONObject()
        }
        bridge.handleAsync("notify.apps", scope) { JSONObject().put("apps", withContext(Dispatchers.IO) { launchableApps() }) }
    }

    private fun launchableApps(): JSONArray {
        val pm = activity.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val seen = mutableSetOf<String>()
        val list = pm.queryIntentActivities(main, PackageManager.MATCH_ALL)
            .filter { it.activityInfo.packageName != activity.packageName && seen.add(it.activityInfo.packageName) }
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .sortedBy { it.second }
        val out = JSONArray()
        for ((pkg, label) in list) {
            val icon = try {
                iconDataUrl(pm.getApplicationIcon(pkg))
            } catch (e: Exception) {
                null
            }
            out.put(JSONObject().put("package", pkg).put("label", label).put("icon", icon ?: JSONObject.NULL))
        }
        return out
    }

    private fun iconDataUrl(d: android.graphics.drawable.Drawable): String {
        val size = 72
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        d.setBounds(0, 0, size, size)
        d.draw(Canvas(bmp))
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
        bmp.recycle()
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }
}
