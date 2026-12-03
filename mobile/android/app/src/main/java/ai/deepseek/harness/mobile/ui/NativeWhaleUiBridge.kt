package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.remote.*
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color as AndroidColor
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.HorizontalScrollView
import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

internal data class WhaleUiHostBinding(
    val scopeKey: String = "",
    val onNotify: (String) -> Unit = {},
)

internal val LocalWhaleUiHostBinding = staticCompositionLocalOf { WhaleUiHostBinding() }

internal class WhaleUiBridgeCallbacks(
    val onReady: (WhaleUiBridgeController) -> Unit = {},
    val onHeight: (Int) -> Unit = {},
    val onTitle: (String) -> Unit = {},
    val onState: (JsonObject?) -> Unit = {},
    val onAssistantAction: (String) -> Unit = {},
    val onClipboardAction: (String) -> Unit = {},
    val onNotify: (String) -> Unit = {},
    val onMissingAssets: (String) -> Unit = {},
)

internal class WhaleUiBridgeController(
    val webView: WebView,
    var callbacks: WhaleUiBridgeCallbacks = WhaleUiBridgeCallbacks(),
) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val destroyed = AtomicBoolean(false)
    var isReady: Boolean = false
    var missingAssetsError: String = ""
    var lastRenderProgram: String? = null
    var lastRenderLanguage: String = ""
    var lastRenderStreaming: Boolean? = null
    var lastRenderAppearance: String = ""
    var lastThemeHash: Int = 0

    fun postToViewer(message: JsonObject) {
        if (destroyed.get()) return
        val encoded = Json.encodeToString(JsonObject.serializer(), message)
        val jsLiteral = Json.encodeToString(encoded)
        webView.evaluateJavascript("window.__dshReceiveFromHost && window.__dshReceiveFromHost($jsLiteral);", null)
    }

    fun destroy() {
        if (!destroyed.compareAndSet(false, true)) return
        callbacks = WhaleUiBridgeCallbacks()
        scope.cancel()
        runCatching {
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.stopLoading()
            webView.removeJavascriptInterface("AndroidWhaleUiHost")
            webView.destroy()
        }
    }
}

internal object WhaleUiWebViewPool {
    private const val MAX_POOLED = 4
    private val idlePool = LinkedHashMap<String, WhaleUiBridgeController>(MAX_POOLED + 1, 0.75f, true)

    private fun keyOf(scopeKey: String, instanceId: String): String =
        "${scopeKey.ifBlank { "default" }}::$instanceId"

    fun acquireOrCreate(
        context: Context,
        scopeKey: String,
        instanceId: String,
        callbacks: WhaleUiBridgeCallbacks,
    ): WhaleUiBridgeController {
        val key = keyOf(scopeKey, instanceId)
        val existing = idlePool.remove(key)
        if (existing != null && !existing.destroyed.get()) {
            existing.callbacks = callbacks
            (existing.webView.parent as? ViewGroup)?.removeView(existing.webView)
            runCatching { existing.webView.onResume() }
            if (existing.missingAssetsError.isNotBlank()) {
                callbacks.onMissingAssets(existing.missingAssetsError)
            } else if (existing.isReady) {
                callbacks.onReady(existing)
            }
            return existing
        }
        return createSandboxedWhaleUiWebView(
            context = context,
            instanceId = instanceId,
            callbacks = callbacks,
        )
    }

    fun release(scopeKey: String, instanceId: String, controller: WhaleUiBridgeController) {
        if (controller.destroyed.get()) return
        val key = keyOf(scopeKey, instanceId)
        controller.callbacks = WhaleUiBridgeCallbacks()
        (controller.webView.parent as? ViewGroup)?.removeView(controller.webView)
        runCatching { controller.webView.onPause() }
        idlePool.remove(key)?.takeIf { it !== controller }?.destroy()
        idlePool[key] = controller
        while (idlePool.size > MAX_POOLED) {
            val eldestKey = idlePool.entries.firstOrNull()?.key ?: break
            idlePool.remove(eldestKey)?.destroy()
        }
    }

