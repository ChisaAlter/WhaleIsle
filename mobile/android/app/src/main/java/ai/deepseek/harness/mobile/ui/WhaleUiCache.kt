package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.ui.theme.DshPalette
import android.content.ComponentCallbacks2
import android.content.Context
import android.util.Base64
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

internal data class NativeWhaleUiPayload(
    val instanceKey: String,
    val language: String = "whale-ui",
    val program: String,
    val title: String = "",
    val streaming: Boolean = false,
)

internal class BoundedLruCache<K, V>(private val maxEntries: Int) {
    private val map = object : LinkedHashMap<K, V>(maxEntries + 1, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<K, V>): Boolean = size > maxEntries
    }

    @Synchronized
    operator fun get(key: K): V? = map[key]

    @Synchronized
    operator fun set(key: K, value: V) {
        map[key] = value
    }

    @Synchronized
    fun removeIf(predicate: (K) -> Boolean) {
        val it = map.keys.iterator()
        while (it.hasNext()) {
            if (predicate(it.next())) it.remove()
        }
    }

    @Synchronized
    fun size(): Int = map.size

    @Synchronized
    fun trimToSize(maxKeep: Int) {
        val target = maxKeep.coerceAtLeast(0)
        val excess = map.size - target
        if (excess <= 0) return
        val it = map.keys.iterator()
        var removed = 0
        while (it.hasNext() && removed < excess) {
            it.next()
            it.remove()
            removed++
        }
    }

    @Synchronized
    fun clear() {
        map.clear()
    }
}

internal object WhaleUiStateMemory {
    private const val MAX_FORM_STATES = 64
    private const val MAX_RESOURCES = 32
    private const val MAX_ASSET_BYTES_ENTRIES = 12
    private const val MAX_BUNDLE_B64_ENTRIES = 8

    private val formStates = BoundedLruCache<String, JsonObject>(MAX_FORM_STATES)
    internal val resourceCache = BoundedLruCache<String, Pair<Int, JsonObject>>(MAX_RESOURCES)
    internal val viewerHtmlCache = BoundedLruCache<String, String>(2)
    internal val bundleBase64Cache = BoundedLruCache<String, String>(MAX_BUNDLE_B64_ENTRIES)
    internal val assetBytesCache = BoundedLruCache<String, ByteArray>(MAX_ASSET_BYTES_ENTRIES)

    fun formKey(scopeKey: String, instanceId: String): String =
        if (scopeKey.isBlank()) instanceId else "$scopeKey/$instanceId"

    fun getFormState(scopeKey: String, instanceId: String): JsonObject? =
        formStates[formKey(scopeKey, instanceId)]

    fun putFormState(scopeKey: String, instanceId: String, state: JsonObject) {
        formStates[formKey(scopeKey, instanceId)] = state
    }

    fun clearForServer(serverId: String) {
        if (serverId.isBlank()) return
        val prefix = "$serverId/"
        formStates.removeIf { it.startsWith(prefix) }
    }

    fun clearForScopePrefix(prefix: String) {
        if (prefix.isBlank()) return
        formStates.removeIf { it.startsWith(prefix) }
    }

