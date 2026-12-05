package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ActiveTargetKind
import ai.deepseek.harness.mobile.DshViewModel
import ai.deepseek.harness.mobile.remote.flag
import ai.deepseek.harness.mobile.remote.objects
import ai.deepseek.harness.mobile.remote.string
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeRemoteScreen(
    vm: DshViewModel,
    onAttachment: () -> Unit = {},
    onTakePhoto: (() -> Unit)? = null,
    onSelectGallery: (() -> Unit)? = null,
    onSelectFile: (() -> Unit)? = null,
) {
    var selectedSessionId by rememberSaveable(vm.uiOwnerEpoch, vm.chat.sessionId) { mutableStateOf("") }
    var selectedWorkspaceId by rememberSaveable(vm.uiOwnerEpoch, vm.chat.sessionId) { mutableStateOf("") }
    var name by rememberSaveable(vm.uiOwnerEpoch, vm.chat.sessionId) { mutableStateOf("") }
    var confirmation by rememberSaveable(vm.uiOwnerEpoch, vm.chat.sessionId) { mutableStateOf("") }
    val selectedSession = vm.allSessions.find { it.id == selectedSessionId }
    val selectedWorkspace = vm.workspaces.find { it.id == selectedWorkspaceId }
    val chatUiState = rememberSaveableStateHolder()
    val trackedStateKeys = remember { mutableListOf<String>() }
    val taskPage = vm.panel in setOf("browse", "sessions", "git")
    val isCloud = vm.activeTargetKind == ActiveTargetKind.CLOUD
    val targetNoun = if (isCloud) "云端空间" else "电脑"
    val serverScope = vm.selectedServer.ifBlank { "default" }
    val scopeKey = "$serverScope/${vm.uiOwnerEpoch}:${vm.chat.sessionId}"
    val chatStateKey = "chat:$serverScope:${vm.uiOwnerEpoch}:${vm.chat.sessionId}"

    LaunchedEffect(vm.panel) {
        if (vm.panel == "new") vm.ensureAgentPresetsLoaded()
    }

    LaunchedEffect(vm) {
        vm.trimMemoryEvents.collect { level ->
            SharedMarkdownPool.trimMemory(level)
            WhaleUiWebViewPool.trimMemory()
        }
    }

    DisposableEffect(serverScope) {
        onDispose {
            WhaleUiWebViewPool.evictScope("$serverScope/")
        }
    }

    LaunchedEffect(chatStateKey, serverScope, vm.uiOwnerEpoch, vm.allSessions) {
        trackedStateKeys.remove(chatStateKey)
        trackedStateKeys.add(chatStateKey)
        val activePrefix = "chat:$serverScope:${vm.uiOwnerEpoch}:"
        val liveSessionIds = vm.allSessions.mapTo(mutableSetOf()) { it.id }
        val iterator = trackedStateKeys.iterator()
        while (iterator.hasNext()) {
            val key = iterator.next()
            if (key == chatStateKey) continue
            val staleByOwner = !key.startsWith(activePrefix)
            val keySessionId = key.substringAfter(activePrefix, "")
            val staleByDeletion = !staleByOwner && keySessionId.isNotBlank() && keySessionId !in liveSessionIds
            if (staleByOwner || staleByDeletion) {
                iterator.remove()
                chatUiState.removeState(key)
                if (staleByOwner) {
                    val keyServer = key.removePrefix("chat:").substringBefore(':')
                    val keyEpoch = key.substringAfter("chat:$keyServer:").substringBefore(':')
                    val keySess = key.substringAfter("chat:$keyServer:$keyEpoch:")
                    WhaleUiStateMemory.clearForScopePrefix("$keyServer/$keyEpoch:$keySess/")
                    WhaleUiWebViewPool.evictScope("$keyServer/$keyEpoch:$keySess::")
                } else {
                    WhaleUiStateMemory.clearForScopePrefix("$serverScope/${vm.uiOwnerEpoch}:$keySessionId/")
                    WhaleUiWebViewPool.evictScope("$serverScope/${vm.uiOwnerEpoch}:$keySessionId::")
                }
            }
        }
        while (trackedStateKeys.size > 16) {
            val oldest = trackedStateKeys.removeAt(0)
            if (oldest == chatStateKey) {
                trackedStateKeys.add(oldest)
                break
            }
            chatUiState.removeState(oldest)
        }
    }

    val hostBinding = remember(scopeKey) {
        WhaleUiHostBinding(
            scopeKey = scopeKey,
            onNotify = vm::report,
        )
    }
    val subagentCount = remember(vm.allSessions, vm.subagentList, vm.chat.sessionId) {
        (vm.allSessions + vm.subagentList)
            .distinctBy { it.id }
            .count { !it.archived && it.origin == "subagent" && it.parentSessionId == vm.chat.sessionId }
    }

    CompositionLocalProvider(LocalWhaleUiHostBinding provides hostBinding) {
        when {
            vm.panel == "settings" -> NativeSettingsScreen(vm, onClose = { vm.panel = "" })
            vm.panel == "desktop" -> NativeDesktopScreen(vm)
            taskPage -> NativeTaskPage(vm, isCloud = isCloud, onSessionMenu = { selectedSessionId = it.id; name = it.title })
            else -> {
                // Keep the same computer/session registry across transport recovery.
                chatUiState.SaveableStateProvider(chatStateKey) {
                    NativeChatScreen(
                        state = vm.chat,
                        workspaces = vm.workspaces,
                        onAction = vm::onChatAction,
                        onPanel = { target ->
                            when (target) {
                                "new" -> vm.openNewSessionPanel()
                                "diff" -> vm.openDesktop("diff")
                                else -> vm.panel = target
                            }
                        },
                        onWorkspaceMenu = { selectedWorkspaceId = it.id; name = it.title },
                        onSessionMenu = { selectedSessionId = it.id; name = it.title },
                        onAttachment = onAttachment,
                        onRemoveAttachment = vm::removeImage,
                        onLeave = vm::leaveComputer,
                        showConnectionNotice = vm.panel.isBlank() && selectedSession == null && selectedWorkspace == null && confirmation.isBlank(),
                        applySystemBarInsets = true,
                        subagentCount = subagentCount,
                        onTakePhoto = onTakePhoto,
                        onSelectGallery = onSelectGallery,
                        onOpenGit = vm::openGit,
                        onOpenSubagents = vm::openSubagentsPanel,
                        onReturnParent = vm::returnToParentSession,
                        onNewInWorkspace = { wsId -> vm.createSession(wsId, vm.selectedAgentPresetId) },
                        onOpenModelSettings = { vm.settingsSection = "providers"; vm.panel = "settings" },
                        isCloud = isCloud,
                        allSessions = vm.allSessions,
                        onArchiveSessions = vm::archiveSessions,
                        onUnarchiveSession = { row -> vm.sessionAction("workspace.unarchiveSession", row) },
                        mentionFiles = vm.mentionFiles,
                        onRequestMentionFiles = { query -> vm.loadMentionFiles(query) },
                        onSelectFile = onSelectFile,
                        onRemoveFileAttachment = vm::removeFileAttachment,
                        onAnswerQuestion = vm::answerUserQuestion,
                        onStartEditMessage = vm::startEditUserMessage,
                        onCancelEditMessage = vm::cancelEditUserMessage,
                        mentionSessions = vm.mentionSessions,
                    )
                }
            }
        }
    }

    val colors = dsh()
    val remoteAvailable = !vm.panelBusy && !vm.chat.offline && !vm.chat.loading
    val connectionFeedback = when {
        vm.chat.offline -> vm.chat.error.ifBlank { vm.chat.connLabel }.ifBlank { "连接已断开，正在等待重连" }
        vm.chat.loading -> vm.chat.error
        else -> ""
    }
    val syncFailed = !vm.chat.offline && vm.chat.loading && vm.chat.error.isNotBlank()

    when (vm.panel) {
        "new" -> NativeDialog(
            "新会话",
            onDismiss = { vm.panel = "" },
            feedback = connectionFeedback.ifBlank { vm.panelError },
            feedbackHint = "选择工作区，或浏览${targetNoun}上的目录。",
        ) {
            if (syncFailed) NativeChoiceRow("重试同步", glyph = NativeGlyph.Refresh, onClick = vm::onForeground)
            if (vm.agentPresets.isNotEmpty()) {
                NativeSectionHeader("智能体预设")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    val defaultActive = vm.selectedAgentPresetId.isBlank()
                    Box(
                        modifier = Modifier
                            .widthIn(min = 48.dp)
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(15.dp))
                            .clickable(role = Role.Button) { vm.selectedAgentPresetId = "" },
                        contentAlignment = Alignment.Center,
                    ) {
                        Surface(
                            shape = RoundedCornerShape(15.dp),
                            color = if (defaultActive) colors.buttonInfoFill.copy(alpha = 0.14f) else colors.cardFill,
                            border = BorderStroke(0.75.dp, if (defaultActive) colors.buttonInfoFill else colors.borderL2),
                        ) {
                            Text(
                                "默认",
                                Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                                color = if (defaultActive) colors.buttonInfoFill else colors.labelPrimary,
                                fontSize = 12.sp,
                                lineHeight = 16.sp,
                                fontWeight = if (defaultActive) FontWeight.Medium else FontWeight.Normal,
                            )
                        }
                    }
                    vm.agentPresets.forEach { preset ->
                        val active = vm.selectedAgentPresetId == preset.id
                        Box(
                            modifier = Modifier
                                .widthIn(min = 48.dp)
                                .heightIn(min = 44.dp)
                                .clip(RoundedCornerShape(15.dp))
                                .clickable(role = Role.Button) { vm.selectedAgentPresetId = preset.id },
                            contentAlignment = Alignment.Center,
                        ) {
                            Surface(
                                shape = RoundedCornerShape(15.dp),
                                color = if (active) colors.buttonInfoFill.copy(alpha = 0.14f) else colors.cardFill,
                                border = BorderStroke(0.75.dp, if (active) colors.buttonInfoFill else colors.borderL2),
                            ) {
                                Text(
                                    preset.name,
                                    Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                                    color = if (active) colors.buttonInfoFill else colors.labelPrimary,
                                    fontSize = 12.sp,
                                    lineHeight = 16.sp,
                                    fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                )
                            }
                        }
                    }
                }
            }
            NativeSectionHeader("选择工作区")
            NativeGroupCard {
                NativeChoiceRow(
                    if (vm.panelBusy) "正在创建会话…" else "无工作目录",
                    enabled = remoteAvailable,
                    glyph = NativeGlyph.NewChat,
                    showChevron = true,
                    onClick = { vm.createSession(agentPreset = vm.selectedAgentPresetId) },
                )
                vm.workspaces.forEach { workspace ->
                    NativeGroupDivider(startIndent = 44.dp)
                    NativeChoiceRow(
                        workspace.title.ifBlank { workspace.path },
                        detail = workspace.path,
                        enabled = remoteAvailable,
                        glyph = NativeGlyph.Folder,
                        showChevron = true,
                        onClick = { vm.createSession(workspace.id, vm.selectedAgentPresetId) },
                    )
                }
                NativeGroupDivider(startIndent = 44.dp)
                NativeChoiceRow(
                    if (vm.panelBusy) "正在读取目录…" else "浏览${targetNoun}目录…",
                    enabled = remoteAvailable,
                    glyph = NativeGlyph.FolderPlus,
                    showChevron = true,
                    onClick = { vm.browse() },
                )
            }
        }
        "work" -> WisleBottomSheet(
            title = vm.chat.title.ifBlank { "会话与工作区" },
            subtitle = listOfNotNull(
                vm.chat.hostName.takeIf { it.isNotBlank() },
                vm.chat.gitBranchSummary.takeIf { it.isNotBlank() },
                vm.chat.usage?.let { "本会话 ${it.input + it.output} tokens" },
            ).joinToString(" · ").ifBlank { "管理当前会话与工作区代码" },
            onDismiss = { vm.panel = "" },
        ) {
            val hasRepoCwd = vm.currentSession()?.cwd?.isNotBlank() == true
            if (connectionFeedback.isNotBlank() || vm.panelError.isNotBlank()) {
                Text(
                    connectionFeedback.ifBlank { vm.panelError },
                    color = colors.error,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
            NativeSectionHeader("当前会话")
            NativeGroupCard {
                NativeChoiceRow(
                    "新会话",
                    glyph = NativeGlyph.NewChat,
                    iconBadge = true,
                    enabled = !vm.chat.offline,
                    showChevron = true,
                    onClick = { vm.openNewSessionPanel() },
                )
                NativeGroupDivider(startIndent = 52.dp)
                NativeChoiceRow(
                    "会话管理与内容搜索",
                    glyph = NativeGlyph.Search,
                    iconBadge = true,
                    enabled = !vm.chat.offline,
                    showChevron = true,
                    onClick = { vm.panel = "sessions" },
                )
                if (!vm.chat.isSubagentView && vm.chat.sessionId.isNotBlank()) {
                    NativeGroupDivider(startIndent = 52.dp)
                    NativeChoiceRow(
                        "查看子智能体会话",
                        glyph = NativeGlyph.Subagent,
                        iconBadge = true,
                        enabled = !vm.chat.offline && !vm.chat.loading,
                        showChevron = true,
                        onClick = { vm.openSubagentsPanel(vm.chat.sessionId) },
                    )
                }
                if (vm.chat.usage != null) {
                    NativeGroupDivider(startIndent = 52.dp)
                    NativeChoiceRow(
                        "当前会话用量与缓存统计",
                        glyph = NativeGlyph.Chart,
                        iconBadge = true,
                        showChevron = true,
                        onClick = { vm.settingsSection = "usage"; vm.panel = "settings" },
                    )
                }
            }
            NativeSectionHeader("代码与工作区")
            NativeGroupCard {
                NativeChoiceRow(
                    if (vm.panelBusy) "正在读取 Git…" else "Git · 分支 / Commit / Push / PR",
                    glyph = NativeGlyph.GitBranch,
                    iconBadge = true,
                    enabled = remoteAvailable && hasRepoCwd,
                    showChevron = true,
                    onClick = { vm.openGit() },
                )
                NativeGroupDivider(startIndent = 52.dp)
                NativeChoiceRow(
                    "浏览与搜索文件",
                    glyph = NativeGlyph.File,
                    iconBadge = true,
                    enabled = remoteAvailable && hasRepoCwd,
                    showChevron = true,
                    onClick = { vm.openDesktop("files") },
                )
                NativeGroupDivider(startIndent = 52.dp)
                NativeChoiceRow(
                    "更改 / Diff 分块暂存",
                    glyph = NativeGlyph.Diff,
                    iconBadge = true,
                    enabled = remoteAvailable && hasRepoCwd,
                    showChevron = true,
                    onClick = { vm.openDesktop("diff") },
                )
                NativeGroupDivider(startIndent = 52.dp)
                NativeChoiceRow(
                    if (vm.chat.offline) "重新连接${targetNoun}" else "重新同步目录与会话",
                    glyph = NativeGlyph.Refresh,
                    iconBadge = true,
                    onClick = vm::onForeground,
                )
            }
            if (vm.workspaces.isNotEmpty()) {
                NativeSectionHeader("已登记工作区")
                NativeGroupCard {
                    vm.workspaces.forEachIndexed { index, workspace ->
                        if (index > 0) NativeGroupDivider(startIndent = 52.dp)
                        NativeChoiceRow(
                            workspace.title.ifBlank { workspace.path },
                            detail = workspace.path,
                            glyph = NativeGlyph.Folder,
                            iconBadge = true,
                            showChevron = true,
                            onClick = { vm.panel = ""; selectedWorkspaceId = workspace.id; name = workspace.title },
                        )
                    }
                }
            }
        }
        "subagents" -> NativeDialog(
            "子智能体会话",
            onDismiss = { vm.panel = "" },
            feedback = connectionFeedback.ifBlank { vm.panelError },
            feedbackHint = "点击子智能体进入只读时间线，顶部可一键返回父会话。",
        ) {
            NativeGroupCard {
                NativeChoiceRow("刷新子智能体列表", glyph = NativeGlyph.Refresh, enabled = !vm.chat.offline && !vm.chat.loading, onClick = { vm.openSubagentsPanel(vm.chat.sessionId) })
            }
            if (vm.subagentList.isEmpty()) {
                Text("当前会话没有子智能体记录", Modifier.padding(12.dp), color = colors.labelSecondary, fontSize = 13.sp, lineHeight = 20.sp)
            } else {
                NativeGroupCard {
                    vm.subagentList.forEachIndexed { idx, child ->
                        if (idx > 0) NativeGroupDivider(startIndent = 30.dp)
                        val modeText = when (child.subagentMode) {
                            "continuable" -> "可继续"
                            "one-shot" -> "一次性"
                            else -> if (child.archived) "诊断记录" else "只读"
                        }
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(enabled = !child.archived && !vm.chat.offline, role = Role.Button) {
                                    vm.panel = ""
                                    vm.openSession(child.id)
                                }
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Box(
                                Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(if (child.running) colors.buttonInfoFill else colors.labelTertiary),
                            )
                            Column(Modifier.weight(1f)) {
                                Text(
                                    child.title,
                                    color = colors.labelPrimary,
                                    fontSize = 14.sp,
                                    lineHeight = 20.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    if (child.running) "运行中 · $modeText" else modeText,
                                    color = colors.labelTertiary,
                                    fontSize = 12.sp,
                                    lineHeight = 16.sp,
                                )
                            }
                            if (!child.archived) {
                                NativeIcon(NativeGlyph.ChevronRight, tint = colors.labelCaption, size = 14.dp)
                            }
                        }
                    }
                }
            }
        }
    }

    selectedSession?.let { row ->
        NativeDialog(
            "管理会话",
            onDismiss = { selectedSessionId = "" },
            feedback = connectionFeedback.ifBlank { vm.panelError },
            feedbackHint = "可重命名、分支、调整顺序或归档当前会话。",
        ) {
            NativeField(name, { name = it }, "会话名称", enabled = !vm.panelBusy)
            NativeGroupCard {
                NativeChoiceRow("重命名", glyph = NativeGlyph.Check, enabled = remoteAvailable && name.isNotBlank(), onClick = { vm.sessionAction("session.rename", row, name.trim()); selectedSessionId = "" })
                if (!row.archived && row.origin != "subagent") {
                    NativeGroupDivider(startIndent = 44.dp)
                    NativeChoiceRow(
                        if (row.pinned) "取消置顶" else "置顶会话",
                        glyph = NativeGlyph.Pin,
                        enabled = remoteAvailable,
                        onClick = { vm.pinSession(row, !row.pinned); selectedSessionId = "" },
                    )
                }
                NativeGroupDivider(startIndent = 44.dp)
                NativeChoiceRow("Fork", glyph = NativeGlyph.GitBranch, enabled = remoteAvailable, onClick = { vm.sessionAction("session.fork", row); selectedSessionId = ""; vm.panel = "" })
                if (!row.archived && row.workspaceId.isNotBlank()) {
                    NativeGroupDivider(startIndent = 44.dp)
                    NativeChoiceRow("上移", glyph = NativeGlyph.Send, enabled = remoteAvailable, onClick = { vm.moveSession(row, -1); selectedSessionId = "" })
                    NativeGroupDivider(startIndent = 44.dp)
                    NativeChoiceRow("下移", glyph = NativeGlyph.Latest, enabled = remoteAvailable, onClick = { vm.moveSession(row, 1); selectedSessionId = "" })
                }
                NativeGroupDivider(startIndent = 44.dp)
                NativeChoiceRow(
                    if (row.archived) "取消归档" else "归档",
                    glyph = NativeGlyph.Archive,
                    enabled = remoteAvailable,
                    onClick = {
                        vm.sessionAction(if (row.archived) "workspace.unarchiveSession" else "workspace.archiveSession", row); selectedSessionId = ""
                    },
                )
                if (row.archived) {
                    NativeGroupDivider(startIndent = 44.dp)
                    NativeChoiceRow("永久删除", glyph = NativeGlyph.Close, enabled = remoteAvailable, danger = true, onClick = { confirmation = "delete:${row.id}" })
                }
            }
        }
    }
    selectedWorkspace?.let { workspace ->
        NativeDialog(
            "管理工作区",
            onDismiss = { selectedWorkspaceId = "" },
            feedback = connectionFeedback.ifBlank { vm.panelError },
            feedbackHint = "可在此工作区新建会话、重命名或从列表移除。",
        ) {
            Text(workspace.path, Modifier.padding(horizontal = 4.dp, vertical = 2.dp), color = colors.labelTertiary, fontSize = 12.sp, lineHeight = 18.sp)
            NativeField(name, { name = it }, "工作区名称", enabled = !vm.panelBusy)
            NativeGroupCard {
                NativeChoiceRow("在此目录新建会话", glyph = NativeGlyph.NewChat, enabled = remoteAvailable, onClick = { vm.createSession(workspace.id); selectedWorkspaceId = "" })
                NativeGroupDivider(startIndent = 44.dp)
                NativeChoiceRow("重命名", glyph = NativeGlyph.Check, enabled = name.isNotBlank() && remoteAvailable, onClick = { vm.workspaceAction("workspace.rename", workspace, name.trim()); selectedWorkspaceId = "" })
                NativeGroupDivider(startIndent = 44.dp)
                NativeChoiceRow("上移工作区", glyph = NativeGlyph.ArrowUp, enabled = remoteAvailable, onClick = { vm.moveWorkspace(workspace, -1); selectedWorkspaceId = "" })
                NativeGroupDivider(startIndent = 44.dp)
                NativeChoiceRow("下移工作区", glyph = NativeGlyph.ArrowDown, enabled = remoteAvailable, onClick = { vm.moveWorkspace(workspace, 1); selectedWorkspaceId = "" })
                NativeGroupDivider(startIndent = 44.dp)
                NativeChoiceRow("从列表移除工作区", glyph = NativeGlyph.Close, enabled = remoteAvailable, danger = true, onClick = { confirmation = "workspace:${workspace.id}" })
            }
        }
    }
    if (confirmation.isNotBlank()) {
        NativeDialog("确认移除？", onDismiss = { confirmation = "" }, feedback = connectionFeedback.ifBlank { vm.panelError }, actions = {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = { confirmation = "" }) { Text("取消") }
                TextButton(
                    enabled = if (confirmation.startsWith("delete:") || confirmation.startsWith("workspace:")) remoteAvailable else !vm.panelBusy,
                    onClick = {
                        when {
                            confirmation.startsWith("delete:") -> vm.allSessions.find { it.id == confirmation.removePrefix("delete:") }?.let { vm.sessionAction("session.delete", it) }
                            confirmation.startsWith("workspace:") -> vm.workspaces.find { it.id == confirmation.removePrefix("workspace:") }?.let { vm.workspaceAction("workspace.delete", it) }
                            else -> vm.forgetComputer(confirmation)
                        }
                        confirmation = ""; selectedSessionId = ""; selectedWorkspaceId = ""
                    },
                ) { Text("确认移除", color = colors.error) }
            }
        }) {
            Text(
                when {
                    confirmation.startsWith("delete:") -> "永久删除${targetNoun}上的归档会话，此操作不可恢复。"
                    confirmation.startsWith("workspace:") -> "移除工作区登记，目录与文件会保留。"
                    else -> "移除本机保存的配对凭据。重新连接需要扫码，草稿会保留。"
                },
                Modifier.padding(12.dp),
                color = colors.labelPrimary,
                fontSize = 14.sp,
                lineHeight = 22.sp,
            )
        }
    }
}

