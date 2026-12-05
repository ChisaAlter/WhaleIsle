package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.R
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat

@Composable
internal fun WhaleAvatar(modifier: Modifier = Modifier) {
    Image(painterResource(R.drawable.whale_head), "Wisle", modifier)
}

@Composable
internal fun WhaleWordmark(modifier: Modifier = Modifier, compact: Boolean = false) {
    val colors = dsh()
    val avatarSize = if (compact) 34.dp else 44.dp
    val titleSize = if (compact) 18.sp else 21.sp
    val titleLineHeight = if (compact) 22.sp else 26.sp
    val subtitleSize = if (compact) 7.5.sp else 8.sp
    val subtitleLineHeight = if (compact) 10.sp else 13.sp
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (compact) 8.dp else 10.dp),
    ) {
        WhaleAvatar(Modifier.size(avatarSize))
        Column {
            Text(
                text = buildAnnotatedString {
                    withStyle(SpanStyle(color = colors.labelPrimary)) { append("W") }
                    withStyle(SpanStyle(color = colors.buttonInfoFill)) { append("isle") }
                },
                fontSize = titleSize,
                lineHeight = titleLineHeight,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.4).sp,
            )
            Text(
                "BASED ON DEEPSEEK HARNESS",
                color = colors.labelTertiary,
                fontSize = subtitleSize,
                lineHeight = subtitleLineHeight,
                fontWeight = FontWeight.Medium,
                letterSpacing = 0.5.sp,
                maxLines = 1,
                softWrap = false,
            )
        }
    }
}

