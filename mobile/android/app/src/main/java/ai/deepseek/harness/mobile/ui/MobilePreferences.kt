package ai.deepseek.harness.mobile.ui

import android.content.Context
import androidx.compose.runtime.*
import kotlin.math.abs

internal val PROSE_SCALE_STEPS = listOf(0.93f, 1.0f, 1.07f, 1.14f)
internal val PROSE_SCALE_LABELS = listOf("紧凑 14sp", "标准 15sp", "舒展 16sp", "大字 17sp")

internal fun nearestProseScaleIndex(scale: Float): Int =
    PROSE_SCALE_STEPS.indices.minByOrNull { abs(PROSE_SCALE_STEPS[it] - scale) } ?: 1

/** Device-local presentation settings; never writes the paired computer's configuration. */
internal class MobilePreferences(context: Context) {
    private val prefs = context.getSharedPreferences("native_interface", Context.MODE_PRIVATE)
    var messageScale by mutableFloatStateOf(prefs.getFloat("messageScale", 1f).coerceIn(0.85f, 1.3f))
        private set
    var paletteFamily by mutableStateOf(
        prefs.getString("paletteFamily", "claude").orEmpty().let { if (it in setOf("claude", "wisle", "slate")) it else "claude" },
    )
        private set
    var drawerViewMode by mutableStateOf(
        prefs.getString("drawerViewMode", "grouped").orEmpty().let { if (it == "flat") "flat" else "grouped" },
    )
        private set
    var drawerSortBy by mutableStateOf(
        prefs.getString("drawerSortBy", "manual").orEmpty().let { if (it == "recent") "recent" else "manual" },
    )
        private set
    var drawerShowArchived by mutableStateOf(prefs.getBoolean("drawerShowArchived", false))
        private set
    var showReasoning by mutableStateOf(prefs.getBoolean("showReasoning", true))
        private set
    var expandToolDetails by mutableStateOf(prefs.getBoolean("expandToolDetails", false))
        private set
    var sendWithEnter by mutableStateOf(prefs.getBoolean("sendWithEnter", false))
        private set
    var runningSendMode by mutableStateOf(prefs.getString("runningSendMode", "queue").orEmpty().let { if (it == "steer") it else "queue" })
        private set
    var composerBeam by mutableStateOf(prefs.getBoolean("composerBeam", true))
        private set
    var autoCollapseProcess by mutableStateOf(prefs.getBoolean("autoCollapseProcess", true))
        private set
    var compactMessages by mutableStateOf(prefs.getBoolean("compactMessages", false))
        private set

    fun updateMessageScale(value: Float) { messageScale = value.coerceIn(0.85f, 1.3f); prefs.edit().putFloat("messageScale", messageScale).apply() }
    fun updateProseScaleIndex(index: Int) { updateMessageScale(PROSE_SCALE_STEPS[index.coerceIn(PROSE_SCALE_STEPS.indices)]) }
    fun updatePaletteFamily(value: String) {
        val safe = if (value in setOf("claude", "wisle", "slate")) value else "claude"
        paletteFamily = safe
        prefs.edit().putString("paletteFamily", safe).apply()
    }
    fun updateDrawerViewMode(value: String) {
        val safe = if (value == "flat") "flat" else "grouped"
        drawerViewMode = safe
        prefs.edit().putString("drawerViewMode", safe).apply()
    }
    fun updateDrawerSortBy(value: String) {
        val safe = if (value == "recent") "recent" else "manual"
        drawerSortBy = safe
        prefs.edit().putString("drawerSortBy", safe).apply()
    }
    fun updateDrawerShowArchived(value: Boolean) { drawerShowArchived = value; prefs.edit().putBoolean("drawerShowArchived", value).apply() }
    fun updateShowReasoning(value: Boolean) { showReasoning = value; prefs.edit().putBoolean("showReasoning", value).apply() }
    fun updateExpandToolDetails(value: Boolean) { expandToolDetails = value; prefs.edit().putBoolean("expandToolDetails", value).apply() }
    fun updateSendWithEnter(value: Boolean) { sendWithEnter = value; prefs.edit().putBoolean("sendWithEnter", value).apply() }
    fun updateRunningSendMode(value: String) { require(value == "queue" || value == "steer"); runningSendMode = value; prefs.edit().putString("runningSendMode", value).apply() }
    fun updateComposerBeam(value: Boolean) { composerBeam = value; prefs.edit().putBoolean("composerBeam", value).apply() }
    fun updateAutoCollapseProcess(value: Boolean) { autoCollapseProcess = value; prefs.edit().putBoolean("autoCollapseProcess", value).apply() }
    fun updateCompactMessages(value: Boolean) { compactMessages = value; prefs.edit().putBoolean("compactMessages", value).apply() }
}

internal val LocalMobilePreferences = staticCompositionLocalOf<MobilePreferences?> { null }
