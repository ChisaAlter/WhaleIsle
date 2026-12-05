package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.store.DeviceStore
import ai.deepseek.harness.mobile.ui.*
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.Executors

/** Explicit opt-in Track A E2E: real DshdRemote + vendored ChisaCode daemon + real E2EE + real Kotlin RelayClient. */
@OptIn(ExperimentalCoroutinesApi::class)
class Wave2RealDaemonEndToEndTest {
    @Test fun wave2FeaturesWorkEndToEndOverRealDshdDaemonAndE2ee() = runBlocking {
        val inputPath = System.getenv("DSH_WAVE2_REAL_DAEMON_INPUT")
        assumeTrue("Requires Wave 2 real daemon harness input", !inputPath.isNullOrBlank())
        val input = Json.parseToJsonElement(File(inputPath!!).readText()).objectValue()
        val pairingUrl = input.string("pairingUrl")
        val harnessOrigin = input.string("harnessOrigin")
        require(pairingUrl.isNotBlank() && harnessOrigin.isNotBlank())

        val dispatcher = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        Dispatchers.setMain(dispatcher)
        val http = OkHttpClient.Builder()
            .proxy(java.net.Proxy.NO_PROXY)
            .pingInterval(20, java.util.concurrent.TimeUnit.SECONDS)
            .build()
        val clients = mutableListOf<RelayClient>()
        val store = MemoryStore()
        val vm = withContext(dispatcher) {
            DshViewModel(store) { offer, saved, device, persist, mux, name ->
                RelayClient(
                    offer = offer,
                    saved = saved,
                    deviceName = device,
                    persist = persist,
                    onMux = mux,
                    onComputerName = name,
                    http = http,
                    ownsHttpClient = false,
                ).also { clients += it }
            }
        }

        suspend fun state(block: () -> Unit) = withContext(dispatcher) { block() }
        suspend fun await(label: String, timeoutMs: Long = 30_000, condition: () -> Boolean) {
            try {
                withTimeout(timeoutMs) {
                    while (!withContext(dispatcher) { condition() }) delay(25)
                }
            } catch (error: TimeoutCancellationException) {
                throw AssertionError(
                    "Timed out waiting for $label; route=${vm.route}, session=${vm.chat.sessionId}, error=${vm.error}, banner=${vm.chat.banner}",
                    error,
                )
            }
        }

        suspend fun qaPost(path: String, body: JsonObject) = withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("$harnessOrigin$path")
                .post(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().use { resp ->
                check(resp.isSuccessful) { "QA control $path failed HTTP ${resp.code}" }
            }
        }

        suspend fun qaGetSummary(): JsonObject = withContext(Dispatchers.IO) {
            val req = Request.Builder().url("$harnessOrigin/__qa/summary").get().build()
            http.newCall(req).execute().use { resp ->
                check(resp.isSuccessful) { "QA summary failed HTTP ${resp.code}" }
                Json.parseToJsonElement(resp.body!!.string()).objectValue()
            }
        }

        try {
            state { vm.pair(pairingUrl) }
            await("real E2EE connected + s1 loaded") {
                vm.route == Route.Chat && !vm.chat.loading && !vm.chat.offline && vm.chat.sessionId == "s1"
            }
            await("permissionPresets.catalog + next-prompt + sessionStatus/follow baseline") {
                vm.chat.permissionOptions.map { it.id } == listOf("read-only", "workspace-write") &&
                    vm.chat.nextPromptSuggestion == "Suggested E2EE follow-up" &&
                    vm.chat.sessions.firstOrNull { it.id == "s2" }?.unread == true
            }

            // 1. workspace.pinSession / workspace.unpinSession over E2EE
            val s2Row = withContext(dispatcher) { vm.chat.sessions.first { it.id == "s2" } }
            state { vm.pinSession(s2Row, true) }
            await("s2 pinned via real E2EE") { vm.chat.sessions.firstOrNull { it.id == "s2" }?.pinned == true }
            val s2PinnedRow = withContext(dispatcher) { vm.chat.sessions.first { it.id == "s2" } }
            state { vm.pinSession(s2PinnedRow, false) }
            await("s2 unpinned via real E2EE") { vm.chat.sessions.firstOrNull { it.id == "s2" }?.pinned == false }

            // 2. permissionPresets.set
            state { vm.onChatAction(NativeChatAction("permission", "s1", id = "workspace-write")) }
            await("workspace-write preset applied") { !vm.chat.busy && vm.chat.permissionCurrent == "workspace-write" }

            // 3. fileReferences.list + sessionReferenceResolver.candidates
            state { vm.loadMentionFiles("e2ee", force = true) }
            await("mention files and session candidates loaded") {
                vm.mentionFiles == listOf("docs/e2ee.md", "src/shared/") &&
                    vm.mentionSessions.any { it.mention == "@[Session Two](dsh-session:s2)" }
            }

            // 4. fileUploads.upload + editMessageSeq + session.prompt
            val (ownerServer, ownerSession) = withContext(dispatcher) { vm.attachmentOwner() }
            state { vm.uploadFileAttachment(ownerServer, ownerSession, "e2ee-sample.md", "# Real E2EE Upload".toByteArray()) }
            await("file upload settled over E2EE") {
                vm.chat.fileAttachments.size == 1 &&
                    !vm.chat.fileAttachments[0].uploading &&
                    vm.chat.fileAttachments[0].receiptId == "receipt-e2ee-1"
            }
            state {
                vm.startEditUserMessage(7L, "E2EE Edited Query")
                vm.onChatAction(NativeChatAction("send", "s1", text = "E2EE Edited Query"))
            }
            await("edited prompt with uploaded file settled") {
                !vm.chat.busy && vm.chat.editingMessageSeq == null && vm.chat.fileAttachments.isEmpty()
            }

            // 5. user-questions/request waterfall: approval(always), plan-review(cancel), multi-select+custom
            qaPost(
                "/__qa/push-question",
                obj(
                    "eventId" to "ev-e2ee-perm",
                    "agentId" to "s1",
                    "request" to obj(
                        "requestId" to "req-e2ee-perm",
                        "callId" to "call-e2ee-perm",
                        "questions" to listOf(
                            obj(
                                "id" to "qa-perm",
                                "question" to "Allow write?",
                                "intent" to obj("kind" to "approval", "approve" to "Once", "reject" to "Deny", "always" to "Always"),
                            ),
                        ),
                    ),
                ),
            )
            await("approval user-question arrived") { vm.chat.question?.requestId == "req-e2ee-perm" }
            state { vm.answerUserQuestion(listOf(obj("id" to "qa-perm", "selected" to listOf("Always"))), cancelled = false) }
            await("approval always answered & resolved") { !vm.chat.busy && vm.chat.question == null }

            qaPost(
                "/__qa/push-question",
                obj(
                    "eventId" to "ev-e2ee-plan",
                    "agentId" to "s1",
                    "request" to obj(
                        "requestId" to "req-e2ee-plan",
                        "callId" to "call-e2ee-plan",
                        "questions" to listOf(
                            obj(
                                "id" to "q-plan",
                                "question" to "Review plan?",
                                "detail" to "# Plan\n- Verify real E2EE",
                                "intent" to obj("kind" to "plan-review", "approve" to "Approve"),
                            ),
                        ),
                    ),
                ),
            )
            await("plan-review user-question arrived") { vm.chat.question?.requestId == "req-e2ee-plan" }
            state { vm.answerUserQuestion(emptyList(), cancelled = true) }
            await("plan-review cancelled & resolved") { !vm.chat.busy && vm.chat.question == null }

            qaPost(
                "/__qa/push-question",
                obj(
                    "eventId" to "ev-e2ee-free",
                    "agentId" to "s1",
                    "request" to obj(
                        "requestId" to "req-e2ee-free",
                        "callId" to "call-e2ee-free",
                        "questions" to listOf(
                            obj(
                                "id" to "q-free",
                                "question" to "Pick option?",
                                "multiSelect" to true,
                                "options" to listOf(obj("label" to "Option A"), obj("label" to "Option B")),
                            ),
                        ),
                    ),
                ),
            )
            await("interactive Q&A arrived") { vm.chat.question?.requestId == "req-e2ee-free" }
            state {
                vm.answerUserQuestion(
                    listOf(obj("id" to "q-free", "selected" to listOf("Option A"), "custom" to "custom detail")),
                    cancelled = false,
                )
            }
            await("interactive Q&A answered & resolved") { !vm.chat.busy && vm.chat.question == null }

            // 6. Projected continued question -> userQuestions.answer
            qaPost("/__qa/set-continued-question", obj("sessionId" to "s1", "callId" to "call-e2ee-cont"))
            state { vm.onChatAction(NativeChatAction("retry", "s1")) }
            await("continued question projected") {
                vm.chat.question?.continued == true && vm.chat.question?.callId == "call-e2ee-cont"
            }
            state { vm.answerUserQuestion(listOf(obj("id" to "qc", "selected" to listOf("Proceed"))), cancelled = false) }
            await("continued question answered via userQuestions.answer") { !vm.chat.busy && vm.chat.question == null }

            // 7. sessionStatus/follow unread change on active session triggers sessionStatus.mark
            qaPost(
                "/__qa/push-status-changed",
                obj(
                    "state" to obj("sessionId" to "s1", "completedTurn" to 6, "readTurn" to 2, "manualUnread" to false),
                ),
            )
            withTimeout(30_000) {
                while (true) {
                    val marks = qaGetSummary()["recorded"].objectValue().objects("statusMarks")
                    val acknowledged = marks.any {
                        it["action"].objectValue().string("type") == "acknowledge" &&
                            it["action"].objectValue()["throughTurn"].number() == 6L
                    }
                    if (acknowledged) break
                    delay(25)
                }
            }

            // 8. session.blankReuse then session.create
            state { vm.createSession() }
            await("blank-1 reused via session.blankReuse") { !vm.panelBusy && vm.chat.sessionId == "blank-1" }
            qaPost("/__qa/set-blank-reusable", obj("reusable" to false))
            state { vm.createSession() }
            await("created new session when blankReuse false") {
                !vm.panelBusy && vm.chat.sessionId == "created-e2ee-1"
            }
        } finally {
            withContext(dispatcher) {
                vm.leaveComputer()
                vm.viewModelScope.cancel()
            }
            clients.forEach { it.close() }
            http.dispatcher.executorService.shutdown()
            http.connectionPool.evictAll()
            Dispatchers.resetMain()
            dispatcher.close()
        }
    }

    private class MemoryStore : DeviceStore {
        override var webAppUrl = ""
        override var scheme = "system"
        override var computersJson = "[]"
        override var draftsJson = "{}"
        override var selectedComputer = ""
        override var nativeMigrationDone = true
        override fun clearLegacyHttpCredentials() {}
    }
}
