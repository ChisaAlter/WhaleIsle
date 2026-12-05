package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.remote.obj
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonObject

/**
 * Interactive ComposerTakeover card for `user-questions/request`:
 * supports permission approval (once / always / reject), plan review (approve / request changes),
 * and single/multi-select interactive Q&A with optional custom answer input.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeQuestionCard(
    state: NativeChatState,
    onAnswerQuestion: (answers: List<JsonObject>, cancelled: Boolean) -> Unit,
    onRefresh: () -> Unit,
    compactHeight: Boolean,
    maxHeight: Dp,
) {
    val question = state.question ?: return
    val colors = dsh()
    val rpcReady = question.continued || question.rpcId.isNotBlank()
    val enabled = !state.offline && !state.loading && !state.busy && state.readOnly.isBlank() && rpcReady
    val singleQuestion = question.questions.singleOrNull()
    val approvalCard = singleQuestion?.let { q ->
        q.intent?.takeIf { it.kind == "approval" }?.let { q to it }
    }
    val planReviewCard = singleQuestion?.let { q ->
        q.intent?.takeIf { it.kind == "plan-review" }?.let { q to it }
    }

    val selectedMap = remember(question.requestId) { mutableStateMapOf<String, List<String>>() }
    val customMap = remember(question.requestId) { mutableStateMapOf<String, String>() }

    val stripeColor = if (approvalCard != null) colors.warn else colors.accent
    val borderColor = if (approvalCard != null) colors.warn.copy(alpha = 0.65f) else colors.borderL2

    Surface(
        shape = RoundedCornerShape(24.dp),
        color = colors.composerSurface,
        border = BorderStroke(1.dp, borderColor),
        shadowElevation = 6.dp,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(max = maxHeight)
            .padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = if (compactHeight) 4.dp else 8.dp)
            .topSpecularRim(colors.topRim, 24.dp),
    ) {
        Column(
            Modifier.padding(horizontal = 14.dp, vertical = if (compactHeight) 8.dp else 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)).background(stripeColor))

            Column(
                Modifier
                    .weight(1f, fill = false)
                    .then(if (compactHeight) Modifier.heightIn(max = 160.dp) else Modifier)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (approvalCard != null) {
                    val (first, singleIntent) = approvalCard
                    val title = singleIntent.displayQuestion.ifBlank { first.question.ifBlank { "需要权限审批" } }
                    val detail = singleIntent.displayDetail.ifBlank { first.detail }
                    Text(
                        title,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.labelPrimary,
                        fontSize = 14.5.sp,
                        lineHeight = 22.sp,
                    )
                    if (detail.isNotBlank()) {
                        Text(
                            detail,
                            color = colors.labelSecondary,
                            fontSize = 13.sp,
                            lineHeight = 20.sp,
                        )
                    }
                } else if (planReviewCard != null) {
                    val (first, _) = planReviewCard
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(colors.accentSoft)
                                .padding(horizontal = 8.dp, vertical = 3.dp),
                        ) {
                            Text(
                                "执行计划待审阅",
                                color = colors.accent,
                                fontSize = 11.5.sp,
                                lineHeight = 16.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                    if (first.question.isNotBlank()) {
                        Text(
                            first.question,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.labelPrimary,
                            fontSize = 14.5.sp,
                            lineHeight = 22.sp,
                        )
                    }
                    if (first.detail.isNotBlank()) {
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(colors.bgModule)
                                .border(0.75.dp, colors.borderHair, RoundedCornerShape(12.dp))
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                        ) {
                            NativeMarkdown(
                                text = first.detail,
                                instanceKey = "plan-review:${question.requestId}",
                                streaming = false,
                            )
                        }
                    }
                } else {
                    question.questions.forEachIndexed { qIdx, item ->
                        if (qIdx > 0) {
                            Box(Modifier.fillMaxWidth().height(0.5.dp).background(colors.borderHair))
                        }
                        if (item.header.isNotBlank()) {
                            Box(
                                Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(colors.accentSoft)
                                    .padding(horizontal = 8.dp, vertical = 2.dp),
                            ) {
                                Text(
                                    item.header,
                                    color = colors.accent,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                        Text(
                            item.question.ifBlank { "请选择回答" },
                            fontWeight = FontWeight.SemiBold,
                            color = colors.labelPrimary,
                            fontSize = 14.5.sp,
                            lineHeight = 22.sp,
                        )
                        if (item.detail.isNotBlank()) {
                            Text(
                                item.detail,
                                color = colors.labelSecondary,
                                fontSize = 12.5.sp,
                                lineHeight = 18.sp,
                            )
                        }
                        val chosen = selectedMap[item.id].orEmpty()
                        item.options.forEach { option ->
                            val isSelected = option.label in chosen
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = if (isSelected) colors.accentSoft else colors.bgLayer1,
                                border = BorderStroke(
                                    width = if (isSelected) 1.dp else 0.75.dp,
                                    color = if (isSelected) colors.accent.copy(alpha = 0.55f) else colors.borderL1,
                                ),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable(enabled = enabled, role = if (item.multiSelect) Role.Checkbox else Role.RadioButton) {
                                        if (item.multiSelect) {
                                            val current = selectedMap[item.id].orEmpty()
                                            selectedMap[item.id] = if (option.label in current) current - option.label else current + option.label
                                        } else {
                                            selectedMap[item.id] = listOf(option.label)
                                        }
                                    },
                            ) {
                                Row(
                                    Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 48.dp)
                                        .padding(horizontal = 12.dp, vertical = 9.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    if (item.multiSelect) {
                                        WisleCheckbox(checked = isSelected, onCheckedChange = null, minTouchTarget = 20.dp)
                                    } else {
                                        Box(
                                            Modifier
                                                .size(18.dp)
                                                .clip(CircleShape)
                                                .border(
                                                    1.5.dp,
                                                    if (isSelected) colors.accent else colors.borderL3,
                                                    CircleShape,
                                                ),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            if (isSelected) {
                                                Box(Modifier.size(9.dp).clip(CircleShape).background(colors.accent))
                                            }
                                        }
                                    }
                                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                        Text(
                                            option.label,
                                            color = colors.labelPrimary,
                                            fontSize = 13.5.sp,
                                            lineHeight = 19.sp,
                                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                                        )
                                        if (option.description.isNotBlank()) {
                                            Text(
                                                option.description,
                                                color = colors.labelSecondary,
                                                fontSize = 12.sp,
                                                lineHeight = 17.sp,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                        NativeField(
                            value = customMap[item.id].orEmpty(),
                            onValueChange = { customMap[item.id] = it },
                            label = "其他补充说明（可选）",
                            enabled = enabled,
                        )
                    }
                }

                if (question.error.isNotBlank()) {
                    Text(question.error, color = colors.error, fontSize = 13.sp, lineHeight = 20.sp)
                }
                if (!rpcReady) {
                    Text(
                        "正在同步电脑端交互通道；若持续未就绪，请点击刷新会话。",
                        color = colors.labelSecondary,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                    )
                }
            }

            if (!rpcReady) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(
                        onClick = onRefresh,
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, colors.borderL2),
                        modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                    ) { Text("刷新会话", fontSize = 14.sp, color = colors.labelPrimary) }
                }
            } else if (approvalCard != null) {
                val (first, singleIntent) = approvalCard
                val actions = buildList {
                    add(Triple(singleIntent.displayApprove.ifBlank { singleIntent.approve }.ifBlank { "允许一次" }, singleIntent.approve, true))
                    if (singleIntent.always.isNotBlank()) {
                        add(Triple("始终允许", singleIntent.always, false))
                    }
                    add(Triple("拒绝", singleIntent.reject, false))
                }
                val renderAction: @Composable (Triple<String, String, Boolean>) -> Unit = { (label, value, primary) ->
                    val onClick = {
                        onAnswerQuestion(listOf(obj("id" to first.id, "selected" to listOf(value))), false)
                    }
                    if (primary) {
                        Button(
                            onClick = onClick,
                            enabled = enabled,
                            shape = RoundedCornerShape(16.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = colors.buttonPrimaryFill,
                                contentColor = colors.labelPrimaryForeground,
                            ),
                            modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                        ) { Text(label, fontSize = 14.sp, lineHeight = 20.sp) }
                    } else {
                        OutlinedButton(
                            onClick = onClick,
                            enabled = enabled,
                            shape = RoundedCornerShape(16.dp),
                            border = BorderStroke(1.dp, colors.borderL2),
                            modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                        ) { Text(label, fontSize = 14.sp, lineHeight = 20.sp, color = colors.labelPrimary) }
                    }
                }
                if (compactHeight) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(actions.size) { idx -> renderAction(actions[idx]) }
                    }
                } else {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        actions.forEach { renderAction(it) }
                    }
                }
            } else if (planReviewCard != null) {
                val (first, singleIntent) = planReviewCard
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Button(
                        onClick = {
                            onAnswerQuestion(listOf(obj("id" to first.id, "selected" to listOf(singleIntent.approve))), false)
                        },
                        enabled = enabled,
                        shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.buttonPrimaryFill,
                            contentColor = colors.labelPrimaryForeground,
                        ),
                        modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                    ) { Text("批准执行计划", fontSize = 14.sp, lineHeight = 20.sp) }
                    if (!question.continued) {
                        OutlinedButton(
                            onClick = { onAnswerQuestion(emptyList(), true) },
                            enabled = enabled,
                            shape = RoundedCornerShape(16.dp),
                            border = BorderStroke(1.dp, colors.borderL2),
                            modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                        ) { Text("要求修改", fontSize = 14.sp, lineHeight = 20.sp, color = colors.labelPrimary) }
                    }
                }
            } else {
                val canSubmit = question.questions.isNotEmpty() && question.questions.all { q ->
                    selectedMap[q.id].orEmpty().isNotEmpty() || customMap[q.id].orEmpty().trim().isNotEmpty()
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Button(
                        onClick = {
                            val batch = question.questions.map { q ->
                                val custom = customMap[q.id].orEmpty().trim()
                                val picked = selectedMap[q.id].orEmpty()
                                if (custom.isNotEmpty()) {
                                    obj("id" to q.id, "selected" to picked, "custom" to custom)
                                } else {
                                    obj("id" to q.id, "selected" to picked)
                                }
                            }
                            onAnswerQuestion(batch, false)
                        },
                        enabled = enabled && canSubmit,
                        shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.buttonPrimaryFill,
                            contentColor = colors.labelPrimaryForeground,
                        ),
                        modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                    ) { Text("提交回答", fontSize = 14.sp, lineHeight = 20.sp) }
                    OutlinedButton(
                        onClick = {
                            if (question.continued) {
                                val emptyBatch = question.questions.map { q ->
                                    obj("id" to q.id, "selected" to emptyList<String>())
                                }
                                onAnswerQuestion(emptyBatch, false)
                            } else {
                                onAnswerQuestion(emptyList(), true)
                            }
                        },
                        enabled = enabled,
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, colors.borderL2),
                        modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                    ) {
                        Text(
                            if (question.continued) "跳过" else "取消",
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            color = colors.labelPrimary,
                        )
                    }
                }
            }
        }
    }
}
