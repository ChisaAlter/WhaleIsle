package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import android.view.View
import android.view.ViewTreeObserver
import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
    // Android 9 (API 28) can reset touch mode to true during focusable Popup -> Activity focus handoff;
    // restore keyboard input mode only when the menu was already dismissed in keyboard mode.
    if (pending.keyboardMode && (hostView.isInTouchMode || inputMode.inputMode != InputMode.Keyboard)) {
        inputMode.requestInputMode(InputMode.Keyboard)
        withFrameNanos { }
    }
    pending.anchor.restoreFocus()
}

/** Compose owns conversation state; opening an anchored menu never unmounts the chat. */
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
    isCloud: Boolean = false,
) {
    val colors = dsh()
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    var picker by remember { mutableStateOf("") }
    var modelQuery by rememberSaveable { mutableStateOf("") }
    var slashOpen by remember { mutableStateOf(false) }
    var slashCloseSignal by remember { mutableIntStateOf(0) }
    val modelAnchor = remember { NativeMenuAnchor() }
    // Compact More and normal Shield are the same menu origin across IME-driven layout changes.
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
        picker = value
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
            imeVisible -> keyboard?.hide()
            picker.isNotBlank() -> closePicker()
            drawer.isOpen -> scope.launch { drawer.close() }
            slashOpen -> slashCloseSignal++
            else -> onLeave()
        }
    }
    LaunchedEffect(sessionId, state.approval?.id, state.readOnly) {
        picker = ""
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
        val narrow = maxWidth < 360.dp || state.running && state.planOn && maxWidth < 440.dp
        val compactHeight = availableHeight < 480.dp
        val editLineHeight = with(density) { 24.sp.toDp() }
        val tightIme = imeVisible && availableHeight < 160.dp + editLineHeight
        val drawerHiddenToA11y = drawer.currentValue == DrawerValue.Closed && !drawer.isAnimationRunning
        ModalNavigationDrawer(
            drawerState = drawer,
            gesturesEnabled = true,
            scrimColor = colors.mask,
            drawerContent = {
                ModalDrawerSheet(
                    modifier = Modifier
                        .width(minOf(340.dp, maxWidth * 0.90f, (maxWidth - 48.dp).coerceAtLeast(240.dp)))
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
                        )
                    }
                }
            },
        ) {
            Column(Modifier.fillMaxSize()) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .then(if (applySystemBarInsets) Modifier.statusBarsPadding() else Modifier)
                        .heightIn(min = if (tightIme) 48.dp else 52.dp)
                        .padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    NativeIconButton(
                        NativeGlyph.Panel,
                        "展开侧栏",
                        { keyboard?.hide(); scope.launch { drawer.open() } },
                        avatar = true,
                    )
                    Column(Modifier.weight(1f).padding(4.dp)) {
                        Text(
                            state.title,
                            color = colors.labelPrimary,
                            fontSize = 16.sp,
                            lineHeight = 24.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (!tightIme && state.hostName.isNotBlank()) {
                            Text(
                                if (!state.offline && state.transportLabel.isNotBlank()) "${state.hostName} · ${state.transportLabel}" else state.hostName,
                                color = colors.labelTertiary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (!tightIme && state.gitBranchSummary.isNotBlank()) {
                        Box(
                            modifier = Modifier
                                .widthIn(min = 48.dp)
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .clickable(enabled = !state.offline, role = Role.Button) {
                                    keyboard?.hide()
                                    onOpenGit()
                                }
                                .padding(horizontal = 2.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = colors.bgLayer1,
                                border = BorderStroke(1.dp, colors.borderL1),
                            ) {
                                Text(
                                    buildString {
                                        append(state.gitBranchSummary)
                                        if (state.gitChangeCount > 0) append(" +${state.gitChangeCount}")
                                    },
                                    Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                    color = colors.labelSecondary,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                    if (!state.isSubagentView && subagentCount > 0) {
                        Box(
                            modifier = Modifier
                                .widthIn(min = 48.dp)
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .clickable(enabled = !state.offline, role = Role.Button) {
                                    keyboard?.hide()
                                    onOpenSubagents(state.sessionId)
                                }
                                .padding(horizontal = 2.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = colors.bgLayer1,
                                border = BorderStroke(1.dp, colors.borderL1),
                            ) {
                                Text(
                                    "$subagentCount 子智能体",
                                    Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                    color = colors.labelSecondary,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                )
                            }
                        }
                    }
                    NativeIconButton(NativeGlyph.More, "会话与工作区操作", { keyboard?.hide(); onPanel("work") })
                    NativeIconButton(NativeGlyph.Plus, "新会话", { keyboard?.hide(); onPanel("new") }, enabled = !state.offline)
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
                        NativeIcon(NativeGlyph.Back, tint = colors.buttonInfoFill)
                        Text(
                            "返回父会话",
                            color = colors.buttonInfoFill,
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
                            NativeTimeline(state, workspaces, onAction, compactHeight, isCloud = isCloud)
                            if (showConnectionNotice && picker.isBlank()) {
                                NativeConnectionNotice(state, onAction, Modifier.align(Alignment.TopCenter))
                            }
                        }
                        Box(Modifier.fillMaxWidth().then(if (applySystemBarInsets) Modifier.navigationBarsPadding().imePadding() else Modifier)) {
                            when {
                                state.approval != null -> NativeApprovalCard(state, onAction, compactHeight, controlsHeight)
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
                                    onTools = { openPicker("tools") },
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
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (picker.isNotBlank()) {
        val menuInteractive = !state.busy && !state.offline
        NativeAnchoredMenu(
            anchor = if (picker == "model") modelAnchor else permissionAnchor,
            viewport = menuViewport,
            title = when (picker) {
                "model" -> "选择模型"
                "tools" -> "输入选项"
                else -> "权限"
            },
            onDismiss = ::closePicker,
        ) {
            if (picker == "model") {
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
                )
            } else {
                NativePermissionPickerContent(
                    state = state,
                    picker = picker,
                    menuInteractive = menuInteractive,
                    onTogglePlan = {
                        onAction(NativeChatAction(if (state.planOn) "planOff" else "plan", sessionId))
                        closePicker()
                    },
                    onSelectPermission = { permId ->
                        onAction(NativeChatAction("permission", sessionId, id = permId))
                        closePicker()
                    },
                )
            }
        }
    }
}
