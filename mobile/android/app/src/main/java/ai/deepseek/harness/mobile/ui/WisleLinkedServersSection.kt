package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.DshViewModel
import ai.deepseek.harness.mobile.remote.CloudSessionRecord
import ai.deepseek.harness.mobile.remote.CloudLinkedServer
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun WisleLinkedServersCard(
    vm: DshViewModel,
    session: CloudSessionRecord,
    onOpenLogin: () -> Unit,
) {
    val colors = dsh()
    val clipboard = LocalClipboardManager.current
    val isSelfHosted = session.serverMode != "official"
    var newName by rememberSaveable(session.serverOrigin, session.user?.id.orEmpty()) { mutableStateOf("") }
    var newOrigin by rememberSaveable(session.serverOrigin, session.user?.id.orEmpty()) { mutableStateOf("") }
    var allowAny by rememberSaveable(session.serverOrigin, session.user?.id.orEmpty()) { mutableStateOf(false) }
    var copiedSnippet by remember { mutableStateOf(false) }
    var createSubmitted by remember { mutableStateOf(false) }

    LaunchedEffect(vm.cloudLinkedServerSecret) {
        copiedSnippet = false
    }

    LaunchedEffect(vm.cloudLinkedServersBusy, vm.cloudLinkedServerSecret, vm.cloudLinkedServersError) {
        if (createSubmitted && !vm.cloudLinkedServersBusy) {
            createSubmitted = false
            if (vm.cloudLinkedServersError.isBlank() && vm.cloudLinkedServerSecret != null) {
                newName = ""
                newOrigin = ""
                allowAny = false
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.bgLayer2)
            .border(1.dp, colors.borderL2, RoundedCornerShape(12.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("联邦自建服务器（Category 2A）", color = colors.labelTertiary, fontSize = 11.sp)
        Text(
            text = if (isSelfHosted) "当前节点：自建服（${session.serverOrigin}）" else "当前节点：官方云（可注册并共享 Wisle OIDC 账号）",
            color = colors.labelPrimary,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.Medium,
        )

        if (isSelfHosted) {
            NativeChoiceRow(
                label = "切回官方云",
                detail = "使用官方云登录并管理全部自建节点",
                enabled = !vm.cloudLinkedServersBusy && !vm.cloudAuthBusy,
                onClick = {
                    vm.prepareSwitchToOfficialCloud()
                    onOpenLogin()
                },
            )
            if (vm.cloudLinkedServersCached) {
                Text(
                    text = "当前处于自建节点，已从本地非敏感缓存显示联邦目录。",
                    color = colors.labelTertiary,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                )
            }
        } else {
            NativeChoiceRow(
                label = if (vm.cloudLinkedServersBusy) "正在同步联邦节点…" else "刷新自建节点列表",
                enabled = !vm.cloudLinkedServersBusy,
                onClick = { vm.refreshCloudLinkedServers() },
            )
        }

        vm.cloudLinkedServerSecret?.let { receipt ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.bgBase)
                    .border(1.dp, colors.buttonInfoFill.copy(alpha = 0.45f), RoundedCornerShape(10.dp))
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = "节点「${receipt.server.name}」一次性 .env 配置（仅本次显示，关闭后不保存）",
                    color = colors.labelPrimary,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.Medium,
                )
                Text(
                    text = receipt.oidcEnvSnippet,
                    color = colors.labelSecondary,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                    fontFamily = FontFamily.Monospace,
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 40.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(colors.buttonPrimaryFill)
                            .clickable(role = Role.Button) {
                                clipboard.setText(AnnotatedString(receipt.oidcEnvSnippet))
                                copiedSnippet = true
                            }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = if (copiedSnippet) "已复制 .env" else "复制 .env 配置",
                            color = colors.labelPrimaryForeground,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 40.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .border(1.dp, colors.borderL2, RoundedCornerShape(8.dp))
                            .clickable(role = Role.Button) {
                                copiedSnippet = false
                                vm.dismissCloudLinkedServerSecret()
                            }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "我已复制，关闭",
                            color = colors.labelPrimary,
                            fontSize = 12.sp,
                        )
                    }
                }
            }
        }

        if (vm.cloudPendingAuthUrl.isNotBlank() && vm.cloudPendingSwitchOrigin.isNotBlank()) {
            NativeChoiceRow(
                label = "授权后点击打开登录窗口（${vm.cloudPendingSwitchOrigin}）",
                detail = "或重新打开浏览器 OIDC 授权页",
                onClick = onOpenLogin,
            )
            NativeChoiceRow(
                label = "重新打开节点 OIDC 授权页",
                onClick = { vm.openExternal(vm.cloudPendingAuthUrl) },
            )
        }

        if (vm.cloudLinkedServers.isEmpty()) {
            Text(
                text = "暂无已关联的自建 Wisle-Cloud 服务器。",
                color = colors.labelTertiary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        } else {
            for (srv in vm.cloudLinkedServers) {
                LinkedServerItemBlock(
                    server = srv,
                    isCurrent = session.serverOrigin == srv.serverOrigin,
                    canManage = !isSelfHosted && vm.cloudLinkedServersEnabled,
                    busy = vm.cloudLinkedServersBusy || vm.cloudAuthBusy,
                    onConnect = { vm.switchToCloudLinkedServer(srv.serverOrigin, srv.oidcProviderId) },
                    onTogglePolicy = {
                        vm.updateCloudLinkedServer(id = srv.id, allowAnyWisleUser = !srv.allowAnyWisleUser)
                    },
                    onRotateSecret = {
                        copiedSnippet = false
                        vm.rotateCloudLinkedServerSecret(srv.id)
                    },
                    onDelete = { vm.deleteCloudLinkedServer(srv.id) },
                )
            }
        }

        if (vm.cloudLinkedServerMessage.isNotBlank()) {
            Text(vm.cloudLinkedServerMessage, color = colors.buttonInfoFill, fontSize = 12.sp, lineHeight = 18.sp)
        }
        if (vm.cloudLinkedServersError.isNotBlank()) {
            Text(vm.cloudLinkedServersError, color = colors.error, fontSize = 12.sp, lineHeight = 18.sp)
        }

        if (!isSelfHosted && vm.cloudLinkedServersEnabled) {
            HorizontalDivider(color = colors.borderHair, modifier = Modifier.padding(vertical = 4.dp))
            Text("添加自建 Wisle-Cloud 节点", color = colors.labelSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            NativeField(
                value = newName,
                onValueChange = { newName = it },
                label = "节点名称（例如 Tokyo VPS）",
                enabled = !vm.cloudLinkedServersBusy,
            )
            NativeField(
                value = newOrigin,
                onValueChange = { newOrigin = it },
                label = "服务器源地址（https://...）",
                enabled = !vm.cloudLinkedServersBusy,
            )
            NativeChoiceRow(
                label = if (allowAny) "登录策略：允许所有 Wisle 用户" else "登录策略：仅限当前 Wisle 账号（点此切换）",
                selected = allowAny,
                enabled = !vm.cloudLinkedServersBusy,
                onClick = { allowAny = !allowAny },
            )
            val canAdd = !vm.cloudLinkedServersBusy && newName.isNotBlank() && newOrigin.isNotBlank()
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (canAdd) colors.buttonPrimaryFill else colors.bgModule)
                    .clickable(enabled = canAdd, role = Role.Button) {
                        copiedSnippet = false
                        createSubmitted = true
                        vm.createCloudLinkedServer(
                            name = newName.trim(),
                            serverOrigin = newOrigin.trim(),
                            allowAnyWisleUser = allowAny,
                        )
                    }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = if (vm.cloudLinkedServersBusy) "提交中…" else "添加并生成 OIDC 凭据",
                    color = if (canAdd) colors.labelPrimaryForeground else colors.labelCaption,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

@Composable
private fun LinkedServerItemBlock(
    server: CloudLinkedServer,
    isCurrent: Boolean,
    canManage: Boolean,
    busy: Boolean,
    onConnect: () -> Unit,
    onTogglePolicy: () -> Unit,
    onRotateSecret: () -> Unit,
    onDelete: () -> Unit,
) {
    val colors = dsh()
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(colors.bgBase)
            .border(1.dp, if (isCurrent) colors.buttonInfoFill else colors.borderL2, RoundedCornerShape(10.dp))
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            text = if (isCurrent) "${server.name}（当前连接）" else server.name,
            color = colors.labelPrimary,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            text = "${server.serverOrigin} · ${if (server.allowAnyWisleUser) "允许所有 Wisle 用户" else "仅本人账号"}",
            color = colors.labelSecondary,
            fontSize = 11.sp,
            lineHeight = 16.sp,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        if (!isCurrent) {
            NativeChoiceRow(
                label = "直连切换（Wisle OIDC）",
                enabled = !busy,
                onClick = onConnect,
            )
        }
        if (canManage) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                CompactActionChip("策略", enabled = !busy, danger = false, modifier = Modifier.weight(1f), onClick = onTogglePolicy)
                CompactActionChip("轮换密钥", enabled = !busy, danger = false, modifier = Modifier.weight(1f), onClick = onRotateSecret)
                CompactActionChip("移除", enabled = !busy, danger = true, modifier = Modifier.weight(1f), onClick = onDelete)
            }
        }
    }
}

@Composable
private fun CompactActionChip(
    label: String,
    enabled: Boolean,
    danger: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val colors = dsh()
    Box(
        modifier = modifier
            .heightIn(min = 38.dp)
            .clip(RoundedCornerShape(8.dp))
            .border(1.dp, if (danger) colors.error.copy(alpha = 0.45f) else colors.borderL2, RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            color = when {
                !enabled -> colors.labelCaption
                danger -> colors.error
                else -> colors.labelSecondary
            },
            fontSize = 11.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