/** Geometry mirrors the product's ui-primitives current-color icons. */
internal enum class NativeGlyph(val paths: List<String>, val filled: Boolean = false) {
    Panel(listOf("M13.5 1.5H2.5C1.94772 1.5 1.5 1.94772 1.5 2.5V13.5C1.5 14.0523 1.94772 14.5 2.5 14.5H13.5C14.0523 14.5 14.5 14.0523 14.5 13.5V2.5C14.5 1.94772 14.0523 1.5 13.5 1.5Z", "M5.5 1.5V14.5")),
    Plus(listOf("M8 2V14", "M2 8H14")),
    NewChat(listOf("M8 1.75C11.4518 1.75 14.25 4.54822 14.25 8C14.25 11.4518 11.4518 14.25 8 14.25C4.54822 14.25 1.75 11.4518 1.75 8C1.75 4.54822 4.54822 1.75 8 1.75Z", "M8 5.25V10.75", "M5.25 8H10.75")),
    Close(listOf("M2.5 2.5L13.5 13.5", "M13.5 2.5L2.5 13.5")),
    Back(listOf("M10 4L6.70711 7.29289C6.31658 7.68342 6.31658 8.31658 6.70711 8.70711L10 12")),
    ChevronRight(listOf("M6 4L9.29289 7.29289C9.68342 7.68342 9.68342 8.31658 9.29289 8.70711L6 12")),
    Down(listOf("M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6")),
    Check(listOf("M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4")),
    Search(listOf("M6.58727 11.8586C9.55061 11.8586 11.9529 9.45637 11.9529 6.49304C11.9529 3.5297 9.55061 1.12744 6.58727 1.12744C3.62394 1.12744 1.22168 3.5297 1.22168 6.49304C1.22168 9.45637 3.62394 11.8586 6.58727 11.8586Z", "M10.2991 10.3933L14.7783 14.8725")),
    Folder(listOf("M1.50439 3.11059C1.50439 2.55831 1.95211 2.1106 2.50439 2.1106H5.43389C5.67773 2.1106 5.91318 2.19969 6.09593 2.36113L7.71649 3.79265C7.89924 3.95409 8.1347 4.04319 8.3785 4.04319H13.4958C14.0481 4.04319 14.4958 4.4909 14.4958 5.04319V12.8894C14.4958 13.4417 14.0481 13.8894 13.4958 13.8894H2.50439C1.95211 13.8894 1.50439 13.4417 1.50439 12.8894V4.04319V3.11059Z", "M3.63501 7.66614H12.3647")),
    FolderOpen(listOf("M1.5 4.25C1.5 3.42157 2.17157 2.75 3 2.75H5.8C6.15 2.75 6.49 2.88 6.75 3.12L7.7 4H12.5C13.3284 4 14 4.67157 14 5.5V6.25", "M2.3 6.25H13.9C14.48 6.25 14.9 6.81 14.74 7.37L13.5 12.12C13.36 12.64 12.89 13 12.35 13H2.85C2.1 13 1.5 12.4 1.5 11.65V7.05C1.5 6.61 1.86 6.25 2.3 6.25Z")),
    FolderPlus(listOf("M1.5 3.25C1.5 2.56 2.06 2 2.75 2H5.6C5.93 2 6.25 2.13 6.49 2.36L7.75 3.55H13.25C13.94 3.55 14.5 4.11 14.5 4.8V12.5C14.5 13.19 13.94 13.75 13.25 13.75H2.75C2.06 13.75 1.5 13.19 1.5 12.5V3.25Z", "M8 6.6V10.8", "M5.9 8.7H10.1")),
    GitBranch(listOf("M4.5 2.5V11.75", "M11.5 6.5V7.25C11.5 8.91 10.16 10.25 8.5 10.25H6.5C5.4 10.25 4.5 11.15 4.5 12.25", "M4.5 11.75C5.33 11.75 6 12.42 6 13.25C6 14.08 5.33 14.75 4.5 14.75C3.67 14.75 3 14.08 3 13.25C3 12.42 3.67 11.75 4.5 11.75Z", "M4.5 1.25C5.33 1.25 6 1.92 6 2.75C6 3.58 5.33 4.25 4.5 4.25C3.67 4.25 3 3.58 3 2.75C3 1.92 3.67 1.25 4.5 1.25Z", "M11.5 3.5C12.33 3.5 13 4.17 13 5C13 5.83 12.33 6.5 11.5 6.5C10.67 6.5 10 5.83 10 5C10 4.17 10.67 3.5 11.5 3.5Z")),
    Refresh(listOf("M13.5 8C13.5 11.04 11.04 13.5 8 13.5C5.53 13.5 3.44 11.88 2.74 9.64", "M2.5 8C2.5 4.96 4.96 2.5 8 2.5C10.17 2.5 12.05 3.76 12.94 5.58", "M10.8 5.8H13.4V3.2")),
    File(listOf("M3.5 2C3.5 1.72 3.72 1.5 4 1.5H9.4L12.5 4.6V14C12.5 14.28 12.28 14.5 12 14.5H4C3.72 14.5 3.5 14.28 3.5 14V2Z", "M9.2 1.7V4.8H12.3", "M5.5 8.2H10.5", "M5.5 11H9")),
    Diff(listOf("M3 2.25H13C13.41 2.25 13.75 2.59 13.75 3V13C13.75 13.41 13.41 13.75 13 13.75H3C2.59 13.75 2.25 13.41 2.25 13V3C2.25 2.59 2.59 2.25 3 2.25Z", "M8 4.6V8.4", "M6.1 6.5H9.9", "M6.1 11.2H9.9")),
    Subagent(listOf("M4 3V12H9.5", "M4 6.5H9.5", "M9.5 4.75H13V8.25H9.5Z", "M9.5 10.25H13V13.75H9.5Z")),
    Monitor(listOf("M2 3C2 2.45 2.45 2 3 2H13C13.55 2 14 2.45 14 3V10.5C14 11.05 13.55 11.5 13 11.5H3C2.45 11.5 2 11.05 2 10.5V3Z", "M5.5 14H10.5", "M8 11.5V14")),
    Cloud(listOf("M4.8 12.5H11.6C13.15 12.5 14.4 11.27 14.4 9.75C14.4 8.33 13.31 7.17 11.92 7.02C11.46 4.86 9.55 3.25 7.25 3.25C4.63 3.25 2.5 5.38 2.5 8C2.5 8.18 2.51 8.36 2.53 8.54C1.9 9.04 1.5 9.8 1.5 10.65C1.5 11.67 2.33 12.5 3.35 12.5H4.8Z")),
    Palette(listOf("M8 1.75C4.55 1.75 1.75 4.4 1.75 7.67C1.75 10.8 4.2 13.25 7.25 13.25C8.08 13.25 8.5 12.7 8.5 12.1C8.5 11.75 8.35 11.45 8.35 11.1C8.35 10.45 8.85 10 9.5 10H10.9C12.75 10 14.25 8.6 14.25 6.85C14.25 4.03 11.45 1.75 8 1.75Z")),
    Chat(listOf("M2.5 3.25C2.5 2.56 3.06 2 3.75 2H12.25C12.94 2 13.5 2.56 13.5 3.25V9.75C13.5 10.44 12.94 11 12.25 11H6.5L3.3 13.6V11H3.75C3.06 11 2.5 10.44 2.5 9.75V3.25Z")),
    Cpu(listOf("M4.5 4.5H11.5V11.5H4.5Z", "M6.5 2V4.5", "M9.5 2V4.5", "M6.5 11.5V14", "M9.5 11.5V14", "M2 6.5H4.5", "M2 9.5H4.5", "M11.5 6.5H14", "M11.5 9.5H14")),
    Archive(listOf("M2.25 3C2.25 2.59 2.59 2.25 3 2.25H13C13.41 2.25 13.75 2.59 13.75 3V5.25H2.25V3Z", "M3.25 5.25V12.75C3.25 13.3 3.7 13.75 4.25 13.75H11.75C12.3 13.75 12.75 13.3 12.75 12.75V5.25", "M6.5 8.5H9.5")),
    Chart(listOf("M2.5 13.5H13.5", "M4.2 13.5V9.5", "M8 13.5V5.5", "M11.8 13.5V3")),
    Plug(listOf("M6 2V5.5", "M10 2V5.5", "M4.25 5.5H11.75V7.75C11.75 9.82 10.07 11.5 8 11.5C5.93 11.5 4.25 9.82 4.25 7.75V5.5Z", "M8 11.5V14.25")),
    Spark(listOf("M8 1.5L9.4 5.9L13.8 7.3L9.4 8.7L8 13.1L6.6 8.7L2.2 7.3L6.6 5.9L8 1.5Z")),
    Puzzle(listOf("M3.5 3.5H6.8C6.8 2.67 7.47 2 8.3 2C9.13 2 9.8 2.67 9.8 3.5H12.5V6.7C13.33 6.7 14 7.37 14 8.2C14 9.03 13.33 9.7 12.5 9.7V12.5H3.5V3.5Z")),
    Info(listOf("M8 1.75C11.4518 1.75 14.25 4.54822 14.25 8C14.25 11.4518 11.4518 14.25 8 14.25C4.54822 14.25 1.75 11.4518 1.75 8C1.75 4.54822 4.54822 1.75 8 1.75Z", "M8 7.3V11.2", "M8 4.8V5.1")),
    Shield(listOf("M6.80132 2.14853C7.70663 1.80917 8.70422 1.80919 9.60952 2.14859L14.1296 3.84317V7.11961C14.1296 11.6089 10.7615 13.5975 8.20543 14.5779C5.64931 13.5975 2.28052 11.6089 2.28052 7.11961V3.84317L6.80132 2.14853Z")),
    Settings(listOf("M8 9.75012C8.9665 9.75012 9.75 8.96662 9.75 8.00012C9.75 7.03362 8.9665 6.25012 8 6.25012C7.0335 6.25012 6.25 7.03362 6.25 8.00012C6.25 8.96662 7.0335 9.75012 8 9.75012Z", "M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z")),
    More(listOf("M3 9a1 1 0 1 0 0-2a1 1 0 0 0 0 2Z", "M8 9a1 1 0 1 0 0-2a1 1 0 0 0 0 2Z", "M13 9a1 1 0 1 0 0-2a1 1 0 0 0 0 2Z"), true),
    Send(listOf("M8 14.5V2", "M2.5 7.25L8 1.75L13.5 7.25")),
    Stop(listOf("M12.5 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V12.5C2.5 13.0523 2.94772 13.5 3.5 13.5H12.5C13.0523 13.5 13.5 13.0523 13.5 12.5V3.5C13.5 2.94772 13.0523 2.5 12.5 2.5Z"), true),
    Copy(listOf("M6.5 5.5H12.5C13.0523 5.5 13.5 5.94772 13.5 6.5V12.5C13.5 13.0523 13.0523 13.5 12.5 13.5H6.5C5.94772 13.5 5.5 13.0523 5.5 12.5V6.5C5.5 5.94772 5.94772 5.5 6.5 5.5Z", "M10.5 3.5V3.5C10.5 2.94772 10.0523 2.5 9.5 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V9.5C2.5 10.0523 2.94772 10.5 3.5 10.5")),
    Latest(listOf("M8 2V14", "M3.5 9.5L8 14L12.5 9.5")),
    Menu(listOf("M2.75 5.75H13.25", "M2.75 10.25H10.25")),
    Sliders(listOf("M2.25 4.75H7.25", "M10.25 4.75H13.75", "M8.75 3.25A1.5 1.5 0 1 0 8.75 6.25A1.5 1.5 0 1 0 8.75 3.25Z", "M2.25 11.25H5.75", "M8.75 11.25H13.75", "M7.25 9.75A1.5 1.5 0 1 0 7.25 12.75A1.5 1.5 0 1 0 7.25 9.75Z")),
    CheckSquare(listOf("M3.25 2.25H12.75C13.3 2.25 13.75 2.7 13.75 3.25V12.75C13.75 13.3 13.3 13.75 12.75 13.75H3.25C2.7 13.75 2.25 13.3 2.25 12.75V3.25C2.25 2.7 2.7 2.25 3.25 2.25Z", "M5.2 8.2L7.1 10.1L11.0 5.9")),
    Pin(listOf("M5.5 2.5H10.5L9.8 6.5L12 8.5V9.5H8.5V14H7.5V9.5H4V8.5L6.2 6.5Z")),
    ArrowUp(listOf("M8 13V3", "M4 7L8 3L12 7")),
    ArrowDown(listOf("M8 3V13", "M4 9L8 13L12 9")),
    Camera(listOf("M2 5C2 4.17 2.67 3.5 3.5 3.5H5.2L6.2 2.25H9.8L10.8 3.5H12.5C13.33 3.5 14 4.17 14 5V12C14 12.83 13.33 13.5 12.5 13.5H3.5C2.67 13.5 2 12.83 2 12V5Z", "M8 10.75A2.25 2.25 0 1 0 8 6.25A2.25 2.25 0 1 0 8 10.75Z")),
    Image(listOf("M2.5 3C2.5 2.45 2.95 2 3.5 2H12.5C13.05 2 13.5 2.45 13.5 3V13C13.5 13.55 13.05 14 12.5 14H3.5C2.95 14 2.5 13.55 2.5 13V3Z", "M5.75 6.25A1.25 1.25 0 1 0 5.75 3.75A1.25 1.25 0 1 0 5.75 6.25Z", "M3 12L6.5 8.5L9 11L11 9L13.5 11.5")),
    Terminal(listOf("M2.5 3C2.5 2.45 2.95 2 3.5 2H12.5C13.05 2 13.5 2.45 13.5 3V13C13.5 13.55 13.05 14 12.5 14H3.5C2.95 14 2.5 13.55 2.5 13V3Z", "M4.75 6L7 8L4.75 10", "M8.25 10H11.25")),
}