    fun evictScope(scopePrefix: String) {
        if (scopePrefix.isBlank()) return
        val it = idlePool.entries.iterator()
        while (it.hasNext()) {
            val entry = it.next()
            if (entry.key.startsWith(scopePrefix)) {
                it.remove()
                entry.value.destroy()
            }
        }
    }

    fun trimMemory() {
        val entries = idlePool.values.toList()
        idlePool.clear()
        entries.forEach { it.destroy() }
    }
}

@SuppressLint("ClickableViewAccessibility")
internal fun View.installHorizontalDrawerGuard() {
    val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
    var downX = 0f
    var downY = 0f
    var lockingHorizontal = false
    setOnTouchListener { v, event ->
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x
                downY = event.y
                lockingHorizontal = false
                v.parent?.requestDisallowInterceptTouchEvent(false)
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = abs(event.x - downX)
                val dy = abs(event.y - downY)
                if (!lockingHorizontal) {
                    if (dx > touchSlop && dx > dy * 1.15f) {
                        lockingHorizontal = true
                        v.parent?.requestDisallowInterceptTouchEvent(true)
                    } else if (dy > touchSlop && dy > dx) {
                        v.parent?.requestDisallowInterceptTouchEvent(false)
                    }
                } else {
                    v.parent?.requestDisallowInterceptTouchEvent(true)
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                lockingHorizontal = false
                v.parent?.requestDisallowInterceptTouchEvent(false)
            }
        }
        false
    }
}

