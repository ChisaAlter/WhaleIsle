package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat

private val CraftEase = FastOutSlowInEasing

/** Draws a top 0.5dp specular hairline highlight to give elevated warm cards crisp edge lift. */
internal fun Modifier.topSpecularRim(rimColor: Color, cornerRadius: Dp): Modifier = this.drawWithContent {
    drawContent()
    if (rimColor.alpha > 0f) {
        val inset = cornerRadius.toPx().coerceAtMost(size.width * 0.4f)
        drawLine(
            color = rimColor,
            start = Offset(inset, 0.5.dp.toPx()),
            end = Offset(size.width - inset, 0.5.dp.toPx()),
            strokeWidth = 0.75.dp.toPx(),
        )
    }
}

/** Strict monochrome capsule switch compliant with DshTokens and DSHD rules. */
@Composable
internal fun WisleSwitch(
    checked: Boolean,
    onCheckedChange: ((Boolean) -> Unit)?,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = dsh()
    val reduced = reduceMotion()
    val duration = if (reduced) 0 else 180
    val trackColor by animateColorAsState(
        targetValue = if (checked) colors.switchTrackChecked else colors.switchTrackUnchecked,
        animationSpec = tween(duration, easing = CraftEase),
        label = "switchTrack",
    )
    val thumbColor by animateColorAsState(
        targetValue = if (checked) colors.switchThumbChecked else colors.switchThumbUnchecked,
        animationSpec = tween(duration, easing = CraftEase),
        label = "switchThumb",
    )
    val thumbOffset by animateDpAsState(
        targetValue = if (checked) 20.dp else 2.dp,
        animationSpec = tween(duration, easing = CraftEase),
        label = "switchOffset",
    )
    val toggleModifier = if (onCheckedChange != null) {
        Modifier
            .widthIn(min = 48.dp)
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(14.dp))
            .toggleable(
                value = checked,
                enabled = enabled,
                role = Role.Switch,
                onValueChange = onCheckedChange,
            )
    } else {
        Modifier
    }
    Box(
        modifier = modifier
            .then(toggleModifier)
            .alpha(if (enabled) 1f else 0.45f),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .width(42.dp)
                .height(24.dp)
                .clip(CircleShape)
                .background(trackColor),
        ) {
            Box(
                Modifier
                    .offset(x = thumbOffset, y = 2.dp)
                    .size(20.dp)
                    .shadow(2.dp, CircleShape, clip = false)
                    .clip(CircleShape)
                    .background(thumbColor),
            )
        }
    }
}

/** Custom crisp monochrome rounded checkbox replacing Material3 Checkboxes. */
@Composable
internal fun WisleCheckbox(
    checked: Boolean,
    onCheckedChange: ((Boolean) -> Unit)?,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    minTouchTarget: Dp = 48.dp,
) {
    val colors = dsh()
    val reduced = reduceMotion()
    val duration = if (reduced) 0 else 150
    val fill by animateColorAsState(
        targetValue = if (checked) colors.switchTrackChecked else colors.cardFill,
        animationSpec = tween(duration, easing = CraftEase),
        label = "checkboxFill",
    )
    val strokeColor by animateColorAsState(
        targetValue = if (checked) colors.switchTrackChecked else colors.borderL3,
        animationSpec = tween(duration, easing = CraftEase),
        label = "checkboxStroke",
    )
    val hitModifier = if (onCheckedChange != null) {
        Modifier
            .widthIn(min = minTouchTarget)
            .heightIn(min = minTouchTarget)
            .clip(RoundedCornerShape(10.dp))
            .toggleable(
                value = checked,
                enabled = enabled,
                role = Role.Checkbox,
                onValueChange = onCheckedChange,
            )
    } else {
        Modifier.sizeIn(minWidth = minTouchTarget, minHeight = minTouchTarget)
    }
    Box(
        modifier = modifier
            .then(hitModifier)
            .alpha(if (enabled) 1f else 0.45f),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(18.dp)
                .clip(RoundedCornerShape(5.5.dp))
                .background(fill)
                .border(1.4.dp, strokeColor, RoundedCornerShape(5.5.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) {
                NativeIcon(
                    glyph = NativeGlyph.Check,
                    tint = colors.switchThumbChecked,
                    size = 11.dp,
                )
            }
        }
    }
}