@Composable
internal fun NativeIcon(
    glyph: NativeGlyph,
    modifier: Modifier = Modifier,
    tint: Color = dsh().labelPrimary,
    size: Dp = 16.dp,
) {
    val paths = remember(glyph) { glyph.paths.map { PathParser().parsePathString(it).toPath() } }
    val mirror = LocalLayoutDirection.current == LayoutDirection.Rtl &&
        (glyph == NativeGlyph.Back || glyph == NativeGlyph.Panel || glyph == NativeGlyph.ChevronRight)
    Canvas(modifier.size(size)) {
        val factor = this.size.width / 16f
        withTransform({
            if (mirror) {
                translate(left = this.size.width, top = 0f)
                scale(scaleX = -factor, scaleY = factor, pivot = Offset.Zero)
            } else {
                scale(factor, factor, Offset.Zero)
            }
        }) {
            val strokeStyle = Stroke(width = 1.35f, cap = StrokeCap.Round, join = StrokeJoin.Round)
            paths.forEach { original ->
                if (glyph.filled) drawPath(original, tint) else drawPath(original, tint, style = strokeStyle)
            }
        }
    }
}

@Composable
internal fun NativeIconButton(
    glyph: NativeGlyph,
    description: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    primary: Boolean = false,
    avatar: Boolean = false,
    hitWidth: Dp = 48.dp,
    hitHeight: Dp = 48.dp,
    visualSize: Dp = 32.dp,
    iconSize: Dp = 16.dp,
    containerColor: Color = Color.Transparent,
    tint: Color? = null,
    accent: Boolean = false,
) {
    val colors = dsh()
    val circleFill = when {
        accent && enabled -> colors.buttonInfoFill
        primary && enabled -> colors.buttonPrimaryFill
        primary && !enabled -> colors.selectorFill
        else -> containerColor
    }
    val glyphTint = when {
        accent && enabled -> Color.White
        primary && enabled -> colors.labelPrimaryForeground
        primary && !enabled -> colors.labelCaption
        !enabled -> colors.labelCaption
        tint != null -> tint
        else -> colors.labelPrimary
    }
    Box(
        modifier
            .widthIn(min = hitWidth)
            .heightIn(min = hitHeight)
            .clip(RoundedCornerShape(8.dp))
            .semantics { contentDescription = description }
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (avatar) {
            WhaleAvatar(Modifier.size(30.dp))
        } else {
            Box(
                Modifier.size(visualSize).background(circleFill, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                NativeIcon(glyph, tint = glyphTint, size = iconSize)
            }
        }
    }
}

@Composable
internal fun NativeSectionHeader(
    title: String,
    modifier: Modifier = Modifier,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    val colors = dsh()
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title,
            modifier = Modifier.weight(1f),
            color = colors.labelTertiary,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (trailing != null) trailing()
    }
}

