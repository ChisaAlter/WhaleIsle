package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.pair.*
import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.store.DeviceStore
import ai.deepseek.harness.mobile.ui.*
import android.os.Build
import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.*
import java.util.UUID

enum class Route { Connect, Permission, Scan, Chat }
enum class ActiveTargetKind { NONE, COMPUTER, CLOUD }

private fun parseExtraIceServers(store: DeviceStore): List<IceServerConfig> =
    try { IceServerConfigCodec.parseUserInput(store.iceConfigJson) } catch (_: Exception) { emptyList() }

class DshViewModel(
    private val store: DeviceStore,
    private val createClient: (Offer, SavedComputer?, String, (SavedComputer) -> Unit, (JsonObject) -> Unit, (String) -> Unit) -> RelayClient =
        { offer, saved, device, persist, mux, name ->
            RelayClient(offer, saved, device, persist, mux, name, extraIceServers = parseExtraIceServers(store))
        },
) : ViewModel() {
    constructor(deviceStore: DeviceStore, webRtcPeerFactory: WebRtcPeerFactory?) : this(
        store = deviceStore,
        createClient = { offer, saved, device, persist, mux, name ->
            RelayClient(
                offer = offer,
                saved = saved,
                deviceName = device,
                persist = persist,
                onMux = mux,
                onComputerName = name,
                webRtcPeerFactory = webRtcPeerFactory,
                extraIceServers = parseExtraIceServers(deviceStore),
            )
        },
    )
    var route by mutableStateOf(Route.Connect)
    var paste by mutableStateOf("")
    var error by mutableStateOf("")
    var connecting by mutableStateOf(false)
        private set
    var connectionStatus by mutableStateOf("")
        private set
    var transportMode by mutableStateOf<TransportMode?>(null)
        private set
    var iceConfigJson by mutableStateOf(store.iceConfigJson)
        private set
    val canRetryConnection get() = route == Route.Connect && !connecting && (lastConnectionOffer != null || lastCloudSpaceId.isNotBlank()) && !authenticationRejected
    val selectedComputerId get() = selectedServer
    fun isCurrentComputer(serverId: String) = activeTargetKind == ActiveTargetKind.COMPUTER && selectedServer == serverId
    var activeTargetKind by mutableStateOf(ActiveTargetKind.NONE)
        private set
    val isCloudConnected get() = route == Route.Chat && activeTargetKind == ActiveTargetKind.CLOUD
    var cloudSession by mutableStateOf(readCloudSession())
        private set
    var cloudAuthBusy by mutableStateOf(false)
        private set
    var cloudAuthError by mutableStateOf("")
    var cloudProbeInfo by mutableStateOf<CloudServerInfo?>(null)
        private set
    var cloudAuthProviders by mutableStateOf<List<CloudAuthProvider>>(emptyList())
        private set
    var cloudProvidersBusy by mutableStateOf(false)
        private set
    var cloudProvidersError by mutableStateOf("")
        private set
    var cloudPendingAuthUrl by mutableStateOf("")
        private set
    var cloudBillingSummary by mutableStateOf<CloudBillingSummary?>(null)
        private set
    var cloudBillingBusy by mutableStateOf(false)
        private set
    var cloudBillingError by mutableStateOf("")
        private set
    internal var cloudApi: CloudGatewayApi = OkHttpCloudGatewayApi()
    internal var createCloudClient: (CloudSessionRecord, (JsonObject) -> Unit, (CloudHelloAck) -> Unit) -> MobileSessionTransport = { session, mux, ack ->
        CloudGatewayClient(
            serverUrl = session.serverOrigin,
            accessToken = session.accessToken,
            spaceId = session.activeSpaceId,
            onMux = mux,
            onSpaceAck = ack,
        )
    }
    var pasteExpanded by mutableStateOf(false)
        private set
    var pasteFocusRequestId by mutableStateOf(0L)
        private set
    var scheme by mutableStateOf(store.scheme)
    internal var externalUrl by mutableStateOf("")
    internal var chat by mutableStateOf(NativeChatState())
        private set
    internal var uiOwnerEpoch by mutableStateOf("0")
        private set
    internal var workspaces by mutableStateOf(emptyList<NativeWorkspace>())
        private set
    internal var allSessions by mutableStateOf(emptyList<NativeSession>())
        private set
    private var sessionRevision = 0L
    private var panelRevision = 0L
    private var panelValue by mutableStateOf("")
    internal var panel: String
        get() = panelValue
        set(value) {
            if (panelValue != value) { panelRevision++; panelError = "" }
            panelValue = value
        }
    internal var panelError by mutableStateOf("")
        private set
    internal var panelData by mutableStateOf(obj())
        private set
    internal var panelBusy by mutableStateOf(false)
        private set
    internal var gitRemaining by mutableStateOf(emptyList<String>())
        private set
    internal var gitCompleted by mutableStateOf(emptyList<String>())
        private set
    internal var gitReview by mutableStateOf(false)
        private set
    internal var gitDraftTitle by mutableStateOf("")
    internal var gitDraftBody by mutableStateOf("")
    internal var gitDraftCandidate by mutableStateOf<JsonObject?>(null)
        private set
    private var gitReviewEpoch = -1L
    private var gitReviewRevision = 0L
    private var gitPayload = obj()
    private var gitSession = ""
    private var gitRunEpoch = -1L
    private var gitRoot = ""
    var computers by mutableStateOf(readComputers())
        private set
    val hasRememberedComputer get() = computers.isNotEmpty()
    val needsLegacyMigration get() = !store.nativeMigrationDone && store.webAppUrl.isNotEmpty()
    private var client: MobileSessionTransport? = null
    private var selectedServer = store.selectedComputer
    @Volatile private var generation = 0L
    private var connectionJob: Job? = null
    private var observerJob: Job? = null
    private var pollJob: Job? = null
    private var foreground = true
    private var reconnectEnabled = false
    private var startupHandled = false
    private var lastConnectionOffer: Offer? = null
    private var lastCloudSpaceId: String = ""
    private var authenticationRejected = false
    private var catalogReady = false
    private var catalogSyncEpoch: Long? = null
    private var refreshingHistory = false
    private var historyDirty = false
    private var recentMuxActivity = false
    private var draftSaveJob: Job? = null
    private val imageDrafts = mutableMapOf<String, List<NativeImage>>()
    private data class PendingPrompt(val requestId: String, val text: String, val images: List<NativeImage>, val mode: String)
    private val unconfirmedPrompts = mutableMapOf<String, PendingPrompt>()
    private val historyImages = mutableMapOf<String, NativeImage>()
    private val historyImageReads = mutableMapOf<String, Deferred<Result<JsonObject>>>()
    private var history: List<JsonObject> = emptyList()
    private var beforeSeq: Long? = null
    private val liveApprovals = linkedMapOf<Pair<String, String>, NativeApproval>()
    private val resolvedApprovals = mutableSetOf<Pair<String, String>>()
    private var draftData = Json.parseToJsonElement(store.draftsJson).objectValue()
    private val computerSerializer = ListSerializer(SavedComputer.serializer())
    internal val desktop = NativeDesktopController(viewModelScope,
        owner = { "$generation/$sessionRevision/${chat.sessionId}" }, sessionId = { chat.sessionId }, cwd = { currentSession()?.cwd.orEmpty() },
        host = { method, payload ->
            check(!chat.offline && !chat.loading && catalogReady) { "连接已断开或正在同步，请恢复后重试" }
            (client ?: error("请先连接电脑")).host(method, payload)
        }, git = { method, payload ->
            check(!chat.offline && !chat.loading && catalogReady) { "连接已断开或正在同步，请恢复后重试" }
            val root = currentSession()?.cwd?.takeIf { it.isNotBlank() } ?: error("当前会话没有工作目录")
            (client ?: error("请先连接电脑")).git(method, root, payload)
        }, accountConnection = {
            val connection = client ?: error("请先连接电脑")
            val invoke: suspend (String, JsonObject) -> JsonElement = { method, payload -> connection.host(method, payload) }
            invoke
        })
    internal fun openDesktop(section: String) { panel = "desktop"; desktop.open(section) }
    internal fun openExternal(url: String) {
        try {
            externalUrl = CloudGatewayClient.validateSafeExternalHttpUrl(url)
        } catch (_: Exception) {
            report("链接不是可打开的网页")
        }
    }

    private val cloudCodec = Json { ignoreUnknownKeys = true }
    private fun readCloudSession(): CloudSessionRecord? =
        store.cloudSessionJson.takeIf { it.isNotBlank() }?.let { raw ->
            runCatching { cloudCodec.decodeFromString(CloudSessionRecord.serializer(), raw) }
                .getOrNull()
                ?.takeIf { it.serverOrigin.isNotBlank() && it.accessToken.isNotBlank() }
        }
    private fun persistCloudSession(record: CloudSessionRecord?) {
        cloudSession = record
        store.cloudSessionJson = record?.let { cloudCodec.encodeToString(CloudSessionRecord.serializer(), it) }.orEmpty()
    }
    private fun cloudServerKey(session: CloudSessionRecord, spaceId: String): String =
        "cloud:${session.serverId.ifBlank { session.serverOrigin }}:${spaceId.ifBlank { "default" }}"
    private fun cloudSpaceTitle(session: CloudSessionRecord, spaceId: String): String =
        session.spaces.find { it.id == spaceId }?.name?.ifBlank { spaceId }
            ?: session.serverDisplayName.ifBlank { "Wisle 云端空间" }
    private fun readComputers() = Json.decodeFromString(ListSerializer(SavedComputer.serializer()), store.computersJson)
    init { store.clearLegacyHttpCredentials() }
    fun start() {
        if (startupHandled) return
        startupHandled = true
        if (!needsLegacyMigration && client == null) {
            val latestComputer = computers.maxByOrNull { it.savedAt }
            val cloud = cloudSession
            when {
                cloud != null && (latestComputer == null || cloud.savedAt > latestComputer.savedAt) ->
                    connectCloudSpace(cloud.activeSpaceId)
                hasRememberedComputer -> reopenComputer()
            }
        }
    }
    fun connectFromPaste() = pair(paste)
    fun openSettings() { panel = "settings" }
    fun beginPairing() { leaveComputer(); error = "" }
    fun cancelConnecting() {
        val target = lastConnectionOffer
        val targetSpace = lastCloudSpaceId
        val targetKind = activeTargetKind
        leaveComputer()
        if (targetKind == ActiveTargetKind.CLOUD) lastCloudSpaceId = targetSpace else lastConnectionOffer = target
        error = ""; connectionStatus = "已取消连接"
    }
    fun retryConnection() {
        if (!canRetryConnection) return
        if (lastCloudSpaceId.isNotBlank() && cloudSession != null) {
            connectCloudSpace(lastCloudSpaceId)
            return
        }
        val offer = lastConnectionOffer ?: return
        val saved = readComputers().find { it.serverId == offer.serverId }
        connect(saved?.offer() ?: offer, saved)
    }
    fun updatePasteExpanded(expanded: Boolean) { pasteExpanded = expanded; if (expanded) pasteFocusRequestId++ }
    fun openPasteEntry() { updatePasteExpanded(true); route = Route.Connect }
    fun onScanned(raw: String) = pair(raw)
    fun pair(text: String) {
        if (connecting) return
        val link = OfferCodec.parsePairingLink(text)
        if (link == null) {
            beginPairing()
            error = "无效的配对链接（需要完整的 dshd offer URL）"
            pasteExpanded = true; return
        }
        connect(link.offer, computers.find { it.serverId == link.offer.serverId })
    }
    fun openPairingLink(action: String?, dataString: String?) {
        if (PairingIntent.fromViewIntent(action, dataString) != null) pair(dataString.orEmpty())
        else if (action == PairingIntent.ACTION_VIEW && dataString != null) error = "打开的链接里没有配对密钥——请扫桌面远程弹窗里的二维码"
    }
    fun reopenComputer(serverId: String = selectedServer) {
        if (connecting) return
        val saved = computers.find { it.serverId == serverId } ?: computers.maxByOrNull { it.savedAt } ?: return
        connect(saved.offer(), saved, preserveTasks = route == Route.Chat && selectedServer == saved.serverId)
    }
    private fun retireDesktopLogin() {
        val attempt = desktop.pendingLoginAttempt().takeIf { it.isNotBlank() } ?: return
        val connection = client ?: return
        viewModelScope.launch(start = CoroutineStart.UNDISPATCHED) {
            try { connection.host("account.cancelSignIn", obj("args" to obj("attemptId" to attempt))) }
            catch (_: Exception) { /* A retired connection cannot cancel a server attempt; its original callback expires normally. */ }
        }
    }
    fun leaveComputer() {
        if (draftSaveJob?.isActive == true) flushDrafts()
        retireDesktopLogin()
        saveImageDraft()
        cancelGitReview()
        generation++; uiOwnerEpoch = generation.toString(); reconnectEnabled = false; catalogReady = false
        startupHandled = true; connecting = false; connectionStatus = ""; transportMode = null; lastConnectionOffer = null; lastCloudSpaceId = ""; activeTargetKind = ActiveTargetKind.NONE; catalogSyncEpoch = null
        connectionJob?.cancel(); observerJob?.cancel(); pollJob?.cancel(); client?.close(); client = null
        workspaces = emptyList(); allSessions = emptyList(); history = emptyList(); beforeSeq = null
        liveApprovals.clear(); resolvedApprovals.clear(); historyImages.clear(); historyImageReads.values.forEach { it.cancel() }; historyImageReads.clear(); refreshingHistory = false; historyDirty = false; recentMuxActivity = false
        desktop.reset()
        chat = NativeChatState(); panel = ""; panelData = obj(); panelBusy = false; route = Route.Connect
    }
    fun forgetComputer(serverId: String) {
        if (activeTargetKind == ActiveTargetKind.COMPUTER && selectedServer == serverId) leaveComputer()
        computers = computers.filterNot { it.serverId == serverId }
        store.computersJson = Json.encodeToString(computerSerializer, computers)
    }
    private fun persist(saved: SavedComputer) {
        synchronized(store) { store.computersJson = Json.encodeToString(computerSerializer, readComputers().filterNot { it.serverId == saved.serverId } + saved) }
        viewModelScope.launch { computers = readComputers() }
    }
    fun refreshCloudAuthProviders(serverUrl: String) {
        val origin = runCatching { CloudGatewayClient.normalizeServerUrl(serverUrl) }.getOrNull() ?: run {
            cloudAuthProviders = emptyList()
            return
        }
        cloudProvidersBusy = true
        cloudProvidersError = ""
        viewModelScope.launch {
            try {
                cloudAuthProviders = cloudApi.fetchAuthProviders(origin)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                cloudAuthProviders = emptyList()
                cloudProvidersError = failure.message ?: "无法加载第三方登录入口"
            } finally {
                cloudProvidersBusy = false
            }
        }
    }
    fun startExternalCloudAuth(serverUrl: String, providerId: String) {
        if (cloudAuthBusy) return
        cloudAuthBusy = true
        cloudAuthError = ""
        cloudProvidersError = ""
        cloudPendingAuthUrl = ""
        viewModelScope.launch {
            try {
                val started = cloudApi.startExternalAuth(
                    serverUrl = serverUrl,
                    provider = providerId,
                    clientId = "wisle-mobile-android",
                )
                val safeUrl = CloudGatewayClient.validateSafeExternalHttpUrl(started.authorizeUrl)
                cloudPendingAuthUrl = safeUrl
                openExternal(safeUrl)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val msg = failure.message ?: "无法发起第三方登录"
                cloudAuthError = msg
                cloudProvidersError = msg
            } finally {
                cloudAuthBusy = false
            }
        }
    }
    fun refreshCloudBilling(spaceId: String = cloudSession?.activeSpaceId.orEmpty()) {
        val current = cloudSession ?: return
        val targetSpace = spaceId.trim().ifBlank { current.activeSpaceId }
        cloudBillingBusy = true
        cloudBillingError = ""
        viewModelScope.launch {
            try {
                val summary = cloudApi.fetchBillingSummary(
                    serverUrl = current.serverOrigin,
                    accessToken = current.accessToken,
                    spaceId = targetSpace,
                )
                if (cloudSession?.serverOrigin == current.serverOrigin) {
                    cloudBillingSummary = summary
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (cloudSession?.serverOrigin == current.serverOrigin) {
                    cloudBillingError = failure.message ?: "无法获取云端余额与配额"
                }
            } finally {
                cloudBillingBusy = false
            }
        }
    }
    fun probeCloudServer(serverUrl: String) {
        if (cloudAuthBusy) return
        cloudAuthBusy = true
        cloudAuthError = ""
        viewModelScope.launch {
            try {
                cloudProbeInfo = cloudApi.fetchServerInfo(serverUrl)
                cloudAuthProviders = runCatching { cloudApi.fetchAuthProviders(serverUrl) }.getOrElse { emptyList() }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                cloudAuthError = failure.message ?: "无法探测 Wisle 服务器"
            } finally {
                cloudAuthBusy = false
            }
        }
    }
    fun signInCloudPassword(serverUrl: String, usernameOrEmail: String, password: String, autoConnect: Boolean = true) {
        if (cloudAuthBusy) return
        cloudAuthBusy = true
        cloudAuthError = ""
        viewModelScope.launch {
            try {
                val info = cloudApi.fetchServerInfo(serverUrl)
                cloudProbeInfo = info
                val record = cloudApi.loginWithPassword(serverUrl, usernameOrEmail, password, info)
                persistCloudSession(record)
                cloudBillingSummary = null
                cloudPendingAuthUrl = ""
                cloudAuthBusy = false
                refreshCloudBilling(record.activeSpaceId)
                if (autoConnect) connectCloudSpace(record.activeSpaceId)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                cloudAuthBusy = false
                cloudAuthError = failure.message ?: "Wisle 云端登录失败"
            }
        }
    }
    fun signInCloudToken(serverUrl: String, accessToken: String, spaceId: String = "", autoConnect: Boolean = true) {
        if (cloudAuthBusy) return
        cloudAuthBusy = true
        cloudAuthError = ""
        viewModelScope.launch {
            try {
                val info = cloudApi.fetchServerInfo(serverUrl)
                cloudProbeInfo = info
                val record = cloudApi.loginWithToken(serverUrl, accessToken, spaceId, info)
                persistCloudSession(record)
                cloudBillingSummary = null
                cloudPendingAuthUrl = ""
                cloudAuthBusy = false
                refreshCloudBilling(record.activeSpaceId)
                if (autoConnect) connectCloudSpace(record.activeSpaceId)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                cloudAuthBusy = false
                cloudAuthError = failure.message ?: "Wisle Token 登录失败"
            }
        }
    }
    fun refreshCloudAccount() {
        val current = cloudSession ?: return
        if (cloudAuthBusy) return
        cloudAuthBusy = true
        cloudAuthError = ""
        viewModelScope.launch {
            try {
                val refreshed = cloudApi.loginWithToken(current.serverOrigin, current.accessToken, current.activeSpaceId)
                persistCloudSession(refreshed.copy(refreshToken = current.refreshToken, expiresAtMs = current.expiresAtMs))
                refreshCloudBilling(refreshed.activeSpaceId)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                cloudAuthError = failure.message ?: "刷新 Wisle 空间失败"
            } finally {
                cloudAuthBusy = false
            }
        }
    }
    fun signOutCloud() {
        val current = cloudSession
        if (current != null) {
            viewModelScope.launch {
                runCatching { cloudApi.logout(current.serverOrigin, current.accessToken, current.refreshToken) }
            }
        }
        persistCloudSession(null)
        cloudAuthError = ""
        cloudProbeInfo = null
        cloudAuthProviders = emptyList()
        cloudProvidersError = ""
        cloudPendingAuthUrl = ""
        cloudBillingSummary = null
        cloudBillingError = ""
        if (activeTargetKind == ActiveTargetKind.CLOUD) leaveComputer()
    }
    fun switchCloudSpace(spaceId: String) {
        val current = cloudSession ?: return
        val target = spaceId.trim()
        if (target.isBlank()) return
        val updated = current.copy(activeSpaceId = target, savedAt = System.currentTimeMillis())
        persistCloudSession(updated)
        refreshCloudBilling(target)
        if (isCloudConnected) {
            val active = client
            val epoch = generation
            val nextKey = cloudServerKey(updated, target)
            val nextName = cloudSpaceTitle(updated, target)
            if (active is CloudGatewayClient && active.connected) {
                viewModelScope.launch {
                    try {
                        active.selectSpace(target)
                        if (epoch != generation) return@launch
                        selectedServer = nextKey
                        lastCloudSpaceId = target
                        history = emptyList(); beforeSeq = null; liveApprovals.clear(); resolvedApprovals.clear()
                        update { copy(sessionId = "", rows = emptyList(), hostName = nextName, draft = "", attachments = emptyList()) }
                        refreshCatalog(active, epoch)
                        val firstSession = chat.sessions.firstOrNull()?.id.orEmpty()
                        if (firstSession.isNotBlank()) openSession(firstSession)
                    } catch (failure: Throwable) {
                        if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                        if (epoch == generation) report(failure.message ?: "切换云端空间失败")
                    }
                }
            } else {
                connectCloudSpace(target)
            }
        }
    }
    fun connectCloudSpace(spaceId: String = cloudSession?.activeSpaceId.orEmpty(), preserveTasks: Boolean = false) {
        if (connecting && !preserveTasks) return
        val session = cloudSession ?: run {
            error = "请先登录 Wisle 账号"
            return
        }
        val targetSpaceId = spaceId.ifBlank { session.activeSpaceId }.ifBlank { session.spaces.firstOrNull()?.id.orEmpty() }
        val updatedSession = if (targetSpaceId != session.activeSpaceId) {
            session.copy(activeSpaceId = targetSpaceId, savedAt = System.currentTimeMillis()).also { persistCloudSession(it) }
        } else session
        val serverKey = cloudServerKey(updatedSession, targetSpaceId)
        val displayTitle = cloudSpaceTitle(updatedSession, targetSpaceId)
        lastConnectionOffer = null
        lastCloudSpaceId = targetSpaceId
        startConnectionLoop(
            targetKind = ActiveTargetKind.CLOUD,
            serverKey = serverKey,
            initialHostName = displayTitle,
            preserveTasks = preserveTasks,
            persistSelectedComputer = false,
            connectStatusText = "正在连接 Wisle 云端空间…",
            syncStatusText = "正在同步云端会话…",
            reconnectStatusText = "正在重新连接云端空间…",
            buildTransport = { epoch ->
                val current = readCloudSession()?.copy(activeSpaceId = targetSpaceId) ?: updatedSession
                createCloudClient(
                    current,
                    { payload -> viewModelScope.launch { if (epoch == generation) onMux(payload) } },
                    { ack ->
                        viewModelScope.launch {
                            if (epoch == generation && ack.spaceId.isNotBlank()) {
                                val latest = readCloudSession()
                                if (latest != null) {
                                    val resolvedName = cloudSpaceTitle(latest, ack.spaceId)
                                    update { copy(hostName = resolvedName) }
                                }
                            }
                        }
                    },
                )
            },
            onAuthFailureRefresh = {
                val current = readCloudSession() ?: return@startConnectionLoop false
                if (current.refreshToken.isBlank()) return@startConnectionLoop false
                runCatching {
                    val (nextAccess, nextRefresh) = cloudApi.refreshTokens(current.serverOrigin, current.refreshToken)
                    persistCloudSession(current.copy(accessToken = nextAccess, refreshToken = nextRefresh, savedAt = System.currentTimeMillis()))
                    true
                }.getOrDefault(false)
            },
            canReconnect = { readCloudSession() != null },
        )
    }
    private fun connect(offer: Offer, saved: SavedComputer?, preserveTasks: Boolean = false) {
        lastCloudSpaceId = ""
        lastConnectionOffer = offer
        var nextOffer = offer
        var nextSaved = saved
        startConnectionLoop(
            targetKind = ActiveTargetKind.COMPUTER,
            serverKey = offer.serverId,
            initialHostName = saved?.computerName.orEmpty(),
            preserveTasks = preserveTasks,
            persistSelectedComputer = true,
            connectStatusText = "正在连接电脑…",
            syncStatusText = "正在同步电脑上的会话…",
            reconnectStatusText = "正在重新连接电脑…",
            buildTransport = { epoch ->
                createClient(
                    nextOffer,
                    nextSaved,
                    "${Build.MANUFACTURER} ${Build.MODEL}",
                    { record -> if (epoch == generation) persist(record) },
                    { payload -> viewModelScope.launch { if (epoch == generation) onMux(payload) } },
                    { name -> viewModelScope.launch { if (epoch == generation) update { copy(hostName = name) } } },
                )
            },
            onBeforeRetry = {
                val credential = readComputers().find { it.serverId == selectedServer } ?: return@startConnectionLoop false
                nextSaved = credential
                nextOffer = credential.offer()
                true
            },
            canReconnect = { readComputers().any { it.serverId == selectedServer } },
        )
    }
    private fun startConnectionLoop(
        targetKind: ActiveTargetKind,
        serverKey: String,
        initialHostName: String,
        preserveTasks: Boolean,
        persistSelectedComputer: Boolean,
        connectStatusText: String,
        syncStatusText: String,
        reconnectStatusText: String,
        buildTransport: (Long) -> MobileSessionTransport,
        onAuthFailureRefresh: suspend () -> Boolean = { false },
        onBeforeRetry: () -> Boolean = { true },
        canReconnect: () -> Boolean,
    ) {
        if (draftSaveJob?.isActive == true) flushDrafts()
        val sameTarget = activeTargetKind == targetKind && selectedServer == serverKey
        val keepTasks = preserveTasks && sameTarget
        val restoredSession = chat.sessionId.takeIf { sameTarget }.orEmpty()
        val existingModels = chat.modelOptions.takeIf { sameTarget }.orEmpty()
        val existingCommands = chat.slashCommands.takeIf { sameTarget }.orEmpty()
        startupHandled = true
        saveImageDraft()
        cancelGitReview()
        if (!keepTasks) retireDesktopLogin()
        generation++
        if (!keepTasks) { uiOwnerEpoch = generation.toString(); desktop.reset() }
        connectionJob?.cancel(); observerJob?.cancel(); pollJob?.cancel(); client?.close(); client = null
        reconnectEnabled = false; authenticationRejected = false; catalogReady = false; catalogSyncEpoch = null
        activeTargetKind = targetKind
        selectedServer = serverKey
        if (persistSelectedComputer) store.selectedComputer = serverKey
        if (!keepTasks) { workspaces = emptyList(); allSessions = emptyList() }
        history = emptyList(); beforeSeq = null
        liveApprovals.clear(); resolvedApprovals.clear(); historyImages.clear(); historyImageReads.values.forEach { it.cancel() }; historyImageReads.clear()
        if (!keepTasks || panel !in RETAINED_TASK_PANELS) { panel = ""; panelData = obj() }
        panelBusy = false; refreshingHistory = false; historyDirty = false; recentMuxActivity = false
        val seededModels = existingModels.ifEmpty { cachedModels(serverKey) }
        val seededCommands = existingCommands.ifEmpty { cachedSlashCommands(serverKey) }
        chat = NativeChatState(epoch = generation.toString(), route = "chat", offline = true, loading = true, connLabel = connectStatusText, hostName = initialHostName,
            sessionId = restoredSession, sessions = if (keepTasks) chat.sessions else emptyList(), draft = draftData.string(draftKey(restoredSession)), attachments = imageDrafts[draftKey(restoredSession)].orEmpty(),
            modelOptions = seededModels, slashCommands = seededCommands)
        error = ""; connecting = !keepTasks; connectionStatus = connectStatusText; transportMode = null
        route = if (keepTasks) Route.Chat else Route.Connect
        connectionJob = viewModelScope.launch {
            var retryDelay = 1_000L
            var restoringTasks = keepTasks
            while (isActive) {
                val epoch = generation
                val connection = try {
                    buildTransport(epoch)
                } catch (failure: Exception) {
                    if (epoch == generation) {
                        val message = failure.message ?: "无效的连接配置"
                        if (route == Route.Chat) update { copy(loading = true, offline = true, error = message, connLabel = message) }
                        else { connecting = false; connectionStatus = "连接失败"; error = message; route = Route.Connect }
                    }
                    return@launch
                }
                client = connection
                val observer = launch(start = CoroutineStart.UNDISPATCHED) {
                    launch(start = CoroutineStart.UNDISPATCHED) {
                        connection.status.collect { status ->
                            if (epoch == generation) {
                                if (connecting && !connection.connected) connectionStatus = status
                                update { copy(connLabel = status, offline = !connection.connected) }
                            }
                        }
                    }
                    launch(start = CoroutineStart.UNDISPATCHED) {
                        connection.transportMode.collect { mode ->
                            if (epoch == generation) {
                                transportMode = mode
                                update { copy(transportLabel = mode?.displayLabel.orEmpty()) }
                            }
                        }
                    }
                }
                observerJob = observer
                val failure = try {
                    connection.connect()
                    if (epoch != generation) return@launch
                    retryDelay = 1_000L
                    val currentMode = connection.transportMode.value ?: transportMode
                    transportMode = currentMode
                    update { copy(connected = true, offline = false, loading = true, error = "", transportLabel = currentMode?.displayLabel.orEmpty()) }
                    if (connecting) connectionStatus = syncStatusText
                    connection.subscribe()
                    val enteringChat = route != Route.Chat
                    syncCatalog(connection, epoch, restoringTasks, failConnection = enteringChat)
                    if (epoch != generation) return@launch
                    if (enteringChat) {
                        check(catalogReady && !chat.loading) { "会话尚未同步完成，请重试连接" }
                        val resolvedMode = connection.transportMode.value ?: transportMode
                        transportMode = resolvedMode
                        panel = ""
                        update { copy(transportLabel = resolvedMode?.displayLabel.orEmpty()) }
                        route = Route.Chat; connecting = false; connectionStatus = "已连接"; error = ""
                    }
                    reconnectEnabled = true
                    startPoll()
                    connection.awaitDisconnect()
                } catch (failure: Throwable) {
                    if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                    failure
                } finally {
                    observer.cancel()
                    connection.close()
                }
                if (epoch != generation) return@launch
                pollJob?.cancel()
                transportMode = null
                val message = failure.message ?: "连接失败"
                val isAuthFailure = failure is RelayAuthenticationException || failure is CloudGatewayAuthException
                if (isAuthFailure) {
                    if (failure is CloudGatewayAuthException && onAuthFailureRefresh()) {
                        // Retry seamlessly with rotated token
                    } else {
                        reconnectEnabled = false
                        authenticationRejected = true
                    }
                }
                if (route != Route.Chat) {
                    generation++; reconnectEnabled = false; catalogReady = false; client = null
                    connecting = false; connectionStatus = "连接失败"; error = message; route = Route.Connect
                    update { copy(connected = false, offline = true, loading = false, error = "", connLabel = message, transportLabel = "") }
                    return@launch
                }
                update { copy(offline = true, connLabel = message, error = message, transportLabel = "") }
                if (!reconnectEnabled || !canReconnect()) return@launch
                // Retire callbacks before waiting; every retry uses the persisted credential.
                generation++
                val recoveryEpoch = generation
                liveApprovals.clear(); resolvedApprovals.clear(); history = emptyList(); beforeSeq = null; refreshingHistory = false; historyDirty = false
                historyImageReads.values.forEach { it.cancel() }; historyImageReads.clear(); historyImages.clear()
                if (panel !in RETAINED_TASK_PANELS) { panel = ""; panelData = obj() }
                panelBusy = false; cancelGitReview(); restoringTasks = true; catalogReady = false
                update { copy(epoch = recoveryEpoch.toString(), approval = null, busy = false, olderLoading = false, loading = true, connLabel = reconnectStatusText) }
                delay(retryDelay)
                retryDelay = (retryDelay * 2).coerceAtMost(15_000L)
                if (recoveryEpoch != generation) return@launch
                if (!onBeforeRetry()) return@launch
            }
        }
    }
    private suspend fun syncCatalog(connection: MobileSessionTransport, epoch: Long, preserveTasks: Boolean = false, failConnection: Boolean = false) {
        val restoredSession = chat.sessionId
        if (epoch != generation || catalogSyncEpoch == epoch) return
        catalogSyncEpoch = epoch
        update { copy(loading = true, error = "") }
        try {
            refreshCatalog(connection, epoch)
            if (epoch != generation) return
            catalogReady = true
            if (chat.sessionId != restoredSession) return
            val session = restoredSession.takeIf { id -> chat.sessions.any { it.id == id } }
                ?: chat.sessions.firstOrNull()?.id.orEmpty()
            if (session.isBlank()) update { copy(sessionId = "", loading = false) }
            else {
                if (connecting) connectionStatus = "正在载入会话与控制项…"
                val opened = prepareSession(session, preserveTasks) ?: return
                loadSession(connection, epoch, session, opened.first, opened.second)
            }
        } catch (failure: Throwable) {
            if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
            if (epoch == generation) {
                catalogReady = false
                if (failConnection) throw failure
                update { copy(loading = false, error = failure.message ?: "无法同步电脑上的会话") }
            }
        } finally {
            if (catalogSyncEpoch == epoch) catalogSyncEpoch = null
        }
    }
    internal fun update(transform: NativeChatState.() -> NativeChatState) { chat = chat.transform().copy(seq = chat.seq + 1) }
    internal fun report(message: String) { update { copy(banner = message) } }
    private fun action(work: suspend (MobileSessionTransport, Long) -> Unit) {
        val connection = client ?: return
        val epoch = generation
        viewModelScope.launch {
            try { work(connection, epoch) } catch (failure: Throwable) {
                if ((failure !is CancellationException || failure is TimeoutCancellationException) && epoch == generation) report(failure.message ?: "电脑没有响应")
            }
        }
    }
    private suspend fun refreshCatalog(connection: MobileSessionTransport, epoch: Long) {
        val sessions = connection.host("session.list").objectValue().objects("items")
        val data = connection.host("workspace.list").objectValue()
        if (epoch != generation) return
        val items = data.objects("items")
        workspaces = items.map { NativeWorkspace(it.string("workspaceId"), it.string("title"), it.string("path")) }
        val bySession = mutableMapOf<String, JsonObject>()
        items.forEach { ws -> ws["sessionIds"].arrayValue().forEach { bySession[it.text()] = ws } }
        val archived = data["archivedSessionIds"].arrayValue().map { it.text() }.toSet()
        val order = items.flatMap { it["sessionIds"].arrayValue().map { id -> id.text() } }.withIndex().associate { it.value to it.index }
        allSessions = sessions.filter { it.string("origin") != "dshbot" }.mapNotNull { row ->
            val ws = bySession[row.string("sessionId")]
            val allowCloudUngrouped = activeTargetKind == ActiveTargetKind.CLOUD && (row.string("spaceId").isNotBlank() || (items.isEmpty() && data.string("scratchCwd").isBlank()))
            if (!allowCloudUngrouped && ws == null && row.string("origin") != "subagent" && row.string("cwd") != data.string("scratchCwd") && row.string("sessionId") !in archived) return@mapNotNull null
            val title = row["projections"].objectValue()["values"].objectValue().string("title")
            if (row["blank"].flag() && title.isBlank() && row.string("sessionId") != chat.sessionId && row.string("sessionId") !in archived) return@mapNotNull null
            NativeSession(row.string("sessionId"), title.ifBlank { "新会话" }, ws?.string("title").orEmpty(),
                row["running"].flag(), row.string("origin") == "subagent" || row.string("sessionId") in archived,
                row.string("cwd").ifBlank { ws?.string("path").orEmpty() }, ws?.string("workspaceId").orEmpty(), row.string("sessionId") in archived,
                row.string("origin"), row.string("parentSessionId"))
        }.sortedBy { order[it.id] ?: Int.MAX_VALUE } + archived.filter { id -> sessions.none { it.string("sessionId") == id } }
            .map { NativeSession(it, "缺失会话", "", false, true, archived = true) }
        val current = currentSession()
        update { copy(sessions = allSessions.filterNot { it.archived }, title = current?.title ?: title,
            running = current?.running ?: running, readOnly = if (current?.readOnly == true) "只读会话" else "", error = if (catalogReady) "" else error) }
    }
    internal fun currentSession() = allSessions.find { it.id == chat.sessionId }
    private fun draftKey(sessionId: String) = "$selectedServer/$sessionId"
    private fun flushDrafts() {
        draftSaveJob?.cancel()
        draftSaveJob = null
        store.draftsJson = draftData.toString()
    }
    private fun saveDraft(sessionId: String, value: String, immediate: Boolean = false) {
        val key = draftKey(sessionId)
        draftData = JsonObject(if (value.isEmpty()) draftData - key else draftData + (key to JsonPrimitive(value)))
        if (chat.sessionId == sessionId) update { copy(draft = value) }
        if (immediate) {
            flushDrafts()
        } else {
            draftSaveJob?.cancel()
            draftSaveJob = viewModelScope.launch {
                delay(300)
                draftSaveJob = null
                store.draftsJson = draftData.toString()
            }
        }
    }
    private fun saveImageDraft() {
        if (chat.sessionId.isNotBlank()) imageDrafts[draftKey(chat.sessionId)] = chat.attachments
    }
    private fun readCatalogCache(): JsonObject =
        runCatching { Json.parseToJsonElement(store.catalogCacheJson.ifBlank { "{}" }).objectValue() }.getOrElse { obj() }
    private fun cachedModels(serverId: String = selectedServer): List<NativeModelOption> {
        if (serverId.isBlank()) return emptyList()
        return readCatalogCache()[serverId].objectValue().objects("models").mapNotNull { item ->
            val id = item.string("id").ifBlank { item.string("value") }
            if (id.isBlank()) return@mapNotNull null
            val provider = item.string("provider")
            NativeModelOption(
                provider = provider,
                id = id,
                label = item.string("label").ifBlank { id },
                efforts = item["efforts"].arrayValue().mapNotNull { effort ->
                    val obj = effort as? JsonObject
                    val effortId = obj?.string("id")?.ifBlank { obj.string("value") } ?: effort.text()
                    if (effortId.isBlank()) null else NativeModelEffort(effortId, obj?.string("label")?.ifBlank { effortId } ?: effortId)
                },
                supportsImages = (item["supportsImages"] as? JsonPrimitive)?.booleanOrNull,
                providerLabel = item.string("providerLabel").ifBlank { provider },
                description = item.string("description"),
                contextWindow = item["contextWindow"].number(),
                maxTokens = item["maxTokens"].number(),
            )
        }
    }
    private fun cachedSelectedModel(serverId: String = selectedServer): JsonObject =
        if (serverId.isBlank()) obj() else readCatalogCache()[serverId].objectValue()["selected"].objectValue()
    private fun cachedSlashCommands(serverId: String = selectedServer): List<NativeSlashCommand> {
        if (serverId.isBlank()) return emptyList()
        return readCatalogCache()[serverId].objectValue()["slashCommands"].arrayValue().mapNotNull { item ->
            val obj = item as? JsonObject
            val name = obj?.string("name") ?: item.text()
            if (name.isBlank()) null else NativeSlashCommand(name, obj?.string("description").orEmpty(), obj?.string("hint").orEmpty())
        }
    }
    private fun writeCatalogCache(
        serverId: String = selectedServer,
        models: List<NativeModelOption>? = null,
        selected: JsonObject? = null,
        commands: List<NativeSlashCommand>? = null,
    ) {
        if (serverId.isBlank()) return
        val root = readCatalogCache()
        val updated = root[serverId].objectValue().toMutableMap()
        if (models != null) {
            updated["models"] = JsonArray(models.map { model ->
                val map = mutableMapOf<String, JsonElement>(
                    "provider" to JsonPrimitive(model.provider),
                    "id" to JsonPrimitive(model.id),
                    "value" to JsonPrimitive(model.id),
                    "label" to JsonPrimitive(model.label),
                    "efforts" to JsonArray(model.efforts.map { obj("id" to it.id, "label" to it.label) }),
                    "providerLabel" to JsonPrimitive(model.providerLabel),
                    "description" to JsonPrimitive(model.description),
                )
                model.supportsImages?.let { map["supportsImages"] = JsonPrimitive(it) }
                model.contextWindow?.let { map["contextWindow"] = JsonPrimitive(it) }
                model.maxTokens?.let { map["maxTokens"] = JsonPrimitive(it) }
                JsonObject(map)
            })
        }
        if (selected != null && selected.isNotEmpty()) updated["selected"] = selected
        if (commands != null) {
            updated["slashCommands"] = JsonArray(commands.map { obj("name" to it.name, "description" to it.description, "hint" to it.hint) })
        }
        store.catalogCacheJson = JsonObject(root + (serverId to JsonObject(updated))).toString()
    }
    internal fun openSession(id: String, preservePanel: Boolean = false) {
        if (connecting) return
        val opened = prepareSession(id, preservePanel) ?: return
        action { connection, epoch ->
            try { loadSession(connection, epoch, id, opened.first, opened.second) }
            catch (failure: Throwable) {
                if ((failure !is CancellationException || failure is TimeoutCancellationException) && epoch == generation && chat.sessionId == id && sessionRevision == opened.second)
                    update { copy(loading = false, error = failure.message ?: "无法载入会话") }
            }
        }
    }
    private fun prepareSession(id: String, preservePanel: Boolean): Pair<NativeSession?, Long>? {
        if (chat.busy || chat.offline || !catalogReady) return null
        if (draftSaveJob?.isActive == true) flushDrafts()
        val keepPanel = preservePanel && chat.sessionId == id && panel in RETAINED_TASK_PANELS
        saveImageDraft()
        cancelGitReview()
        if (!keepPanel) { retireDesktopLogin(); panel = ""; desktop.reset() }
        sessionRevision++
        val revision = sessionRevision
        historyImageReads.values.forEach { it.cancel() }; historyImageReads.clear(); historyImages.clear()
        history = emptyList(); beforeSeq = null
        val session = allSessions.find { it.id == id }
        val isSubagent = session?.origin == "subagent"
        val seededModels = if (isSubagent) emptyList() else chat.modelOptions.ifEmpty { cachedModels() }
        val seededCommands = if (isSubagent) emptyList() else chat.slashCommands.ifEmpty { cachedSlashCommands() }
        update { copy(sessionId = id, title = session?.title ?: "新会话", rows = emptyList(), queue = emptyList(), usage = null, approval = pendingApproval(id),
            hasOlder = false, loading = true, readOnly = if (session?.readOnly == true) "只读会话" else "",
            running = session?.running == true, draft = draftData.string(draftKey(id)), attachments = imageDrafts[draftKey(id)].orEmpty(), error = "",
            model = "", modelOptions = seededModels, slashCommands = seededCommands, modelCurrentId = "", modelCurrentProvider = "", modelCurrentEffort = "",
            permission = "", permissionCurrent = "", permissionOptions = emptyList(), planOn = false, banner = "") }
        return session to revision
    }
    private suspend fun loadSession(connection: MobileSessionTransport, epoch: Long, id: String, session: NativeSession?, revision: Long) {
        loadHistory(connection, epoch, id)
        if (epoch != generation || chat.sessionId != id || sessionRevision != revision) return
        if (session?.origin == "subagent") {
            update { copy(loading = false) }
            return
        }
        update {
            copy(
                loading = false,
                modelOptions = modelOptions.ifEmpty { cachedModels() },
                slashCommands = slashCommands.ifEmpty { cachedSlashCommands() },
            )
        }
        val modelsResult = runCatching {
            connection.host("session.models", obj("sessionId" to id)).objectValue()
        }.onFailure { failure ->
            if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
        }
        val commandsResult = runCatching {
            connection.host("commands/list", obj("args" to obj("agentId" to id))).arrayValue().map { command ->
                val item = command.objectValue()
                NativeSlashCommand(item.string("name"), item.string("description"), item["input"].objectValue().string("hint"))
            }
        }.onFailure { failure ->
            if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
        }
        if (epoch != generation || chat.sessionId != id || sessionRevision != revision) return
        modelsResult.onSuccess { catalog ->
            val routable = catalog["routableProviders"]?.arrayValue()?.map { it.text() }?.toSet()
            val models = catalog.objects("groups").flatMap { group ->
                if (routable != null && group.string("id") !in routable) emptyList() else group.objects("models").map { model ->
                    NativeModelOption(group.string("id"), model.string("id"), model.string("name").ifBlank { model.string("id") },
                        model["reasoning"].objectValue().objects("efforts").map { NativeModelEffort(it.string("id"), it.string("name").ifBlank { it.string("id") }) },
                        (model["inputModalities"] as? JsonArray)?.any { it.text() == "image" },
                        providerLabel = group.string("name").ifBlank { group.string("id") }, description = model.string("description"),
                        contextWindow = model["contextWindow"].number(), maxTokens = model["maxTokens"].number())
                }
            }
            val selected = if (chat.modelCurrentId.isNotBlank()) obj("provider" to chat.modelCurrentProvider, "model" to chat.modelCurrentId,
                "reasoningEffort" to chat.modelCurrentEffort) else (catalog["current"] ?: catalog["default"]).objectValue()
            writeCatalogCache(models = models, selected = selected)
            update { copy(modelOptions = models, modelCurrentProvider = selected.string("provider"), modelCurrentId = selected.string("model"),
                modelCurrentEffort = selected.string("reasoningEffort"), model = selected.string("model")) }
        }.onFailure {
            val fallbackModels = chat.modelOptions.ifEmpty { cachedModels() }
            val cachedSel = cachedSelectedModel()
            val resolvedProvider = chat.modelCurrentProvider.ifBlank { cachedSel.string("provider").ifBlank { fallbackModels.firstOrNull()?.provider.orEmpty() } }
            val resolvedModelId = chat.modelCurrentId.ifBlank { cachedSel.string("model").ifBlank { fallbackModels.firstOrNull()?.id.orEmpty() } }
            val resolvedEffort = if (chat.modelCurrentId.isNotBlank()) chat.modelCurrentEffort else cachedSel.string("reasoningEffort")
            update { copy(modelOptions = fallbackModels, modelCurrentProvider = resolvedProvider, modelCurrentId = resolvedModelId,
                modelCurrentEffort = resolvedEffort, model = resolvedModelId) }
        }
        commandsResult.onSuccess { commands ->
            writeCatalogCache(commands = commands)
            update { copy(slashCommands = commands) }
        }.onFailure {
            update { copy(slashCommands = slashCommands.ifEmpty { cachedSlashCommands() }) }
        }
    }
    private suspend fun loadHistory(connection: MobileSessionTransport, epoch: Long, id: String, older: Boolean = false) {
        val revision = sessionRevision
        val payload = obj("sessionId" to id, "maxMessages" to 50).toMutableMap()
        allSessions.find { it.id == id && it.origin == "subagent" }?.let { child ->
            require(child.parentSessionId.isNotBlank()) { "子智能体缺少父会话地址，请刷新会话列表" }
            payload["address"] = obj("kind" to "subagent", "parentSessionId" to child.parentSessionId, "childSessionId" to id, "mode" to "unknown")
        }
        if (older) payload["beforeSeq"] = jsonValue(beforeSeq)
        val result = connection.host("session.history", JsonObject(payload)).objectValue()
        val projections = connection.host("session.projections", obj("sessionId" to id)).objectValue()
        if (epoch != generation || chat.sessionId != id || sessionRevision != revision) return
        val events = result.objects("events")
        history = if (older) mergeHistory(events, history) else mergeHistory(history, events).sortedBy { historySeq(it) ?: Long.MAX_VALUE }
        history.forEach { entry ->
            val event = historyEvent(entry)
            if (event.string("type") == "approval/decided") {
                val key = id to event["data"].objectValue().string("id")
                liveApprovals.remove(key); resolvedApprovals.add(key)
            }
        }
        val minSeq = events.mapNotNull(::historySeq).minOrNull()
        if (older || beforeSeq == null) beforeSeq = minSeq
        val values = projections["values"].objectValue()
        val selection = values["modelSelection"].objectValue()
        val currentModel = listOf("next", "pending", "lastUsed").firstNotNullOfOrNull { selection[it] as? JsonObject } ?: obj()
        val permissions = values["permissions"].objectValue().string("currentValue")
        val plan = values["plan"].objectValue()
        val lastTurn = history.lastOrNull { historyEvent(it).string("type") in setOf("turn/start", "turn/end") }
        update { copy(rows = nativeHistoryRows(), queue = nativeQueuedMessages(values), usage = nativeSessionUsage(values), olderLoading = false, error = if (catalogReady) "" else error,
            title = values.string("title").ifBlank { title },
            running = lastTurn?.let { historyEvent(it).string("type") == "turn/start" } ?: running,
            hasOlder = if (older || beforeSeq == minSeq) result["hasMore"].flag() && minSeq != null else hasOlder,
            approval = pendingApproval(id), permission = PERMISSIONS.find { it.id == permissions }?.label ?: permissions.ifBlank { permission },
            permissionCurrent = permissions.ifBlank { permissionCurrent }, permissionOptions = PERMISSIONS,
            planOn = if (plan.isNotEmpty()) if (plan["pending"].flag()) !plan["active"].flag() else plan["active"].flag() else planOn,
            modelCurrentProvider = currentModel.string("provider").ifBlank { modelCurrentProvider },
            modelCurrentId = currentModel.string("model").ifBlank { modelCurrentId },
            modelCurrentEffort = if (currentModel.isNotEmpty()) currentModel.string("reasoningEffort") else modelCurrentEffort,
            model = currentModel.string("model").ifBlank { model }) }
        val sourceRows = chat.rows
        fun ownsImages() = epoch == generation && chat.sessionId == id && sessionRevision == revision
        if (sourceRows.none { row -> row.images.any { it.attachmentId.isNotBlank() && it.data.isEmpty() && it.error.isEmpty() } }) return
        viewModelScope.launch {
            resolveHistoryImages(sourceRows, onResolved = { image ->
                if (!ownsImages()) throw CancellationException("会话已切换")
                historyImages[image.attachmentId] = image
                update { copy(rows = nativeHistoryRows()) }
                if (image.error.isNotEmpty()) report("历史图片读取失败：${image.error}")
            }) { attachmentId ->
                if (!ownsImages()) throw CancellationException("会话已切换")
                val cached = historyImages[attachmentId]
                if (cached != null) {
                    if (cached.error.isNotEmpty()) throw IllegalStateException(cached.error)
                    obj("attachment" to obj("attachmentId" to attachmentId, "mediaType" to cached.mediaType), "data" to cached.data)
                } else {
                    val reading = historyImageReads.getOrPut(attachmentId) { viewModelScope.async {
                        try {
                            Result.success(connection.host("session.attachment", obj("sessionId" to id, "attachmentId" to attachmentId)).objectValue())
                        } catch (failure: Exception) {
                            currentCoroutineContext().ensureActive()
                            if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                            Result.failure(failure)
                        }
                    } }
                    try {
                        val value = reading.await().getOrThrow()
                        if (!ownsImages()) throw CancellationException("会话已切换")
                        value
                    } finally { if (historyImageReads[attachmentId] === reading) historyImageReads.remove(attachmentId) }
                }
            }
        }
    }
    private fun nativeHistoryRows() = foldNativeHistory(history).map { row -> row.copy(images = row.images.map { image ->
        historyImages[image.attachmentId] ?: image
    }) }
    private fun pendingApproval(id: String): NativeApproval? {
        val pending = historyApprovals(history).firstOrNull { (id to it.id) !in resolvedApprovals }?.let { liveApprovals[id to it.id] ?: it.copy(sessionId = id) }
            ?: liveApprovals.entries.firstOrNull { it.key.first == id && it.key !in resolvedApprovals }?.value
        return pending?.let { if (it.rpcId.isBlank()) it.copy(error = "正在同步审批连接，稍后重试") else it }
    }
    private fun normalizeStreamEvent(message: JsonObject): JsonObject {
        val type = message.string("type")
        val data = message["data"].objectValue()
        return when (type) {
            "assistant/delta", "thinking/delta" -> {
                val chunk = data["chunk"] ?: obj(
                    "type" to if (type == "thinking/delta") "reasoning-delta" else "text-delta",
                    "text" to data.string("text").ifBlank { data.string("delta").ifBlank { message.string("text").ifBlank { message.string("delta") } } },
                )
                JsonObject(message + ("type" to JsonPrimitive("assistant/chunk")) + ("data" to JsonObject(data + ("chunk" to chunk))))
            }
            "tool/result" -> {
                if (data["message"] is JsonObject) message
                else {
                    val callId = data.string("callId").ifBlank { message.string("callId").ifBlank { data.string("id") } }
                    val name = data.string("name").ifBlank { message.string("name").ifBlank { "tool" } }
                    val text = data.string("text").ifBlank { data.string("output").ifBlank { message.string("text") } }
                    val content = (data["content"] as? JsonArray) ?: JsonArray(listOf(obj("type" to "text", "text" to text)))
                    val synth = obj("source" to obj("callId" to callId, "name" to name), "content" to content)
                    JsonObject(message + ("data" to JsonObject(data + ("callId" to JsonPrimitive(callId)) + ("message" to synth))))
                }
            }
            else -> message
        }
    }
    private fun onMux(payload: JsonObject) {
        recentMuxActivity = true
        val envelope = payload["envelope"].objectValue()
        val event = (envelope["payload"] ?: envelope).objectValue()
        val type = event.string("type")
        if (type in setOf("host/session-added", "host/session-removed", "host/session-status", "host/workspace-changed",
                "host/workspace-removed", "host/workspace-order-changed", "host/archived-sessions-changed") ||
            type == "session/projection" && event.string("key") in setOf("title", "sessionListMetadata")) {
            action { connection, epoch -> refreshCatalog(connection, epoch) }
        }
        val owner = event.string("sessionId")
        if (type == "approval/requested") {
            val id = event.string("approvalId")
            val rpcId = payload.string("rpcId").ifBlank { envelope.string("rpcId") }
            if (id.isNotBlank() && owner.isNotBlank() && rpcId.isNotBlank()) {
                resolvedApprovals.remove(owner to id)
                liveApprovals[owner to id] = NativeApproval(id, event.string("toolName"), event.string("reason"), "",
                    listOf(NativeApprovalAction("rejected", "拒绝"), NativeApprovalAction("allowed-once", "允许一次")), rpcId, owner)
                if (owner == chat.sessionId) update { copy(approval = pendingApproval(owner)) }
            }
            return
        }
        if (type == "approval/resolved") {
            val key = owner to event.string("approvalId")
            liveApprovals.remove(key); resolvedApprovals.add(key)
            if (owner == chat.sessionId) { update { copy(approval = pendingApproval(owner)) }; refreshHistory() }
            return
        }
        if (owner != chat.sessionId) return
        when (type) {
            "host/session-status", "session/running" -> { update { copy(running = event["running"].flag()) }; refreshHistory() }
            "session/event" -> {
                val rawMessage = event["event"] as? JsonObject
                if (rawMessage == null || rawMessage.isEmpty()) {
                    refreshHistory()
                    return
                }
                val eventType = rawMessage.string("type")
                val message = normalizeStreamEvent(rawMessage)
                val entry = obj("event" to message)
                val seq = historySeq(entry)
                if (seq == null || history.none { historySeq(it) == seq }) {
                    history = history + entry
                    update { copy(
                        rows = nativeHistoryRows(),
                        approval = pendingApproval(owner),
                        running = when (eventType) {
                            "turn/start", "turn/started" -> true
                            "turn/end", "turn/completed", "turn/error", "turn/interrupt" -> false
                            else -> running
                        },
                    ) }
                }
                if (eventType in TERMINAL_OR_INTERACTIVE_SESSION_EVENTS) refreshHistory()
            }
            else -> refreshHistory()
        }
    }
    private fun refreshHistory() {
        if (chat.sessionId.isBlank() || client == null) return
        if (refreshingHistory) { historyDirty = true; return }
        refreshingHistory = true
        val id = chat.sessionId
        action { connection, epoch -> try { loadHistory(connection, epoch, id) } finally {
            if (epoch == generation) { refreshingHistory = false; if (historyDirty) { historyDirty = false; refreshHistory() } }
        } }
    }
    private fun startPoll() {
        pollJob?.cancel(); if (!foreground) return
        pollJob = viewModelScope.launch {
            while (isActive) {
                delay(4_000)
                if (recentMuxActivity) {
                    recentMuxActivity = false
                    continue
                }
                if (client?.connected == true && (chat.running || chat.approval != null || chat.queue.isNotEmpty())) refreshHistory()
            }
        }
    }
    fun onForeground() {
        foreground = true
        if (route != Route.Chat) return
        if (client?.connected != true) {
            if (authenticationRejected || connectionJob?.isActive == true) return
            when {
                activeTargetKind == ActiveTargetKind.CLOUD && cloudSession != null -> connectCloudSpace(lastCloudSpaceId)
                computers.any { it.serverId == selectedServer } -> reopenComputer(selectedServer)
                else -> { error = "配对尚未完成，请在电脑端刷新二维码后重新扫描"; route = Route.Connect }
            }
            return
        }
        action { connection, epoch ->
            if (!catalogReady) syncCatalog(connection, epoch, preserveTasks = true)
            else {
                refreshCatalog(connection, epoch)
                if (epoch != generation) return@action
                refreshHistory()
            }
            if (epoch == generation) startPoll()
        }
    }
    fun onBackground() { if (draftSaveJob?.isActive == true) flushDrafts(); foreground = false; pollJob?.cancel() }
    fun onNetworkAvailable() { if (foreground && reconnectEnabled && route == Route.Chat && connectionJob?.isActive != true && client?.connected != true) onForeground() }
    internal fun onChatAction(request: NativeChatAction) {
        if (request.type == "draft") { if (request.sessionId == chat.sessionId && chat.readOnly.isBlank()) saveDraft(request.sessionId, request.text); return }
        if (request.type == "refresh") { onForeground(); return }
        if (request.type == "new") { panel = "new"; return }
        if (request.type == "open") { openSession(request.sessionId); return }
        if (request.sessionId != chat.sessionId) return
        if (request.type == "retry") { if (chat.offline || !catalogReady) onForeground() else openSession(request.sessionId); return }
        if (connecting || chat.offline || !catalogReady || chat.busy || chat.loading || chat.readOnly.isNotBlank() && request.type != "older") return
        val id = request.sessionId
        val submitted = request.text
        update { copy(busy = true, banner = "") }
        action { connection, epoch ->
            try {
                when (request.type) {
                    "older" -> { update { copy(olderLoading = true) }; loadHistory(connection, epoch, id, true) }
                    "send" -> {
                        if (chat.approval != null || submitted.isBlank() && chat.attachments.isEmpty()) return@action
                        val attachments = chat.attachments
                        require(attachments.isEmpty() || chat.modelOptions.find { it.provider == chat.modelCurrentProvider && it.id == chat.modelCurrentId }?.supportsImages != false) {
                            "当前模型不支持图片，请切换模型或移除图片后发送"
                        }
                        require(request.mode in setOf("queue", "steer")) { "未知发送方式" }
                        if (submitted.trim().startsWith('/')) command(connection, id, submitted.trim(), attachments)
                        else {
                            val owner = draftKey(id)
                            val mode = if (chat.running) request.mode else "queue"
                            val pending = unconfirmedPrompts[owner]?.takeIf { it.text == submitted && it.images == attachments && it.mode == mode }
                                ?: PendingPrompt(UUID.randomUUID().toString(), submitted, attachments.toList(), mode).also { unconfirmedPrompts[owner] = it }
                            val receipt = connection.host("session.prompt", obj("sessionId" to id, "requestId" to pending.requestId, "mode" to pending.mode, "content" to
                                listOfNotNull(submitted.takeIf { it.isNotBlank() }?.let { obj("type" to "text", "text" to it) }) +
                                attachments.map { obj("type" to "image", "mediaType" to it.mediaType, "data" to it.data) })).objectValue()
                            val accepted = receipt["accepted"].flag() || (receipt.string("id").isNotBlank() && receipt.string("type") == "user/message")
                            check(accepted) { "未能确认消息发送，请同步后重试" }
                            if (unconfirmedPrompts[owner] === pending) unconfirmedPrompts.remove(owner)
                        }
                        if (epoch == generation && chat.sessionId == id) {
                            if (chat.draft == submitted) saveDraft(id, "", immediate = true)
                            imageDrafts.remove(draftKey(id)); update { copy(attachments = emptyList(), running = true) }; loadHistory(connection, epoch, id)
                        }
                    }
                    "queue" -> {
                        val item = chat.queue.find { it.id == request.id } ?: error("这条消息已不在待发送队列，请等待同步")
                        require(request.line in setOf("edit", "remove", "steer")) { "未知队列操作" }
                        val mutation = obj("kind" to request.line).toMutableMap()
                        when (request.line) {
                            "edit" -> {
                                require(item.editable && !item.hasAttachments && submitted.isNotBlank()) { "只能编辑非空的纯文本待发送消息" }
                                mutation["content"] = JsonArray(listOf(obj("type" to "text", "text" to submitted)))
                            }
                            "steer" -> require(item.target == "next-turn" && chat.running) { "当前回复已结束，无法转入这条消息" }
                        }
                        val result = connection.host("session.updateQueue", obj("sessionId" to id, "itemId" to item.id, "action" to JsonObject(mutation))).objectValue()
                        check(result["accepted"].flag()) { "未能确认队列操作，请同步后查看" }
                        if (epoch == generation && chat.sessionId == id) loadHistory(connection, epoch, id)
                    }
                    "cancel" -> connection.host("session.cancel", obj("sessionId" to id))
                    "model" -> {
                        require(chat.modelOptions.any { it.provider == request.provider && it.id == request.model })
                        val value = obj("sessionId" to id, "provider" to request.provider, "model" to request.model, "saveAsDefault" to false).toMutableMap()
                        if (request.reasoningEffort.isNotEmpty()) value["reasoningEffort"] = JsonPrimitive(request.reasoningEffort)
                        connection.host("session.selectModel", JsonObject(value))
                        if (epoch == generation && chat.sessionId == id) update { copy(model = request.model, modelCurrentProvider = request.provider,
                            modelCurrentId = request.model, modelCurrentEffort = request.reasoningEffort) }
                    }
                    "permission" -> { require(PERMISSIONS.any { it.id == request.id }); command(connection, id, "/permission ${request.id}") }
                    "planOff" -> command(connection, id, "/plan off")
                    "slash" -> command(connection, id, request.line)
                    "approve" -> {
                        val approval = chat.approval ?: return@action
                        require(approval.id == request.approvalId && approval.actions.any { it.id == request.actionId })
                        require(approval.sessionId == id && approval.rpcId.isNotBlank()) { "审批连接尚未同步，请稍后重试" }
                        connection.host("respond", obj("rpcId" to approval.rpcId, "value" to
                            obj("sessionId" to id, "approvalId" to approval.id, "outcome" to request.actionId)))
                        if (epoch == generation && chat.sessionId == id) {
                            liveApprovals.remove(id to approval.id); resolvedApprovals.add(id to approval.id)
                            update { copy(approval = pendingApproval(id)) }
                        }
                    }
                }
                if (epoch == generation && chat.sessionId == id && request.type !in setOf("older", "send", "model", "queue")) loadHistory(connection, epoch, id)
            } finally { if (epoch == generation) update { copy(busy = false, olderLoading = false) } }
        }
    }
    private suspend fun command(connection: MobileSessionTransport, id: String, line: String, images: List<NativeImage> = emptyList()) {
        val result = connection.host("commands/execute", obj("args" to obj("agentId" to id, "line" to line,
            "submittedAttachments" to images.map { obj("type" to "image", "mediaType" to it.mediaType, "data" to it.data) }))).objectValue()
        require(result.string("commandId").isNotBlank()) { "未知命令：$line" }
        val value = result["result"].objectValue(); require(value.string("kind") != "error") { value.string("text") }
    }
    internal fun addImage(server: String, session: String, image: NativeImage) {
        if (selectedServer == server && session == chat.sessionId && chat.readOnly.isBlank()) update { copy(attachments = attachments + image) }
    }
    internal fun attachmentOwner() = selectedServer to chat.sessionId
    internal fun removeImage(index: Int) { update { copy(attachments = attachments.filterIndexed { i, _ -> i != index }) } }
    internal fun createSession(workspaceId: String? = null) = panelAction { connection, epoch ->
        val result = connection.host("session.create", if (workspaceId == null) obj() else obj("workspaceId" to workspaceId)).objectValue()
        if (epoch != generation) return@panelAction
        val id = result.string("sessionId"); require(id.isNotBlank()) { "新会话未返回 id" }
        panel = ""; openSession(id); refreshCatalog(connection, epoch)
    }
    internal fun browse(path: String = "") = panelAction { connection, epoch ->
        val revision = panelRevision
        val opened = sessionRevision
        val owner = chat.sessionId
        val data = connection.host("host.listDirectory", if (path.isBlank()) obj() else obj("path" to path)).objectValue()
        if (epoch == generation && chat.sessionId == owner && sessionRevision == opened && panelRevision == revision) { panelData = data; panel = "browse" }
    }
    internal fun createDirectory(name: String) = panelAction { connection, epoch ->
        val path = panelData.string("path")
        connection.host("host.createDirectory", obj("path" to path, "name" to name))
        val data = connection.host("host.listDirectory", obj("path" to path)).objectValue()
        if (epoch == generation) panelData = data
    }
    internal fun registerDirectory() = panelAction { connection, epoch ->
        val existing = workspaces.find { it.path == panelData.string("path") }
        val created = if (existing == null) connection.host("workspace.create", obj("path" to panelData.string("path"))).objectValue() else obj()
        val id = existing?.id ?: created["workspace"].objectValue().string("workspaceId")
        require(id.isNotBlank()) { "工作区创建失败" }
        val session = connection.host("session.create", obj("workspaceId" to id)).objectValue().string("sessionId")
        require(session.isNotBlank()) { "新会话未返回 id" }
        if (epoch == generation) { panel = ""; openSession(session); refreshCatalog(connection, epoch) }
    }
    internal fun sessionAction(method: String, row: NativeSession, title: String = "") = panelAction { connection, epoch ->
        val payload = obj("sessionId" to row.id).toMutableMap()
        if (method == "session.rename") payload["title"] = JsonPrimitive(title)
        val result = connection.host(method, JsonObject(payload)).objectValue()
        if (epoch == generation) {
            refreshCatalog(connection, epoch)
            if (method == "session.fork" && result.string("sessionId").isNotEmpty()) openSession(result.string("sessionId"))
            if (method == "session.delete" && chat.sessionId == row.id) update { copy(sessionId = "", rows = emptyList(), draft = "") }
        }
    }
    internal fun moveSession(row: NativeSession, direction: Int) = panelAction { connection, epoch ->
        val siblings = allSessions.filter { it.workspaceId == row.workspaceId && !it.archived }
        val index = siblings.indexOfFirst { it.id == row.id }
        if (row.workspaceId.isBlank() || index + direction !in siblings.indices) return@panelAction
        val payload = if (direction < 0) obj("workspaceId" to row.workspaceId, "sessionId" to row.id, "beforeSessionId" to siblings[index - 1].id)
            else obj("workspaceId" to row.workspaceId, "sessionId" to siblings[index + 1].id, "beforeSessionId" to row.id)
        connection.host("workspace.insertSessionBefore", payload)
        if (epoch == generation) refreshCatalog(connection, epoch)
    }
    internal fun workspaceAction(method: String, workspace: NativeWorkspace, title: String = "") = panelAction { connection, epoch ->
        val payload = obj("workspaceId" to workspace.id).toMutableMap()
        if (method == "workspace.rename") payload["title"] = JsonPrimitive(title)
        connection.host(method, JsonObject(payload))
        if (epoch == generation) refreshCatalog(connection, epoch)
    }
    internal fun findSessions(query: String) = panelAction { connection, epoch ->
        val revision = panelRevision
        val opened = sessionRevision
        val owner = chat.sessionId
        val data = connection.host("session.search", obj("query" to query)).objectValue()
        if (epoch == generation && chat.sessionId == owner && sessionRevision == opened && panelRevision == revision) panelData = data
    }
    internal fun openGit() = panelAction { connection, epoch ->
        val owner = chat.sessionId
        val revision = panelRevision
        val opened = sessionRevision
        val cwd = currentSession()?.cwd?.takeIf { it.isNotBlank() } ?: error("当前会话没有工作目录")
        fun ownsRequest() = epoch == generation && chat.sessionId == owner && sessionRevision == opened && currentSession()?.cwd == cwd && panelRevision == revision
        val status = connection.git("git-status", cwd).objectValue()
        if (!ownsRequest()) return@panelAction
        require(status["isRepo"]?.let { it is JsonPrimitive && it.booleanOrNull != null } == true) { "Git 状态不可用，请确认电脑端的工作区权限" }
        val branches = if (status["isRepo"].flag()) connection.git("git-branch-list", cwd) else obj()
        if (!ownsRequest()) return@panelAction
        val entries = if (status["isRepo"].flag()) connection.git("git-status-entries", cwd) else obj()
        if (ownsRequest()) { cancelGitReview(); gitRemaining = emptyList(); gitCompleted = emptyList(); panelData = obj("status" to status, "branches" to branches, "entries" to entries); panel = "git" }
    }
    internal fun viewPullRequest() = panelAction { connection, epoch ->
        val owner = chat.sessionId
        val revision = panelRevision
        val cwd = currentSession()?.cwd ?: throw IllegalStateException("当前会话没有工作目录")
        val result = connection.git("git-pull-request", cwd).objectValue()
        val pr = (result["pr"] ?: result["value"].objectValue()["pr"]).objectValue()
        val url = pr.string("url")
        require(url.startsWith("https://") || url.startsWith("http://")) { "当前分支没有可查看的 PR" }
        if (epoch == generation && chat.sessionId == owner && currentSession()?.cwd == cwd && panelRevision == revision) externalUrl = url
    }
    internal fun gitAction(steps: List<String>, payload: JsonObject = obj(), completed: List<String> = emptyList(), reviewedPR: JsonObject? = null) = panelAction { connection, epoch ->
        requireNativeGitSelection(steps, payload)
        val cwd = currentSession()?.cwd ?: error("当前会话没有工作目录")
        val owner = chat.sessionId
        if (gitSession != owner || gitReviewEpoch != epoch || gitRoot != cwd) { gitDraftTitle = ""; gitDraftBody = "" }
        gitPayload = payload; gitSession = owner; gitRunEpoch = epoch; gitRoot = cwd; gitRemaining = steps; gitCompleted = completed
        for (step in steps) {
            require(epoch == generation && chat.sessionId == owner && currentSession()?.cwd == cwd) { "电脑或工作区已切换，剩余 Git 操作已停止" }
            if (step == "git-create-change-request" && reviewedPR == null) {
                gitReviewEpoch = epoch
                gitReviewRevision++
                gitDraftCandidate = null
                gitReview = true
                return@panelAction
            }
            val request = if (step == "git-create-change-request") obj("input" to reviewedPR) else payload
            val result = connection.git(step, cwd, request).objectValue()
            require(epoch == generation && chat.sessionId == owner && currentSession()?.cwd == cwd) { "电脑或工作区已切换，剩余 Git 操作已停止" }
            require(result.string("status") != "confirmation_required") { "请先创建并切换工作分支，再执行此操作" }
            gitCompleted = gitCompleted + step
            gitRemaining = gitRemaining.drop(1)
        }
        if (epoch == generation && chat.sessionId == owner && currentSession()?.cwd == cwd) { panel = ""; report("Git 操作完成") }
    }
    internal fun cancelGitReview() {
        gitReview = false
        gitReviewRevision++
        gitDraftCandidate = null
    }
    private fun ownsGitReview() = gitReview && gitReviewEpoch == generation && chat.sessionId == gitSession && currentSession()?.cwd == gitRoot
    internal fun generateGitDraft() = panelAction { connection, epoch ->
        require(ownsGitReview()) { "电脑或会话已切换，请重新打开 Git" }
        val revision = gitReviewRevision
        val cwd = currentSession()?.cwd ?: error("当前会话没有工作目录")
        val result = connection.git("git-create-change-request", cwd, obj("input" to obj("generateOnly" to true))).objectValue()
        if (epoch == generation && ownsGitReview() && revision == gitReviewRevision) gitDraftCandidate = result
    }
    internal fun applyGitDraft() {
        if (!ownsGitReview() || panelBusy) return
        val candidate = gitDraftCandidate ?: return
        gitDraftTitle = candidate.string("title")
        gitDraftBody = candidate.string("body")
        gitDraftCandidate = null
    }
    internal fun confirmGitReview() {
        if (panelBusy || chat.offline) return
        if (!ownsGitReview()) { cancelGitReview(); report("电脑或会话已切换，请重新打开 Git"); return }
        if (gitDraftTitle.isBlank()) return
        val reviewed = obj("title" to gitDraftTitle.trim(), "body" to gitDraftBody, "preserveProvided" to true)
        cancelGitReview()
        gitAction(gitRemaining, gitPayload, gitCompleted, reviewed)
    }
    internal fun retryGit() {
        if (gitRunEpoch != generation || chat.sessionId != gitSession || currentSession()?.cwd != gitRoot) { report("电脑或工作区已切换，请重新打开 Git"); return }
        val completed = gitCompleted
        val remaining = gitRemaining
        gitAction(remaining, gitPayload, completed)
    }
    private fun panelAction(work: suspend (MobileSessionTransport, Long) -> Unit) {
        if (connecting || panelBusy || chat.offline || chat.loading || !catalogReady || client == null) return
        val originPanel = panel
        val originPanelRevision = panelRevision
        val originSessionRevision = sessionRevision
        val originSession = chat.sessionId
        panelError = ""
        panelBusy = true
        action { connection, epoch ->
            try {
                if (epoch == generation && chat.sessionId == originSession && sessionRevision == originSessionRevision && panelRevision == originPanelRevision) work(connection, epoch)
            }
            catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (epoch == generation && chat.sessionId == originSession && panel == originPanel && panelRevision == originPanelRevision) {
                    val message = failure.message ?: "电脑没有响应"
                    if (originPanel in setOf("new", "work")) panelError = message else report(message)
                }
            } finally { if (epoch == generation) panelBusy = false }
        }
    }
    fun persistScheme(value: String) { scheme = value; store.scheme = value }
    fun saveIceConfig(raw: String): String? {
        return try {
            val parsed = IceServerConfigCodec.parseUserInput(raw)
            val encoded = IceServerConfigCodec.encodeJson(parsed)
            store.iceConfigJson = encoded
            iceConfigJson = encoded
            null
        } catch (e: IllegalArgumentException) {
            e.message ?: "STUN/TURN 配置格式无效"
        }
    }
    internal fun importLegacy(raw: String) {
        val data = Json.parseToJsonElement(raw).objectValue()
        val legacy = Json.parseToJsonElement(data.string("computers").ifBlank { "{}" }).objectValue()
        val imported = legacy.map { (id, entry) ->
            val record = entry.objectValue()
            SavedComputer(id, record.string("deviceId"), record.string("deviceSecret"), record.string("daemonPublicKeyB64"),
                record.string("relayEndpoint"), record["useTls"].flag(), record.string("computerName").ifBlank { "我的电脑" }, record["savedAt"].number() ?: 0)
        }.filter { it.deviceId.isNotBlank() && it.deviceSecret.isNotBlank() && it.relayEndpoint.isNotBlank() && it.daemonPublicKeyB64.isNotBlank() }
        for (record in imported) if (readComputers().none { it.serverId == record.serverId }) persist(record)
        val migrated = mutableMapOf<String, JsonElement>()
        for ((server, value) in data["drafts"].objectValue()) {
            val drafts = Json.parseToJsonElement(value.text()).objectValue()
            for ((session, text) in drafts) migrated["$server/$session"] = text
        }
        draftData = JsonObject(migrated + draftData); store.draftsJson = draftData.toString(); store.nativeMigrationDone = true
        computers = readComputers()
        if (route == Route.Connect && computers.isNotEmpty()) reopenComputer()
    }
    override fun onCleared() { if (draftSaveJob?.isActive == true) flushDrafts(); retireDesktopLogin(); desktop.reset(); client?.close(); super.onCleared() }
    companion object {
        private val RETAINED_TASK_PANELS = setOf("work", "new", "settings", "sessions", "browse", "desktop")
        private val TERMINAL_OR_INTERACTIVE_SESSION_EVENTS = setOf(
            "turn/end", "turn/completed", "turn/error", "turn/interrupt",
            "approval/asked", "approval/decided", "approval/requested", "approval/resolved",
            "question/asked", "question/decided", "question/requested", "question/resolved",
        )
        internal val PERMISSIONS = listOf(NativePermissionOption("read-only", "仅可查看"),
            NativePermissionOption("workspace-write", "可写入工作区"), NativePermissionOption("danger-full-access", "完全权限"))
    }
}
