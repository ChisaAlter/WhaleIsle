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
        override var cloudLinkedServersJson: String = ""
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
        private var spaces: List<CloudSpaceSummary> = listOf(
            CloudSpaceSummary(
                id = "space-1",
                name = "Personal Space",
                kind = "personal",
                role = "owner",
                ownerUserId = "u-tok",
                sandboxConfigAllowed = true,
            ),
            CloudSpaceSummary(
                id = "space-2",
                name = "Team Lab",
                kind = "team",
                role = "admin",
                ownerUserId = "u-owner-other",
                sandboxConfigAllowed = true,
            ),
        ),
        private val providers: List<CloudAuthProvider> = listOf(
            CloudAuthProvider(id = "github", name = "GitHub", kind = "oauth2", startUrl = "/api/v1/auth/external/github/start"),
        ),
        private val externalStartUrl: String = "https://github.com/login/oauth/authorize?state=android_s1",
        private val userIdForToken: (String) -> String = { "u-tok" },
    ) : CloudGatewayApi {
        var passwordLogins = 0
        var tokenLogins = 0
        var logoutCalls = 0
        var billingCalls = 0
        var redeemCalls = 0
        var sandboxConfigCalls = 0
        var refreshCalls = 0
        val recordedRedeemSpaceIds = mutableListOf<String>()
        var nextRefreshFailure: Throwable? = null
        var nextBillingFailure: Throwable? = null
        var nextRedeemFailure: Throwable? = null
        var nextSandboxConfigFailure: Throwable? = null
        var billingSpaceOverride: String? = null
        var subscriptionSummary: CloudSubscriptionSummary? = null
        var onBillingFetch: (suspend (accessToken: String, spaceId: String) -> CloudBillingSummary?)? = null
        var onRedeemCall: (suspend (accessToken: String, code: String, spaceId: String) -> CloudRedeemResult?)? = null
        var onSandboxConfigCall: (suspend (accessToken: String, spaceId: String, machineSize: String) -> CloudSpaceSummary?)? = null
        var onLoginWithToken: (suspend (accessToken: String, spaceId: String) -> CloudSessionRecord?)? = null
        var linkedServersEnabled: Boolean = true
        val linkedServersDb = mutableListOf<CloudLinkedServer>()
        var onFetchLinkedServers: (suspend (serverUrl: String, accessToken: String) -> CloudLinkedServersList?)? = null
        val externalAuthProvidersRequested = mutableListOf<Pair<String, String>>()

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
        ): CloudExternalAuthStart {
            externalAuthProvidersRequested += serverUrl to provider
            return CloudExternalAuthStart(
                provider = provider,
                name = if (provider == "wisle") "Wisle" else "GitHub",
                kind = "oidc",
                authorizeUrl = CloudGatewayClient.validateSafeExternalHttpUrl(externalStartUrl),
                state = "android_s1",
            )
        }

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
            onBillingFetch?.invoke(accessToken, spaceId)?.let { return it }
            return CloudBillingSummary(
                account = CloudBillingAccount(
                    accountId = "acct_1",
                    ownerUserId = "usr-1",
                    balanceCents = 2450L,
                    currency = "USD",
                    quotaLimitCents = 5000L,
                    usedThisPeriodCents = 1200L,
                    status = "active",
                    subscription = subscriptionSummary,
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

        override suspend fun redeemSubscriptionCode(
            serverUrl: String,
            accessToken: String,
            code: String,
            spaceId: String,
        ): CloudRedeemResult {
            redeemCalls++
            recordedRedeemSpaceIds += spaceId
            nextRedeemFailure?.let { throw it }
            onRedeemCall?.invoke(accessToken, code, spaceId)?.let { return it }
            val nextSub = CloudSubscriptionSummary(
                subscriptionId = "sub_pro",
                ownerUserId = "usr-1",
                planId = "pro",
                planName = "Pro",
                status = "active",
                billingCycle = "monthly",
                source = "redemption_code",
                includedComputeMinutes = 18000L,
                usedComputeMinutes = 0L,
                remainingComputeMinutes = 18000L,
                currentPeriodStartMs = 1_700_000_000_000L,
                currentPeriodEndMs = 1_702_592_000_000L,
                activeSandboxes = 1,
                maxConcurrentSandboxes = 1,
                allowedMachineSizes = listOf("s_1c2g", "m_2c4g"),
                defaultMachineSize = "s_1c2g",
                sandboxDiskGb = 20,
                bundleStorageGb = 5,
                allowCloudSandbox = true,
                allowHandoff = true,
                allowBundleSync = true,
                maxSyncedCredentials = 100,
                enforcementEnabled = true,
            )
            subscriptionSummary = nextSub
            return CloudRedeemResult(
                subscription = nextSub,
                redemption = obj("id" to "red_1", "planId" to "pro"),
            )
        }

        override suspend fun updateSpaceSandboxConfig(
            serverUrl: String,
            accessToken: String,
            spaceId: String,
            machineSize: String,
        ): CloudSpaceSummary {
            sandboxConfigCalls++
            nextSandboxConfigFailure?.let { throw it }
            onSandboxConfigCall?.invoke(accessToken, spaceId, machineSize)?.let { return it }
            val target = spaces.find { it.id == spaceId }
                ?: CloudSpaceSummary(id = spaceId, name = spaceId, kind = "personal", role = "owner")
            val updated = target.copy(sandboxMachineSize = machineSize)
            spaces = spaces.map { if (it.id == spaceId) updated else it }
            return updated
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
            onLoginWithToken?.invoke(accessToken, spaceId)?.let { return it }
            val origin = CloudGatewayClient.normalizeServerUrl(serverUrl)
            val resolvedSpace = spaceId.ifBlank { spaces.first().id }
            return CloudSessionRecord(
                serverOrigin = origin,
                serverMode = if (origin == OFFICIAL_WISLE_CLOUD_URL) "official" else "self-hosted",
                serverDisplayName = info.displayName,
                serverId = info.serverId,
                accessToken = accessToken,
                activeSpaceId = resolvedSpace,
                user = CloudUserSummary(id = userIdForToken(accessToken), username = "token-user", displayName = "Token User"),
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

        override suspend fun fetchLinkedServers(serverUrl: String, accessToken: String): CloudLinkedServersList {
            onFetchLinkedServers?.invoke(serverUrl, accessToken)?.let { return it }
            return CloudLinkedServersList(
                enabled = linkedServersEnabled,
                issuer = if (linkedServersEnabled) serverUrl else null,
                servers = if (linkedServersEnabled) linkedServersDb.toList() else emptyList(),
            )
        }

        override suspend fun createLinkedServer(
            serverUrl: String,
            accessToken: String,
            name: String,
            serverOrigin: String,
            oidcProviderId: String,
            allowAnyWisleUser: Boolean,
        ): CloudLinkedServerSecretResult {
            val cleanOrigin = CloudGatewayClient.validateLinkedServerOrigin(serverOrigin)
            val created = CloudLinkedServer(
                id = "ls_and_${linkedServersDb.size + 1}",
                name = name.trim(),
                serverOrigin = cleanOrigin,
                oidcProviderId = oidcProviderId,
                oidcClientId = "woc_and_1",
                redirectUri = "$cleanOrigin/api/v1/auth/external/$oidcProviderId/callback",
                allowAnyWisleUser = allowAnyWisleUser,
                createdAtMs = 100L,
                updatedAtMs = 100L,
            )
            linkedServersDb.add(created)
            return CloudLinkedServerSecretResult(
                server = created,
                oidcClientSecret = "wos_and_secret_1",
                oidcEnvSnippet = "OIDC_CLIENT_ID=woc_and_1\nOIDC_CLIENT_SECRET=wos_and_secret_1",
                oidcIssuer = serverUrl,
            )
        }

        override suspend fun updateLinkedServer(
            serverUrl: String,
            accessToken: String,
            id: String,
            name: String?,
            serverId: String?,
            allowAnyWisleUser: Boolean?,
        ): CloudLinkedServer {
            val existing = linkedServersDb.first { it.id == id }
            val updated = existing.copy(
                name = name ?: existing.name,
                serverId = serverId ?: existing.serverId,
                allowAnyWisleUser = allowAnyWisleUser ?: existing.allowAnyWisleUser,
                updatedAtMs = existing.updatedAtMs + 1,
            )
            val idx = linkedServersDb.indexOfFirst { it.id == id }
            linkedServersDb[idx] = updated
            return updated
        }

        override suspend fun rotateLinkedServerSecret(serverUrl: String, accessToken: String, id: String): CloudLinkedServerSecretResult {
            val existing = linkedServersDb.first { it.id == id }
            return CloudLinkedServerSecretResult(
                server = existing,
                oidcClientSecret = "wos_and_secret_rotated",
                oidcEnvSnippet = "OIDC_CLIENT_ID=woc_and_1\nOIDC_CLIENT_SECRET=wos_and_secret_rotated",
                oidcIssuer = serverUrl,
            )
        }

        override suspend fun deleteLinkedServer(serverUrl: String, accessToken: String, id: String) {
            linkedServersDb.removeAll { it.id == id }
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

    @Test
    fun subscriptionRedeemAndSpaceSandboxConfigUpdateViewModelStateAndPersist() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        val api = FakeCloudGatewayApi().apply {
            subscriptionSummary = CloudSubscriptionSummary(
                subscriptionId = "sub_free",
                ownerUserId = "usr-1",
                planId = "free",
                planName = "Free",
                status = "active",
                includedComputeMinutes = 0L,
                remainingComputeMinutes = 0L,
                maxConcurrentSandboxes = 0,
                enforcementEnabled = true,
            )
        }
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply { cloudApi = api }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-token-1", spaceId = "space-1", autoConnect = false)
            }
            await(5_000L) { vm.cloudBillingSummary != null && !vm.cloudBillingBusy }
            val freeSummary = vm.cloudBillingSummary!!
            val freeLine = ai.deepseek.harness.mobile.ui.formatBillingSummaryLine(freeSummary)
            assertTrue(freeLine.contains("Free"))
            assertTrue(freeLine.contains("0 分钟"))
            assertTrue(freeLine.contains("$24.50"))

            // Blank code validation sets error without hitting API
            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("   ") }
            assertEquals(0, api.redeemCalls)
            assertTrue(vm.cloudRedeemError.contains("兑换码"))

            // API error surfaces clean feedback
            api.nextRedeemFailure = CloudApiException("该兑换码已使用", "CODE_ALREADY_REDEEMED", 409, false)
            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("USED-CODE") }
            await(5_000L) { !vm.cloudRedeemBusy && vm.cloudRedeemError.isNotBlank() }
            assertEquals(1, api.redeemCalls)
            assertTrue(vm.cloudRedeemError.contains("已使用"))

            // Successful redeem updates billing summary & message (owned space passes spaceId)
            api.nextRedeemFailure = null
            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("WISLE-PRO-30D") }
            await(5_000L) { !vm.cloudRedeemBusy && vm.cloudRedeemMessage.isNotBlank() }
            assertEquals("", vm.cloudRedeemError)
            assertEquals("space-1", api.recordedRedeemSpaceIds.last())
            assertTrue(vm.cloudRedeemMessage.contains("Pro"))
            val proSummary = vm.cloudBillingSummary!!
            assertEquals("pro", proSummary.account.subscription?.planId)
            val proLine = ai.deepseek.harness.mobile.ui.formatBillingSummaryLine(proSummary)
            assertTrue(proLine.contains("Pro"))
            assertTrue(proLine.contains("18000 分钟"))
            assertTrue(proLine.contains("1C/2G 300h"))
            assertTrue(proLine.contains("2C/4G 150h"))

            // Switching to non-owner admin space omits spaceId on redeem (personal account redeem)
            withContext(dispatcher) { vm.switchCloudSpace("space-2") }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-2" && !vm.cloudBillingBusy }
            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("WISLE-PERSONAL-30D") }
            await(5_000L) { !vm.cloudRedeemBusy && vm.cloudRedeemMessage.isNotBlank() }
            assertEquals("", api.recordedRedeemSpaceIds.last())
            withContext(dispatcher) { vm.switchCloudSpace("space-1") }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-1" && !vm.cloudBillingBusy }

            // Successful sandbox machine size update persists to cloudSession + store
            withContext(dispatcher) { vm.updateCloudSpaceSandboxConfig("m_2c4g", "space-1") }
            await(5_000L) { !vm.cloudSandboxConfigBusy && vm.cloudSandboxConfigMessage.isNotBlank() }
            assertEquals("", vm.cloudSandboxConfigError)
            assertTrue(vm.cloudSandboxConfigMessage.contains("2C/4G"))
            assertEquals("m_2c4g", vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxMachineSize)
            assertTrue(store.cloudSessionJson.contains("m_2c4g"))

            // 403 error surfaces cleanly without mutating stored size
            api.nextSandboxConfigFailure = CloudApiException("仅空间管理员可调整", "AUTH_FORBIDDEN", 403, false)
            withContext(dispatcher) { vm.updateCloudSpaceSandboxConfig("s_1c2g", "space-1") }
            await(5_000L) { !vm.cloudSandboxConfigBusy && vm.cloudSandboxConfigError.isNotBlank() }
            assertTrue(vm.cloudSandboxConfigError.contains("管理员"))
            assertEquals("m_2c4g", vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxMachineSize)
        } finally {
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun staleBillingRedeemAndSandboxResponsesAreIgnoredAcrossSameServerAccountAndSpaceSwitches() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        val aBillingStarted = CompletableDeferred<Unit>()
        val aBillingGate = CompletableDeferred<Unit>()
        val aRedeemStarted = CompletableDeferred<Unit>()
        val aRedeemGate = CompletableDeferred<Unit>()
        val aSandboxStarted = CompletableDeferred<Unit>()
        val aSandboxGate = CompletableDeferred<Unit>()
        val bRedeemStarted = CompletableDeferred<Unit>()
        val bRedeemGate = CompletableDeferred<Unit>()

        val api = FakeCloudGatewayApi(
            spaces = listOf(
                CloudSpaceSummary(id = "space-a", name = "A Space", kind = "personal", role = "owner", ownerUserId = "u-a", sandboxConfigAllowed = true),
                CloudSpaceSummary(id = "space-b", name = "B Space", kind = "personal", role = "owner", ownerUserId = "u-b", sandboxConfigAllowed = true),
            ),
            userIdForToken = { tok -> if (tok == "jwt-a") "u-a" else "u-b" },
        ).apply {
            onBillingFetch = { token, spaceId ->
                if (token == "jwt-a") {
                    aBillingStarted.complete(Unit)
                    aBillingGate.await()
                    CloudBillingSummary(
                        account = CloudBillingAccount(
                            accountId = "acct_a",
                            ownerUserId = "u-a",
                            balanceCents = 100L,
                            subscription = CloudSubscriptionSummary(subscriptionId = "sub_a", ownerUserId = "u-a", planId = "free", planName = "Free"),
                        ),
                        spaceId = spaceId,
                    )
                } else {
                    CloudBillingSummary(
                        account = CloudBillingAccount(
                            accountId = "acct_b",
                            ownerUserId = "u-b",
                            balanceCents = 9000L,
                            subscription = CloudSubscriptionSummary(subscriptionId = "sub_b", ownerUserId = "u-b", planId = "max", planName = "Max", includedComputeMinutes = 60000L, remainingComputeMinutes = 60000L),
                        ),
                        spaceId = spaceId,
                    )
                }
            }
            onRedeemCall = { token, _, _ ->
                if (token == "jwt-a") {
                    aRedeemStarted.complete(Unit)
                    aRedeemGate.await()
                    CloudRedeemResult(
                        subscription = CloudSubscriptionSummary(subscriptionId = "sub_a_pro", ownerUserId = "u-a", planId = "pro", planName = "Pro-A"),
                        redemption = obj("id" to "red_a"),
                    )
                } else {
                    bRedeemStarted.complete(Unit)
                    bRedeemGate.await()
                    CloudRedeemResult(
                        subscription = CloudSubscriptionSummary(subscriptionId = "sub_b_max", ownerUserId = "u-b", planId = "max", planName = "Max-B", includedComputeMinutes = 60000L, remainingComputeMinutes = 60000L),
                        redemption = obj("id" to "red_b"),
                    )
                }
            }
            onSandboxConfigCall = { token, spaceId, machineSize ->
                if (token == "jwt-a") {
                    aSandboxStarted.complete(Unit)
                    aSandboxGate.await()
                }
                CloudSpaceSummary(id = spaceId, name = spaceId, kind = "personal", role = "owner", ownerUserId = if (token == "jwt-a") "u-a" else "u-b", sandboxMachineSize = machineSize)
            }
        }
        val vm = withContext(dispatcher) { DshViewModel(store).apply { cloudApi = api } }
        try {
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-a", spaceId = "space-a", autoConnect = false)
            }
            withTimeout(5_000L) { aBillingStarted.await() }

            withContext(dispatcher) {
                vm.redeemCloudSubscriptionCode("CODE-A", "space-a")
                vm.updateCloudSpaceSandboxConfig("m_2c4g", "space-a")
            }
            withTimeout(5_000L) {
                aRedeemStarted.await()
                aSandboxStarted.await()
            }

            // Switch to account B on the SAME Wisle server before A's operations finish
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-b", spaceId = "space-b", autoConnect = false)
            }
            await(5_000L) { vm.cloudSession?.user?.id == "u-b" && vm.cloudBillingSummary?.account?.balanceCents == 9000L && !vm.cloudBillingBusy }

            // Start B's redeem so cloudRedeemBusy is true
            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("CODE-B", "space-b") }
            withTimeout(5_000L) { bRedeemStarted.await() }
            assertTrue(vm.cloudRedeemBusy)

            // Now complete all stale A operations
            aBillingGate.complete(Unit)
            aRedeemGate.complete(Unit)
            aSandboxGate.complete(Unit)
            withContext(dispatcher) { yield() }

            // B's state and active busy flag remain intact
            assertEquals("u-b", vm.cloudSession?.user?.id)
            assertEquals(9000L, vm.cloudBillingSummary?.account?.balanceCents)
            assertEquals("max", vm.cloudBillingSummary?.account?.subscription?.planId)
            assertEquals("", vm.cloudRedeemMessage)
            assertEquals("", vm.cloudSandboxConfigMessage)
            assertTrue(vm.cloudRedeemBusy)
            assertEquals("s_1c2g", vm.cloudSession?.spaces?.find { it.id == "space-a" }?.sandboxMachineSize)

            // Release B's redeem -> succeeds cleanly
            bRedeemGate.complete(Unit)
            await(5_000L) { !vm.cloudRedeemBusy && vm.cloudRedeemMessage.isNotBlank() }
            assertTrue(vm.cloudRedeemMessage.contains("Max"))
        } finally {
            aBillingGate.complete(Unit)
            aRedeemGate.complete(Unit)
            aSandboxGate.complete(Unit)
            bRedeemGate.complete(Unit)
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun postRedeemRefreshesSpacesPreservesSharedBillingAndPreventsAccountSpaceRollback() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        var ownUnlocked = false
        val slowFreeStarted = CompletableDeferred<Unit>()
        val slowFreeGate = CompletableDeferred<Unit>()
        var blockNextSpace1Billing = false
        val slowAccountRefreshStarted = CompletableDeferred<Unit>()
        val slowAccountRefreshGate = CompletableDeferred<Unit>()
        var deferAccountRefresh = false

        val api = FakeCloudGatewayApi(
            spaces = listOf(
                CloudSpaceSummary(
                    id = "space-1",
                    name = "Owned Space",
                    kind = "personal",
                    role = "owner",
                    ownerUserId = "u-tok",
                    sandboxConfigAllowed = false,
                ),
                CloudSpaceSummary(
                    id = "space-2",
                    name = "Shared Space",
                    kind = "team",
                    role = "admin",
                    ownerUserId = "u-owner-other",
                    sandboxConfigAllowed = true,
                ),
            ),
        ).apply {
            onLoginWithToken = { token, spaceId ->
                if (deferAccountRefresh) {
                    deferAccountRefresh = false
                    slowAccountRefreshStarted.complete(Unit)
                    slowAccountRefreshGate.await()
                }
                CloudSessionRecord(
                    serverOrigin = CloudGatewayClient.normalizeServerUrl(OFFICIAL_WISLE_CLOUD_URL),
                    serverMode = "official",
                    serverDisplayName = "Wisle Cloud Official",
                    serverId = "wisle-official",
                    accessToken = token,
                    activeSpaceId = spaceId.ifBlank { "space-1" },
                    user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                    spaces = listOf(
                        CloudSpaceSummary(
                            id = "space-1",
                            name = "Owned Space",
                            kind = "personal",
                            role = "owner",
                            ownerUserId = "u-tok",
                            sandboxMachineSize = "s_1c2g",
                            sandboxConfigAllowed = ownUnlocked,
                        ),
                        CloudSpaceSummary(
                            id = "space-2",
                            name = "Shared Space",
                            kind = "team",
                            role = "admin",
                            ownerUserId = "u-owner-other",
                            sandboxConfigAllowed = true,
                        ),
                    ),
                    savedAt = System.currentTimeMillis(),
                )
            }
            onBillingFetch = { _, spaceId ->
                if (spaceId == "space-2") {
                    CloudBillingSummary(
                        account = CloudBillingAccount(
                            accountId = "acct_shared",
                            ownerUserId = "u-owner-other",
                            balanceCents = 2222L,
                            subscription = CloudSubscriptionSummary(
                                subscriptionId = "sub_shared",
                                ownerUserId = "u-owner-other",
                                planId = "free",
                                planName = "Free",
                                enforcementEnabled = true,
                            ),
                        ),
                        spaceId = "space-2",
                    )
                } else if (blockNextSpace1Billing) {
                    blockNextSpace1Billing = false
                    slowFreeStarted.complete(Unit)
                    slowFreeGate.await()
                    CloudBillingSummary(
                        account = CloudBillingAccount(
                            accountId = "acct_1",
                            ownerUserId = "u-tok",
                            balanceCents = 100L,
                            subscription = CloudSubscriptionSummary(
                                subscriptionId = "sub_old_free",
                                ownerUserId = "u-tok",
                                planId = "free",
                                planName = "Free",
                            ),
                        ),
                        spaceId = "space-1",
                    )
                } else {
                    val plan = if (ownUnlocked) "pro" else "free"
                    CloudBillingSummary(
                        account = CloudBillingAccount(
                            accountId = "acct_1",
                            ownerUserId = "u-tok",
                            balanceCents = 3333L,
                            subscription = CloudSubscriptionSummary(
                                subscriptionId = "sub_$plan",
                                ownerUserId = "u-tok",
                                planId = plan,
                                planName = if (ownUnlocked) "Pro" else "Free",
                                includedComputeMinutes = if (ownUnlocked) 18000L else 0L,
                                remainingComputeMinutes = if (ownUnlocked) 18000L else 0L,
                            ),
                        ),
                        spaceId = "space-1",
                    )
                }
            }
            onRedeemCall = { _, _, spaceId ->
                if (spaceId == "space-1") ownUnlocked = true
                CloudRedeemResult(
                    subscription = CloudSubscriptionSummary(
                        subscriptionId = "sub_pro",
                        ownerUserId = "u-tok",
                        planId = "pro",
                        planName = "Pro",
                        includedComputeMinutes = 18000L,
                        remainingComputeMinutes = 18000L,
                        enforcementEnabled = true,
                    ),
                    redemption = obj("id" to "red_new", "planId" to "pro"),
                )
            }
        }
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { rec, mux, ack -> FakeCloudTransport(rec, mux, ack, hostResponder()) }
            }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-1", spaceId = "space-2", autoConnect = false)
            }
            await(5_000L) { vm.cloudBillingSummary?.spaceId == "space-2" && !vm.cloudBillingBusy }

            // P2-2: redeeming on a non-owner shared space omits spaceId, shows personal hint, and does NOT clobber Free billing
            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("WISLE-PRO-SHARE") }
            await(5_000L) { !vm.cloudRedeemBusy && vm.cloudRedeemMessage.isNotBlank() }
            assertEquals("", api.recordedRedeemSpaceIds.last())
            assertTrue(vm.cloudRedeemMessage.contains("个人账户"))
            assertEquals("free", vm.cloudBillingSummary?.account?.subscription?.planId)

            // Switch to owned space-1
            withContext(dispatcher) { vm.switchCloudSpace("space-1") }
            await(5_000L) { vm.cloudBillingSummary?.spaceId == "space-1" && !vm.cloudBillingBusy }
            assertEquals(false, vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxConfigAllowed)

            // P2-4 + P2-3: slow pre-redeem Free billing completes AFTER owned redeem -> Pro billing preserved & space sandboxConfigAllowed unlocked
            blockNextSpace1Billing = true
            withContext(dispatcher) { vm.refreshCloudBilling("space-1") }
            withTimeout(5_000L) { slowFreeStarted.await() }

            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("WISLE-PRO-OWN") }
            await(5_000L) { !vm.cloudRedeemBusy && vm.cloudRedeemMessage.isNotBlank() }
            assertEquals("space-1", api.recordedRedeemSpaceIds.last())
            assertEquals(true, vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxConfigAllowed)
            assertEquals("pro", vm.cloudBillingSummary?.account?.subscription?.planId)

            slowFreeGate.complete(Unit)
            withContext(dispatcher) { yield() }
            assertEquals("pro", vm.cloudBillingSummary?.account?.subscription?.planId)

            // P2-5: concurrent switchCloudSpace during refreshCloudAccount must NOT roll back activeSpaceId to space-1
            deferAccountRefresh = true
            withContext(dispatcher) { vm.refreshCloudAccount() }
            withTimeout(5_000L) { slowAccountRefreshStarted.await() }
            withContext(dispatcher) { vm.switchCloudSpace("space-2") }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-2" && vm.cloudBillingSummary?.spaceId == "space-2" && !vm.cloudBillingBusy }

            slowAccountRefreshGate.complete(Unit)
            withContext(dispatcher) { yield() }
            assertEquals("space-2", vm.cloudSession?.activeSpaceId)
            assertEquals("space-2", vm.cloudBillingSummary?.spaceId)
            assertEquals(2222L, vm.cloudBillingSummary?.account?.balanceCents)

            // P2-4 connectCloudSpace to another Space resets stale Space billing & loads target Space billing
            withContext(dispatcher) { vm.connectCloudSpace("space-1") }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-1" && vm.cloudBillingSummary?.spaceId == "space-1" && !vm.cloudBillingBusy }
            assertEquals("space-1", vm.cloudBillingSummary?.spaceId)
            assertEquals(3333L, vm.cloudBillingSummary?.account?.balanceCents)
        } finally {
            slowFreeGate.complete(Unit)
            slowAccountRefreshGate.complete(Unit)
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun concurrentSpaceSwitchDuringRedeemRefreshesSpacesAndUnifiedAccountSeqPreventsStaleOverwrite() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        var ownUnlocked = false
        val redeemStarted = CompletableDeferred<Unit>()
        val redeemGate = CompletableDeferred<Unit>()
        val staleRefreshStarted = CompletableDeferred<Unit>()
        val staleRefreshGate = CompletableDeferred<Unit>()
        var blockNextRedeem = false
        var blockNextStaleRefresh = false

        val api = FakeCloudGatewayApi(
            spaces = listOf(
                CloudSpaceSummary(
                    id = "space-1",
                    name = "Owned Space",
                    kind = "personal",
                    role = "owner",
                    ownerUserId = "u-tok",
                    sandboxConfigAllowed = false,
                ),
                CloudSpaceSummary(
                    id = "space-2",
                    name = "Shared Space",
                    kind = "team",
                    role = "admin",
                    ownerUserId = "u-owner-other",
                    sandboxConfigAllowed = true,
                ),
            ),
        ).apply {
            onLoginWithToken = { token, spaceId ->
                if (blockNextStaleRefresh) {
                    blockNextStaleRefresh = false
                    staleRefreshStarted.complete(Unit)
                    staleRefreshGate.await()
                    CloudSessionRecord(
                        serverOrigin = CloudGatewayClient.normalizeServerUrl(OFFICIAL_WISLE_CLOUD_URL),
                        serverMode = "official",
                        serverDisplayName = "Wisle Cloud Official",
                        serverId = "wisle-official",
                        accessToken = token,
                        activeSpaceId = spaceId.ifBlank { "space-1" },
                        user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                        spaces = listOf(
                            CloudSpaceSummary(
                                id = "space-1",
                                name = "Stale Old Space",
                                kind = "personal",
                                role = "owner",
                                ownerUserId = "u-tok",
                                sandboxConfigAllowed = false,
                            ),
                            CloudSpaceSummary(
                                id = "space-2",
                                name = "Shared Space",
                                kind = "team",
                                role = "admin",
                                ownerUserId = "u-owner-other",
                                sandboxConfigAllowed = true,
                            ),
                        ),
                        savedAt = System.currentTimeMillis(),
                    )
                } else {
                    CloudSessionRecord(
                        serverOrigin = CloudGatewayClient.normalizeServerUrl(OFFICIAL_WISLE_CLOUD_URL),
                        serverMode = "official",
                        serverDisplayName = "Wisle Cloud Official",
                        serverId = "wisle-official",
                        accessToken = token,
                        activeSpaceId = spaceId.ifBlank { "space-1" },
                        user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                        spaces = listOf(
                            CloudSpaceSummary(
                                id = "space-1",
                                name = "Owned Space",
                                kind = "personal",
                                role = "owner",
                                ownerUserId = "u-tok",
                                sandboxConfigAllowed = ownUnlocked,
                            ),
                            CloudSpaceSummary(
                                id = "space-2",
                                name = "Shared Space",
                                kind = "team",
                                role = "admin",
                                ownerUserId = "u-owner-other",
                                sandboxConfigAllowed = true,
                            ),
                        ),
                        savedAt = System.currentTimeMillis(),
                    )
                }
            }
            onBillingFetch = { _, spaceId ->
                CloudBillingSummary(
                    account = CloudBillingAccount(
                        accountId = "acct_1",
                        ownerUserId = if (spaceId == "space-2") "u-owner-other" else "u-tok",
                        balanceCents = if (spaceId == "space-2") 200L else 100L,
                        subscription = CloudSubscriptionSummary(
                            subscriptionId = if (spaceId == "space-2") "sub_team" else "sub_own",
                            planId = if (spaceId == "space-1" && ownUnlocked) "pro" else "free",
                            planName = if (spaceId == "space-1" && ownUnlocked) "Pro" else "Free",
                        ),
                    ),
                    spaceId = spaceId,
                )
            }
            onRedeemCall = { _, _, spaceId ->
                if (blockNextRedeem) {
                    blockNextRedeem = false
                    redeemStarted.complete(Unit)
                    redeemGate.await()
                }
                if (spaceId == "space-1") ownUnlocked = true
                CloudRedeemResult(
                    subscription = CloudSubscriptionSummary(subscriptionId = "sub_pro", ownerUserId = "u-tok", planId = "pro", planName = "Pro"),
                    redemption = obj("id" to "red_x", "planId" to "pro", "action" to "activate"),
                )
            }
        }
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { rec, mux, ack -> FakeCloudTransport(rec, mux, ack, hostResponder()) }
            }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-race", spaceId = "space-1", autoConnect = false)
            }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-1" && !vm.cloudBillingBusy }

            // P2-3: start redeem on space-1, switch to space-2 mid-flight -> spaces STILL refresh while activeSpaceId stays space-2
            blockNextRedeem = true
            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("WISLE-CONCURRENT", "space-1") }
            withTimeout(5_000L) { redeemStarted.await() }
            withContext(dispatcher) { vm.switchCloudSpace("space-2") }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-2" && !vm.cloudBillingBusy }

            redeemGate.complete(Unit)
            await(5_000L) { vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxConfigAllowed == true && !vm.cloudBillingBusy }
            assertEquals("space-2", vm.cloudSession?.activeSpaceId)
            assertEquals("space-2", vm.cloudBillingSummary?.spaceId)
            assertEquals("", vm.cloudRedeemMessage)

            // P2-2 unified cloudAccountRefreshSeq: slow manual refreshCloudAccount returning sandboxConfigAllowed=false must NOT overwrite post-redeem spaces
            withContext(dispatcher) { vm.switchCloudSpace("space-1") }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-1" && !vm.cloudBillingBusy }
            blockNextStaleRefresh = true
            withContext(dispatcher) { vm.refreshCloudAccount() }
            withTimeout(5_000L) { staleRefreshStarted.await() }

            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("WISLE-NEWER", "space-1") }
            await(5_000L) { !vm.cloudRedeemBusy && vm.cloudRedeemMessage.isNotBlank() }
            assertEquals(true, vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxConfigAllowed)

            staleRefreshGate.complete(Unit)
            withContext(dispatcher) { yield() }
            assertEquals(true, vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxConfigAllowed)
            assertEquals("Owned Space", vm.cloudSession?.spaces?.find { it.id == "space-1" }?.name)
        } finally {
            redeemGate.complete(Unit)
            staleRefreshGate.complete(Unit)
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun manualRefreshNeverStuckWithRedeemInFlightAuthMeSurvivesSpaceSwitchAndPatchBeatsStaleMe() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        var ownUnlocked = false
        var currentSize = "s_1c2g"
        val manualMeStarted = CompletableDeferred<Unit>()
        val manualMeGate = CompletableDeferred<Unit>()
        val postRedeemMeStarted = CompletableDeferred<Unit>()
        val postRedeemMeGate = CompletableDeferred<Unit>()
        var mode = "normal"

        val api = FakeCloudGatewayApi(
            spaces = listOf(
                CloudSpaceSummary(
                    id = "space-1",
                    name = "Owned Space",
                    kind = "personal",
                    role = "owner",
                    ownerUserId = "u-tok",
                    sandboxMachineSize = "s_1c2g",
                    sandboxConfigAllowed = false,
                ),
                CloudSpaceSummary(
                    id = "space-2",
                    name = "Shared Space",
                    kind = "team",
                    role = "admin",
                    ownerUserId = "u-owner-other",
                    sandboxMachineSize = "s_1c2g",
                    sandboxConfigAllowed = true,
                ),
            ),
        ).apply {
            onLoginWithToken = { token, spaceId ->
                when (mode) {
                    "manual_slow_stale" -> {
                        mode = "normal"
                        manualMeStarted.complete(Unit)
                        manualMeGate.await()
                        CloudSessionRecord(
                            serverOrigin = CloudGatewayClient.normalizeServerUrl(OFFICIAL_WISLE_CLOUD_URL),
                            serverMode = "official",
                            serverDisplayName = "Wisle Cloud Official",
                            serverId = "wisle-official",
                            accessToken = token,
                            activeSpaceId = spaceId.ifBlank { "space-1" },
                            user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                            spaces = listOf(
                                CloudSpaceSummary(
                                    id = "space-1",
                                    name = "Owned Space",
                                    kind = "personal",
                                    role = "owner",
                                    ownerUserId = "u-tok",
                                    sandboxMachineSize = "s_1c2g",
                                    sandboxConfigAllowed = false,
                                ),
                                CloudSpaceSummary(
                                    id = "space-2",
                                    name = "Shared Space",
                                    kind = "team",
                                    role = "admin",
                                    ownerUserId = "u-owner-other",
                                    sandboxMachineSize = "s_1c2g",
                                    sandboxConfigAllowed = true,
                                ),
                            ),
                            savedAt = System.currentTimeMillis(),
                        )
                    }
                    "post_redeem_slow" -> {
                        mode = "normal"
                        postRedeemMeStarted.complete(Unit)
                        postRedeemMeGate.await()
                        CloudSessionRecord(
                            serverOrigin = CloudGatewayClient.normalizeServerUrl(OFFICIAL_WISLE_CLOUD_URL),
                            serverMode = "official",
                            serverDisplayName = "Wisle Cloud Official",
                            serverId = "wisle-official",
                            accessToken = token,
                            activeSpaceId = spaceId.ifBlank { "space-1" },
                            user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                            spaces = listOf(
                                CloudSpaceSummary(
                                    id = "space-1",
                                    name = "Owned Space",
                                    kind = "personal",
                                    role = "owner",
                                    ownerUserId = "u-tok",
                                    sandboxMachineSize = currentSize,
                                    sandboxConfigAllowed = ownUnlocked,
                                ),
                                CloudSpaceSummary(
                                    id = "space-2",
                                    name = "Shared Space",
                                    kind = "team",
                                    role = "admin",
                                    ownerUserId = "u-owner-other",
                                    sandboxMachineSize = "s_1c2g",
                                    sandboxConfigAllowed = true,
                                ),
                            ),
                            savedAt = System.currentTimeMillis(),
                        )
                    }
                    else -> {
                        CloudSessionRecord(
                            serverOrigin = CloudGatewayClient.normalizeServerUrl(OFFICIAL_WISLE_CLOUD_URL),
                            serverMode = "official",
                            serverDisplayName = "Wisle Cloud Official",
                            serverId = "wisle-official",
                            accessToken = token,
                            activeSpaceId = spaceId.ifBlank { "space-1" },
                            user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                            spaces = listOf(
                                CloudSpaceSummary(
                                    id = "space-1",
                                    name = "Owned Space",
                                    kind = "personal",
                                    role = "owner",
                                    ownerUserId = "u-tok",
                                    sandboxMachineSize = currentSize,
                                    sandboxConfigAllowed = ownUnlocked,
                                ),
                                CloudSpaceSummary(
                                    id = "space-2",
                                    name = "Shared Space",
                                    kind = "team",
                                    role = "admin",
                                    ownerUserId = "u-owner-other",
                                    sandboxMachineSize = "s_1c2g",
                                    sandboxConfigAllowed = true,
                                ),
                            ),
                            savedAt = System.currentTimeMillis(),
                        )
                    }
                }
            }
            onBillingFetch = { _, spaceId ->
                CloudBillingSummary(
                    account = CloudBillingAccount(
                        accountId = "acct_1",
                        ownerUserId = "u-tok",
                        balanceCents = 1000L,
                        subscription = CloudSubscriptionSummary(subscriptionId = "sub_1", planId = if (ownUnlocked) "pro" else "free"),
                    ),
                    spaceId = spaceId,
                )
            }
            onRedeemCall = { _, _, spaceId ->
                if (spaceId == "space-1") ownUnlocked = true
                CloudRedeemResult(
                    subscription = CloudSubscriptionSummary(subscriptionId = "sub_pro", ownerUserId = "u-tok", planId = "pro", planName = "Pro"),
                    redemption = obj("id" to "red_1", "planId" to "pro", "action" to "activate"),
                )
            }
            onSandboxConfigCall = { _, spaceId, machineSize ->
                currentSize = machineSize
                CloudSpaceSummary(
                    id = spaceId,
                    name = "Owned Space",
                    kind = "personal",
                    role = "owner",
                    ownerUserId = "u-tok",
                    sandboxMachineSize = machineSize,
                    sandboxMachineSizeExplicit = true,
                    sandboxConfigAllowed = true,
                )
            }
        }
        val vm = withContext(dispatcher) {
            DshViewModel(store).apply {
                cloudApi = api
                createCloudClient = { rec, mux, ack -> FakeCloudTransport(rec, mux, ack, hostResponder()) }
            }
        }
        try {
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-r4", spaceId = "space-1", autoConnect = false)
            }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-1" && !vm.cloudBillingBusy }

            // P2-1: manual refreshCloudAccount runs concurrently with redeem -> cloudAuthBusy still clears cleanly while stale spaces are ignored
            mode = "manual_slow_stale"
            withContext(dispatcher) { vm.refreshCloudAccount() }
            withTimeout(5_000L) { manualMeStarted.await() }
            assertTrue(vm.cloudAuthBusy)

            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("WISLE-UNLOCK", "space-1") }
            await(5_000L) { !vm.cloudRedeemBusy && vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxConfigAllowed == true }
            assertTrue(vm.cloudAuthBusy)

            manualMeGate.complete(Unit)
            await(5_000L) { !vm.cloudAuthBusy }
            assertEquals(true, vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxConfigAllowed)

            // P2-2: switchCloudSpace while post-redeem /auth/me is in flight STILL writes updated spaces while keeping new activeSpaceId
            ownUnlocked = false
            withContext(dispatcher) {
                vm.updateCloudSpaceSandboxConfig("s_1c2g", "space-1")
            }
            await(5_000L) { !vm.cloudSandboxConfigBusy }
            mode = "post_redeem_slow"
            withContext(dispatcher) { vm.redeemCloudSubscriptionCode("WISLE-SWITCH-ME", "space-1") }
            withTimeout(5_000L) { postRedeemMeStarted.await() }
            assertTrue(ownUnlocked)

            // Switch space while /auth/me is mid-flight (does NOT bump cloudAccountRefreshSeq)
            withContext(dispatcher) { vm.switchCloudSpace("space-2") }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-2" && !vm.cloudBillingBusy }

            postRedeemMeGate.complete(Unit)
            await(5_000L) { vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxConfigAllowed == true && !vm.cloudBillingBusy }
            assertEquals("space-2", vm.cloudSession?.activeSpaceId)

            // P2-3: PATCH sandbox-config protects patched fields per spaceId so an earlier slow /auth/me
            // cannot revert space-1 while still applying space-2 updates from the same /auth/me payload
            withContext(dispatcher) { vm.switchCloudSpace("space-1") }
            await(5_000L) { vm.cloudSession?.activeSpaceId == "space-1" && !vm.cloudBillingBusy }
            currentSize = "s_1c2g"
            val slowPatchRaceGate = CompletableDeferred<Unit>()
            val slowPatchRaceStarted = CompletableDeferred<Unit>()
            val prevOnLogin = api.onLoginWithToken
            try {
                // First seed space-2 with sandboxConfigAllowed = false
                api.onLoginWithToken = { token, spaceId ->
                    CloudSessionRecord(
                        serverOrigin = CloudGatewayClient.normalizeServerUrl(OFFICIAL_WISLE_CLOUD_URL),
                        serverMode = "official",
                        serverDisplayName = "Wisle Cloud Official",
                        serverId = "wisle-official",
                        accessToken = token,
                        activeSpaceId = spaceId.ifBlank { "space-1" },
                        user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                        spaces = listOf(
                            CloudSpaceSummary(id = "space-1", name = "Owned Space", kind = "personal", role = "owner", ownerUserId = "u-tok", sandboxMachineSize = "s_1c2g", sandboxMachineSizeExplicit = false, sandboxConfigAllowed = true),
                            CloudSpaceSummary(id = "space-2", name = "Shared Space", kind = "team", role = "admin", ownerUserId = "u-owner-other", sandboxMachineSize = "s_1c2g", sandboxConfigAllowed = false),
                        ),
                        savedAt = System.currentTimeMillis(),
                    )
                }
                withContext(dispatcher) { vm.refreshCloudAccount() }
                await(5_000L) { !vm.cloudAuthBusy && vm.cloudSession?.spaces?.find { it.id == "space-2" }?.sandboxConfigAllowed == false }

                api.onLoginWithToken = { token, spaceId ->
                    slowPatchRaceStarted.complete(Unit)
                    slowPatchRaceGate.await()
                    CloudSessionRecord(
                        serverOrigin = CloudGatewayClient.normalizeServerUrl(OFFICIAL_WISLE_CLOUD_URL),
                        serverMode = "official",
                        serverDisplayName = "Wisle Cloud Official",
                        serverId = "wisle-official",
                        accessToken = token,
                        activeSpaceId = spaceId.ifBlank { "space-1" },
                        user = CloudUserSummary(id = "u-tok", username = "token-user", displayName = "Token User"),
                        spaces = listOf(
                            CloudSpaceSummary(id = "space-1", name = "Owned Space", kind = "personal", role = "owner", ownerUserId = "u-tok", sandboxMachineSize = "s_1c2g", sandboxMachineSizeExplicit = false, sandboxConfigAllowed = true),
                            CloudSpaceSummary(id = "space-2", name = "Shared Space", kind = "team", role = "admin", ownerUserId = "u-owner-other", sandboxMachineSize = "s_1c2g", sandboxConfigAllowed = true),
                        ),
                        savedAt = System.currentTimeMillis(),
                    )
                }
                mode = "normal"
                withContext(dispatcher) { vm.refreshCloudAccount() }
                withTimeout(5_000L) { slowPatchRaceStarted.await() }

                withContext(dispatcher) { vm.updateCloudSpaceSandboxConfig("m_2c4g", "space-1") }
                await(5_000L) { !vm.cloudSandboxConfigBusy && vm.cloudSession?.spaces?.find { it.id == "space-1" }?.sandboxMachineSize == "m_2c4g" }

                slowPatchRaceGate.complete(Unit)
                await(5_000L) { !vm.cloudAuthBusy }
                val space1 = vm.cloudSession?.spaces?.find { it.id == "space-1" }
                val space2 = vm.cloudSession?.spaces?.find { it.id == "space-2" }
                assertEquals("m_2c4g", space1?.sandboxMachineSize)
                assertEquals(true, space1?.sandboxMachineSizeExplicit)
                assertEquals(true, space2?.sandboxConfigAllowed)
                val persisted = Json { ignoreUnknownKeys = true }.decodeFromString(CloudSessionRecord.serializer(), store.cloudSessionJson)
                assertEquals("m_2c4g", persisted.spaces.find { it.id == "space-1" }?.sandboxMachineSize)
                assertEquals(true, persisted.spaces.find { it.id == "space-1" }?.sandboxMachineSizeExplicit)
                assertEquals(true, persisted.spaces.find { it.id == "space-2" }?.sandboxConfigAllowed)
            } finally {
                slowPatchRaceGate.complete(Unit)
                api.onLoginWithToken = prevOnLogin
            }
        } finally {
            manualMeGate.complete(Unit)
            postRedeemMeGate.complete(Unit)
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun linkedServersLifecyclePersistsNonSecretCacheSwitchesNodesClearsOnSignOutAndResistsStaleRaces() = runVmTest { dispatcher, await ->
        val store = TestCloudStore()
        val api = FakeCloudGatewayApi()
        val vm = withContext(dispatcher) { DshViewModel(store = store).apply { cloudApi = api } }
        val fetchGate = CompletableDeferred<Unit>()
        try {
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-user-a", "space-1", autoConnect = false)
            }
            await(5_000L) { !vm.cloudAuthBusy && !vm.cloudLinkedServersBusy && vm.cloudLinkedServersEnabled }

            // 1. Create linked server -> exposes in-memory receipt but never writes secret to EncryptedDeviceStore
            withContext(dispatcher) {
                vm.createCloudLinkedServer("Tokyo VPS", "https://tokyo.example.com/", allowAnyWisleUser = false)
            }
            await(5_000L) { !vm.cloudLinkedServersBusy && vm.cloudLinkedServers.size == 1 }
            assertEquals("wos_and_secret_1", vm.cloudLinkedServerSecret?.oidcClientSecret)
            assertFalse(store.cloudLinkedServersJson.contains("wos_and_secret_1"))
            assertFalse(store.cloudLinkedServersJson.contains("OIDC_CLIENT_SECRET="))
            assertTrue(store.cloudLinkedServersJson.contains("https://tokyo.example.com"))

            // 2. Dismiss secret & update/rotate/delete work
            withContext(dispatcher) { vm.dismissCloudLinkedServerSecret() }
            assertNull(vm.cloudLinkedServerSecret)
            val createdId = vm.cloudLinkedServers.first().id
            withContext(dispatcher) { vm.updateCloudLinkedServer(createdId, allowAnyWisleUser = true) }
            await(5_000L) { !vm.cloudLinkedServersBusy && vm.cloudLinkedServers.first().allowAnyWisleUser }
            withContext(dispatcher) { vm.rotateCloudLinkedServerSecret(createdId) }
            await(5_000L) { !vm.cloudLinkedServersBusy && vm.cloudLinkedServerSecret?.oidcClientSecret == "wos_and_secret_rotated" }
            assertFalse(store.cloudLinkedServersJson.contains("wos_and_secret_rotated"))

            // 3. One-click switch to linked node clears secret receipt & fires wisle OIDC external auth
            withContext(dispatcher) { vm.switchToCloudLinkedServer("https://tokyo.example.com", "wisle") }
            await(5_000L) { !vm.cloudAuthBusy && vm.cloudPendingAuthUrl.isNotBlank() }
            assertNull(vm.cloudLinkedServerSecret)
            assertEquals("https://tokyo.example.com", vm.cloudPendingSwitchOrigin)
            assertTrue(("https://tokyo.example.com" to "wisle") in api.externalAuthProvidersRequested)

            // 4. Signing into self-hosted node retains cached official directory and exposes prepareSwitchToOfficialCloud
            api.linkedServersEnabled = false
            withContext(dispatcher) {
                vm.signInCloudToken("https://tokyo.example.com", "jwt-self-1", "space-1", autoConnect = false)
            }
            await(5_000L) { !vm.cloudAuthBusy && vm.cloudSession?.serverMode == "self-hosted" }
            assertEquals(false, vm.cloudLinkedServersEnabled)
            assertEquals(true, vm.cloudLinkedServersCached)
            assertEquals(1, vm.cloudLinkedServers.size)
            withContext(dispatcher) { vm.prepareSwitchToOfficialCloud() }
            assertEquals(OFFICIAL_WISLE_CLOUD_URL, vm.cloudPendingSwitchOrigin)

            // 5. Signing into a different official user clears previous official user's cache
            api.linkedServersEnabled = true
            api.linkedServersDb.clear()
            val prevLoginFn = api.onLoginWithToken
            api.onLoginWithToken = { token, spaceId ->
                CloudSessionRecord(
                    serverOrigin = OFFICIAL_WISLE_CLOUD_URL,
                    serverMode = "official",
                    serverDisplayName = "Wisle Cloud Official",
                    accessToken = token,
                    activeSpaceId = spaceId,
                    user = CloudUserSummary(id = "u-other-99", username = "other"),
                    spaces = listOf(CloudSpaceSummary(id = "space-1", name = "Other")),
                )
            }
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-user-other", "space-1", autoConnect = false)
            }
            await(5_000L) { !vm.cloudAuthBusy && !vm.cloudLinkedServersBusy && vm.cloudSession?.user?.id == "u-other-99" }
            assertTrue(vm.cloudLinkedServers.isEmpty())
            assertFalse(store.cloudLinkedServersJson.contains("https://tokyo.example.com"))
            api.onLoginWithToken = prevLoginFn

            // 6. Slow list completion after signOutCloud does not repopulate state
            val fetchStarted = CompletableDeferred<Unit>()
            api.onFetchLinkedServers = { _, _ ->
                fetchStarted.complete(Unit)
                fetchGate.await()
                CloudLinkedServersList(
                    enabled = true,
                    issuer = OFFICIAL_WISLE_CLOUD_URL,
                    servers = listOf(CloudLinkedServer(id = "ls_stale", name = "Stale", serverOrigin = "https://stale.example.com")),
                )
            }
            withContext(dispatcher) { vm.refreshCloudLinkedServers() }
            withTimeout(5_000L) { fetchStarted.await() }
            withContext(dispatcher) { vm.signOutCloud() }
            fetchGate.complete(Unit)
            withContext(dispatcher) { yield() }
            assertTrue(vm.cloudLinkedServers.isEmpty())
            assertEquals("", store.cloudLinkedServersJson)

            // 7. Re-create then delete clears item cleanly
            api.onFetchLinkedServers = null
            withContext(dispatcher) {
                vm.signInCloudToken(OFFICIAL_WISLE_CLOUD_URL, "jwt-user-a", "space-1", autoConnect = false)
            }
            await(5_000L) { !vm.cloudAuthBusy && !vm.cloudLinkedServersBusy }
            withContext(dispatcher) { vm.createCloudLinkedServer("Temp", "https://temp.example.com") }
            await(5_000L) { !vm.cloudLinkedServersBusy && vm.cloudLinkedServers.size == 1 }
            val delId = vm.cloudLinkedServers.first().id
            withContext(dispatcher) { vm.deleteCloudLinkedServer(delId) }
            await(5_000L) { !vm.cloudLinkedServersBusy && vm.cloudLinkedServers.isEmpty() }
            assertNull(vm.cloudLinkedServerSecret)
        } finally {
            fetchGate.complete(Unit)
            withContext(dispatcher) { vm.leaveComputer() }
        }
    }

    @Test
    fun legacyCloudSessionOriginMigratesToWhaleisleNetOnLoad() {
        val legacySession = CloudSessionRecord(
            serverOrigin = "https://cloud.wisle.ai",
            serverMode = "official",
            serverDisplayName = "Wisle Cloud",
            accessToken = "tok-legacy-1",
            activeSpaceId = "space-1",
        )
        val store = TestCloudStore(
            initialCloudJson = Json.encodeToString(CloudSessionRecord.serializer(), legacySession),
        )
        val vm = DshViewModel(store)
        try {
            assertEquals("https://whaleisle.net", vm.cloudSession?.serverOrigin)
            assertEquals("official", vm.cloudSession?.serverMode)
            assertTrue(store.cloudSessionJson.contains("https://whaleisle.net"))
            assertFalse(store.cloudSessionJson.contains("cloud.wisle.ai"))
        } finally {
            vm.leaveComputer()
        }
    }
}
