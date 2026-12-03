package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.remote.obj
import ai.deepseek.harness.mobile.ui.theme.dsh
import android.graphics.Typeface
import android.view.View
import android.view.ViewGroup
import android.widget.HorizontalScrollView
import android.widget.TextView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

@Composable
internal fun NativeWhaleUiCard(
    payload: NativeWhaleUiPayload,
    modifier: Modifier = Modifier,
    onSendAssistantMessage: ((String) -> Unit)? = null,
) {
    val colors = dsh()
    val clipboard = LocalClipboardManager.current
    val density = LocalDensity.current
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val lifecycleOwner = LocalLifecycleOwner.current
    val scale = LocalMobilePreferences.current?.messageScale ?: 1f
    val lineHeight = with(density) { (20 * scale).sp.toPx() }
    val instanceId = payload.instanceKey.ifBlank { "whale-ui-default" }
    val binding = LocalWhaleUiHostBinding.current
    val scopeKey = binding.scopeKey

    var showSource by rememberSaveable(scopeKey, instanceId) { mutableStateOf(false) }
    var viewerTitle by rememberSaveable(scopeKey, instanceId) { mutableStateOf("") }
    var viewerHeightDp by rememberSaveable(scopeKey, instanceId) { mutableIntStateOf(220) }
    var viewerReady by remember(scopeKey, instanceId) { mutableStateOf(false) }
    var viewerError by remember(scopeKey, instanceId) { mutableStateOf("") }

    val displayTitle = viewerTitle.ifBlank {
        payload.title.ifBlank {
            extractWhaleUiTitle(payload.program) ?: "交互卡片"
        }
    }

    val appearance = colors.whaleAppearance()
    val themeVars = remember(colors) { buildWhaleUiThemeVariables(colors) }

    val currentPayload by rememberUpdatedState(payload)
    val currentAppearance by rememberUpdatedState(appearance)
    val currentThemeVars by rememberUpdatedState(themeVars)
    val currentOnSend by rememberUpdatedState(onSendAssistantMessage)
    val currentOnNotify by rememberUpdatedState(binding.onNotify)
    val currentScopeKey by rememberUpdatedState(scopeKey)
    val effectiveShowSource = showSource || viewerError.isNotBlank()

    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = colors.bgLayer1,
        border = BorderStroke(1.dp, colors.borderL2),
    ) {
        Column(Modifier.fillMaxWidth()) {
            // Compact floating status & mode switcher bar with >=48dp touch targets
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .padding(start = 12.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (payload.streaming) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(12.dp),
                        color = colors.buttonInfoFill,
                        strokeWidth = 1.5.dp,
                    )
                } else {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .background(colors.buttonInfoFill, CircleShape),
                    )
                }
                Text(
                    text = displayTitle + if (payload.streaming) " · 生成中…" else "",
                    modifier = Modifier.weight(1f).padding(start = 4.dp),
                    color = colors.labelSecondary,
                    fontSize = (12 * scale).sp,
                    lineHeight = (16 * scale).sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (effectiveShowSource) {
                    Box(
                        modifier = Modifier
                            .widthIn(min = 48.dp)
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .semantics { contentDescription = "复制源码" }
                            .clickable(role = Role.Button) {
                                clipboard.setText(AnnotatedString(payload.program))
                                currentOnNotify("已复制源码")
                            }
                            .padding(horizontal = 4.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "复制",
                            color = colors.labelSecondary,
                            fontSize = 11.sp,
                            lineHeight = 14.sp,
                            maxLines = 1,
                        )
                    }
                }
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.bgModule),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    WhaleModePill(
                        label = "预览",
                        selected = !effectiveShowSource,
                        onClick = {
                            viewerError = ""
                            showSource = false
                        },
                    )
                    WhaleModePill(
                        label = "源码",
                        selected = effectiveShowSource,
                        onClick = { showSource = true },
                    )
                }
            }

            if (effectiveShowSource) {
                if (viewerError.isNotBlank()) {
                    Text(
                        text = viewerError,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        color = colors.warn,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                    )
                }
                val bgArgb = colors.bgBase.toArgb()
                val inkArgb = colors.labelPrimary.toArgb()
                AndroidView(
                    modifier = Modifier.fillMaxWidth(),
                    factory = { ctx ->
                        HorizontalScrollView(ctx).apply {
                            isFillViewport = true
                            isHorizontalScrollBarEnabled = true
                            installHorizontalDrawerGuard()
                            addView(
                                TextView(ctx).apply {
                                    typeface = Typeface.MONOSPACE
                                    setTextIsSelectable(true)
                                    setHorizontallyScrolling(true)
                                    val pad = (ctx.resources.displayMetrics.density * 12 + 0.5f).toInt()
                                    setPadding(pad, pad, pad, pad)
                                },
                                ViewGroup.LayoutParams(
                                    ViewGroup.LayoutParams.WRAP_CONTENT,
                                    ViewGroup.LayoutParams.WRAP_CONTENT,
                                ),
                            )
                        }
                    },
                    update = { scroll ->
                        val stateTag = WhaleSourceViewTag(payload.program, bgArgb, inkArgb, scale, lineHeight, isRtl)
                        if (scroll.tag == stateTag) return@AndroidView
                        scroll.layoutDirection = if (isRtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
                        scroll.setBackgroundColor(bgArgb)
                        val view = scroll.getChildAt(0) as TextView
                        view.layoutDirection = if (isRtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
                        view.textAlignment = View.TEXT_ALIGNMENT_VIEW_START
                        view.textSize = 13f * scale
                        view.setTextColor(inkArgb)
                        view.setLineSpacing((lineHeight - view.paint.fontSpacing).coerceAtLeast(0f), 1f)
                        if (view.text.toString() != payload.program) {
                            view.text = payload.program
                        }
                        scroll.tag = stateTag
                    },
                )
            } else {
                var bridgeRef by remember(scopeKey, instanceId) { mutableStateOf<WhaleUiBridgeController?>(null) }

                fun sendRenderMessage(ctrl: WhaleUiBridgeController?, force: Boolean = false) {
                    val c = ctrl ?: return
                    val themeHash = currentThemeVars.hashCode()
                    if (!force &&
                        c.lastRenderProgram == currentPayload.program &&
                        c.lastRenderLanguage == currentPayload.language &&
                        c.lastRenderStreaming == currentPayload.streaming &&
                        c.lastRenderAppearance == currentAppearance &&
                        c.lastThemeHash == themeHash
                    ) {
                        return
                    }
                    c.lastRenderProgram = currentPayload.program
                    c.lastRenderLanguage = currentPayload.language
                    c.lastRenderStreaming = currentPayload.streaming
                    c.lastRenderAppearance = currentAppearance
                    c.lastThemeHash = themeHash
                    val savedState = WhaleUiStateMemory.getFormState(currentScopeKey, instanceId) ?: obj()
                    c.postToViewer(
                        obj(
                            "channel" to "whale-ui",
                            "version" to 2,
                            "instanceId" to instanceId,
                            "type" to "render",
                            "program" to currentPayload.program,
                            "language" to currentPayload.language,
                            "streaming" to currentPayload.streaming,
                            "state" to savedState,
                            "theme" to obj(
                                "appearance" to currentAppearance,
                                "variables" to JsonObject(currentThemeVars.mapValues { JsonPrimitive(it.value) }),
                            ),
                            "locale" to if (java.util.Locale.getDefault().language == "en") "en" else "zh",
                            "density" to "coarse",
                            "panel" to false,
                        ),
                    )
                }

                LaunchedEffect(viewerReady, payload.program, payload.streaming, payload.language, appearance, themeVars) {
                    if (viewerReady) {
                        sendRenderMessage(bridgeRef)
                    }
                }

                DisposableEffect(scopeKey, instanceId, lifecycleOwner) {
                    val observer = LifecycleEventObserver { _, event ->
                        when (event) {
                            Lifecycle.Event.ON_PAUSE -> bridgeRef?.webView?.onPause()
                            Lifecycle.Event.ON_RESUME -> bridgeRef?.webView?.onResume()
                            else -> Unit
                        }
                    }
                    lifecycleOwner.lifecycle.addObserver(observer)
                    onDispose {
                        lifecycleOwner.lifecycle.removeObserver(observer)
                        viewerReady = false
                        val ctrl = bridgeRef
                        bridgeRef = null
                        if (ctrl != null) {
                            WhaleUiWebViewPool.release(scopeKey, instanceId, ctrl)
                        }
                    }
                }

                val targetHeight = viewerHeightDp.coerceIn(80, 1600).dp
                val callbacks = WhaleUiBridgeCallbacks(
                    onReady = { readyCtrl ->
                        viewerReady = true
                        sendRenderMessage(readyCtrl, force = false)
                    },
                    onHeight = { heightPx ->
                        if (heightPx > 0) {
                            viewerHeightDp = heightPx.coerceIn(80, 1600)
                        }
                    },
                    onTitle = { title ->
                        if (title.isNotBlank()) viewerTitle = title
                    },
                    onState = { stateJson ->
                        if (stateJson != null) {
                            WhaleUiStateMemory.putFormState(currentScopeKey, instanceId, stateJson)
                        }
                    },
                    onAssistantAction = { prompt ->
                        currentOnSend?.invoke(prompt)
                    },
                    onClipboardAction = { text ->
                        clipboard.setText(AnnotatedString(text))
                        currentOnNotify("已复制到剪贴板")
                    },
                    onNotify = { msg -> currentOnNotify(msg) },
                    onMissingAssets = { err ->
                        viewerError = err
                        showSource = true
                    },
                )
                AndroidView(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(targetHeight),
                    factory = { ctx ->
                        val ctrl = WhaleUiWebViewPool.acquireOrCreate(
                            context = ctx,
                            scopeKey = currentScopeKey,
                            instanceId = instanceId,
                            callbacks = callbacks,
                        )
                        bridgeRef = ctrl
                        if (ctrl.isReady) {
                            viewerReady = true
                        }
                        ctrl.webView
                    },
                    update = { wv ->
                        bridgeRef?.callbacks = callbacks
                        val targetZoom = (100 * scale).toInt().coerceIn(50, 250)
                        if (wv.settings.textZoom != targetZoom) {
                            wv.settings.textZoom = targetZoom
                        }
                        val targetDir = if (isRtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
                        if (wv.layoutDirection != targetDir) {
                            wv.layoutDirection = targetDir
                        }
                    },
                )
            }
        }
    }
}

private data class WhaleSourceViewTag(
    val program: String,
    val bgArgb: Int,
    val inkArgb: Int,
    val scale: Float,
    val lineHeight: Float,
    val isRtl: Boolean,
)

@Composable
private fun WhaleModePill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val colors = dsh()
    Box(
        modifier = Modifier
            .widthIn(min = 48.dp)
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(10.dp))
                .background(if (selected) colors.navActive else Color.Transparent)
                .padding(horizontal = 8.dp, vertical = 4.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = label,
                color = if (selected) colors.labelPrimary else colors.labelTertiary,
                fontSize = 11.sp,
                lineHeight = 14.sp,
                maxLines = 1,
            )
        }
    }
}
