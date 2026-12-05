package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.*
import java.time.OffsetDateTime

private val HOST_NS_TITLES = mapOf(
    "agent-default-model" to "默认模型",
    "llm-pi-ai" to "模型供应商",
    "permission" to "执行权限默认预设",
    "subagent" to "子智能体",
    "web" to "网页浏览",
    "web-search-deepseek" to "网页搜索",
    "session-log-deepseek" to "会话日志",
    "dsh-deepseek-tools" to "内置工具",
    "pwsh-sandbox" to "PowerShell 沙箱",
    "ui-conversation" to "对话与自定义指令",
    "visual-replies" to "图文卡片回复",
    "agent-preset-registry" to "智能体预设",
    "ui-settings" to "桌面界面设置",
    "dsh-whale" to "远程访问与中继",
    "dsh-acp-agents" to "外部编码助手 (ACP)",
    "dsh-bots" to "Bot 集成",
)

private fun desktopNamespaceTitle(nsRow: JsonObject): String {
    val ns = nsRow.string("ns")
    return HOST_NS_TITLES[ns]
        ?: nativeSettingTitle(nativeSettingSchema(nsRow["schema"].objectValue())).ifBlank { ns }
}

@Composable
internal fun NativeComputerSettings(controller: NativeDesktopController, available: Boolean) {
    val state = controller.state
    var query by rememberSaveable { mutableStateOf("") }
    var selectedField by remember { mutableStateOf<NativeSettingField?>(null) }
    var credentials by remember { mutableStateOf(false) }
    val descriptor = state.detail
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (descriptor.string("ns").isBlank()) {
            item { DesktopNote("修改当前电脑的配置，其他客户端会使用相同配置。隐藏值只显示已配置状态；保存时校验读取的版本。") }
            item { NativeField(query, { query = it }, "搜索设置与供应商") }
            item { DesktopButton("供应商 API 凭据", available) { controller.clearFeedback(); credentials = true } }
            val namespaces = state.data.objects("namespaces").filter {
                query.isBlank() || (it.string("ns") + desktopNamespaceTitle(it) + nativeSettingTitle(nativeSettingSchema(it["schema"].objectValue())) + nativeSettingFields(it).joinToString { f -> f.label }).contains(query, true)
            }
            if (state.loaded && namespaces.isEmpty()) item { DesktopNote("没有匹配的电脑设置") }
            itemsIndexed(namespaces, key = { index, row -> "${row.string("ns")}:$index" }) { _, row ->
                NativeChoiceRow(desktopNamespaceTitle(row), detail = row.string("ns"), onClick = { controller.showNamespace(row) })
            }
        } else {
            item { Text(desktopNamespaceTitle(descriptor), color = dsh().labelPrimary, fontSize = 16.sp) }
            if (descriptor["applies"].text().isNotBlank()) item { DesktopNote("生效方式：" + descriptor["applies"].text()) }
            val fields = nativeSettingFields(descriptor)
            if (fields.isEmpty()) item { DesktopNote("此配置没有可编辑字段。") }
            items(fields, key = { it.path.joinToString("/") }) { field ->
                val secretInfo = descriptor.objects("secrets").firstOrNull { it["path"].arrayValue().map { p -> p.text() } == field.path }
                val summary = if (field.secret) if (secretInfo?.get("set").flag()) "已配置；只能输入新值" else "未配置" else when (val value = field.value) { null, JsonNull -> "未设置"; is JsonPrimitive -> value.content; else -> if (value is JsonArray) "${value.size} 项" else "编辑配置项" }
                NativeChoiceRow(field.label, detail = summary.take(160), enabled = available && state.data["writable"].flag(), onClick = { controller.clearFeedback(); selectedField = field })
                if (field.description.isNotBlank()) DesktopNote(field.description)
            }
        }
        item { DesktopBottomSpacer(state) }
    }
    selectedField?.let { field -> NativeSettingEditor(controller, descriptor, field, available && state.data["writable"].flag()) { selectedField = null } }
    if (credentials) NativeCredentialEditor(controller, available) { credentials = false }
}

