package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.DshViewModel
import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun WisleCloudConnectCard(vm: DshViewModel) {
    val session = vm.cloudSession
    val palette = dsh()
    val c = palette.connection
    var showLoginDialog by rememberSaveable { mutableStateOf(false) }
    var showManageDialog by rememberSaveable { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(c.panel)
            .border(1.dp, c.panelBorder, RoundedCornerShape(14.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = "Wisle 云端空间（24/7 在线）",
                    color = c.ink,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                if (session == null) {
                    Text(
                        text = "登录 Wisle 账号直连云端 Workspace，不依赖本地电脑开机",
                        color = c.muted,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                    )
                } else {
                    val activeSpace = session.spaces.find { it.id == session.activeSpaceId }
                    val spaceTitle = activeSpace?.name?.ifBlank { activeSpace.id }
                        ?: session.activeSpaceId.ifBlank { "默认空间" }
                    val userTitle = session.user?.displayName?.ifBlank {
                        session.user?.username?.ifBlank { session.user?.email.orEmpty() }.orEmpty()
                    }.orEmpty()
                    val serverTitle = session.serverDisplayName.ifBlank { session.serverOrigin }
                    val summary = listOf(spaceTitle, userTitle, serverTitle)
                        .filter { it.isNotBlank() }
                        .joinToString(" · ")
                    Text(
                        text = summary,
                        color = c.muted,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    LaunchedEffect(session.serverOrigin, session.activeSpaceId) {
                        if (vm.cloudBillingSummary == null && !vm.cloudBillingBusy) {
                            vm.refreshCloudBilling(session.activeSpaceId)
                        }
                    }
                    vm.cloudBillingSummary?.let { billing ->
                        Text(
                            text = formatBillingSummaryLine(billing),
                            color = if (billing.account.status == "quota_exceeded") palette.error else c.muted,
                            fontSize = 11.sp,
                            lineHeight = 16.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    } ?: vm.cloudBillingError.takeIf { it.isNotBlank() }?.let { err ->
                        Text(
                            text = err,
                            color = palette.error,
                            fontSize = 11.sp,
                            lineHeight = 16.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }

        if (session == null) {
            CloudCardButton(
                label = "登录 Wisle 云端空间",
                primary = true,
                onClick = {
                    vm.cloudAuthError = ""
                    showLoginDialog = true
                },
            )
        } else {
            val activeSpace = session.spaces.find { it.id == session.activeSpaceId }
            val spaceTitle = activeSpace?.name?.ifBlank { activeSpace.id }
                ?: session.activeSpaceId.ifBlank { "默认空间" }
            CloudCardButton(
                label = "直连 $spaceTitle",
                primary = true,
                onClick = { vm.connectCloudSpace(session.activeSpaceId) },
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(Modifier.weight(1f)) {
                    CloudCardButton(
                        label = if (session.spaces.size > 1) "切换空间 (${session.spaces.size})" else "管理云空间",
                        primary = false,
                        onClick = { showManageDialog = true },
                    )
                }
                Box(Modifier.weight(1f)) {
                    CloudCardButton(
                        label = "切换账号",
                        primary = false,
                        onClick = {
                            vm.cloudAuthError = ""
                            showLoginDialog = true
                        },
                    )
                }
            }
        }
    }

    if (showLoginDialog) {
        WisleCloudLoginDialog(
            vm = vm,
            autoConnectOnSuccess = true,
            onDismiss = { showLoginDialog = false },
        )
    }
    if (showManageDialog && session != null) {
        WisleCloudManageDialog(
            vm = vm,
            session = session,
            onOpenLogin = {
                showManageDialog = false
                vm.cloudAuthError = ""
                showLoginDialog = true
            },
            onDismiss = { showManageDialog = false },
        )
    }
}

@Composable
private fun CloudCardButton(
    label: String,
    primary: Boolean,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val c = dsh().connection
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 42.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (primary) c.primary else Color.Transparent)
            .border(1.dp, if (primary) Color.Transparent else c.panelBorder, RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            color = if (!enabled) c.muted else if (primary) c.primaryInk else c.ink,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun CloudPasswordField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    enabled: Boolean = true,
) {
    val colors = dsh()
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            enabled = enabled,
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            textStyle = TextStyle(color = colors.labelPrimary, fontSize = 16.sp, lineHeight = 24.sp),
            cursorBrush = SolidColor(colors.buttonInfoFill),
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(colors.bgBase)
                .border(1.dp, colors.borderL2, RoundedCornerShape(8.dp))
                .padding(12.dp)
                .semantics { contentDescription = label },
        )
    }
}

@Composable
private fun CloudModeTab(label: String, selected: Boolean, enabled: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val colors = dsh()
    Box(
        modifier = modifier
            .heightIn(min = 38.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) colors.navActive else colors.bgBase)
            .border(1.dp, if (selected) colors.buttonInfoFill else colors.borderL2, RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            color = if (selected) colors.labelPrimary else colors.labelSecondary,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
internal fun WisleCloudLoginDialog(
    vm: DshViewModel,
    autoConnectOnSuccess: Boolean = true,
    onDismiss: () -> Unit,
) {
    val colors = dsh()
    val existing = vm.cloudSession
    var useOfficial by rememberSaveable {
        mutableStateOf(existing?.serverOrigin.isNullOrBlank() || existing?.serverOrigin == OFFICIAL_WISLE_CLOUD_URL)
    }
    var customServerUrl by rememberSaveable {
        mutableStateOf(existing?.serverOrigin?.takeIf { it != OFFICIAL_WISLE_CLOUD_URL }.orEmpty())
    }
    var authTab by rememberSaveable { mutableStateOf("password") }
    var usernameOrEmail by rememberSaveable { mutableStateOf(existing?.user?.username.orEmpty()) }
    var password by rememberSaveable { mutableStateOf("") }
    var accessToken by rememberSaveable { mutableStateOf("") }
    var spaceOverride by rememberSaveable { mutableStateOf("") }
    var submitted by remember { mutableStateOf(false) }

    val targetServerUrl = if (useOfficial) OFFICIAL_WISLE_CLOUD_URL else customServerUrl.trim()

    LaunchedEffect(targetServerUrl) {
        if (targetServerUrl.isNotBlank()) {
            vm.refreshCloudAuthProviders(targetServerUrl)
        }
    }

    LaunchedEffect(vm.cloudAuthBusy, vm.cloudAuthError, vm.cloudSession) {
        if (submitted && !vm.cloudAuthBusy) {
            submitted = false
            if (vm.cloudAuthError.isBlank() && vm.cloudSession != null) {
                onDismiss()
            }
        }
    }

    NativeDialog(
        title = "登录 Wisle 云端空间",
        onDismiss = onDismiss,
        feedback = vm.cloudAuthError,
        actions = {
            val canSubmit = !vm.cloudAuthBusy && targetServerUrl.isNotBlank() &&
                if (authTab == "password") usernameOrEmail.isNotBlank() && password.isNotBlank() else accessToken.isNotBlank()
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) {
                    NativeChoiceRow(
                        label = "探测服务器",
                        enabled = !vm.cloudAuthBusy && targetServerUrl.isNotBlank(),
                        onClick = { vm.probeCloudServer(targetServerUrl) },
                    )
                }
                Box(Modifier.weight(1f)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (canSubmit) colors.buttonPrimaryFill else colors.bgModule)
                            .clickable(enabled = canSubmit, role = Role.Button) {
                                submitted = true
                                if (authTab == "password") {
                                    vm.signInCloudPassword(
                                        serverUrl = targetServerUrl,
                                        usernameOrEmail = usernameOrEmail,
                                        password = password,
                                        autoConnect = autoConnectOnSuccess,
                                    )
                                } else {
                                    vm.signInCloudToken(
                                        serverUrl = targetServerUrl,
                                        accessToken = accessToken,
                                        spaceId = spaceOverride,
                                        autoConnect = autoConnectOnSuccess,
                                    )
                                }
                            }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (vm.cloudAuthBusy) {
                            CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = colors.labelPrimaryForeground)
                        } else {
                            Text(
                                text = if (autoConnectOnSuccess) "登录并直连" else "登录",
                                color = if (canSubmit) colors.labelPrimaryForeground else colors.labelCaption,
                                fontSize = 14.sp,
                                lineHeight = 20.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        },
    ) {
        Text("服务器类型", color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CloudModeTab(
                label = "官方云 (cloud.wisle.ai)",
                selected = useOfficial,
                enabled = !vm.cloudAuthBusy,
                modifier = Modifier.weight(1f),
                onClick = { useOfficial = true },
            )
            CloudModeTab(
                label = "自建服务器",
                selected = !useOfficial,
                enabled = !vm.cloudAuthBusy,
                modifier = Modifier.weight(1f),
                onClick = { useOfficial = false },
            )
        }
        if (!useOfficial) {
            NativeField(
                value = customServerUrl,
                onValueChange = { customServerUrl = it },
                label = "自建服务器地址（https://...）",
                enabled = !vm.cloudAuthBusy,
            )
        }
        vm.cloudProbeInfo?.let { info ->
            Text(
                text = "已识别：${info.displayName}（${if (info.serverMode == "official") "官方云" else "自建服"} · ${info.authMethods.joinToString("/").ifBlank { "Bearer" }}）",
                color = colors.labelTertiary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                modifier = Modifier.padding(vertical = 2.dp),
            )
        }
        Spacer(Modifier.height(4.dp))
        Text("登录方式", color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CloudModeTab(
                label = "账密登录",
                selected = authTab == "password",
                enabled = !vm.cloudAuthBusy,
                modifier = Modifier.weight(1f),
                onClick = { authTab = "password" },
            )
            CloudModeTab(
                label = "Bearer Token",
                selected = authTab == "token",
                enabled = !vm.cloudAuthBusy,
                modifier = Modifier.weight(1f),
                onClick = { authTab = "token" },
            )
        }
        Spacer(Modifier.height(4.dp))
        if (authTab == "password") {
            NativeField(
                value = usernameOrEmail,
                onValueChange = { usernameOrEmail = it },
                label = "Wisle 用户名或邮箱",
                enabled = !vm.cloudAuthBusy,
            )
            CloudPasswordField(
                value = password,
                onValueChange = { password = it },
                label = "登录密码",
                enabled = !vm.cloudAuthBusy,
            )
        } else {
            NativeField(
                value = accessToken,
                onValueChange = { accessToken = it },
                label = "Wisle Bearer JWT Token",
                enabled = !vm.cloudAuthBusy,
                minLines = 2,
            )
            NativeField(
                value = spaceOverride,
                onValueChange = { spaceOverride = it },
                label = "默认 Space ID（可选）",
                enabled = !vm.cloudAuthBusy,
            )
        }
        if (vm.cloudProvidersBusy && vm.cloudAuthProviders.isEmpty()) {
            Text(
                text = "正在加载第三方登录入口…",
                color = colors.labelTertiary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                modifier = Modifier.padding(top = 6.dp),
            )
        }
        if (vm.cloudAuthProviders.isNotEmpty()) {
            HorizontalDivider(color = colors.borderHair, modifier = Modifier.padding(vertical = 6.dp))
            Text("第三方账号快捷登录", color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
            for (provider in vm.cloudAuthProviders) {
                NativeChoiceRow(
                    label = "使用 ${provider.name.ifBlank { provider.id }} 登录",
                    detail = "浏览器安全授权（${provider.kind.ifBlank { "oidc" }.uppercase()}）",
                    enabled = !vm.cloudAuthBusy && targetServerUrl.isNotBlank(),
                    onClick = { vm.startExternalCloudAuth(targetServerUrl, provider.id) },
                )
            }
        }
        if (vm.cloudPendingAuthUrl.isNotBlank()) {
            NativeChoiceRow(
                label = "点此重新打开授权浏览器页",
                detail = "授权完成后请切回 Token 登录粘贴 JWT",
                onClick = {
                    authTab = "token"
                    vm.openExternal(vm.cloudPendingAuthUrl)
                },
            )
        }
    }
}

@Composable
private fun WisleCloudManageDialog(
    vm: DshViewModel,
    session: CloudSessionRecord,
    onOpenLogin: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = dsh()
    var confirmSignOut by remember { mutableStateOf(false) }

    LaunchedEffect(session.serverOrigin, session.activeSpaceId) {
        if (vm.cloudBillingSummary == null && !vm.cloudBillingBusy) {
            vm.refreshCloudBilling(session.activeSpaceId)
        }
    }

    NativeDialog(
        title = "Wisle 云端空间",
        onDismiss = onDismiss,
        feedback = vm.cloudAuthError,
    ) {
        val userName = session.user?.displayName?.ifBlank { session.user?.username.orEmpty() }.orEmpty()
        Text(
            text = "${userName.ifBlank { "已登录账号" }} · ${session.serverDisplayName.ifBlank { session.serverOrigin }}",
            color = colors.labelSecondary,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
        )
        CloudBillingInlineSummary(vm = vm, spaceId = session.activeSpaceId)
        if (session.spaces.isEmpty()) {
            Text(
                text = "当前账号暂无 Space，将连接默认工作区。",
                color = colors.labelTertiary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            )
        } else {
            for (space in session.spaces) {
                NativeChoiceRow(
                    label = space.name.ifBlank { space.id },
                    detail = "${space.kind} · ${space.role} · ${space.id}",
                    selected = space.id == session.activeSpaceId,
                    onClick = {
                        onDismiss()
                        vm.connectCloudSpace(space.id)
                    },
                )
            }
        }
        HorizontalDivider(color = colors.borderHair, modifier = Modifier.padding(vertical = 4.dp))
        NativeChoiceRow(
            label = if (vm.cloudAuthBusy) "正在刷新空间…" else "刷新空间列表",
            enabled = !vm.cloudAuthBusy,
            onClick = { vm.refreshCloudAccount() },
        )
        NativeChoiceRow(
            label = "更换服务器或切换 Wisle 账号",
            onClick = onOpenLogin,
        )
        NativeChoiceRow(
            label = "退出 Wisle 账号",
            danger = true,
            onClick = { confirmSignOut = true },
        )
    }

    if (confirmSignOut) {
        NativeDialog(
            title = "退出 Wisle 账号？",
            onDismiss = { confirmSignOut = false },
            actions = {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.weight(1f)) {
                        NativeChoiceRow("取消", onClick = { confirmSignOut = false })
                    }
                    Box(Modifier.weight(1f)) {
                        NativeChoiceRow("确认退出", danger = true, onClick = {
                            confirmSignOut = false
                            onDismiss()
                            vm.signOutCloud()
                        })
                    }
                }
            },
        ) {
            Text(
                text = "退出后将清除本机保存的 Wisle 云端 JWT 凭据（已配对的本地电脑不受影响）。",
                color = colors.labelSecondary,
                fontSize = 13.sp,
                lineHeight = 20.sp,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            )
        }
    }
}

@Composable
internal fun WisleAccountSettingsSection(vm: DshViewModel) {
    val colors = dsh()
    val session = vm.cloudSession
    var showLoginDialog by rememberSaveable { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }

    Text(
        text = "Wisle 账号用于登录官方云或自建 Wisle-Cloud 并管理 24/7 云端 Space；它与电脑或云空间内部使用的 DeepSeek 模型账号相互独立。",
        color = colors.labelSecondary,
        fontSize = 12.sp,
        lineHeight = 18.sp,
        modifier = Modifier.padding(horizontal = 4.dp),
    )

    if (vm.cloudAuthError.isNotBlank()) {
        Text(
            text = vm.cloudAuthError,
            color = colors.error,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(colors.error.copy(alpha = 0.08f))
                .padding(horizontal = 12.dp, vertical = 8.dp),
        )
    }

    if (session == null) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(colors.bgLayer2)
                .border(1.dp, colors.borderL2, RoundedCornerShape(12.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("未登录 Wisle 账号", color = colors.labelPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(
                "登录后即可在连接页和设置中直连云端空间、切换多 Space，并随时保留或切换已配对的本地电脑。",
                color = colors.labelSecondary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
            NativeChoiceRow(
                label = "登录 Wisle 账号（官方云 / 自建服）",
                selected = true,
                onClick = {
                    vm.cloudAuthError = ""
                    showLoginDialog = true
                },
            )
        }
    } else {
        val activeSpace = session.spaces.find { it.id == session.activeSpaceId }
        val userName = session.user?.displayName?.ifBlank { session.user?.username.orEmpty() }.orEmpty()
            .ifBlank { "Wisle 用户" }
        val userMeta = listOfNotNull(
            session.user?.username?.takeIf { it.isNotBlank() }?.let { "@$it" },
            session.user?.email?.takeIf { it.isNotBlank() },
            session.user?.authProvider?.takeIf { it.isNotBlank() },
        ).joinToString(" · ")

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(colors.bgLayer2)
                .border(1.dp, colors.borderL2, RoundedCornerShape(12.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("当前账号", color = colors.labelTertiary, fontSize = 11.sp)
            Text(userName, color = colors.labelPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            if (userMeta.isNotBlank()) {
                Text(userMeta, color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = "服务器：${session.serverDisplayName.ifBlank { session.serverOrigin }}（${if (session.serverMode == "official") "官方云" else "自建服"} · ${session.serverOrigin}）",
                color = colors.labelSecondary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
            Text(
                text = if (vm.isCloudConnected) "连接状态：已直连云端空间（WSS /mobile/v2/ws）" else "连接状态：未连接（可在下方直连或切换 Space）",
                color = if (vm.isCloudConnected) colors.buttonInfoFill else colors.labelTertiary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
            activeSpace?.let {
                Text(
                    text = "当前空间：${it.name.ifBlank { it.id }}（${it.role}）",
                    color = colors.labelSecondary,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
        }

        LaunchedEffect(session.serverOrigin, session.activeSpaceId) {
            if (vm.cloudBillingSummary == null && !vm.cloudBillingBusy) {
                vm.refreshCloudBilling(session.activeSpaceId)
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(colors.bgLayer2)
                .border(1.dp, colors.borderL2, RoundedCornerShape(12.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("账户余额与周期配额", color = colors.labelTertiary, fontSize = 11.sp)
            CloudBillingInlineSummary(vm = vm, spaceId = session.activeSpaceId)
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(colors.bgLayer2)
                .border(1.dp, colors.borderL2, RoundedCornerShape(12.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("云端空间（Space）", color = colors.labelTertiary, fontSize = 11.sp)
            if (session.spaces.isEmpty()) {
                Text(
                    text = "服务器未返回额外 Space，将使用默认工作区。",
                    color = colors.labelTertiary,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
            } else {
                for (space in session.spaces) {
                    NativeChoiceRow(
                        label = space.name.ifBlank { space.id },
                        detail = "${space.kind} · ${space.role} · ${space.id}",
                        selected = space.id == session.activeSpaceId,
                        onClick = { vm.switchCloudSpace(space.id) },
                    )
                }
            }
            HorizontalDivider(color = colors.borderHair, modifier = Modifier.padding(vertical = 4.dp))
            if (vm.isCloudConnected) {
                NativeChoiceRow(
                    label = "断开当前云端连接",
                    onClick = { vm.leaveComputer() },
                )
            } else {
                NativeChoiceRow(
                    label = "直连当前云端空间",
                    selected = true,
                    onClick = {
                        vm.panel = ""
                        vm.connectCloudSpace(session.activeSpaceId)
                    },
                )
            }
            NativeChoiceRow(
                label = if (vm.cloudAuthBusy) "正在刷新空间…" else "刷新 Wisle 账号与空间",
                enabled = !vm.cloudAuthBusy,
                onClick = { vm.refreshCloudAccount() },
            )
            NativeChoiceRow(
                label = "切换 Wisle 服务器 / 重新登录",
                onClick = {
                    vm.cloudAuthError = ""
                    showLoginDialog = true
                },
            )
            NativeChoiceRow(
                label = "退出 Wisle 账号",
                danger = true,
                onClick = { confirmSignOut = true },
            )
        }
    }

    if (showLoginDialog) {
        WisleCloudLoginDialog(
            vm = vm,
            autoConnectOnSuccess = !vm.isCloudConnected && vm.route == ai.deepseek.harness.mobile.Route.Connect,
            onDismiss = { showLoginDialog = false },
        )
    }

    if (confirmSignOut) {
        NativeDialog(
            title = "退出 Wisle 账号？",
            onDismiss = { confirmSignOut = false },
            actions = {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.weight(1f)) {
                        NativeChoiceRow("取消", onClick = { confirmSignOut = false })
                    }
                    Box(Modifier.weight(1f)) {
                        NativeChoiceRow("确认退出", danger = true, onClick = {
                            confirmSignOut = false
                            vm.signOutCloud()
                        })
                    }
                }
            },
        ) {
            Text(
                text = "将清除本机加密存储的 Wisle JWT 凭据，并断开当前云端空间；已配对电脑和本地设置不会被移除。",
                color = colors.labelSecondary,
                fontSize = 13.sp,
                lineHeight = 20.sp,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            )
        }
    }
}

internal fun formatBillingCents(cents: Long, currency: String = "USD"): String {
    val amount = String.format(java.util.Locale.US, "%.2f", cents / 100.0)
    val code = currency.trim().uppercase()
    return when (code) {
        "CNY", "RMB" -> "¥$amount"
        "USD", "" -> "$$amount"
        else -> "$amount $code"
    }
}

internal fun formatBillingSummaryLine(billing: CloudBillingSummary): String {
    val acct = billing.account
    val balance = formatBillingCents(acct.balanceCents, acct.currency)
    val used = formatBillingCents(acct.usedThisPeriodCents, acct.currency)
    val quota = acct.quotaLimitCents?.let { formatBillingCents(it, acct.currency) } ?: "不限额"
    val suffix = when (acct.status) {
        "quota_exceeded" -> " · 配额已超限"
        "frozen" -> " · 已冻结"
        else -> ""
    }
    return "余额 $balance · 本期已用 $used / 配额 $quota$suffix"
}

@Composable
private fun CloudBillingInlineSummary(vm: DshViewModel, spaceId: String) {
    val colors = dsh()
    val billing = vm.cloudBillingSummary
    if (billing != null) {
        Text(
            text = formatBillingSummaryLine(billing),
            color = if (billing.account.status == "quota_exceeded") colors.error else colors.labelSecondary,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
        )
        for (item in billing.items.take(2)) {
            val sign = if (item.amountCents > 0) "+" else ""
            val label = item.description.ifBlank { item.kind }
            Text(
                text = "账本：$label ($sign${formatBillingCents(item.amountCents, item.currency)})",
                color = colors.labelTertiary,
                fontSize = 11.sp,
                lineHeight = 16.sp,
                modifier = Modifier.padding(horizontal = 8.dp),
            )
        }
    } else if (vm.cloudBillingBusy) {
        Text(
            text = "正在查询云端余额与配额…",
            color = colors.labelTertiary,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
        )
    } else if (vm.cloudBillingError.isNotBlank()) {
        Text(
            text = vm.cloudBillingError,
            color = colors.error,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
        )
    }
    NativeChoiceRow(
        label = if (vm.cloudBillingBusy) "正在刷新余额与配额…" else "刷新余额与配额",
        enabled = !vm.cloudBillingBusy,
        onClick = { vm.refreshCloudBilling(spaceId) },
    )
}
