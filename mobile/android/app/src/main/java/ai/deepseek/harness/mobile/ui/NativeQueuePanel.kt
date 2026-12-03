package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun NativeQueuePanel(
    queue: List<NativeQueuedMessage>,
    running: Boolean,
    available: Boolean,
    feedback: String = "",
    onAction: (kind: String, id: String, text: String) -> Unit,
) {
    if (queue.isEmpty()) return
    val colors = dsh()
    var expanded by rememberSaveable { mutableStateOf(false) }
    var editingId by rememberSaveable { mutableStateOf("") }
    var editedText by rememberSaveable { mutableStateOf("") }
    var draftOwner by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf(false) }
    var submitError by remember(editingId) { mutableStateOf("") }
    val editing = queue.firstOrNull { it.id == editingId }
    val reducedMotion = reduceMotion()
    val chevronAngle by animateFloatAsState(
        targetValue = if (expanded) 180f else 0f,
        animationSpec = tween(durationMillis = if (reducedMotion) 0 else 180),
        label = "queueChevron",
    )
    LaunchedEffect(editingId, editing?.id) {
        if (editingId.isNotBlank() && editing == null) { editingId = ""; submitted = false; submitError = "" }
    }
    LaunchedEffect(editing?.text, available, submitted) {
        // A failed or uncertain write keeps the editor and its text. Close only after server truth agrees.
        if (submitted && available && editing?.text == editedText) { editingId = ""; submitted = false; submitError = "" }
    }
    LaunchedEffect(feedback, submitted) {
        if (submitted && feedback.isNotBlank()) submitError = feedback
    }

    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(colors.bgLayer1)
            .border(1.dp, colors.borderHair, RoundedCornerShape(14.dp)),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button) { expanded = !expanded }
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                if (expanded) "收起待发送消息（${queue.size}）" else "待发送消息（${queue.size}）",
                Modifier.weight(1f),
                color = colors.labelSecondary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.Medium,
            )
            Box(Modifier.graphicsLayer { rotationZ = chevronAngle }) {
                NativeIcon(NativeGlyph.Down, tint = colors.labelTertiary)
            }
        }
        if (expanded) {
            val visibleItems = queue.take(3)
            Column(
                Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                visibleItems.forEach { item ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(colors.bgModule)
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                    ) {
                        Text(
                            if (item.target == "next-step") "当前回复中的下一步" else "下一轮回复",
                            color = colors.labelTertiary,
                            fontSize = 11.sp,
                            lineHeight = 16.sp,
                        )
                        Text(
                            item.text.ifBlank { if (item.hasAttachments) "附件消息" else "空消息" },
                            Modifier.fillMaxWidth().padding(top = 2.dp),
                            color = colors.labelPrimary,
                            fontSize = 13.sp,
                            lineHeight = 19.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (item.hasAttachments) {
                            Text(
                                "含附件，无法只编辑文字。转入当前回复会带上附件。",
                                Modifier.padding(top = 2.dp),
                                color = colors.labelTertiary,
                                fontSize = 11.sp,
                                lineHeight = 16.sp,
                            )
                        }
                        Row(Modifier.fillMaxWidth()) {
                            Box(Modifier.weight(1f)) {
                                NativeChoiceRow(
                                    "编辑",
                                    enabled = available && item.editable && !item.hasAttachments,
                                    onClick = {
                                        if (available && item.editable && !item.hasAttachments) {
                                            editingId = item.id
                                            if (draftOwner != item.id) editedText = item.text
                                            draftOwner = item.id
                                            submitted = false
                                        }
                                    },
                                )
                            }
                            Box(Modifier.weight(1f)) {
                                NativeChoiceRow(
                                    "删除",
                                    danger = true,
                                    enabled = available,
                                    onClick = { if (available) onAction("remove", item.id, "") },
                                )
                            }
                        }
                        if (item.target == "next-turn" && running) {
                            NativeChoiceRow(
                                "发送到当前回复",
                                enabled = available,
                                onClick = { if (available && running) onAction("steer", item.id, "") },
                            )
                        }
                    }
                }
                if (queue.size > 3) {
                    Text(
                        "还有 ${queue.size - 3} 条待发送消息",
                        Modifier.padding(horizontal = 6.dp),
                        color = colors.labelTertiary,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                    )
                }
            }
        }
    }

    if (editing != null) {
        val canEdit = available && editing.editable && !editing.hasAttachments
        val focusRequester = remember(editing.id) { FocusRequester() }
        val keyboard = LocalSoftwareKeyboardController.current
        val localBlockingReason = when {
            !available -> "连接或同步恢复后可保存。"
            !editing.editable || editing.hasAttachments -> "该消息含非文本内容，无法编辑。"
            else -> ""
        }
        NativeDialog(
            title = "编辑待发送消息",
            onDismiss = { editingId = ""; submitted = false; submitError = "" },
            feedback = submitError.ifBlank { localBlockingReason },
            feedbackHint = "修改待发送内容后点击保存。",
            actions = {
                NativePill("保存修改", primary = true, enabled = canEdit && editedText.isNotBlank(), onClick = {
                    if (canEdit && editedText.isNotBlank()) {
                        submitError = ""
                        submitted = true
                        onAction("edit", editing.id, editedText)
                    }
                })
            },
        ) {
            LaunchedEffect(editing.id) {
                focusRequester.requestFocus()
                keyboard?.show()
            }
            Text("消息内容", color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
            BasicTextField(
                value = editedText,
                onValueChange = { editedText = it; submitted = false; submitError = "" },
                enabled = canEdit,
                minLines = 3,
                maxLines = 8,
                textStyle = TextStyle(color = colors.labelPrimary, fontSize = 16.sp, lineHeight = 24.sp),
                cursorBrush = SolidColor(colors.buttonInfoFill),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 96.dp)
                    .focusRequester(focusRequester)
                    .clip(RoundedCornerShape(8.dp))
                    .background(colors.bgBase)
                    .border(1.dp, colors.borderL2, RoundedCornerShape(8.dp))
                    .padding(12.dp)
                    .semantics { contentDescription = "待发送消息内容" },
            )
            if (!available) Text("连接或同步恢复后可保存。", color = colors.labelTertiary, fontSize = 12.sp, lineHeight = 18.sp)
            if (!editing.editable || editing.hasAttachments) Text("该消息含非文本内容，无法编辑。", color = colors.labelTertiary, fontSize = 12.sp, lineHeight = 18.sp)
        }
    }
}
