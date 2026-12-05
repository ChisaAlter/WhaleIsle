package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import android.view.View
import android.view.ViewTreeObserver
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.invisibleToUser
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.roundToIntRect
import androidx.compose.ui.unit.sp
import kotlin.coroutines.resume
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject

private data class PendingFocusRestore(
    val anchor: NativeMenuAnchor,
    val keyboardMode: Boolean,
)

@OptIn(ExperimentalComposeUiApi::class)
private suspend fun restoreMenuTriggerFocus(
    hostView: View,
    inputMode: InputModeManager,
    pending: PendingFocusRestore,
) {
    withFrameNanos { }
    if (!hostView.hasWindowFocus()) {
        var listener: ViewTreeObserver.OnWindowFocusChangeListener? = null
        try {
            withTimeoutOrNull(500L) {
                suspendCancellableCoroutine<Unit> { cont ->
                    val observer = ViewTreeObserver.OnWindowFocusChangeListener { hasFocus ->
                        if (hasFocus && cont.isActive) cont.resume(Unit)
                    }
                    listener = observer
                    if (hostView.viewTreeObserver.isAlive) {
                        hostView.viewTreeObserver.addOnWindowFocusChangeListener(observer)
                    }
                    if (hostView.hasWindowFocus() && cont.isActive) cont.resume(Unit)
                }
            }
        } finally {
            listener?.let { obs ->
                if (hostView.viewTreeObserver.isAlive) {
                    hostView.viewTreeObserver.removeOnWindowFocusChangeListener(obs)
                }
            }
        }
    }
    withFrameNanos { }
    if (pending.keyboardMode && (hostView.isInTouchMode || inputMode.inputMode != InputMode.Keyboard)) {
        inputMode.requestInputMode(InputMode.Keyboard)
        withFrameNanos { }
    }
    pending.anchor.restoreFocus()
}