@Composable
internal fun NativeGroupCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = dsh()
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .topSpecularRim(colors.topRim, 14.dp),
        shape = RoundedCornerShape(14.dp),
        color = colors.cardFill,
        border = BorderStroke(0.5.dp, colors.borderL1),
    ) {
        Column(Modifier.fillMaxWidth().padding(vertical = 2.dp), content = content)
    }
}

@Composable
internal fun NativeGroupDivider(startIndent: Dp = 14.dp) {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(start = startIndent, end = 14.dp)
            .height(0.5.dp)
            .background(dsh().borderHair),
    )
}

@Composable
internal fun NativeChoiceRow(
    label: String,
    onClick: () -> Unit,
    selected: Boolean = false,
    enabled: Boolean = true,
    detail: String = "",
    danger: Boolean = false,
    glyph: NativeGlyph? = null,
    showChevron: Boolean = false,
    trailingText: String = "",
    iconTint: Color? = null,
    iconBadge: Boolean = false,
) {
    val colors = dsh()
    val effectiveTint = when {
        !enabled -> colors.labelCaption
        danger -> colors.error
        iconTint != null -> iconTint
        selected -> colors.accent
        else -> colors.labelSecondary
    }
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .padding(horizontal = 4.dp, vertical = 1.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) colors.navActive else Color.Transparent)
            .alpha(if (enabled) 1f else 0.55f)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (iconBadge) 12.dp else 10.dp),
    ) {
        if (glyph != null) {
            if (iconBadge) {
                Box(
                    Modifier
                        .size(28.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (danger) colors.hoverDanger else colors.bgModule),
                    contentAlignment = Alignment.Center,
                ) {
                    NativeIcon(glyph, tint = effectiveTint, size = 15.dp)
                }
            } else {
                Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
                    NativeIcon(glyph, tint = effectiveTint, size = 16.dp)
                }
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                label,
                color = if (!enabled) colors.labelCaption else if (danger) colors.error else colors.labelPrimary,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (detail.isNotBlank()) {
                Text(
                    detail,
                    color = colors.labelTertiary,
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (trailingText.isNotBlank()) {
            Text(
                trailingText,
                color = colors.labelTertiary,
                fontSize = 12.sp,
                lineHeight = 16.sp,
                maxLines = 1,
                softWrap = false,
            )
        }
        if (selected) NativeIcon(NativeGlyph.Check, tint = colors.accent, size = 15.dp)
        else if (showChevron) NativeIcon(NativeGlyph.ChevronRight, tint = colors.labelCaption, size = 14.dp)
    }
}

@Composable
internal fun NativeField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    enabled: Boolean = true,
    minLines: Int = 1,
    placeholder: String = "",
    leadingGlyph: NativeGlyph? = null,
) {
    val colors = dsh()
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (label.isNotBlank() && leadingGlyph == null) {
            Text(label, color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
        }
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(colors.bgModule)
                .border(0.75.dp, colors.borderL2, RoundedCornerShape(12.dp))
                .padding(horizontal = 12.dp, vertical = if (minLines > 1) 10.dp else 12.dp),
            verticalAlignment = if (minLines == 1) Alignment.CenterVertically else Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (leadingGlyph != null) {
                NativeIcon(leadingGlyph, tint = colors.labelTertiary, size = 15.dp)
            }
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty()) {
                    val hint = placeholder.ifBlank { if (leadingGlyph != null) label else "" }
                    if (hint.isNotEmpty()) {
                        Text(
                            hint,
                            color = colors.labelCaption,
                            fontSize = 15.sp,
                            lineHeight = 22.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    enabled = enabled,
                    singleLine = minLines == 1,
                    minLines = minLines,
                    maxLines = if (minLines == 1) 1 else 12,
                    textStyle = TextStyle(color = colors.labelPrimary, fontSize = 16.sp, lineHeight = 24.sp),
                    cursorBrush = SolidColor(colors.buttonInfoFill),
                    modifier = Modifier
                        .fillMaxWidth()
                        .semantics { contentDescription = label },
                )
            }
        }
    }
}

