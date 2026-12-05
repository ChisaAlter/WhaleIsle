package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.pair.*
import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.store.DeviceStore
import ai.deepseek.harness.mobile.ui.*
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.Base64
import java.util.concurrent.CancellationException

@OptIn(ExperimentalCoroutinesApi::class)
class Wave2TunnelAndUiStateTest {
    private val models = mutableListOf<DshViewModel>()

    @Before fun mainDispatcher() { Dispatchers.setMain(StandardTestDispatcher()) }
    @After fun resetDispatcher() { closeModels(); Dispatchers.resetMain() }

    private fun closeModels() {
        models.forEach { it.leaveComputer(); it.viewModelScope.cancel() }
        models.clear()
    }

    private fun wave2Test(block: suspend TestScope.() -> Unit) = runTest {
        try {
            block()
        } finally {
            closeModels()
            runCurrent()
        }
    }

    private fun model(
        store: FakeStore = FakeStore(),
        setup: (FakeRelay) -> Unit = {},
    ): Pair<DshViewModel, MutableList<FakeRelay>> {
        val clients = mutableListOf<FakeRelay>()
        val vm = DshViewModel(store) { offer, saved, _, persist, mux, _ ->
            FakeRelay(offer, saved, persist, mux).also {
                setup(it)
                clients += it
            }
        }
        models += vm
        return vm to clients
    }

    @Test fun parseUserQuestionItemsHandlesApprovalPlanReviewAndMultiSelect() {
        val raw = JsonArray(listOf(
            obj(
                "id" to "q-approval",
                "question" to "Allow write?",
                "intent" to obj(
                    "kind" to "approval",
                    "approve" to "Allow once",
                    "reject" to "Deny",
                    "always" to "Always allow",
                    "display" to obj(
                        "question" to obj("zh" to "允许写入 workspace？", "en" to "Allow workspace write?"),
                        "detail" to obj("en" to "Write file a.txt"),
                        "approve" to obj("zh" to "允许本次", "en" to "Once"),
                    ),
                ),
            ),
            obj(
                "id" to "q-plan",
                "question" to "Approve plan?",
                "detail" to "# Plan\n- Step 1\n- Step 2",
                "intent" to obj("kind" to "plan-review", "approve" to "Approve plan"),
            ),
            obj(
                "id" to "q-multi",
                "header" to "环境配置",
                "question" to "Select features",
                "detail" to "Pick all that apply",
                "multiSelect" to true,
                "options" to listOf(
                    obj("label" to "Kotlin", "description" to "Native Compose"),
                    obj("label" to "Node", "description" to "Tunnel & Mux"),
                ),
            ),
        ))

        val items = parseUserQuestionItems(raw)
        assertEquals(3, items.size)

        val approval = items[0]
        assertEquals("approval", approval.intent?.kind)
        assertEquals("Allow once", approval.intent?.approve)
        assertEquals("Deny", approval.intent?.reject)
        assertEquals("Always allow", approval.intent?.always)
        assertEquals("允许写入 workspace？", approval.intent?.displayQuestion)
        assertEquals("Write file a.txt", approval.intent?.displayDetail)
        assertEquals("允许本次", approval.intent?.displayApprove)

        val plan = items[1]
        assertEquals("plan-review", plan.intent?.kind)
        assertEquals("Approve plan", plan.intent?.approve)
        assertEquals("# Plan\n- Step 1\n- Step 2", plan.detail)

        val multi = items[2]
        assertEquals("环境配置", multi.header)
        assertTrue(multi.multiSelect)
        assertEquals(listOf("Kotlin", "Node"), multi.options.map { it.label })
        assertEquals("Native Compose", multi.options[0].description)
    }