@Composable
private fun NativeTaskPage(vm: DshViewModel, isCloud: Boolean, onSessionMenu: (NativeSession) -> Unit) {
    val colors = dsh()
    val targetNoun = if (isCloud) "云端空间" else "电脑"
    val keyboard = LocalSoftwareKeyboardController.current
    val density = LocalDensity.current
    val imeInsets = WindowInsets.ime
    val ime by remember(imeInsets, density) { derivedStateOf { imeInsets.getBottom(density) > 0 } }
    fun goBack() { vm.panel = if (vm.panel == "browse") "new" else "" }
    BackHandler { if (ime) keyboard?.hide() else goBack() }
    var query by rememberSaveable(vm.uiOwnerEpoch, vm.panel) { mutableStateOf("") }
    var searched by rememberSaveable(vm.uiOwnerEpoch, vm.panel) { mutableStateOf(false) }
    val browsePath = vm.panelData.string("path")
    LaunchedEffect(vm.uiOwnerEpoch, browsePath) {
        vm.newDirectoryName = ""
    }
    val remoteAvailable = !vm.panelBusy && !vm.chat.offline && !vm.chat.loading
    Box(Modifier.fillMaxSize().background(colors.bgBase)) {
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.union(WindowInsets.ime))) {
            Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                NativeIconButton(NativeGlyph.Back, "返回聊天", ::goBack, tint = colors.labelSecondary)
                Text(
                    when (vm.panel) {
                        "browse" -> "选择${targetNoun}上的目录"
                        "git" -> "Git"
                        else -> "会话管理与搜索"
                    },
                    Modifier.weight(1f).padding(vertical = 4.dp),
                    color = colors.labelPrimary,
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (vm.panelBusy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = colors.labelSecondary)
            }
            Box(Modifier.fillMaxWidth().height(0.5.dp).background(colors.borderHair))
        if (vm.chat.offline) {
            Text(
                vm.chat.error.ifBlank { vm.chat.connLabel }.ifBlank { "连接已断开，正在等待重连" } + "\n内容已保留，连接恢复后可继续操作。",
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                color = colors.labelSecondary,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        } else if (vm.chat.loading) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                Text(vm.chat.error.ifBlank { "正在同步会话，请稍候…" }, color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp)
                if (vm.chat.error.isNotBlank()) TextButton(onClick = vm::onForeground) { Text("重试同步") }
            }
        }
        Box(Modifier.weight(1f).fillMaxWidth().clipToBounds()) {
            if (vm.panel == "git") {
                NativeGitScreen(
                    vm = vm,
                    onOpenFileDiff = { path -> vm.openDesktop("diff", path) },
                )
            } else {
                LazyColumn(
                    Modifier.fillMaxSize().clipToBounds(),
                    contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    when (vm.panel) {
                        "browse" -> {
                            item { SelectionContainer { Text(vm.panelData.string("path"), color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp) } }
                            val crumbs = vm.panelData.objects("crumbs")
                            item { NativeChoiceRow("上一级", enabled = remoteAvailable && crumbs.size > 1, glyph = NativeGlyph.Back, onClick = { vm.browse(crumbs[crumbs.size - 2].string("path")) }) }
                            item { NativeField(vm.newDirectoryName, { vm.newDirectoryName = it }, "新文件夹名称", enabled = !vm.panelBusy) }
                            item {
                                WorkButton("创建文件夹", vm.newDirectoryName.isNotBlank() && remoteAvailable) {
                                    vm.createDirectory(vm.newDirectoryName.trim())
                                }
                            }
                            if (vm.panelData["truncated"].flag()) item { Text("此目录内容较多，${targetNoun}端返回的列表已截断。", color = colors.labelSecondary, fontSize = 12.sp, lineHeight = 18.sp) }
                            items(vm.panelData.objects("entries"), key = { it.string("path") }) { entry ->
                                NativeChoiceRow(entry.string("name"), enabled = remoteAvailable, glyph = NativeGlyph.Folder, onClick = { vm.browse(entry.string("path")) })
                            }
                        }
                        "sessions" -> {
                            item { NativeField(query, { query = it; searched = false }, "搜索标题或消息内容", leadingGlyph = NativeGlyph.Search) }
                            item { WorkButton(if (vm.panelBusy) "正在搜索…" else "搜索内容", query.isNotBlank() && remoteAvailable) { searched = true; vm.findSessions(query) } }
                            if (searched) {
                                val results = vm.panelData.objects("items")
                                if (remoteAvailable && results.isEmpty()) item { Text("没有匹配的消息内容", color = colors.labelSecondary, fontSize = 14.sp, lineHeight = 22.sp) }
                                items(results) { result ->
                                    NativeChoiceRow(
                                        result.string("title").ifBlank { result.string("snippet") },
                                        detail = result.string("snippet"),
                                        enabled = remoteAvailable,
                                        onClick = { vm.panel = ""; vm.openSession(result.string("sessionId")) },
                                    )
                                }
                            }
                            val rows = vm.allSessions.filter { it.origin != "subagent" && (query.isBlank() || it.title.contains(query, true)) }
                            if (rows.isEmpty() && !searched && !vm.chat.offline && !vm.chat.loading) item { Text("没有匹配的会话", color = colors.labelSecondary, fontSize = 14.sp, lineHeight = 22.sp) }
                            items(rows, key = { it.id }) { row ->
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.weight(1f)) {
                                        NativeChoiceRow(
                                            (if (row.archived) "已归档 · " else "") + row.title,
                                            detail = row.workspace,
                                            enabled = remoteAvailable,
                                            onClick = { vm.panel = ""; vm.openSession(row.id) },
                                        )
                                    }
                                    NativeIconButton(NativeGlyph.More, "管理会话${row.title}", { onSessionMenu(row) })
                                }
                            }
                        }
                    }
                }
            }
        }
        if (vm.panel == "browse") {
            Box(Modifier.fillMaxWidth().background(colors.bgLayer1).padding(horizontal = 16.dp, vertical = 8.dp)) {
                NativePill(
                    if (vm.panelBusy) "正在创建会话…" else "使用当前目录创建会话",
                    { vm.registerDirectory(vm.selectedAgentPresetId) },
                    primary = true,
                    enabled = vm.panelData.string("path").isNotBlank() && remoteAvailable,
                )
            }
        }
        }
    }
}

@Composable
private fun WorkButton(label: String, enabled: Boolean = true, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(1.dp, dsh().borderL2),
    ) { Text(label, fontSize = 14.sp, lineHeight = 22.sp) }
}