/** A bounded native modal keeps its close control outside the scrolling body. */
@Composable
internal fun NativeDialog(title: String, onDismiss: () -> Unit, onBack: (() -> Unit)? = null, actions: (@Composable () -> Unit)? = null, feedback: String = "", feedbackHint: String = "", content: @Composable ColumnScope.() -> Unit) {
    val colors = dsh()
    val keyboard = LocalSoftwareKeyboardController.current
    val density = LocalDensity.current
    val imeInsets = WindowInsets.ime
    val ime by remember(imeInsets, density) { derivedStateOf { imeInsets.getBottom(density) > 0 } }
    val dismissLayer: () -> Unit = { if (ime) keyboard?.hide() else if (onBack != null) onBack() else onDismiss(); Unit }
    Dialog(onDismissRequest = dismissLayer, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = true)) {
        val dialogWindow = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect {
            dialogWindow?.let { window ->
                WindowCompat.setDecorFitsSystemWindows(window, true)
                @Suppress("DEPRECATION")
                window.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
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
                .systemBarsPadding()
                .displayCutoutPadding()
                .imePadding()
                .padding(16.dp),
            contentAlignment = Alignment.Center,
        ) {
            val dialogMaxHeight = maxHeight
            val feedbackMaxHeight = (dialogMaxHeight * 0.35f).coerceAtLeast(48.dp)
            Box(Modifier.matchParentSize().clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onDismiss))
            Surface(
                Modifier.widthIn(max = 440.dp).fillMaxWidth().heightIn(max = dialogMaxHeight),
                shape = RoundedCornerShape(24.dp),
                color = colors.bgLayer2,
                border = BorderStroke(0.75.dp, colors.borderL2),
                shadowElevation = 8.dp,
            ) {
                CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 48.dp) {
                    Column {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 52.dp)
                                .padding(start = if (onBack == null) 20.dp else 4.dp, end = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (onBack != null) NativeIconButton(NativeGlyph.Back, "返回", onBack)
                            Text(title, Modifier.weight(1f).padding(vertical = 4.dp), color = colors.labelPrimary, fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            NativeIconButton(NativeGlyph.Close, "关闭$title", onDismiss, tint = colors.labelSecondary)
                        }
                        Box(Modifier.fillMaxWidth().height(0.5.dp).background(colors.borderHair))
                        if (feedback.isNotBlank()) {
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 16.dp, vertical = 6.dp)
                                    .heightIn(min = 24.dp, max = feedbackMaxHeight)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(colors.error.copy(alpha = 0.08f))
                                    .verticalScroll(rememberScrollState())
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                            ) {
                                Text(
                                    text = feedback,
                                    modifier = Modifier.fillMaxWidth(),
                                    color = colors.error,
                                    fontSize = 12.sp,
                                    lineHeight = 18.sp,
                                )
                            }
                        }
                        Column(
                            Modifier
                                .weight(1f, fill = false)
                                .verticalScroll(rememberScrollState())
                                .padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (feedback.isBlank() && feedbackHint.isNotBlank()) {
                                Box(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp)) {
                                    Text(
                                        text = feedbackHint,
                                        modifier = Modifier.fillMaxWidth(),
                                        color = colors.labelTertiary,
                                        fontSize = 12.sp,
                                        lineHeight = 18.sp,
                                    )
                                }
                            }
                            content()
                        }
                        if (actions != null) Column(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 8.dp)) { actions() }
                    }
                }
            }
        }
    }
}