@Composable
private fun NativeSettingEditor(controller: NativeDesktopController, descriptor: JsonObject, field: NativeSettingField, available: Boolean, close: () -> Unit) {
    var text by remember(field.path) { mutableStateOf(if (field.secret) "" else if (field.value is JsonPrimitive) field.value.content else field.value?.toString().orEmpty()) }
    var localError by remember { mutableStateOf("") }
    var submitted by remember(field.path) { mutableStateOf(false) }
    val state = controller.state
    LaunchedEffect(submitted, state.notice, state.busy, state.error) {
        if (submitted && !state.busy && state.error.isBlank() && state.notice == "修改已保存") close()
    }
    val enums = nativeSettingChoices(field.schema)
    NativeDialog(field.label, close, actions = {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = close) { Text("取消") }
            TextButton(modifier = Modifier.heightIn(min = 48.dp), enabled = available && (!field.secret || text.isNotBlank()), onClick = {
                try {
                    val value = nativeSettingValue(field, text)
                    localError = ""
                    controller.clearFeedback()
                    submitted = true
                    controller.saveSetting(descriptor, field, value)
                } catch (failure: Exception) { localError = failure.message ?: "输入无效" }
            }) { Text(if (state.busy && submitted) "正在保存…" else "保存") }
        }
    }, feedback = localError.ifBlank { if (submitted) state.error else "" }, feedbackHint = "保存后应用到当前电脑；版本冲突时请返回刷新后重新编辑。") {
        if (field.description.isNotBlank()) DesktopNote(field.description)
        when {
            field.secret -> NativeSecretField(text, { text = it; localError = "" }, "新值（留空不修改）", available)
            field.schema.string("type") == "boolean" -> DesktopToggle(field.label, text == "true", available) { text = it.toString() }
            enums.isNotEmpty() -> enums.forEach { value -> NativeChoiceRow(value.text(), selected = text == value.text(), enabled = available, onClick = { text = value.text() }) }
            else -> NativeField(text, { text = it; localError = "" }, field.label, available, if (field.schema.string("type") in setOf("object", "array") || text.contains('\n')) 6 else 1)
        }
    }
}

@Composable
private fun NativeCredentialEditor(controller: NativeDesktopController, available: Boolean, close: () -> Unit) {
    var ref by remember { mutableStateOf("") }
    var value by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf(false) }
    val state = controller.state
    val info = state.detail["credential"].objectValue()[ref].objectValue()
    LaunchedEffect(state.notice) { if (state.notice == "凭据已保存") value = "" }
    NativeDialog("供应商 API 凭据", close, feedback = state.error, feedbackHint = "凭据只写入电脑的正规凭据库，不读回、不保存在手机。凭据名应与供应商配置中的引用一致。") {
        NativeField(ref, { ref = it }, "凭据引用名称（例如 DEEPSEEK_API_KEY）", available)
        DesktopButton("查看配置状态", available && ref.isNotBlank()) { controller.describeCredential(ref.trim()) }
        if (info.isNotEmpty()) DesktopNote((if (info["configured"].flag()) "已配置" else "未配置") + " · " + info.string("source") + if (info["writable"].flag()) " · 可修改" else " · 只读")
        NativeSecretField(value, { value = it }, "新 API 密钥", available)
        DesktopButton("保存新密钥", available && ref.isNotBlank() && value.isNotBlank() && info["writable"]?.flag() != false) { controller.credential(ref.trim(), value) }
        DesktopButton("移除凭据", available && info["configured"].flag() && info["writable"].flag()) { controller.clearFeedback(); removing = true }
        if (state.notice.isNotBlank()) DesktopNote(state.notice)
    }
    if (removing) {
        var confirmSubmitted by remember { mutableStateOf(false) }
        LaunchedEffect(confirmSubmitted, state.busy, state.error) {
            if (confirmSubmitted && !state.busy && state.error.isBlank()) removing = false
        }
        DesktopConfirm(
            title = "移除 API 凭据？",
            description = "使用 $ref 的模型请求可能失败；不会删除会话。",
            enabled = available,
            close = { removing = false },
            feedback = if (confirmSubmitted) state.error else "",
            feedbackHint = "移除后需重新输入新密钥。",
            busy = state.busy,
        ) {
            controller.clearFeedback()
            confirmSubmitted = true
            controller.credential(ref.trim(), null, true)
        }
    }
}

