package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.store.DeviceStore
import ai.deepseek.harness.mobile.ui.NativeChatAction
import ai.deepseek.harness.mobile.ui.settingsSections
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.*
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executors

@OptIn(ExperimentalCoroutinesApi::class)
class DshViewModelCloudTest {
    private class TestCloudStore(
        initialComputers: List<SavedComputer> = emptyList(),
        initialCloudJson: String = "",
    ) : DeviceStore {
        override var webAppUrl: String = ""
        override var scheme: String = "system"
        override var computersJson: String = Json.encodeToString(ListSerializer(SavedComputer.serializer()), initialComputers)
        override var draftsJson: String = "{}"
        override var selectedComputer: String = initialComputers.firstOrNull()?.serverId.orEmpty()
        override var nativeMigrationDone: Boolean = true
        override var catalogCacheJson: String = "{}"
        override var iceConfigJson: String = ""
        override var cloudSessionJson: String = initialCloudJson
        override fun clearLegacyHttpCredentials() {}
    }

    private class FakeCloudGatewayApi(
        private val info: CloudServerInfo = CloudServerInfo(
            serverId = "wisle-official",
            serverMode = "official",
            displayName = "Wisle Cloud Official",
            protocolVersion = "1.0",
            authMethods = listOf("password", "token"),
        ),
        private val spaces: List<CloudSpaceSummary> = listOf(
            CloudSpaceSummary(id = "space-1", name = "Personal Space", kind = "personal", role = "owner"),
            CloudSpaceSummary(id = "space-2", name = "Team Lab", kind = "team", role = "admin"),
        ),
        private val providers: List<CloudAuthProvider> = listOf(
            CloudAuthProvider(id = "github", name = "GitHub", kind = "oauth2", startUrl = "/api/v1/auth/external/github/start"),
        ),
        private val externalStartUrl: String = "https://github.com/login/oauth/authorize?state=android_s1",
    ) : CloudGatewayApi {
        var passwordLogins = 0
        var tokenLogins = 0
        var logoutCalls = 0
        var billingCalls = 0
        var refreshCalls = 0
        var nextRefreshFailure: Throwable? = null
        var nextBillingFailure: Throwable? = null
        var billingSpaceOverride: String? = null

        override suspend fun fetchServerInfo(serverUrl: String): CloudServerInfo = info

        override suspend fun fetchAuthProviders(serverUrl: String): List<CloudAuthProvider> = providers

        override suspend fun startExternalAuth(
            serverUrl: String,
            provider: String,
            clientId: String,
            redirectUri: String,
            codeChallenge: String,
            codeChallengeMethod: String,
            state: String,
            scope: String,
        ): CloudExternalAuthStart = CloudExternalAuthStart(
            provider = provider,
            name = "GitHub",
            kind = "oauth2",
            authorizeUrl = CloudGatewayClient.validateSafeExternalHttpUrl(externalStartUrl),
            state = "android_s1",
        )

        override suspend fun fetchBillingSummary(
            serverUrl: String,
            accessToken: String,
            spaceId: String,
            limit: Int,
            offset: Int,
            includeLedger: Boolean,
        ): CloudBillingSummary {
            billingCalls++
            nextBillingFailure?.let { throw it }
            return CloudBillingSummary(
                account = CloudBillingAccount(
                    accountId = "acct_1",
                    ownerUserId = "usr-1",
                    balanceCents = 2450L,
                    currency = "USD",
                    quotaLimitCents = 5000L,
                    usedThisPeriodCents = 1200L,
                    status = "active",
                ),
                items = listOf(
                    CloudBillingLedgerItem(
                        id = "led_1",
                        kind = "usage",
                        amountCents = -150L,
                        balanceAfterCents = 2450L,
                        currency = "USD",
                        description = "Cloud Runtime",
                        spaceId = spaceId,
                    ),
                ),
                total = 1,
                spaceId = billingSpaceOverride ?: spaceId,
            )
        }

        override suspend fun loginWithPassword(
            serverUrl: String,
            usernameOrEmail: String,
            password: String,
            serverInfo: CloudServerInfo?,
        ): CloudSessionRecord {
            passwordLogins++
            val origin = CloudGatewayClient.normalizeServerUrl(serverUrl)
            return CloudSessionRecord(
                serverOrigin = origin,
                serverMode = info.serverMode,
                serverDisplayName = info.displayName,
                serverId = info.serverId,
                accessToken = "jwt-pass-$usernameOrEmail",
                refreshToken = "refresh-pass-$usernameOrEmail",
                activeSpaceId = spaces.first().id,
                user = CloudUserSummary(id = "u-1", username = usernameOrEmail, displayName = "Cloud User"),
                spaces = spaces,
                savedAt = System.currentTimeMillis(),
            )
        }

        override suspend fun loginWithToken(
            serverUrl: String,
            accessToken: String,
            spaceId: String,
            serverInfo: CloudServerInfo?,
        ): CloudSessionRecord {
            tokenLogins++
            val origin = CloudGatewayClient.normalizeServerUrl(serverUrl)
            val resolvedSpace = spaceId.ifBlank { spaces.first().id }
            return CloudSessionRecord(
                serverOrigin = origin,
                serverMode = if (origin == OFFICIAL_WISLE_CLOUD_URL) "official" else "self-hosted",
                serverDisplayName = info.displayName,
                serverId = info.serverId,
                accessToken = accessToken,
                activeSpaceId = resolvedSpace,
                user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                spaces = spaces,
                savedAt = System.currentTimeMillis(),
            )
        }

        override suspend fun refreshTokens(serverUrl: String, refreshToken: String): Pair<String, String> {
            refreshCalls++
            nextRefreshFailure?.let { throw it }
            return "jwt-refreshed" to "refresh-rotated"
        }

        override suspend fun refreshTokensWithMetadata(serverUrl: String, refreshToken: String): CloudRefreshedTokens {
            val (access, nextRefresh) = refreshTokens(serverUrl, refreshToken)
            return CloudRefreshedTokens(access, nextRefresh, expiresAtMs = 9_999_999_000_000L)
        }

        override suspend fun logout(serverUrl: String, accessToken: String, refreshToken: String) {
            logoutCalls++
        }
    }

