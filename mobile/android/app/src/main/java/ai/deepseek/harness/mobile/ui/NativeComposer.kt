package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import kotlin.math.cos
import kotlin.math.sin

internal data class NativeChatAction(
    val type: String,
    val sessionId: String = "",
    val text: String = "",
    val approvalId: String = "",
    val actionId: String = "",
    val provider: String = "",
    val model: String = "",
    val reasoningEffort: String = "",
    val id: String = "",
    val line: String = "",
    val mode: String = "queue",
)

@Composable
internal fun NativeComposer(
    state: NativeChatState,
    onAction: (NativeChatAction) -> Unit,
    onAttachment: () -> Unit,
    onTakePhoto: (() -> Unit)?,
    onSelectGallery: (() -> Unit)?,
    onRemoveAttachment: (Int) -> Unit,
    onModel: () -> Unit,
    onPermission: () -> Unit,
    onTools: () -> Unit,
    narrow: Boolean,
    compactHeight: Boolean,
    maxHeight: Dp,
    tightHeight: Boolean,
    modelAnchor: NativeMenuAnchor,
    permissionAnchor: NativeMenuAnchor,
    menuViewport: IntRect,
    onCloseExternalPicker: () -> Unit,
    isCloud: Boolean = false,
    slashCloseSignal: Int = 0,
    onSlashOpenChanged: (Boolean) -> Unit = {},
) {
    val colors = dsh()
    val preferences = LocalMobilePreferences.current
    val draft = state.draft
    val sendMode = if (state.running && preferences?.runningSendMode == "steer") "steer" else "queue"
    val sendLabel = if (!state.running) "发送消息" else if (sendMode == "steer") "发送到当前回复" else "排队发送消息"
    val sessionId = state.sessionId
    var fieldValue by rememberSaveable(state.epoch, sessionId, stateSaver = TextFieldValue.Saver) {
        mutableStateOf(TextFieldValue(draft, TextRange(draft.length)))
    }
    LaunchedEffect(draft) {
        if (fieldValue.text != draft) {
            val start = fieldValue.selection.start.coerceIn(0, draft.length)
            val end = fieldValue.selection.end.coerceIn(0, draft.length)
            fieldValue = TextFieldValue(draft, TextRange(start, end))
        }
    }
    val editable = sessionId.isNotBlank() && !state.loading
    val available = editable && !state.offline && !state.busy
    val controlAvailable = sessionId.isNotBlank() && !state.offline && !state.busy
    val attachmentAnchor = remember { NativeMenuAnchor() }
    var attachMenuOpen by remember { mutableStateOf(false) }
    var lightboxIndex by remember { mutableIntStateOf(-1) }
    var expandedDraft by rememberSaveable(sessionId) { mutableStateOf(false) }
    val keyboard = LocalSoftwareKeyboardController.current

    fun send() {
        if (available && state.approval == null && (draft.isNotBlank() || state.attachments.isNotEmpty())) {
            onAction(NativeChatAction("send", sessionId, text = draft, mode = sendMode))
        }
    }
    fun handleAttachClick() {
        if (onTakePhoto != null && onSelectGallery != null) {
            onCloseExternalPicker()
            keyboard?.hide()
            attachMenuOpen = !attachMenuOpen
        } else {
            onAttachment()
        }
    }

    val modelLabel = remember(state.modelOptions, state.modelCurrentProvider, state.modelCurrentId, state.model, state.loading) {
        state.modelOptions.find { it.provider == state.modelCurrentProvider && it.id == state.modelCurrentId }?.label
            ?: state.model.ifBlank { if (state.loading) "正在同步模型…" else "选择模型" }
    }
    val effortLabel = remember(state.modelOptions, state.modelCurrentProvider, state.modelCurrentId, state.modelCurrentEffort) {
        state.modelOptions.find { it.provider == state.modelCurrentProvider && it.id == state.modelCurrentId }
            ?.efforts?.find { it.id == state.modelCurrentEffort }?.label ?: state.modelCurrentEffort
    }

    val slashHasPrefix = draft.startsWith('/')
    val slashToken = remember(draft) { if (slashHasPrefix) draft.substringBefore(' ').removePrefix("/") else "" }
    var slashDismissed by remember(slashHasPrefix, slashToken) { mutableStateOf(false) }
    LaunchedEffect(slashCloseSignal) {
        if (slashCloseSignal > 0) slashDismissed = true
    }
    val commands = remember(editable, slashDismissed, draft, state.slashCommands) {
        if (!editable || slashDismissed || !draft.startsWith('/')) emptyList()
        else state.slashCommands.filter { it.name.contains(slashToken, ignoreCase = true) || slashToken.isBlank() }
    }
    val slashOpen = commands.isNotEmpty()
    SideEffect { onSlashOpenChanged(slashOpen) }
    DisposableEffect(Unit) { onDispose { onSlashOpenChanged(false) } }

    val borderBrush: Brush = if (state.running) {
        val reducedMotion = reduceMotion()
        if (reducedMotion) {
            SolidColor(colors.buttonInfoFill.copy(alpha = 0.55f))
        } else {
            val transition = rememberInfiniteTransition(label = "composerBeam")
            val phase by transition.animateFloat(
                initialValue = 0f,
                targetValue = 6.2831855f,
                animationSpec = infiniteRepeatable(tween(durationMillis = 2200, easing = LinearEasing)),
                label = "beamAngle",
            )
            val dx = cos(phase)
            val dy = sin(phase)
            Brush.linearGradient(
                colors = listOf(colors.borderL2, colors.buttonInfoFill, colors.borderL2),
                start = Offset(120f * (1f - dx), 60f * (1f - dy)),
                end = Offset(120f * (1f + dx), 60f * (1f + dy)),
            )
        }
    } else {
        SolidColor(colors.borderL2)
    }

    Column(Modifier.fillMaxWidth()) {
        if (state.queue.isNotEmpty() && !tightHeight) {
            NativeQueuePanel(
                queue = state.queue,
                running = state.running,
                available = !state.offline && !state.loading && !state.busy && state.readOnly.isBlank(),
                feedback = state.banner,
                onAction = { kind, id, text -> onAction(NativeChatAction("queue", sessionId, text = text, id = id, line = kind)) },
            )
        }
        Box(Modifier.fillMaxWidth()) {
            if (commands.isNotEmpty()) {
                Box(Modifier.align(Alignment.TopCenter)) {
                    Popup(
                        onDismissRequest = { slashDismissed = true },
                        popupPositionProvider = ComposerPopupPosition(),
                        properties = PopupProperties(focusable = false, dismissOnClickOutside = true),
                    ) {
                        Surface(
                            Modifier.widthIn(max = 440.dp).fillMaxWidth().padding(horizontal = 12.dp),
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgLayer2,
                            border = BorderStroke(1.dp, colors.borderL2),
                            shadowElevation = 8.dp,
                        ) {
                            LazyColumn(Modifier.fillMaxWidth().heightIn(max = if (compactHeight) 96.dp else 192.dp)) {
                                items(commands, key = { it.name }) { command ->
                                    NativeChoiceRow(
                                        label = "/${command.name}" + if (command.hint.isBlank()) "" else " ${command.hint}",
                                        detail = command.description,
                                        enabled = editable,
                                        onClick = {
                                            val suffix = if (draft.contains(' ')) " " + draft.substringAfter(' ') else " "
                                            onAction(NativeChatAction("draft", sessionId, text = "/${command.name}$suffix"))
                                            slashDismissed = true
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }
            Surface(
                shape = RoundedCornerShape(22.dp),
                color = colors.inputMajor,
                border = BorderStroke(1.dp, borderBrush),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = maxHeight)
                    .padding(
                        start = 12.dp,
                        end = 12.dp,
                        top = if (tightHeight) 0.dp else 4.dp,
                        bottom = if (tightHeight) 0.dp else if (compactHeight) 4.dp else 8.dp,
                    ),
            ) {
                Column(
                    Modifier.padding(
                        start = 12.dp,
                        end = 4.dp,
                        top = if (tightHeight) 0.dp else if (compactHeight) 4.dp else 10.dp,
                        bottom = if (tightHeight) 0.dp else 4.dp,
                    ),
                ) {
                    if (state.attachments.isNotEmpty()) {
                        LazyRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.padding(bottom = 8.dp, end = 8.dp),
                        ) {
                            items(state.attachments.size, key = { index -> "$index:${state.attachments[index].data.hashCode()}" }) { index ->
                                val thumbSize = if (compactHeight) 48.dp else 60.dp
                                Box(Modifier.size(thumbSize)) {
                                    NativeImagePreview(
                                        state.attachments[index],
                                        Modifier
                                            .matchParentSize()
                                            .clip(RoundedCornerShape(10.dp))
                                            .clickable(role = Role.Button, onClickLabel = "预览附件图片") {
                                                lightboxIndex = index
                                            },
                                    )
                                    Surface(
                                        shape = CircleShape,
                                        color = colors.connection.torchSurface,
                                        modifier = Modifier
                                            .align(Alignment.TopEnd)
                                            .padding(2.dp)
                                            .size(20.dp)
                                            .clip(CircleShape)
                                            .clickable(enabled = editable && !state.busy, role = Role.Button, onClickLabel = "移除图片附件") {
                                                onRemoveAttachment(index)
                                            },
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text("×", color = colors.connection.cameraInk, fontSize = 12.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold)
                                        }
                                    }
                                }
                            }
                        }
                    }

                    val showExpandToggle = !compactHeight && (draft.lines().size > 5 || draft.length > 220)
                    Row(Modifier.fillMaxWidth().weight(1f, fill = false), verticalAlignment = Alignment.Top) {
                        BasicTextField(
                            value = fieldValue,
                            onValueChange = {
                                if (editable) {
                                    fieldValue = it
                                    if (it.text != draft) onAction(NativeChatAction("draft", sessionId, text = it.text))
                                }
                            },
                            enabled = editable,
                            textStyle = MaterialTheme.typography.bodyLarge.copy(
                                color = colors.labelPrimary,
                                fontSize = 16.sp,
                                lineHeight = 24.sp,
                            ),
                            cursorBrush = SolidColor(colors.buttonInfoFill),
                            keyboardOptions = KeyboardOptions.Default.copy(
                                imeAction = if (preferences?.sendWithEnter == true) ImeAction.Send else ImeAction.Default,
                            ),
                            keyboardActions = KeyboardActions(onSend = { send() }),
                            minLines = if (compactHeight) 1 else 2,
                            maxLines = when {
                                compactHeight -> 3
                                expandedDraft -> 12
                                else -> 6
                            },
                            decorationBox = { inner ->
                                Box(
                                    Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 48.dp)
                                        .padding(vertical = if (compactHeight) 6.dp else 8.dp),
                                    contentAlignment = Alignment.CenterStart,
                                ) {
                                    if (draft.isEmpty()) {
                                        Text(
                                            if (sessionId.isBlank()) "新建会话后开始对话…" else if (isCloud) "给云端空间发送消息…" else "给电脑发送消息…",
                                            fontSize = 16.sp,
                                            lineHeight = 24.sp,
                                            color = colors.labelTertiary,
                                        )
                                    }
                                    inner()
                                }
                            },
                            modifier = Modifier
                                .weight(1f)
                                .heightIn(min = 48.dp)
                                .padding(end = 8.dp)
                                .onPreviewKeyEvent { event ->
                                    if (preferences?.sendWithEnter == true && event.key == Key.Enter) {
                                        if (event.type == KeyEventType.KeyDown) {
                                            if (event.isShiftPressed) {
                                                val start = fieldValue.selection.min
                                                val end = fieldValue.selection.max
                                                val text = fieldValue.text.replaceRange(start, end, "\n")
                                                fieldValue = TextFieldValue(text, TextRange(start + 1))
                                                onAction(NativeChatAction("draft", sessionId, text = text))
                                            } else {
                                                send()
                                            }
                                        }
                                        true
                                    } else {
                                        false
                                    }
                                }
                                .semantics { contentDescription = "消息" },
                        )
                        if (showExpandToggle) {
                            Box(
                                modifier = Modifier
                                    .widthIn(min = 48.dp)
                                    .heightIn(min = 48.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(role = Role.Button) { expandedDraft = !expandedDraft }
                                    .padding(horizontal = 6.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    if (expandedDraft) "收起" else "展开",
                                    color = colors.labelTertiary,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                )
                            }
                        }
                    }

                    @Composable
                    fun modelControl(modifier: Modifier) {
                        Row(
                            modifier
                                .nativeMenuAnchor(modelAnchor)
                                .heightIn(min = 48.dp)
                                .semantics {
                                    contentDescription = "选择模型：$modelLabel" + if (effortLabel.isBlank()) "" else " · $effortLabel"
                                }
                                .clip(RoundedCornerShape(14.dp))
                                .clickable(enabled = controlAvailable, role = Role.Button, onClick = {
                                    attachMenuOpen = false
                                    if (state.modelOptions.isEmpty()) onAction(NativeChatAction("refresh", sessionId))
                                    else onModel()
                                })
                                .padding(horizontal = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                modelLabel + if (effortLabel.isBlank()) "" else " · $effortLabel",
                                Modifier.weight(1f),
                                color = colors.labelSecondary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            NativeIcon(NativeGlyph.Down, tint = colors.labelTertiary)
                        }
                    }

                    @Composable
                    fun planPill() {
                        Box(
                            Modifier
                                .widthIn(min = 48.dp)
                                .heightIn(min = 48.dp)
                                .clickable(enabled = controlAvailable, role = Role.Button) {
                                    onAction(NativeChatAction(if (state.planOn) "planOff" else "plan", sessionId))
                                }
                                .padding(horizontal = 2.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = if (state.planOn) colors.buttonInfoFill.copy(alpha = 0.14f) else Color.Transparent,
                                border = BorderStroke(1.dp, if (state.planOn) colors.buttonInfoFill else colors.borderL2),
                            ) {
                                Text(
                                    "Plan",
                                    Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                    color = if (state.planOn) colors.buttonInfoFill else colors.labelSecondary,
                                    fontSize = 12.sp,
                                    lineHeight = 16.sp,
                                    fontWeight = if (state.planOn) FontWeight.Medium else FontWeight.Normal,
                                )
                            }
                        }
                    }

                    val permissionDesc = "切换权限：${state.permission.ifBlank { "默认" }}"
                    val attachModifier = Modifier.nativeMenuAnchor(attachmentAnchor)
                    if (compactHeight) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            NativeIconButton(NativeGlyph.Plus, "添加图片", ::handleAttachClick, enabled = editable && !state.busy, modifier = attachModifier)
                            modelControl(Modifier.weight(1f))
                            NativeIconButton(NativeGlyph.More, "权限与 Plan 选项", { attachMenuOpen = false; onTools() }, enabled = controlAvailable, modifier = Modifier.nativeMenuAnchor(permissionAnchor))
                            if (state.running) NativeIconButton(NativeGlyph.Stop, "停止生成", { onAction(NativeChatAction("cancel", sessionId)) }, enabled = controlAvailable, primary = true)
                            NativeIconButton(NativeGlyph.Send, sendLabel, ::send, enabled = available && (draft.isNotBlank() || state.attachments.isNotEmpty()), primary = true)
                        }
                    } else if (narrow) {
                        modelControl(Modifier.fillMaxWidth().padding(end = 8.dp))
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            NativeIconButton(NativeGlyph.Plus, "添加图片", ::handleAttachClick, enabled = editable && !state.busy, modifier = attachModifier)
                            planPill()
                            Spacer(Modifier.weight(1f))
                            NativeIconButton(NativeGlyph.Shield, permissionDesc, { attachMenuOpen = false; onPermission() }, enabled = controlAvailable && state.permissionOptions.isNotEmpty(), modifier = Modifier.nativeMenuAnchor(permissionAnchor))
                            if (state.running) NativeIconButton(NativeGlyph.Stop, "停止生成", { onAction(NativeChatAction("cancel", sessionId)) }, enabled = controlAvailable, primary = true)
                            NativeIconButton(NativeGlyph.Send, sendLabel, ::send, enabled = available && (draft.isNotBlank() || state.attachments.isNotEmpty()), primary = true)
                        }
                    } else {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            NativeIconButton(NativeGlyph.Plus, "添加图片", ::handleAttachClick, enabled = editable && !state.busy, modifier = attachModifier)
                            modelControl(Modifier.weight(1f))
                            planPill()
                            NativeIconButton(NativeGlyph.Shield, permissionDesc, { attachMenuOpen = false; onPermission() }, enabled = controlAvailable && state.permissionOptions.isNotEmpty(), modifier = Modifier.nativeMenuAnchor(permissionAnchor))
                            if (state.running) NativeIconButton(NativeGlyph.Stop, "停止生成", { onAction(NativeChatAction("cancel", sessionId)) }, enabled = controlAvailable, primary = true)
                            NativeIconButton(NativeGlyph.Send, sendLabel, ::send, enabled = available && (draft.isNotBlank() || state.attachments.isNotEmpty()), primary = true)
                        }
                    }
                }
            }
        }
    }

    if (attachMenuOpen && onTakePhoto != null && onSelectGallery != null) {
        NativeAnchoredMenu(
            anchor = attachmentAnchor,
            viewport = menuViewport,
            title = "添加图片",
            minWidth = 180.dp,
            maxWidth = 220.dp,
            onDismiss = { attachMenuOpen = false },
        ) {
            NativeChoiceRow("拍照", glyph = NativeGlyph.Plus, onClick = { attachMenuOpen = false; onTakePhoto() })
            NativeChoiceRow("从相册选择", glyph = NativeGlyph.Folder, onClick = { attachMenuOpen = false; onSelectGallery() })
        }
    }
    if (lightboxIndex >= 0 && lightboxIndex < state.attachments.size) {
        NativeImageLightbox(state.attachments, lightboxIndex, { lightboxIndex = -1 })
    }
}

private class ComposerPopupPosition : PopupPositionProvider {
    override fun calculatePosition(
        anchorBounds: IntRect,
        windowSize: IntSize,
        layoutDirection: LayoutDirection,
        popupContentSize: IntSize,
    ): IntOffset = IntOffset(
        ((windowSize.width - popupContentSize.width) / 2).coerceAtLeast(0),
        (anchorBounds.top - popupContentSize.height).coerceAtLeast(0),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeApprovalCard(
    state: NativeChatState,
    onAction: (NativeChatAction) -> Unit,
    compactHeight: Boolean,
    maxHeight: Dp,
) {
    val approval = state.approval ?: return
    val colors = dsh()
    val enabled = !state.busy && !state.offline && !state.loading && approval.rpcId.isNotBlank()
    Surface(
        shape = RoundedCornerShape(22.dp),
        color = colors.inputMajor,
        border = BorderStroke(1.dp, colors.warn.copy(alpha = 0.65f)),
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(max = maxHeight)
            .padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = if (compactHeight) 4.dp else 8.dp),
    ) {
        Column(
            Modifier.padding(horizontal = 14.dp, vertical = if (compactHeight) 6.dp else 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)).background(colors.warn))
            Column(
                Modifier.weight(1f, fill = false).heightIn(max = if (compactHeight) 96.dp else 208.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    approval.title.ifBlank { "需要审批" },
                    fontWeight = FontWeight.SemiBold,
                    color = colors.labelPrimary,
                    fontSize = 14.sp,
                    lineHeight = 22.sp,
                )
                if (approval.command.isNotBlank()) {
                    SelectionContainer {
                        Text(
                            approval.command,
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(colors.bgLayer1)
                                .border(1.dp, colors.borderHair, RoundedCornerShape(8.dp))
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                            color = colors.labelPrimary,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                        )
                    }
                }
                if (approval.error.isNotBlank()) {
                    Text(approval.error, color = colors.error, fontSize = 13.sp, lineHeight = 20.sp)
                }
            }
            @Composable
            fun approvalAction(action: NativeApprovalAction, primary: Boolean) {
                val click = {
                    onAction(NativeChatAction("approve", state.sessionId, approvalId = approval.id, actionId = action.id))
                }
                if (primary) {
                    Button(
                        onClick = click,
                        enabled = enabled,
                        shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.buttonPrimaryFill,
                            contentColor = colors.labelPrimaryForeground,
                        ),
                        modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                    ) { Text(action.label, fontSize = 14.sp, lineHeight = 20.sp) }
                } else {
                    OutlinedButton(
                        onClick = click,
                        enabled = enabled,
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, colors.borderL2),
                        modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                    ) { Text(action.label, fontSize = 14.sp, lineHeight = 20.sp, color = colors.labelPrimary) }
                }
            }
            if (compactHeight) {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(approval.actions.size, key = { approval.actions[it].id }) { index ->
                        approvalAction(approval.actions[index], primary = index == 0)
                    }
                }
            } else {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    approval.actions.forEachIndexed { index, action ->
                        approvalAction(action, primary = index == 0)
                    }
                }
            }
        }
    }
}