@Composable
internal fun NativeSecretField(value: String, onChange: (String) -> Unit, label: String, enabled: Boolean) {
    val colors = dsh()
    var revealed by remember { mutableStateOf(false) }
    val toggleLabel = if (revealed) "隐藏" else "显示"
    val toggleDesc = if (revealed) "隐藏$label" else "显示$label"
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(colors.bgBase)
                .border(1.dp, colors.borderL2, RoundedCornerShape(8.dp)),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BasicTextField(
                value = value,
                onValueChange = onChange,
                enabled = enabled,
                singleLine = true,
                visualTransformation = if (revealed) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
                textStyle = TextStyle(
                    color = if (enabled) colors.labelPrimary else colors.labelCaption,
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                ),
                cursorBrush = SolidColor(colors.buttonInfoFill),
                modifier = Modifier
                    .weight(1f)
                    .padding(start = 12.dp, top = 12.dp, bottom = 12.dp)
                    .semantics { contentDescription = label },
            )
            Box(
                Modifier
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(enabled = enabled, role = Role.Button) { revealed = !revealed }
                    .semantics { contentDescription = toggleDesc }
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    toggleLabel,
                    color = if (!enabled) colors.labelCaption else if (revealed) colors.labelPrimary else colors.labelSecondary,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeAccountPanel(controller: NativeDesktopController, available: Boolean, openUrl: (String) -> Unit) {
    val state = controller.state
    val view = state.data["view"].objectValue()
    val signedIn = view.string("status") == "credential-stored"
    val attempt = view["attempt"].objectValue()
    val activeAttempt = attempt.string("phase") in setOf("initializing", "waiting-browser", "exchanging", "committing")
    val notificationEnvelope = state.data["notifications"].objectValue()
    val liveNotifications = remember(controller.notifications) {
        val nowMs = System.currentTimeMillis()
        controller.notifications.filter { note ->
            val until = note["displayUntil"]?.let { if (it is JsonNull) "" else it.text() }.orEmpty()
            if (until.isBlank()) true
            else runCatching { OffsetDateTime.parse(until).toInstant().toEpochMilli() > nowMs }.getOrDefault(true)
        }
    }
    var reportedNotifications by remember { mutableStateOf(emptySet<String>()) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item { DesktopNote("当前连接主机或云空间的 DeepSeek 模型账号") }
        if (!state.loaded && !state.busy) item { DesktopNote("账户尚未读取；请刷新。") }
        if (state.loaded && !signedIn && !activeAttempt) item { DesktopButton("登录账户", available) { controller.startSignIn(openUrl) } }
        if (activeAttempt) {
            item { DesktopNote("登录进行中：" + localizedAccountPhase(attempt.string("phase"))) }
            item { DesktopButton("取消登录", available) { controller.cancelSignIn(attempt.string("id")) } }
        }
        if (signedIn) {
            val profile = state.data["profile"].objectValue()
            item { Text(profile["value"].objectValue().string("name").ifBlank { "已登录" }, color = dsh().labelPrimary, fontSize = 16.sp) }
            item { DesktopNote(profile["value"].objectValue().string("contact")) }
            if (profile.string("status") != "ready") item { DesktopNote("账户资料读取失败，可以刷新重试。") }
            val balance = state.data["balance"].objectValue()
            if (balance.string("status") == "ready") {
                item { DesktopNote("充值余额") }
                items(balance.objects("value")) { wallet -> Text(wallet.string("balance") + " " + wallet.string("currency"), color = dsh().labelPrimary, fontSize = 16.sp) }
                if (balance.objects("bonusWallets").isNotEmpty()) item { DesktopNote("赠送余额") }
                items(balance.objects("bonusWallets")) { wallet -> Text(wallet.string("balance") + " " + wallet.string("currency"), color = dsh().labelPrimary, fontSize = 14.sp) }
            } else item { DesktopNote("余额读取失败，可以刷新重试。") }
            if (notificationEnvelope.string("status") == "failed") {
                item { DesktopNote("账户通知读取失败，可以刷新重试。") }
            }
            itemsIndexed(liveNotifications, key = { index, note -> "${note.string("id")}:$index" }) { _, note ->
                val notificationId = note.string("id")
                val title = note.string("title")
                val body = note.string("body").ifBlank { note.string("message") }
                val actions = note.objects("actions")
                LaunchedEffect(notificationId, available) {
                    if (notificationId.isNotBlank() && available && notificationId !in reportedNotifications) {
                        reportedNotifications = reportedNotifications + notificationId
                        controller.reportNotificationEvent(notificationId, "displayed")
                    }
                }
                Surface(
                    Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    color = dsh().bgModule,
                ) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (title.isNotBlank()) {
                            Text(title, color = dsh().labelPrimary, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                        }
                        if (body.isNotBlank()) {
                            SelectionContainer { DesktopNote(body) }
                        }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (actions.isEmpty()) {
                                DesktopButton("已阅读", available) { controller.reportNotificationEvent(notificationId, "dismissed") }
                            } else {
                                actions.forEach { action ->
                                    val target = action["target"].objectValue()
                                    val targetType = target.string("type")
                                    val label = action.string("label").ifBlank { if (targetType == "dismiss") "忽略" else "查看" }
                                    DesktopButton(label, available) {
                                        controller.reportNotificationEvent(
                                            notificationId,
                                            if (targetType == "dismiss") "dismissed" else "cta_clicked",
                                        )
                                    }
                                }
                                if (actions.none { it["target"].objectValue().string("type") == "dismiss" }) {
                                    DesktopButton("忽略", available) { controller.reportNotificationEvent(notificationId, "dismissed") }
                                }
                            }
                        }
                    }
                }
            }
            item { DesktopButton("退出电脑账户", available) { controller.checkSignOut() } }
        }
        val links = view["links"].objectValue()
        if (links.string("usageUrl").isNotBlank()) item { DesktopButton("打开完整账户用量", available) { openUrl(links.string("usageUrl")) } }
        if (links.string("topUpUrl").isNotBlank()) item { DesktopButton("充值", available) { openUrl(links.string("topUpUrl")) } }
        item { DesktopBottomSpacer(state) }
    }
    if (state.detail["signOut"].flag()) {
        DesktopConfirm(
            title = "退出电脑账户？",
            description = if (state.detail["running"].flag()) "当前有使用此账户的任务正在运行，退出可能使后续请求失败。会话和独立 API 密钥会保留。" else "移除电脑的账户授权，保留会话与独立 API 密钥。",
            enabled = available,
            close = controller::dismissDetail,
            feedback = state.error,
            feedbackHint = "移除授权后将保留会话与独立 API 密钥。",
            busy = state.busy,
            confirm = controller::signOut,
        )
    }
}

private fun localizedAccountPhase(phase: String): String = when (phase) {
    "initializing" -> "正在初始化"
    "waiting-browser" -> "请在浏览器中完成授权"
    "exchanging" -> "正在交换授权凭据"
    "committing" -> "正在保存登录态"
    "completed" -> "已完成"
    "failed" -> "授权失败"
    "cancelled" -> "已取消"
    else -> phase
}