    private class FakeCloudTransport(
        session: CloudSessionRecord,
        mux: (JsonObject) -> Unit,
        private val ackCallback: (CloudHelloAck) -> Unit,
        private val onHost: (String, JsonObject, String) -> JsonElement,
        private val onSelectSpaceCallback: (String) -> Unit = {},
        private val onConnectAttempt: (suspend (FakeCloudTransport, Int) -> Unit)? = null,
    ) : CloudGatewayClient(
        serverUrl = session.serverOrigin,
        accessToken = session.accessToken,
        spaceId = session.activeSpaceId,
        onMux = mux,
        onSpaceAck = ackCallback,
        http = sharedDummyHttp,
        ownsHttpClient = false,
    ) {
        private var spaceId = session.activeSpaceId
        private var connectCount = 0
        private val _fakeStatus = MutableStateFlow("未连接")
        private val _fakeMode = MutableStateFlow<TransportMode?>(null)
        private val closedSignal = CompletableDeferred<Throwable>()
        var promptPayloads = mutableListOf<JsonObject>()
        var selectedSpaces = mutableListOf<String>()
        val seenAccessTokens = mutableListOf<String>()
        private val initialAccessToken = session.accessToken

        override val status: StateFlow<String> get() = _fakeStatus.asStateFlow()
        override val transportMode: StateFlow<TransportMode?> get() = _fakeMode.asStateFlow()
        override var connected: Boolean = false

        override suspend fun connect() {
            connectCount++
            seenAccessTokens.add(initialAccessToken)
            onConnectAttempt?.invoke(this, connectCount)
            connected = true
            _fakeMode.value = TransportMode.CLOUD
            _fakeStatus.value = "已连接"
            ackCallback(
                CloudHelloAck(
                    userId = "u-1",
                    spaceId = spaceId,
                    role = "owner",
                    runtimeState = "running",
                ),
            )
        }

        override suspend fun host(method: String, payload: JsonObject): JsonElement {
            if (method == "session.prompt") promptPayloads.add(payload)
            return onHost(method, payload, spaceId)
        }

        override suspend fun git(action: String, cwd: String, payload: JsonObject): JsonElement = obj()

        override fun subscribe() {}

        override suspend fun selectSpace(spaceId: String): CloudHelloAck {
            this.spaceId = spaceId
            selectedSpaces.add(spaceId)
            onSelectSpaceCallback(spaceId)
            return CloudHelloAck(userId = "u-1", spaceId = spaceId, role = "admin", runtimeState = "running")
        }

        override suspend fun awaitDisconnect(): Throwable = closedSignal.await()

        override fun close() {
            connected = false
            closedSignal.complete(CancellationException("closed"))
        }
    }

