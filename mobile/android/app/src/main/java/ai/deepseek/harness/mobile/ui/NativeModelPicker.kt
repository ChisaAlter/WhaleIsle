package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeModelPickerContent(
    state: NativeChatState,
    modelQuery: String,
    onModelQueryChange: (String) -> Unit,
    menuInteractive: Boolean,
    onSelectModel: (provider: String, modelId: String, effortId: String) -> Unit,
) {
    val colors = dsh()
    NativeField(modelQuery, onModelQueryChange, "搜索模型")
    val matches = remember(state.modelOptions, modelQuery) {
        if (modelQuery.isBlank()) {
            state.modelOptions
        } else {
            state.modelOptions.filter {
                it.label.contains(modelQuery, ignoreCase = true) ||
                    it.id.contains(modelQuery, ignoreCase = true) ||
                    it.provider.contains(modelQuery, ignoreCase = true) ||
                    it.providerLabel.contains(modelQuery, ignoreCase = true)
            }
        }
    }
    if (matches.isEmpty()) {
        Text(
            "没有匹配的模型",
            Modifier.padding(12.dp),
            color = colors.labelSecondary,
            fontSize = 14.sp,
            lineHeight = 22.sp,
        )
        return
    }
    val grouped = remember(matches) {
        val map = linkedMapOf<String, MutableList<NativeModelOption>>()
        for (option in matches) {
            val groupName = option.providerLabel.ifBlank { option.provider.ifBlank { "默认提供方" } }
            map.getOrPut(groupName) { mutableListOf() }.add(option)
        }
        map
    }
    grouped.forEach { (providerName, models) ->
        Text(
            providerName,
            Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            color = colors.labelTertiary,
            fontSize = 11.sp,
            lineHeight = 16.sp,
            fontWeight = FontWeight.Medium,
        )
        models.forEach { model ->
            val isSelected = model.provider == state.modelCurrentProvider && model.id == state.modelCurrentId
            val effectiveEffort = remember(isSelected, state.modelCurrentEffort, model) {
                if (isSelected && state.modelCurrentEffort.isNotBlank()) {
                    state.modelCurrentEffort
                } else {
                    model.defaultEffort.takeIf { it.isNotBlank() }
                        ?: model.efforts.firstOrNull()?.id.orEmpty()
                }
            }
            val rowInteractive = menuInteractive && model.configured
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = if (isSelected) colors.navActive else Color.Transparent,
                border = if (isSelected) BorderStroke(1.dp, colors.navActiveAccent.copy(alpha = 0.55f)) else null,
                modifier = Modifier
                    .fillMaxWidth()
                    .alpha(if (model.configured) 1f else 0.5f),
            ) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp)) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(enabled = rowInteractive, role = Role.Button) {
                                onSelectModel(model.provider, model.id, effectiveEffort)
                            }
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(
                                model.label,
                                color = colors.labelPrimary,
                                fontSize = 14.sp,
                                lineHeight = 20.sp,
                                fontWeight = if (isSelected) FontWeight.Medium else FontWeight.Normal,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (model.description.isNotBlank()) {
                                Text(
                                    model.description,
                                    color = colors.labelTertiary,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                        if (!model.configured) {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = colors.bgLayer1,
                                border = BorderStroke(1.dp, colors.borderHair),
                            ) {
                                Text(
                                    "尚未配置",
                                    Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                    color = colors.labelTertiary,
                                    fontSize = 11.sp,
                                    lineHeight = 15.sp,
                                )
                            }
                        } else if (isSelected) {
                            NativeIcon(NativeGlyph.Check, tint = colors.buttonInfoFill)
                        }
                    }
                    if (model.efforts.isNotEmpty() && model.configured) {
                        FlowRow(
                            Modifier.fillMaxWidth().padding(top = 2.dp),
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            model.efforts.forEach { effort ->
                                val effortActive = (isSelected && effort.id == effectiveEffort) ||
                                    (!isSelected && effort.id == model.defaultEffort)
                                Box(
                                    modifier = Modifier
                                        .widthIn(min = 48.dp)
                                        .heightIn(min = 48.dp)
                                        .clip(RoundedCornerShape(10.dp))
                                        .clickable(enabled = rowInteractive, role = Role.Button) {
                                            onSelectModel(model.provider, model.id, effort.id)
                                        },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Surface(
                                        shape = RoundedCornerShape(10.dp),
                                        color = if (effortActive) colors.buttonInfoFill.copy(alpha = 0.16f) else colors.bgLayer1,
                                        border = BorderStroke(
                                            1.dp,
                                            if (effortActive) colors.buttonInfoFill else colors.borderL2,
                                        ),
                                    ) {
                                        Text(
                                            effort.label,
                                            Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                            color = if (effortActive) colors.buttonInfoFill else colors.labelSecondary,
                                            fontSize = 11.sp,
                                            lineHeight = 16.sp,
                                            fontWeight = if (effortActive) FontWeight.Medium else FontWeight.Normal,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Spacer(Modifier.height(4.dp))
}

@Composable
internal fun NativePermissionPickerContent(
    state: NativeChatState,
    picker: String,
    menuInteractive: Boolean,
    onTogglePlan: () -> Unit,
    onSelectPermission: (String) -> Unit,
) {
    val colors = dsh()
    if (picker == "tools") {
        NativeChoiceRow(
            label = if (state.planOn) "关闭 Plan" else "开启 Plan",
            enabled = menuInteractive,
            onClick = onTogglePlan,
        )
        Text(
            "权限",
            Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            color = colors.labelTertiary,
            fontSize = 12.sp,
            lineHeight = 18.sp,
        )
    }
    state.permissionOptions.forEach { option ->
        NativeChoiceRow(
            label = option.label,
            detail = option.description,
            selected = option.id == state.permissionCurrent,
            enabled = menuInteractive,
            glyph = NativeGlyph.Shield,
            onClick = { onSelectPermission(option.id) },
        )
    }
    if (state.permissionOptions.isEmpty()) {
        Text(
            "权限选项尚未载入",
            Modifier.padding(12.dp),
            color = colors.labelSecondary,
            fontSize = 14.sp,
            lineHeight = 22.sp,
        )
    }
}