    @Test fun parseProjectedContinuedQuestionAndFoldUserReplySeq() {
        val projections = obj(
            "userQuestions" to obj(
                "questions" to obj(
                    "active" to listOf(
                        obj(
                            "callId" to "call-open-ignored",
                            "state" to "open",
                            "questions" to listOf(obj("id" to "q0", "question" to "Ignored")),
                        ),
                        obj(
                            "callId" to "call-cont-42",
                            "state" to "continued",
                            "questions" to listOf(
                                obj(
                                    "id" to "q1",
                                    "question" to "Target branch?",
                                    "options" to listOf(obj("label" to "main"), obj("label" to "dev")),
                                ),
                            ),
                        ),
                    ),
                ),
            ),
        )
        val continued = parseProjectedContinuedQuestion("s1", projections)
        assertNotNull(continued)
        assertTrue(continued!!.continued)
        assertEquals("call-cont-42", continued.callId)
        assertEquals("", continued.rpcId)
        assertEquals(1, continued.questions.size)

        val replyJson = obj(
            "kind" to "answer_to_pending_question",
            "answers" to listOf(
                obj("id" to "q1", "selected" to listOf("main", "dev"), "custom" to "rebase first"),
            ),
        ).toString()
        assertEquals("已回答问题 · main、dev、rebase first", formatUserQuestionReplyDisplay(replyJson))

        val entries = listOf(
            obj(
                "event" to obj(
                    "seq" to 12,
                    "type" to "user/message",
                    "data" to obj(
                        "id" to "u1",
                        "source" to obj("kind" to "user"),
                        "content" to listOf(obj("type" to "text", "text" to "First prompt")),
                    ),
                ),
            ),
            obj(
                "event" to obj(
                    "seq" to 15,
                    "type" to "user/message",
                    "data" to obj(
                        "id" to "u2",
                        "source" to obj("kind" to "user-question-reply"),
                        "content" to listOf(obj("type" to "text", "text" to replyJson)),
                    ),
                ),
            ),
        )
        val rows = foldNativeHistory(entries)
        assertEquals(2, rows.size)
        assertEquals("user", rows[0].role)
        assertEquals(12L, rows[0].seq)
        assertEquals("First prompt", rows[0].text)
        assertEquals("meta", rows[1].role)
        assertEquals("question_reply", rows[1].metaKind)
        assertEquals("已回答问题 · main、dev、rebase first", rows[1].text)
    }