/** Sliding-thumb segmented control for crisp 2-to-4 option switches. */
@Composable
internal fun WisleSegmentedControl(
    options: List<Pair<String, String>>,
    selectedKey: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (options.isEmpty()) return
    val colors = dsh()
    val reduced = reduceMotion()
    val activeIdx = options.indexOfFirst { it.first == selectedKey }.let { if (it < 0) 0 else it }
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = colors.bgModule,
        border = BorderStroke(0.5.dp, colors.borderL1),
    ) {
        BoxWithConstraints(Modifier.fillMaxWidth().padding(3.dp)) {
            val segWidth = maxWidth / options.size
            val thumbX by animateDpAsState(
                targetValue = segWidth * activeIdx,
                animationSpec = tween(if (reduced) 0 else 200, easing = CraftEase),
                label = "segThumbX",
            )
            Box(
                Modifier
                    .offset(x = thumbX)
                    .width(segWidth)
                    .height(36.dp)
                    .shadow(2.dp, RoundedCornerShape(9.dp), clip = false)
                    .clip(RoundedCornerShape(9.dp))
                    .background(colors.bgLayer2)
                    .border(0.5.dp, colors.borderL1, RoundedCornerShape(9.dp)),
            )
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                options.forEach { (key, label) ->
                    val selected = key == selectedKey
                    Box(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 36.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .clickable(role = Role.RadioButton) { onSelect(key) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = label,
                            color = if (selected) colors.labelPrimary else colors.labelSecondary,
                            fontSize = 12.5.sp,
                            lineHeight = 16.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.padding(horizontal = 6.dp),
                        )
                    }
                }
            }
        }
    }
}

/**
 * Horizontal stepped rail with mathematical center alignment between each detent circle
 * and the equal-width label column below (`edgeInset = width / (2 * count)`).
 */
@Composable
internal fun WisleSteppedTrack(
    labels: List<String>,
    activeIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (labels.size < 2) return
    val colors = dsh()
    val reduced = reduceMotion()
    val clamped = activeIndex.coerceIn(0, labels.lastIndex)
    val count = labels.size
    val progress by animateFloatAsState(
        targetValue = clamped.toFloat() / (count - 1).toFloat(),
        animationSpec = tween(if (reduced) 0 else 200, easing = CraftEase),
        label = "steppedProgress",
    )
    Column(modifier = modifier.fillMaxWidth()) {
        BoxWithConstraints(Modifier.fillMaxWidth().height(48.dp)) {
            val totalW = maxWidth
            val edgeInset = totalW / (2f * count)
            val usableW = (totalW - edgeInset * 2f).coerceAtLeast(1.dp)
            Canvas(
                Modifier
                    .fillMaxWidth()
                    .align(Alignment.Center)
                    .height(24.dp),
            ) {
                val insetPx = edgeInset.toPx()
                val usablePx = usableW.toPx()
                val cy = size.height / 2f
                val trackStroke = 4.dp.toPx()
                drawLine(
                    color = colors.selectorFill,
                    start = Offset(insetPx, cy),
                    end = Offset(insetPx + usablePx, cy),
                    strokeWidth = trackStroke,
                    cap = StrokeCap.Round,
                )
                if (progress > 0f) {
                    drawLine(
                        color = colors.accent,
                        start = Offset(insetPx, cy),
                        end = Offset(insetPx + usablePx * progress, cy),
                        strokeWidth = trackStroke,
                        cap = StrokeCap.Round,
                    )
                }
                for (i in 0 until count) {
                    val x = insetPx + usablePx * (i.toFloat() / (count - 1).toFloat())
                    when {
                        i == clamped -> {
                            drawCircle(
                                color = Color.Black.copy(alpha = 0.14f),
                                radius = 11.dp.toPx(),
                                center = Offset(x, cy + 1.dp.toPx()),
                            )
                            drawCircle(
                                color = colors.bgLayer2,
                                radius = 10.dp.toPx(),
                                center = Offset(x, cy),
                            )
                            drawCircle(
                                color = colors.accent,
                                radius = 8.dp.toPx(),
                                center = Offset(x, cy),
                                style = Stroke(width = 4.dp.toPx()),
                            )
                        }
                        i < clamped -> {
                            drawCircle(
                                color = colors.accent,
                                radius = 5.dp.toPx(),
                                center = Offset(x, cy),
                            )
                        }
                        else -> {
                            drawCircle(
                                color = colors.bgLayer2,
                                radius = 5.dp.toPx(),
                                center = Offset(x, cy),
                            )
                            drawCircle(
                                color = colors.borderL3,
                                radius = 4.dp.toPx(),
                                center = Offset(x, cy),
                                style = Stroke(width = 2.dp.toPx()),
                            )
                        }
                    }
                }
            }
            for (i in 0 until count) {
                val centerX = edgeInset + usableW * (i.toFloat() / (count - 1).toFloat())
                Box(
                    Modifier
                        .offset(x = centerX - 24.dp)
                        .size(48.dp)
                        .clip(CircleShape)
                        .semantics { contentDescription = labels[i] }
                        .clickable(role = Role.RadioButton) { onSelect(i) },
                )
            }
        }
        Row(Modifier.fillMaxWidth()) {
            labels.forEachIndexed { idx, label ->
                val selected = idx == clamped
                Box(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 36.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(role = Role.RadioButton) { onSelect(idx) },
                    contentAlignment = Alignment.TopCenter,
                ) {
                    Text(
                        text = label,
                        color = if (selected) colors.labelPrimary else colors.labelTertiary,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 2.dp, vertical = 4.dp),
                    )
                }
            }
        }
    }
}

