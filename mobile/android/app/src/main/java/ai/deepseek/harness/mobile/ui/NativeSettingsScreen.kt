package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.DshViewModel
import ai.deepseek.harness.mobile.Route
import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.abs
import kotlinx.serialization.json.*

internal data class SettingsSection(
    val id: String,
    val title: String,
    val detail: String,
    val glyph: NativeGlyph = NativeGlyph.Settings,
    val groupTitle: String = "",
)

internal val settingsSections = listOf(
    SettingsSection("devices", "电脑与连接", "配对新电脑、切换电脑、重新连接、移除保存的设备", NativeGlyph.Monitor, "连接与账号"),
    SettingsSection("wisle-account", "Wisle 账号与云空间", "登录态、订阅算力、沙箱规格、Space 切换与退出登录", NativeGlyph.Cloud, "连接与账号"),
    SettingsSection("account", "DeepSeek 账号", "DeepSeek 模型、余额、搜索与充值", NativeGlyph.Spark, "连接与账号"),
    SettingsSection("appearance", "外观与排版", "颜色主题、消息字号、流光动效与紧凑排版", NativeGlyph.Palette, "偏好与交互"),
    SettingsSection("conversation", "对话与输入", "思考过程、Enter 发送，及电脑默认权限与自定义指令", NativeGlyph.Chat, "偏好与交互"),
    SettingsSection("models", "当前会话模型与权限", "会话模型、思考强度、权限、Plan 与电脑默认模型", NativeGlyph.Cpu, "偏好与交互"),
    SettingsSection("presets", "智能体预设", "选择电脑端默认智能体预设与新建会话默认预设", NativeGlyph.Spark, "偏好与交互"),
    SettingsSection("providers", "模型与供应商", "管理供应商接口地址、模型列表与 API Key 凭据", NativeGlyph.Settings, "模型与扩展"),
    SettingsSection("mcp", "MCP 服务器", "连接状态、OAuth 授权、工具、添加与测试", NativeGlyph.Plug, "模型与扩展"),
    SettingsSection("skills", "技能", "本地技能管理与在线技能库搜索安装", NativeGlyph.Spark, "模型与扩展"),
    SettingsSection("plugins", "插件", "插件包安装与启用、运行状态", NativeGlyph.Puzzle, "模型与扩展"),
    SettingsSection("settings", "电脑全部设置", "查看并修改电脑端全部高级命名空间与凭据", NativeGlyph.Settings, "模型与扩展"),
    SettingsSection("archived", "归档会话", "查看、恢复和删除电脑上的归档对话", NativeGlyph.Archive, "数据与用量"),
    SettingsSection("usage", "当前会话用量", "输入、输出、缓存命中率与 token 统计", NativeGlyph.Chart, "数据与用量"),
    SettingsSection("about", "关于", "应用版本、连接与数据说明", NativeGlyph.Info, "关于"),
)

private val SETTINGS_GROUP_ORDER = listOf("连接与账号", "偏好与交互", "模型与扩展", "数据与用量", "关于")
private val DESKTOP_DELEGATED_SECTIONS = setOf("account", "settings", "mcp", "skills", "plugins")
private val HOST_BACKED_SETTINGS_SECTIONS = setOf("conversation", "models", "providers", "presets")

