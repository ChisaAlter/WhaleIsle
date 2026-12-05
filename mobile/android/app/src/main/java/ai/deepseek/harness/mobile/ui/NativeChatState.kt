package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.remote.*
import androidx.compose.runtime.Immutable
import java.time.Instant
import java.time.OffsetDateTime
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull

internal fun sessionPresentationOwner(row: JsonObject): String {
    val projectionValues = row["projections"].objectValue()["values"].objectValue()
    return projectionValues["presentation"].objectValue().string("owner")
        .ifBlank { projectionValues["sessionListMetadata"].objectValue()["presentation"].objectValue().string("owner") }
        .ifBlank { row["presentation"].objectValue().string("owner") }
        .ifBlank { row.string("presentationOwner") }
        .ifBlank { row.string("owner") }
        .trim()
}

internal fun sessionPresentationWorkingDirectory(row: JsonObject): String {
    val projectionValues = row["projections"].objectValue()["values"].objectValue()
    return projectionValues["presentation"].objectValue().string("workingDirectory")
        .ifBlank { projectionValues["sessionListMetadata"].objectValue()["presentation"].objectValue().string("workingDirectory") }
        .ifBlank { row["presentation"].objectValue().string("workingDirectory") }
        .ifBlank { row.string("cwd") }
        .trim()
}

internal fun hasPluginPresentation(row: JsonObject): Boolean {
    if (sessionPresentationOwner(row).isNotBlank()) return true
    val projectionValues = row["projections"].objectValue()["values"].objectValue()
    return projectionValues["presentation"].objectValue().isNotEmpty() ||
        projectionValues["sessionListMetadata"].objectValue()["presentation"].objectValue().isNotEmpty() ||
        row["presentation"].objectValue().isNotEmpty()
}

internal fun isEffectiveBlankSession(row: JsonObject): Boolean {
    val metaBlank = (
        row["projections"].objectValue()["values"].objectValue()["sessionListMetadata"]
            .objectValue()["blank"] as? JsonPrimitive
        )?.booleanOrNull
    return if (metaBlank == false) false else (row["blank"].flag() || metaBlank == true)
}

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
    val updatedAtMs: Long = 0L,
    val blank: Boolean = false,
    val pinned: Boolean = false,
    val unread: Boolean = false,
)

internal fun parseSessionTimestampMs(row: JsonObject): Long {
    val keys = arrayOf("lastActivityAt", "updatedAt", "createdAt")
    for (key in keys) {
        val raw = row[key] as? JsonPrimitive ?: continue
        val num = raw.longOrNull
        if (num != null && num > 0L) {
            return if (num < 10_000_000_000L) num * 1000L else num
        }
        if (raw.isString) {
            val text = raw.content.trim()
            if (text.isBlank()) continue
            text.toLongOrNull()?.takeIf { it > 0L }?.let { parsedNum ->
                return if (parsedNum < 10_000_000_000L) parsedNum * 1000L else parsedNum
            }
            val parsedInstant = runCatching { Instant.parse(text).toEpochMilli() }.getOrNull()
                ?: runCatching { OffsetDateTime.parse(text).toInstant().toEpochMilli() }.getOrNull()
            if (parsedInstant != null && parsedInstant > 0L) return parsedInstant
        }
    }
    return 0L
}

internal fun formatRelativeSessionTime(updatedAtMs: Long, nowMs: Long = System.currentTimeMillis()): String {
    if (updatedAtMs <= 0L || nowMs <= 0L) return ""
    val diffMs = (nowMs - updatedAtMs).coerceAtLeast(0L)
    val minutes = diffMs / 60_000L
    if (minutes < 1L) return "刚刚"
    if (minutes < 60L) return "${minutes}分钟"
    val hours = minutes / 60L
    if (hours < 24L) return "${hours}小时"
    val days = hours / 24L
    return "${days}天"
}

@Immutable
internal data class NativeAgentPreset(
    val id: String,
    val name: String,
    val description: String = "",
)