    fun cachedViewerHtml(context: Context): String {
        viewerHtmlCache["whale-ui/viewer.html"]?.let { return it }
        val rawHtml = context.assets.open("whale-ui/viewer.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
        viewerHtmlCache["whale-ui/viewer.html"] = rawHtml
        return rawHtml
    }

    fun cachedBundleBase64(context: Context, bundleFile: String): String {
        val assetPath = "whale-ui/assets/$bundleFile"
        bundleBase64Cache[assetPath]?.let { return it }
        val bytes = cachedAssetBytes(context, assetPath)
        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        bundleBase64Cache[assetPath] = b64
        return b64
    }

    fun cachedAssetBytes(context: Context, assetPath: String): ByteArray {
        assetBytesCache[assetPath]?.let { return it }
        val bytes = context.assets.open(assetPath).use { it.readBytes() }
        assetBytesCache[assetPath] = bytes
        return bytes
    }

    @Suppress("DEPRECATION")
    fun trimMemory(level: Int = ComponentCallbacks2.TRIM_MEMORY_MODERATE) {
        when {
            level >= ComponentCallbacks2.TRIM_MEMORY_COMPLETE -> {
                viewerHtmlCache.clear()
                bundleBase64Cache.clear()
                assetBytesCache.clear()
                resourceCache.clear()
                formStates.trimToSize(16)
            }
            level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE ||
                level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL -> {
                viewerHtmlCache.clear()
                bundleBase64Cache.clear()
                assetBytesCache.clear()
                resourceCache.clear()
            }
            level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN ||
                level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW -> {
                bundleBase64Cache.trimToSize(2)
                assetBytesCache.trimToSize(4)
                resourceCache.trimToSize(8)
            }
            else -> {
                bundleBase64Cache.trimToSize(4)
                assetBytesCache.trimToSize(6)
            }
        }
    }
}

private val WHALE_UI_TITLE_REGEX = Regex("""Title\(\s*"([^"]+)"""")
internal val ALLOWED_WHALE_BUNDLES = setOf(
    "mermaid.js",
    "three.js",
    "echarts-core.js",
    "echarts-full.js",
    "icons.js",
    "maplibre.js",
    "standalone-runtime.js",
)

internal fun extractWhaleUiTitle(program: String): String? =
    WHALE_UI_TITLE_REGEX.find(program)?.groupValues?.getOrNull(1)?.takeIf { it.isNotBlank() }

internal fun formatWhaleUiAssistantPrompt(
    message: String,
    formState: JsonElement? = null,
    context: JsonElement? = null,
): String {
    fun renderValue(value: JsonElement?): String? {
        if (value == null || value is JsonNull) return null
        if (value is JsonPrimitive && value.isString) return value.content.takeIf { it.isNotBlank() }
        return value.toString().takeIf { it.isNotBlank() && it != "{}" && it != "null" }
    }
    return listOfNotNull(
        message.trim().takeIf { it.isNotEmpty() },
        renderValue(formState)?.let { "Whale UI form state:\n$it" },
        renderValue(context)?.let { "Whale UI context:\n$it" },
    ).joinToString("\n\n")
}

private fun Color.toCssColor(): String {
    val argb = toArgb()
    val a = (argb ushr 24) and 0xFF
    val r = (argb ushr 16) and 0xFF
    val g = (argb ushr 8) and 0xFF
    val b = argb and 0xFF
    return if (a == 255) {
        String.format("#%02x%02x%02x", r, g, b)
    } else {
        String.format(java.util.Locale.US, "rgba(%d, %d, %d, %.3f)", r, g, b, a / 255f)
    }
}

internal fun buildWhaleUiThemeVariables(colors: DshPalette): Map<String, String> {
    val bgBase = colors.bgBase.toCssColor()
    val bgLayer1 = colors.bgLayer1.toCssColor()
    val bgLayer2 = colors.bgLayer2.toCssColor()
    val bgModule = colors.bgModule.toCssColor()
    val borderL1 = colors.borderL1.toCssColor()
    val borderL2 = colors.borderL2.toCssColor()
    val labelPrimary = colors.labelPrimary.toCssColor()
    val labelSecondary = colors.labelSecondary.toCssColor()
    val labelTertiary = colors.labelTertiary.toCssColor()
    val labelPrimaryFg = colors.labelPrimaryForeground.toCssColor()
    val buttonPrimaryFill = colors.buttonPrimaryFill.toCssColor()
    val buttonPrimaryHover = colors.buttonPrimaryHover.toCssColor()
    val buttonInfoFill = colors.buttonInfoFill.toCssColor()
    val interactiveHover = colors.interactiveHover.toCssColor()
    val interactiveActive = colors.interactiveActive.toCssColor()
    val success = colors.success.toCssColor()
    val warn = colors.warn.toCssColor()
    val error = colors.error.toCssColor()
    return mapOf(
        "--bg" to bgBase,
        "--background" to bgBase,
        "--surface" to bgLayer1,
        "--text" to labelPrimary,
        "--text-secondary" to labelSecondary,
        "--border" to borderL2,
        "--accent" to buttonInfoFill,
        "--dsh-bg-base" to bgBase,
        "--dsh-bg-layer-1" to bgLayer1,
        "--dsh-bg-layer-2" to bgLayer2,
        "--dsh-bg-module" to bgModule,
        "--dsh-border-l1" to borderL1,
        "--dsh-border-l2" to borderL2,
        "--dsh-label-primary" to labelPrimary,
        "--dsh-label-secondary" to labelSecondary,
        "--dsh-label-tertiary" to labelTertiary,
        "--dsh-button-info" to buttonInfoFill,
        "--dsw-alias-bg-base" to bgBase,
        "--dsw-alias-bg-layer-1" to bgLayer1,
        "--dsw-alias-interactive-bg-hover" to interactiveHover,
        "--dsw-alias-interactive-bg-active" to interactiveActive,
        "--dsw-alias-border-l2" to borderL2,
        "--dsw-alias-label-primary" to labelPrimary,
        "--dsw-alias-label-secondary" to labelSecondary,
        "--dsw-alias-label-tertiary" to labelTertiary,
        "--dsw-alias-label-primary-foreground" to labelPrimaryFg,
        "--dsw-alias-state-business-primary" to buttonInfoFill,
        "--dsw-alias-brand-primary" to buttonInfoFill,
        "--dsw-alias-button-primary-fill" to buttonPrimaryFill,
        "--dsw-alias-button-primary-hover" to buttonPrimaryHover,
        "--dsw-alias-state-success-primary" to success,
        "--dsw-alias-state-warn-primary" to warn,
        "--dsw-alias-state-error-primary" to error,
    )
}

internal fun DshPalette.whaleAppearance(): String =
    if (bgBase.luminance() < 0.5f) "dark" else "light"

internal fun injectWhaleUiBootstrap(html: String, instanceId: String): String {
    val safeInstanceId = Json.encodeToString(instanceId)
    val bootstrap = """
        <script>
        (function() {
          const instanceId = $safeInstanceId;
          window.name = "whale-ui:" + instanceId;
          const hostParent = {
            postMessage: function(data) {
              try {
                if (data && data.channel === "whale-ui" && typeof AndroidWhaleUiHost !== "undefined") {
                  AndroidWhaleUiHost.onViewerMessage(JSON.stringify(data));
                }
              } catch (_) {}
            }
          };
          try {
            Object.defineProperty(window, "parent", { value: hostParent, configurable: true });
          } catch (_) {}
          window.__dshReceiveFromHost = function(rawJson) {
            try {
              const data = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
              const ev = new MessageEvent("message", { data: data, origin: "https://whale-ui.local" });
              Object.defineProperty(ev, "source", { value: hostParent });
              window.dispatchEvent(ev);
            } catch (_) {}
          };
        })();
        </script>
    """.trimIndent()
    val faviconTag = """<link rel="icon" href="data:,">"""
    val withFavicon = if (html.contains("""rel="icon"""", ignoreCase = true) || html.contains("""rel='icon'""", ignoreCase = true)) {
        html
    } else {
        val headCloseIdx = html.indexOf("</head>", ignoreCase = true)
        val headOpenIdx = html.indexOf("<head>", ignoreCase = true)
        when {
            headCloseIdx >= 0 -> html.substring(0, headCloseIdx) + faviconTag + html.substring(headCloseIdx)
            headOpenIdx >= 0 -> html.substring(0, headOpenIdx + 6) + faviconTag + html.substring(headOpenIdx + 6)
            else -> "$faviconTag\n$html"
        }
    }
    val scriptIdx = withFavicon.indexOf("<script")
    return if (scriptIdx >= 0) {
        withFavicon.substring(0, scriptIdx) + bootstrap + "\n" + withFavicon.substring(scriptIdx)
    } else {
        bootstrap + "\n" + withFavicon
    }
}

private val whaleUiResourceHttp = OkHttpClient.Builder()
    .connectTimeout(10, TimeUnit.SECONDS)
    .readTimeout(15, TimeUnit.SECONDS)
    .build()
private val whaleUiWikiPhotoReject = Regex("""\.(?:svg)(?:\?|$)|(?:flag|logo|coat_of_arms|locator_map)""", RegexOption.IGNORE_CASE)
private val whaleUiSearchPhotoReject = Regex("""\.(?:svg)(?:\?|$)|(?:flag|logo|coat_of_arms|locator_map|signature)""", RegexOption.IGNORE_CASE)

internal fun whaleUiHttpGetJson(url: String, client: OkHttpClient = whaleUiResourceHttp): JsonObject =
    client.newCall(Request.Builder().url(url).build()).execute().use { response ->
        if (!response.isSuccessful) throw java.io.IOException("Resource service returned HTTP ${response.code}")
        val text = response.body?.string().orEmpty()
        Json.parseToJsonElement(text) as? JsonObject
            ?: throw java.io.IOException("Resource service returned a non-object JSON response")
    }

private fun safeWhaleUiImageUrl(value: String): String {
    val raw = value.trim().let { if (it.startsWith("//")) "https:$it" else it }
    val url = raw.toHttpUrlOrNull() ?: return ""
    return if (url.scheme == "https") url.toString() else ""
}

internal fun resolveWhaleUiResource(
    path: String,
    query: JsonObject?,
    getJson: (String) -> JsonObject = { url -> whaleUiHttpGetJson(url) },
): Pair<Int, JsonObject> {
    val key = "$path ${query?.toString().orEmpty()}"
    WhaleUiStateMemory.resourceCache[key]?.let { return it }
    fun err(status: Int, message: String): Pair<Int, JsonObject> =
        status to obj("error" to obj("message" to message))
    val result = try {
        when (path) {
            "/api/wiki" -> {
                val title = query.objectValue().string("title").trim()
                if (title.isEmpty() || title.length > 200) {
                    return err(400, "title must contain 1 to 200 characters.")
                }
                val article = URLEncoder.encode(title.replace(' ', '_'), "UTF-8")
                val summary = getJson("https://en.wikipedia.org/api/rest_v1/page/summary/$article")
                val media = getJson("https://en.wikipedia.org/api/rest_v1/page/media-list/$article")
                val photos = mutableListOf<String>()
                fun addPhoto(candidate: String?) {
                    val url = candidate?.let(::safeWhaleUiImageUrl).orEmpty()
                    if (url.isNotEmpty() && url !in photos && !whaleUiWikiPhotoReject.containsMatchIn(url)) {
                        photos += url
                    }
                }
                addPhoto(summary["thumbnail"].objectValue()["source"].text())
                for (item in media["items"].arrayValue()) {
                    if (item.objectValue()["type"].text() == "image") {
                        addPhoto(item.objectValue()["srcset"].arrayValue().firstOrNull().objectValue()["src"].text())
                    }
                    if (photos.size >= 3) break
                }
                val lat = summary["coordinates"].objectValue()["lat"]?.jsonPrimitive?.doubleOrNull
                val lng = summary["coordinates"].objectValue()["lon"]?.jsonPrimitive?.doubleOrNull
                200 to buildJsonObject {
                    if (lat != null && lng != null) {
                        put("lat", JsonPrimitive(lat))
                        put("lng", JsonPrimitive(lng))
                    }
                    put("photos", JsonArray(photos.take(3).map(::JsonPrimitive)))
                }
            }
            "/api/image-search" -> {
                val term = query.objectValue().string("q").trim().replace(Regex("""\s+"""), " ")
                if (term.length < 2 || term.length > 200) {
                    return err(400, "q must contain 2 to 200 characters.")
                }
                val url = "https://en.wikipedia.org/w/api.php".toHttpUrlOrNull()!!.newBuilder()
                    .addQueryParameter("action", "query")
                    .addQueryParameter("format", "json")
                    .addQueryParameter("formatversion", "2")
                    .addQueryParameter("origin", "*")
                    .addQueryParameter("generator", "search")
                    .addQueryParameter("gsrsearch", term)
                    .addQueryParameter("gsrlimit", "6")
                    .addQueryParameter("prop", "pageimages")
                    .addQueryParameter("piprop", "thumbnail")
                    .addQueryParameter("pithumbsize", "960")
                    .build()
                val data = getJson(url.toString())
                val photos = mutableListOf<String>()
                for (page in data["query"].objectValue()["pages"].arrayValue()) {
                    val src = safeWhaleUiImageUrl(page.objectValue()["thumbnail"].objectValue()["source"].text())
                    if (src.isNotEmpty() && src !in photos && !whaleUiSearchPhotoReject.containsMatchIn(src)) {
                        photos += src
                    }
                }
                200 to obj("images" to JsonArray(photos.take(4).map(::JsonPrimitive)))
            }
            "/api/street-route" -> {
                val source = query.objectValue().string("coords")
                val points = source.split(';').map { pair -> pair.split(',').map { it.trim() } }
                val valid = points.size in 2..25 && points.all { pair ->
                    pair.size == 2 && pair.all { it.toDoubleOrNull()?.isFinite() == true }
                }
                if (!valid) return err(400, "Invalid coordinates.")
                val coordinates = points.joinToString(";") { it.joinToString(",") }
                val data = getJson(
                    "https://router.project-osrm.org/route/v1/driving/$coordinates?overview=full&geometries=geojson&steps=false",
                )
                val route = data["routes"].arrayValue().firstOrNull()
                    .objectValue()["geometry"].objectValue()["coordinates"].arrayValue()
                if (route.size < 2) return err(502, "No street route was returned.")
                val coords = route.mapNotNull { node ->
                    node.arrayValue().takeIf { it.size >= 2 }?.let { JsonArray(listOf(it[1], it[0])) }
                }
                200 to obj("points" to JsonArray(coords))
            }
            else -> 404 to obj("error" to obj("message" to "Unknown resource path."))
        }
    } catch (error: Exception) {
        502 to obj("error" to obj("message" to (error.message ?: "Resource unavailable.")))
    }
    if (result.first == 200) WhaleUiStateMemory.resourceCache[key] = result
    return result
}
