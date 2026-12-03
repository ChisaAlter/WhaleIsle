package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import android.graphics.drawable.ColorDrawable
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat

/** In-process attachment gallery; no remote origin or executable content enters the viewer. */
@Composable
internal fun NativeImageLightbox(images: List<NativeImage>, initial: Int, close: () -> Unit) {
    if (images.isEmpty()) return
    val colors = dsh()
    var index by remember(images, initial) { mutableIntStateOf(initial.coerceIn(images.indices)) }
    var scale by remember(index) { mutableFloatStateOf(1f) }
    var offset by remember(index) { mutableStateOf(Offset.Zero) }
    val image = images[index]
    var bitmap by remember(image.data) { mutableStateOf<ImageBitmap?>(null) }
    var failed by remember(image.data) { mutableStateOf(false) }

    LaunchedEffect(image.data) {
        failed = false
        bitmap = NativeImageCache.loadDecoded(image, maxEdge = 2048)
        if (bitmap == null && image.data.isNotEmpty()) failed = true
    }

    val transform = rememberTransformableState { zoom, pan, _ ->
        scale = (scale * zoom).coerceIn(1f, 6f)
        offset = if (scale <= 1f) Offset.Zero else (offset + pan).let {
            Offset(it.x.coerceIn(-3000f, 3000f), it.y.coerceIn(-3000f, 3000f))
        }
    }

    Dialog(close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = true)) {
        val dialogWindow = (LocalView.current.parent as? DialogWindowProvider)?.window
        val backdropArgb = colors.lightboxBackdrop.toArgb()
        SideEffect {
            dialogWindow?.let { window ->
                WindowCompat.setDecorFitsSystemWindows(window, true)
                window.setBackgroundDrawable(ColorDrawable(backdropArgb))
                @Suppress("DEPRECATION")
                window.statusBarColor = backdropArgb
                @Suppress("DEPRECATION")
                window.navigationBarColor = backdropArgb
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    isAppearanceLightStatusBars = false
                    isAppearanceLightNavigationBars = false
                }
            }
        }
        Column(
            Modifier
                .fillMaxSize()
                .background(colors.lightboxBackdrop)
                .systemBarsPadding()
                .displayCutoutPadding(),
        ) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "图片 ${index + 1} / ${images.size}",
                    Modifier.weight(1f).padding(start = 12.dp),
                    color = colors.lightboxInk,
                    fontSize = 16.sp,
                )
                Box(
                    Modifier
                        .size(48.dp)
                        .semantics { contentDescription = "关闭图片" }
                        .dshClickable(onClick = close),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        Modifier
                            .size(34.dp)
                            .background(colors.lightboxControlFill, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        NativeIcon(NativeGlyph.Close, tint = colors.lightboxInk)
                    }
                }
            }
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .transformable(transform)
                    .pointerInput(index) {
                        detectTapGestures(
                            onDoubleTap = {
                                scale = if (scale > 1f) 1f else 2.2f
                                offset = Offset.Zero
                            },
                        )
                    },
                contentAlignment = Alignment.Center,
            ) {
                val bmp = bitmap
                when {
                    bmp != null -> Image(
                        bmp,
                        "图片 ${index + 1}，双击或双指缩放",
                        Modifier
                            .fillMaxSize()
                            .graphicsLayer(
                                scaleX = scale,
                                scaleY = scale,
                                translationX = offset.x,
                                translationY = offset.y,
                            ),
                        contentScale = ContentScale.Fit,
                    )
                    failed || image.error.isNotBlank() -> Text(
                        image.error.ifBlank { "图片无法预览" },
                        color = colors.lightboxMutedInk,
                    )
                    else -> Text("正在载入图片…", color = colors.lightboxMutedInk)
                }
            }
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                TextButton(
                    enabled = index > 0,
                    onClick = { index-- },
                    modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                ) {
                    Text(
                        "上一张",
                        color = if (index > 0) colors.lightboxInk else colors.lightboxMutedInk.copy(alpha = 0.4f),
                    )
                }
                TextButton(
                    onClick = { scale = 1f; offset = Offset.Zero },
                    modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                ) {
                    Text("重置缩放", color = colors.lightboxInk)
                }
                TextButton(
                    enabled = index < images.lastIndex,
                    onClick = { index++ },
                    modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                ) {
                    Text(
                        "下一张",
                        color = if (index < images.lastIndex) colors.lightboxInk else colors.lightboxMutedInk.copy(alpha = 0.4f),
                    )
                }
            }
        }
    }
}
