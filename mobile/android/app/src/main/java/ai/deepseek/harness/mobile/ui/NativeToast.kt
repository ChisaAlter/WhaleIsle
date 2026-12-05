package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

internal enum class NativeToastTone { Info, Success, Error }

@Composable
internal fun NativeToastHost(
    message: String,
    modifier: Modifier = Modifier,
    tone: NativeToastTone = NativeToastTone.Info,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
    onDismiss: () -> Unit = {},
) {
    val colors = dsh()
    var lastVisibleMessage by remember { mutableStateOf("") }
    var lastTone by remember { mutableStateOf(tone) }
    var lastActionLabel by remember { mutableStateOf(actionLabel) }
    if (message.isNotBlank()) {
        lastVisibleMessage = message
        lastTone = tone
        lastActionLabel = actionLabel
    }
    val visible = message.isNotBlank()
    LaunchedEffect(message, tone, actionLabel) {
        if (message.isNotBlank()) {
            delay(if (tone == NativeToastTone.Error || actionLabel != null) 5_500L else 2_800L)
            onDismiss()
        }
    }
    val badgeTint = when (lastTone) {
        NativeToastTone.Error -> colors.error
        NativeToastTone.Success -> colors.success
        NativeToastTone.Info -> colors.accent
    }
    val badgeGlyph = when (lastTone) {
        NativeToastTone.Error -> NativeGlyph.Close
        NativeToastTone.Success -> NativeGlyph.Check
        NativeToastTone.Info -> NativeGlyph.Info
    }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(bottom = 84.dp, start = 16.dp, end = 16.dp),
        contentAlignment = Alignment.BottomCenter,
    ) {
        AnimatedVisibility(
            visible = visible,
            enter = popoverEnter(),
            exit = popoverExit(),
        ) {
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = colors.toastBg,
                border = BorderStroke(0.75.dp, colors.borderL2),
                shadowElevation = 6.dp,
                modifier = Modifier
                    .widthIn(max = 420.dp)
                    .topSpecularRim(colors.topRim, 12.dp),
            ) {
                Row(
                    Modifier
                        .heightIn(min = 44.dp)
                        .padding(
                            start = 12.dp,
                            end = if (!lastActionLabel.isNullOrBlank() && onAction != null) 6.dp else 14.dp,
                            top = 9.dp,
                            bottom = 9.dp,
                        ),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(
                        Modifier
                            .size(20.dp)
                            .clip(CircleShape)
                            .background(badgeTint.copy(alpha = 0.14f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        NativeIcon(badgeGlyph, tint = badgeTint, size = 11.dp)
                    }
                    Text(
                        text = lastVisibleMessage,
                        modifier = Modifier.weight(1f, fill = false),
                        color = colors.toastLabel,
                        fontSize = 13.sp,
                        lineHeight = 19.sp,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (!lastActionLabel.isNullOrBlank() && onAction != null) {
                        Box(
                            modifier = Modifier
                                .widthIn(min = 48.dp)
                                .heightIn(min = 36.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .semantics { contentDescription = lastActionLabel!! }
                                .clickable(role = Role.Button) { onAction() }
                                .padding(horizontal = 4.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = colors.accentSoft,
                            ) {
                                Text(
                                    text = lastActionLabel!!,
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                                    color = colors.accent,
                                    fontSize = 12.sp,
                                    lineHeight = 16.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