/** A compact navigation list becomes focused settings pages on a portrait phone. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeSettingsScreen(vm: DshViewModel, onClose: () -> Unit) {
    val colors = dsh()
    val preferences = LocalMobilePreferences.current
    val keyboard = LocalSoftwareKeyboardController.current
    val ime = WindowInsets.ime.getBottom(androidx.compose.ui.platform.LocalDensity.current) > 0
    val section = vm.settingsSection
    var query by rememberSaveable { mutableStateOf("") }
    var modelQuery by rememberSaveable { mutableStateOf("") }
    var chosenModel by remember { mutableStateOf<NativeModelOption?>(null) }
    var removing by remember { mutableStateOf("") }
    var deleting by remember { mutableStateOf<NativeSession?>(null) }
    var iceDraft by rememberSaveable(vm.iceConfigJson) { mutableStateOf(vm.iceConfigJson) }
    var iceFeedback by remember { mutableStateOf("") }
    var iceFeedbackError by remember { mutableStateOf(false) }
    val available = vm.route == Route.Chat && !vm.chat.offline && !vm.chat.loading && !vm.panelBusy
    val currentEditable = available && !vm.chat.busy && vm.chat.readOnly.isBlank() && vm.chat.sessionId.isNotBlank()
    val scroll = rememberScrollState()
    LaunchedEffect(section, chosenModel?.id) { scroll.scrollTo(0) }
    LaunchedEffect(section) { vm.clearHostSettingsFeedback() }
    LaunchedEffect(section, vm.route, vm.chat.offline, vm.chat.loading) {
        if (vm.route == Route.Chat && !vm.chat.offline && !vm.chat.loading && section in HOST_BACKED_SETTINGS_SECTIONS) {
            vm.loadHostSettings()
            if (section == "presets") vm.ensureAgentPresetsLoaded()
        }
    }
    fun closeSettings() { vm.settingsSection = ""; onClose() }
    fun back() { if (ime) keyboard?.hide() else if (chosenModel != null) chosenModel = null else if (section.isNotBlank()) vm.settingsSection = "" else closeSettings() }
    BackHandler(onBack = ::back)
    Surface(Modifier.fillMaxSize(), color = colors.bgBase) {
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.union(WindowInsets.ime))) {
            Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                NativeIconButton(NativeGlyph.Back, if (section.isBlank()) "返回" else "返回设置", ::back, tint = colors.labelSecondary)
                Text(
                    if (chosenModel != null) "思考强度" else settingsSections.find { it.id == section }?.title ?: "设置",
                    Modifier.weight(1f),
                    color = colors.labelPrimary,
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                NativeIconButton(NativeGlyph.Close, "关闭设置", ::closeSettings, tint = colors.labelSecondary)
            }
            Box(Modifier.fillMaxWidth().height(0.5.dp).background(colors.borderHair))
            Column(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(scroll)
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (section.isBlank()) {
                    NativeField(query, { query = it }, "搜索设置", leadingGlyph = NativeGlyph.Search)
                    val matches = settingsSections.filter { query.isBlank() || (it.title + it.detail).contains(query.trim(), true) }
                    if (matches.isEmpty()) {
                        SettingsNote("没有匹配的设置")
                    } else {
                        val grouped = SETTINGS_GROUP_ORDER.mapNotNull { title ->
                            val items = matches.filter { it.groupTitle == title }
                            if (items.isEmpty()) null else title to items
                        }
                        grouped.forEach { (groupTitle, items) ->
                            NativeSectionHeader(groupTitle)
                            NativeGroupCard {
                                items.forEachIndexed { idx, item ->
                                    if (idx > 0) NativeGroupDivider(startIndent = 52.dp)
                                    val detail = if (item.id == "wisle-account") {
                                        val sub = vm.cloudBillingSummary?.account?.subscription
                                        if (vm.cloudSession != null && sub != null) {
                                            val tier = formatSubscriptionPlanTier(sub)
                                            val quota = if (sub.planId.equals("free", ignoreCase = true) && sub.enforcementEnabled) {
                                                "云沙箱 0 分钟"
                                            } else {
                                                "剩余 ${sub.remainingComputeMinutes} 分钟"
                                            }
                                            "$tier · $quota · ${item.detail}"
                                        } else {
                                            item.detail
                                        }
                                    } else {
                                        item.detail
                                    }
                                    NativeChoiceRow(
                                        label = item.title,
                                        detail = detail,
                                        glyph = item.glyph,
                                        iconBadge = true,
                                        enabled = item.id !in DESKTOP_DELEGATED_SECTIONS || available,
                                        showChevron = true,
                                        onClick = {
                                            keyboard?.hide()
                                            if (item.id in DESKTOP_DELEGATED_SECTIONS) vm.openDesktop(item.id, returnTo = "settings")
                                            else vm.settingsSection = item.id
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
                when (section) {
                    "wisle-account" -> WisleAccountSettingsSection(vm)
                    "devices" -> {
                        NativeGroupCard {
                            NativeChoiceRow("配对新电脑", detail = "扫描二维码或粘贴桌面端的配对链接", glyph = NativeGlyph.Plus, showChevron = true, onClick = vm::beginPairing)
                        }
                        if (vm.route == Route.Chat) {
                            val modeLabel = vm.transportMode?.displayLabel ?: if (vm.chat.offline) "连接已断开" else "正在协商"
                            NativeSectionHeader("当前传输方式 · $modeLabel")
                        }
                        if (vm.computers.isEmpty()) {
                            SettingsNote("尚未保存电脑。配对成功后会在这里显示。")
                        } else {
                            NativeSectionHeader("已保存电脑")
                            vm.computers.sortedByDescending { it.savedAt }.forEach { computer ->
                                val current = vm.selectedComputerId == computer.serverId && vm.route == Route.Chat
                                val hint = if (current) "" else vm.computerConnectionHints[computer.serverId].orEmpty()
                                val endpointLabel = listOfNotNull(
                                    computer.lanEndpoints.firstOrNull()?.let { "LAN $it" },
                                    computer.relayEndpoint.takeIf { it.isNotBlank() },
                                ).joinToString(" / ")
                                val modePrefix = when {
                                    current && vm.chat.offline -> "连接已断开"
                                    current -> {
                                        val label = vm.transportMode?.displayLabel
                                        if (label != null) "当前电脑 · $label" else "当前电脑"
                                    }
                                    else -> hint
                                }
                                val detailText = listOf(modePrefix, endpointLabel).filter { it.isNotBlank() }.joinToString(" · ")
                                val connectComputer = {
                                    if (vm.connecting && vm.autoConnecting) vm.leaveComputer()
                                    vm.reopenComputer(computer.serverId)
                                }
                                NativeGroupCard {
                                    NativeChoiceRow(
                                        computer.computerName.ifBlank { "我的电脑" },
                                        selected = current,
                                        detail = detailText,
                                        glyph = NativeGlyph.Monitor,
                                        onClick = connectComputer,
                                    )
                                    NativeGroupDivider()
                                    Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), horizontalArrangement = Arrangement.End) {
                                        TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = connectComputer) { Text(if (current) "重新连接" else "连接") }
                                        TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = { removing = computer.serverId }) { Text("移除", color = colors.error) }
                                    }
                                }
                            }
                        }
                        if (vm.route == Route.Chat) {
                            NativeGroupCard {
                                NativeChoiceRow("同步目录与会话", glyph = NativeGlyph.Refresh, enabled = !vm.chat.offline && !vm.chat.loading, onClick = vm::onForeground)
                                NativeGroupDivider(startIndent = 44.dp)
                                NativeChoiceRow("断开当前电脑", detail = "保留配对和草稿，稍后可继续连接", glyph = NativeGlyph.Close, danger = true, onClick = vm::leaveComputer)
                            }
                        }
                        NativeSectionHeader("STUN / TURN 服务器（可选）")
                        SettingsNote("留空时优先局域网直连，公网自动使用默认公共 STUN 尝试 P2P 直连。可填写 stun:/turn: 地址或 JSON 数组（凭据加密保存在本机），重新连接后生效。")
                        NativeField(
                            value = iceDraft,
                            onValueChange = { iceDraft = it; iceFeedback = ""; iceFeedbackError = false },
                            label = "ICE 配置（stun:/turn: 地址或 JSON 数组）",
                            minLines = 2,
                        )
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            if (vm.iceConfigJson.isNotBlank() || iceDraft.isNotBlank()) {
                                TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = {
                                    iceDraft = ""
                                    vm.saveIceConfig("")
                                    iceFeedback = "已恢复默认公共 STUN 配置"
                                    iceFeedbackError = false
                                }) { Text("恢复默认") }
                            }
                            TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = {
                                val err = vm.saveIceConfig(iceDraft)
                                if (err == null) {
                                    iceDraft = vm.iceConfigJson
                                    iceFeedback = if (vm.iceConfigJson.isBlank()) "已恢复默认公共 STUN 配置" else "已保存 STUN/TURN 配置（重新连接后生效）"
                                    iceFeedbackError = false
                                } else {
                                    iceFeedback = err
                                    iceFeedbackError = true
                                }
                            }) { Text("保存配置") }
                        }
                        if (iceFeedback.isNotBlank()) {
                            Text(
                                iceFeedback,
                                Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
                                color = if (iceFeedbackError) colors.error else colors.labelSecondary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                            )
                        }
                    }
                    "appearance" -> {
                        NativeSectionHeader("外观与色盘")
                        NativeGroupCard {
                            Column(
                                Modifier.fillMaxWidth().padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                Text("颜色模式", color = colors.labelSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                                WisleSegmentedControl(
                                    options = listOf("system" to "跟随系统", "light" to "浅色", "dark" to "深色"),
                                    selectedKey = vm.scheme.ifBlank { "system" },
                                    onSelect = vm::persistScheme,
                                )
                                if (preferences != null) {
                                    Text("质感色盘", color = colors.labelSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                                    WisleSegmentedControl(
                                        options = listOf("claude" to "暖纸", "wisle" to "丝缎", "slate" to "石墨"),
                                        selectedKey = preferences.paletteFamily,
                                        onSelect = preferences::updatePaletteFamily,
                                    )
                                }
                            }
                        }
                        if (preferences != null) {
                            val proseIndex = nearestProseScaleIndex(preferences.messageScale)
                            NativeSectionHeader("正文字号缩放")
                            NativeGroupCard {
                                Column(
                                    Modifier.fillMaxWidth().padding(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Row(
                                        Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Text(
                                            "实时调节对话正文字级与行距",
                                            color = colors.labelSecondary,
                                            fontSize = 12.sp,
                                        )
                                        Text(
                                            PROSE_SCALE_LABELS[proseIndex],
                                            color = colors.accent,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.SemiBold,
                                        )
                                    }
                                    WisleSteppedTrack(
                                        labels = PROSE_SCALE_LABELS,
                                        activeIndex = proseIndex,
                                        onSelect = preferences::updateProseScaleIndex,
                                    )
                                    Column(
                                        Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(12.dp))
                                            .background(colors.bgModule)
                                            .padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                                            Surface(
                                                shape = RoundedCornerShape(16.dp),
                                                color = colors.bubble,
                                                border = BorderStroke(0.5.dp, colors.borderL1),
                                            ) {
                                                Text(
                                                    "帮我检查这个页面的排版对比。",
                                                    Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                                                    color = colors.labelPrimary,
                                                    fontSize = (15 * preferences.messageScale).sp,
                                                    lineHeight = (24 * preferences.messageScale).sp,
                                                )
                                            }
                                        }
                                        Text(
                                            "已按暖纸双层材质调校文字对比与呼吸留白。",
                                            color = colors.labelPrimary,
                                            fontSize = (15 * preferences.messageScale).sp,
                                            lineHeight = (24 * preferences.messageScale).sp,
                                        )
                                    }
                                }
                            }
                            SettingsNote("消息字号只调整这台手机的正文、表格和代码，继续尊重系统字体大小。")
                            NativeSectionHeader("排版与动效")
                            NativeGroupCard {
                                SettingsToggle(
                                    "输入框流光边框",
                                    "回复生成期间高亮渐变边框；关闭后改为静态边框",
                                    preferences.composerBeam,
                                    preferences::updateComposerBeam,
                                )
                                NativeGroupDivider()
                                SettingsToggle(
                                    "自动折叠思考与工具过程",
                                    "回复完成后默认收起思考与工具详情",
                                    preferences.autoCollapseProcess,
                                    preferences::updateAutoCollapseProcess,
                                )
                                NativeGroupDivider()
                                SettingsToggle(
                                    "紧凑消息间距",
                                    "缩小对话气泡间距，同屏显示更多内容",
                                    preferences.compactMessages,
                                    preferences::updateCompactMessages,
                                )
                            }
                        }
                    }
                    "conversation" -> {
                        if (preferences != null) {
                            NativeSectionHeader("阅读与输入（本机）")
                            NativeGroupCard {
                                SettingsToggle("显示思考过程", "收起后仍保留原始会话内容", preferences.showReasoning, preferences::updateShowReasoning)
                                NativeGroupDivider()
                                SettingsToggle("默认展开工具详情", "显示工具参数和返回内容，仍可逐项收起", preferences.expandToolDetails, preferences::updateExpandToolDetails)
                                NativeGroupDivider()
                                SettingsToggle("Enter 发送消息", "关闭时 Enter 换行；开启后 Shift+Enter 仍换行", preferences.sendWithEnter, preferences::updateSendWithEnter)
                            }
                            NativeSectionHeader("回复进行中发送消息")
                            NativeGroupCard {
                                NativeChoiceRow("排队，完成当前回复后发送", selected = preferences.runningSendMode == "queue", onClick = { preferences.updateRunningSendMode("queue") })
                                NativeGroupDivider()
                                NativeChoiceRow("发送到当前回复", detail = "把新消息交给正在进行的回复", selected = preferences.runningSendMode == "steer", onClick = { preferences.updateRunningSendMode("steer") })
                            }
                        }
                        HostConversationSettingsSection(vm, available)
                    }
                    "models" -> HostSessionModelsAndPermissionsSection(
                        vm = vm,
                        available = available,
                        currentEditable = currentEditable,
                        modelQuery = modelQuery,
                        onModelQueryChange = { modelQuery = it },
                        chosenModel = chosenModel,
                        onChooseModel = { chosenModel = it },
                    )
                    "presets" -> HostPresetsSettingsSection(vm, available)
                    "providers" -> HostProvidersSettingsSection(vm, available)
                    "archived" -> {
                        val rows = vm.allSessions.filter { it.archived }
                        if (vm.route != Route.Chat) SettingsNote("连接电脑后查看归档会话。")
                        else if (rows.isEmpty()) SettingsNote(if (vm.chat.offline) "连接已断开，恢复后可同步归档。" else "没有归档会话。")
                        rows.forEach { row ->
                            val summary = listOf(row.workspace, row.cwd).filter { it.isNotBlank() }.distinct().joinToString(" · ")
                            NativeGroupCard {
                                Column(
                                    Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Text(
                                        row.title.ifBlank { "未命名会话" },
                                        color = colors.labelPrimary,
                                        fontSize = 14.sp,
                                        lineHeight = 22.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    if (summary.isNotBlank()) {
                                        Text(
                                            summary,
                                            color = colors.labelTertiary,
                                            fontSize = 12.sp,
                                            lineHeight = 18.sp,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                        TextButton(
                                            enabled = available,
                                            modifier = Modifier.heightIn(min = 48.dp),
                                            onClick = { vm.sessionAction("workspace.unarchiveSession", row) },
                                        ) { Text("恢复") }
                                        TextButton(
                                            enabled = available,
                                            modifier = Modifier.heightIn(min = 48.dp),
                                            onClick = { deleting = row },
                                        ) { Text("永久删除", color = colors.error) }
                                    }
                                }
                            }
                        }
                    }
                    "usage" -> {
                        val usage = vm.chat.usage
                        SettingsNote("当前会话记录中的 token 用量；不代表账户账单或余额。")
                        if (usage == null) {
                            SettingsNote(if (vm.route == Route.Chat) "电脑尚未提供当前会话的用量数据。" else "连接电脑后查看当前会话用量。")
                        } else {
                            val totalTokens = usage.input + usage.output
                            val cacheDenominator = usage.input + usage.cacheRead + usage.cacheWrite
                            val cacheFraction = if (cacheDenominator > 0L) (usage.cacheRead.toFloat() / cacheDenominator.toFloat()).coerceIn(0f, 1f) else 0f
                            val cacheHitPct = if (cacheDenominator > 0L) (cacheFraction * 100f).toInt() else null
                            NativeSectionHeader("${vm.chat.title} · 共 ${formatTokenCount(totalTokens)} tokens")
                            NativeGroupCard {
                                Row(
                                    Modifier.fillMaxWidth().padding(16.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                                ) {
                                    WisleDonutGauge(
                                        fraction = cacheFraction,
                                        centerText = if (cacheHitPct != null) "$cacheHitPct%" else "—",
                                        subLabel = "缓存命中率",
                                    )
                                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(
                                            "输入 · ${formatTokenCount(usage.input)}",
                                            color = colors.labelPrimary,
                                            fontSize = 13.5.sp,
                                            style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
                                        )
                                        Text(
                                            "输出 · ${formatTokenCount(usage.output)}",
                                            color = colors.labelPrimary,
                                            fontSize = 13.5.sp,
                                            style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
                                        )
                                        Text(
                                            "缓存读取 · ${formatTokenCount(usage.cacheRead)}",
                                            color = colors.labelSecondary,
                                            fontSize = 12.5.sp,
                                            style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
                                        )
                                        Text(
                                            "缓存写入 · ${formatTokenCount(usage.cacheWrite)}",
                                            color = colors.labelSecondary,
                                            fontSize = 12.5.sp,
                                            style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
                                        )
                                    }
                                }
                            }
                            if (vm.chat.offline) SettingsNote("连接已断开，显示上次同步的数据。")
                        }
                    }
                    "about" -> {
                        val context = LocalContext.current
                        val version = remember(context) { context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty() }
                        NativeGroupCard {
                            Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                WhaleWordmark(compact = true)
                                Text("Wisle（鲸屿） $version", color = colors.labelPrimary, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                                Text("Android 原生客户端 · 竖屏布局", color = colors.labelTertiary, fontSize = 12.sp, lineHeight = 18.sp)
                            }
                        }
                        NativeSectionHeader("连接与数据")
                        NativeGroupCard {
                            Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("配对凭据与文字草稿加密保存在本机。手机通过端到端加密连接电脑，已配对的电脑使用保存凭据重连。", color = colors.labelSecondary, fontSize = 13.sp, lineHeight = 20.sp)
                                Text("手机与电脑共用会话。显示偏好只影响本机；更换或移除配对不会删除电脑上的会话与文件。", color = colors.labelTertiary, fontSize = 12.sp, lineHeight = 18.sp)
                            }
                        }
                        NativeSectionHeader("电脑端功能")
                        NativeGroupCard {
                            Column(Modifier.fillMaxWidth().padding(14.dp)) {
                                Text("账户、供应商与凭据、插件、MCP 和技能使用已配对电脑的正规服务，修改会作用于电脑。文件与更改从会话与工作区菜单进入。", color = colors.labelSecondary, fontSize = 13.sp, lineHeight = 20.sp)
                            }
                        }
                    }
                }
                if (vm.panelError.isNotBlank() || vm.chat.banner.isNotBlank()) SettingsNote(vm.panelError.ifBlank { vm.chat.banner })
            }
        }
    }
    if (removing.isNotBlank()) NativeDialog("移除配对电脑？", onDismiss = { removing = "" }, actions = {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = { removing = "" }) { Text("取消") }
            TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = { val id = removing; removing = ""; vm.forgetComputer(id) }) { Text("移除", color = colors.error) }
        }
    }) { SettingsNote("只移除这台手机保存的配对凭据，草稿和电脑上的会话会保留。重新连接需要扫码。") }
    deleting?.let { row ->
        var deleteSubmitted by remember(row.id) { mutableStateOf(false) }
        var baselineBanner by remember(row.id) { mutableStateOf(vm.chat.banner) }
        LaunchedEffect(deleteSubmitted, vm.panelBusy, vm.allSessions) {
            if (deleteSubmitted && !vm.panelBusy && vm.allSessions.none { it.id == row.id }) {
                deleting = null
            }
        }
        val deleteError = when {
            vm.chat.offline -> vm.chat.error.ifBlank { vm.chat.connLabel }.ifBlank { "连接已断开，请恢复后操作" }
            vm.panelError.isNotBlank() -> vm.panelError
            deleteSubmitted && !vm.panelBusy && vm.chat.banner != baselineBanner -> vm.chat.banner
            else -> ""
        }
        NativeDialog(
            "永久删除会话？",
            onDismiss = { deleting = null },
            feedback = deleteError,
            feedbackHint = "删除后不可恢复。",
            actions = {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = { deleting = null }) { Text("取消") }
                    TextButton(
                        modifier = Modifier.heightIn(min = 48.dp),
                        enabled = available,
                        onClick = {
                            baselineBanner = vm.chat.banner
                            deleteSubmitted = true
                            vm.sessionAction("session.delete", row)
                        },
                    ) { Text(if (deleteSubmitted && vm.panelBusy) "正在删除…" else "确认删除", color = colors.error) }
                }
            },
        ) { SettingsNote("删除归档会话“${row.title}”，此操作不可恢复。") }
    }
}

@Composable
private fun SettingsNote(text: String) { Text(text, Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), color = dsh().labelTertiary, fontSize = 12.sp, lineHeight = 18.sp) }

@Composable
private fun SettingsToggle(label: String, detail: String, checked: Boolean, onChange: (Boolean) -> Unit, enabled: Boolean = true) {
    val colors = dsh()
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(10.dp))
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onChange)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, color = if (enabled) colors.labelPrimary else colors.labelCaption, fontSize = 14.sp, lineHeight = 20.sp)
            Text(detail, color = colors.labelTertiary, fontSize = 12.sp, lineHeight = 17.sp)
        }
        WisleSwitch(checked = checked, onCheckedChange = null, enabled = enabled)
    }
}

private val PROVIDER_PROTOCOLS = listOf(
    "openai-completions" to "OpenAI 兼容",
    "openai-responses" to "OpenAI Responses",
    "anthropic-messages" to "Anthropic Messages",
    "google-generative-ai" to "Google Gemini",
)

private fun deriveProviderKeyRef(route: String): String =
    "${route.uppercase().replace(Regex("[^A-Z0-9]+"), "_")}_API_KEY"

private fun formatTokenCount(count: Long): String {
    val grouped = NumberFormat.getIntegerInstance(Locale.US).format(count)
    return when {
        count >= 1_000_000L -> String.format(Locale.US, "%.2fM（%s）", count / 1_000_000.0, grouped)
        count >= 10_000L -> String.format(Locale.US, "%.1fK（%s）", count / 1_000.0, grouped)
        else -> grouped
    }
}

@Composable
private fun HostSettingsFeedbackBanner(vm: DshViewModel) {
    val colors = dsh()
    val error = vm.hostSettingsError
    val notice = vm.hostSettingsNotice
    if (error.isBlank() && notice.isBlank()) return
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (error.isNotBlank()) colors.error.copy(alpha = 0.08f) else colors.buttonInfoFill.copy(alpha = 0.1f),
        border = BorderStroke(0.75.dp, if (error.isNotBlank()) colors.error.copy(alpha = 0.35f) else colors.buttonInfoFill.copy(alpha = 0.35f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                error.ifBlank { notice },
                Modifier.weight(1f),
                color = if (error.isNotBlank()) colors.error else colors.labelPrimary,
                fontSize = 12.5.sp,
                lineHeight = 18.sp,
            )
            TextButton(modifier = Modifier.heightIn(min = 36.dp), onClick = vm::clearHostSettingsFeedback) {
                Text("收起", fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun HostConversationSettingsSection(vm: DshViewModel, available: Boolean) {
    val colors = dsh()
    NativeSectionHeader("电脑端默认对话行为")
    if (vm.route != Route.Chat) {
        SettingsNote("连接电脑后可设置电脑端默认权限、自定义指令和智能提示。")
        return
    }
    HostSettingsFeedbackBanner(vm)
    if (vm.hostSettingsLoading && vm.hostSettingsNamespaces.isEmpty()) {
        SettingsNote("正在读取电脑端配置…")
        return
    }
    val permNs = vm.hostSettingsNamespaces.find { it.ns == "permission" }
    val convNs = vm.hostSettingsNamespaces.find { it.ns == "ui-conversation" }
    val visualNs = vm.hostSettingsNamespaces.find { it.ns == "visual-replies" }
    val canWrite = available && vm.hostSettingsWritable && !vm.hostSettingsBusy
    val defaultPerm = permNs?.value?.string("defaultPreset").orEmpty()
    NativeGroupCard {
        DshViewModel.PERMISSIONS.forEachIndexed { idx, option ->
            if (idx > 0) NativeGroupDivider(startIndent = 44.dp)
            NativeChoiceRow(
                label = "新会话默认：${option.label}",
                detail = option.description,
                glyph = NativeGlyph.Shield,
                enabled = canWrite && permNs != null,
                selected = defaultPerm == option.id,
                onClick = { vm.saveHostDefaultPermission(option.id) },
            )
        }
    }
    val nextPrompt = (convNs?.value?.get("nextPrompt") as? JsonPrimitive)?.booleanOrNull ?: true
    val visualEnabled = visualNs?.value?.get("enabled")?.flag() ?: false
    NativeGroupCard {
        SettingsToggle(
            "智能后续提示",
            "回复结束后提供快捷跟进建议",
            nextPrompt,
            vm::saveHostNextPrompt,
            enabled = canWrite && convNs != null,
        )
        NativeGroupDivider()
        SettingsToggle(
            "图文卡片回复",
            "允许助手按需生成交互式图文卡片",
            visualEnabled,
            vm::saveHostVisualReplies,
            enabled = canWrite && visualNs != null,
        )
    }
    val storedInstructions = convNs?.value?.string("customInstructions").orEmpty()
    var instructionsDraft by rememberSaveable(convNs?.revision, storedInstructions) {
        mutableStateOf(storedInstructions)
    }
    NativeSectionHeader("全局自定义指令（最多 1500 字）")
    NativeGroupCard {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = instructionsDraft,
                onValueChange = { if (it.length <= 1500) instructionsDraft = it },
                enabled = canWrite && convNs != null,
                placeholder = { Text("输入希望每次对话都附带的全局偏好或规范…", fontSize = 13.sp) },
                minLines = 3,
                maxLines = 6,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("${instructionsDraft.length}/1500", color = colors.labelTertiary, fontSize = 11.5.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (instructionsDraft.isNotBlank() || storedInstructions.isNotBlank()) {
                        TextButton(
                            enabled = canWrite && convNs != null,
                            modifier = Modifier.heightIn(min = 40.dp),
                            onClick = {
                                instructionsDraft = ""
                                vm.saveHostCustomInstructions("")
                            },
                        ) { Text("清空") }
                    }
                    Button(
                        enabled = canWrite && convNs != null,
                        modifier = Modifier.heightIn(min = 40.dp),
                        onClick = { vm.saveHostCustomInstructions(instructionsDraft) },
                    ) { Text("保存指令") }
                }
            }
        }
    }
    if (!vm.hostSettingsWritable) SettingsNote("当前电脑设置处于只读模式。")
}

@Composable
private fun HostSessionModelsAndPermissionsSection(
    vm: DshViewModel,
    available: Boolean,
    currentEditable: Boolean,
    modelQuery: String,
    onModelQueryChange: (String) -> Unit,
    chosenModel: NativeModelOption?,
    onChooseModel: (NativeModelOption?) -> Unit,
) {
    val colors = dsh()
    SettingsNote("管理当前会话的模型与权限；电脑端默认模型与供应商密钥可在“模型与供应商”页面配置。")
    HostSettingsFeedbackBanner(vm)
    if (chosenModel != null) {
        NativeSectionHeader(chosenModel.label)
        NativeGroupCard {
            chosenModel.efforts.forEachIndexed { idx, effort ->
                if (idx > 0) NativeGroupDivider()
                NativeChoiceRow(
                    effort.label,
                    enabled = currentEditable,
                    selected = chosenModel.provider == vm.chat.modelCurrentProvider &&
                        chosenModel.id == vm.chat.modelCurrentId &&
                        effort.id == vm.chat.modelCurrentEffort,
                    onClick = {
                        vm.onChatAction(
                            NativeChatAction(
                                type = "model",
                                sessionId = vm.chat.sessionId,
                                provider = chosenModel.provider,
                                model = chosenModel.id,
                                reasoningEffort = effort.id,
                            ),
                        )
                        onChooseModel(null)
                    },
                )
            }
        }
        return
    }
    if (vm.route != Route.Chat) {
        SettingsNote("连接电脑后可选择模型、权限与计划模式。")
        return
    }
    NativeSectionHeader("当前会话模型")
    when {
        vm.chat.modelCatalogLoading && vm.chat.modelOptions.isEmpty() -> {
            SettingsNote("正在读取电脑端模型目录…")
        }
        vm.chat.modelOptions.isEmpty() -> {
            NativeGroupCard {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("暂无可用模型", color = colors.labelPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.Medium)
                    val reason = when {
                        vm.chat.modelCatalogError.isNotBlank() -> vm.chat.modelCatalogError
                        vm.chat.modelCatalogFailures.isNotEmpty() -> vm.chat.modelCatalogFailures.joinToString("\n") {
                            "${it.name.ifBlank { it.id }} · ${localizeModelProviderError(it.message)}"
                        }
                        else -> "当前电脑没有已启用的模型或未配置供应商。"
                    }
                    Text(reason, color = colors.labelSecondary, fontSize = 12.5.sp, lineHeight = 18.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            enabled = available && !vm.chat.modelCatalogLoading,
                            onClick = { vm.onChatAction(NativeChatAction("refreshModels", vm.chat.sessionId)) },
                        ) { Text("重新加载") }
                        Button(onClick = { vm.settingsSection = "providers" }) {
                            Text("配置模型与供应商")
                        }
                    }
                }
            }
        }
        else -> {
            if (vm.chat.modelOptions.size > 4) {
                NativeField(modelQuery, onModelQueryChange, "搜索模型", leadingGlyph = NativeGlyph.Search)
            }
            val models = vm.chat.modelOptions.filter {
                modelQuery.isBlank() || (it.label + it.provider + it.id).contains(modelQuery.trim(), true)
            }
            if (models.isEmpty()) SettingsNote("没有匹配的模型")
            models.groupBy { it.provider }.forEach { (provider, rows) ->
                NativeSectionHeader(rows.firstOrNull()?.providerLabel?.ifBlank { provider } ?: provider)
                NativeGroupCard {
                    rows.forEachIndexed { idx, model ->
                        if (idx > 0) NativeGroupDivider()
                        NativeChoiceRow(
                            model.label,
                            enabled = currentEditable && model.configured,
                            selected = model.provider == vm.chat.modelCurrentProvider && model.id == vm.chat.modelCurrentId,
                            detail = listOfNotNull(
                                if (!model.configured) "未配置密钥或路由" else null,
                                model.description.takeIf { it.isNotBlank() },
                                model.contextWindow?.let { "上下文 $it" },
                                model.maxTokens?.let { "最多输出 $it" },
                                when (model.supportsImages) { true -> "支持图片"; false -> "仅文本"; else -> null },
                                vm.chat.modelCurrentEffort.takeIf {
                                    it.isNotBlank() && model.provider == vm.chat.modelCurrentProvider && model.id == vm.chat.modelCurrentId
                                },
                            ).joinToString(" · "),
                            showChevron = model.efforts.isNotEmpty() && model.configured,
                            onClick = {
                                if (model.efforts.isNotEmpty()) onChooseModel(model)
                                else vm.onChatAction(NativeChatAction("model", vm.chat.sessionId, provider = model.provider, model = model.id))
                            },
                        )
                    }
                }
            }
        }
    }

    NativeSectionHeader("当前会话权限与计划模式")
    val permissionChoices = vm.chat.permissionOptions.ifEmpty { DshViewModel.PERMISSIONS }
    NativeGroupCard {
        permissionChoices.forEachIndexed { idx, option ->
            if (idx > 0) NativeGroupDivider(startIndent = 44.dp)
            NativeChoiceRow(
                option.label,
                detail = option.description,
                glyph = NativeGlyph.Shield,
                enabled = currentEditable,
                selected = option.id == vm.chat.permissionCurrent,
                onClick = { vm.onChatAction(NativeChatAction("permission", vm.chat.sessionId, id = option.id)) },
            )
        }
        NativeGroupDivider()
        SettingsToggle(
            "Plan 计划模式",
            "开启后输入框顶部显示 Plan 标签，先出方案后执行",
            vm.chat.planOn,
            { value -> vm.onChatAction(NativeChatAction(if (value) "plan" else "planOff", vm.chat.sessionId)) },
            currentEditable,
        )
    }

    val defaultModelNs = vm.hostSettingsNamespaces.find { it.ns == "agent-default-model" }
    val defProvider = defaultModelNs?.value?.string("provider").orEmpty()
    val defModel = defaultModelNs?.value?.string("model").orEmpty()
    val defEffort = defaultModelNs?.value?.string("reasoningEffort").orEmpty()
    val canWriteHost = available && vm.hostSettingsWritable && !vm.hostSettingsBusy && defaultModelNs != null
    NativeSectionHeader("电脑端默认模型")
    NativeGroupCard {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val summary = if (defProvider.isNotBlank() && defModel.isNotBlank()) {
                "$defProvider / $defModel" + if (defEffort.isBlank()) "" else " · $defEffort"
            } else {
                "自动（跟随首个可用模型）"
            }
            Text(summary, color = colors.labelPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val curModel = vm.chat.modelOptions.find { it.provider == vm.chat.modelCurrentProvider && it.id == vm.chat.modelCurrentId && it.configured }
                if (curModel != null) {
                    Button(
                        enabled = canWriteHost,
                        onClick = {
                            vm.saveHostDefaultModel(curModel.provider, curModel.id, vm.chat.modelCurrentEffort)
                        },
                    ) { Text("将当前模型设为默认") }
                }
                if (defModel.isNotBlank()) {
                    OutlinedButton(
                        enabled = canWriteHost,
                        onClick = { vm.saveHostDefaultModel("", "") },
                    ) { Text("恢复自动") }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HostProvidersSettingsSection(vm: DshViewModel, available: Boolean) {
    val colors = dsh()
    SettingsNote("管理电脑端的模型供应商接口、模型列表与 API Key 凭据；密钥仅写入不回显，保存后自动刷新可用模型。")
    if (vm.route != Route.Chat) {
        SettingsNote("连接电脑后可查看并编辑供应商配置。")
        return
    }
    HostSettingsFeedbackBanner(vm)
    val llmNs = vm.hostSettingsNamespaces.find { it.ns == "llm-pi-ai" }
    val canWrite = available && vm.hostSettingsWritable && !vm.hostSettingsBusy && llmNs != null
    var editingRoute by remember { mutableStateOf<String?>(null) }
    var isCreatingCustom by remember { mutableStateOf(false) }

    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(
            enabled = canWrite,
            onClick = {
                vm.clearHostSettingsFeedback()
                isCreatingCustom = true
                editingRoute = ""
            },
        ) { Text("+ 添加自定义供应商") }
        OutlinedButton(
            enabled = available && !vm.hostSettingsLoading,
            onClick = {
                vm.clearHostSettingsFeedback()
                vm.loadHostSettings(force = true)
                vm.onChatAction(NativeChatAction("refreshModels", vm.chat.sessionId))
            },
        ) { Text(if (vm.hostSettingsLoading) "刷新中…" else "刷新") }
    }

    if (llmNs == null) {
        if (vm.hostSettingsLoading) SettingsNote("正在读取供应商配置…")
        else SettingsNote("电脑未报告模型供应商设置（llm-pi-ai）。")
        return
    }

    val dictKey = if ("providers" in llmNs.value || "providers" in llmNs.user || "providers" in llmNs.base || !("profiles" in llmNs.value)) {
        "providers"
    } else {
        "profiles"
    }
    val valueMap = llmNs.value[dictKey].objectValue()
    val userMap = llmNs.user[dictKey].objectValue()
    val baseMap = llmNs.base[dictKey].objectValue()
    val routes = (valueMap.keys + userMap.keys + baseMap.keys + vm.chat.modelCatalogFailures.map { it.id }.filter { it.isNotBlank() }).distinct()

    if (routes.isEmpty()) {
        SettingsNote("尚未配置自定义供应商，点击上方按钮可添加兼容 OpenAI / Anthropic / Gemini 的端点与模型。")
    }

    routes.forEach { route ->
        val effObj = valueMap[route].objectValue()
        val usrObj = userMap[route].objectValue()
        val displayName = effObj.string("displayName").ifBlank { usrObj.string("displayName") }.ifBlank { route }
        val api = effObj.string("api").ifBlank { usrObj.string("api") }
        val baseUrl = effObj.string("baseURL").ifBlank { usrObj.string("baseURL") }
        val modelsList = effObj.objects("models").ifEmpty { usrObj.objects("models") }
        val keyRef = usrObj.string("apiKeyEnv").ifBlank { effObj.string("apiKeyEnv") }.ifBlank { deriveProviderKeyRef(route) }
        val credState = vm.hostCredentials[keyRef]
        val failInfo = vm.chat.modelCatalogFailures.find { it.id == route }
        val hasUserOverride = route in userMap

        NativeGroupCard {
            Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(displayName, Modifier.weight(1f), color = colors.labelPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = if (credState?.configured == true) colors.buttonInfoFill.copy(alpha = 0.14f) else colors.bgLayer1,
                        border = BorderStroke(0.75.dp, if (credState?.configured == true) colors.buttonInfoFill else colors.borderHair),
                    ) {
                        Text(
                            if (credState?.configured == true) "密钥已配置" else "未配置密钥",
                            Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                            color = if (credState?.configured == true) colors.buttonInfoFill else colors.labelTertiary,
                            fontSize = 11.sp,
                        )
                    }
                }
                val meta = listOfNotNull(
                    "路由: $route",
                    api.takeIf { it.isNotBlank() },
                    "${modelsList.size} 个模型",
                ).joinToString(" · ")
                Text(meta, color = colors.labelSecondary, fontSize = 12.sp)
                if (baseUrl.isNotBlank()) {
                    Text(baseUrl, color = colors.labelTertiary, fontSize = 11.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (modelsList.isNotEmpty()) {
                    Text(
                        "模型：" + modelsList.joinToString(", ") { it.string("id").ifBlank { it.string("name") } },
                        color = colors.labelSecondary,
                        fontSize = 12.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (failInfo != null) {
                    Text(
                        localizeModelProviderError(failInfo.message),
                        color = colors.error,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                    )
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    OutlinedButton(
                        enabled = canWrite,
                        onClick = {
                            vm.clearHostSettingsFeedback()
                            isCreatingCustom = false
                            editingRoute = route
                        },
                    ) { Text("配置与密钥") }
                    if (hasUserOverride) {
                        TextButton(
                            enabled = canWrite,
                            onClick = { vm.deleteHostProviderProfile(route) },
                        ) { Text("移除自定义覆盖", color = colors.error) }
                    }
                }
            }
        }
    }

    NativeGroupCard {
        NativeChoiceRow(
            label = "打开电脑高级设置与全部凭据",
            detail = "访问电脑端全部配置命名空间",
            glyph = NativeGlyph.Settings,
            enabled = available,
            showChevron = true,
            onClick = { vm.openDesktop("settings", returnTo = "settings") },
        )
    }

    editingRoute?.let { targetRoute ->
        val existingValue = valueMap[targetRoute].objectValue()
        val existingUser = userMap[targetRoute].objectValue()
        val existingModels = existingValue.objects("models").ifEmpty { existingUser.objects("models") }
        val existingKeyRef = existingUser.string("apiKeyEnv")
            .ifBlank { existingValue.string("apiKeyEnv") }
            .ifBlank { if (targetRoute.isBlank()) "" else deriveProviderKeyRef(targetRoute) }
        val keyConfigured = existingKeyRef.isNotBlank() && vm.hostCredentials[existingKeyRef]?.configured == true

        var routeInput by remember(targetRoute, isCreatingCustom) { mutableStateOf(targetRoute) }
        var displayNameInput by remember(targetRoute, isCreatingCustom) {
            mutableStateOf(existingValue.string("displayName").ifBlank { existingUser.string("displayName") })
        }
        var apiInput by remember(targetRoute, isCreatingCustom) {
            mutableStateOf(existingValue.string("api").ifBlank { existingUser.string("api") }.ifBlank { "openai-completions" })
        }
        var baseUrlInput by remember(targetRoute, isCreatingCustom) {
            mutableStateOf(existingValue.string("baseURL").ifBlank { existingUser.string("baseURL") })
        }
        var modelsInput by remember(targetRoute, isCreatingCustom) {
            mutableStateOf(existingModels.joinToString("\n") { it.string("id") })
        }
        var apiKeyInput by remember(targetRoute, isCreatingCustom) { mutableStateOf("") }
        var clearKey by remember(targetRoute, isCreatingCustom) { mutableStateOf(false) }

        NativeDialog(
            title = if (isCreatingCustom) "添加自定义模型供应商" else "编辑供应商：$targetRoute",
            onDismiss = { vm.clearHostSettingsFeedback(); editingRoute = null },
            feedback = vm.hostSettingsError,
            feedbackHint = "凭据只会加密发送到电脑端，界面不回显明文密钥。",
            actions = {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = { vm.clearHostSettingsFeedback(); editingRoute = null }) { Text("取消") }
                    TextButton(
                        modifier = Modifier.heightIn(min = 48.dp),
                        enabled = !vm.hostSettingsBusy,
                        onClick = {
                            val existingById = existingModels.associateBy { it.string("id") }
                            val parsedModels = modelsInput
                                .split(',', '\n', '，')
                                .map { it.trim() }
                                .filter { it.isNotBlank() }
                                .distinct()
                                .map { modelId -> existingById[modelId] ?: obj("id" to modelId, "name" to modelId) }
                            vm.saveHostProviderProfile(
                                routeId = routeInput,
                                api = apiInput,
                                baseUrl = baseUrlInput,
                                displayName = displayNameInput,
                                apiKey = apiKeyInput,
                                models = parsedModels,
                                clearApiKey = clearKey,
                            ) {
                                editingRoute = null
                            }
                        },
                    ) { Text(if (vm.hostSettingsBusy) "正在保存…" else "保存") }
                }
            },
        ) {
            if (isCreatingCustom) {
                NativeField(routeInput, { routeInput = it }, "路由标识，例如 acme-gateway")
            }
            NativeField(displayNameInput, { displayNameInput = it }, "显示名称（可选）")
            Text("接口协议", color = colors.labelTertiary, fontSize = 11.5.sp)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                PROVIDER_PROTOCOLS.forEach { (id, label) ->
                    val active = apiInput == id
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = if (active) colors.buttonInfoFill.copy(alpha = 0.14f) else colors.cardFill,
                        border = BorderStroke(0.75.dp, if (active) colors.buttonInfoFill else colors.borderL2),
                        modifier = Modifier.clip(RoundedCornerShape(10.dp)).clickable(role = Role.RadioButton) { apiInput = id },
                    ) {
                        Text(
                            label,
                            Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            color = if (active) colors.buttonInfoFill else colors.labelPrimary,
                            fontSize = 12.sp,
                        )
                    }
                }
            }
            NativeField(baseUrlInput, { baseUrlInput = it }, "接口地址 baseURL，例如 https://api.openai.com/v1")
            OutlinedTextField(
                value = modelsInput,
                onValueChange = { modelsInput = it },
                label = { Text("模型 ID（逗号或换行分隔）") },
                minLines = 2,
                maxLines = 4,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = apiKeyInput,
                onValueChange = {
                    apiKeyInput = it
                    if (it.isNotBlank()) clearKey = false
                },
                label = {
                    Text(if (keyConfigured) "API Key（已配置；留空保持不变）" else "API Key（写入电脑凭据）")
                },
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            if (keyConfigured) {
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable {
                        val next = !clearKey
                        clearKey = next
                        if (next) apiKeyInput = ""
                    }.padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    WisleCheckbox(checked = clearKey, onCheckedChange = null, minTouchTarget = 32.dp)
                    Text("清除已保存密钥（$existingKeyRef）", color = colors.error, fontSize = 12.5.sp)
                }
            }
        }
    }
}

@Composable
private fun HostPresetsSettingsSection(vm: DshViewModel, available: Boolean) {
    SettingsNote("查看并选择电脑端的智能体预设，新会话会默认采用所选预设。")
    if (vm.route != Route.Chat) {
        SettingsNote("连接电脑后可同步智能体预设。")
        return
    }
    HostSettingsFeedbackBanner(vm)
    val presetNs = vm.hostSettingsNamespaces.find { it.ns == "agent-preset-registry" }
    val hostDefaultId = presetNs?.value?.string("selectedDefault").orEmpty()
    val canWrite = available && vm.hostSettingsWritable && !vm.hostSettingsBusy && presetNs != null

    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(
            enabled = available && !vm.hostSettingsLoading,
            onClick = {
                vm.clearHostSettingsFeedback()
                vm.ensureAgentPresetsLoaded(force = true)
                vm.loadHostSettings(force = true)
            },
        ) { Text("刷新预设") }
        if (hostDefaultId.isNotBlank()) {
            TextButton(
                enabled = canWrite,
                onClick = {
                    vm.saveHostDefaultAgentPreset("")
                    vm.selectedAgentPresetId = ""
                },
            ) { Text("恢复无默认") }
        }
    }

    if (vm.agentPresets.isEmpty()) {
        SettingsNote(if (vm.chat.offline) "连接已断开，恢复后可读取智能体预设。" else "当前电脑没有配置额外智能体预设。")
        return
    }
    NativeGroupCard {
        vm.agentPresets.forEachIndexed { idx, preset ->
            if (idx > 0) NativeGroupDivider(startIndent = 44.dp)
            val isDefault = hostDefaultId == preset.id || (hostDefaultId.isBlank() && vm.selectedAgentPresetId == preset.id)
            val tag = buildList {
                if (hostDefaultId == preset.id) add("电脑默认")
                if (vm.selectedAgentPresetId == preset.id) add("手机新建预设")
                if (preset.description.isNotBlank()) add(preset.description)
            }.joinToString(" · ")
            NativeChoiceRow(
                label = preset.name,
                detail = tag,
                glyph = NativeGlyph.Spark,
                selected = isDefault,
                enabled = available && !vm.hostSettingsBusy,
                onClick = {
                    vm.selectedAgentPresetId = preset.id
                    if (canWrite) vm.saveHostDefaultAgentPreset(preset.id)
                },
            )
        }
    }
}
