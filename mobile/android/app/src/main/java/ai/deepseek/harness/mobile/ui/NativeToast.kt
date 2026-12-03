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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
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
            delay(if (tone == NativeToastTone.Error || actionLabel != null) 6_000L else 3_000L)
            onDismiss()
        }
    }
    val dotColor = when (lastTone) {
        NativeToastTone.Error -> colors.error
        NativeToastTone.Success -> colors.success
        NativeToastTone.Info -> colors.buttonInfoFill
    }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .padding(top = 60.dp, start = 16.dp, end = 16.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        AnimatedVisibility(
            visible = visible,
            enter = overlayEnter(),
            exit = overlayExit(),
        ) {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = colors.toastBg,
                border = BorderStroke(1.dp, colors.borderL2),
                shadowElevation = 8.dp,
                modifier = Modifier.widthIn(max = 420.dp),
            ) {
                Row(
                    Modifier.heightIn(min = 48.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        Modifier
                            .weight(1f, fill = false)
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(18.dp))
                            .clickable(role = Role.Button, onClick = onDismiss)
                            .padding(start = 14.dp, end = if (!lastActionLabel.isNullOrBlank() && onAction != null) 6.dp else 14.dp, top = 10.dp, bottom = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Box(Modifier.size(8.dp).background(dotColor, CircleShape))
                        Text(
                            text = lastVisibleMessage,
                            modifier = Modifier.weight(1f, fill = false),
                            color = colors.toastLabel,
                            fontSize = 13.sp,
                            lineHeight = 18.sp,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (!lastActionLabel.isNullOrBlank() && onAction != null) {
                        Box(
                            modifier = Modifier
                                .widthIn(min = 48.dp)
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .semantics { contentDescription = lastActionLabel!! }
                                .clickable(role = Role.Button) { onAction() }
                                .padding(horizontal = 6.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = colors.buttonInfoFill.copy(alpha = 0.2f),
                            ) {
                                Text(
                                    text = lastActionLabel!!,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                    color = colors.toastLabel,
                                    fontSize = 12.sp,
                                    lineHeight = 16.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