    companion object {
        private val sharedDummyHttp = OkHttpClient()
    }

    private fun runVmTest(block: suspend (CoroutineDispatcher, suspend (Long, () -> Boolean) -> Unit) -> Unit) = runBlocking {
        val dispatcher = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        Dispatchers.setMain(dispatcher)
        val await: suspend (Long, () -> Boolean) -> Unit = { timeoutMs, cond ->
            withTimeout(timeoutMs) {
                while (!withContext(dispatcher) { cond() }) delay(15)
            }
        }
        try {
            block(dispatcher, await)
        } finally {
            Dispatchers.resetMain()
            dispatcher.close()
        }
    }

    private fun hostResponder(): (String, JsonObject, String) -> JsonElement = { method, _, spaceId ->
        when (method) {
            "session.list" -> {
                val sid = if (spaceId == "space-2") "cloud-s2" else "cloud-s1"
                val title = if (spaceId == "space-2") "Team Lab Session" else "Personal Cloud Session"
                obj(
                    "items" to JsonArray(
                        listOf(
                            obj(
                                "sessionId" to sid,
                                "spaceId" to spaceId,
                                "running" to false,
                                "projections" to obj("values" to obj("title" to title)),
                            ),
                        ),
                    ),
                )
            }
            "workspace.list" -> obj("handled" to true)
            "session.history" -> obj("events" to JsonArray(emptyList<JsonElement>()), "hasMore" to false)
            "session.projections" -> obj("values" to obj())
            "session.models" -> obj("groups" to JsonArray(emptyList<JsonElement>()))
            "commands/list" -> JsonArray(emptyList())
            "session.prompt" -> obj("id" to "evt-cloud-1", "type" to "user/message")
            else -> obj()
        }
    }