    @Test fun viewModelCoversPinPermissionsQuestionsUploadsEditMentionsBlankReuseAndUnread() = wave2Test {
        val (vm, clients) = model { r ->
            r.sessions = mutableListOf(
                sessionRow("s1", updatedAtMs = 3000L),
                sessionRow("s2", updatedAtMs = 2000L),
                sessionRow("blank-1", blank = true, updatedAtMs = 1000L),
            )
            r.histories["s1"] = listOf(
                obj(
                    "event" to obj(
                        "seq" to 7,
                        "type" to "user/message",
                        "data" to obj(
                            "id" to "msg-7",
                            "source" to obj("kind" to "user"),
                            "content" to listOf(obj("type" to "text", "text" to "Initial query")),
                        ),
                    ),
                ),
                obj(
                    "event" to obj(
                        "seq" to 8,
                        "type" to "turn/end",
                        "data" to obj("turn" to 2, "reason" to obj("kind" to "stop")),
                    ),
                ),
            )
            r.nextPromptReply = obj("text" to "Suggested follow-up")
        }

        vm.start()
        runCurrent()
        val relay = clients.single()
        assertEquals(Route.Chat, vm.route)
        assertEquals("s1", vm.chat.sessionId)
        // permissionPresets.catalog loaded dynamically
        assertEquals(listOf("read-only", "workspace-write"), vm.chat.permissionOptions.map { it.id })
        // conversation.next-prompt populated when idle & blank draft
        assertEquals("Suggested follow-up", vm.chat.nextPromptSuggestion)

        // Pin & unpin
        val s2 = vm.chat.sessions.first { it.id == "s2" }
        vm.pinSession(s2, true)
        runCurrent()
        assertTrue(relay.hostCalls.any { it.first == "workspace.pinSession" })
        assertTrue(vm.chat.sessions.first { it.id == "s2" }.pinned)
        vm.pinSession(vm.chat.sessions.first { it.id == "s2" }, false)
        runCurrent()
        assertTrue(relay.hostCalls.any { it.first == "workspace.unpinSession" })
        assertFalse(vm.chat.sessions.first { it.id == "s2" }.pinned)

        // permissionPresets.set -> then fallback /permission when 404
        vm.onChatAction(NativeChatAction("permission", "s1", id = "workspace-write"))
        runCurrent()
        assertTrue(relay.hostCalls.any { it.first == "permissionPresets.set" && it.second.string("preset") == "workspace-write" })

        relay.hostFailures["permissionPresets.set"] = IllegalStateException("HTTP 404: permissionPresets.set not found")
        vm.onChatAction(NativeChatAction("permission", "s1", id = "read-only"))
        runCurrent()
        assertTrue(relay.hostCalls.any {
            it.first == "commands/execute" &&
                it.second["args"].objectValue().string("line") == "/permission read-only"
        })
        relay.hostFailures.remove("permissionPresets.set")

        // Live question/requested -> answer -> question/resolved
        relay.emitQuestionRequested(
            session = "s1",
            requestId = "qr-live-1",
            callId = "call-live-1",
            rpcId = "remote-event:{\"clientId\":\"gw\",\"eventId\":\"ev-q1\"}",
        )
        runCurrent()
        assertEquals("qr-live-1", vm.chat.question?.requestId)
        assertFalse(vm.chat.question!!.continued)
        val batch = listOf(obj("id" to "q1", "selected" to listOf("Yes")))
        vm.answerUserQuestion(batch, cancelled = false)
        runCurrent()
        val liveRespond = relay.hostCalls.last { it.first == "respond" }.second
        assertEquals("remote-event:{\"clientId\":\"gw\",\"eventId\":\"ev-q1\"}", liveRespond.string("rpcId"))
        assertEquals(1, liveRespond["value"].objectValue().objects("answers").size)
        assertNull(vm.chat.question)

        // Live question cancellation via respond
        relay.emitQuestionRequested(
            session = "s1",
            requestId = "qr-live-cancel",
            callId = "call-live-2",
            rpcId = "remote-event:{\"clientId\":\"gw\",\"eventId\":\"ev-q2\"}",
        )
        runCurrent()
        vm.answerUserQuestion(emptyList(), cancelled = true)
        runCurrent()
        assertTrue(relay.hostCalls.last { it.first == "respond" }.second["value"].objectValue()["cancelled"].flag())
        assertNull(vm.chat.question)

        // Continued projected question -> userQuestions.answer
        rProjectionSet(relay, "s1", "call-cont-9")
        vm.onChatAction(NativeChatAction("retry", "s1"))
        runCurrent()
        assertTrue(vm.chat.question?.continued == true)
        assertEquals("call-cont-9", vm.chat.question?.callId)
        vm.answerUserQuestion(listOf(obj("id" to "qc", "selected" to listOf("Continue"))), cancelled = false)
        runCurrent()
        val uqCall = relay.hostCalls.last { it.first == "userQuestions.answer" }.second["args"].objectValue()
        assertEquals("s1", uqCall.string("agentId"))
        assertEquals("call-cont-9", uqCall.string("callId"))
        assertEquals(1, uqCall["answer"].objectValue().objects("answers").size)

        // Upload non-image file + remove + send with ready file + editMessageSeq
        suspend fun awaitUploads() {
            var waited = 0
            while (vm.chat.fileAttachments.any { it.uploading } && waited < 2_000) {
                runCurrent()
                if (vm.chat.fileAttachments.any { it.uploading }) {
                    @Suppress("BlockingMethodInNonBlockingContext")
                    Thread.sleep(10)
                    waited += 10
                }
            }
            runCurrent()
        }
        vm.uploadFileAttachment("computer", "s1", "notes.md", "# Notes".toByteArray())
        awaitUploads()
        assertEquals(1, vm.chat.fileAttachments.size)
        assertEquals("receipt-wave2-1", vm.chat.fileAttachments[0].receiptId)
        vm.uploadFileAttachment("computer", "s1", "temp.txt", "temp".toByteArray())
        awaitUploads()
        assertEquals(2, vm.chat.fileAttachments.size)
        vm.removeFileAttachment(1)
        assertEquals(1, vm.chat.fileAttachments.size)

        vm.onChatAction(NativeChatAction("draft", "s1", text = "Previous unsent draft"))
        runCurrent()
        vm.startEditUserMessage(7L, "Initial query")
        assertEquals(7L, vm.chat.editingMessageSeq)
        assertEquals("Previous unsent draft", vm.chat.editingOriginalText)
        assertEquals("Initial query", vm.chat.draft)
        vm.cancelEditUserMessage()
        assertNull(vm.chat.editingMessageSeq)
        assertEquals("Previous unsent draft", vm.chat.draft)

        vm.startEditUserMessage(7L, "Edited prompt text")
        vm.onChatAction(NativeChatAction("send", "s1", text = "Edited prompt text"))
        runCurrent()
        val promptPayload = relay.hostCalls.last { it.first == "session.prompt" }.second
        assertEquals(7L, promptPayload["editMessageSeq"].number())
        val contentParts = promptPayload.objects("content")
        assertTrue(contentParts.any { it.string("type") == "text" && it.string("text") == "Edited prompt text" })
        assertTrue(contentParts.any { it.string("type") == "file" && it.string("receiptId") == "receipt-wave2-1" })
        assertNull(vm.chat.editingMessageSeq)
        assertTrue(vm.chat.fileAttachments.isEmpty())

        // @ mention files & canonical session references (and NO fake src/README.md fallback)
        vm.loadMentionFiles("app", force = true)
        runCurrent()
        assertEquals(listOf("docs/guide.md", "mobile/android/"), vm.mentionFiles)
        assertEquals(1, vm.mentionSessions.size)
        assertEquals("@[Second Session](dsh-session:s2)", vm.mentionSessions[0].mention)

        relay.hostFailures["fileReferences.list"] = IllegalStateException("offline")
        relay.hostFailures["workspaceFiles.list"] = IllegalStateException("offline")
        vm.loadMentionFiles("miss", force = true)
        runCurrent()
        assertTrue("Must never fall back to fake hardcoded src/ or README.md", vm.mentionFiles.isEmpty())
        relay.hostFailures.remove("fileReferences.list")
        relay.hostFailures.remove("workspaceFiles.list")

        // session.blankReuse skips session.create when reusable=true, creates new when false
        val createCountBefore = relay.hostCalls.count { it.first == "session.create" }
        vm.createSession()
        runCurrent()
        assertTrue(relay.hostCalls.any { it.first == "session.blankReuse" && it.second.string("sessionId") == "blank-1" })
        assertEquals(createCountBefore, relay.hostCalls.count { it.first == "session.create" })

        relay.blankReusable = false
        vm.createSession()
        runCurrent()
        assertEquals(createCountBefore + 1, relay.hostCalls.count { it.first == "session.create" })

        // Unread baseline / changed & active sessionStatus.mark acknowledge
        relay.emitMuxEvent(
            obj(
                "type" to "host/session-status-baseline",
                "items" to listOf(
                    obj("sessionId" to "s2", "completedTurn" to 5, "readTurn" to 2, "manualUnread" to false),
                    obj("sessionId" to vm.chat.sessionId, "completedTurn" to 3, "readTurn" to 1, "manualUnread" to false),
                ),
            ),
        )
        runCurrent()
        assertTrue(vm.chat.sessions.first { it.id == "s2" }.unread)
        assertTrue(relay.hostCalls.any {
            it.first == "sessionStatus.mark" &&
                it.second["args"].objectValue().string("sessionId") == vm.chat.sessionId &&
                it.second["args"].objectValue()["action"].objectValue().string("type") == "acknowledge"
        })

        relay.emitMuxEvent(
            obj(
                "type" to "host/session-unread-changed",
                "state" to obj("sessionId" to "s2", "completedTurn" to 5, "readTurn" to 5, "manualUnread" to false),
            ),
        )
        runCurrent()
        assertFalse(vm.chat.sessions.first { it.id == "s2" }.unread)
    }

