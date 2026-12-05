package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

internal sealed interface DisplayItem {
    val id: String

    data class SingleRow(val row: NativeRow) : DisplayItem {
        override val id: String get() = row.id
    }

    data class TurnProcess(
        val idKey: String,
        val rows: List<NativeRow>,
        val running: Boolean,
    ) : DisplayItem {
        override val id: String get() = idKey
    }
}

/**
 * Group intermediate reasoning/tool rows into a TurnProcess item while keeping
 * any row carrying a Whale UI payload outside TurnProcess as a standalone SingleRow.
 */
internal fun groupNativeDisplayItems(rows: List<NativeRow>): List<DisplayItem> {
    val result = mutableListOf<DisplayItem>()
    val buffer = mutableListOf<NativeRow>()
    fun flushBuffer() {
        if (buffer.isEmpty()) return
        val firstId = buffer.first().id
        result += DisplayItem.TurnProcess(
            idKey = "process-$firstId",
            rows = buffer.toList(),
            running = buffer.any { it.running },
        )
        buffer.clear()
    }
    for (row in rows) {
        val isCollapsibleProcess = row.whaleUi == null && row.role in setOf("reasoning", "tool")
        if (isCollapsibleProcess) {
            buffer += row
        } else {
            flushBuffer()
            result += DisplayItem.SingleRow(row)
        }
    }
    flushBuffer()
    return result
}