/** Claude-level 26dp top-rounded modal bottom sheet with centered handle and top specular rim. */
@Composable
internal fun WisleBottomSheet(
    title: String,
    onDismiss: () -> Unit,
    subtitle: String = "",
    onBack: (() -> Unit)? = null,
    headerAction: (@Composable () -> Unit)? = null,
    actions: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = dsh()
    val keyboard = LocalSoftwareKeyboardController.current
    val density = LocalDensity.current
    val imeInsets = WindowInsets.ime
    val ime by remember(imeInsets, density) { derivedStateOf { imeInsets.getBottom(density) > 0 } }
    val handleBackOrDismiss: () -> Unit = {
        when {
            ime -> { keyboard?.hide(); Unit }
            onBack != null -> onBack()
            else -> onDismiss()
        }
    }
    Dialog(
        onDismissRequest = handleBackOrDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        val dialogWindow = (LocalView.current.parent as? DialogWindowProvider)?.window
        DisposableEffect(dialogWindow) {
            dialogWindow?.let { window ->
                WindowCompat.setDecorFitsSystemWindows(window, false)
                window.setLayout(
                    android.view.WindowManager.LayoutParams.MATCH_PARENT,
                    android.view.WindowManager.LayoutParams.MATCH_PARENT,
                )
                window.setGravity(android.view.Gravity.BOTTOM)
                window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND)
                window.setDimAmount(0f)
                window.addFlags(android.view.WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                    window.attributes = window.attributes.apply {
                        fitInsetsTypes = 0
                        layoutInDisplayCutoutMode =
                            android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    }
                } else if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
                    window.attributes = window.attributes.apply {
                        layoutInDisplayCutoutMode =
                            android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
                }
                window.decorView.setPadding(0, 0, 0, 0)
                @Suppress("DEPRECATION")
                window.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
            }
            onDispose {}
        }
        SideEffect {
            dialogWindow?.let { window ->
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    val light = colors.bgBase.luminance() > 0.5f
                    isAppearanceLightStatusBars = light
                    isAppearanceLightNavigationBars = light
                }
                @Suppress("DEPRECATION")
                window.statusBarColor = android.graphics.Color.TRANSPARENT
                @Suppress("DEPRECATION")
                window.navigationBarColor = android.graphics.Color.TRANSPARENT
            }
        }
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .background(colors.mask),
            contentAlignment = Alignment.BottomCenter,
        ) {
            val sheetMaxHeight = (maxHeight * 0.86f).coerceAtLeast(180.dp)
            Box(
                Modifier
                    .matchParentSize()
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = onDismiss,
                    ),
            )
            Surface(
                modifier = Modifier
                    .widthIn(max = 500.dp)
                    .fillMaxWidth()
                    .heightIn(max = sheetMaxHeight)
                    .statusBarsPadding()
                    .imePadding()
                    .topSpecularRim(colors.topRim, 26.dp),
                shape = RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp),
                color = colors.bgLayer2,
                border = BorderStroke(0.75.dp, colors.borderL2),
                shadowElevation = 16.dp,
            ) {
                val navBottomPx = WindowInsets.navigationBars.getBottom(density)
                val bottomInsetMod = when {
                    ime -> Modifier
                    navBottomPx > 0 -> Modifier.navigationBarsPadding()
                    else -> Modifier.padding(bottom = 24.dp)
                }
                CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 48.dp) {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .then(bottomInsetMod),
                    ) {
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .padding(top = 10.dp, bottom = 4.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(
                                Modifier
                                    .size(width = 36.dp, height = 4.dp)
                                    .clip(CircleShape)
                                    .background(colors.borderL3),
                            )
                        }
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .padding(start = if (onBack == null) 18.dp else 4.dp, end = 6.dp, bottom = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (onBack != null) {
                                NativeIconButton(NativeGlyph.Back, "返回上一层", onBack, tint = colors.labelSecondary)
                            }
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text(
                                    text = title,
                                    color = colors.labelPrimary,
                                    fontSize = 16.sp,
                                    lineHeight = 22.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                if (subtitle.isNotBlank()) {
                                    Text(
                                        text = subtitle,
                                        color = colors.labelTertiary,
                                        fontSize = 12.sp,
                                        lineHeight = 16.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            if (headerAction != null) headerAction()
                            NativeIconButton(NativeGlyph.Close, "关闭$title", onDismiss, tint = colors.labelSecondary)
                        }
                        Box(Modifier.fillMaxWidth().height(0.5.dp).background(colors.borderHair))
                        Column(
                            Modifier
                                .weight(1f, fill = false)
                                .verticalScroll(rememberScrollState())
                                .padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = if (actions == null) 18.dp else 10.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                            content = content,
                        )
                        if (actions != null) {
                            Box(Modifier.fillMaxWidth().height(0.5.dp).background(colors.borderHair))
                            Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
                                actions()
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Smooth circular donut ring gauge for usage cache hit ratio and context meters. */
@Composable
internal fun WisleDonutGauge(
    fraction: Float,
    centerText: String,
    subLabel: String,
    modifier: Modifier = Modifier,
    ringSize: Dp = 86.dp,
) {
    val colors = dsh()
    val reduced = reduceMotion()
    val animated by animateFloatAsState(
        targetValue = fraction.coerceIn(0f, 1f),
        animationSpec = tween(if (reduced) 0 else 420, easing = CraftEase),
        label = "donutGauge",
    )
    Box(modifier = modifier.size(ringSize), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val strokePx = 8.dp.toPx()
            val pad = strokePx / 2f
            val arcSize = Size(size.width - strokePx, size.height - strokePx)
            drawArc(
                color = colors.selectorFill,
                startAngle = 0f,
                sweepAngle = 360f,
                useCenter = false,
                topLeft = Offset(pad, pad),
                size = arcSize,
                style = Stroke(width = strokePx, cap = StrokeCap.Round),
            )
            if (animated > 0f) {
                drawArc(
                    color = colors.accent,
                    startAngle = -90f,
                    sweepAngle = 360f * animated,
                    useCenter = false,
                    topLeft = Offset(pad, pad),
                    size = arcSize,
                    style = Stroke(width = strokePx, cap = StrokeCap.Round),
                )
            }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = centerText,
                color = colors.labelPrimary,
                fontSize = 17.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
                style = TextStyle(fontFeatureSettings = "tnum"),
            )
            if (subLabel.isNotBlank()) {
                Text(
                    text = subLabel,
                    color = colors.labelTertiary,
                    fontSize = 10.5.sp,
                    lineHeight = 14.sp,
                )
            }
        }
    }
}