@Immutable
internal data class NativeChangedFile(
    val path: String,
    val additions: Long = 0L,
    val deletions: Long = 0L,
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
    val metaKind: String = "",
    val changedFiles: List<NativeChangedFile> = emptyList(),
    val seq: Long? = null,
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
    val sidebarVisible: Boolean = true,
)

@Immutable
internal data class NativeSessionGroup(
    val id: String,
    val title: String,
    val workspace: NativeWorkspace?,
    val sessions: List<NativeSession>,
)

/** Preserve catalog order, visibility, pin and recency aligned with desktop workspace tree. */
internal fun nativeSessionGroups(
    workspaces: List<NativeWorkspace>,
    sessions: List<NativeSession>,
    currentSessionId: String = "",
): List<NativeSessionGroup> {
    val active = sessions.filterNot { row ->
        row.archived || (row.blank && row.id != currentSessionId)
    }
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
    fun orderedRows(rows: List<NativeSession>): List<NativeSession> =
        rows.sortedWith(
            compareBy<NativeSession>(
                { !(it.blank && it.id == currentSessionId) },
                { !it.pinned },
            ),
        )
    val knownIds = workspaces.map { it.id }.toSet()
    val visibleIds = workspaces.filter { it.sidebarVisible }.map { it.id }.toSet()
    val groups = workspaces.mapNotNull { workspace ->
        if (!workspace.sidebarVisible) return@mapNotNull null
        val rows = orderedRows(visible.filter { it.workspaceId == workspace.id })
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
        row.workspaceId.ifBlank { row.workspace.ifBlank { row.cwd } }
    }.mapNotNull { (key, rows) ->
        if (rows.none { it.origin != "subagent" }) return@mapNotNull null
        if (key in knownIds && key !in visibleIds) return@mapNotNull null
        val first = rows.first()
        NativeSessionGroup(
            "other:$key",
            first.workspace.ifBlank {
                first.cwd.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\').ifBlank { "无工作目录" }
            },
            null,
            orderedRows(rows),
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
internal data class NativeModelFailure(
    val id: String,
    val name: String,
    val message: String,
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

@Immutable
internal data class NativeFileAttachment(
    val receiptId: String,
    val name: String,
    val sizeBytes: Long = 0L,
    val uploading: Boolean = false,
    val error: String = "",
)

@Immutable
internal data class NativeUserQuestionOption(
    val label: String,
    val description: String = "",
)

@Immutable
internal data class NativeQuestionIntent(
    val kind: String,
    val approve: String = "",
    val reject: String = "",
    val always: String = "",
    val displayQuestion: String = "",
    val displayDetail: String = "",
    val displayApprove: String = "",
)

@Immutable
internal data class NativeUserQuestionItem(
    val id: String,
    val question: String,
    val detail: String = "",
    val header: String = "",
    val options: List<NativeUserQuestionOption> = emptyList(),
    val multiSelect: Boolean = false,
    val intent: NativeQuestionIntent? = null,
)

@Immutable
internal data class NativeUserQuestion(
    val requestId: String,
    val callId: String = "",
    val rpcId: String = "",
    val sessionId: String = "",
    val continued: Boolean = false,
    val questions: List<NativeUserQuestionItem> = emptyList(),
    val error: String = "",
)

@Immutable
internal data class NativeMentionSession(
    val sessionId: String,
    val label: String,
    val displayTitle: String = "",
    val cwd: String = "",
    val sameWorkspace: Boolean = false,
    val mention: String = "",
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
    val modelCatalogLoading: Boolean = false,
    val modelCatalogLoaded: Boolean = false,
    val modelCatalogError: String = "",
    val modelCatalogFailures: List<NativeModelFailure> = emptyList(),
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
    val question: NativeUserQuestion? = null,
    val fileAttachments: List<NativeFileAttachment> = emptyList(),
    val editingMessageSeq: Long? = null,
    val editingOriginalText: String = "",
    val nextPromptSuggestion: String = "",
)