@SuppressLint("SetJavaScriptEnabled")
internal fun createSandboxedWhaleUiWebView(
    context: Context,
    instanceId: String,
    callbacks: WhaleUiBridgeCallbacks,
): WhaleUiBridgeController {
    val webView = WebView(context)
    val controller = WhaleUiBridgeController(webView, callbacks)

    webView.setBackgroundColor(AndroidColor.TRANSPARENT)
    webView.isVerticalScrollBarEnabled = false
    webView.isHorizontalScrollBarEnabled = true
    webView.installHorizontalDrawerGuard()

    webView.settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = false
        allowFileAccess = false
        allowContentAccess = false
        @Suppress("DEPRECATION")
        allowFileAccessFromFileURLs = false
        @Suppress("DEPRECATION")
        allowUniversalAccessFromFileURLs = false
        setSupportMultipleWindows(false)
        javaScriptCanOpenWindowsAutomatically = false
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        cacheMode = WebSettings.LOAD_NO_CACHE
    }

    val bridge = object {
        @JavascriptInterface
        fun onViewerMessage(rawJson: String) {
            if (controller.destroyed.get()) return
            val parsed = runCatching { Json.parseToJsonElement(rawJson).objectValue() }.getOrNull() ?: return
            if (parsed.string("channel") != "whale-ui") return
            val type = parsed.string("type")
            controller.scope.launch {
                if (controller.destroyed.get()) return@launch
                val activeCallbacks = controller.callbacks
                when (type) {
                    "ready" -> {
                        controller.isReady = true
                        activeCallbacks.onReady(controller)
                    }
                    "height" -> {
                        val heightVal = (parsed["height"] ?: parsed["value"])
                            ?.jsonPrimitive?.doubleOrNull?.toInt() ?: return@launch
                        activeCallbacks.onHeight(heightVal)
                    }
                    "title" -> {
                        val titleVal = parsed.string("title").ifBlank { parsed.string("value") }
                        activeCallbacks.onTitle(titleVal)
                    }
                    "state" -> {
                        val stateObj = (parsed["state"] ?: parsed["value"]) as? JsonObject
                        activeCallbacks.onState(stateObj)
                    }
                    "bundle" -> {
                        val requestId = parsed.string("requestId")
                        val rawName = parsed.string("name").ifBlank { parsed.string("bundle") }
                        val bundleFile = when (rawName) {
                            "charts" -> "echarts-core.js"
                            "mermaid" -> "mermaid.js"
                            "maplibre" -> "maplibre.js"
                            else -> rawName
                        }
                        if (bundleFile !in ALLOWED_WHALE_BUNDLES) {
                            controller.postToViewer(
                                obj(
                                    "channel" to "whale-ui",
                                    "version" to 2,
                                    "instanceId" to instanceId,
                                    "type" to "bundle-response",
                                    "requestId" to requestId,
                                    "name" to rawName,
                                    "error" to "Unsupported bundle: $rawName",
                                ),
                            )
                            return@launch
                        }
                        val loaded = withContext(Dispatchers.IO) {
                            runCatching {
                                WhaleUiStateMemory.cachedBundleBase64(context, bundleFile)
                            }
                        }
                        if (controller.destroyed.get()) return@launch
                        loaded.onSuccess { b64 ->
                            controller.postToViewer(
                                obj(
                                    "channel" to "whale-ui",
                                    "version" to 2,
                                    "instanceId" to instanceId,
                                    "type" to "bundle-response",
                                    "requestId" to requestId,
                                    "name" to rawName,
                                    "base64" to b64,
                                ),
                            )
                        }.onFailure { err ->
                            controller.postToViewer(
                                obj(
                                    "channel" to "whale-ui",
                                    "version" to 2,
                                    "instanceId" to instanceId,
                                    "type" to "bundle-response",
                                    "requestId" to requestId,
                                    "name" to rawName,
                                    "error" to (err.message ?: "Failed to load bundle $rawName"),
                                ),
                            )
                        }
                    }
                    "resource" -> {
                        val requestId = parsed.string("requestId")
                        val resPath = parsed.string("path")
                        val resQuery = parsed["query"] as? JsonObject
                        val (status, body) = withContext(Dispatchers.IO) {
                            resolveWhaleUiResource(resPath, resQuery)
                        }
                        if (controller.destroyed.get()) return@launch
                        controller.postToViewer(
                            obj(
                                "channel" to "whale-ui",
                                "version" to 2,
                                "instanceId" to instanceId,
                                "type" to "resource-response",
                                "requestId" to requestId,
                                "status" to status,
                                "body" to body,
                            ),
                        )
                    }
                    "action" -> {
                        val requestId = parsed.string("requestId")
                        val nested = parsed["action"] as? JsonObject
                        val actionKind = if (nested != null) nested.string("kind") else parsed.string("action")
                        val sourceObj = nested ?: parsed
                        when (actionKind) {
                            "assistant" -> {
                                val prompt = formatWhaleUiAssistantPrompt(
                                    message = sourceObj.string("message"),
                                    formState = sourceObj["formState"],
                                    context = sourceObj["context"],
                                )
                                if (prompt.isNotBlank()) activeCallbacks.onAssistantAction(prompt)
                            }
                            "clipboard" -> {
                                val text = sourceObj.string("text")
                                if (text.isNotEmpty()) activeCallbacks.onClipboardAction(text)
                            }
                            "open-url" -> {
                                openExternalWhaleUiUrl(context, sourceObj.string("url"), activeCallbacks.onNotify)
                            }
                            "download" -> {
                                shareWhaleUiDownload(
                                    context = context,
                                    filename = sourceObj.string("filename").ifBlank { "whale-ui-export.txt" },
                                    mimeType = sourceObj.string("mime").ifBlank { sourceObj.string("mimeType").ifBlank { "text/plain" } },
                                    content = sourceObj.string("content"),
                                    encoding = sourceObj.string("encoding"),
                                    onNotify = activeCallbacks.onNotify,
                                )
                            }
                        }
                        if (requestId.isNotBlank()) {
                            controller.postToViewer(
                                obj(
                                    "channel" to "whale-ui",
                                    "version" to 2,
                                    "instanceId" to instanceId,
                                    "type" to "action-response",
                                    "requestId" to requestId,
                                    "result" to obj("ok" to true),
                                ),
                            )
                        }
                    }
                }
            }
        }
    }

    webView.addJavascriptInterface(bridge, "AndroidWhaleUiHost")

    webView.webViewClient = object : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView?,
            request: WebResourceRequest?,
        ): WebResourceResponse? {
            val url = request?.url ?: return null
            val scheme = url.scheme?.lowercase() ?: ""
            val host = url.host?.lowercase() ?: ""
            if (scheme != "https" || host != "whale-ui.local") {
                return null
            }
            val rawPath = url.path?.trimStart('/').orEmpty().ifBlank { "viewer.html" }
            if (rawPath.contains("..")) return blockedResponse()
            if (rawPath == "favicon.ico" || rawPath.startsWith("apple-touch-icon")) {
                return noContentResponse()
            }
            return try {
                if (rawPath == "viewer.html") {
                    val rawHtml = WhaleUiStateMemory.cachedViewerHtml(context)
                    val injected = injectWhaleUiBootstrap(rawHtml, instanceId)
                    WebResourceResponse(
                        "text/html",
                        "utf-8",
                        ByteArrayInputStream(injected.toByteArray(Charsets.UTF_8)),
                    )
                } else {
                    val assetPath = "whale-ui/$rawPath"
                    val bytes = WhaleUiStateMemory.cachedAssetBytes(context, assetPath)
                    val mime = when {
                        rawPath.endsWith(".js") -> "application/javascript"
                        rawPath.endsWith(".css") -> "text/css"
                        rawPath.endsWith(".json") -> "application/json"
                        rawPath.endsWith(".svg") -> "image/svg+xml"
                        rawPath.endsWith(".png") -> "image/png"
                        rawPath.endsWith(".woff2") -> "font/woff2"
                        rawPath.endsWith(".ttf") -> "font/ttf"
                        else -> "application/octet-stream"
                    }
                    WebResourceResponse(mime, "utf-8", ByteArrayInputStream(bytes))
                }
            } catch (_: Exception) {
                if (isCriticalWhaleAsset(rawPath)) {
                    controller.scope.launch {
                        if (!controller.destroyed.get()) {
                            val err = "未找到 Whale UI 本地组件资源，已切换至源码视图"
                            controller.missingAssetsError = err
                            controller.callbacks.onMissingAssets(err)
                        }
                    }
                    blockedResponse()
                } else {
                    noContentResponse()
                }
            }
        }

        override fun shouldOverrideUrlLoading(
            view: WebView?,
            request: WebResourceRequest?,
        ): Boolean {
            val url = request?.url?.toString().orEmpty()
            if (url.isNotBlank() && !url.startsWith("https://whale-ui.local")) {
                openExternalWhaleUiUrl(context, url, controller.callbacks.onNotify)
            }
            return true
        }
    }

    webView.loadUrl("https://whale-ui.local/viewer.html")
    return controller
}

private fun isCriticalWhaleAsset(rawPath: String): Boolean {
    if (rawPath == "viewer.html") return true
    if (!rawPath.startsWith("assets/") || !rawPath.endsWith(".js")) return false
    val assetName = rawPath.removePrefix("assets/")
    return '/' !in assetName && assetName.isNotBlank()
}

private fun noContentResponse(): WebResourceResponse =
    WebResourceResponse(
        "text/plain",
        "utf-8",
        204,
        "No Content",
        mapOf("Cache-Control" to "no-store"),
        ByteArrayInputStream(ByteArray(0)),
    )

private fun blockedResponse(): WebResourceResponse =
    WebResourceResponse(
        "text/plain",
        "utf-8",
        403,
        "Forbidden",
        mapOf("Cache-Control" to "no-store"),
        ByteArrayInputStream(ByteArray(0)),
    )
