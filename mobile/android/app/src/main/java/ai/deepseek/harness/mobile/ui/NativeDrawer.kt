package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun NativeDrawer(
    state: NativeChatState,
    workspaces: List<NativeWorkspace>,
    onClose: () -> Unit,
    onNew: () -> Unit,
    onNewInWorkspace: (String) -> Unit,
    onSearch: () -> Unit,
    onWork: () -> Unit,
    onOpenSubagents: (String) -> Unit,
    onSettings: () -> Unit,
    onOpen: (NativeSession) -> Unit,
    onSessionMenu: (NativeSession) -> Unit,
    onWorkspaceMenu: (NativeWorkspace) -> Unit,
    isCloud: Boolean = false,
) {
    val colors = dsh()
    var collapsed by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val groups = remember(workspaces, state.sessions) { nativeSessionGroups(workspaces, state.sessions) }
    val subagentsByParent = remember(state.sessions) {
        state.sessions
            .filter { it.origin == "subagent" && it.parentSessionId.isNotBlank() }
            .groupBy { it.parentSessionId }
    }
    Column(Modifier.fillMaxSize().drawSidebarEdge(colors.borderHair)) {
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, top = 12.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WhaleWordmark(Modifier.weight(1f))
            NativeIconButton(NativeGlyph.Panel, "收起侧栏", onClose)
        }
        val newEnabled = !state.offline && !state.loading
        Box(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp)
                .heightIn(min = 48.dp)
                .alpha(if (newEnabled) 1f else 0.5f)
                .clip(RoundedCornerShape(12.dp))
                .background(colors.buttonPrimaryFill)
                .clickable(enabled = newEnabled, role = Role.Button, onClick = onNew)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                NativeIcon(NativeGlyph.Plus, tint = colors.labelPrimaryForeground)
                Text(
                    "新会话",
                    color = colors.labelPrimaryForeground,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.weight(1f)) { NativeChoiceRow("搜索会话", onSearch, glyph = NativeGlyph.Search) }
            NativeIconButton(NativeGlyph.Folder, "添加工作区与管理", onWork)
        }
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
        ) {
            groups.forEach { group ->
                val topLevel = group.sessions.filter { it.origin != "subagent" }
                item(key = "group:${group.id}", contentType = "group_header") {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            Modifier
                                .weight(1f)
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button) {
                                    collapsed = if (group.id in collapsed) collapsed - group.id else collapsed + group.id
                                }
                                .padding(horizontal = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            NativeIcon(
                                if (group.id in collapsed) NativeGlyph.Folder else NativeGlyph.Down,
                                tint = colors.labelTertiary,
                            )
                            Text(
                                group.title,
                                Modifier.weight(1f, fill = false),
                                color = colors.labelSecondary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                "${topLevel.size}",
                                color = colors.labelTertiary,
                                fontSize = 11.sp,
                                lineHeight = 16.sp,
                            )
                        }
                        group.workspace?.let { ws ->
                            NativeIconButton(
                                NativeGlyph.Plus,
                                "在${group.title}新建会话",
                                { onNewInWorkspace(ws.id) },
                                enabled = newEnabled,
                            )
                            NativeIconButton(NativeGlyph.More, "管理${group.title}", { onWorkspaceMenu(ws) })
                        }
                    }
                }
                if (group.id !in collapsed) {
                    if (topLevel.isEmpty()) {
                        item(key = "empty:${group.id}", contentType = "group_empty") {
                            Text(
                                "还没有会话",
                                Modifier.padding(start = 36.dp, bottom = 10.dp),
                                color = colors.labelTertiary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                            )
                        }
                    }
                    items(topLevel, key = { "session:${it.id}" }, contentType = { "session_row" }) { row ->
                        val active = row.id == state.sessionId
                        val subagentCount = subagentsByParent[row.id].orEmpty().size
                        val awaitingApproval = state.approval?.let { it.sessionId.ifBlank { state.sessionId } == row.id } == true
                        val isRunning = if (active) state.running else row.running
                        val rowStatus = when {
                            awaitingApproval -> "等待审批"
                            isRunning -> "正在进行"
                            else -> "空闲"
                        }
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .padding(bottom = 2.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (active) colors.navActive else Color.Transparent),
                        ) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                if (active) {
                                    Box(
                                        Modifier
                                            .padding(start = 4.dp)
                                            .width(3.dp)
                                            .height(22.dp)
                                            .clip(RoundedCornerShape(2.dp))
                                            .background(colors.buttonInfoFill),
                                    )
                                }
                                Row(
                                    Modifier
                                        .weight(1f)
                                        .heightIn(min = 48.dp)
                                        .semantics(mergeDescendants = true) { stateDescription = rowStatus }
                                        .clickable(enabled = !state.offline && !state.loading, role = Role.Button) { onOpen(row) }
                                        .padding(start = if (active) 10.dp else 14.dp, end = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Box(Modifier.size(16.dp), contentAlignment = Alignment.Center) {
                                        when {
                                            awaitingApproval -> Box(Modifier.size(7.dp).background(colors.warn, CircleShape))
                                            isRunning -> CircularProgressIndicator(
                                                Modifier.size(14.dp),
                                                color = colors.buttonInfoFill,
                                                strokeWidth = 1.5.dp,
                                            )
                                        }
                                    }
                                    Text(
                                        row.title,
                                        Modifier.weight(1f),
                                        color = colors.labelPrimary,
                                        fontSize = 14.sp,
                                        lineHeight = 20.sp,
                                        fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                NativeIconButton(NativeGlyph.More, "管理会话${row.title}", { onSessionMenu(row) })
                            }
                            if (subagentCount > 0) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 48.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .semantics { contentDescription = "查看${row.title}的 $subagentCount 个子智能体" }
                                        .clickable(role = Role.Button) { onOpenSubagents(row.id) }
                                        .padding(start = 38.dp, end = 12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Surface(
                                        shape = RoundedCornerShape(10.dp),
                                        color = colors.bgLayer2,
                                    ) {
                                        Text(
                                            "$subagentCount 个子智能体",
                                            Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                            color = colors.labelSecondary,
                                            fontSize = 11.sp,
                                            lineHeight = 16.sp,
                                            maxLines = 1,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if (groups.isEmpty()) {
                item(key = "empty_all", contentType = "drawer_empty") {
                    Text(
                        if (state.connected) "还没有会话，开始一次新对话" else if (isCloud) "正在同步云端空间上的会话…" else "正在同步电脑上的会话…",
                        Modifier.padding(12.dp),
                        color = colors.labelSecondary,
                        fontSize = 14.sp,
                        lineHeight = 22.sp,
                    )
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.borderHair))
        Row(
            Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(role = Role.Button, onClick = onSettings)
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                NativeIcon(NativeGlyph.Settings, tint = colors.labelSecondary)
                Column(Modifier.weight(1f)) {
                    Text(
                        "设置",
                        color = colors.labelPrimary,
                        fontSize = 14.sp,
                        lineHeight = 22.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        state.hostName.ifBlank { if (isCloud) "云端空间" else "我的电脑" } + " · " + when {
                            state.offline -> "连接已断开"
                            state.loading -> "正在同步"
                            state.transportLabel.isNotBlank() -> "已连接 · ${state.transportLabel}"
                            else -> "已连接"
                        },
                        color = colors.labelTertiary,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

private fun Modifier.drawSidebarEdge(color: Color): Modifier = this.then(Modifier.drawBehind {
    val halfStroke = 0.5.dp.toPx()
    val x = if (layoutDirection == LayoutDirection.Rtl) halfStroke else size.width - halfStroke
    drawLine(color, Offset(x, 0f), Offset(x, size.height), 1.dp.toPx())
})

@Composable
internal fun NativePill(label: String, onClick: () -> Unit, primary: Boolean = false, glyph: NativeGlyph? = null, enabled: Boolean = true) {
    val colors = dsh()
    Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled = enabled, role = Role.Button, onClick = onClick), contentAlignment = Alignment.Center) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 38.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(if (primary) colors.buttonPrimaryFill else colors.navHover)
                .padding(horizontal = 14.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val ink = if (!enabled) colors.labelCaption else if (primary) colors.labelPrimaryForeground else colors.labelPrimary
            if (glyph != null) NativeIcon(glyph, tint = ink)
            Text(label, Modifier.weight(1f), color = ink, fontSize = 14.sp, lineHeight = 22.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
