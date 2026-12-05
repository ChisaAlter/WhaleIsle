package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ActiveTargetKind
import ai.deepseek.harness.mobile.DshViewModel
import ai.deepseek.harness.mobile.Route
import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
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
internal fun WisleCloudSpaceRow(
    vm: DshViewModel,
    session: CloudSessionRecord,
    onManage: () -> Unit,
) {
    val palette = dsh()
    val c = palette.connection
    val activeSpace = session.spaces.find { it.id == session.activeSpaceId }
    val spaceTitle = activeSpace?.name?.ifBlank { activeSpace.id }
        ?: session.activeSpaceId.ifBlank { "云端空间" }
    val userTitle = session.user?.displayName?.ifBlank {
        session.user?.username?.ifBlank { session.user?.email.orEmpty() }.orEmpty()
    }.orEmpty()
    val serverHost = session.serverDisplayName.ifBlank {
        session.serverOrigin.trim()
            .removePrefix("https://")
            .removePrefix("http://")
            .substringBefore('/')
    }
    val subtitle = listOf(userTitle, serverHost)
        .filter { it.isNotBlank() }
        .joinToString(" · ")

    LaunchedEffect(session.serverOrigin, session.activeSpaceId) {
        if (!vm.cloudBillingBusy) {
            vm.refreshCloudBilling(session.activeSpaceId)
        }
        if (!vm.cloudLinkedServersBusy) {
            vm.refreshCloudLinkedServers()
        }
    }

    val billingAlert = if (vm.cloudBillingError.isNotBlank()) {
        vm.cloudBillingError
    } else {
        vm.cloudBillingSummary?.takeIf { it.account.status == "quota_exceeded" || it.account.status == "frozen" }?.let {
            formatBillingSummaryLine(it)
        }.orEmpty()
    }
    val planBadgeLine = if (billingAlert.isBlank()) {
        vm.cloudBillingSummary?.account?.subscription?.let { sub ->
            val plan = formatSubscriptionPlanTier(sub)
            if (sub.planId.equals("free", ignoreCase = true) && sub.enforcementEnabled) {
                "$plan · 云沙箱 0 分钟（本地/自建免费）"
            } else if (sub.includedComputeMinutes > 0 || sub.remainingComputeMinutes > 0) {
                "$plan · 剩余 ${sub.remainingComputeMinutes} 分钟（1C/2G ${formatComputeHours(sub.remainingComputeMinutes, 60.0)}h）"
            } else {
                plan
            }
        }.orEmpty()
    } else {
        ""
    }
    val isCloudAutoConnecting = vm.connecting && vm.autoConnecting && vm.activeTargetKind == ActiveTargetKind.CLOUD
    val cloudHint = if (isCloudAutoConnecting) "" else vm.cloudConnectionHint
    val cloudConnected = vm.isCloudConnected && !vm.chat.offline
    val rowDotColor = when {
        vm.activeTargetKind == ActiveTargetKind.CLOUD && vm.chat.error.isNotBlank() -> palette.error
        cloudHint.isNotBlank() -> palette.error.copy(alpha = 0.72f)
        cloudConnected -> palette.buttonInfoFill
        else -> c.mark
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier = Modifier
                .weight(1f)
                .heightIn(min = 52.dp)
                .clip(RoundedCornerShape(10.dp))
                .dshClickable(enabled = !isCloudAutoConnecting) {
                    if (vm.connecting && vm.autoConnecting) vm.leaveComputer()
                    vm.connectCloudSpace(session.activeSpaceId)
                }
                .padding(horizontal = 4.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(rowDotColor),
            )
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(horizontal = 10.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                ConnectionTargetTitleRow(
                    title = spaceTitle,
                    connecting = isCloudAutoConnecting,
                    statusHint = cloudHint,
                )
                if (subtitle.isNotBlank()) {
                    Text(
                        text = subtitle,
                        color = c.muted,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (billingAlert.isNotBlank()) {
                    Text(
                        text = billingAlert,
                        color = palette.error,
                        fontSize = 11.sp,
                        lineHeight = 15.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                } else if (planBadgeLine.isNotBlank()) {
                    Text(
                        text = planBadgeLine,
                        color = c.muted,
                        fontSize = 11.sp,
                        lineHeight = 15.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        if (isCloudAutoConnecting) {
            Box(
                modifier = Modifier
                    .widthIn(min = 48.dp)
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .dshClickable(onClick = vm::cancelConnecting)
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "取消",
                    color = c.muted,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
        } else {
            Box(
                modifier = Modifier
                    .widthIn(min = 48.dp)
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .dshClickable(onClick = onManage)
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "管理",
                    color = c.muted,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
        }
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
                .heightIn(min = 48.dp)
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
            .heightIn(min = 48.dp)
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
    val pendingOrigin = vm.cloudPendingSwitchOrigin.trim()
    val initialServerOrigin = pendingOrigin.ifBlank { existing?.serverOrigin.orEmpty() }
    val isOfficialInitial = initialServerOrigin.isBlank() ||
        initialServerOrigin == OFFICIAL_WISLE_CLOUD_URL ||
        CloudGatewayClient.isLegacyOfficialServerUrl(initialServerOrigin)
    var useOfficial by rememberSaveable(pendingOrigin) {
        mutableStateOf(isOfficialInitial)
    }
    var customServerUrl by rememberSaveable(pendingOrigin) {
        mutableStateOf(if (isOfficialInitial) "" else initialServerOrigin)
    }
    var authTab by rememberSaveable(pendingOrigin) {
        mutableStateOf(if (pendingOrigin.isNotBlank() || vm.cloudPendingAuthUrl.isNotBlank()) "token" else "password")
    }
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
        title = "登录云端空间",
        onDismiss = onDismiss,
        feedback = vm.cloudAuthError,
        feedbackHint = "支持官方云或自建服务端，输入账号密码或 Bearer Token 登录。",
        actions = {
            val canProbe = !vm.cloudAuthBusy && targetServerUrl.isNotBlank()
            val canSubmit = !vm.cloudAuthBusy && targetServerUrl.isNotBlank() &&
                if (authTab == "password") usernameOrEmail.isNotBlank() && password.isNotBlank() else accessToken.isNotBlank()
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .border(1.dp, colors.borderL2, RoundedCornerShape(8.dp))
                            .clickable(enabled = canProbe, role = Role.Button) {
                                vm.probeCloudServer(targetServerUrl)
                            }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "探测服务器",
                            color = if (canProbe) colors.labelPrimary else colors.labelCaption,
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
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
                            CircularProgressIndicator(
                                Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                                color = if (canSubmit) colors.labelPrimaryForeground else colors.labelPrimary,
                            )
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
                label = "官方云 (whaleisle.net)",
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
internal fun WisleCloudManageDialog(
    vm: DshViewModel,
    session: CloudSessionRecord,
    onOpenLogin: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = dsh()
    var confirmSignOut by remember { mutableStateOf(false) }

    LaunchedEffect(session.serverOrigin, session.activeSpaceId) {
        if (!vm.cloudBillingBusy) {
            vm.refreshCloudBilling(session.activeSpaceId)
        }
        if (!vm.cloudLinkedServersBusy) {
            vm.refreshCloudLinkedServers()
        }
    }

    val manageError = vm.cloudAuthError.ifBlank {
        if (vm.activeTargetKind == ActiveTargetKind.CLOUD) vm.chat.error else ""
    }
    NativeDialog(
        title = "云端空间",
        onDismiss = onDismiss,
        feedback = manageError,
        feedbackHint = "选择要直连或切换的云端空间。",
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
        CloudSubscriptionActionsBlock(vm = vm, session = session)
        WisleLinkedServersCard(vm = vm, session = session, onOpenLogin = onOpenLogin)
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
                    detail = "${localizedSpaceKind(space.kind)} · ${localizedSpaceRole(space.role)} · ${localizedMachineSpec(space.sandboxMachineSize)} · ${space.id}",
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
        text = "Wisle 账号用于登录官方云或自建服务端并管理云端空间；它与电脑或云空间内部使用的 DeepSeek 模型账号相互独立。",
        color = colors.labelSecondary,
        fontSize = 12.sp,
        lineHeight = 18.sp,
        modifier = Modifier.padding(horizontal = 4.dp),
    )

    val visibleError = vm.cloudAuthError.ifBlank {
        if (vm.activeTargetKind == ActiveTargetKind.CLOUD) vm.chat.error else ""
    }
    if (visibleError.isNotBlank()) {
        Text(
            text = visibleError,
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
                "登录后即可在连接页和设置中直连并切换云端空间，同时保留已配对的本地电脑。",
                color = colors.labelSecondary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.buttonPrimaryFill)
                    .clickable(role = Role.Button) {
                        vm.cloudAuthError = ""
                        showLoginDialog = true
                    }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "登录 Wisle 账号",
                    color = colors.labelPrimaryForeground,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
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
        val cloudConnected = vm.isCloudConnected && !vm.chat.offline
        val cloudSyncing = vm.activeTargetKind == ActiveTargetKind.CLOUD && (vm.connecting || vm.chat.loading) && !vm.chat.offline
        val cloudErrored = vm.activeTargetKind == ActiveTargetKind.CLOUD && (vm.chat.offline || vm.chat.error.isNotBlank())
        val statusText = when {
            cloudConnected -> "连接状态：已直连云端空间（WSS /mobile/v2/ws）"
            cloudSyncing -> "连接状态：${vm.connectionStatus.ifBlank { "正在同步云端空间…" }}"
            cloudErrored -> {
                val reason = vm.chat.error.ifBlank { vm.chat.connLabel }.ifBlank { "请重试或检查空间权限" }
                "连接状态：已断开（$reason）"
            }
            else -> "连接状态：未连接（可在下方直连或切换 Space）"
        }
        val statusColor = when {
            cloudConnected -> colors.buttonInfoFill
            cloudSyncing -> colors.warn
            cloudErrored -> colors.error
            else -> colors.labelTertiary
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
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(statusColor))
                Text(
                    text = statusText,
                    color = statusColor,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
            activeSpace?.let {
                Text(
                    text = "当前空间：${it.name.ifBlank { it.id }}（${localizedSpaceRole(it.role)}）",
                    color = colors.labelSecondary,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
        }

        LaunchedEffect(session.serverOrigin, session.activeSpaceId) {
            if (!vm.cloudBillingBusy) {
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
            Text("订阅算力与账户配额", color = colors.labelTertiary, fontSize = 11.sp)
            CloudBillingInlineSummary(vm = vm, spaceId = session.activeSpaceId)
            CloudSubscriptionActionsBlock(vm = vm, session = session)
        }

        WisleLinkedServersCard(
            vm = vm,
            session = session,
            onOpenLogin = {
                vm.cloudAuthError = ""
                showLoginDialog = true
            },
        )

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
                        detail = "${localizedSpaceKind(space.kind)} · ${localizedSpaceRole(space.role)} · ${localizedMachineSpec(space.sandboxMachineSize)} · ${space.id}",
                        selected = space.id == session.activeSpaceId,
                        onClick = { vm.switchCloudSpace(space.id) },
                    )
                }
            }
            HorizontalDivider(color = colors.borderHair, modifier = Modifier.padding(vertical = 4.dp))
            if (cloudConnected) {
                NativeChoiceRow(
                    label = "断开当前云端连接",
                    onClick = { vm.leaveComputer() },
                )
            } else {
                NativeChoiceRow(
                    label = "直连当前云端空间",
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
        val cloudConnected = vm.isCloudConnected && !vm.chat.offline
        WisleCloudLoginDialog(
            vm = vm,
            autoConnectOnSuccess = !cloudConnected && vm.route == Route.Connect,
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

internal fun formatSubscriptionPlanTier(sub: CloudSubscriptionSummary): String = when (sub.planId.trim().lowercase()) {
    "free" -> "Free"
    "pro" -> "Pro"
    "max" -> "Max"
    else -> sub.planName.ifBlank { sub.planId }.ifBlank { "Free" }
}

private fun formatComputeHours(minutes: Long, divisor: Double): String {
    val safe = minutes.coerceAtLeast(0L)
    val hours = safe / divisor
    return if (hours % 1.0 == 0.0) {
        hours.toLong().toString()
    } else {
        String.format(java.util.Locale.US, "%.1f", hours)
    }
}

private fun formatSubscriptionExpiry(periodEndMs: Long?): String {
    if (periodEndMs == null) return ""
    return runCatching {
        java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.getDefault()).format(java.util.Date(periodEndMs))
    }.getOrDefault("")
}

private fun subscriptionStatusLabel(status: String): String = when (status.trim().lowercase()) {
    "active" -> "正常"
    "expired" -> "已过期"
    "canceled", "cancelled" -> "已取消"
    "past_due" -> "待续费"
    else -> status.ifBlank { "正常" }
}

internal fun localizedMachineSpec(machineSize: String): String = when (machineSize.trim()) {
    "m_2c4g" -> "2C/4G · 2x"
    else -> "1C/2G · 1x"
}

internal fun formatBillingSummaryLine(billing: CloudBillingSummary): String {
    val acct = billing.account
    val balance = formatBillingCents(acct.balanceCents, acct.currency)
    val used = formatBillingCents(acct.usedThisPeriodCents, acct.currency)
    val quota = acct.quotaLimitCents?.let { formatBillingCents(it, acct.currency) } ?: "不限额"
    val sub = acct.subscription
    val suffix = when {
        acct.status == "quota_exceeded" -> " · 配额已超限"
        acct.status == "frozen" -> " · 已冻结"
        sub?.status == "expired" -> " · 订阅已过期"
        else -> ""
    }
    if (sub == null) {
        return "余额 $balance · 本期已用 $used / 配额 $quota$suffix"
    }
    val plan = formatSubscriptionPlanTier(sub)
    if (sub.planId.equals("free", ignoreCase = true) && sub.enforcementEnabled) {
        return "$plan · 云沙箱 0 分钟（本地/自建免费） · 余额 $balance$suffix"
    }
    if (sub.includedComputeMinutes > 0L || sub.remainingComputeMinutes > 0L) {
        val h1 = formatComputeHours(sub.remainingComputeMinutes, 60.0)
        val h2 = formatComputeHours(sub.remainingComputeMinutes, 120.0)
        return "$plan · 剩余 ${sub.remainingComputeMinutes} 分钟（1C/2G ${h1}h · 2C/4G ${h2}h） · 并发 ${sub.activeSandboxes}/${sub.maxConcurrentSandboxes} · 余额 $balance$suffix"
    }
    return "$plan · 并发 ${sub.activeSandboxes}/${sub.maxConcurrentSandboxes} · 余额 $balance · 本期已用 $used$suffix"
}

@Composable
private fun CloudBillingInlineSummary(vm: DshViewModel, spaceId: String) {
    val colors = dsh()
    val billing = vm.cloudBillingSummary
    if (vm.cloudBillingError.isNotBlank()) {
        Text(
            text = vm.cloudBillingError,
            color = colors.error,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
        )
    } else if (vm.cloudBillingBusy && billing == null) {
        Text(
            text = "正在查询云端余额与配额…",
            color = colors.labelTertiary,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
        )
    } else if (billing != null) {
        val sub = billing.account.subscription
        if (sub != null) {
            val planLabel = formatSubscriptionPlanTier(sub)
            val statusLabel = subscriptionStatusLabel(sub.status)
            val computeDetail = when {
                sub.planId.equals("free", ignoreCase = true) && sub.enforcementEnabled ->
                    "0 分钟（Free 仅限本地电脑与自建服务）"
                sub.includedComputeMinutes > 0L || sub.remainingComputeMinutes > 0L -> {
                    val h1 = formatComputeHours(sub.remainingComputeMinutes, 60.0)
                    val h2 = formatComputeHours(sub.remainingComputeMinutes, 120.0)
                    val total = if (sub.includedComputeMinutes > 0L) "${sub.remainingComputeMinutes} / ${sub.includedComputeMinutes}" else sub.remainingComputeMinutes.toString()
                    "$total 分钟（1C/2G ${h1}h · 2C/4G ${h2}h）"
                }
                sub.enforcementEnabled -> "0 分钟"
                else -> "自建模式不限时长"
            }
            Text(
                text = "当前方案：$planLabel（$statusLabel） · 并发 ${sub.activeSandboxes}/${sub.maxConcurrentSandboxes}",
                color = colors.labelPrimary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
            )
            Text(
                text = "算力额度：$computeDetail",
                color = colors.labelSecondary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 1.dp),
            )
            val expiry = formatSubscriptionExpiry(sub.currentPeriodEndMs)
            if (expiry.isNotBlank()) {
                Text(
                    text = "到期时间：$expiry",
                    color = colors.labelTertiary,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                    modifier = Modifier.padding(horizontal = 8.dp),
                )
            }
        }
        Text(
            text = formatBillingSummaryLine(billing),
            color = if (billing.account.status == "quota_exceeded" || billing.account.status == "frozen") colors.error else colors.labelSecondary,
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
    }
    NativeChoiceRow(
        label = if (vm.cloudBillingBusy) "正在刷新余额与配额…" else "刷新余额与配额",
        enabled = !vm.cloudBillingBusy,
        onClick = { vm.refreshCloudBilling(spaceId) },
    )
}

@Composable
private fun CloudSubscriptionActionsBlock(vm: DshViewModel, session: CloudSessionRecord) {
    val sub = vm.cloudBillingSummary?.account?.subscription ?: return
    val colors = dsh()
    var redeemCode by rememberSaveable(session.serverOrigin, session.user?.id.orEmpty()) { mutableStateOf("") }
    var redeemSubmitted by remember { mutableStateOf(false) }

    LaunchedEffect(vm.cloudRedeemBusy, vm.cloudRedeemMessage, vm.cloudRedeemError) {
        if (redeemSubmitted && !vm.cloudRedeemBusy) {
            redeemSubmitted = false
            if (vm.cloudRedeemMessage.isNotBlank() && vm.cloudRedeemError.isBlank()) {
                redeemCode = ""
            }
        }
    }

    HorizontalDivider(color = colors.borderHair, modifier = Modifier.padding(vertical = 4.dp))
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp, vertical = 2.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (session.activeSpaceId.isNotBlank() && !vm.isOwnedCloudSpace(session, session.activeSpaceId)) {
            Text(
                text = "当前为他人共享空间，兑换码将激活到个人账户（不会更改此共享空间配额）。",
                color = colors.labelTertiary,
                fontSize = 11.sp,
                lineHeight = 16.sp,
            )
        }
        NativeField(
            value = redeemCode,
            onValueChange = {
                redeemCode = it
                vm.clearCloudRedeemFeedback()
            },
            label = "订阅兑换码（激活 Pro / Max）",
            enabled = !vm.cloudRedeemBusy,
        )
        val canRedeem = !vm.cloudRedeemBusy && redeemCode.isNotBlank()
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(if (canRedeem) colors.buttonPrimaryFill else colors.bgModule)
                .clickable(enabled = canRedeem, role = Role.Button) {
                    redeemSubmitted = true
                    vm.redeemCloudSubscriptionCode(redeemCode, session.activeSpaceId)
                }
                .padding(horizontal = 12.dp, vertical = 8.dp),
            contentAlignment = Alignment.Center,
        ) {
            if (vm.cloudRedeemBusy) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = colors.labelPrimary,
                    )
                    Text(
                        text = "兑换激活中…",
                        color = colors.labelPrimary,
                        fontSize = 13.sp,
                        lineHeight = 18.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            } else {
                Text(
                    text = "兑换激活",
                    color = if (canRedeem) colors.labelPrimaryForeground else colors.labelCaption,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
        if (vm.cloudRedeemMessage.isNotBlank()) {
            Text(
                text = vm.cloudRedeemMessage,
                color = colors.buttonInfoFill,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }
        if (vm.cloudRedeemError.isNotBlank()) {
            Text(
                text = vm.cloudRedeemError,
                color = colors.error,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }

        val activeSpace = session.spaces.find { it.id == session.activeSpaceId }
        val currentSize = activeSpace?.sandboxMachineSize?.ifBlank { "s_1c2g" } ?: "s_1c2g"
        val role = activeSpace?.role.orEmpty().trim().lowercase()
        val isAdminOrOwner = role == "owner" || role == "admin"
        val canConfigure = activeSpace?.sandboxConfigAllowed ?: isAdminOrOwner
        val isEnforcedFree = sub.enforcementEnabled && sub.planId.equals("free", ignoreCase = true)
        val selectorEnabled = !vm.cloudSandboxConfigBusy && activeSpace != null && !isEnforcedFree && canConfigure

        Spacer(Modifier.height(2.dp))
        Text(
            text = "当前空间算力规格${activeSpace?.let { "（${it.name.ifBlank { it.id }}）" }.orEmpty()}",
            color = colors.labelSecondary,
            fontSize = 12.sp,
            lineHeight = 18.sp,
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("s_1c2g" to "1C/2G · 1x", "m_2c4g" to "2C/4G · 2x").forEach { (sizeKey, sizeLabel) ->
                val sizeAllowed = !sub.enforcementEnabled ||
                    sub.allowedMachineSizes.isEmpty() ||
                    sizeKey in sub.allowedMachineSizes
                CloudModeTab(
                    label = sizeLabel,
                    selected = currentSize == sizeKey,
                    enabled = selectorEnabled && sizeAllowed,
                    modifier = Modifier.weight(1f),
                    onClick = {
                        if (activeSpace != null && sizeKey != currentSize) {
                            vm.updateCloudSpaceSandboxConfig(sizeKey, activeSpace.id)
                        }
                    },
                )
            }
        }
        val specHint = when {
            isEnforcedFree -> "Free 套餐在官方云仅支持本地与自建模式，激活兑换码后可调整云沙箱规格。"
            activeSpace == null -> "请先选择云端空间。"
            !canConfigure -> "仅空间 Owner 或 Admin 可修改云沙箱算力规格。"
            vm.cloudSandboxConfigBusy -> "正在更新当前空间算力规格…"
            else -> "2C/4G 规格按 2x 扣减算力分钟。"
        }
        Text(
            text = specHint,
            color = colors.labelTertiary,
            fontSize = 11.sp,
            lineHeight = 16.sp,
        )
        if (vm.cloudSandboxConfigMessage.isNotBlank()) {
            Text(
                text = vm.cloudSandboxConfigMessage,
                color = colors.buttonInfoFill,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }
        if (vm.cloudSandboxConfigError.isNotBlank()) {
            Text(
                text = vm.cloudSandboxConfigError,
                color = colors.error,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }
    }
}

private fun localizedSpaceKind(kind: String): String = when (kind.lowercase()) {
    "personal" -> "个人空间"
    "team", "org", "organization" -> "团队空间"
    else -> kind
}

private fun localizedSpaceRole(role: String): String = when (role.lowercase()) {
    "owner" -> "所有者"
    "admin" -> "管理员"
    "member", "editor" -> "成员"
    "viewer", "guest" -> "访客"
    else -> role
}