    @Test
    fun passwordLoginPersistsCloudSessionAndConnectsDirectGateway() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        val api = FakeCloudGatewayApi()
        val transports = mutableListOf<FakeCloudTransport>()
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { session, mux, ack ->
                    FakeCloudTransport(session, mux, ack, hostResponder()).also { transports += it }
                }
            }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudPassword(OFFICIAL_WISLE_CLOUD_URL, "alice", "secret-pw", autoConnect = true)
            }
            await(5_000L) { vm.isCloudConnected && !vm.chat.loading }

            assertEquals(1, api.passwordLogins)
            assertEquals(Route.Chat, vm.route)
            assertEquals(ActiveTargetKind.CLOUD, vm.activeTargetKind)
            assertEquals(TransportMode.CLOUD, vm.transportMode)
            assertEquals(TransportMode.CLOUD.displayLabel, vm.chat.transportLabel)
            assertTrue(store.cloudSessionJson.contains("jwt-pass-alice"))
            assertEquals("Personal Space", vm.chat.hostName)
            assertEquals(listOf("cloud-s1"), vm.chat.sessions.map { it.id })
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun switchSpaceAndPromptAcceptWisleCloudEventAck() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        val api = FakeCloudGatewayApi()
        var activeTransport: FakeCloudTransport? = null
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { session, mux, ack ->
                    FakeCloudTransport(session, mux, ack, hostResponder()).also { activeTransport = it }
                }
            }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudToken("self.wisle.example", "jwt-token-1", spaceId = "space-1", autoConnect = true)
            }
            await(5_000L) { vm.isCloudConnected && vm.chat.sessionId == "cloud-s1" && !vm.chat.loading }

            withContext(dispatcher) {
                vm.onChatAction(NativeChatAction(type = "send", sessionId = "cloud-s1", text = "hello cloud", mode = "queue"))
            }
            await(5_000L) { (activeTransport?.promptPayloads?.size ?: 0) == 1 && !vm.chat.busy }
            assertEquals("", vm.chat.banner)

            withContext(dispatcher) { vm.switchCloudSpace("space-2") }
            await(5_000L) { vm.chat.sessionId == "cloud-s2" && !vm.chat.loading }

            assertEquals(listOf("space-2"), activeTransport?.selectedSpaces)
            assertEquals("space-2", vm.cloudSession?.activeSpaceId)
            assertEquals("Team Lab", vm.chat.hostName)
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun signOutCloudPreservesPairedComputersAndClearsCloudState() = runVmTest { dispatcher, await ->
        val savedComputer = SavedComputer(
            serverId = "pc-home",
            deviceId = "dev-1",
            deviceSecret = "sec-1",
            daemonPublicKeyB64 = "pk-1",
            computerName = "My Desktop",
        )
        val store = TestCloudStore(initialComputers = listOf(savedComputer))
        val api = FakeCloudGatewayApi()
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { session, mux, ack ->
                    FakeCloudTransport(session, mux, ack, hostResponder())
                }
            }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudPassword(OFFICIAL_WISLE_CLOUD_URL, "alice", "pw", autoConnect = true)
            }
            await(5_000L) { vm.isCloudConnected && !vm.chat.loading }

            withContext(dispatcher) { vm.signOutCloud() }
            await(5_000L) { vm.cloudSession == null && vm.route == Route.Connect }

            assertEquals("", store.cloudSessionJson)
            assertEquals(ActiveTargetKind.NONE, vm.activeTargetKind)
            assertEquals(1, vm.computers.size)
            assertEquals("pc-home", vm.computers.first().serverId)
            assertEquals(1, api.logoutCalls)
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun settingsSeparatesWisleAccountAndDeepSeekAccount() {
        val wisle = settingsSections.find { it.id == "wisle-account" }
        val deepseek = settingsSections.find { it.id == "account" }
        assertNotNull(wisle)
        assertNotNull(deepseek)
        assertEquals("Wisle 账号与云空间", wisle!!.title)
        assertEquals("DeepSeek 账号", deepseek!!.title)
        assertTrue(deepseek.detail.contains("模型") && deepseek.detail.contains("余额") && deepseek.detail.contains("充值"))
    }

    @Test
    fun cloudExternalAuthLoadsProvidersAndOnlyOpensValidatedHttpUrls() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        val api = FakeCloudGatewayApi()
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply { cloudApi = api }
        }
        val unsafeApi = FakeCloudGatewayApi(externalStartUrl = "javascript:alert(1)")
        val vm2 = withContext(dispatcher) { DshViewModel(TestCloudStore()).apply { cloudApi = unsafeApi } }
        try {
            withContext(dispatcher) { vm.refreshCloudAuthProviders(OFFICIAL_WISLE_CLOUD_URL) }
            await(5_000L) { !vm.cloudProvidersBusy && vm.cloudAuthProviders.isNotEmpty() }
            assertEquals("github", vm.cloudAuthProviders.first().id)

            withContext(dispatcher) { vm.startExternalCloudAuth(OFFICIAL_WISLE_CLOUD_URL, "github") }
            await(5_000L) { !vm.cloudAuthBusy && vm.externalUrl.isNotBlank() }
            assertEquals("https://github.com/login/oauth/authorize?state=android_s1", vm.externalUrl)

            withContext(dispatcher) { vm.openExternal("javascript:alert(1)") }
            assertEquals("链接不是可打开的网页", vm.chat.banner)
            assertEquals("https://github.com/login/oauth/authorize?state=android_s1", vm.externalUrl)

            withContext(dispatcher) { vm2.startExternalCloudAuth(OFFICIAL_WISLE_CLOUD_URL, "github") }
            await(5_000L) { !vm2.cloudAuthBusy }
            assertEquals("", vm2.externalUrl)
            assertTrue(vm2.cloudAuthError.isNotBlank())
        } finally {
            withContext(dispatcher) {
                vm.leaveComputer()
                vm2.leaveComputer()
            }
        }
    }

    @Test
    fun cloudBillingSummaryLoadsOnSignInAndSurfacesQuotaExceeded() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        val api = FakeCloudGatewayApi()
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply { cloudApi = api }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-token-1", autoConnect = false)
            }
            await(5_000L) { vm.cloudBillingSummary != null && !vm.cloudBillingBusy }
            val billing = vm.cloudBillingSummary!!
            assertEquals(2450L, billing.account.balanceCents)
            assertEquals(5000L, billing.account.quotaLimitCents)
            assertTrue(ai.deepseek.harness.mobile.ui.formatBillingSummaryLine(billing).contains("$24.50"))

            api.nextBillingFailure = CloudApiException("配额已超出", "QUOTA_EXCEEDED", 402, false)
            withContext(dispatcher) { vm.refreshCloudBilling("space-1") }
            await(5_000L) { !vm.cloudBillingBusy && vm.cloudBillingError.isNotBlank() }
            assertNull(vm.cloudBillingSummary)
            assertTrue(vm.cloudBillingError.contains("配额"))

            // Mismatched spaceId clears billing summary instead of displaying another space's quota
            api.nextBillingFailure = null
            api.billingSpaceOverride = "space-other"
            withContext(dispatcher) { vm.refreshCloudBilling("space-1") }
            await(5_000L) { !vm.cloudBillingBusy && vm.cloudBillingError.isNotBlank() }
            assertNull(vm.cloudBillingSummary)
            assertTrue(vm.cloudBillingError.contains("不一致"))
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun coldStart401RefreshesTokenOnceUpdatesExpiresAtAndRetriesWithoutLeavingConnectAttempt() = runVmTest { dispatcher, await ->
        val expiredSession = CloudSessionRecord(
            serverOrigin = OFFICIAL_WISLE_CLOUD_URL,
            accessToken = "jwt-expired",
            refreshToken = "refresh-1",
            activeSpaceId = "space-1",
            spaces = listOf(CloudSpaceSummary(id = "space-1", name = "Personal Space")),
            savedAt = System.currentTimeMillis(),
        )
        val store = TestCloudStore(initialCloudJson = Json.encodeToString(CloudSessionRecord.serializer(), expiredSession))
        val api = FakeCloudGatewayApi()
        val transports = mutableListOf<FakeCloudTransport>()
        var attempts = 0
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { session, mux, ack ->
                    val attemptNo = ++attempts
                    FakeCloudTransport(
                        session,
                        mux,
                        ack,
                        hostResponder(),
                        onConnectAttempt = { _, _ ->
                            if (attemptNo == 1) throw CloudGatewayAuthException("token expired", "UNAUTHORIZED")
                        },
                    ).also { transports += it }
                }
            }
        }
        try {
            withContext(dispatcher) { vm.start() }
            await(5_000L) { vm.isCloudConnected && !vm.chat.loading }

            assertEquals(1, api.refreshCalls)
            assertEquals(2, transports.size)
            assertEquals(listOf("jwt-expired"), transports[0].seenAccessTokens)
            assertEquals(listOf("jwt-refreshed"), transports[1].seenAccessTokens)
            assertEquals(9_999_999_000_000L, vm.cloudSession?.expiresAtMs)
            assertEquals(Route.Chat, vm.route)
            assertTrue(vm.isCloudConnected)
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun forbidden403And4003NeverRefreshTokenAndClearIsCloudConnected() = runVmTest { dispatcher, await ->
        val session = CloudSessionRecord(
            serverOrigin = OFFICIAL_WISLE_CLOUD_URL,
            accessToken = "jwt-valid",
            refreshToken = "refresh-1",
            activeSpaceId = "space-forbidden",
            spaces = listOf(CloudSpaceSummary(id = "space-forbidden", name = "Forbidden Space")),
            savedAt = System.currentTimeMillis(),
        )
        val store = TestCloudStore(initialCloudJson = Json.encodeToString(CloudSessionRecord.serializer(), session))
        val api = FakeCloudGatewayApi()
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { rec, mux, ack ->
                    FakeCloudTransport(
                        rec,
                        mux,
                        ack,
                        hostResponder(),
                        onConnectAttempt = { _, _ ->
                            throw CloudGatewayForbiddenException("无权访问该云端空间", "RBAC_SPACE_ACCESS_DENIED")
                        },
                    )
                }
            }
        }
        try {
            withContext(dispatcher) { vm.connectCloudSpace("space-forbidden") }
            await(5_000L) { !vm.connecting && vm.cloudAuthError.isNotBlank() }

            assertEquals(0, api.refreshCalls)
            assertFalse(vm.isCloudConnected)
            assertEquals(Route.Connect, vm.route)
            assertTrue(vm.cloudAuthError.contains("无权"))
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun switchCloudSpaceHotReusesWsIncrementsUiOwnerEpochAndIsolatesCaches() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        val api = FakeCloudGatewayApi()
        val transports = mutableListOf<FakeCloudTransport>()
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { session, mux, ack ->
                    FakeCloudTransport(session, mux, ack, hostResponder()).also { transports += it }
                }
            }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudToken("self.wisle.example", "jwt-token-1", spaceId = "space-1", autoConnect = true)
            }
            await(5_000L) { vm.isCloudConnected && vm.chat.sessionId == "cloud-s1" && !vm.chat.loading }
            val epochBefore = vm.uiOwnerEpoch
            val serverBefore = vm.selectedServer
            ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.putFormState("$serverBefore/inst", "k", obj("x" to 1))

            withContext(dispatcher) { vm.switchCloudSpace("space-2") }
            await(5_000L) { vm.chat.sessionId == "cloud-s2" && !vm.chat.loading }

            assertEquals(1, transports.size)
            assertNotEquals(epochBefore, vm.uiOwnerEpoch)
            assertNotEquals(serverBefore, vm.selectedServer)
            assertNull(ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.getFormState("$serverBefore/inst", "k"))
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun startupCloudAutoConnectTimeoutSetsCloudHintWithoutGlobalErrorAndClearsOnSignOut() = runVmTest { dispatcher, await ->
        val session = CloudSessionRecord(
            serverOrigin = OFFICIAL_WISLE_CLOUD_URL,
            accessToken = "jwt-valid",
            refreshToken = "refresh-1",
            activeSpaceId = "space-1",
            spaces = listOf(CloudSpaceSummary(id = "space-1", name = "Personal Space")),
            savedAt = System.currentTimeMillis(),
        )
        val store = TestCloudStore(initialCloudJson = Json.encodeToString(CloudSessionRecord.serializer(), session))
        val api = FakeCloudGatewayApi()
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { rec, mux, ack ->
                    FakeCloudTransport(
                        rec,
                        mux,
                        ack,
                        hostResponder(),
                        onConnectAttempt = { _, _ ->
                            withTimeout(20) { delay(5_000) }
                        },
                    )
                }
            }
        }
        try {
            withContext(dispatcher) { vm.start() }
            await(5_000L) { !vm.connecting && vm.cloudConnectionHint.isNotBlank() }

            assertEquals(Route.Connect, vm.route)
            assertFalse(vm.autoConnecting)
            assertEquals("", vm.error)
            assertEquals("", vm.connectionStatus)
            assertEquals("连接不上", vm.cloudConnectionHint)

            withContext(dispatcher) { vm.connectCloudSpace("space-1") }
            await(5_000L) { !vm.connecting && vm.error.isNotBlank() }

            assertTrue(vm.error.contains("超时"))
            assertFalse(vm.error.contains("Timed out"))
            assertEquals("连接不上", vm.cloudConnectionHint)

            withContext(dispatcher) { vm.signOutCloud() }
            await(5_000L) { vm.cloudSession == null }

            assertEquals("", vm.error)
            assertEquals("", vm.cloudConnectionHint)
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }
}
