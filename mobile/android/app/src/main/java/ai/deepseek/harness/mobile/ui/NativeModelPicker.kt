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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal fun localizeModelProviderError(raw: String): String {
    val clean = raw.trim()
    if (clean.isEmpty()) return ""
    val lower = clean.lowercase()
    return when {
        "resolves no models" in lower && "catalog does not describe" in lower ->
            "该供应商尚未声明可用模型，请在供应商设置中添加模型列表"
        "has no models" in lower || "no models configured" in lower ->
            "该供应商尚未配置模型列表"
        "missing api key" in lower || ("api key" in lower && ("missing" in lower || "required" in lower || "empty" in lower)) ||
            "credential" in lower && ("missing" in lower || "not configured" in lower || "unresolved" in lower) ->
            "缺少或未配置 API Key 凭据"
        "401" in lower || "unauthorized" in lower || "invalid_api_key" in lower || "invalid api key" in lower ->
            "API Key 无效或未授权"
        "403" in lower || "forbidden" in lower ->
            "供应商拒绝访问（权限不足）"
        "econnrefused" in lower || "connection refused" in lower ->
            "无法连接到供应商接口地址"
        "timeout" in lower || "timed out" in lower ->
            "连接供应商超时"
        else -> clean
    }
}

private fun formatModelWindowBadge(model: NativeModelOption): String? {
    val ctx = model.contextWindow ?: return null
    return if (ctx >= 1_000_000L) "${ctx / 1_000_000}M 上下文"
    else if (ctx >= 1_000L) "${ctx / 1_000}K 上下文"
    else "$ctx tokens"
}

