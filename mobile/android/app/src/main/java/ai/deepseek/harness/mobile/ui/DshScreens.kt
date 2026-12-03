package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ActiveTargetKind
import ai.deepseek.harness.mobile.DshViewModel
import ai.deepseek.harness.mobile.Route
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val Capsule = RoundedCornerShape(18.dp)
private val FieldShape = RoundedCornerShape(8.dp)
private val ConnectionDockShape = RoundedCornerShape(24.dp)
private val ConnectionStars = listOf(
    0.09f to 0.18f,
    0.22f to 0.38f,
    0.37f to 0.12f,
    0.51f to 0.31f,
    0.69f to 0.16f,
    0.84f to 0.36f,
    0.94f to 0.10f,
)
private val ConnectionParticles = listOf(
    0.18f to 0.74f,
    0.72f to 0.82f,
    0.42f to 0.91f,
)

@Composable
internal fun ConnectionScene(modifier: Modifier = Modifier) {
    val connection = dsh().connection
    val stops = remember(connection) { connection.sceneStops.toTypedArray() }
    val hazePrimaryColors = remember(connection) { listOf(connection.hazePrimary, Color.Transparent) }
    val hazeSecondaryColors = remember(connection) { listOf(connection.hazeSecondary, Color.Transparent) }
    val seaLightColors = remember(connection) { listOf(connection.seaLight, Color.Transparent) }
    Canvas(modifier) {
        val horizon = size.height * 0.62f
        drawRect(
            brush = Brush.verticalGradient(colorStops = stops),
        )
        val firstHazeCenter = Offset(size.width * 0.16f, size.height * 0.18f)
        drawCircle(
            brush = Brush.radialGradient(
                colors = hazePrimaryColors,
                center = firstHazeCenter,
                radius = size.width * 0.58f,
            ),
            radius = size.width * 0.58f,
            center = firstHazeCenter,
        )
        val secondHazeCenter = Offset(size.width * 0.86f, size.height * 0.20f)
        drawCircle(
            brush = Brush.radialGradient(
                colors = hazeSecondaryColors,
                center = secondHazeCenter,
                radius = size.width * 0.52f,
            ),
            radius = size.width * 0.52f,
            center = secondHazeCenter,
        )
        if (connection.star.alpha > 0f) {
            ConnectionStars.forEachIndexed { index, (x, y) ->
                drawCircle(
                    color = connection.star.copy(alpha = connection.star.alpha * (0.72f + index % 3 * 0.12f)),
                    radius = (0.8f + index % 3 * 0.22f).dp.toPx(),
                    center = Offset(size.width * x, size.height * y),
                )
            }
        }
        drawRect(
            brush = Brush.radialGradient(
                colors = seaLightColors,
                center = Offset(size.width * 0.5f, horizon),
                radius = size.width.coerceAtLeast(size.height * 0.46f),
            ),
            topLeft = Offset(0f, horizon),
        )
        drawLine(
            color = connection.hairline,
            start = Offset(0f, horizon),
            end = Offset(size.width, horizon),
            strokeWidth = 1.dp.toPx(),
        )
        ConnectionParticles.forEachIndexed { index, (x, y) ->
            drawCircle(
                color = connection.particle.copy(alpha = connection.particle.alpha * (1f - index * 0.12f)),
                radius = (0.75f + index * 0.12f).dp.toPx(),
                center = Offset(size.width * x, size.height * y),
            )
        }
    }
}

@Composable
private fun ConnectionBrand() {
    WhaleWordmark()
}

