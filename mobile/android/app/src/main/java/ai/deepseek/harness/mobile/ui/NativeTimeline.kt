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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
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

@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
internal fun NativeTimeline(
    state: NativeChatState,
    workspaces: List<NativeWorkspace>,
    onAction: (NativeChatAction) -> Unit,
    compactHeight: Boolean,
    isCloud: Boolean = false,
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
    val filteredRows = remember(state.rows, preferences?.showReasoning) {
        state.rows.filter { it.role != "reasoning" || preferences?.showReasoning != false }
    }
    val displayItems = remember(filteredRows) { groupNativeDisplayItems(filteredRows) }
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
        LazyColumn(
            state = list,
            modifier = Modifier.fillMaxSize().clipToBounds().onSizeChanged { viewportSize = it },
            contentPadding = PaddingValues(
                start = 16.dp,
                end = 16.dp,
                top = 18.dp,
                bottom = if (showJump) 76.dp else 24.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(14.dp),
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
                        CircularProgressIndicator(Modifier.size(14.dp), color = colors.buttonInfoFill, strokeWidth = 1.8.dp)
                        Text("正在回复…", color = colors.labelSecondary, fontSize = 14.sp, lineHeight = 22.sp)
                    }
                }
            }
            if (!state.loading && state.rows.isEmpty() && !state.running && state.queue.isEmpty() && state.error.isEmpty()) {
                item(key = "empty", contentType = "empty_state") {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = if (compactHeight) 88.dp else 220.dp)
                            .padding(vertical = 12.dp),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        if (!compactHeight) {
                            WhaleAvatar(Modifier.size(64.dp))
                            Spacer(Modifier.height(14.dp))
                        }
                        Text("探索未至之鲸", fontSize = 20.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold, color = colors.labelPrimary)
                        Spacer(Modifier.height(4.dp))
                        if (!compactHeight) {
                            Text(
                                when {
                                    state.sessionId.isBlank() -> "选择工作区，开始新会话"
                                    currentWorkspaceTitle.isNotBlank() -> "当前工作区 · $currentWorkspaceTitle"
                                    else -> if (isCloud) "接着云端空间上的工作" else "接着电脑上的工作"
                                },
                                color = colors.labelTertiary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                            )
                            if (state.sessionId.isNotBlank() && !state.offline && state.readOnly.isBlank()) {
                                Spacer(Modifier.height(16.dp))
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    EMPTY_STARTER_PROMPTS.forEach { prompt ->
                                        Surface(
                                            shape = RoundedCornerShape(16.dp),
                                            color = colors.bgLayer1,
                                            border = BorderStroke(1.dp, colors.borderL2),
                                            modifier = Modifier
                                                .widthIn(min = 48.dp)
                                                .heightIn(min = 48.dp)
                                                .clip(RoundedCornerShape(16.dp))
                                                .clickable(role = Role.Button) { sendAssistantPrompt(prompt) },
                                        ) {
                                            Box(
                                                Modifier.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 8.dp),
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                Text(
                                                    prompt,
                                                    color = colors.labelSecondary,
                                                    fontSize = 12.sp,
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
            items(
                items = displayItems,
                key = { it.id },
                contentType = { item ->
                    when (item) {
                        is DisplayItem.TurnProcess -> "turn_process"
                        is DisplayItem.SingleRow -> "row_${item.row.role}"
                    }
                },
            ) { item ->
                val isLast = item.id == displayItems.lastOrNull()?.id
                Box(if (isLast) Modifier.onSizeChanged { lastSize = it } else Modifier) {
                    when (item) {
                        is DisplayItem.TurnProcess -> NativeTurnProcessCard(item, sendAssistantPrompt)
                        is DisplayItem.SingleRow -> NativeMessage(item.row, sendAssistantPrompt)
                    }
                }
            }
            if (displayItems.isNotEmpty()) {
                item(key = "tail", contentType = "tail_anchor") { Spacer(Modifier.height(1.dp)) }
            }
        }
        if (showJump) {
            Surface(
                Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 14.dp, bottom = 10.dp)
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
                shape = CircleShape,
                color = colors.bgLayer2,
                border = BorderStroke(1.dp, colors.borderL2),
                shadowElevation = 6.dp,
            ) {
                Row(
                    Modifier.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (unreadCount > 0) {
                        Box(Modifier.size(7.dp).background(colors.buttonInfoFill, CircleShape))
                        Text(
                            "$unreadCount 条新消息",
                            color = colors.labelPrimary,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    } else {
                        NativeIcon(NativeGlyph.Latest, tint = colors.labelPrimary)
                        Text(
                            "回到底部",
                            color = colors.labelPrimary,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                        )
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
    var manualExpanded by rememberSaveable(item.idKey) { mutableStateOf<Boolean?>(null) }
    val expanded = manualExpanded ?: item.running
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
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.bgLayer1)
            .border(1.dp, colors.borderHair, RoundedCornerShape(12.dp)),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button) { manualExpanded = !expanded }
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (item.running) {
                CircularProgressIndicator(Modifier.size(13.dp), color = colors.buttonInfoFill, strokeWidth = 1.6.dp)
            } else {
                Box(Modifier.size(6.dp).background(colors.labelTertiary, CircleShape))
            }
            Text(
                summaryLabel,
                Modifier.weight(1f),
                color = colors.labelSecondary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                if (expanded) "收起" else "展开",
                color = colors.labelTertiary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }
        if (expanded) {
            Column(
                Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item.rows.forEach { inner ->
                    NativeMessage(inner, onActionPrompt)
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
            border = BorderStroke(1.dp, colors.borderL2),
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
                    ) { Text("重试", fontSize = 12.sp) }
                }
            }
        }
    }
}

@Composable
private fun NativeMessage(row: NativeRow, onActionPrompt: ((String) -> Unit)? = null) {
    val colors = dsh()
    val preferences = LocalMobilePreferences.current
    val scale = preferences?.messageScale ?: 1f
    val user = row.role == "user"
    val isAgent = row.role == "agent"
    var lightboxIndex by remember(row.id) { mutableIntStateOf(-1) }
    val background = when {
        user -> colors.bubble
        row.role == "error" -> colors.warnTertiary
        isAgent -> colors.bgLayer1
        else -> Color.Transparent
    }
    val bubbleShape = RoundedCornerShape(if (user) 16.dp else 12.dp)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val maxBubbleWidth = if (user) maxWidth * 0.86f else maxWidth
        Column(Modifier.fillMaxWidth(), horizontalAlignment = if (user) Alignment.End else Alignment.Start) {
            if (isAgent) {
                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = colors.buttonInfoFill.copy(alpha = 0.14f),
                    modifier = Modifier.padding(bottom = 4.dp),
                ) {
                    Text(
                        "智能体消息",
                        Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        color = colors.buttonInfoFill,
                        fontSize = 11.sp,
                        lineHeight = 16.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            } else if (row.role !in setOf("user", "assistant")) {
                Text(
                    when (row.role) {
                        "tool" -> "工具"
                        "error" -> "运行失败"
                        else -> "过程"
                    },
                    Modifier.padding(start = 4.dp, bottom = 4.dp),
                    color = colors.labelTertiary,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
            Surface(
                shape = bubbleShape,
                color = background,
                border = if (isAgent) BorderStroke(1.dp, colors.borderL1) else null,
                modifier = Modifier.widthIn(max = maxBubbleWidth),
            ) {
                Column(
                    Modifier.padding(
                        horizontal = when {
                            user -> 14.dp
                            isAgent -> 12.dp
                            else -> 0.dp
                        },
                        vertical = if (user || isAgent) 10.dp else 4.dp,
                    ),
                ) {
                    if (row.role == "assistant" || isAgent) {
                        if (row.running && row.text.isBlank() && row.whaleUi == null) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                CircularProgressIndicator(Modifier.size(13.dp), color = colors.buttonInfoFill, strokeWidth = 1.6.dp)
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
                    } else if (row.whaleUi == null || row.text.isNotBlank()) {
                        SelectionContainer {
                            Text(
                                row.text.ifBlank { if (row.running) "正在思考…" else " " },
                                color = colors.labelPrimary,
                                fontSize = (14 * scale).sp,
                                lineHeight = (22 * scale).sp,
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
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button) { expanded = !expanded }
                                .padding(horizontal = 4.dp),
                            contentAlignment = Alignment.CenterStart,
                        ) {
                            Text(
                                if (expanded) "收起详情" else "查看详情",
                                color = colors.labelSecondary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                            )
                        }
                        if (expanded) {
                            SelectionContainer {
                                Text(row.detail, color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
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
                Row(
                    Modifier
                        .widthIn(min = 48.dp)
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .semantics { contentDescription = if (copied) "已复制" else "复制回复" }
                        .clickable(role = Role.Button) {
                            clipboard.setText(AnnotatedString(row.text))
                            copied = true
                        }
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    NativeIcon(NativeGlyph.Copy, tint = if (copied) colors.success else colors.labelTertiary)
                    Text(
                        if (copied) "已复制" else "复制回复",
                        color = if (copied) colors.success else colors.labelTertiary,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                    )
                }
            }
        }
    }
    if (lightboxIndex >= 0) NativeImageLightbox(row.images, lightboxIndex, { lightboxIndex = -1 })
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