/** Compose owns conversation state; bottom sheet selectors keep conversation mounted underneath. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun NativeChatScreen(
    state: NativeChatState,
    workspaces: List<NativeWorkspace>,
    onAction: (NativeChatAction) -> Unit,
    onPanel: (String) -> Unit,
    onWorkspaceMenu: (NativeWorkspace) -> Unit,
    onSessionMenu: (NativeSession) -> Unit,
    onAttachment: () -> Unit = {},
    onRemoveAttachment: (Int) -> Unit,
    onLeave: () -> Unit,
    showConnectionNotice: Boolean = true,
    applySystemBarInsets: Boolean = false,
    subagentCount: Int = 0,
    onTakePhoto: (() -> Unit)? = null,
    onSelectGallery: (() -> Unit)? = null,
    onOpenGit: () -> Unit = { onPanel("git") },
    onOpenSubagents: (String) -> Unit = { onPanel("subagents") },
    onReturnParent: () -> Unit = {},
    onNewInWorkspace: (String) -> Unit = { onPanel("new") },
    onOpenModelSettings: () -> Unit = {},
    isCloud: Boolean = false,
    allSessions: List<NativeSession> = state.sessions,
    onArchiveSessions: (List<String>) -> Unit = {},
    onUnarchiveSession: (NativeSession) -> Unit = {},
    mentionFiles: List<String> = emptyList(),
    onRequestMentionFiles: (String) -> Unit = {},
    onSelectFile: (() -> Unit)? = null,
    onRemoveFileAttachment: (Int) -> Unit = {},
    onAnswerQuestion: (List<JsonObject>, Boolean) -> Unit = { _, _ -> },
    onStartEditMessage: (Long, String) -> Unit = { _, _ -> },
    onCancelEditMessage: () -> Unit = {},
    mentionSessions: List<NativeMentionSession> = emptyList(),
) {
    val colors = dsh()
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    var picker by remember { mutableStateOf("") }
    var modelQuery by rememberSaveable { mutableStateOf("") }
    var drillModel by remember(picker) { mutableStateOf<NativeModelOption?>(null) }
    var riskConfirmOpen by remember { mutableStateOf(false) }
    var riskAck by remember { mutableStateOf(false) }
    var slashOpen by remember { mutableStateOf(false) }
    var slashCloseSignal by remember { mutableIntStateOf(0) }
    val modelAnchor = remember { NativeMenuAnchor() }
    val permissionAnchor = remember { NativeMenuAnchor() }
    var menuViewport by remember { mutableStateOf(IntRect.Zero) }
    var focusAfterPicker by remember { mutableStateOf<PendingFocusRestore?>(null) }
    val sessionId = state.sessionId
    val keyboard = LocalSoftwareKeyboardController.current
    val hostView = LocalView.current
    val inputMode = LocalInputModeManager.current
    val density = LocalDensity.current
    val imeInsets = WindowInsets.ime
    val imeVisible by remember(imeInsets, density) { derivedStateOf { imeInsets.getBottom(density) > 0 } }
    val reducedMotion = reduceMotion()

    fun closeDrawer(action: () -> Unit) {
        scope.launch {
            drawer.close()
            action()
        }
    }
    fun closePicker() {
        val keepKeyboard = inputMode.inputMode == InputMode.Keyboard || !hostView.isInTouchMode
        val target = if (picker == "model") modelAnchor else permissionAnchor
        keyboard?.hide()
        focusAfterPicker = PendingFocusRestore(target, keepKeyboard)
        drillModel = null
        picker = ""
    }
    fun openPicker(value: String) {
        if (picker == value) {
            closePicker()
            return
        }
        keyboard?.hide()
        focusAfterPicker = null
        modelQuery = ""
        drillModel = null
        picker = value
        if (value == "model" && !state.offline && sessionId.isNotBlank()) {
            onAction(NativeChatAction("refreshModels", sessionId))
        }
    }
    LaunchedEffect(picker, focusAfterPicker) {
        if (picker.isBlank()) {
            val pending = focusAfterPicker ?: return@LaunchedEffect
            restoreMenuTriggerFocus(hostView, inputMode, pending)
            focusAfterPicker = null
        }
    }

    BackHandler {
        when {
            riskConfirmOpen -> { riskConfirmOpen = false; riskAck = false }
            imeVisible -> keyboard?.hide()
            drillModel != null -> drillModel = null
            picker.isNotBlank() -> closePicker()
            drawer.isOpen -> scope.launch { drawer.close() }
            slashOpen -> slashCloseSignal++
            state.editingMessageSeq != null -> onCancelEditMessage()
            else -> onLeave()
        }
    }
    LaunchedEffect(sessionId, state.approval?.id, state.question?.requestId, state.readOnly) {
        picker = ""
        drillModel = null
        riskConfirmOpen = false
        riskAck = false
    }

    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .onGloballyPositioned { menuViewport = it.boundsInWindow().roundToIntRect() }
            .background(colors.bgBase),
    ) {
        val imeBottomDp = if (applySystemBarInsets) with(density) { imeInsets.getBottom(density).toDp() } else 0.dp
        val navBottomDp = if (applySystemBarInsets) with(density) { WindowInsets.navigationBars.getBottom(density).toDp() } else 0.dp
        val statusTopDp = if (applySystemBarInsets) with(density) { WindowInsets.statusBars.getTop(density).toDp() } else 0.dp
        val effectiveBottomInsetDp = maxOf(imeBottomDp, navBottomDp)
        val availableHeight = (maxHeight - statusTopDp - effectiveBottomInsetDp).coerceAtLeast(0.dp)
        val narrow = maxWidth < 350.dp
        // Only treat truly tight landscape/split panes (< 340dp) as compactHeight so portrait IME keeps full comfort.
        val compactHeight = availableHeight < 340.dp
        val editLineHeight = with(density) { 24.sp.toDp() }
        val tightIme = imeVisible && availableHeight < 160.dp + editLineHeight
        val drawerHiddenToA11y = drawer.currentValue == DrawerValue.Closed && !drawer.isAnimationRunning

        val drawerOpenProgress by animateFloatAsState(
            targetValue = if (drawer.targetValue == DrawerValue.Open) 1f else 0f,
            animationSpec = tween(if (reducedMotion) 0 else 240),
            label = "drawerCanvasScale",
        )

        ModalNavigationDrawer(
            drawerState = drawer,
            gesturesEnabled = true,
            scrimColor = colors.mask,
            drawerContent = {
                ModalDrawerSheet(
                    modifier = Modifier
                        .width(minOf(322.dp, maxWidth * 0.86f, (maxWidth - 48.dp).coerceAtLeast(256.dp)))
                        .fillMaxHeight()
                        .then(if (drawerHiddenToA11y) Modifier.semantics { invisibleToUser() } else Modifier),
                    drawerShape = RectangleShape,
                    drawerContainerColor = colors.sidebarFill,
                    drawerContentColor = colors.labelPrimary,
                    drawerTonalElevation = 0.dp,
                    windowInsets = WindowInsets(0, 0, 0, 0),
                ) {
                    Box(Modifier.fillMaxSize().then(if (applySystemBarInsets) Modifier.windowInsetsPadding(WindowInsets.safeDrawing) else Modifier)) {
                        NativeDrawer(
                            state = state,
                            workspaces = workspaces,
                            onClose = { scope.launch { drawer.close() } },
                            onNew = { closeDrawer { onPanel("new") } },
                            onNewInWorkspace = { wsId -> closeDrawer { onNewInWorkspace(wsId) } },
                            onSearch = { closeDrawer { onPanel("sessions") } },
                            onWork = { closeDrawer { onPanel("work") } },
                            onOpenSubagents = { parent -> closeDrawer { onOpenSubagents(parent) } },
                            onSettings = { closeDrawer { onPanel("settings") } },
                            onOpen = { row -> closeDrawer { onAction(NativeChatAction("open", row.id)) } },
                            onSessionMenu = { row -> closeDrawer { onSessionMenu(row) } },
                            onWorkspaceMenu = { ws -> closeDrawer { onWorkspaceMenu(ws) } },
                            isCloud = isCloud,
                            allSessions = allSessions,
                            onArchiveSessions = onArchiveSessions,
                            onUnarchiveSession = onUnarchiveSession,
                        )
                    }
                }
            },
        ) {
            val depthScale = if (reducedMotion) 1f else (1f - 0.03f * drawerOpenProgress)
            val depthRadius = if (reducedMotion) 0.dp else (18.dp * drawerOpenProgress)
            Column(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        scaleX = depthScale
                        scaleY = depthScale
                    }
                    .clip(RoundedCornerShape(depthRadius))
                    .background(colors.bgBase),
            ) {
                // Scheme A 3-anchor minimalist topbar: [Menu] [Centered Session Title Pill v] [New Chat]
                Row(
                    Modifier
                        .fillMaxWidth()
                        .then(if (applySystemBarInsets) Modifier.statusBarsPadding() else Modifier)
                        .heightIn(min = if (tightIme) 46.dp else 54.dp)
                        .padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    NativeIconButton(
                        glyph = NativeGlyph.Menu,
                        description = "展开侧栏",
                        onClick = { keyboard?.hide(); scope.launch { drawer.open() } },
                        tint = colors.labelPrimary,
                        iconSize = 18.dp,
                    )
                    Column(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .clickable(role = Role.Button) { keyboard?.hide(); onPanel("work") }
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                state.title,
                                Modifier.weight(1f, fill = false),
                                color = colors.labelPrimary,
                                fontSize = 15.sp,
                                lineHeight = 20.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            NativeIcon(NativeGlyph.Down, tint = colors.labelTertiary, size = 11.dp)
                        }
                        if (!tightIme && (state.hostName.isNotBlank() || state.gitBranchSummary.isNotBlank())) {
                            val topStatusColor = when {
                                state.offline -> colors.error
                                state.loading -> colors.warn
                                else -> colors.success
                            }
                            val subtitleText = buildString {
                                if (state.hostName.isNotBlank()) append(state.hostName)
                                if (state.gitBranchSummary.isNotBlank()) {
                                    if (isNotEmpty()) append(" · ")
                                    append(state.gitBranchSummary)
                                    if (state.gitChangeCount > 0) append(" +${state.gitChangeCount}")
                                }
                            }
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Box(Modifier.size(5.dp).background(topStatusColor, CircleShape))
                                Text(
                                    subtitleText,
                                    color = colors.labelTertiary,
                                    fontSize = 11.sp,
                                    lineHeight = 14.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                    if (!state.isSubagentView && subagentCount > 0 && !tightIme) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = colors.cardFill,
                            border = BorderStroke(0.5.dp, colors.borderL2),
                            modifier = Modifier
                                .heightIn(min = 34.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .clickable(enabled = !state.offline, role = Role.Button) {
                                    keyboard?.hide()
                                    onOpenSubagents(state.sessionId)
                                },
                        ) {
                            Row(
                                Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                NativeIcon(NativeGlyph.Subagent, tint = colors.labelSecondary, size = 12.dp)
                                Text(
                                    "$subagentCount",
                                    color = colors.labelPrimary,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                    }
                    NativeIconButton(
                        glyph = NativeGlyph.NewChat,
                        description = "新会话",
                        onClick = { keyboard?.hide(); onPanel("new") },
                        enabled = !state.offline,
                        iconSize = 18.dp,
                        tint = colors.labelPrimary,
                    )
                }

                if (state.rows.isNotEmpty() && !tightIme) {
                    Box(Modifier.fillMaxWidth().height(0.5.dp).background(colors.borderHair))
                }

                if (state.isSubagentView && state.parentSessionId.isNotBlank()) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .background(colors.bgLayer1)
                            .clickable(enabled = !state.offline && !state.busy, role = Role.Button, onClick = onReturnParent)
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        NativeIcon(NativeGlyph.Back, tint = colors.accent)
                        Text(
                            "返回父会话",
                            color = colors.accent,
                            fontSize = 13.sp,
                            lineHeight = 18.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }

                BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                    val contentAvailableHeight = (maxHeight - effectiveBottomInsetDp).coerceAtLeast(120.dp)
                    val controlsHeight = if (compactHeight) contentAvailableHeight * 0.72f else contentAvailableHeight * 0.60f
                    Column(Modifier.fillMaxSize()) {
                        Box(Modifier.weight(1f).fillMaxWidth().clipToBounds()) {
                            NativeTimeline(
                                state = state,
                                workspaces = workspaces,
                                onAction = onAction,
                                compactHeight = compactHeight,
                                isCloud = isCloud,
                                onOpenNewSession = {
                                    keyboard?.hide()
                                    onPanel("new")
                                },
                                onOpenDiff = { onPanel("diff") },
                                onStartEditMessage = onStartEditMessage,
                            )
                            if (showConnectionNotice && picker.isBlank()) {
                                NativeConnectionNotice(state, onAction, Modifier.align(Alignment.TopCenter))
                            }
                        }
                        Box(Modifier.fillMaxWidth().then(if (applySystemBarInsets) Modifier.navigationBarsPadding().imePadding() else Modifier)) {
                            when {
                                state.approval != null -> NativeApprovalCard(state, onAction, compactHeight, controlsHeight)
                                state.question != null -> NativeQuestionCard(
                                    state = state,
                                    onAnswerQuestion = onAnswerQuestion,
                                    onRefresh = { onAction(NativeChatAction("refresh", sessionId)) },
                                    compactHeight = compactHeight,
                                    maxHeight = contentAvailableHeight * 0.72f,
                                )
                                state.readOnly.isNotBlank() -> Text(
                                    state.readOnly,
                                    Modifier
                                        .fillMaxWidth()
                                        .heightIn(max = controlsHeight)
                                        .verticalScroll(rememberScrollState())
                                        .padding(16.dp),
                                    color = colors.labelSecondary,
                                    fontSize = 13.sp,
                                    lineHeight = 20.sp,
                                )
                                else -> NativeComposer(
                                    state = state,
                                    onAction = onAction,
                                    onAttachment = onAttachment,
                                    onTakePhoto = onTakePhoto,
                                    onSelectGallery = onSelectGallery,
                                    onRemoveAttachment = onRemoveAttachment,
                                    onModel = { openPicker("model") },
                                    onPermission = { openPicker("permission") },
                                    narrow = narrow,
                                    compactHeight = compactHeight,
                                    maxHeight = controlsHeight,
                                    tightHeight = tightIme,
                                    modelAnchor = modelAnchor,
                                    permissionAnchor = permissionAnchor,
                                    menuViewport = menuViewport,
                                    onCloseExternalPicker = { if (picker.isNotBlank()) closePicker() },
                                    isCloud = isCloud,
                                    slashCloseSignal = slashCloseSignal,
                                    onSlashOpenChanged = { slashOpen = it },
                                    mentionFiles = mentionFiles,
                                    onRequestMentionFiles = onRequestMentionFiles,
                                    onSelectFile = onSelectFile,
                                    onRemoveFileAttachment = onRemoveFileAttachment,
                                    onCancelEditMessage = onCancelEditMessage,
                                    mentionSessions = mentionSessions,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (picker == "model") {
        val menuInteractive = !state.busy && !state.offline
        val targetModel = drillModel
        WisleBottomSheet(
            title = if (targetModel != null) targetModel.label else "选择模型",
            subtitle = if (targetModel != null) (targetModel.providerLabel.ifBlank { targetModel.provider }) else "点选支持思考强度的模型可调节推理档位",
            onDismiss = ::closePicker,
            onBack = if (targetModel != null) { { drillModel = null } } else null,
        ) {
            if (targetModel != null) {
                NativeModelEffortStepTwo(
                    model = targetModel,
                    currentProvider = state.modelCurrentProvider,
                    currentModelId = state.modelCurrentId,
                    currentEffortId = state.modelCurrentEffort,
                    menuInteractive = menuInteractive,
                    onApply = { provider, modelId, effortId ->
                        onAction(
                            NativeChatAction(
                                type = "model",
                                sessionId = sessionId,
                                provider = provider,
                                model = modelId,
                                reasoningEffort = effortId,
                            ),
                        )
                        closePicker()
                    },
                )
            } else {
                NativeModelPickerContent(
                    state = state,
                    modelQuery = modelQuery,
                    onModelQueryChange = { modelQuery = it },
                    menuInteractive = menuInteractive,
                    onSelectModel = { provider, modelId, effortId ->
                        onAction(
                            NativeChatAction(
                                type = "model",
                                sessionId = sessionId,
                                provider = provider,
                                model = modelId,
                                reasoningEffort = effortId,
                            ),
                        )
                        closePicker()
                    },
                    onDrillEffort = { selectedModel -> drillModel = selectedModel },
                    onRefreshModels = { onAction(NativeChatAction("refreshModels", sessionId)) },
                    onOpenModelSettings = {
                        closePicker()
                        onOpenModelSettings()
                    },
                )
            }
        }
    } else if (picker == "permission") {
        val menuInteractive = !state.busy && !state.offline
        WisleBottomSheet(
            title = "执行权限与审批边界",
            subtitle = "设置当前会话的文件写入与命令执行边界",
            onDismiss = ::closePicker,
        ) {
            NativePermissionPickerContent(
                state = state,
                menuInteractive = menuInteractive,
                onSelectPermission = { permId ->
                    if (permId == "danger-full-access" && state.permissionCurrent != "danger-full-access") {
                        riskAck = false
                        riskConfirmOpen = true
                    } else {
                        onAction(NativeChatAction("permission", sessionId, id = permId))
                        closePicker()
                    }
                },
            )
        }
    }

    if (riskConfirmOpen) {
        NativeDialog(
            title = "启用完全权限？",
            onDismiss = { riskConfirmOpen = false; riskAck = false },
            feedbackHint = "完全权限将跳过终端命令与工作区外写入审批，仅推荐在受控环境中使用。",
            actions = {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(
                        modifier = Modifier.heightIn(min = 48.dp),
                        onClick = { riskConfirmOpen = false; riskAck = false },
                    ) { Text("取消") }
                    TextButton(
                        enabled = riskAck && !state.busy && !state.offline,
                        modifier = Modifier.heightIn(min = 48.dp),
                        onClick = {
                            riskConfirmOpen = false
                            riskAck = false
                            onAction(NativeChatAction("permission", sessionId, id = "danger-full-access"))
                            closePicker()
                        },
                    ) {
                        Text(
                            "确认启用",
                            color = if (riskAck) colors.error else colors.labelCaption,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            },
        ) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Checkbox) { riskAck = !riskAck }
                    .padding(horizontal = 4.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                WisleCheckbox(checked = riskAck, onCheckedChange = { riskAck = it }, minTouchTarget = 32.dp)
                Text(
                    "我了解完全权限会直接执行文件改动与终端命令，无需逐次审批。",
                    color = colors.labelPrimary,
                    fontSize = 13.5.sp,
                    lineHeight = 20.sp,
                )
            }
        }
    }
}