@Composable
private fun ConnectionLayout(
    topEndAction: (@Composable () -> Unit)? = null,
    dockActions: (@Composable () -> Unit)? = null,
    dockContent: @Composable () -> Unit,
) {
    val connection = dsh().connection
    val density = LocalDensity.current
    val imeInsets = WindowInsets.ime
    val imeVisible by remember(imeInsets, density) { derivedStateOf { imeInsets.getBottom(density) > 0 } }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val compact = maxHeight < 540.dp
        val maxDockHeight = maxHeight * if (compact) 0.62f else 0.58f
        ConnectionScene(Modifier.fillMaxSize())
        Box(
            Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.safeDrawing.union(WindowInsets.ime)),
        ) {
            if (topEndAction != null && !imeVisible) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(top = 4.dp, end = 8.dp),
                ) {
                    topEndAction()
                }
            }
            Column(
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Bottom,
            ) {
                if (!imeVisible) {
                    Box(
                        Modifier.weight(1f).fillMaxWidth(),
                        contentAlignment = Alignment.Center,
                    ) {
                        ConnectionBrand()
                    }
                }
                Column(
                    Modifier
                        .widthIn(max = 440.dp)
                        .fillMaxWidth()
                        .then(if (imeVisible) Modifier else Modifier.heightIn(max = maxDockHeight))
                        .shadow(
                            elevation = 16.dp,
                            shape = ConnectionDockShape,
                            clip = false,
                            ambientColor = connection.panelShadow,
                            spotColor = connection.panelShadow,
                        )
                        .clip(ConnectionDockShape)
                        .background(connection.panel)
                        .border(1.dp, connection.panelBorder, ConnectionDockShape),
                ) {
                    Column(
                        Modifier
                            .weight(1f, fill = false)
                            .fillMaxWidth()
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 16.dp, vertical = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        content = { dockContent() },
                    )
                    if (dockActions != null) {
                        Box(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
                            dockActions()
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun DshRoot(
    vm: DshViewModel,
    onRequestScan: () -> Unit,
    onOpenAppSettings: () -> Unit,
) {
    val palette = dsh()
    Box(Modifier.fillMaxSize().background(palette.bgBase)) {
        if (vm.panel == "settings") NativeSettingsScreen(vm, onClose = { vm.panel = "" })
        else when (vm.route) {
            Route.Connect -> ConnectScreen(
                vm = vm,
                onRequestScan = onRequestScan,
                pasteExpanded = vm.pasteExpanded,
                pasteFocusRequestId = vm.pasteFocusRequestId,
                onPasteExpandedChange = vm::updatePasteExpanded,
            )
            Route.Permission -> PermissionScreen(
                onUsePaste = vm::openPasteEntry,
                onOpenAppSettings = onOpenAppSettings,
                onBack = { vm.route = Route.Connect },
            )
            Route.Scan, Route.Chat -> Unit
        }
    }
}

@Composable
private fun ConnectScreen(
    vm: DshViewModel,
    onRequestScan: () -> Unit,
    pasteExpanded: Boolean,
    pasteFocusRequestId: Long,
    onPasteExpandedChange: (Boolean) -> Unit,
) {
    val palette = dsh()
    val connection = palette.connection
    val pasteFocusRequester = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    var showCloudLogin by rememberSaveable { mutableStateOf(false) }
    var showCloudManage by rememberSaveable { mutableStateOf(false) }
    val isBlockingConnect = vm.connecting && !vm.autoConnecting
    val dividerColor = connection.hairline.copy(alpha = 0.35f)
    BackHandler(enabled = isBlockingConnect || pasteExpanded) {
        if (isBlockingConnect) {
            vm.cancelConnecting()
        } else {
            keyboard?.hide()
            onPasteExpandedChange(false)
        }
    }
    val pinnedConnect: (@Composable () -> Unit)? = if (pasteExpanded && !isBlockingConnect) {
        {
            ConnectionButton(
                "连接",
                primary = true,
                enabled = vm.paste.isNotBlank(),
                onClick = { keyboard?.hide(); vm.connectFromPaste() },
            )
        }
    } else null
    LaunchedEffect(pasteFocusRequestId, pasteExpanded, isBlockingConnect) {
        if (pasteExpanded && pasteFocusRequestId > 0L && !isBlockingConnect) pasteFocusRequester.requestFocus()
    }
    LaunchedEffect(isBlockingConnect) { if (isBlockingConnect) keyboard?.hide() }
    ConnectionLayout(
        topEndAction = {
            Box(
                Modifier
                    .size(48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .semantics { contentDescription = "设置" }
                    .dshClickable(enabled = !isBlockingConnect, onClick = {
                        if (vm.connecting && vm.autoConnecting) vm.leaveComputer()
                        vm.openSettings()
                    }),
                contentAlignment = Alignment.Center,
            ) {
                NativeIcon(
                    NativeGlyph.Settings,
                    tint = connection.ink.copy(alpha = if (isBlockingConnect) 0.35f else 0.78f),
                )
            }
        },
        dockActions = pinnedConnect,
    ) {
        when {
            isBlockingConnect -> {
                val fallbackLabel = if (vm.activeTargetKind == ActiveTargetKind.CLOUD) "正在连接云端…" else "正在连接电脑…"
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CircularProgressIndicator(Modifier.size(16.dp), color = connection.ink, strokeWidth = 1.75.dp)
                    Box(Modifier.widthIn(min = 10.dp))
                    Text(
                        vm.connectionStatus.ifBlank { fallbackLabel },
                        color = connection.ink,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                ConnectionButton("取消连接", primary = false, onClick = vm::cancelConnecting)
            }
            pasteExpanded -> {
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        "配对链接",
                        color = connection.ink,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    Box(
                        Modifier
                            .widthIn(min = 48.dp)
                            .heightIn(min = 48.dp)
                            .clip(FieldShape)
                            .dshClickable { onPasteExpandedChange(false) }
                            .padding(horizontal = 8.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "收起粘贴输入",
                            color = connection.muted,
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                        )
                    }
                }
                if (vm.error.isNotEmpty()) {
                    Text(
                        vm.error,
                        color = palette.error,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(FieldShape)
                            .background(palette.error.copy(alpha = 0.08f))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
                ConnectionField(vm.paste, { vm.paste = it }, "粘贴含 #offer= 的完整链接", Modifier.focusRequester(pasteFocusRequester))
            }
            else -> {
                if (vm.error.isNotEmpty()) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(FieldShape)
                            .background(palette.error.copy(alpha = 0.08f))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            vm.error,
                            color = palette.error,
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.weight(1f),
                        )
                        if (vm.canRetryConnection) {
                            Box(
                                Modifier
                                    .widthIn(min = 48.dp)
                                    .heightIn(min = 48.dp)
                                    .clip(FieldShape)
                                    .dshClickable(onClick = vm::retryConnection)
                                    .padding(horizontal = 8.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    "重试",
                                    color = palette.error,
                                    fontSize = 12.sp,
                                    lineHeight = 18.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                    }
                } else if (vm.canRetryConnection && vm.connectionStatus.isNotBlank()) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(FieldShape)
                            .background(connection.hairline.copy(alpha = 0.14f))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            vm.connectionStatus,
                            color = connection.muted,
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            modifier = Modifier.weight(1f),
                        )
                        Box(
                            Modifier
                                .widthIn(min = 48.dp)
                                .heightIn(min = 48.dp)
                                .clip(FieldShape)
                                .dshClickable(onClick = vm::retryConnection)
                                .padding(horizontal = 8.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                "重试",
                                color = connection.ink,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }
                }

                val cloudSession = vm.cloudSession
                val computers = vm.computers.sortedByDescending { it.savedAt }
                if (cloudSession != null || computers.isNotEmpty()) {
                    Column(Modifier.fillMaxWidth()) {
                        var hasPreviousRow = false
                        if (cloudSession != null) {
                            WisleCloudSpaceRow(vm, cloudSession, onManage = { showCloudManage = true })
                            hasPreviousRow = true
                        }
                        for (computer in computers) {
                            if (hasPreviousRow) {
                                Box(Modifier.fillMaxWidth().height(1.dp).background(dividerColor))
                            }
                            val isRowConnecting = vm.connecting &&
                                vm.autoConnecting &&
                                vm.activeTargetKind == ActiveTargetKind.COMPUTER &&
                                vm.selectedComputerId == computer.serverId
                            val rowStatusHint = if (isRowConnecting) "" else vm.computerConnectionHints[computer.serverId].orEmpty()
                            SavedComputerRow(
                                name = computer.computerName,
                                endpoint = computer.relayEndpoint,
                                connecting = isRowConnecting,
                                statusHint = rowStatusHint,
                                onClick = {
                                    if (vm.connecting && vm.autoConnecting) vm.leaveComputer()
                                    vm.reopenComputer(computer.serverId)
                                },
                                onCancelConnect = vm::cancelConnecting,
                                onForget = { vm.forgetComputer(computer.serverId) },
                            )
                            hasPreviousRow = true
                        }
                    }
                    Box(Modifier.fillMaxWidth().height(1.dp).background(dividerColor))
                }

                ConnectionButton("扫描二维码", primary = true, onClick = {
                    if (vm.connecting && vm.autoConnecting) vm.leaveComputer()
                    onRequestScan()
                })
                if (cloudSession == null) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(Modifier.weight(1f)) {
                            ConnectionButton("粘贴配对链接", primary = false, onClick = {
                                if (vm.connecting && vm.autoConnecting) vm.leaveComputer()
                                onPasteExpandedChange(true)
                            })
                        }
                        Box(Modifier.weight(1f)) {
                            ConnectionButton("登录云端", primary = false, onClick = {
                                if (vm.connecting && vm.autoConnecting) vm.leaveComputer()
                                vm.cloudAuthError = ""
                                showCloudLogin = true
                            })
                        }
                    }
                } else {
                    ConnectionButton("粘贴配对链接", primary = false, onClick = {
                        if (vm.connecting && vm.autoConnecting) vm.leaveComputer()
                        onPasteExpandedChange(true)
                    })
                }
            }
        }
    }

    if (showCloudLogin) {
        WisleCloudLoginDialog(
            vm = vm,
            autoConnectOnSuccess = true,
            onDismiss = { showCloudLogin = false },
        )
    }
    if (showCloudManage && vm.cloudSession != null) {
        WisleCloudManageDialog(
            vm = vm,
            session = vm.cloudSession!!,
            onOpenLogin = {
                showCloudManage = false
                vm.cloudAuthError = ""
                showCloudLogin = true
            },
            onDismiss = { showCloudManage = false },
        )
    }
}

@Composable
private fun PermissionScreen(
    onUsePaste: () -> Unit,
    onOpenAppSettings: () -> Unit,
    onBack: () -> Unit,
) {
    val palette = dsh()
    val connection = palette.connection
    BackHandler(onBack = onBack)
    ConnectionLayout {
        Text(
            "需要相机权限",
            color = connection.ink,
            fontSize = 16.sp,
            lineHeight = 24.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Text(
            "请在系统设置中允许相机权限，以扫描配对二维码。",
            color = connection.muted,
            fontSize = 13.sp,
            lineHeight = 20.sp,
        )
        ConnectionButton("前往系统设置", primary = true, onClick = onOpenAppSettings)
        ConnectionButton("粘贴配对链接", onClick = onUsePaste)
    }
}

@Composable
internal fun ConnectionTargetTitleRow(
    title: String,
    connecting: Boolean = false,
    statusHint: String = "",
    modifier: Modifier = Modifier,
) {
    val palette = dsh()
    val connection = palette.connection
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            title,
            color = connection.ink,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (connecting) {
            CircularProgressIndicator(
                modifier = Modifier.size(11.dp),
                color = connection.muted,
                strokeWidth = 1.5.dp,
            )
            Text(
                "连接中…",
                color = connection.muted,
                fontSize = 11.sp,
                lineHeight = 15.sp,
                maxLines = 1,
                softWrap = false,
            )
        } else if (statusHint.isNotBlank()) {
            Box(
                Modifier
                    .clip(RoundedCornerShape(4.dp))
                    .background(palette.error.copy(alpha = 0.10f))
                    .padding(horizontal = 6.dp, vertical = 1.dp),
            ) {
                Text(
                    statusHint,
                    color = palette.error,
                    fontSize = 11.sp,
                    lineHeight = 15.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}

@Composable
private fun SavedComputerRow(
    name: String,
    endpoint: String,
    connecting: Boolean = false,
    statusHint: String = "",
    onClick: () -> Unit,
    onCancelConnect: () -> Unit = {},
    onForget: () -> Unit,
) {
    val palette = dsh()
    val connection = palette.connection
    var confirmForget by remember(name, endpoint, connecting) { mutableStateOf(false) }
    val cleanHost = remember(endpoint) {
        endpoint.trim()
            .removePrefix("https://")
            .removePrefix("http://")
            .removePrefix("wss://")
            .removePrefix("ws://")
            .substringBefore('/')
    }
    val dotColor = if (statusHint.isNotBlank() && !connecting) palette.error.copy(alpha = 0.72f) else connection.mark
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier
                .weight(1f)
                .heightIn(min = 52.dp)
                .clip(FieldShape)
                .dshClickable(enabled = !connecting, onClick = { confirmForget = false; onClick() })
                .padding(horizontal = 4.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(7.dp).clip(Capsule).background(dotColor))
            Column(
                Modifier.weight(1f).padding(horizontal = 10.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                ConnectionTargetTitleRow(
                    title = name.ifBlank { "我的电脑" },
                    connecting = connecting,
                    statusHint = statusHint,
                )
                if (cleanHost.isNotBlank()) {
                    Text(
                        cleanHost,
                        color = connection.muted,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        if (connecting) {
            Box(
                Modifier
                    .widthIn(min = 48.dp)
                    .heightIn(min = 48.dp)
                    .clip(FieldShape)
                    .dshClickable(onClick = onCancelConnect)
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "取消",
                    color = connection.muted,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
        } else if (confirmForget) {
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier
                        .widthIn(min = 48.dp)
                        .heightIn(min = 48.dp)
                        .clip(FieldShape)
                        .dshClickable {
                            confirmForget = false
                            onForget()
                        }
                        .padding(horizontal = 8.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        "确认移除",
                        color = palette.error,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
                Box(
                    Modifier
                        .widthIn(min = 48.dp)
                        .heightIn(min = 48.dp)
                        .clip(FieldShape)
                        .dshClickable { confirmForget = false }
                        .padding(horizontal = 6.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        "取消",
                        color = connection.muted,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                    )
                }
            }
        } else {
            Box(
                Modifier
                    .widthIn(min = 48.dp)
                    .heightIn(min = 48.dp)
                    .clip(FieldShape)
                    .dshClickable { confirmForget = true }
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "移除",
                    color = connection.muted,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
        }
    }
}

@Composable
private fun ConnectionButton(
    label: String,
    primary: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val connection = dsh().connection
    Box(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .dshClickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .alpha(if (enabled) 1f else 0.45f)
                .clip(Capsule)
                .background(if (primary) connection.primary else Color.Transparent)
                .border(
                    width = 1.dp,
                    color = if (primary) connection.primary else connection.panelBorder,
                    shape = Capsule,
                )
                .padding(horizontal = 14.dp, vertical = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                label,
                color = if (primary) connection.primaryInk else connection.ink,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
@Composable
private fun ConnectionField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    val connection = dsh().connection
    Box(
        Modifier.fillMaxWidth().heightIn(min = 48.dp),
        contentAlignment = Alignment.Center,
    ) {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            singleLine = true,
            keyboardOptions = KeyboardOptions.Default.copy(
                keyboardType = KeyboardType.Uri,
                imeAction = ImeAction.Done,
            ),
            textStyle = TextStyle(
                color = connection.ink,
                fontSize = 16.sp,
                lineHeight = 24.sp,
            ),
            cursorBrush = SolidColor(connection.ink),
            modifier = modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(FieldShape)
                .border(1.dp, connection.panelBorder, FieldShape),
            decorationBox = { field ->
                Box(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 10.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    if (value.isEmpty()) {
                        Text(
                            placeholder,
                            color = connection.muted,
                            fontSize = 16.sp,
                            lineHeight = 24.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    field()
                }
            },
        )
    }
}
