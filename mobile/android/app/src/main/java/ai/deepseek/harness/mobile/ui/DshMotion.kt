package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp

private val Ease = FastOutSlowInEasing

private fun readReduceMotion(context: android.content.Context): Boolean =
    runCatching {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }.getOrDefault(false)

@Composable
fun reduceMotion(): Boolean {
    val context = LocalContext.current
    var reduced by remember(context) { mutableStateOf(readReduceMotion(context)) }
    DisposableEffect(context) {
        val resolver = context.contentResolver
        val uri = Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE)
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) {
                reduced = readReduceMotion(context)
            }
        }
        runCatching { resolver.registerContentObserver(uri, false, observer) }
        onDispose { runCatching { resolver.unregisterContentObserver(observer) } }
    }
    return reduced
}

@Composable
fun Modifier.dshClickable(
    enabled: Boolean = true,
    ripple: Boolean = true,
    onClick: () -> Unit,
): Modifier {
    val p = dsh()
    val source = remember { MutableInteractionSource() }
    return this.clickable(
        enabled = enabled,
        interactionSource = source,
        indication = if (ripple) ripple(bounded = true, color = p.interactiveHover) else null,
        onClick = onClick,
    )
}

@Composable
fun overlayEnter(): EnterTransition {
    val reduced = reduceMotion()
    if (reduced) return fadeIn(tween(0))
    val offsetPx = with(LocalDensity.current) { 8.dp.roundToPx() }
    return fadeIn(tween(200, easing = Ease)) +
        scaleIn(tween(200, easing = Ease), initialScale = 0.96f) +
        slideInVertically(tween(200, easing = Ease)) { -offsetPx }
}

@Composable
fun overlayExit(): ExitTransition {
    val reduced = reduceMotion()
    if (reduced) return fadeOut(tween(0))
    val offsetPx = with(LocalDensity.current) { 8.dp.roundToPx() }
    return fadeOut(tween(120, easing = Ease)) +
        scaleOut(tween(120, easing = Ease), targetScale = 0.96f) +
        slideOutVertically(tween(120, easing = Ease)) { -offsetPx }
}

@Composable
fun popoverEnter(): EnterTransition {
    val reduced = reduceMotion()
    if (reduced) return fadeIn(tween(0))
    val offsetPx = with(LocalDensity.current) { 4.dp.roundToPx() }
    return fadeIn(tween(160, easing = Ease)) + slideInVertically(tween(160, easing = Ease)) { offsetPx }
}

@Composable
fun popoverExit(): ExitTransition {
    val d = if (reduceMotion()) 0 else 100
    return fadeOut(tween(d, easing = Ease))
}

@Composable
fun maskEnter(): EnterTransition {
    val d = if (reduceMotion()) 0 else 200
    return fadeIn(tween(d, easing = Ease))
}

@Composable
fun maskExit(): ExitTransition {
    val d = if (reduceMotion()) 0 else 100
    return fadeOut(tween(d, easing = Ease))
}

@Composable
fun drawerEnter(): EnterTransition {
    val d = if (reduceMotion()) 0 else 300
    return slideInHorizontally(tween(d, easing = Ease)) { -it }
}

@Composable
fun drawerExit(): ExitTransition {
    val d = if (reduceMotion()) 0 else 300
    return slideOutHorizontally(tween(d, easing = Ease)) { -it }
}

fun maskTween(reduce: Boolean) = tween<Float>(if (reduce) 0 else 200, easing = Ease)
fun offsetTween(reduce: Boolean, ms: Int) = tween<IntOffset>(if (reduce) 0 else ms, easing = Ease)