internal fun localizeTimelineError(raw: String): String {
    val clean = raw.trim()
    if (clean.isEmpty()) return "本轮执行未完成，请重试。"
    val lower = clean.lowercase()
    return when {
        "account" in lower && ("signed" in lower || "login" in lower || "auth" in lower) ->
            "DeepSeek 账户登录态已失效，请在设置中重新登录后重试。"
        "quota" in lower || "insufficient" in lower || "rate limit" in lower || "429" in lower ->
            "当前模型额度或调用频率受限，可稍候重试或切换其他模型。"
        "401" in lower || "unauthorized" in lower || "invalid_api_key" in lower || "invalid api key" in lower ->
            "供应商凭据未授权或无效，请核对模型与供应商密钥。"
        "timeout" in lower || "timed out" in lower || "econn" in lower ->
            "连接电脑端服务超时，请确认宿主运行正常后点击重试。"
        else -> clean
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
internal fun NativeTimeline(
    state: NativeChatState,
    workspaces: List<NativeWorkspace>,
    onAction: (NativeChatAction) -> Unit,
    compactHeight: Boolean,
    isCloud: Boolean = false,
    onOpenNewSession: (() -> Unit)? = null,
    onOpenDiff: (() -> Unit)? = null,
    onStartEditMessage: ((Long, String) -> Unit)? = null,
) {
    val colors = dsh()
    val preferences = LocalMobilePreferences.current
    val sendMode = if (state.running && preferences?.runningSendMode == "steer") "steer" else "queue"
    val sendAssistantPrompt: (String) -> Unit = remember(state.sessionId, sendMode, onAction) {
        { prompt ->
            if (prompt.isNotBlank() && state.sessionId.isNotBlank()) {
                onAction(NativeChatAction("send", state.sessionId, text = prompt, mode = sendMode))
            }
        }
    }
    val retryTurn: (() -> Unit)? = remember(state.sessionId, state.offline, state.busy, onAction) {
        if (state.sessionId.isNotBlank() && !state.offline && !state.busy) {
            { onAction(NativeChatAction("retry", state.sessionId)) }
        } else null
    }
    val filteredRows = remember(state.rows, preferences?.showReasoning) {
        state.rows.filter { it.role != "reasoning" || preferences?.showReasoning != false }
    }
    val displayItems = remember(filteredRows) { groupNativeDisplayItems(filteredRows) }
    val latestEditableSeq = remember(filteredRows, state.running, state.offline, state.readOnly) {
        if (state.running || state.offline || state.readOnly.isNotBlank()) null
        else filteredRows.lastOrNull { it.role == "user" && it.seq != null }?.seq
    }
    val currentWorkspaceTitle = remember(state.sessionId, state.sessions, workspaces) {
        val current = state.sessions.find { it.id == state.sessionId }
        val wsTitle = workspaces.find { it.id == current?.workspaceId }?.title.orEmpty()
        wsTitle.ifBlank { current?.workspace.orEmpty() }
            .ifBlank { current?.cwd.orEmpty().trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\') }
    }
    val list = rememberSaveable(state.sessionId, saver = LazyListState.Saver) { LazyListState() }
    val scope = rememberCoroutineScope()
    var initialShown by rememberSaveable(state.sessionId) { mutableStateOf(false) }
    var followTail by rememberSaveable(state.sessionId) { mutableStateOf(true) }
    var seenCount by remember(state.sessionId) { mutableIntStateOf(filteredRows.size) }
    var unreadCount by remember(state.sessionId) { mutableIntStateOf(0) }
    val showJump by remember(list) { derivedStateOf { (!followTail && list.canScrollForward) || unreadCount > 0 } }
    val bottomIndex = displayItems.size + (if (state.hasOlder) 1 else 0)
    var lastSize by remember(state.sessionId) { mutableStateOf(IntSize.Zero) }
    var viewportSize by remember(state.sessionId) { mutableStateOf(IntSize.Zero) }

    LaunchedEffect(list) {
        list.interactionSource.interactions.collect { interaction ->
            if (interaction is DragInteraction.Start) followTail = false
        }
    }
    LaunchedEffect(list) {
        snapshotFlow { !list.isScrollInProgress && !list.canScrollForward && list.layoutInfo.visibleItemsInfo.isNotEmpty() }
            .collect { atBottom ->
                if (atBottom) {
                    followTail = true
                    unreadCount = 0
                }
            }
    }
    LaunchedEffect(filteredRows.size, followTail) {
        val delta = filteredRows.size - seenCount
        seenCount = filteredRows.size
        if (followTail || !list.canScrollForward) {
            unreadCount = 0
        } else if (delta > 0) {
            unreadCount += delta
        }
    }
    LaunchedEffect(
        state.sessionId,
        state.loading,
        state.olderLoading,
        displayItems.size,
        displayItems.lastOrNull()?.id,
        filteredRows.lastOrNull()?.text,
        filteredRows.lastOrNull()?.detail,
        lastSize,
        viewportSize,
        followTail,
    ) {
        if (!state.olderLoading && !state.loading && displayItems.isNotEmpty() && (!initialShown || followTail)) {
            list.scrollToItem(bottomIndex)
            initialShown = true
            unreadCount = 0
        }
    }

    Box(Modifier.fillMaxSize().clipToBounds()) {
        val messageSpacing = if (preferences?.compactMessages == true) 10.dp else 18.dp
        LazyColumn(
            state = list,
            modifier = Modifier.fillMaxSize().clipToBounds().onSizeChanged { viewportSize = it },
            contentPadding = PaddingValues(
                start = 18.dp,
                end = 18.dp,
                top = 18.dp,
                bottom = if (showJump) 88.dp else 52.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(messageSpacing),
        ) {
            if (state.hasOlder) {
                item(key = "older", contentType = "older_loader") {
                    NativeChoiceRow(
                        if (state.olderLoading) "正在加载…" else "加载更早消息",
                        enabled = !state.olderLoading,
                        onClick = { onAction(NativeChatAction("older", state.sessionId)) },
                    )
                }
            }
            if (state.loading && displayItems.isEmpty()) {
                item(key = "loading", contentType = "status_note") {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(Modifier.size(16.dp), color = colors.labelTertiary, strokeWidth = 1.8.dp)
                        Text("正在载入会话…", color = colors.labelSecondary, fontSize = 14.sp, lineHeight = 22.sp)
                    }
                }
            }
            if (!state.loading && displayItems.isEmpty() && state.running) {
                item(key = "replying", contentType = "status_note") {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(Modifier.size(14.dp), color = colors.accent, strokeWidth = 1.8.dp)
                        Text("正在思考与回复…", color = colors.labelSecondary, fontSize = 14.sp, lineHeight = 22.sp)
                    }
                }
            }
            if (!state.loading && state.rows.isEmpty() && !state.running && state.queue.isEmpty() && state.error.isEmpty()) {
                item(key = "empty", contentType = "empty_state") {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .then(if (compactHeight) Modifier.heightIn(min = 96.dp) else Modifier.fillParentMaxHeight(0.88f))
                            .padding(vertical = 12.dp),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        if (!compactHeight) {
                            WhaleAvatar(Modifier.size(56.dp))
                            Spacer(Modifier.height(14.dp))
                        }
                        Text(
                            "探索未至之鲸",
                            fontSize = 22.sp,
                            lineHeight = 30.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = (-0.3).sp,
                            color = colors.labelPrimary,
                        )
                        Spacer(Modifier.height(10.dp))
                        if (!compactHeight) {
                            val chipLabel = when {
                                state.sessionId.isBlank() -> "选择工作区，开始新会话"
                                currentWorkspaceTitle.isNotBlank() -> currentWorkspaceTitle
                                else -> if (isCloud) "云端空间" else "无工作目录"
                            }
                            Box(
                                modifier = Modifier
                                    .widthIn(min = 48.dp)
                                    .heightIn(min = 40.dp)
                                    .clip(RoundedCornerShape(16.dp))
                                    .clickable(
                                        enabled = onOpenNewSession != null && !state.offline,
                                        role = Role.Button,
                                    ) { onOpenNewSession?.invoke() },
                                contentAlignment = Alignment.Center,
                            ) {
                                Surface(
                                    shape = RoundedCornerShape(16.dp),
                                    color = colors.selectorFill,
                                    border = BorderStroke(0.5.dp, colors.borderL1),
                                ) {
                                    Row(
                                        Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                                    ) {
                                        NativeIcon(NativeGlyph.Folder, tint = colors.labelSecondary, size = 13.dp)
                                        Text(
                                            chipLabel,
                                            color = colors.labelSecondary,
                                            fontSize = 12.5.sp,
                                            lineHeight = 18.sp,
                                            fontWeight = FontWeight.Medium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        if (onOpenNewSession != null) {
                                            NativeIcon(NativeGlyph.Down, tint = colors.labelTertiary, size = 12.dp)
                                        }
                                    }
                                }
                            }
                            if (state.sessionId.isNotBlank() && !state.offline && state.readOnly.isBlank()) {
                                Spacer(Modifier.height(18.dp))
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    EMPTY_STARTER_PROMPTS.forEach { prompt ->
                                        Box(
                                            modifier = Modifier
                                                .widthIn(min = 48.dp)
                                                .heightIn(min = 44.dp)
                                                .clip(RoundedCornerShape(17.dp))
                                                .clickable(role = Role.Button) { sendAssistantPrompt(prompt) },
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Surface(
                                                shape = RoundedCornerShape(17.dp),
                                                color = colors.cardFill,
                                                border = BorderStroke(0.75.dp, colors.borderL2),
                                            ) {
                                                Box(
                                                    Modifier.heightIn(min = 34.dp).padding(horizontal = 14.dp, vertical = 6.dp),
                                                    contentAlignment = Alignment.Center,
                                                ) {
                                                    Text(
                                                        prompt,
                                                        color = colors.labelSecondary,
                                                        fontSize = 12.5.sp,
                                                        lineHeight = 18.sp,
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            items(
                items = displayItems,
                key = { it.id },
                contentType = { item ->
                    when (item) {
                        is DisplayItem.TurnProcess -> "turn_process"
                        is DisplayItem.SingleRow -> "row_${item.row.role}_${item.row.metaKind}"
                    }
                },
            ) { item ->
                val isLast = item.id == displayItems.lastOrNull()?.id
                Box(if (isLast) Modifier.onSizeChanged { lastSize = it } else Modifier) {
                    when (item) {
                        is DisplayItem.TurnProcess -> NativeTurnProcessCard(item, sendAssistantPrompt)
                        is DisplayItem.SingleRow -> NativeMessage(
                            row = item.row,
                            onActionPrompt = sendAssistantPrompt,
                            onOpenDiff = onOpenDiff,
                            onRetry = retryTurn,
                            onEdit = if (item.row.role == "user" && item.row.seq != null && item.row.seq == latestEditableSeq && onStartEditMessage != null) {
                                { onStartEditMessage(item.row.seq, item.row.text) }
                            } else null,
                        )
                    }
                }
            }
            if (displayItems.isNotEmpty()) {
                item(key = "tail", contentType = "tail_anchor") { Spacer(Modifier.height(1.dp)) }
            }
        }
        if (showJump) {
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 16.dp, bottom = 14.dp)
                    .widthIn(min = 48.dp)
                    .heightIn(min = 48.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button) {
                        scope.launch {
                            list.animateScrollToItem(bottomIndex)
                            followTail = true
                            unreadCount = 0
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                Surface(
                    shape = CircleShape,
                    color = colors.bgLayer2,
                    border = BorderStroke(0.75.dp, colors.borderL2),
                    shadowElevation = 6.dp,
                    modifier = Modifier.topSpecularRim(colors.topRim, 18.dp),
                ) {
                    Row(
                        Modifier
                            .height(36.dp)
                            .padding(horizontal = if (unreadCount > 0) 13.dp else 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (unreadCount > 0) {
                            Box(Modifier.size(7.dp).background(colors.accent, CircleShape))
                            Text(
                                "$unreadCount 条新消息",
                                color = colors.labelPrimary,
                                fontSize = 12.sp,
                                lineHeight = 16.sp,
                                fontWeight = FontWeight.Medium,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                            )
                        } else {
                            NativeIcon(NativeGlyph.Latest, tint = colors.labelPrimary, size = 15.dp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NativeTurnProcessCard(
    item: DisplayItem.TurnProcess,
    onActionPrompt: ((String) -> Unit)?,
) {
    val colors = dsh()
    val preferences = LocalMobilePreferences.current
    val autoCollapse = preferences?.autoCollapseProcess ?: true
    var manualExpanded by rememberSaveable(item.idKey) { mutableStateOf<Boolean?>(null) }
    val expanded = manualExpanded ?: (item.running || !autoCollapse)
    val toolCount = remember(item.rows) { item.rows.count { it.role == "tool" } }
    val thoughtCount = remember(item.rows) { item.rows.count { it.role == "reasoning" } }
    val summaryLabel = remember(item.running, toolCount, thoughtCount) {
        if (item.running) {
            buildString {
                append("正在执行")
                if (toolCount > 0) append(" · $toolCount 项工具")
            }
        } else {
            val parts = buildList {
                if (thoughtCount > 0) add("$thoughtCount 段思考")
                if (toolCount > 0) add("$toolCount 次工具调用")
            }
            if (parts.isEmpty()) "执行过程" else "过程细节 · ${parts.joinToString(" · ")}"
        }
    }
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .heightIn(min = 34.dp)
                .clip(RoundedCornerShape(8.dp))
                .clickable(role = Role.Button) { manualExpanded = !expanded }
                .padding(horizontal = 4.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            if (item.running) {
                CircularProgressIndicator(Modifier.size(12.dp), color = colors.accent, trackColor = colors.accentSoft, strokeWidth = 1.6.dp)
            } else {
                Box(Modifier.size(6.dp).background(colors.labelCaption, CircleShape))
            }
            Text(
                summaryLabel,
                Modifier.weight(1f, fill = false),
                color = if (item.running) colors.labelSecondary else colors.labelTertiary,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = if (item.running) FontWeight.Medium else FontWeight.Normal,
                style = TextStyle(fontFeatureSettings = "tnum"),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            NativeIcon(
                glyph = NativeGlyph.Down,
                modifier = Modifier.rotate(if (expanded) 180f else 0f),
                tint = colors.labelTertiary,
                size = 13.dp,
            )
        }
        if (expanded) {
            val guideColor = colors.borderL2
            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(start = 6.dp, top = 2.dp, bottom = 4.dp)
                    .drawBehind {
                        drawRoundRect(
                            color = guideColor,
                            topLeft = Offset.Zero,
                            size = Size(1.5.dp.toPx(), size.height),
                            cornerRadius = CornerRadius(1.dp.toPx(), 1.dp.toPx()),
                        )
                    }
                    .padding(start = 12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item.rows.forEach { inner ->
                    NativeMessage(inner, onActionPrompt, insideProcess = true)
                }
            }
        }
    }
}

@Composable
internal fun NativeConnectionNotice(state: NativeChatState, onAction: (NativeChatAction) -> Unit, modifier: Modifier) {
    val colors = dsh()
    val message = when {
        state.error.isNotBlank() -> state.error
        state.offline -> state.connLabel.ifBlank { "连接已断开，草稿已保留" }
        else -> ""
    }
    if (message.isNotBlank()) {
        Surface(
            modifier.padding(horizontal = 12.dp, vertical = 4.dp),
            shape = RoundedCornerShape(12.dp),
            color = colors.bgLayer2,
            border = BorderStroke(0.75.dp, colors.borderL2),
            shadowElevation = 4.dp,
        ) {
            Row(Modifier.padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(message, Modifier.weight(1f), color = colors.labelPrimary, fontSize = 12.sp, lineHeight = 18.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
                if (state.offline || state.error.isNotBlank()) {
                    TextButton(
                        onClick = {
                            onAction(NativeChatAction(if (state.error.isNotBlank() && state.sessionId.isNotBlank()) "retry" else "refresh", state.sessionId))
                        },
                        modifier = Modifier.widthIn(min = 48.dp).heightIn(min = 48.dp),
                    ) { Text("重试", fontSize = 12.sp, color = colors.accent) }
                }
            }
        }
    }
}

@Composable
private fun NativeMessage(
    row: NativeRow,
    onActionPrompt: ((String) -> Unit)? = null,
    insideProcess: Boolean = false,
    onOpenDiff: (() -> Unit)? = null,
    onRetry: (() -> Unit)? = null,
    onEdit: (() -> Unit)? = null,
) {
    val colors = dsh()
    val preferences = LocalMobilePreferences.current
    val scale = preferences?.messageScale ?: 1f

    if (row.role == "meta" && row.whaleUi == null) {
        when (row.metaKind) {
            "turn_changes" -> {
                TurnChangesArtifactCard(row = row, onOpenDiff = onOpenDiff)
                return
            }
            "stopped", "compaction", "max_tokens", "question_reply" -> {
                Box(Modifier.fillMaxWidth().padding(vertical = 2.dp), contentAlignment = Alignment.Center) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = colors.bgModule,
                        border = BorderStroke(0.5.dp, colors.borderHair),
                    ) {
                        Text(
                            row.text,
                            Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                            color = colors.labelSecondary,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                        )
                    }
                }
                return
            }
            "todo" -> {
                val items = remember(row.text) {
                    row.text.lines().map { it.trim() }.filter { it.isNotBlank() }
                }
                NativeGroupCard {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("执行清单", color = colors.labelTertiary, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                        items.forEach { line ->
                            val done = line.startsWith("✓")
                            val label = line.removePrefix("✓").removePrefix("○").trim()
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                WisleCheckbox(checked = done, onCheckedChange = null, minTouchTarget = 18.dp)
                                Text(
                                    label,
                                    color = if (done) colors.labelSecondary else colors.labelPrimary,
                                    fontSize = (13.5f * scale).sp,
                                    lineHeight = (20f * scale).sp,
                                )
                            }
                        }
                    }
                }
                return
            }
        }
    }

    val user = row.role == "user"
    val isAgent = row.role == "agent"
    var lightboxIndex by remember(row.id) { mutableIntStateOf(-1) }
    val background = when {
        user -> colors.bubble
        row.role == "error" -> colors.hoverDanger
        isAgent -> colors.bgLayer1
        row.role == "meta" -> colors.bgModule
        else -> Color.Transparent
    }
    val bubbleShape = RoundedCornerShape(if (user) 18.dp else 12.dp)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val maxBubbleWidth = if (user) maxWidth * 0.86f else maxWidth
        Column(Modifier.fillMaxWidth(), horizontalAlignment = if (user) Alignment.End else Alignment.Start) {
            if (isAgent) {
                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = colors.accentSoft,
                    modifier = Modifier.padding(bottom = 4.dp),
                ) {
                    Text(
                        "智能体消息",
                        Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        color = colors.accent,
                        fontSize = 11.sp,
                        lineHeight = 16.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            } else if (row.role !in setOf("user", "assistant", "meta")) {
                Row(
                    Modifier.padding(bottom = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    val badgeLabel = when (row.role) {
                        "tool" -> toolCategoryLabel(row.text)
                        "error" -> "运行遇到问题"
                        else -> "思考"
                    }
                    if (row.role == "tool") {
                        NativeIcon(toolGlyphForName(row.text), tint = colors.labelTertiary, size = 12.dp)
                    }
                    Text(
                        badgeLabel,
                        color = if (row.role == "error") colors.error else colors.labelTertiary,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }
            Surface(
                shape = bubbleShape,
                color = background,
                border = when {
                    user -> BorderStroke(0.5.dp, colors.borderL1)
                    isAgent -> BorderStroke(0.5.dp, colors.borderL1)
                    row.role == "error" -> BorderStroke(0.75.dp, colors.error.copy(alpha = 0.25f))
                    else -> null
                },
                modifier = Modifier.widthIn(max = maxBubbleWidth),
            ) {
                Column(
                    Modifier.padding(
                        horizontal = when {
                            user -> 15.dp
                            isAgent || row.role == "error" || row.role == "meta" -> 12.dp
                            else -> 0.dp
                        },
                        vertical = if (user || isAgent || row.role == "error" || row.role == "meta") 10.dp else 2.dp,
                    ),
                ) {
                    if (row.role == "assistant" || isAgent) {
                        if (row.running && row.text.isBlank() && row.whaleUi == null) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                CircularProgressIndicator(Modifier.size(13.dp), color = colors.accent, strokeWidth = 1.6.dp)
                                Text("正在思考与输入…", color = colors.labelSecondary, fontSize = 13.sp, lineHeight = 20.sp)
                            }
                        } else if (row.text.isNotBlank() || row.whaleUi == null) {
                            NativeMarkdown(
                                text = row.text,
                                instanceKey = "md:${row.id}",
                                streaming = row.running,
                                onActionPrompt = onActionPrompt,
                            )
                        }
                    } else if (row.role == "error") {
                        val localizedError = remember(row.text) { localizeTimelineError(row.text) }
                        SelectionContainer {
                            Text(
                                localizedError,
                                color = colors.error,
                                fontSize = (13.5f * scale).sp,
                                lineHeight = (21f * scale).sp,
                            )
                        }
                        if (onRetry != null) {
                            Spacer(Modifier.height(6.dp))
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = colors.cardFill,
                                border = BorderStroke(0.75.dp, colors.error.copy(alpha = 0.35f)),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(role = Role.Button, onClick = onRetry),
                            ) {
                                Text(
                                    "重试本轮",
                                    Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                    color = colors.error,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                    } else if (row.whaleUi == null || row.text.isNotBlank()) {
                        SelectionContainer {
                            Text(
                                row.text.ifBlank { if (row.running) "正在思考…" else " " },
                                color = if (insideProcess) colors.labelSecondary else colors.labelPrimary,
                                fontSize = ((if (insideProcess) 13f else 15f) * scale).sp,
                                lineHeight = ((if (insideProcess) 20f else 24f) * scale).sp,
                            )
                        }
                    }
                    if (row.whaleUi != null) {
                        NativeWhaleUiCard(
                            payload = row.whaleUi,
                            modifier = Modifier.padding(top = if (row.text.isNotBlank()) 6.dp else 0.dp),
                            onSendAssistantMessage = onActionPrompt,
                        )
                    }
                    row.images.forEachIndexed { index, image ->
                        NativeImagePreview(
                            image,
                            Modifier
                                .fillMaxWidth()
                                .heightIn(max = 280.dp)
                                .padding(top = 6.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .clickable(enabled = image.data.isNotBlank(), role = Role.Button, onClickLabel = "展开图片") {
                                    lightboxIndex = index
                                },
                        )
                    }
                    if (row.detail.isNotBlank()) {
                        var expanded by remember(row.id, preferences?.expandToolDetails) {
                            mutableStateOf(row.role == "tool" && preferences?.expandToolDetails == true)
                        }
                        Box(
                            Modifier
                                .widthIn(min = 48.dp)
                                .heightIn(min = 34.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button) { expanded = !expanded }
                                .padding(horizontal = 4.dp),
                            contentAlignment = Alignment.CenterStart,
                        ) {
                            Text(
                                if (expanded) "收起详情" else "查看详情",
                                color = colors.labelTertiary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                            )
                        }
                        if (expanded) {
                            SelectionContainer {
                                Text(
                                    row.detail,
                                    Modifier
                                        .fillMaxWidth()
                                        .padding(top = 2.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(colors.bgModule)
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                    color = colors.labelSecondary,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 12.sp,
                                    lineHeight = 18.sp,
                                )
                            }
                        }
                    }
                }
            }
            if ((row.role == "assistant" || isAgent) && !row.running && row.text.isNotBlank()) {
                val clipboard = LocalClipboardManager.current
                var copied by remember(row.id) { mutableStateOf(false) }
                LaunchedEffect(copied) {
                    if (copied) {
                        delay(1500)
                        copied = false
                    }
                }
                Box(
                    Modifier
                        .widthIn(min = 48.dp)
                        .heightIn(min = 36.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .semantics { contentDescription = if (copied) "已复制" else "复制回复" }
                        .clickable(role = Role.Button) {
                            clipboard.setText(AnnotatedString(row.text))
                            copied = true
                        },
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Row(
                        Modifier
                            .height(28.dp)
                            .padding(horizontal = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        NativeIcon(
                            glyph = if (copied) NativeGlyph.Check else NativeGlyph.Copy,
                            tint = if (copied) colors.success else colors.labelTertiary,
                            size = 14.dp,
                        )
                        Text(
                            if (copied) "已复制" else "复制",
                            color = if (copied) colors.success else colors.labelTertiary,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                        )
                    }
                }
            }
            if (user && onEdit != null && row.text.isNotBlank()) {
                Box(
                    Modifier
                        .widthIn(min = 48.dp)
                        .heightIn(min = 34.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .semantics { contentDescription = "编辑上一条消息" }
                        .clickable(role = Role.Button, onClick = onEdit),
                    contentAlignment = Alignment.CenterEnd,
                ) {
                    Text(
                        "编辑",
                        Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        color = colors.labelTertiary,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                    )
                }
            }
        }
    }
    if (lightboxIndex >= 0) NativeImageLightbox(row.images, lightboxIndex, { lightboxIndex = -1 })
}

@Composable
private fun TurnChangesArtifactCard(
    row: NativeRow,
    onOpenDiff: (() -> Unit)?,
) {
    val colors = dsh()
    val totalAdd = remember(row.changedFiles) { row.changedFiles.sumOf { it.additions } }
    val totalDel = remember(row.changedFiles) { row.changedFiles.sumOf { it.deletions } }
    val summaryTitle = remember(row.text) {
        row.text.lineSequence().firstOrNull()?.takeIf { it.isNotBlank() } ?: "代码修改交付"
    }
    val fileLine = remember(row.changedFiles) {
        when (row.changedFiles.size) {
            0 -> "查看详细更改"
            1 -> row.changedFiles.first().path.substringAfterLast('/').substringAfterLast('\\')
            else -> "${row.changedFiles.first().path.substringAfterLast('/').substringAfterLast('\\')} 等 ${row.changedFiles.size} 个文件"
        }
    }
    val addWeight = totalAdd.toFloat().coerceAtLeast(if (totalDel == 0L) 1f else 0f)
    val delWeight = totalDel.toFloat()
    val sumWeight = (addWeight + delWeight).coerceAtLeast(1f)
    val addFrac = (addWeight / sumWeight).coerceIn(0f, 1f)

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colors.cardFill,
        border = BorderStroke(0.5.dp, colors.borderL1),
        shadowElevation = 2.dp,
        modifier = Modifier
            .fillMaxWidth()
            .topSpecularRim(colors.topRim, 14.dp)
            .clip(RoundedCornerShape(14.dp))
            .clickable(enabled = onOpenDiff != null, role = Role.Button) { onOpenDiff?.invoke() },
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                Modifier
                    .size(34.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.accentSoft),
                contentAlignment = Alignment.Center,
            ) {
                NativeIcon(NativeGlyph.Diff, tint = colors.accent, size = 16.dp)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    summaryTitle,
                    color = colors.labelPrimary,
                    fontSize = 13.5.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        fileLine,
                        Modifier.weight(1f, fill = false),
                        color = colors.labelTertiary,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (totalAdd > 0L || totalDel > 0L) {
                        Box(
                            Modifier
                                .width(32.dp)
                                .height(4.dp)
                                .clip(CircleShape)
                                .background(colors.diffDeletedMarker.copy(alpha = 0.7f)),
                        ) {
                            Box(
                                Modifier
                                    .fillMaxWidth(addFrac)
                                    .height(4.dp)
                                    .background(colors.diffAddedMarker),
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            if (totalAdd > 0L) {
                                Text(
                                    "+$totalAdd",
                                    color = colors.diffAddedMarker,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    style = TextStyle(fontFeatureSettings = "tnum"),
                                    maxLines = 1,
                                    softWrap = false,
                                )
                            }
                            if (totalDel > 0L) {
                                Text(
                                    "-$totalDel",
                                    color = colors.diffDeletedMarker,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    style = TextStyle(fontFeatureSettings = "tnum"),
                                    maxLines = 1,
                                    softWrap = false,
                                )
                            }
                        }
                    }
                }
            }
            NativeIcon(NativeGlyph.ChevronRight, tint = colors.labelCaption, size = 15.dp)
        }
    }
}

private fun toolCategoryLabel(raw: String): String {
    val name = raw.substringBefore(" ·").trim().lowercase()
    return when {
        name in setOf("shell", "pwsh", "bash", "cmd", "exec") -> "终端命令 · $raw"
        "read" in name || "write" in name || "edit" in name || "file" in name -> "文件操作 · $raw"
        "search" in name || "grep" in name || "web" in name -> "检索工具 · $raw"
        else -> "工具 · $raw"
    }
}

private fun toolGlyphForName(raw: String): NativeGlyph {
    val name = raw.substringBefore(" ·").trim().lowercase()
    return when {
        name in setOf("shell", "pwsh", "bash", "cmd", "exec") -> NativeGlyph.Terminal
        "read" in name || "write" in name || "edit" in name || "file" in name -> NativeGlyph.File
        "search" in name || "grep" in name || "web" in name -> NativeGlyph.Search
        else -> NativeGlyph.Cpu
    }
}

@Composable
internal fun NativeImagePreview(image: NativeImage, modifier: Modifier) {
    var decoded by remember(image.data) { mutableStateOf<ImageBitmap?>(null) }
    var settled by remember(image.data) { mutableStateOf(false) }
    LaunchedEffect(image.data) {
        settled = false
        decoded = NativeImageCache.loadDecoded(image, maxEdge = 1024)
        settled = true
    }
    val bitmap = decoded
    when {
        bitmap != null -> Image(bitmap, "图片附件", modifier)
        !settled && image.data.isNotEmpty() -> Box(modifier.heightIn(min = 48.dp).background(dsh().bgModule))
        else -> Text(
            image.error.ifBlank { if (image.data.isEmpty() && image.attachmentId.isNotBlank()) "正在读取图片…" else "图片无法预览" },
            color = dsh().labelSecondary,
        )
    }
}

private val EMPTY_STARTER_PROMPTS = listOf(
    "总结当前项目结构",
    "检查未提交的代码改动",
    "帮我排查最近的报错",
)