private fun effortDetailDescription(effortId: String): String = when (effortId.lowercase()) {
    "low" -> "极速响应，适合轻量问答、格式转换与快速浏览。"
    "medium" -> "速度与推演深度的日常平衡档位，适合常规编码与排查。"
    "high" -> "展开更充分的多步分析与边界自检，适合复杂重构。"
    "xhigh", "max" -> "最大化思考深度，适合架构决策、疑难故障定位与全量审阅。"
    else -> "按所选推理强度运行当前模型。"
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeModelPickerContent(
    state: NativeChatState,
    modelQuery: String,
    onModelQueryChange: (String) -> Unit,
    menuInteractive: Boolean,
    onSelectModel: (provider: String, modelId: String, effortId: String) -> Unit,
    onDrillEffort: ((NativeModelOption) -> Unit)? = null,
    onRefreshModels: () -> Unit = {},
    onOpenModelSettings: (() -> Unit)? = null,
) {
    val colors = dsh()
    if (state.modelOptions.size > 4) {
        NativeField(modelQuery, onModelQueryChange, "搜索模型名称或供应商…", leadingGlyph = NativeGlyph.Search)
    }
    if (state.modelOptions.isEmpty()) {
        if (state.modelCatalogLoading) {
            Row(
                Modifier.fillMaxWidth().padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = colors.accent)
                Text("正在读取模型目录…", color = colors.labelSecondary, fontSize = 14.sp, lineHeight = 20.sp)
            }
            return
        }
        Column(
            Modifier.fillMaxWidth().padding(4.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                "暂无可用模型",
                color = colors.labelPrimary,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
            )
            when {
                state.modelCatalogError.isNotBlank() -> {
                    Text(
                        state.modelCatalogError,
                        color = colors.error,
                        fontSize = 12.5.sp,
                        lineHeight = 18.sp,
                    )
                }
                state.modelCatalogFailures.isNotEmpty() -> {
                    state.modelCatalogFailures.forEach { failure ->
                        val title = failure.name.ifBlank { failure.id }
                        Text(
                            "$title · ${localizeModelProviderError(failure.message)}",
                            color = colors.labelSecondary,
                            fontSize = 12.5.sp,
                            lineHeight = 18.sp,
                        )
                    }
                }
                else -> {
                    Text(
                        "电脑端当前未启用可用模型，请先检查供应商接口与 API 凭据配置。",
                        color = colors.labelSecondary,
                        fontSize = 12.5.sp,
                        lineHeight = 18.sp,
                    )
                }
            }
            FlowRow(
                Modifier.fillMaxWidth().padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = colors.cardFill,
                    border = BorderStroke(0.75.dp, colors.borderL2),
                    modifier = Modifier
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(enabled = !state.offline && !state.modelCatalogLoading, role = Role.Button, onClick = onRefreshModels),
                ) {
                    Box(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), contentAlignment = Alignment.Center) {
                        Text("重新加载", color = colors.labelPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                }
                if (onOpenModelSettings != null) {
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = colors.buttonPrimaryFill,
                        modifier = Modifier
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable(role = Role.Button, onClick = onOpenModelSettings),
                    ) {
                        Box(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), contentAlignment = Alignment.Center) {
                            Text("配置模型与供应商", color = colors.labelPrimaryForeground, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
        }
        return
    }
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
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(colors.accent))
            Text(
                providerName,
                color = colors.labelTertiary,
                fontSize = 11.5.sp,
                lineHeight = 16.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
        NativeGroupCard {
            models.forEachIndexed { idx, model ->
                if (idx > 0) NativeGroupDivider()
                val isSelected = model.provider == state.modelCurrentProvider && model.id == state.modelCurrentId
                val effectiveEffort = remember(isSelected, state.modelCurrentEffort, model) {
                    if (isSelected && state.modelCurrentEffort.isNotBlank()) {
                        state.modelCurrentEffort
                    } else {
                        model.defaultEffort.takeIf { it.isNotBlank() }
                            ?: model.efforts.firstOrNull()?.id.orEmpty()
                    }
                }
                val currentEffortLabel = remember(isSelected, model, state.modelCurrentEffort) {
                    if (!isSelected) ""
                    else model.efforts.find { it.id == state.modelCurrentEffort }?.label ?: state.modelCurrentEffort
                }
                val rowInteractive = menuInteractive && model.configured
                val badgeText = listOfNotNull(
                    formatModelWindowBadge(model),
                    when (model.supportsImages) {
                        true -> "多模态"
                        false -> "纯文本"
                        null -> null
                    },
                ).joinToString(" · ")
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 54.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (isSelected) colors.navActive else Color.Transparent)
                        .alpha(if (model.configured) 1f else 0.52f)
                        .clickable(enabled = rowInteractive, role = Role.Button) {
                            if (model.efforts.isNotEmpty() && onDrillEffort != null) {
                                onDrillEffort(model)
                            } else {
                                onSelectModel(model.provider, model.id, effectiveEffort)
                            }
                        }
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            model.label,
                            color = colors.labelPrimary,
                            fontSize = 14.5.sp,
                            lineHeight = 20.sp,
                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val detailLine = listOfNotNull(
                            if (!model.configured) "未配置密钥或路由" else null,
                            badgeText.takeIf { it.isNotBlank() },
                            model.description.takeIf { it.isNotBlank() },
                        ).joinToString(" · ")
                        if (detailLine.isNotBlank()) {
                            Text(
                                detailLine,
                                color = colors.labelTertiary,
                                fontSize = 11.5.sp,
                                lineHeight = 16.sp,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (!model.configured) {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = colors.bgModule,
                            border = BorderStroke(0.5.dp, colors.borderHair),
                        ) {
                            Text(
                                "未配置",
                                Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                color = colors.labelTertiary,
                                fontSize = 11.sp,
                            )
                        }
                    } else {
                        if (isSelected && currentEffortLabel.isNotBlank()) {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = colors.accentSoft,
                            ) {
                                Text(
                                    currentEffortLabel,
                                    Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                    color = colors.accent,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        } else if (isSelected) {
                            NativeIcon(NativeGlyph.Check, tint = colors.accent, size = 15.dp)
                        }
                        if (model.efforts.isNotEmpty() && onDrillEffort != null) {
                            NativeIcon(NativeGlyph.ChevronRight, tint = colors.labelCaption, size = 14.dp)
                        }
                    }
                }
            }
        }
    }
    if (state.modelCatalogFailures.isNotEmpty()) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(colors.bgModule)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            state.modelCatalogFailures.forEach { failure ->
                val title = failure.name.ifBlank { failure.id }
                Text(
                    "$title · ${localizeModelProviderError(failure.message)}",
                    color = colors.labelTertiary,
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                )
            }
            if (onOpenModelSettings != null) {
                Text(
                    "管理模型与供应商 →",
                    Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(role = Role.Button, onClick = onOpenModelSettings)
                        .padding(vertical = 4.dp),
                    color = colors.accent,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
    Spacer(Modifier.height(4.dp))
}

@Composable
internal fun NativeModelEffortStepTwo(
    model: NativeModelOption,
    currentProvider: String,
    currentModelId: String,
    currentEffortId: String,
    menuInteractive: Boolean,
    onApply: (provider: String, modelId: String, effortId: String) -> Unit,
) {
    val colors = dsh()
    val isCurrentModel = model.provider == currentProvider && model.id == currentModelId
    val initialIdx = remember(model, currentEffortId, isCurrentModel) {
        val targetId = if (isCurrentModel && currentEffortId.isNotBlank()) currentEffortId
        else model.defaultEffort.ifBlank { model.efforts.firstOrNull()?.id.orEmpty() }
        model.efforts.indexOfFirst { it.id == targetId }.coerceAtLeast(0)
    }
    var selectedIdx by remember(model.id) { mutableIntStateOf(initialIdx) }
    val selectedEffort = model.efforts.getOrNull(selectedIdx) ?: model.efforts.first()

    if (model.description.isNotBlank()) {
        Text(
            model.description,
            color = colors.labelSecondary,
            fontSize = 13.sp,
            lineHeight = 19.sp,
        )
    }
    NativeGroupCard {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                "推理思考强度",
                color = colors.labelTertiary,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
            )
            WisleSteppedTrack(
                labels = model.efforts.map { it.label },
                activeIndex = selectedIdx,
                onSelect = { if (menuInteractive) selectedIdx = it },
            )
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.bgModule)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(Modifier.size(7.dp).clip(CircleShape).background(colors.accent))
                    Text(
                        "${selectedEffort.label} · ${selectedEffort.id.uppercase()}",
                        color = colors.labelPrimary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                Text(
                    effortDetailDescription(selectedEffort.id),
                    color = colors.labelSecondary,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
        }
    }
    NativePill(
        label = "应用 ${model.label} (${selectedEffort.label})",
        primary = true,
        enabled = menuInteractive,
        onClick = { onApply(model.provider, model.id, selectedEffort.id) },
    )
}

@Composable
internal fun NativePermissionPickerContent(
    state: NativeChatState,
    menuInteractive: Boolean,
    onSelectPermission: (String) -> Unit,
) {
    val colors = dsh()
    NativeGroupCard {
        state.permissionOptions.forEachIndexed { idx, option ->
            if (idx > 0) NativeGroupDivider(startIndent = 44.dp)
            val selected = option.id == state.permissionCurrent
            val dotColor = permissionSemanticColor(option.id, colors)
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 52.dp)
                    .padding(horizontal = 4.dp, vertical = 1.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (selected) colors.navActive else Color.Transparent)
                    .alpha(if (menuInteractive) 1f else 0.55f)
                    .clickable(enabled = menuInteractive, role = Role.Button) {
                        onSelectPermission(option.id)
                    }
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(dotColor))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        option.label,
                        color = colors.labelPrimary,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    )
                    if (option.description.isNotBlank()) {
                        Text(
                            option.description,
                            color = colors.labelTertiary,
                            fontSize = 12.sp,
                            lineHeight = 17.sp,
                        )
                    }
                }
                if (selected) {
                    NativeIcon(NativeGlyph.Check, tint = colors.accent, size = 15.dp)
                }
            }
        }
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

internal fun permissionSemanticColor(
    permissionId: String,
    colors: ai.deepseek.harness.mobile.ui.theme.DshPalette,
): Color = when (permissionId) {
    "read-only" -> colors.labelTertiary
    "auto" -> colors.buttonInfoFill
    "danger-full-access" -> colors.error
    else -> colors.success
}