    private fun rProjectionSet(relay: FakeRelay, sessionId: String, callId: String) {
        relay.projections[sessionId] = obj(
            "userQuestions" to obj(
                "questions" to obj(
                    "active" to listOf(
                        obj(
                            "callId" to callId,
                            "state" to "continued",
                            "questions" to listOf(
                                obj(
                                    "id" to "qc",
                                    "question" to "Resume task?",
                                    "options" to listOf(obj("label" to "Continue")),
                                ),
                            ),
                        ),
                    ),
                ),
            ),
        )
    }

    private class FakeRelay(
        val usedOffer: Offer,
        credential: SavedComputer?,
        private val persistRecord: (SavedComputer) -> Unit,
        private val mux: (JsonObject) -> Unit,
    ) : RelayClient(usedOffer, credential, "test phone", persistRecord, mux, {}) {
        override val status = MutableStateFlow("test connection")
        val hostCalls = mutableListOf<Pair<String, JsonObject>>()
        var sessions = mutableListOf<JsonObject>()
        val pinnedSessionIds = mutableListOf<String>()
        val histories = mutableMapOf<String, List<JsonObject>>()
        val projections = mutableMapOf<String, JsonObject>()
        val hostFailures = mutableMapOf<String, Throwable>()
        var blankReusable = true
        var nextPromptReply: JsonObject = obj()
        private val ended = CompletableDeferred<Throwable>()

        override suspend fun connect() {
            connected = true
            persistRecord(saved(usedOffer.serverId))
            status.value = "connected"
        }

        override suspend fun awaitDisconnect() = ended.await()
        override fun close() {
            connected = false
            ended.complete(CancellationException("closed"))
            super.close()
        }

        override fun subscribe() {}

        override suspend fun host(method: String, payload: JsonObject): JsonElement {
            hostCalls += method to payload
            hostFailures[method]?.let { throw it }
            return when (method) {
                "session.list" -> obj("items" to sessions)
                "workspace.list" -> obj(
                    "items" to listOf(
                        obj(
                            "workspaceId" to "w1",
                            "title" to "Workspace",
                            "path" to "C:/repo",
                            "sessionIds" to sessions.map { it.string("sessionId") },
                        ),
                    ),
                    "pinnedSessionIds" to pinnedSessionIds,
                )
                "workspace.pinSession" -> {
                    val sid = payload.string("sessionId")
                    if (sid.isNotBlank() && sid !in pinnedSessionIds) pinnedSessionIds.add(0, sid)
                    obj()
                }
                "workspace.unpinSession" -> {
                    pinnedSessionIds.remove(payload.string("sessionId"))
                    obj()
                }
                "permissionPresets.catalog" -> obj(
                    "options" to listOf(
                        obj("name" to "read-only", "label" to "只读", "description" to "禁止编辑和执行"),
                        obj("name" to "workspace-write", "label" to "自动编辑", "description" to "允许编辑工作区文件"),
                    ),
                )
                "permissionPresets.set" -> obj()
                "commands/execute" -> obj("commandId" to "permission", "result" to obj("kind" to "ok", "text" to "updated"))
                "session.blankReuse" -> obj("reusable" to blankReusable)
                "session.create" -> {
                    sessions.add(sessionRow("created-new"))
                    obj("sessionId" to "created-new")
                }
                "session.history" -> obj("events" to histories[payload.string("sessionId")].orEmpty(), "hasMore" to false)
                "session.projections" -> obj("values" to (projections[payload.string("sessionId")] ?: obj()))
                "session.models" -> obj("groups" to emptyList<JsonObject>())
                "commands/list" -> JsonArray(emptyList())
                "userQuestions.answer" -> obj("accepted" to true)
                "fileUploads.upload" -> obj("receiptId" to "receipt-wave2-1")
                "fileReferences.list" -> obj(
                    "items" to listOf(
                        obj("path" to "docs/guide.md", "kind" to "file"),
                        obj("path" to "mobile/android", "kind" to "directory"),
                    ),
                )
                "sessionReferenceResolver.candidates" -> obj(
                    "candidates" to listOf(
                        obj(
                            "sessionId" to "s2",
                            "label" to "Second Session",
                            "displayTitle" to "Second Session",
                            "cwd" to "C:/repo",
                            "sameWorkspace" to true,
                            "mention" to "@[Second Session](dsh-session:s2)",
                        ),
                    ),
                )
                "conversation.next-prompt" -> nextPromptReply
                "sessionStatus.mark" -> obj()
                "session.prompt" -> obj("accepted" to true)
                "respond" -> obj()
                "host.describe" -> obj("version" to "0.4.0")
                else -> error("unexpected host method $method")
            }
        }

        fun emitQuestionRequested(session: String, requestId: String, callId: String, rpcId: String) {
            mux(
                obj(
                    "rpcId" to rpcId,
                    "envelope" to obj(
                        "payload" to obj(
                            "type" to "question/requested",
                            "sessionId" to session,
                            "requestId" to requestId,
                            "callId" to callId,
                            "questions" to listOf(
                                obj("id" to "q1", "question" to "Proceed?", "options" to listOf(obj("label" to "Yes"), obj("label" to "No"))),
                            ),
                        ),
                    ),
                ),
            )
        }

        fun emitMuxEvent(payload: JsonObject) = mux(obj("envelope" to obj("payload" to payload)))
    }

    private class FakeStore(
        override var webAppUrl: String = "",
        override var scheme: String = "system",
        override var computersJson: String = Json.encodeToString(listOf(saved())),
        override var draftsJson: String = "{}",
        override var catalogCacheJson: String = "{}",
        override var selectedComputer: String = "computer",
        override var nativeMigrationDone: Boolean = true,
    ) : DeviceStore {
        override fun clearLegacyHttpCredentials() {}
    }

    companion object {
        private val KEY = Base64.getEncoder().encodeToString(ByteArray(32) { (it + 1).toByte() })
        private fun saved(id: String = "computer") = SavedComputer(id, "device", "test-device-secret", KEY, "127.0.0.1:1", false, "Test computer")
        private fun sessionRow(id: String, blank: Boolean = false, updatedAtMs: Long = 1000L) = obj(
            "sessionId" to id,
            "cwd" to "C:/repo",
            "blank" to blank,
            "updatedAt" to updatedAtMs,
            "projections" to obj("values" to obj("title" to id)),
        )
    }
}
