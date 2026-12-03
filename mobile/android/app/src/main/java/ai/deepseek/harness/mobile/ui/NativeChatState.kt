package ai.deepseek.harness.mobile.ui

import androidx.compose.runtime.Immutable

@Immutable
internal data class NativeSession(
    val id: String,
    val title: String,
    val workspace: String,
    val running: Boolean,
    val readOnly: Boolean,
    val cwd: String = "",
    val workspaceId: String = "",
    val archived: Boolean = false,
    val origin: String = "",
    val parentSessionId: String = "",
    val presentationOwner: String = "",
    val subagentMode: String = "",
)

@Immutable
internal data class NativeAgentPreset(
    val id: String,
    val name: String,
    val description: String = "",
)

@Immutable
internal data class NativeRow(
    val id: String,
    val role: String,
    val text: String,
    val running: Boolean,
    val images: List<NativeImage> = emptyList(),
    val detail: String = "",
    val whaleUi: NativeWhaleUiPayload? = null,
) {
    val kind: String get() = if (role == "reasoning") "thinking" else role
    val streaming: Boolean get() = running
    val status: String get() = if (running) "运行中" else "已完成"
    val output: String get() = detail
}

internal typealias NativeChatRow = NativeRow

@Immutable
internal data class NativeImage(
    val mediaType: String,
    val data: String,
    val attachmentId: String = "",
    val error: String = "",
    val attachmentJson: String = "",
)

@Immutable
internal data class NativeWorkspace(
    val id: String,
    val title: String,
    val path: String,
)

@Immutable
internal data class NativeSessionGroup(
    val id: String,
    val title: String,
    val workspace: NativeWorkspace?,
    val sessions: List<NativeSession>,
)

/** Preserve catalog order and every non-archived session, including legacy ungrouped and managed rows. */
internal fun nativeSessionGroups(workspaces: List<NativeWorkspace>, sessions: List<NativeSession>): List<NativeSessionGroup> {
    val active = sessions.filterNot { it.archived }
    val byId = active.associateBy { it.id }
    fun root(row: NativeSession): NativeSession {
        var current = row
        val visited = mutableSetOf<String>()
        while (current.origin == "subagent" && current.parentSessionId.isNotBlank() && visited.add(current.id)) {
            current = byId[current.parentSessionId] ?: break
        }
        return current
    }
    val visible = active.map { row ->
        if (row.origin != "subagent") row
        else root(row).let { parent -> row.copy(workspaceId = parent.workspaceId, workspace = parent.workspace, cwd = parent.cwd) }
    }
    val knownIds = workspaces.map { it.id }.toSet()
    val groups = workspaces.mapNotNull { workspace ->
        val rows = visible.filter { it.workspaceId == workspace.id }
        if (rows.none { it.origin != "subagent" }) return@mapNotNull null
        NativeSessionGroup(
            "workspace:${workspace.id}",
            workspace.title.ifBlank {
                workspace.path.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\').ifBlank { workspace.path }
            },
            workspace,
            rows,
        )
    }
    val remaining = visible.filter { it.workspaceId !in knownIds }
    return groups + remaining.groupBy { row ->
        row.workspaceId.ifBlank {
            when {
                row.presentationOwner.startsWith("dsh-whale:") -> "managed:dsh-whale"
                row.presentationOwner.startsWith("dsh-bots:") -> "managed:dsh-bots"
                else -> row.cwd
            }
        }
    }.mapNotNull { (key, rows) ->
        if (rows.none { it.origin != "subagent" }) return@mapNotNull null
        val first = rows.first()
        NativeSessionGroup(
            "other:$key",
            first.workspace.ifBlank {
                first.cwd.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\').ifBlank { "无工作目录" }
            },
            null,
            rows,
        )
    }
}

@Immutable
internal data class NativeApprovalAction(val id: String, val label: String)

@Immutable
internal data class NativeModelEffort(val id: String, val label: String)

@Immutable
internal data class NativeModelOption(
    val provider: String,
    val id: String,
    val label: String,
    val efforts: List<NativeModelEffort>,
    val supportsImages: Boolean? = null,
    val providerLabel: String = "",
    val description: String = "",
    val contextWindow: Long? = null,
    val maxTokens: Long? = null,
    val configured: Boolean = true,
    val defaultEffort: String = "",
)

@Immutable
internal data class NativePermissionOption(
    val id: String,
    val label: String,
    val description: String = "",
)

@Immutable
internal data class NativeSlashCommand(val name: String, val description: String, val hint: String)

@Immutable
internal data class NativeApproval(
    val id: String,
    val title: String,
    val command: String,
    val error: String,
    val actions: List<NativeApprovalAction>,
    val rpcId: String = "",
    val sessionId: String = "",
)

/** Kotlin-owned UI state. Device secrets live only in the encrypted credential store. */
@Immutable
internal data class NativeChatState(
    val seq: Long = 0,
    val epoch: String = "",
    val route: String = "connect",
    val connected: Boolean = false,
    val hostName: String = "",
    val connLabel: String = "",
    val transportLabel: String = "",
    val sessions: List<NativeSession> = emptyList(),
    val sessionId: String = "",
    val title: String = "新会话",
    val rows: List<NativeRow> = emptyList(),
    val queue: List<NativeQueuedMessage> = emptyList(),
    val usage: NativeSessionUsage? = null,
    val loading: Boolean = false,
    val error: String = "",
    val hasOlder: Boolean = false,
    val olderLoading: Boolean = false,
    val running: Boolean = false,
    val readOnly: String = "",
    val approval: NativeApproval? = null,
    val model: String = "",
    val modelOptions: List<NativeModelOption> = emptyList(),
    val slashCommands: List<NativeSlashCommand> = emptyList(),
    val modelCurrentProvider: String = "",
    val modelCurrentId: String = "",
    val modelCurrentEffort: String = "",
    val permission: String = "",
    val permissionCurrent: String = "",
    val permissionOptions: List<NativePermissionOption> = emptyList(),
    val planOn: Boolean = false,
    val offline: Boolean = false,
    val banner: String = "",
    val draft: String = "",
    val attachments: List<NativeImage> = emptyList(),
    val busy: Boolean = false,
    val isSubagentView: Boolean = false,
    val parentSessionId: String = "",
    val gitBranchSummary: String = "",
    val gitChangeCount: Int = 0,
)
