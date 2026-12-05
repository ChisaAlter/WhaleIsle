package ai.deepseek.harness.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val LocalDshPalette = staticCompositionLocalOf { DshTokens.Light }

val DshTypography = Typography(
    headlineSmall = TextStyle(
        fontSize = 20.sp,
        lineHeight = 28.sp,
        fontWeight = FontWeight.SemiBold,
    ),
    titleMedium = TextStyle(
        fontSize = 16.sp,
        lineHeight = 24.sp,
        fontWeight = FontWeight.SemiBold,
    ),
    titleSmall = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Medium,
    ),
    bodyLarge = TextStyle(
        fontSize = 15.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.Normal,
    ),
    bodyMedium = TextStyle(
        fontSize = 14.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.Normal,
    ),
    bodySmall = TextStyle(
        fontSize = 12.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.Normal,
    ),
    labelMedium = TextStyle(
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontWeight = FontWeight.Medium,
    ),
    labelSmall = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontSize = 12.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.Normal,
    ),
)

@Composable
fun DshTheme(dark: Boolean, paletteFamily: String = "claude", content: @Composable () -> Unit) {
    val palette = DshTokens.palette(dark, paletteFamily)
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(
        primary = palette.buttonPrimaryFill,
        onPrimary = palette.labelPrimaryForeground,
        primaryContainer = palette.navActive,
        onPrimaryContainer = palette.labelPrimary,
        secondary = palette.accent,
        onSecondary = palette.labelPrimaryForeground,
        secondaryContainer = palette.accentSoft,
        onSecondaryContainer = palette.labelPrimary,
        tertiary = palette.accent,
        onTertiary = palette.labelPrimaryForeground,
        tertiaryContainer = palette.navHover,
        onTertiaryContainer = palette.labelPrimary,
        background = palette.bgBase,
        onBackground = palette.labelPrimary,
        surface = palette.bgLayer1,
        onSurface = palette.labelPrimary,
        surfaceVariant = palette.bgModule,
        onSurfaceVariant = palette.labelSecondary,
        surfaceTint = Color.Transparent,
        surfaceBright = palette.bgLayer2,
        surfaceDim = palette.bgBase,
        surfaceContainer = palette.bgLayer1,
        surfaceContainerLow = palette.bgLayer1,
        surfaceContainerLowest = palette.bgBase,
        surfaceContainerHigh = palette.bgLayer2,
        surfaceContainerHighest = palette.bgModule,
        inverseSurface = palette.buttonPrimaryFill,
        inverseOnSurface = palette.labelPrimaryForeground,
        inversePrimary = palette.buttonInfoFill,
        error = palette.error,
        onError = palette.labelPrimaryForeground,
        errorContainer = palette.hoverDanger,
        onErrorContainer = palette.error,
        outline = palette.borderL2,
        outlineVariant = palette.borderL1,
        scrim = palette.mask,
    )
    CompositionLocalProvider(LocalDshPalette provides palette) {
        MaterialTheme(
            colorScheme = scheme,
            typography = DshTypography,
            content = content,
        )
    }
}

@Composable
fun dsh(): DshPalette = LocalDshPalette.current
