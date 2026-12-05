package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.pair.*
import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.store.DeviceStore
import ai.deepseek.harness.mobile.ui.*
import android.content.ComponentCallbacks2
import android.os.Build
import androidx.compose.runtime.*
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.*
import java.util.Base64
import java.util.UUID

enum class Route { Connect, Permission, Scan, Chat }
enum class ActiveTargetKind { NONE, COMPUTER, CLOUD }

private fun parseExtraIceServers(store: DeviceStore): List<IceServerConfig> =
    try { IceServerConfigCodec.parseUserInput(store.iceConfigJson) } catch (_: Exception) { emptyList() }

@Immutable
internal data class HostSettingNamespace(
    val ns: String,
    val revision: Long,
    val value: JsonObject,
    val base: JsonObject = obj(),
    val user: JsonObject = obj(),
    val schema: JsonObject = obj(),
    val secrets: List<JsonObject> = emptyList(),
)

@Immutable
internal data class HostCredentialState(
    val ref: String,
    val configured: Boolean,
    val source: String = "",
    val writable: Boolean = true,
)

class DshViewModel(
    private val store: DeviceStore,
    private val savedStateHandle: SavedStateHandle? = null,
    private val deferInitialStoreLoad: Boolean = false,
    private val createClient: (Offer, SavedComputer?, String, (SavedComputer) -> Unit, (JsonObject) -> Unit, (String) -> Unit) -> RelayClient =
        { offer, saved, device, persist, mux, name ->
            RelayClient(offer, saved, device, persist, mux, name, extraIceServers = parseExtraIceServers(store))
        },
) : ViewModel() {
    constructor(
        deviceStore: DeviceStore,
        webRtcPeerFactory: WebRtcPeerFactory?,
        savedStateHandle: SavedStateHandle? = null,
        deferInitialStoreLoad: Boolean = false,
    ) : this(
        store = deviceStore,
        savedStateHandle = savedStateHandle,
        deferInitialStoreLoad = deferInitialStoreLoad,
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
    private var routeState by mutableStateOf(Route.Connect)
    var route: Route
        get() = routeState
        set(value) {
            routeState = value
            savedStateHandle?.set(KEY_ROUTE, value.name)
        }
    var paste by mutableStateOf("")
    var error by mutableStateOf("")
    var connecting by mutableStateOf(false)
        private set
    var autoConnecting by mutableStateOf(false)
        private set
    var connectionStatus by mutableStateOf("")
        private set
    var transportMode by mutableStateOf<TransportMode?>(null)
        private set
    var computerConnectionHints by mutableStateOf<Map<String, String>>(emptyMap())
        private set
    var cloudConnectionHint by mutableStateOf("")
        private set
    var iceConfigJson by mutableStateOf(if (deferInitialStoreLoad) "" else store.iceConfigJson)
        private set
    val canRetryConnection get() = route == Route.Connect && !connecting && (lastConnectionOffer != null || lastCloudSpaceId.isNotBlank()) && !authenticationRejected
    val selectedComputerId get() = selectedServer
    fun isCurrentComputer(serverId: String) = activeTargetKind == ActiveTargetKind.COMPUTER && selectedServer == serverId
    var activeTargetKind by mutableStateOf(ActiveTargetKind.NONE)
        private set
    val isCloudConnected: Boolean
        get() = cloudSession != null &&
            activeTargetKind == ActiveTargetKind.CLOUD &&
            route == Route.Chat &&
            !chat.offline &&
            client?.connected == true
    private val storageJson = Json { ignoreUnknownKeys = true; coerceInputValues = true }
    private val computerSerializer = ListSerializer(SavedComputer.serializer())
    var cloudSession by mutableStateOf(if (deferInitialStoreLoad) null else readCloudSession())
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
    var cloudRedeemBusy by mutableStateOf(false)
        private set
    var cloudRedeemError by mutableStateOf("")
        private set
    var cloudRedeemMessage by mutableStateOf("")
        private set
    var cloudSandboxConfigBusy by mutableStateOf(false)
        private set
    var cloudSandboxConfigError by mutableStateOf("")
        private set
    var cloudSandboxConfigMessage by mutableStateOf("")
        private set
    var cloudLinkedServers by mutableStateOf<List<CloudLinkedServer>>(emptyList())
        private set
    var cloudLinkedServersEnabled by mutableStateOf(false)
        private set
    var cloudLinkedServersCached by mutableStateOf(false)
        private set
    var cloudLinkedServersIssuer by mutableStateOf("")
        private set
    var cloudLinkedServersBusy by mutableStateOf(false)
        private set
    var cloudLinkedServersError by mutableStateOf("")
        private set
    var cloudLinkedServerMessage by mutableStateOf("")
        private set
    var cloudLinkedServerSecret by mutableStateOf<CloudLinkedServerSecretResult?>(null)
        private set
    var cloudPendingSwitchOrigin by mutableStateOf("")
        private set
    private var cloudBillingSeq = 0L
    private var cloudRedeemSeq = 0L
    private var cloudSandboxConfigSeq = 0L
    private var cloudAccountRefreshSeq = 0L
    private var manualAccountRefreshSeq = 0L
    private var cloudAccountEpoch = 0L
    private var cloudLinkedServersSeq = 0L
    private var cloudLinkedServersActionSeq = 0L
    private data class PatchedSpaceFields(
        val sandboxMachineSize: String,
        val sandboxMachineSizeExplicit: Boolean?,
        val sandboxConfigAllowed: Boolean?,
    )
    private val cloudSpacePatchSeq = mutableMapOf<String, Long>()
    private val cloudSpacePatchedFields = mutableMapOf<String, PatchedSpaceFields>()
    private fun sameCloudSession(a: CloudSessionRecord?, b: CloudSessionRecord?): Boolean {
        if (a == null || b == null) return false
        return a.serverOrigin == b.serverOrigin &&
            a.accessToken == b.accessToken &&
            a.user?.id.orEmpty() == b.user?.id.orEmpty()
    }
    private fun invalidateCloudOperations(accountChanged: Boolean = false) {
        if (accountChanged) {
            cloudAccountEpoch++
            cloudAccountRefreshSeq++
            cloudSpacePatchSeq.clear()
            cloudSpacePatchedFields.clear()
            cloudLinkedServersSeq++
            cloudLinkedServersActionSeq++
            cloudLinkedServersEnabled = false
            cloudLinkedServersCached = false
            cloudLinkedServersIssuer = ""
            cloudLinkedServersBusy = false
            cloudLinkedServerSecret = null
            cloudLinkedServersError = ""
            cloudLinkedServerMessage = ""
        }
        manualAccountRefreshSeq++
        cloudBillingSeq++
        cloudRedeemSeq++
        cloudSandboxConfigSeq++
        cloudBillingBusy = false
        cloudRedeemBusy = false
        cloudSandboxConfigBusy = false
        cloudAuthBusy = false
    }
    private fun mergeRefreshedCloudSpaces(
        refreshedSpaces: List<CloudSpaceSummary>,
        patchSnapshot: Map<String, Long>,
    ): List<CloudSpaceSummary> = refreshedSpaces.map { incoming ->
        val currentSeq = cloudSpacePatchSeq[incoming.id] ?: 0L
        val snapSeq = patchSnapshot[incoming.id] ?: 0L
        val patched = if (currentSeq > snapSeq) cloudSpacePatchedFields[incoming.id] else null
        if (patched == null) {
            incoming
        } else {
            incoming.copy(
                sandboxMachineSize = patched.sandboxMachineSize.ifBlank { incoming.sandboxMachineSize },
                sandboxMachineSizeExplicit = patched.sandboxMachineSizeExplicit ?: incoming.sandboxMachineSizeExplicit,
                sandboxConfigAllowed = patched.sandboxConfigAllowed ?: incoming.sandboxConfigAllowed,
            )
        }
    }
    private fun prepareCloudSpaceSwitch(spaceId: String): CloudSessionRecord? {
        val current = cloudSession ?: return null
        val target = spaceId.trim()
        if (target.isBlank()) return null
        val updated = current.copy(activeSpaceId = target, savedAt = System.currentTimeMillis())
        persistCloudSession(updated)
        invalidateCloudOperations(accountChanged = false)
        cloudBillingSummary = null
        cloudBillingError = ""
        cloudRedeemError = ""
        cloudRedeemMessage = ""
        cloudSandboxConfigError = ""
        cloudSandboxConfigMessage = ""
        refreshCloudBilling(target)
        return updated
    }
    internal fun isOwnedCloudSpace(session: CloudSessionRecord?, spaceId: String = session?.activeSpaceId.orEmpty()): Boolean {
        val current = session ?: return false
        val userId = current.user?.id.orEmpty().trim()
        val cleanSpace = spaceId.trim().ifBlank { current.activeSpaceId.trim() }
        if (userId.isBlank() || cleanSpace.isBlank()) return false
        val target = current.spaces.find { it.id == cleanSpace } ?: return false
        return target.ownerUserId.trim() == userId
    }
    private fun resolveOwnedRedeemSpaceId(session: CloudSessionRecord, spaceId: String): String {
        val cleanSpace = spaceId.trim().ifBlank { session.activeSpaceId.trim() }
        return if (isOwnedCloudSpace(session, cleanSpace)) cleanSpace else ""
    }
    private val defaultCloudApi by lazy { OkHttpCloudGatewayApi() }
    private var customCloudApi: CloudGatewayApi? = null
    internal var cloudApi: CloudGatewayApi
        get() = customCloudApi ?: defaultCloudApi
        set(value) { customCloudApi = value }
    internal var createCloudClient: (CloudSessionRecord, (JsonObject) -> Unit, (CloudHelloAck) -> Unit) -> MobileSessionTransport = { session, mux, ack ->
        CloudGatewayClient(
            serverUrl = session.serverOrigin,
            accessToken = session.accessToken,
            spaceId = session.activeSpaceId,
            onMux = mux,
            onSpaceAck = ack,
        )
    }
    private var pasteExpandedState by mutableStateOf(savedStateHandle?.get<Boolean>(KEY_PASTE_EXPANDED) ?: false)
    var pasteExpanded: Boolean
        get() = pasteExpandedState
        private set(value) {
            pasteExpandedState = value
            savedStateHandle?.set(KEY_PASTE_EXPANDED, value)
        }
    var pasteFocusRequestId by mutableLongStateOf(0L)
        private set
    var scheme by mutableStateOf(if (deferInitialStoreLoad) "" else store.scheme)
    internal var externalUrl by mutableStateOf("")
    private var chatState by mutableStateOf(NativeChatState())
    internal var chat: NativeChatState
        get() = chatState
        private set(value) {
            chatState = value
            savedStateHandle?.set(KEY_SESSION_ID, value.sessionId)
        }
    internal var uiOwnerEpoch by mutableStateOf("0:0")
        private set
    private var spaceSwitchCounter = 0L
    internal var workspaces by mutableStateOf(emptyList<NativeWorkspace>())
        private set
    internal var allSessions by mutableStateOf(emptyList<NativeSession>())
        private set
    private var catalogBlankSessions = emptyList<NativeSession>()
    internal var mentionFiles by mutableStateOf(emptyList<String>())
        private set
    private var mentionFilesSessionId = ""
    internal var mentionSessions by mutableStateOf(emptyList<NativeMentionSession>())
        private set
    private var mentionSessionsSessionId = ""
    private var dynamicPermissionsServer = ""
    private var dynamicPermissions = emptyList<NativePermissionOption>()
    internal var agentPresets by mutableStateOf(emptyList<NativeAgentPreset>())
        private set
    internal var subagentList by mutableStateOf(emptyList<NativeSession>())
        private set
    private val sessionGitCache = mutableMapOf<String, Pair<String, Int>>()
    private var presetsLoadedServer = ""
    internal var selectedAgentPresetId by mutableStateOf("")
    internal var newDirectoryName by mutableStateOf("")
    private var sessionRevision = 0L
    private var panelRevision = 0L
    private var panelValue by mutableStateOf("")
    internal var panel: String
        get() = panelValue
        set(value) {
            if (panelValue != value) { panelRevision++; panelError = "" }
            panelValue = value
            savedStateHandle?.set(KEY_PANEL, value)
        }
    private var settingsSectionState by mutableStateOf(savedStateHandle?.get<String>(KEY_SETTINGS_SECTION).orEmpty())
    internal var settingsSection: String
        get() = settingsSectionState
        set(value) {
            settingsSectionState = value
            savedStateHandle?.set(KEY_SETTINGS_SECTION, value)
        }
    internal var desktopReturnPanel by mutableStateOf("")
    internal var hostSettingsNamespaces by mutableStateOf<List<HostSettingNamespace>>(emptyList())
        private set
    internal var hostSettingsWritable by mutableStateOf(true)
        private set
    internal var hostSettingsLoading by mutableStateOf(false)
        private set
    internal var hostSettingsBusy by mutableStateOf(false)
        private set
    internal var hostSettingsError by mutableStateOf("")
        private set
    internal var hostSettingsNotice by mutableStateOf("")
        private set
    internal var hostCredentials by mutableStateOf<Map<String, HostCredentialState>>(emptyMap())
        private set
    private var modelCatalogDirty = false
    private var focusedInputKeyState by mutableStateOf(savedStateHandle?.get<String>(KEY_FOCUSED_INPUT).orEmpty())
    internal var focusedInputKey: String
        get() = focusedInputKeyState
        set(value) {
            focusedInputKeyState = value
            savedStateHandle?.set(KEY_FOCUSED_INPUT, value)
        }
    private val _trimMemoryEvents = MutableSharedFlow<Int>(extraBufferCapacity = 8)
    val trimMemoryEvents: SharedFlow<Int> = _trimMemoryEvents.asSharedFlow()
    internal var memoryTrimTick by mutableIntStateOf(0)
        private set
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
    var computers by mutableStateOf(if (deferInitialStoreLoad) emptyList() else readComputers())
        private set
    val hasRememberedComputer get() = computers.isNotEmpty()
    private var legacyMigrationRequired by mutableStateOf(
        if (deferInitialStoreLoad) false else (!store.nativeMigrationDone && store.webAppUrl.isNotEmpty()),
    )
    val needsLegacyMigration get() = legacyMigrationRequired
    private var storeReady by mutableStateOf(!deferInitialStoreLoad)
    val storeInitialized: Boolean get() = storeReady
    private var client: MobileSessionTransport? = null
    private var _selectedServer by mutableStateOf(
        if (deferInitialStoreLoad) savedStateHandle?.get<String>(KEY_SELECTED_SERVER).orEmpty() else store.selectedComputer,
    )
    val selectedServer: String get() = _selectedServer
    private fun updateSelectedServer(value: String) {
        _selectedServer = value
        savedStateHandle?.set(KEY_SELECTED_SERVER, value)
    }
    @Volatile private var generation = 0L
    private var connectionJob: Job? = null
    private var observerJob: Job? = null
    private var pollJob: Job? = null
    private var networkProbeJob: Job? = null
    private var probingClient: MobileSessionTransport? = null
    private var lastProbeSuccessMs = 0L
    private var foreground = true
    private val foregroundFlow = MutableStateFlow(true)
    private val retryWakeup = Channel<Unit>(Channel.CONFLATED)
    private var reconnectEnabled = false
    private var startupHandled = false
    private var lastConnectionOffer: Offer? = null
    private var lastCloudSpaceId: String = ""
    private var authenticationRejected = false
    private var catalogReady = false
    private var catalogDirty = false
    private var catalogSyncEpoch: Long? = null
    private var refreshingHistory = false
    private var historyDirty = false
    private var recentMuxActivity = false
    private var pendingRestoredRoute = savedStateHandle?.get<String>(KEY_ROUTE).orEmpty()
    private var pendingRestoredPanel = savedStateHandle?.get<String>(KEY_PANEL).orEmpty()
    private var pendingRestoredSessionId = savedStateHandle?.get<String>(KEY_SESSION_ID).orEmpty()
    private var pendingRestoredServer = savedStateHandle?.get<String>(KEY_SELECTED_SERVER).orEmpty()
    private var draftSaveJob: Job? = null
    private val imageDrafts = LinkedHashMap<String, List<NativeImage>>(MAX_IMAGE_DRAFTS, 0.75f, true)
    private val fileDrafts = LinkedHashMap<String, List<NativeFileAttachment>>(MAX_IMAGE_DRAFTS, 0.75f, true)
    private data class PendingPrompt(
        val requestId: String,
        val text: String,
        val images: List<NativeImage>,
        val files: List<NativeFileAttachment>,
        val mode: String,
        val editMessageSeq: Long? = null,
    )
    private val unconfirmedPrompts = LinkedHashMap<String, PendingPrompt>(16, 0.75f, true)
    private val historyImages = LinkedHashMap<String, NativeImage>(MAX_HISTORY_IMAGES, 0.75f, true)
    private val historyImageReads = mutableMapOf<String, Deferred<Result<JsonObject>>>()
    private var history: List<JsonObject> = emptyList()
    private var beforeSeq: Long? = null
    private val liveApprovals = linkedMapOf<Pair<String, String>, NativeApproval>()
    private val resolvedApprovals = mutableSetOf<Pair<String, String>>()
    private val liveQuestions = linkedMapOf<Pair<String, String>, NativeUserQuestion>()
    private val resolvedQuestions = mutableSetOf<Pair<String, String>>()
    private val unreadSessions = mutableSetOf<String>()
    private val completedTurns = mutableMapOf<String, Long>()
    private var draftData = if (deferInitialStoreLoad) obj() else readDraftData()
    internal val desktop = NativeDesktopController(viewModelScope,
        owner = { "$uiOwnerEpoch/$sessionRevision/${chat.sessionId}" }, sessionId = { chat.sessionId }, cwd = { currentSession()?.cwd.orEmpty() },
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
        }, onConfigChanged = {
            onDesktopConfigChanged()
        })
    internal fun openDesktop(section: String, initialPath: String = "", returnTo: String = "") {
        desktopReturnPanel = returnTo
        panel = "desktop"
        desktop.open(section, initialPath)
    }
    internal fun openExternal(url: String) {
        try {
            externalUrl = CloudGatewayClient.validateSafeExternalHttpUrl(url)
        } catch (_: Exception) {
            report("链接不是可打开的网页")
        }
    }

    private fun readCloudSession(): CloudSessionRecord? =
        synchronized(store) {
            val loaded = store.cloudSessionJson.takeIf { it.isNotBlank() }?.let { raw ->
                runCatching { storageJson.decodeFromString(CloudSessionRecord.serializer(), raw) }
                    .getOrNull()
                    ?.takeIf { it.serverOrigin.isNotBlank() && it.accessToken.isNotBlank() }
            } ?: return@synchronized null
            if (CloudGatewayClient.isLegacyOfficialServerUrl(loaded.serverOrigin)) {
                val migrated = loaded.copy(serverOrigin = OFFICIAL_WISLE_CLOUD_URL, serverMode = "official")
                store.cloudSessionJson = storageJson.encodeToString(CloudSessionRecord.serializer(), migrated)
                migrated
            } else {
                loaded
            }
        }
    private fun persistCloudSession(record: CloudSessionRecord?) {
        cloudSession = record
        synchronized(store) {
            store.cloudSessionJson = record?.let { storageJson.encodeToString(CloudSessionRecord.serializer(), it) }.orEmpty()
        }
    }
    private fun readCachedLinkedServers(): CloudLinkedServersCachePayload? =
        synchronized(store) {
            store.cloudLinkedServersJson.takeIf { it.isNotBlank() }?.let { raw ->
                runCatching { storageJson.decodeFromString(CloudLinkedServersCachePayload.serializer(), raw) }.getOrNull()
            }
        }
    private fun saveCachedLinkedServers(officialOrigin: String, officialUserId: String, servers: List<CloudLinkedServer>) {
        val sanitized = servers.map { item ->
            item.copy(
                id = item.id.trim(),
                name = item.name.trim(),
                serverOrigin = runCatching { CloudGatewayClient.validateLinkedServerOrigin(item.serverOrigin) }
                    .getOrDefault(item.serverOrigin),
                oidcProviderId = item.oidcProviderId.trim().ifBlank { "wisle" },
            )
        }
        val payload = CloudLinkedServersCachePayload(
            officialOrigin = officialOrigin.trim(),
            officialUserId = officialUserId.trim(),
            updatedAtMs = System.currentTimeMillis(),
            servers = sanitized,
        )
        synchronized(store) {
            store.cloudLinkedServersJson = storageJson.encodeToString(CloudLinkedServersCachePayload.serializer(), payload)
        }
    }
    private fun clearCachedLinkedServers() {
        synchronized(store) { store.cloudLinkedServersJson = "" }
    }
    private fun hydrateCachedLinkedServers(session: CloudSessionRecord?, cached: CloudLinkedServersCachePayload?) {
        if (session == null || cached == null) return
        val uid = session.user?.id.orEmpty().trim()
        if (session.serverMode == "official" && cached.officialUserId.isNotBlank() && uid.isNotBlank() && cached.officialUserId != uid) {
            clearCachedLinkedServers()
            return
        }
        cloudLinkedServers = cached.servers
        cloudLinkedServersCached = cached.servers.isNotEmpty() && session.serverMode != "official"
        cloudLinkedServersIssuer = cached.officialOrigin
    }
    private fun cloudServerKey(session: CloudSessionRecord, spaceId: String): String =
        "cloud:${session.serverId.ifBlank { session.serverOrigin }}:${spaceId.ifBlank { "default" }}"
    private fun cloudSpaceTitle(session: CloudSessionRecord, spaceId: String): String =
        session.spaces.find { it.id == spaceId }?.name?.ifBlank { spaceId }
            ?: session.serverDisplayName.ifBlank { "Wisle 云端空间" }
    private fun readDraftData(): JsonObject =
        synchronized(store) {
            runCatching { storageJson.parseToJsonElement(store.draftsJson.ifBlank { "{}" }).objectValue() }.getOrDefault(obj())
        }
    private fun readComputers(): List<SavedComputer> =
        synchronized(store) {
            val decoded = runCatching {
                storageJson.decodeFromString(computerSerializer, store.computersJson.ifBlank { "[]" })
            }.getOrDefault(emptyList())
            var changed = false
            val migrated = decoded.map { item ->
                val next = item.migrateRetiredRelay()
                if (next !== item) changed = true
                next
            }
            if (changed) {
                store.computersJson = storageJson.encodeToString(computerSerializer, migrated)
            }
            migrated
        }
    private data class InitialStoreSnapshot(
        val iceConfigJson: String,
        val scheme: String,
        val selectedComputer: String,
        val computers: List<SavedComputer>,
        val cloudSession: CloudSessionRecord?,
        val cachedLinkedServers: CloudLinkedServersCachePayload?,
        val drafts: JsonObject,
        val needsLegacyMigration: Boolean,
        val recoveryNotice: String,
    )
    suspend fun loadDeferredInit(ioDispatcher: CoroutineDispatcher = Dispatchers.IO) {
        if (storeReady) return
        val snapshot = withContext(ioDispatcher) {
            store.warmUp()
            store.clearLegacyHttpCredentials()
            InitialStoreSnapshot(
                iceConfigJson = store.iceConfigJson,
                scheme = store.scheme,
                selectedComputer = store.selectedComputer,
                computers = readComputers(),
                cloudSession = readCloudSession(),
                cachedLinkedServers = readCachedLinkedServers(),
                drafts = readDraftData(),
                needsLegacyMigration = !store.nativeMigrationDone && store.webAppUrl.isNotEmpty(),
                recoveryNotice = store.recoveryNotice,
            )
        }
        if (iceConfigJson.isEmpty()) iceConfigJson = snapshot.iceConfigJson
        if (scheme.isEmpty()) scheme = snapshot.scheme
        if (_selectedServer.isEmpty()) updateSelectedServer(snapshot.selectedComputer)
        if (computers.isEmpty()) computers = snapshot.computers
        if (cloudSession == null) cloudSession = snapshot.cloudSession
        if (cloudLinkedServers.isEmpty()) hydrateCachedLinkedServers(cloudSession, snapshot.cachedLinkedServers)
        draftData = JsonObject(snapshot.drafts + draftData)
        legacyMigrationRequired = snapshot.needsLegacyMigration
        if (error.isEmpty() && snapshot.recoveryNotice.isNotBlank()) error = snapshot.recoveryNotice
        storeReady = true
    }
    init {
        if (!deferInitialStoreLoad) {
            store.clearLegacyHttpCredentials()
            store.recoveryNotice.takeIf { it.isNotBlank() }?.let { error = it }
            hydrateCachedLinkedServers(cloudSession, readCachedLinkedServers())
        }
        if (pendingRestoredRoute == Route.Chat.name && pendingRestoredPanel.isNotBlank()) {
            panelValue = pendingRestoredPanel
        }
    }
    fun start() {
        if (startupHandled) return
        if (!storeReady) {
            viewModelScope.launch {
                loadDeferredInit()
                start()
            }
            return
        }
        startupHandled = true
        if (!needsLegacyMigration && client == null) {
            val latestComputer = computers.maxByOrNull { it.savedAt }
            val cloud = cloudSession
            val preferRestoredCloud = pendingRestoredRoute == Route.Chat.name && pendingRestoredServer.startsWith("cloud:") && cloud != null
            val preferRestoredComputer = pendingRestoredRoute == Route.Chat.name && pendingRestoredServer.isNotBlank() &&
                computers.any { it.serverId == pendingRestoredServer }
            when {
                preferRestoredCloud -> connectCloudSpace(cloud!!.activeSpaceId, automatic = true)
                preferRestoredComputer -> reopenComputer(pendingRestoredServer, automatic = true)
                cloud != null && (latestComputer == null || cloud.savedAt > latestComputer.savedAt) ->
                    connectCloudSpace(cloud.activeSpaceId, automatic = true)
                hasRememberedComputer -> reopenComputer(automatic = true)
            }
        }
    }
    private fun formatConnectionError(failure: Throwable, targetKind: ActiveTargetKind): String =
        if (failure is TimeoutCancellationException) {
            if (targetKind == ActiveTargetKind.CLOUD) "连接云端超时，请稍后重试"
            else "连接电脑超时，请确认电脑端已开启远程"
        } else {
            failure.message?.takeIf { it.isNotBlank() } ?: "连接失败"
        }

    private fun formatTargetConnectionHint(failure: Throwable): String = when (failure) {
        is RelayAuthenticationException -> "授权已失效"
        is CloudGatewayAuthException -> "登录已失效"
        is CloudGatewayForbiddenException -> "无权访问"
        else -> "连接不上"
    }

    private fun formatRpcError(
        failure: Throwable,
        fallback: String,
        timeoutMessage: String = "请求超时，请稍后重试",
    ): String =
        if (failure is TimeoutCancellationException) timeoutMessage
        else failure.message?.takeIf { it.isNotBlank() } ?: fallback

    private fun clearTargetHint(targetKind: ActiveTargetKind, serverKey: String) {
        if (targetKind == ActiveTargetKind.CLOUD) cloudConnectionHint = ""
        else if (serverKey in computerConnectionHints) computerConnectionHints = computerConnectionHints - serverKey
    }

    private fun recordTargetHint(targetKind: ActiveTargetKind, serverKey: String, failure: Throwable) {
        val hint = formatTargetConnectionHint(failure)
        if (targetKind == ActiveTargetKind.CLOUD) {
            if (cloudSession != null) cloudConnectionHint = hint
        } else if (computers.any { it.serverId == serverKey }) {
            computerConnectionHints = computerConnectionHints + (serverKey to hint)
        }
    }
    fun connectFromPaste() = pair(paste)
    fun openSettings() { desktopReturnPanel = ""; hostSettingsNotice = ""; hostSettingsError = ""; panel = "settings" }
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
        val link = OfferCodec.parsePairingLink(text)
        if (link == null) {
            if (connecting) return
            beginPairing()
            error = "无效的配对链接，请粘贴电脑端生成的完整链接"
            pasteExpanded = true; return
        }
        val migratedOffer = link.offer.migrateRetiredRelay()
        connect(migratedOffer, readComputers().find { it.serverId == migratedOffer.serverId })
    }
    fun openPairingLink(action: String?, dataString: String?) {
        if (PairingIntent.fromViewIntent(action, dataString) != null) pair(dataString.orEmpty())
        else if (action == PairingIntent.ACTION_VIEW && dataString != null) error = "打开的链接里没有配对密钥——请扫桌面远程弹窗里的二维码"
    }
    fun reopenComputer(serverId: String = selectedServer, automatic: Boolean = false) {
        if (connecting) return
        val saved = computers.find { it.serverId == serverId } ?: computers.maxByOrNull { it.savedAt } ?: return
        connect(saved.offer(), saved, preserveTasks = route == Route.Chat && selectedServer == saved.serverId, automatic = automatic)
    }
    private fun retireDesktopLogin(): Boolean {
        val attempt = desktop.pendingLoginAttempt().takeIf { it.isNotBlank() } ?: return false
        val connection = client ?: return false
        if (!connection.connected) return false
        viewModelScope.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                withTimeoutOrNull(200L) {
                    connection.host("account.cancelSignIn", obj("args" to obj("attemptId" to attempt)))
                }
            } catch (_: Exception) {
                /* A retired connection cannot cancel a server attempt; its original callback expires normally. */
            } finally {
                runCatching { connection.close() }
            }
        }
        return true
    }
    fun leaveComputer() {
        val prevServer = selectedServer
        if (draftSaveJob?.isActive == true) flushDrafts()
        val closeDeferred = retireDesktopLogin()
        saveImageDraft()
        cancelGitReview()
        WhaleUiStateMemory.clearForServer(prevServer)
        generation++
        spaceSwitchCounter = 0L
        uiOwnerEpoch = "$generation:$spaceSwitchCounter"
        reconnectEnabled = false; catalogReady = false; catalogDirty = false; modelCatalogDirty = false
        networkProbeJob?.cancel(); networkProbeJob = null; probingClient = null
        startupHandled = true; connecting = false; autoConnecting = false; error = ""; connectionStatus = ""; transportMode = null; lastConnectionOffer = null; lastCloudSpaceId = ""; activeTargetKind = ActiveTargetKind.NONE; catalogSyncEpoch = null
        connectionJob?.cancel(); observerJob?.cancel(); pollJob?.cancel()
        if (!closeDeferred) client?.close()
        client = null
        workspaces = emptyList(); allSessions = emptyList(); catalogBlankSessions = emptyList(); agentPresets = emptyList(); subagentList = emptyList(); sessionGitCache.clear(); presetsLoadedServer = ""
        selectedAgentPresetId = ""; newDirectoryName = ""
        unconfirmedPrompts.clear()
        history = emptyList(); beforeSeq = null
        liveApprovals.clear(); resolvedApprovals.clear()
        liveQuestions.clear(); resolvedQuestions.clear()
        unreadSessions.clear(); completedTurns.clear()
        dynamicPermissionsServer = ""; dynamicPermissions = emptyList()
        mentionFiles = emptyList(); mentionFilesSessionId = ""
        mentionSessions = emptyList(); mentionSessionsSessionId = ""
        historyImages.clear(); historyImageReads.values.forEach { it.cancel() }; historyImageReads.clear(); refreshingHistory = false; historyDirty = false; recentMuxActivity = false
        pendingRestoredRoute = ""; pendingRestoredPanel = ""; pendingRestoredSessionId = ""; pendingRestoredServer = ""
        settingsSection = ""; focusedInputKey = ""; desktopReturnPanel = ""
        resetHostSettingsState()
        desktop.reset()
        chat = NativeChatState(); panel = ""; panelData = obj(); panelBusy = false; route = Route.Connect
    }
    fun forgetComputer(serverId: String) {
        computerConnectionHints = computerConnectionHints - serverId
        if ((activeTargetKind == ActiveTargetKind.COMPUTER && selectedServer == serverId) || lastConnectionOffer?.serverId == serverId) {
            leaveComputer()
        }
        WhaleUiStateMemory.clearForServer(serverId)
        val prefix = "$serverId/"
        synchronized(store) {
            val remaining = readComputers().filterNot { it.serverId == serverId }
            computers = remaining
            store.computersJson = storageJson.encodeToString(computerSerializer, remaining)
            val cleanedDrafts = JsonObject(draftData.filterKeys { !it.startsWith(prefix) })
            if (cleanedDrafts.size != draftData.size) {
                draftData = cleanedDrafts
                store.draftsJson = draftData.toString()
            }
            imageDrafts.keys.removeAll { it.startsWith(prefix) }
            unconfirmedPrompts.keys.removeAll { it.startsWith(prefix) }
            val catalog = readCatalogCache()
            if (serverId in catalog) {
                store.catalogCacheJson = JsonObject(catalog - serverId).toString()
            }
        }
    }
    private fun persist(saved: SavedComputer, replaceEndpoints: Boolean = false) {
        val normalized = saved.migrateRetiredRelay()
        synchronized(store) {
            val existingList = readComputers()
            val previous = existingList.find { it.serverId == normalized.serverId }
            val merged = if (!replaceEndpoints && previous != null && previous.daemonPublicKeyB64 == normalized.daemonPublicKeyB64) {
                normalized.copy(
                    relayEndpoint = normalized.relayEndpoint.ifBlank { previous.relayEndpoint },
                    relayUseTls = if (normalized.relayEndpoint.isNotBlank()) normalized.relayUseTls else previous.relayUseTls,
                    lanEndpoints = normalized.lanEndpoints.ifEmpty { previous.lanEndpoints },
                    lanUseTls = if (normalized.lanEndpoints.isNotEmpty()) normalized.lanUseTls else previous.lanUseTls,
                    iceServers = normalized.iceServers.ifEmpty { previous.iceServers },
                )
            } else {
                normalized
            }
            store.computersJson = storageJson.encodeToString(
                computerSerializer,
                existingList.filterNot { it.serverId == normalized.serverId } + merged,
            )
        }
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
                cloudProvidersError = formatRpcError(failure, "无法加载第三方登录入口")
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
                val msg = formatRpcError(failure, "无法发起第三方登录")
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
        val seq = ++cloudBillingSeq
        cloudBillingBusy = true
        cloudBillingError = ""
        viewModelScope.launch {
            try {
                val summary = cloudApi.fetchBillingSummary(
                    serverUrl = current.serverOrigin,
                    accessToken = current.accessToken,
                    spaceId = targetSpace,
                )
                val latest = cloudSession
                if (seq == cloudBillingSeq && sameCloudSession(latest, current) && latest?.activeSpaceId == targetSpace) {
                    if (summary.spaceId.isNotBlank() && summary.spaceId != targetSpace) {
                        cloudBillingSummary = null
                        cloudBillingError = "账单空间与当前空间不一致"
                    } else {
                        cloudBillingSummary = summary
                    }
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val latest = cloudSession
                if (seq == cloudBillingSeq && sameCloudSession(latest, current) && latest?.activeSpaceId == targetSpace) {
                    cloudBillingSummary = null
                    cloudBillingError = formatRpcError(failure, "无法获取云端余额与配额")
                }
            } finally {
                if (seq == cloudBillingSeq) {
                    cloudBillingBusy = false
                }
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
                cloudAuthError = formatRpcError(failure, "无法探测 Wisle 服务器")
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
                invalidateCloudOperations(accountChanged = true)
                cloudBillingSummary = null
                cloudPendingAuthUrl = ""
                cloudRedeemError = ""
                cloudRedeemMessage = ""
                cloudSandboxConfigError = ""
                cloudSandboxConfigMessage = ""
                cloudPendingSwitchOrigin = ""
                cloudAuthBusy = false
                refreshCloudBilling(record.activeSpaceId)
                refreshCloudLinkedServers()
                if (autoConnect) connectCloudSpace(record.activeSpaceId)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                cloudAuthBusy = false
                cloudAuthError = formatRpcError(failure, "Wisle 云端登录失败")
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
                invalidateCloudOperations(accountChanged = true)
                cloudBillingSummary = null
                cloudPendingAuthUrl = ""
                cloudRedeemError = ""
                cloudRedeemMessage = ""
                cloudSandboxConfigError = ""
                cloudSandboxConfigMessage = ""
                cloudPendingSwitchOrigin = ""
                cloudAuthBusy = false
                refreshCloudBilling(record.activeSpaceId)
                refreshCloudLinkedServers()
                if (autoConnect) connectCloudSpace(record.activeSpaceId)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                cloudAuthBusy = false
                cloudAuthError = formatRpcError(failure, "Wisle Token 登录失败")
            }
        }
    }
    fun refreshCloudAccount() {
        val current = cloudSession ?: return
        if (cloudAuthBusy) return
        val accountSeq = ++cloudAccountRefreshSeq
        val manualSeq = ++manualAccountRefreshSeq
        val patchSnapshot = cloudSpacePatchSeq.toMap()
        cloudAuthBusy = true
        cloudAuthError = ""
        viewModelScope.launch {
            try {
                val refreshed = cloudApi.loginWithToken(current.serverOrigin, current.accessToken, current.activeSpaceId)
                val latest = cloudSession
                if (accountSeq == cloudAccountRefreshSeq && sameCloudSession(latest, current)) {
                    val mergedSpaces = mergeRefreshedCloudSpaces(refreshed.spaces, patchSnapshot)
                    val latestActive = latest!!.activeSpaceId.trim()
                    val preservedSpaceId = if (
                        latestActive.isNotBlank() &&
                        mergedSpaces.any { it.id == latestActive }
                    ) {
                        latestActive
                    } else {
                        refreshed.activeSpaceId
                    }
                    persistCloudSession(
                        refreshed.copy(
                            refreshToken = latest.refreshToken,
                            expiresAtMs = latest.expiresAtMs,
                            spaces = mergedSpaces,
                            activeSpaceId = preservedSpaceId,
                        ),
                    )
                    refreshCloudBilling(preservedSpaceId)
                    refreshCloudLinkedServers()
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (
                    accountSeq == cloudAccountRefreshSeq &&
                    manualSeq == manualAccountRefreshSeq &&
                    sameCloudSession(cloudSession, current)
                ) {
                    cloudAuthError = formatRpcError(failure, "刷新 Wisle 空间失败")
                }
            } finally {
                if (manualSeq == manualAccountRefreshSeq) {
                    cloudAuthBusy = false
                }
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
        clearCachedLinkedServers()
        invalidateCloudOperations(accountChanged = true)
        cloudConnectionHint = ""
        cloudAuthError = ""
        cloudProbeInfo = null
        cloudAuthProviders = emptyList()
        cloudProvidersError = ""
        cloudPendingAuthUrl = ""
        cloudBillingSummary = null
        cloudBillingError = ""
        cloudRedeemError = ""
        cloudRedeemMessage = ""
        cloudSandboxConfigError = ""
        cloudSandboxConfigMessage = ""
        cloudLinkedServers = emptyList()
        cloudLinkedServersEnabled = false
        cloudLinkedServersCached = false
        cloudLinkedServersIssuer = ""
        cloudPendingSwitchOrigin = ""
        unconfirmedPrompts.keys.removeAll { it.startsWith("cloud:") }
        if (activeTargetKind == ActiveTargetKind.CLOUD) leaveComputer()
    }
    fun clearCloudRedeemFeedback() {
        cloudRedeemError = ""
        cloudRedeemMessage = ""
    }
    fun clearCloudSandboxConfigFeedback() {
        cloudSandboxConfigError = ""
        cloudSandboxConfigMessage = ""
    }
    fun redeemCloudSubscriptionCode(code: String, spaceId: String = cloudSession?.activeSpaceId.orEmpty()) {
        val current = cloudSession ?: return
        if (cloudRedeemBusy) return
        val cleanCode = code.trim()
        if (cleanCode.isBlank()) {
            cloudRedeemError = "请输入订阅兑换码"
            cloudRedeemMessage = ""
            return
        }
        val targetSpace = spaceId.trim().ifBlank { current.activeSpaceId }
        val redeemSpaceId = resolveOwnedRedeemSpaceId(current, targetSpace)
        val updateDisplayedBilling = targetSpace.isBlank() || (redeemSpaceId.isNotBlank() && redeemSpaceId == targetSpace)
        val seq = ++cloudRedeemSeq
        val accountEpoch = cloudAccountEpoch
        cloudRedeemBusy = true
        cloudRedeemError = ""
        cloudRedeemMessage = ""
        viewModelScope.launch {
            try {
                val result = cloudApi.redeemSubscriptionCode(
                    serverUrl = current.serverOrigin,
                    accessToken = current.accessToken,
                    code = cleanCode,
                    spaceId = redeemSpaceId,
                )
                val latest = cloudSession
                if (accountEpoch != cloudAccountEpoch || !sameCloudSession(latest, current)) return@launch
                if (seq == cloudRedeemSeq && latest?.activeSpaceId == targetSpace) {
                    val sub = result.subscription
                    val planLabel = sub?.let {
                        when (it.planId.lowercase()) {
                            "pro" -> "Pro"
                            "max" -> "Max"
                            "free" -> "Free"
                            else -> it.planName.ifBlank { it.planId }
                        }
                    } ?: "订阅"
                    cloudRedeemMessage = if (updateDisplayedBilling) {
                        "兑换成功，已激活 $planLabel"
                    } else {
                        "兑换成功，已激活个人账户 $planLabel（当前共享空间配额不变）"
                    }
                    if (updateDisplayedBilling && sub != null) {
                        cloudBillingSeq++
                        val existing = cloudBillingSummary
                        if (existing != null) {
                            cloudBillingSummary = existing.copy(account = existing.account.copy(subscription = sub))
                        }
                    }
                }
                val accountSeq = ++cloudAccountRefreshSeq
                val patchSnapshot = cloudSpacePatchSeq.toMap()
                val spaceQueryHint = latest!!.activeSpaceId.ifBlank { targetSpace }
                runCatching {
                    val refreshedMe = cloudApi.loginWithToken(current.serverOrigin, current.accessToken, spaceQueryHint)
                    val afterMe = cloudSession
                    if (accountEpoch == cloudAccountEpoch && accountSeq == cloudAccountRefreshSeq && sameCloudSession(afterMe, current)) {
                        val mergedSpaces = mergeRefreshedCloudSpaces(refreshedMe.spaces, patchSnapshot)
                        val currentActive = afterMe!!.activeSpaceId.trim()
                        val preservedSpace = if (
                            currentActive.isNotBlank() &&
                            mergedSpaces.any { it.id == currentActive }
                        ) {
                            currentActive
                        } else {
                            refreshedMe.activeSpaceId
                        }
                        persistCloudSession(
                            afterMe.copy(
                                user = refreshedMe.user ?: afterMe.user,
                                spaces = mergedSpaces.ifEmpty { afterMe.spaces },
                                activeSpaceId = preservedSpace,
                            ),
                        )
                    }
                }
                val afterRefreshMe = cloudSession
                if (accountEpoch == cloudAccountEpoch && sameCloudSession(afterRefreshMe, current)) {
                    val refreshSpace = afterRefreshMe!!.activeSpaceId.trim().ifBlank { targetSpace }
                    val billingSeq = ++cloudBillingSeq
                    cloudBillingBusy = true
                    cloudBillingError = ""
                    try {
                        val refreshed = cloudApi.fetchBillingSummary(
                            serverUrl = current.serverOrigin,
                            accessToken = current.accessToken,
                            spaceId = refreshSpace,
                        )
                        val after = cloudSession
                        if (billingSeq == cloudBillingSeq && sameCloudSession(after, current) && after?.activeSpaceId == refreshSpace) {
                            if (refreshed.spaceId.isBlank() || refreshed.spaceId == refreshSpace) {
                                cloudBillingSummary = refreshed
                            } else {
                                cloudBillingSummary = null
                                cloudBillingError = "账单空间与当前空间不一致"
                            }
                        }
                    } catch (_: Throwable) {
                        // Best-effort refresh after confirmed redeem; keep redeemMessage intact.
                    } finally {
                        if (billingSeq == cloudBillingSeq) {
                            cloudBillingBusy = false
                        }
                    }
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val latest = cloudSession
                if (seq == cloudRedeemSeq && sameCloudSession(latest, current) && latest?.activeSpaceId == targetSpace) {
                    cloudRedeemError = formatRpcError(failure, "兑换订阅码失败")
                }
            } finally {
                if (seq == cloudRedeemSeq) {
                    cloudRedeemBusy = false
                }
            }
        }
    }
    fun updateCloudSpaceSandboxConfig(machineSize: String, spaceId: String = cloudSession?.activeSpaceId.orEmpty()) {
        val current = cloudSession ?: return
        if (cloudSandboxConfigBusy) return
        val targetSpace = spaceId.trim().ifBlank { current.activeSpaceId }
        if (targetSpace.isBlank()) {
            cloudSandboxConfigError = "缺少目标云端空间 ID"
            cloudSandboxConfigMessage = ""
            return
        }
        val cleanSize = machineSize.trim()
        val seq = ++cloudSandboxConfigSeq
        cloudSandboxConfigBusy = true
        cloudSandboxConfigError = ""
        cloudSandboxConfigMessage = ""
        viewModelScope.launch {
            try {
                val updatedSpace = cloudApi.updateSpaceSandboxConfig(
                    serverUrl = current.serverOrigin,
                    accessToken = current.accessToken,
                    spaceId = targetSpace,
                    machineSize = cleanSize,
                )
                val latest = cloudSession
                if (seq == cloudSandboxConfigSeq && sameCloudSession(latest, current) && latest?.activeSpaceId == targetSpace) {
                    var found = false
                    val nextSpaces = latest.spaces.map { existing ->
                        if (existing.id == updatedSpace.id) {
                            found = true
                            updatedSpace.copy(
                                name = updatedSpace.name.ifBlank { existing.name },
                                role = updatedSpace.role.ifBlank { existing.role },
                                ownerUserId = updatedSpace.ownerUserId.ifBlank { existing.ownerUserId },
                                sandboxMachineSize = updatedSpace.sandboxMachineSize.ifBlank { cleanSize },
                                sandboxMachineSizeExplicit = updatedSpace.sandboxMachineSizeExplicit ?: existing.sandboxMachineSizeExplicit,
                                sandboxConfigAllowed = updatedSpace.sandboxConfigAllowed ?: existing.sandboxConfigAllowed,
                            )
                        } else {
                            existing
                        }
                    }
                    val mergedSpaces = if (found) nextSpaces else (nextSpaces + updatedSpace)
                    val resolvedSize = updatedSpace.sandboxMachineSize.ifBlank { cleanSize }
                    cloudSpacePatchSeq[updatedSpace.id] = (cloudSpacePatchSeq[updatedSpace.id] ?: 0L) + 1L
                    cloudSpacePatchedFields[updatedSpace.id] = PatchedSpaceFields(
                        sandboxMachineSize = resolvedSize,
                        sandboxMachineSizeExplicit = updatedSpace.sandboxMachineSizeExplicit,
                        sandboxConfigAllowed = updatedSpace.sandboxConfigAllowed,
                    )
                    persistCloudSession(latest.copy(spaces = mergedSpaces))
                    val specLabel = if (resolvedSize == "m_2c4g") "2C/4G · 2x" else "1C/2G · 1x"
                    cloudSandboxConfigMessage = "当前空间算力规格已切换为 $specLabel"
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val latest = cloudSession
                if (seq == cloudSandboxConfigSeq && sameCloudSession(latest, current) && latest?.activeSpaceId == targetSpace) {
                    cloudSandboxConfigError = formatRpcError(failure, "更新云沙箱算力规格失败")
                }
            } finally {
                if (seq == cloudSandboxConfigSeq) {
                    cloudSandboxConfigBusy = false
                }
            }
        }
    }
    fun refreshCloudLinkedServers() {
        val current = cloudSession ?: return
        val cached = readCachedLinkedServers()
        val uid = current.user?.id.orEmpty().trim()
        if (current.serverMode != "official") {
            val servers = cached?.servers.orEmpty()
            cloudLinkedServers = servers
            cloudLinkedServersEnabled = false
            cloudLinkedServersCached = servers.isNotEmpty()
            cloudLinkedServersIssuer = cached?.officialOrigin.orEmpty()
            cloudLinkedServersError = ""
            return
        }
        if (cached != null && cached.officialUserId.isNotBlank() && uid.isNotBlank() && cached.officialUserId != uid) {
            clearCachedLinkedServers()
            cloudLinkedServers = emptyList()
            cloudLinkedServersCached = false
            cloudLinkedServersIssuer = ""
        }
        val seq = ++cloudLinkedServersSeq
        val accountEpoch = cloudAccountEpoch
        cloudLinkedServersBusy = true
        cloudLinkedServersError = ""
        viewModelScope.launch {
            try {
                val res = cloudApi.fetchLinkedServers(current.serverOrigin, current.accessToken)
                val latest = cloudSession
                if (accountEpoch != cloudAccountEpoch || seq != cloudLinkedServersSeq || !sameCloudSession(latest, current)) {
                    return@launch
                }
                if (res.enabled) {
                    val issuer = res.issuer?.ifBlank { current.serverOrigin } ?: current.serverOrigin
                    cloudLinkedServers = res.servers
                    cloudLinkedServersEnabled = true
                    cloudLinkedServersCached = false
                    cloudLinkedServersIssuer = issuer
                    saveCachedLinkedServers(issuer, uid, res.servers)
                } else {
                    val fallback = readCachedLinkedServers()
                    val servers = fallback?.servers.orEmpty()
                    cloudLinkedServers = servers
                    cloudLinkedServersEnabled = false
                    cloudLinkedServersCached = servers.isNotEmpty()
                    cloudLinkedServersIssuer = res.issuer?.ifBlank { fallback?.officialOrigin.orEmpty() }
                        ?: fallback?.officialOrigin.orEmpty()
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val latest = cloudSession
                if (accountEpoch == cloudAccountEpoch && seq == cloudLinkedServersSeq && sameCloudSession(latest, current)) {
                    cloudLinkedServersError = formatRpcError(failure, "无法获取已关联自建服务器列表")
                }
            } finally {
                if (accountEpoch == cloudAccountEpoch && seq == cloudLinkedServersSeq) {
                    cloudLinkedServersBusy = false
                }
            }
        }
    }
    fun createCloudLinkedServer(
        name: String,
        serverOrigin: String,
        allowAnyWisleUser: Boolean = false,
        oidcProviderId: String = "wisle",
    ) {
        val current = cloudSession ?: return
        if (current.serverMode != "official") {
            cloudLinkedServersError = "请先切回官方云再新增联邦自建节点"
            return
        }
        if (cloudLinkedServersBusy) return
        val actionSeq = ++cloudLinkedServersActionSeq
        val accountEpoch = cloudAccountEpoch
        cloudLinkedServersSeq++
        cloudLinkedServersBusy = true
        cloudLinkedServersError = ""
        cloudLinkedServerMessage = ""
        viewModelScope.launch {
            try {
                val receipt = cloudApi.createLinkedServer(
                    serverUrl = current.serverOrigin,
                    accessToken = current.accessToken,
                    name = name,
                    serverOrigin = serverOrigin,
                    oidcProviderId = oidcProviderId,
                    allowAnyWisleUser = allowAnyWisleUser,
                )
                val latest = cloudSession
                if (accountEpoch != cloudAccountEpoch || actionSeq != cloudLinkedServersActionSeq || !sameCloudSession(latest, current)) {
                    return@launch
                }
                cloudLinkedServersSeq++
                val nextServers = cloudLinkedServers.filterNot { it.id == receipt.server.id } + receipt.server
                val issuer = receipt.oidcIssuer?.ifBlank { current.serverOrigin } ?: current.serverOrigin
                cloudLinkedServers = nextServers
                cloudLinkedServersIssuer = issuer
                cloudLinkedServerSecret = receipt
                cloudLinkedServerMessage = "已添加节点「${receipt.server.name}」，请立即复制下方 .env 配置"
                saveCachedLinkedServers(issuer, latest?.user?.id.orEmpty(), nextServers)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val latest = cloudSession
                if (accountEpoch == cloudAccountEpoch && actionSeq == cloudLinkedServersActionSeq && sameCloudSession(latest, current)) {
                    cloudLinkedServersError = formatRpcError(failure, "添加自建节点失败")
                }
            } finally {
                if (accountEpoch == cloudAccountEpoch && actionSeq == cloudLinkedServersActionSeq) {
                    cloudLinkedServersBusy = false
                }
            }
        }
    }
    fun updateCloudLinkedServer(
        id: String,
        name: String? = null,
        serverId: String? = null,
        allowAnyWisleUser: Boolean? = null,
    ) {
        val current = cloudSession ?: return
        if (current.serverMode != "official" || cloudLinkedServersBusy) return
        val actionSeq = ++cloudLinkedServersActionSeq
        val accountEpoch = cloudAccountEpoch
        cloudLinkedServersSeq++
        cloudLinkedServersBusy = true
        cloudLinkedServersError = ""
        cloudLinkedServerMessage = ""
        viewModelScope.launch {
            try {
                val updated = cloudApi.updateLinkedServer(
                    serverUrl = current.serverOrigin,
                    accessToken = current.accessToken,
                    id = id,
                    name = name,
                    serverId = serverId,
                    allowAnyWisleUser = allowAnyWisleUser,
                )
                val latest = cloudSession
                if (accountEpoch != cloudAccountEpoch || actionSeq != cloudLinkedServersActionSeq || !sameCloudSession(latest, current)) {
                    return@launch
                }
                cloudLinkedServersSeq++
                val nextServers = cloudLinkedServers.map { if (it.id == updated.id) updated else it }
                cloudLinkedServers = nextServers
                cloudLinkedServerMessage = "已切换「${updated.name}」为${if (updated.allowAnyWisleUser) "允许所有 Wisle 用户" else "仅本人账号"}"
                saveCachedLinkedServers(cloudLinkedServersIssuer.ifBlank { current.serverOrigin }, latest?.user?.id.orEmpty(), nextServers)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val latest = cloudSession
                if (accountEpoch == cloudAccountEpoch && actionSeq == cloudLinkedServersActionSeq && sameCloudSession(latest, current)) {
                    cloudLinkedServersError = formatRpcError(failure, "更新自建节点失败")
                }
            } finally {
                if (accountEpoch == cloudAccountEpoch && actionSeq == cloudLinkedServersActionSeq) {
                    cloudLinkedServersBusy = false
                }
            }
        }
    }
    fun rotateCloudLinkedServerSecret(id: String) {
        val current = cloudSession ?: return
        if (current.serverMode != "official" || cloudLinkedServersBusy) return
        val actionSeq = ++cloudLinkedServersActionSeq
        val accountEpoch = cloudAccountEpoch
        cloudLinkedServersSeq++
        cloudLinkedServersBusy = true
        cloudLinkedServersError = ""
        cloudLinkedServerMessage = ""
        viewModelScope.launch {
            try {
                val receipt = cloudApi.rotateLinkedServerSecret(current.serverOrigin, current.accessToken, id)
                val latest = cloudSession
                if (accountEpoch != cloudAccountEpoch || actionSeq != cloudLinkedServersActionSeq || !sameCloudSession(latest, current)) {
                    return@launch
                }
                cloudLinkedServersSeq++
                val nextServers = cloudLinkedServers.map { if (it.id == receipt.server.id) receipt.server else it }
                val issuer = receipt.oidcIssuer?.ifBlank { cloudLinkedServersIssuer.ifBlank { current.serverOrigin } }
                    ?: current.serverOrigin
                cloudLinkedServers = nextServers
                cloudLinkedServersIssuer = issuer
                cloudLinkedServerSecret = receipt
                cloudLinkedServerMessage = "已轮换「${receipt.server.name}」密钥，请更新自建服务器 .env"
                saveCachedLinkedServers(issuer, latest?.user?.id.orEmpty(), nextServers)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val latest = cloudSession
                if (accountEpoch == cloudAccountEpoch && actionSeq == cloudLinkedServersActionSeq && sameCloudSession(latest, current)) {
                    cloudLinkedServersError = formatRpcError(failure, "轮换节点密钥失败")
                }
            } finally {
                if (accountEpoch == cloudAccountEpoch && actionSeq == cloudLinkedServersActionSeq) {
                    cloudLinkedServersBusy = false
                }
            }
        }
    }
    fun deleteCloudLinkedServer(id: String) {
        val current = cloudSession ?: return
        if (current.serverMode != "official" || cloudLinkedServersBusy) return
        val cleanId = id.trim()
        val actionSeq = ++cloudLinkedServersActionSeq
        val accountEpoch = cloudAccountEpoch
        cloudLinkedServersSeq++
        cloudLinkedServersBusy = true
        cloudLinkedServersError = ""
        cloudLinkedServerMessage = ""
        viewModelScope.launch {
            try {
                cloudApi.deleteLinkedServer(current.serverOrigin, current.accessToken, cleanId)
                val latest = cloudSession
                if (accountEpoch != cloudAccountEpoch || actionSeq != cloudLinkedServersActionSeq || !sameCloudSession(latest, current)) {
                    return@launch
                }
                cloudLinkedServersSeq++
                val nextServers = cloudLinkedServers.filterNot { it.id == cleanId }
                cloudLinkedServers = nextServers
                if (cloudLinkedServerSecret?.server?.id == cleanId) cloudLinkedServerSecret = null
                cloudLinkedServerMessage = "已移除该自建节点"
                saveCachedLinkedServers(cloudLinkedServersIssuer.ifBlank { current.serverOrigin }, latest?.user?.id.orEmpty(), nextServers)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                val latest = cloudSession
                if (accountEpoch == cloudAccountEpoch && actionSeq == cloudLinkedServersActionSeq && sameCloudSession(latest, current)) {
                    cloudLinkedServersError = formatRpcError(failure, "删除自建节点失败")
                }
            } finally {
                if (accountEpoch == cloudAccountEpoch && actionSeq == cloudLinkedServersActionSeq) {
                    cloudLinkedServersBusy = false
                }
            }
        }
    }
    fun dismissCloudLinkedServerSecret() {
        cloudLinkedServerSecret = null
    }
    fun switchToCloudLinkedServer(serverOrigin: String, oidcProviderId: String = "wisle") {
        cloudLinkedServerSecret = null
        cloudLinkedServersError = ""
        val cleanOrigin = runCatching { CloudGatewayClient.validateLinkedServerOrigin(serverOrigin) }
            .getOrElse { failure ->
                cloudLinkedServersError = failure.message ?: "服务器地址格式无效"
                return
            }
        val cleanProvider = oidcProviderId.trim().ifBlank { "wisle" }
        cloudPendingSwitchOrigin = cleanOrigin
        startExternalCloudAuth(cleanOrigin, cleanProvider)
    }
    fun prepareSwitchToOfficialCloud() {
        cloudLinkedServerSecret = null
        cloudLinkedServersError = ""
        cloudPendingSwitchOrigin = OFFICIAL_WISLE_CLOUD_URL
    }
    fun switchCloudSpace(spaceId: String) {
        val target = spaceId.trim()
        val updated = prepareCloudSpaceSwitch(target) ?: return
        if (activeTargetKind == ActiveTargetKind.CLOUD && route == Route.Chat) {
            val active = client
            val epoch = generation
            val nextKey = cloudServerKey(updated, target)
            val nextName = cloudSpaceTitle(updated, target)
            if (isCloudConnected && active is CloudGatewayClient && active.connected) {
                val prevKey = selectedServer
                val switchEpoch = ++spaceSwitchCounter
                viewModelScope.launch {
                    try {
                        active.selectSpace(target)
                        if (epoch != generation || spaceSwitchCounter != switchEpoch) return@launch
                        uiOwnerEpoch = "$epoch:$switchEpoch"
                        sessionRevision++
                        panelRevision++
                        cancelGitReview()
                        retireDesktopLogin()
                        historyImageReads.values.forEach { it.cancel() }
                        historyImageReads.clear()
                        historyImages.clear()
                        sessionGitCache.clear()
                        agentPresets = emptyList()
                        presetsLoadedServer = ""
                        selectedAgentPresetId = ""
                        newDirectoryName = ""
                        subagentList = emptyList()
                        unconfirmedPrompts.clear()
                        WhaleUiStateMemory.clearForServer(prevKey)
                        desktopReturnPanel = ""
                        modelCatalogDirty = false
                        resetHostSettingsState()
                        desktop.reset()
                        updateSelectedServer(nextKey)
                        lastCloudSpaceId = target
                        history = emptyList(); beforeSeq = null; liveApprovals.clear(); resolvedApprovals.clear()
                        refreshingHistory = false; historyDirty = false
                        panel = ""; panelData = obj(); panelBusy = false
                        update {
                            copy(
                                epoch = uiOwnerEpoch,
                                sessionId = "",
                                title = "",
                                rows = emptyList(),
                                queue = emptyList(),
                                usage = null,
                                approval = null,
                                sessions = emptyList(),
                                hostName = nextName,
                                draft = "",
                                attachments = emptyList(),
                                model = "",
                                modelOptions = emptyList(),
                                slashCommands = emptyList(),
                                modelCurrentId = "",
                                modelCurrentProvider = "",
                                modelCurrentEffort = "",
                                gitBranchSummary = "",
                                gitChangeCount = 0,
                                banner = "",
                                error = "",
                            )
                        }
                        refreshCatalog(active, epoch)
                        if (epoch != generation || spaceSwitchCounter != switchEpoch) return@launch
                        val firstSession = chat.sessions.firstOrNull()?.id.orEmpty()
                        if (firstSession.isNotBlank()) openSession(firstSession)
                    } catch (failure: Throwable) {
                        if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                        if (epoch == generation && spaceSwitchCounter == switchEpoch) report(formatRpcError(failure, "切换云端空间失败"))
                    }
                }
            } else {
                connectCloudSpace(target)
            }
        }
    }
    fun connectCloudSpace(
        spaceId: String = cloudSession?.activeSpaceId.orEmpty(),
        preserveTasks: Boolean = false,
        automatic: Boolean = false,
    ) {
        if (connecting && !preserveTasks) return
        val session = cloudSession ?: run {
            error = "请先登录 Wisle 账号"
            return
        }
        val targetSpaceId = spaceId.ifBlank { session.activeSpaceId }.ifBlank { session.spaces.firstOrNull()?.id.orEmpty() }
        val updatedSession = if (targetSpaceId.isNotBlank() && targetSpaceId != session.activeSpaceId) {
            prepareCloudSpaceSwitch(targetSpaceId) ?: session
        } else {
            session
        }
        val serverKey = cloudServerKey(updatedSession, targetSpaceId)
        val displayTitle = cloudSpaceTitle(updatedSession, targetSpaceId)
        lastConnectionOffer = null
        lastCloudSpaceId = targetSpaceId
        startConnectionLoop(
            targetKind = ActiveTargetKind.CLOUD,
            serverKey = serverKey,
            initialHostName = displayTitle,
            preserveTasks = preserveTasks,
            automatic = automatic,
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
                    val refreshed = cloudApi.refreshTokensWithMetadata(current.serverOrigin, current.refreshToken)
                    val now = System.currentTimeMillis()
                    val nextExpiresAt = refreshed.expiresAtMs ?: current.expiresAtMs
                    persistCloudSession(
                        current.copy(
                            accessToken = refreshed.accessToken,
                            refreshToken = refreshed.refreshToken,
                            expiresAtMs = nextExpiresAt,
                            savedAt = now,
                        ),
                    )
                    true
                }.getOrDefault(false)
            },
            canReconnect = { readCloudSession() != null },
        )
    }
    private fun connect(
        offer: Offer,
        saved: SavedComputer?,
        preserveTasks: Boolean = false,
        automatic: Boolean = false,
    ) {
        lastCloudSpaceId = ""
        lastConnectionOffer = offer
        var nextOffer = offer
        var nextSaved = saved
        startConnectionLoop(
            targetKind = ActiveTargetKind.COMPUTER,
            serverKey = offer.serverId,
            initialHostName = saved?.computerName.orEmpty(),
            preserveTasks = preserveTasks,
            automatic = automatic,
            persistSelectedComputer = true,
            connectStatusText = "正在连接电脑…",
            syncStatusText = "正在同步电脑上的会话…",
            reconnectStatusText = "正在重新连接电脑…",
            buildTransport = { epoch ->
                val replaceEndpoints = nextOffer.authBootstrap != null
                createClient(
                    nextOffer,
                    nextSaved,
                    "${Build.MANUFACTURER} ${Build.MODEL}",
                    { record -> if (epoch == generation) persist(record, replaceEndpoints = replaceEndpoints) },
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
        automatic: Boolean = false,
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
        val restoredFromState = pendingRestoredSessionId.takeIf {
            pendingRestoredRoute == Route.Chat.name && (pendingRestoredServer.isBlank() || pendingRestoredServer == serverKey)
        }.orEmpty()
        val restoredSession = chat.sessionId.takeIf { sameTarget }.orEmpty().ifBlank { restoredFromState }
        val existingModels = chat.modelOptions.takeIf { sameTarget }.orEmpty()
        val existingCommands = chat.slashCommands.takeIf { sameTarget }.orEmpty()
        startupHandled = true
        saveImageDraft()
        cancelGitReview()
        val loginClosedByRetire = if (!keepTasks) retireDesktopLogin() else false
        generation++
        if (!keepTasks) {
            spaceSwitchCounter = 0L
            uiOwnerEpoch = "$generation:$spaceSwitchCounter"
            desktopReturnPanel = ""
            modelCatalogDirty = false
            resetHostSettingsState()
            desktop.reset()
        }
        networkProbeJob?.cancel(); networkProbeJob = null; probingClient = null
        connectionJob?.cancel(); observerJob?.cancel(); pollJob?.cancel()
        if (!loginClosedByRetire) client?.close()
        client = null
        reconnectEnabled = keepTasks; authenticationRejected = false; catalogReady = false; catalogDirty = false; catalogSyncEpoch = null
        activeTargetKind = targetKind
        updateSelectedServer(serverKey)
        if (persistSelectedComputer) store.selectedComputer = serverKey
        if (!keepTasks) {
            workspaces = emptyList(); allSessions = emptyList(); catalogBlankSessions = emptyList(); agentPresets = emptyList(); subagentList = emptyList(); presetsLoadedServer = ""
            selectedAgentPresetId = ""; newDirectoryName = ""; unconfirmedPrompts.clear()
        }
        if (sameTarget.not()) {
            sessionGitCache.clear()
            unreadSessions.clear()
            completedTurns.clear()
            dynamicPermissionsServer = ""
            dynamicPermissions = emptyList()
            fileDrafts.clear()
            mentionFiles = emptyList(); mentionFilesSessionId = ""
            mentionSessions = emptyList(); mentionSessionsSessionId = ""
        }
        history = emptyList(); beforeSeq = null
        liveApprovals.clear(); resolvedApprovals.clear()
        liveQuestions.clear(); resolvedQuestions.clear()
        historyImages.clear(); historyImageReads.values.forEach { it.cancel() }; historyImageReads.clear()
        val shouldRetainRestoredPanel = pendingRestoredRoute == Route.Chat.name && pendingRestoredPanel.isNotBlank() &&
            (pendingRestoredServer.isBlank() || pendingRestoredServer == serverKey)
        if (!shouldRetainRestoredPanel && (!keepTasks || panel !in RETAINED_TASK_PANELS)) { panel = ""; panelData = obj() }
        panelBusy = false; refreshingHistory = false; historyDirty = false; recentMuxActivity = false
        val seededModels = existingModels.ifEmpty { cachedModels(serverKey) }
        val seededCommands = existingCommands.ifEmpty { cachedSlashCommands(serverKey) }
        chat = NativeChatState(epoch = uiOwnerEpoch, route = "chat", offline = true, loading = true, connLabel = connectStatusText, hostName = initialHostName,
            sessionId = restoredSession, sessions = if (keepTasks) chat.sessions else emptyList(), draft = draftData.string(draftKey(restoredSession)),
            attachments = imageDrafts[draftKey(restoredSession)].orEmpty(), fileAttachments = fileDrafts[draftKey(restoredSession)].orEmpty(),
            modelOptions = seededModels, slashCommands = seededCommands)
        clearTargetHint(targetKind, serverKey)
        error = ""; connecting = !keepTasks; autoConnecting = automatic && !keepTasks; connectionStatus = connectStatusText; transportMode = null
        route = if (keepTasks) Route.Chat else Route.Connect
        connectionJob = viewModelScope.launch {
            var retryDelay = 1_000L
            var restoringTasks = keepTasks
            var authRefreshedThisRound = false
            while (isActive) {
                val epoch = generation
                val connection = try {
                    buildTransport(epoch)
                } catch (failure: Exception) {
                    if (epoch == generation) {
                        val message = formatConnectionError(failure, targetKind)
                        if (route == Route.Chat) update { copy(connected = false, loading = true, offline = true, error = message, connLabel = message) }
                        else {
                            connecting = false
                            autoConnecting = false
                            recordTargetHint(targetKind, serverKey, failure)
                            connectionStatus = if (automatic) "" else "连接失败"
                            error = if (automatic) "" else message
                            route = Route.Connect
                        }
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
                    if (automatic && targetKind == ActiveTargetKind.COMPUTER) {
                        withTimeout(AUTO_CONNECT_COMPUTER_TIMEOUT_MS) { connection.connect() }
                    } else {
                        connection.connect()
                    }
                    if (epoch != generation) return@launch
                    authRefreshedThisRound = false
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
                        val restorePanel = pendingRestoredPanel.takeIf {
                            pendingRestoredRoute == Route.Chat.name && it.isNotBlank() &&
                                (pendingRestoredServer.isBlank() || pendingRestoredServer == serverKey)
                        }.orEmpty()
                        pendingRestoredPanel = ""
                        pendingRestoredRoute = ""
                        pendingRestoredServer = ""
                        panel = if (restorePanel == "git") "" else restorePanel
                        update { copy(transportLabel = resolvedMode?.displayLabel.orEmpty()) }
                        clearTargetHint(targetKind, serverKey)
                        route = Route.Chat; connecting = false; autoConnecting = false; connectionStatus = "已连接"; error = ""
                        if (restorePanel == "git" && currentSession()?.cwd?.isNotBlank() == true) {
                            openGit()
                        } else if (restorePanel == "desktop") {
                            desktop.open(desktop.state.section.ifBlank { "account" }, desktop.state.path)
                        }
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
                val message = formatConnectionError(failure, targetKind)
                val isForbiddenFailure = failure is CloudGatewayForbiddenException
                val isAuthFailure = failure is RelayAuthenticationException || failure is CloudGatewayAuthException
                if (isForbiddenFailure) {
                    reconnectEnabled = false
                    authenticationRejected = true
                    if (activeTargetKind == ActiveTargetKind.CLOUD) cloudAuthError = message
                    generation++
                    spaceSwitchCounter = 0L
                    uiOwnerEpoch = "$generation:$spaceSwitchCounter"
                    catalogReady = false
                    client = null
                    connecting = false
                    autoConnecting = false
                    recordTargetHint(targetKind, serverKey, failure)
                    val stayInChat = route == Route.Chat
                    connectionStatus = if (automatic && !stayInChat) "" else "无权访问"
                    if (!stayInChat) {
                        error = if (automatic) "" else message
                        route = Route.Connect
                    }
                    update { copy(connected = false, offline = true, loading = false, error = if (stayInChat) message else "", connLabel = message, transportLabel = "") }
                    return@launch
                }
                if (isAuthFailure) {
                    if (failure is CloudGatewayAuthException && !authRefreshedThisRound && onAuthFailureRefresh()) {
                        authRefreshedThisRound = true
                        restoringTasks = restoringTasks || route == Route.Chat
                        catalogReady = false
                        generation++
                        if (connecting) connectionStatus = "正在刷新凭证并重连…"
                        if (route == Route.Chat) {
                            update { copy(epoch = generation.toString(), connected = false, offline = true, loading = true, error = "", connLabel = "正在刷新凭证并重连…", transportLabel = "") }
                        } else {
                            spaceSwitchCounter = 0L
                            uiOwnerEpoch = "$generation:$spaceSwitchCounter"
                        }
                        continue
                    } else {
                        reconnectEnabled = false
                        authenticationRejected = true
                        if (activeTargetKind == ActiveTargetKind.CLOUD) cloudAuthError = message
                        client = null
                    }
                }
                if (route != Route.Chat) {
                    generation++
                    spaceSwitchCounter = 0L
                    uiOwnerEpoch = "$generation:$spaceSwitchCounter"
                    reconnectEnabled = false; catalogReady = false; client = null
                    connecting = false; autoConnecting = false
                    recordTargetHint(targetKind, serverKey, failure)
                    connectionStatus = if (automatic) "" else "连接失败"
                    error = if (automatic) "" else message
                    route = Route.Connect
                    update { copy(connected = false, offline = true, loading = false, error = "", connLabel = message, transportLabel = "") }
                    return@launch
                }
                update { copy(connected = if (isAuthFailure) false else chat.connected, offline = true, connLabel = message, error = message, transportLabel = "") }
                if (!reconnectEnabled || !canReconnect()) {
                    client = null
                    update { copy(connected = false, offline = true, loading = false, connLabel = message, error = message, transportLabel = "") }
                    return@launch
                }
                // Retire callbacks before waiting; every retry uses the persisted credential.
                generation++
                val recoveryEpoch = generation
                liveApprovals.clear(); resolvedApprovals.clear()
                liveQuestions.clear(); resolvedQuestions.clear()
                dynamicPermissionsServer = ""
                history = emptyList(); beforeSeq = null; refreshingHistory = false; historyDirty = false; catalogDirty = false
                historyImageReads.values.forEach { it.cancel() }; historyImageReads.clear(); historyImages.clear()
                if (panel !in RETAINED_TASK_PANELS) { panel = ""; panelData = obj() }
                panelBusy = false; cancelGitReview(); restoringTasks = true; catalogReady = false
                update { copy(epoch = recoveryEpoch.toString(), approval = null, question = null, busy = false, olderLoading = false, loading = true, connLabel = reconnectStatusText) }
                if (!foregroundFlow.value) {
                    update { copy(connLabel = "已暂停自动重连，回到前台后继续") }
                    foregroundFlow.first { it }
                    if (recoveryEpoch != generation) return@launch
                }
                withTimeoutOrNull(retryDelay) { retryWakeup.receive() }
                if (!foregroundFlow.value) {
                    update { copy(connLabel = "已暂停自动重连，回到前台后继续") }
                    foregroundFlow.first { it }
                }
                if (recoveryEpoch != generation) return@launch
                retryDelay = (retryDelay * 2).coerceAtMost(15_000L)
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
            refreshCatalog(connection, epoch, keepSessionId = restoredSession)
            if (epoch != generation) return
            catalogReady = true
            pendingRestoredSessionId = ""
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
                update { copy(loading = false, error = formatRpcError(failure, "无法同步电脑上的会话")) }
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
                if ((failure !is CancellationException || failure is TimeoutCancellationException) && epoch == generation) report(formatRpcError(failure, "电脑没有响应"))
            }
        }
    }
    private suspend fun refreshCatalog(connection: MobileSessionTransport, epoch: Long, keepSessionId: String = "") {
        val sessions = connection.host("session.list").objectValue().objects("items")
        val data = connection.host("workspace.list").objectValue()
        if (epoch != generation) return
        val items = data.objects("items")
        val rawSessionsById = sessions.associateBy { it.string("sessionId") }
        val projectDirectories = sessions.mapNotNullTo(mutableSetOf()) { row ->
            if (sessionPresentationOwner(row) == "project") sessionPresentationWorkingDirectory(row).takeIf { it.isNotBlank() } else null
        }
        val archived = data["archivedSessionIds"].arrayValue().map { it.text() }.toSet()
        val pinnedIds = data["pinnedSessionIds"].arrayValue().map { it.text() }
        val pinnedSet = pinnedIds.toSet()
        val pinnedRank = pinnedIds.withIndex().associate { it.value to it.index }
        val bySession = mutableMapOf<String, JsonObject>()
        items.forEach { ws -> ws["sessionIds"].arrayValue().forEach { bySession[it.text()] = ws } }
        val order = items.flatMap { it["sessionIds"].arrayValue().map { id -> id.text() } }.withIndex().associate { it.value to it.index }
        val preservedId = keepSessionId.ifBlank { chat.sessionId }
        workspaces = items.map { wsItem ->
            val wsPath = wsItem.string("path")
            val wsSessionIds = wsItem["sessionIds"].arrayValue().map { it.text() }
            val projectDir = wsPath.isNotBlank() && wsPath in projectDirectories
            val sidebarVisible = if (wsSessionIds.isEmpty()) {
                !projectDir
            } else {
                !wsSessionIds.all { sid ->
                    val raw = rawSessionsById[sid] ?: return@all false
                    (raw.string("origin") == "dshbot" || hasPluginPresentation(raw)) ||
                        (projectDir && isEffectiveBlankSession(raw) && sid != preservedId)
                }
            }
            NativeWorkspace(wsItem.string("workspaceId"), wsItem.string("title"), wsPath, sidebarVisible = sidebarVisible)
        }
        val scratchCwd = data.string("scratchCwd")
        val reusableBlanks = mutableListOf<NativeSession>()
        allSessions = sessions.mapNotNull { row ->
            val origin = row.string("origin")
            if (origin == "dshbot" || hasPluginPresentation(row)) return@mapNotNull null
            val projectionValues = row["projections"].objectValue()["values"].objectValue()
            val sessionId = row.string("sessionId")
            val ws = bySession[sessionId]
            val inScratch = scratchCwd.isNotBlank() && row.string("cwd") == scratchCwd
            val allowCloudUngrouped = activeTargetKind == ActiveTargetKind.CLOUD && (row.string("spaceId").isNotBlank() || (items.isEmpty() && scratchCwd.isBlank()))
            if (sessionId != preservedId && !allowCloudUngrouped && ws == null && origin != "subagent" && !inScratch && sessionId !in archived) return@mapNotNull null
            val effectiveBlank = isEffectiveBlankSession(row)
            val title = projectionValues.string("title")
            val workspaceLabel = ws?.string("title").orEmpty().ifBlank { if (ws == null && inScratch) "无工作目录" else "" }
            val sessionItem = NativeSession(
                sessionId,
                title.ifBlank { "新会话" },
                workspaceLabel,
                row["running"].flag(),
                origin == "subagent" || sessionId in archived,
                row.string("cwd").ifBlank { ws?.string("path").orEmpty() },
                ws?.string("workspaceId").orEmpty(),
                sessionId in archived,
                origin,
                row.string("parentSessionId"),
                updatedAtMs = parseSessionTimestampMs(row),
                blank = effectiveBlank,
                pinned = sessionId !in archived && sessionId in pinnedSet,
                unread = sessionId !in archived && sessionId != preservedId && sessionId in unreadSessions,
            )
            if (effectiveBlank && sessionId !in archived && origin != "subagent") {
                reusableBlanks += sessionItem
            }
            if (effectiveBlank && sessionId != preservedId && sessionId !in archived) return@mapNotNull null
            sessionItem
        }.sortedWith(
            compareBy<NativeSession>(
                { !(it.blank && it.id == preservedId) },
                { if (it.pinned) pinnedRank[it.id] ?: Int.MAX_VALUE else Int.MAX_VALUE },
                { -it.updatedAtMs },
                { order[it.id] ?: Int.MAX_VALUE },
                { it.id },
            ),
        ) + archived.filter { id -> sessions.none { it.string("sessionId") == id } }
            .map { NativeSession(it, "缺失会话", "", false, true, archived = true) }
        catalogBlankSessions = reusableBlanks.sortedByDescending { it.updatedAtMs }
        val current = currentSession()
        update { copy(sessions = allSessions.filterNot { it.archived }, title = current?.title ?: title,
            running = current?.running ?: running, readOnly = if (current?.readOnly == true) "只读会话" else "", error = if (catalogReady) "" else error) }
    }
    internal fun currentSession() = allSessions.find { it.id == chat.sessionId }
    private fun draftKey(sessionId: String) = "$selectedServer/$sessionId"
    private fun <K, V> putBounded(map: LinkedHashMap<K, V>, key: K, value: V, maxSize: Int) {
        map[key] = value
        trimLinkedMap(map, maxSize)
    }
    private fun <K, V> trimLinkedMap(map: LinkedHashMap<K, V>, maxSize: Int) {
        if (map.size <= maxSize) return
        val iter = map.entries.iterator()
        while (map.size > maxSize && iter.hasNext()) {
            iter.next()
            iter.remove()
        }
    }
    private fun flushDrafts() {
        draftSaveJob?.cancel()
        draftSaveJob = null
        if (!storeReady) return
        synchronized(store) {
            store.draftsJson = draftData.toString()
        }
    }
    fun flushDraftsSync() {
        draftSaveJob?.cancel()
        draftSaveJob = null
        if (!storeReady) return
        synchronized(store) {
            store.flushDraftsSync(draftData.toString())
        }
    }
    private fun saveDraft(sessionId: String, value: String, immediate: Boolean = false) {
        val key = draftKey(sessionId)
        draftData = JsonObject(if (value.isEmpty()) draftData - key else draftData + (key to JsonPrimitive(value)))
        if (chat.sessionId == sessionId) update { copy(draft = value, nextPromptSuggestion = if (value.isNotBlank()) "" else nextPromptSuggestion) }
        if (immediate) {
            flushDrafts()
        } else {
            draftSaveJob?.cancel()
            draftSaveJob = viewModelScope.launch {
                delay(300)
                draftSaveJob = null
                if (!storeReady) return@launch
                synchronized(store) {
                    store.draftsJson = draftData.toString()
                }
            }
        }
    }
    private fun saveImageDraft() {
        if (chat.sessionId.isNotBlank()) {
            val key = draftKey(chat.sessionId)
            if (chat.attachments.isEmpty()) imageDrafts.remove(key)
            else putBounded(imageDrafts, key, chat.attachments, MAX_IMAGE_DRAFTS)
            if (chat.fileAttachments.none { it.receiptId.isNotBlank() && !it.uploading }) fileDrafts.remove(key)
            else putBounded(fileDrafts, key, chat.fileAttachments.filter { it.receiptId.isNotBlank() && !it.uploading }, MAX_IMAGE_DRAFTS)
        }
    }
    private fun readCatalogCache(): JsonObject =
        synchronized(store) {
            runCatching { storageJson.parseToJsonElement(store.catalogCacheJson.ifBlank { "{}" }).objectValue() }.getOrElse { obj() }
        }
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
                configured = (item["configured"] as? JsonPrimitive)?.booleanOrNull ?: true,
                defaultEffort = item.string("defaultEffort"),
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
        synchronized(store) {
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
                        "configured" to JsonPrimitive(model.configured),
                        "defaultEffort" to JsonPrimitive(model.defaultEffort),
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
    }
    internal fun openSession(id: String, preservePanel: Boolean = false) {
        if (connecting) return
        val opened = prepareSession(id, preservePanel) ?: return
        action { connection, epoch ->
            try { loadSession(connection, epoch, id, opened.first, opened.second) }
            catch (failure: Throwable) {
                if ((failure !is CancellationException || failure is TimeoutCancellationException) && epoch == generation && chat.sessionId == id && sessionRevision == opened.second)
                    update { copy(loading = false, modelCatalogLoading = false, error = formatRpcError(failure, "无法载入会话")) }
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
        val session = (allSessions + subagentList).find { it.id == id }
        val isSubagent = session?.origin == "subagent"
        val seededModels = if (isSubagent) emptyList() else chat.modelOptions.ifEmpty { cachedModels() }
        val seededCommands = if (isSubagent) emptyList() else chat.slashCommands.ifEmpty { cachedSlashCommands() }
        val cachedGit = sessionGitCache[id]
        update { copy(sessionId = id, title = session?.title ?: "新会话", rows = emptyList(), queue = emptyList(), usage = null,
            approval = pendingApproval(id), question = pendingQuestion(id, null),
            hasOlder = false, loading = true, readOnly = if (session?.readOnly == true) "只读会话" else "",
            running = session?.running == true, draft = draftData.string(draftKey(id)),
            attachments = imageDrafts[draftKey(id)].orEmpty(), fileAttachments = fileDrafts[draftKey(id)].orEmpty(), error = "",
            editingMessageSeq = null, editingOriginalText = "", nextPromptSuggestion = "",
            model = "", modelOptions = seededModels, slashCommands = seededCommands, modelCurrentId = "", modelCurrentProvider = "", modelCurrentEffort = "",
            modelCatalogLoading = !isSubagent, modelCatalogLoaded = isSubagent, modelCatalogError = "", modelCatalogFailures = emptyList(),
            permission = "", permissionCurrent = "", permissionOptions = emptyList(), planOn = false, banner = "",
            isSubagentView = isSubagent, parentSessionId = session?.parentSessionId.orEmpty(),
            gitBranchSummary = cachedGit?.first.orEmpty(), gitChangeCount = cachedGit?.second ?: 0) }
        if (id.isNotBlank() && unreadSessions.remove(id)) {
            syncUnreadFlagsToState()
            acknowledgeSessionRead(id, completedTurns[id] ?: 0L)
        }
        return session to revision
    }
    private suspend fun loadSession(connection: MobileSessionTransport, epoch: Long, id: String, session: NativeSession?, revision: Long) {
        loadHistory(connection, epoch, id)
        if (epoch != generation || chat.sessionId != id || sessionRevision != revision) return
        if (session?.origin == "subagent") {
            update { copy(loading = false, modelCatalogLoading = false, modelCatalogLoaded = true) }
            return
        }
        update {
            copy(
                loading = false,
                modelOptions = modelOptions.ifEmpty { cachedModels() },
                slashCommands = slashCommands.ifEmpty { cachedSlashCommands() },
            )
        }
        fetchModelCatalog(connection, epoch, id, revision)
        ensurePermissionCatalog(connection, epoch)
        val commandsResult = runCatching {
            connection.host("commands/list", obj("args" to obj("agentId" to id))).arrayValue().map { command ->
                val item = command.objectValue()
                NativeSlashCommand(item.string("name"), item.string("description"), item["input"].objectValue().string("hint"))
            }
        }.onFailure { failure ->
            if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
        }
        if (epoch != generation || chat.sessionId != id || sessionRevision != revision) return
        commandsResult.onSuccess { commands ->
            writeCatalogCache(commands = commands)
            update { copy(slashCommands = commands) }
        }.onFailure {
            update { copy(slashCommands = slashCommands.ifEmpty { cachedSlashCommands() }) }
        }
    }
    private fun refreshModelCatalogAsync(id: String) {
        if (id.isBlank() || id != chat.sessionId || connecting || chat.offline || !catalogReady || currentSession()?.origin == "subagent") return
        if (chat.modelCatalogLoading) return
        val revision = sessionRevision
        action { connection, epoch ->
            fetchModelCatalog(connection, epoch, id, revision)
        }
    }
    private suspend fun fetchModelCatalog(
        connection: MobileSessionTransport,
        epoch: Long,
        id: String,
        revision: Long? = null,
    ) {
        val sameOwner = { epoch == generation && chat.sessionId == id && (revision == null || sessionRevision == revision) }
        if (!sameOwner()) return
        update { copy(modelCatalogLoading = true, modelCatalogError = "") }
        modelCatalogDirty = false
        val modelsResult = runCatching {
            connection.host("session.models", obj("sessionId" to id)).objectValue()
        }.onFailure { failure ->
            if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
        }
        if (!sameOwner()) return
        modelsResult.onSuccess { catalog ->
            val routable = catalog["routableProviders"]?.arrayValue()?.map { it.text() }?.toSet()
            val models = catalog.objects("groups").flatMap { group ->
                val groupId = group.string("id")
                val isConfigured = routable == null || groupId in routable
                group.objects("models").map { model ->
                    val reasoningObj = model["reasoning"].objectValue()
                    val efforts = reasoningObj.objects("efforts").map {
                        NativeModelEffort(it.string("id"), it.string("name").ifBlank { it.string("id") })
                    }
                    val defaultEffort = reasoningObj.string("defaultEffort")
                        .ifBlank { reasoningObj.string("default") }
                        .ifBlank { model.string("defaultEffort") }
                        .ifBlank { efforts.firstOrNull { it.id == "medium" }?.id ?: efforts.firstOrNull()?.id.orEmpty() }
                    NativeModelOption(
                        provider = groupId,
                        id = model.string("id"),
                        label = model.string("name").ifBlank { model.string("id") },
                        efforts = efforts,
                        supportsImages = (model["inputModalities"] as? JsonArray)?.any { it.text() == "image" },
                        providerLabel = group.string("name").ifBlank { groupId },
                        description = model.string("description"),
                        contextWindow = model["contextWindow"].number(),
                        maxTokens = model["maxTokens"].number(),
                        configured = isConfigured,
                        defaultEffort = defaultEffort,
                    )
                }
            }
            val failures = catalog.objects("failures").mapNotNull { item ->
                val failureId = item.string("id").ifBlank { item.string("provider") }
                val message = item.string("message").ifBlank { item.string("error") }
                val name = item.string("name").ifBlank { failureId }
                if (failureId.isBlank() && message.isBlank()) null
                else NativeModelFailure(failureId, name, message)
            }
            val selectedFromCatalog = (catalog["current"] ?: catalog["default"]).objectValue()
            val keepCurrentSelection = chat.modelCurrentId.isNotBlank() &&
                (models.isEmpty() || models.any { it.provider == chat.modelCurrentProvider && it.id == chat.modelCurrentId })
            val selected = if (keepCurrentSelection) {
                obj("provider" to chat.modelCurrentProvider, "model" to chat.modelCurrentId, "reasoningEffort" to chat.modelCurrentEffort)
            } else {
                selectedFromCatalog
            }
            writeCatalogCache(models = models, selected = selected)
            update {
                copy(
                    modelOptions = models,
                    modelCurrentProvider = selected.string("provider"),
                    modelCurrentId = selected.string("model"),
                    modelCurrentEffort = selected.string("reasoningEffort"),
                    model = selected.string("model"),
                    modelCatalogLoading = false,
                    modelCatalogLoaded = true,
                    modelCatalogError = "",
                    modelCatalogFailures = failures,
                )
            }
        }.onFailure { failure ->
            val fallbackModels = chat.modelOptions.ifEmpty { cachedModels() }
            val cachedSel = cachedSelectedModel()
            val resolvedProvider = chat.modelCurrentProvider.ifBlank { cachedSel.string("provider").ifBlank { fallbackModels.firstOrNull()?.provider.orEmpty() } }
            val resolvedModelId = chat.modelCurrentId.ifBlank { cachedSel.string("model").ifBlank { fallbackModels.firstOrNull()?.id.orEmpty() } }
            val resolvedEffort = if (chat.modelCurrentId.isNotBlank()) chat.modelCurrentEffort else cachedSel.string("reasoningEffort")
            update {
                copy(
                    modelOptions = fallbackModels,
                    modelCurrentProvider = resolvedProvider,
                    modelCurrentId = resolvedModelId,
                    modelCurrentEffort = resolvedEffort,
                    model = resolvedModelId,
                    modelCatalogLoading = false,
                    modelCatalogLoaded = true,
                    modelCatalogError = formatRpcError(failure, "无法获取模型列表"),
                    modelCatalogFailures = emptyList(),
                )
            }
        }
    }
    private suspend fun loadHistory(connection: MobileSessionTransport, epoch: Long, id: String, older: Boolean = false) {
        val revision = sessionRevision
        val payload = obj("sessionId" to id, "maxMessages" to 50).toMutableMap()
        (allSessions + subagentList).find { it.id == id && it.origin == "subagent" }?.let { child ->
            require(child.parentSessionId.isNotBlank()) { "子智能体缺少父会话地址，请刷新会话列表" }
            payload["address"] = obj(
                "kind" to "subagent",
                "parentSessionId" to child.parentSessionId,
                "childSessionId" to id,
                "mode" to child.subagentMode.ifBlank { "unknown" },
            )
        }
        if (older) payload["beforeSeq"] = jsonValue(beforeSeq)
        val result = connection.host("session.history", JsonObject(payload)).objectValue()
        val projections = connection.host("session.projections", obj("sessionId" to id)).objectValue()
        if (epoch != generation || chat.sessionId != id || sessionRevision != revision) return
        val events = result.objects("events")
        val committedHistory = history.filter { historySeq(it) != null }
        val mergedHistory = if (older) mergeHistory(events, committedHistory) else mergeHistory(committedHistory, events).sortedBy { historySeq(it) ?: Long.MAX_VALUE }
        history = when {
            mergedHistory.size <= MAX_HISTORY_ENTRIES -> mergedHistory
            older -> mergedHistory.take(MAX_HISTORY_ENTRIES)
            else -> mergedHistory.takeLast(MAX_HISTORY_ENTRIES)
        }
        history.forEach { entry ->
            val event = historyEvent(entry)
            if (event.string("type") == "approval/decided") {
                val key = id to event["data"].objectValue().string("id")
                liveApprovals.remove(key); resolvedApprovals.add(key)
            }
        }
        val minSeq = history.mapNotNull(::historySeq).minOrNull() ?: events.mapNotNull(::historySeq).minOrNull()
        if (older || beforeSeq == null) beforeSeq = minSeq
        val values = projections["values"].objectValue()
        val selection = values["modelSelection"].objectValue()
        val currentModel = listOf("next", "pending", "lastUsed").firstNotNullOfOrNull { selection[it] as? JsonObject } ?: obj()
        val permissions = values["permissions"].objectValue().string("currentValue")
        val plan = values["plan"].objectValue()
        val projectedQuestion = parseProjectedContinuedQuestion(id, values)
        val permCatalog = effectivePermissions()
        val lastTurn = history.lastOrNull { historyEvent(it).string("type") in setOf("turn/start", "turn/end") }
        val isRunningNow = lastTurn?.let { historyEvent(it).string("type") == "turn/start" } ?: chat.running
        val nextRows = nativeHistoryRows()
        update { copy(rows = nextRows, queue = nativeQueuedMessages(values), usage = nativeSessionUsage(values), olderLoading = false, error = if (catalogReady) "" else error,
            title = values.string("title").ifBlank { title },
            running = isRunningNow,
            hasOlder = if (older || beforeSeq == minSeq) result["hasMore"].flag() && minSeq != null else hasOlder,
            approval = pendingApproval(id), question = pendingQuestion(id, projectedQuestion),
            permission = permCatalog.find { it.id == permissions }?.label ?: permissions.ifBlank { permission },
            permissionCurrent = permissions.ifBlank { permissionCurrent }, permissionOptions = permCatalog,
            planOn = if (plan.isNotEmpty()) if (plan["pending"].flag()) !plan["active"].flag() else plan["active"].flag() else planOn,
            modelCurrentProvider = currentModel.string("provider").ifBlank { modelCurrentProvider },
            modelCurrentId = currentModel.string("model").ifBlank { modelCurrentId },
            modelCurrentEffort = if (currentModel.isNotEmpty()) currentModel.string("reasoningEffort") else modelCurrentEffort,
            model = currentModel.string("model").ifBlank { model },
            nextPromptSuggestion = if (isRunningNow) "" else nextPromptSuggestion) }
        if (!older && !isRunningNow && nextRows.isNotEmpty() && chat.readOnly.isBlank() && currentSession()?.origin != "subagent") {
            fetchNextPromptSuggestionAsync(connection, epoch, id, revision)
        }
        val sourceRows = chat.rows
        fun ownsImages() = epoch == generation && chat.sessionId == id && sessionRevision == revision
        if (sourceRows.none { row -> row.images.any { (it.attachmentId.isNotBlank() || it.attachmentJson.isNotBlank()) && it.data.isEmpty() && it.error.isEmpty() } }) return
        viewModelScope.launch {
            resolveHistoryImagesWithRef(sourceRows, onResolved = { image ->
                if (!ownsImages()) throw CancellationException("会话已切换")
                val cacheKey = image.attachmentId.ifBlank { image.attachmentJson }
                if (cacheKey.isNotBlank()) putBounded(historyImages, cacheKey, image, MAX_HISTORY_IMAGES)
                update { copy(rows = nativeHistoryRows()) }
                if (image.error.isNotEmpty()) report("历史图片读取失败：${image.error}")
            }) { image ->
                if (!ownsImages()) throw CancellationException("会话已切换")
                val cacheKey = image.attachmentId.ifBlank { image.attachmentJson }
                val refObj = image.attachmentJson.takeIf { it.isNotBlank() }?.let { raw ->
                    runCatching { storageJson.parseToJsonElement(raw).objectValue() }.getOrNull()
                }?.takeIf { it.isNotEmpty() }
                val cached = historyImages[cacheKey]
                if (cached != null) {
                    if (cached.error.isNotEmpty()) throw IllegalStateException(cached.error)
                    obj(
                        "attachment" to (refObj ?: obj("attachmentId" to image.attachmentId, "mediaType" to cached.mediaType)),
                        "data" to cached.data,
                    )
                } else {
                    val reading = historyImageReads.getOrPut(cacheKey) { viewModelScope.async {
                        try {
                            val rpcPayload = if (refObj != null) {
                                obj("sessionId" to id, "attachment" to refObj)
                            } else {
                                obj("sessionId" to id, "attachmentId" to image.attachmentId)
                            }
                            Result.success(connection.host("session.attachment", rpcPayload).objectValue())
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
                    } finally { if (historyImageReads[cacheKey] === reading) historyImageReads.remove(cacheKey) }
                }
            }
        }
    }
    private fun nativeHistoryRows() = foldNativeHistory(history).map { row -> row.copy(images = row.images.map { image ->
        val cacheKey = image.attachmentId.ifBlank { image.attachmentJson }
        historyImages[cacheKey] ?: image
    }) }
    private fun pendingApproval(id: String): NativeApproval? {
        val pending = historyApprovals(history).firstOrNull { (id to it.id) !in resolvedApprovals }?.let { liveApprovals[id to it.id] ?: it.copy(sessionId = id) }
            ?: liveApprovals.entries.firstOrNull { it.key.first == id && it.key !in resolvedApprovals }?.value
        return pending?.let { if (it.rpcId.isBlank()) it.copy(error = "正在同步审批连接，稍后重试") else it }
    }
    private fun pendingQuestion(id: String, projected: NativeUserQuestion? = chat.question?.takeIf { it.sessionId == id && it.continued }): NativeUserQuestion? {
        val live = liveQuestions.entries.firstOrNull { it.key.first == id && it.key !in resolvedQuestions }?.value
        if (live != null) return live
        return projected?.takeIf { (id to it.requestId) !in resolvedQuestions }
    }
    private fun effectivePermissions(): List<NativePermissionOption> = dynamicPermissions.ifEmpty { PERMISSIONS }
    private suspend fun ensurePermissionCatalog(connection: MobileSessionTransport, epoch: Long) {
        if (epoch != generation || selectedServer.isBlank() || dynamicPermissionsServer == selectedServer) return
        val catalog = runCatching { connection.host("permissionPresets.catalog", obj()).objectValue() }.getOrNull() ?: return
        if (epoch != generation) return
        val options = catalog.objects("options").mapNotNull { entry ->
            val id = entry.string("name").ifBlank { entry.string("id") }
            if (id.isBlank()) null else {
                val base = PERMISSIONS_BY_ID[id]
                NativePermissionOption(
                    id = id,
                    label = base?.label ?: entry.string("label").ifBlank { id },
                    description = entry.string("description").ifBlank { base?.description.orEmpty() },
                )
            }
        }
        if (options.isNotEmpty()) {
            dynamicPermissions = options
            dynamicPermissionsServer = selectedServer
            val current = chat.permissionCurrent
            update {
                copy(
                    permissionOptions = options,
                    permission = options.find { it.id == current }?.label ?: permission,
                )
            }
        }
    }
    private fun fetchNextPromptSuggestionAsync(
        connection: MobileSessionTransport,
        epoch: Long,
        id: String,
        revision: Long,
    ) {
        viewModelScope.launch {
            val result = runCatching {
                connection.host("conversation.next-prompt", obj("sessionId" to id)).objectValue()
            }.getOrNull() ?: return@launch
            if (epoch == generation && chat.sessionId == id && sessionRevision == revision && !chat.running) {
                val text = result.string("text").trim()
                if (text.isNotEmpty() && chat.draft.isBlank()) {
                    update { copy(nextPromptSuggestion = text) }
                }
            }
        }
    }
    private fun syncUnreadFlagsToState() {
        val activeId = chat.sessionId
        allSessions = allSessions.map { it.copy(unread = !it.archived && it.id != activeId && it.id in unreadSessions) }
        update { copy(sessions = allSessions.filterNot { it.archived }) }
    }
    private fun updateUnreadRecord(item: JsonObject) {
        val sid = item.string("sessionId")
        if (sid.isBlank()) return
        val completed = item["completedTurn"].number() ?: 0L
        val readTurn = item["readTurn"].number() ?: 0L
        val manualUnread = item["manualUnread"].flag()
        completedTurns[sid] = completed
        val isUnread = manualUnread || completed > readTurn
        if (sid == chat.sessionId && isUnread && !manualUnread) {
            unreadSessions.remove(sid)
            acknowledgeSessionRead(sid, completed)
        } else if (isUnread && sid != chat.sessionId) {
            unreadSessions.add(sid)
        } else {
            unreadSessions.remove(sid)
        }
    }
    private fun acknowledgeSessionRead(sessionId: String, throughTurn: Long) {
        val connection = client ?: return
        val epoch = generation
        if (chat.offline || throughTurn <= 0L) return
        viewModelScope.launch {
            runCatching {
                connection.host(
                    "sessionStatus.mark",
                    obj("args" to obj("sessionId" to sessionId, "action" to obj("type" to "acknowledge", "throughTurn" to throughTurn))),
                )
            }
            if (epoch == generation) unreadSessions.remove(sessionId)
        }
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
                "host/workspace-removed", "host/workspace-order-changed", "host/archived-sessions-changed", "host/pinned-sessions-changed") ||
            type == "session/projection" && event.string("key") in setOf("title", "sessionListMetadata")) {
            if (foreground) action { connection, epoch -> refreshCatalog(connection, epoch) }
            else catalogDirty = true
        }
        if (type in setOf("llm/adapters-updated", "llm/models-updated", "settings/document-updated",
                "credentials/record-updated", "credentials/reference-updated", "authorization/settled")) {
            if (foreground && catalogReady) {
                refreshModelCatalogAsync(chat.sessionId)
                if (hostSettingsNamespaces.isNotEmpty() || panel == "settings") {
                    action { connection, epoch -> fetchHostSettings(connection, epoch) }
                }
            } else {
                modelCatalogDirty = true
            }
        }
        if (type == "permission-presets/catalog-changed") {
            dynamicPermissionsServer = ""
            client?.let { conn ->
                val ep = generation
                viewModelScope.launch { ensurePermissionCatalog(conn, ep) }
            }
            return
        }
        if (type == "host/session-status-baseline") {
            unreadSessions.clear()
            completedTurns.clear()
            event.objects("items").forEach(::updateUnreadRecord)
            syncUnreadFlagsToState()
            return
        }
        if (type == "host/session-unread-changed") {
            updateUnreadRecord(event["state"].objectValue())
            syncUnreadFlagsToState()
            return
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
        if (type == "question/requested") {
            val requestId = event.string("requestId").ifBlank { event.string("id") }
            val callId = event.string("callId")
            val rpcId = payload.string("rpcId").ifBlank { envelope.string("rpcId") }
            val items = parseUserQuestionItems(event["questions"].arrayValue())
            if (requestId.isNotBlank() && owner.isNotBlank() && rpcId.isNotBlank() && items.isNotEmpty()) {
                resolvedQuestions.remove(owner to requestId)
                liveQuestions[owner to requestId] = NativeUserQuestion(
                    requestId = requestId,
                    callId = callId,
                    rpcId = rpcId,
                    sessionId = owner,
                    continued = false,
                    questions = items,
                )
                if (owner == chat.sessionId) update { copy(question = pendingQuestion(owner)) }
            }
            return
        }
        if (type == "question/resolved") {
            val key = owner to event.string("requestId").ifBlank { event.string("id") }
            liveQuestions.remove(key); resolvedQuestions.add(key)
            if (owner == chat.sessionId) { update { copy(question = pendingQuestion(owner, null)) }; refreshHistory() }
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
                val msgType = message.string("type")
                val entry = obj("event" to message)
                val seq = historySeq(entry)
                if (seq == null || history.none { historySeq(it) == seq }) {
                    val nextHistory = history + entry
                    history = if (nextHistory.size > MAX_HISTORY_ENTRIES) nextHistory.takeLast(MAX_HISTORY_ENTRIES) else nextHistory
                    val nextRunning = when (eventType) {
                        "turn/start", "turn/started" -> true
                        "turn/end", "turn/completed", "turn/error", "turn/interrupt" -> false
                        else -> chat.running
                    }
                    val incrementalRows = if (msgType == "assistant/chunk") {
                        applyIncrementalStreamChunk(chat.rows, message["data"].objectValue(), seq)
                    } else null
                    update {
                        copy(
                            rows = incrementalRows ?: nativeHistoryRows(),
                            approval = pendingApproval(owner),
                            running = nextRunning,
                        )
                    }
                }
                if (eventType in TERMINAL_OR_INTERACTIVE_SESSION_EVENTS) refreshHistory()
            }
            else -> refreshHistory()
        }
    }

    private fun applyIncrementalStreamChunk(
        currentRows: List<NativeRow>,
        data: JsonObject,
        seq: Long?,
    ): List<NativeRow>? {
        val chunk = data["chunk"]
        val delta = chunk.objectValue()
        val deltaType = delta.string("type")
        if (deltaType !in setOf("block-start", "", "text", "text-delta", "reasoning", "reasoning-delta")) {
            return currentRows
        }
        val role = if (deltaType == "reasoning-delta" || deltaType == "reasoning" || delta.string("blockType") == "reasoning") {
            "reasoning"
        } else {
            "assistant"
        }
        val index = delta["index"].number()?.toInt() ?: if (role == "reasoning") -1 else 0
        val deltaText = if (deltaType == "block-start") "" else if (chunk is JsonPrimitive) chunk.text() else delta.string("text").ifBlank { data.string("text") }

        // Find contiguous stream-* tail rows matching this turn's unfinalized blocks.
        var tailStart = currentRows.size
        while (tailStart > 0 && currentRows[tailStart - 1].id.startsWith("stream-")) {
            tailStart--
        }
        val tail = currentRows.subList(tailStart, currentRows.size)
        val existingOffset = tail.indexOfFirst { it.role == role && streamRowIndex(it.id) == index }
        if (existingOffset >= 0) {
            if (deltaText.isEmpty()) return currentRows
            val targetIdx = tailStart + existingOffset
            val updated = currentRows.toMutableList()
            val prev = updated[targetIdx]
            updated[targetIdx] = prev.copy(
                text = prev.text + deltaText,
                running = targetIdx == updated.lastIndex,
            )
            return updated
        }
        // Only append O(1) when arriving in ascending index order; out-of-order block fallback folds safely.
        val lastTailIndex = tail.lastOrNull()?.id?.let(::streamRowIndex)
        if (lastTailIndex != null && index < lastTailIndex) return null
        if (deltaText.isEmpty()) return currentRows
        val updated = currentRows.toMutableList()
        if (updated.isNotEmpty() && updated.last().running && updated.last().role in setOf("assistant", "reasoning")) {
            updated[updated.lastIndex] = updated.last().copy(running = false)
        }
        updated += NativeRow(
            id = "stream-${seq ?: currentRows.size}-$index",
            role = role,
            text = deltaText,
            running = true,
        )
        return updated
    }

    private fun streamRowIndex(id: String): Int? {
        val tail = id.removePrefix("stream-")
        val firstDash = tail.indexOf('-')
        if (firstDash < 0 || firstDash >= tail.lastIndex) return null
        return tail.substring(firstDash + 1).toIntOrNull()
    }
    private fun refreshHistory() {
        if (chat.sessionId.isBlank() || client == null) return
        if (!foreground) { historyDirty = true; return }
        if (refreshingHistory) { historyDirty = true; return }
        refreshingHistory = true
        val id = chat.sessionId
        action { connection, epoch -> try { loadHistory(connection, epoch, id) } finally {
            if (epoch == generation) {
                refreshingHistory = false
                if (historyDirty && foreground) { historyDirty = false; refreshHistory() }
            }
        } }
    }
    private fun startPoll() {
        pollJob?.cancel(); if (!foreground) return
        pollJob = viewModelScope.launch {
            while (isActive && foreground) {
                delay(4_000)
                if (!foreground) break
                if (recentMuxActivity) {
                    recentMuxActivity = false
                    continue
                }
                if (client?.connected == true && (chat.running || chat.approval != null || chat.queue.isNotEmpty())) refreshHistory()
            }
        }
    }
    fun onForeground() {
        val wasBackground = !foreground
        foreground = true
        foregroundFlow.value = true
        retryWakeup.trySend(Unit)
        if (route != Route.Chat) return
        if (client?.connected != true) {
            if (authenticationRejected || connectionJob?.isActive == true) return
            when {
                activeTargetKind == ActiveTargetKind.CLOUD && cloudSession != null -> connectCloudSpace(lastCloudSpaceId, preserveTasks = true)
                computers.any { it.serverId == selectedServer } -> reopenComputer(selectedServer)
                else -> { error = "配对尚未完成，请在电脑端刷新二维码后重新扫描"; route = Route.Connect }
            }
            return
        }
        action { connection, epoch ->
            try {
                if (!catalogReady) {
                    if (wasBackground) withTimeout(NETWORK_PROBE_TIMEOUT_MS) { syncCatalog(connection, epoch, preserveTasks = true) }
                    else syncCatalog(connection, epoch, preserveTasks = true)
                } else {
                    if (wasBackground) withTimeout(NETWORK_PROBE_TIMEOUT_MS) { refreshCatalog(connection, epoch) }
                    else refreshCatalog(connection, epoch)
                    catalogDirty = false
                    if (epoch != generation) return@action
                    historyDirty = false
                    refreshHistory()
                    if (modelCatalogDirty) {
                        modelCatalogDirty = false
                        val sid = chat.sessionId
                        if (sid.isNotBlank() && currentSession()?.origin != "subagent") {
                            fetchModelCatalog(connection, epoch, sid)
                        }
                    }
                }
                if (epoch == generation) startPoll()
            } catch (failure: TimeoutCancellationException) {
                if (epoch == generation && client === connection) {
                    connection.abortOnNetworkDrop("唤醒连接超时，正在重连")
                }
            }
        }
    }
    fun onBackground() {
        if (draftSaveJob?.isActive == true) flushDrafts()
        foreground = false
        foregroundFlow.value = false
        pollJob?.cancel()
        networkProbeJob?.cancel(); networkProbeJob = null; probingClient = null
    }
    fun onNetworkAvailable() {
        if (foreground && reconnectEnabled && route == Route.Chat) {
            retryWakeup.trySend(Unit)
            if (connectionJob?.isActive != true && client?.connected != true) onForeground()
        }
    }
    fun onNetworkLost() {
        if (route != Route.Chat || !reconnectEnabled) return
        val active = client ?: return
        if (!active.connected) return
        if (!foreground) {
            active.abortOnNetworkDrop("后台期间网络断开")
            return
        }
        probeActiveTransport(active, allowDebounce = false)
    }
    fun onNetworkChanged() {
        if (route != Route.Chat || !reconnectEnabled) return
        val active = client
        if (active != null && active.connected) {
            if (!foreground) return
            probeActiveTransport(active, allowDebounce = true)
        } else {
            onNetworkAvailable()
        }
    }
    private fun probeActiveTransport(active: MobileSessionTransport, allowDebounce: Boolean) {
        if (networkProbeJob?.isActive == true && probingClient === active) return
        if (allowDebounce && probingClient === active && System.currentTimeMillis() - lastProbeSuccessMs < 500L) return
        networkProbeJob?.cancel()
        probingClient = active
        val epoch = generation
        networkProbeJob = viewModelScope.launch {
            try {
                active.probeConnection(NETWORK_PROBE_TIMEOUT_MS)
                if (epoch == generation && client === active) {
                    lastProbeSuccessMs = System.currentTimeMillis()
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (epoch == generation && client === active) {
                    active.abortOnNetworkDrop("网络连接变化或已断开，正在重连…")
                }
            } finally {
                if (probingClient === active) probingClient = null
            }
        }
    }
    @Suppress("DEPRECATION")
    fun onTrimMemory(level: Int) {
        WhaleUiStateMemory.trimMemory(level)
        NativeImageCache.trimMemory(level)
        when {
            level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE || level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL -> {
                historyImages.clear()
                val activeDraftKey = draftKey(chat.sessionId)
                imageDrafts.keys.removeAll { it != activeDraftKey }
                if (history.size > TRIMMED_HISTORY_ENTRIES) {
                    history = history.takeLast(TRIMMED_HISTORY_ENTRIES)
                    beforeSeq = history.mapNotNull(::historySeq).minOrNull()
                    update { copy(rows = nativeHistoryRows()) }
                }
            }
            level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN || level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW -> {
                trimLinkedMap(historyImages, 8)
                trimLinkedMap(imageDrafts, 8)
            }
            level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE -> {
                trimLinkedMap(historyImages, 16)
            }
        }
        _trimMemoryEvents.tryEmit(level)
        memoryTrimTick++
    }
    internal fun onChatAction(request: NativeChatAction) {
        if (request.type == "draft") { if (request.sessionId == chat.sessionId && chat.readOnly.isBlank()) saveDraft(request.sessionId, request.text); return }
        if (request.type == "refresh") { modelCatalogDirty = true; onForeground(); return }
        if (request.type == "refreshModels") { refreshModelCatalogAsync(request.sessionId.ifBlank { chat.sessionId }); return }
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
                        val readyFiles = chat.fileAttachments.filter { !it.uploading && it.error.isBlank() && it.receiptId.isNotBlank() }
                        require(chat.fileAttachments.none { it.uploading }) { "文件仍在上传中，请稍候发送" }
                        if (chat.approval != null || chat.question != null || (submitted.isBlank() && chat.attachments.isEmpty() && readyFiles.isEmpty())) return@action
                        val attachments = chat.attachments
                        require(attachments.isEmpty() || chat.modelOptions.find { it.provider == chat.modelCurrentProvider && it.id == chat.modelCurrentId }?.supportsImages != false) {
                            "当前模型不支持图片，请切换模型或移除图片后发送"
                        }
                        require(request.mode in setOf("queue", "steer")) { "未知发送方式" }
                        val isSlash = submitted.trim().startsWith('/')
                        if (isSlash) command(connection, id, submitted.trim(), attachments)
                        else {
                            val owner = draftKey(id)
                            val editSeq = chat.editingMessageSeq?.takeIf { !chat.running }
                            val mode = if (chat.running) request.mode else "queue"
                            val pending = unconfirmedPrompts[owner]?.takeIf {
                                it.text == submitted && it.images == attachments && it.files == readyFiles && it.mode == mode && it.editMessageSeq == editSeq
                            } ?: PendingPrompt(UUID.randomUUID().toString(), submitted, attachments.toList(), readyFiles.toList(), mode, editSeq).also {
                                putBounded(unconfirmedPrompts, owner, it, MAX_UNCONFIRMED_PROMPTS)
                            }
                            val parts = listOfNotNull(submitted.takeIf { it.isNotBlank() }?.let { obj("type" to "text", "text" to it) }) +
                                attachments.map { obj("type" to "image", "mediaType" to it.mediaType, "data" to it.data) } +
                                readyFiles.map { obj("type" to "file", "receiptId" to it.receiptId) }
                            val promptArgs = obj("sessionId" to id, "requestId" to pending.requestId, "mode" to pending.mode, "content" to parts).toMutableMap()
                            if (pending.editMessageSeq != null) promptArgs["editMessageSeq"] = JsonPrimitive(pending.editMessageSeq)
                            val receipt = connection.host("session.prompt", JsonObject(promptArgs)).objectValue()
                            val accepted = receipt["accepted"].flag() || (receipt.string("id").isNotBlank() && receipt.string("type") == "user/message")
                            check(accepted) { "未能确认消息发送，请同步后重试" }
                            if (unconfirmedPrompts[owner] === pending) unconfirmedPrompts.remove(owner)
                        }
                        if (epoch == generation && chat.sessionId == id) {
                            if (chat.draft == submitted) saveDraft(id, "", immediate = true)
                            imageDrafts.remove(draftKey(id))
                            fileDrafts.remove(draftKey(id))
                            update {
                                copy(
                                    attachments = emptyList(),
                                    fileAttachments = emptyList(),
                                    editingMessageSeq = null,
                                    editingOriginalText = "",
                                    nextPromptSuggestion = "",
                                    running = if (isSlash) running else true,
                                )
                            }
                            loadHistory(connection, epoch, id)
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
                        val chosen = chat.modelOptions.find { it.provider == request.provider && it.id == request.model }
                        require(chosen != null && chosen.configured) { "该模型尚未在电脑端配置" }
                        val value = obj("sessionId" to id, "provider" to request.provider, "model" to request.model, "saveAsDefault" to false).toMutableMap()
                        if (request.reasoningEffort.isNotEmpty()) value["reasoningEffort"] = JsonPrimitive(request.reasoningEffort)
                        connection.host("session.selectModel", JsonObject(value))
                        if (epoch == generation && chat.sessionId == id) update { copy(model = request.model, modelCurrentProvider = request.provider,
                            modelCurrentId = request.model, modelCurrentEffort = request.reasoningEffort) }
                    }
                    "permission" -> {
                        require(effectivePermissions().any { it.id == request.id })
                        val presetResult = runCatching {
                            connection.host("permissionPresets.set", obj("sessionId" to id, "preset" to request.id))
                        }
                        if (presetResult.isFailure) {
                            val err = presetResult.exceptionOrNull()
                            val msg = err?.message.orEmpty()
                            val unsupported = msg.contains("不允许") || msg.contains("404") ||
                                msg.contains("not found", ignoreCase = true) || msg.contains("no live session", ignoreCase = true)
                            if (unsupported && PERMISSIONS.any { it.id == request.id }) {
                                command(connection, id, "/permission ${request.id}")
                            } else {
                                throw err ?: IllegalStateException("切换权限失败")
                            }
                        }
                    }
                    "plan" -> command(connection, id, "/plan")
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
    internal fun removeFileAttachment(index: Int) {
        update { copy(fileAttachments = fileAttachments.filterIndexed { i, _ -> i != index }) }
    }
    internal fun uploadFileAttachment(server: String, session: String, name: String, bytes: ByteArray) {
        if (selectedServer != server || session != chat.sessionId || chat.readOnly.isNotBlank() || chat.offline) return
        val connection = client ?: return
        val epoch = generation
        val revision = sessionRevision
        val cleanName = name.ifBlank { "attachment" }
        val localKey = "pending-${UUID.randomUUID()}"
        val placeholder = NativeFileAttachment(receiptId = localKey, name = cleanName, sizeBytes = bytes.size.toLong(), uploading = true)
        update { copy(fileAttachments = fileAttachments + placeholder) }
        viewModelScope.launch {
            try {
                val encoded = withContext(Dispatchers.Default) { Base64.getEncoder().encodeToString(bytes) }
                val res = connection.host(
                    "fileUploads.upload",
                    obj("args" to obj("agentId" to session, "request" to obj("data" to encoded, "name" to cleanName))),
                ).objectValue()
                val receiptId = res.string("receiptId")
                require(receiptId.isNotBlank()) { "电脑端未返回文件上传凭据" }
                if (epoch == generation && selectedServer == server && chat.sessionId == session && sessionRevision == revision) {
                    update {
                        copy(
                            fileAttachments = fileAttachments.map { item ->
                                if (item.receiptId == localKey) item.copy(receiptId = receiptId, uploading = false, error = "") else item
                            },
                        )
                    }
                    report("已添加文件 $cleanName")
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (epoch == generation && selectedServer == server && chat.sessionId == session) {
                    update { copy(fileAttachments = fileAttachments.filterNot { it.receiptId == localKey }) }
                    report(formatRpcError(failure, "上传文件 $cleanName 失败"))
                }
            }
        }
    }
    internal fun answerUserQuestion(answers: List<JsonObject>, cancelled: Boolean = false) {
        val q = chat.question ?: return
        val id = chat.sessionId
        if (id.isBlank() || chat.offline || chat.busy || q.sessionId != id) return
        update { copy(busy = true, banner = "") }
        action { connection, epoch ->
            try {
                if (q.continued) {
                    require(!cancelled && q.callId.isNotBlank()) { "当前问题已转入后台等待，请选择回答后提交" }
                    connection.host(
                        "userQuestions.answer",
                        obj("args" to obj("agentId" to id, "callId" to q.callId, "answer" to obj("answers" to answers))),
                    )
                } else {
                    require(q.rpcId.isNotBlank()) { "问答通道尚未就绪，请刷新后重试" }
                    val replyValue = if (cancelled) obj("cancelled" to true) else obj("answers" to answers)
                    connection.host("respond", obj("rpcId" to q.rpcId, "value" to replyValue))
                }
                if (epoch == generation && chat.sessionId == id) {
                    liveQuestions.remove(id to q.requestId)
                    resolvedQuestions.add(id to q.requestId)
                    update { copy(question = pendingQuestion(id, null)) }
                    loadHistory(connection, epoch, id)
                }
            } finally {
                if (epoch == generation) update { copy(busy = false) }
            }
        }
    }
    internal fun startEditUserMessage(seq: Long, text: String) {
        if (chat.running || chat.offline || chat.readOnly.isNotBlank() || chat.sessionId.isBlank()) return
        val prev = chat.draft
        saveDraft(chat.sessionId, text, immediate = true)
        update { copy(editingMessageSeq = seq, editingOriginalText = prev, nextPromptSuggestion = "") }
    }
    internal fun cancelEditUserMessage() {
        val original = chat.editingOriginalText
        val sid = chat.sessionId
        if (sid.isNotBlank()) saveDraft(sid, original, immediate = true)
        update { copy(editingMessageSeq = null, editingOriginalText = "") }
    }
    private fun resetHostSettingsState() {
        hostSettingsNamespaces = emptyList()
        hostSettingsWritable = true
        hostSettingsLoading = false
        hostSettingsBusy = false
        hostSettingsError = ""
        hostSettingsNotice = ""
        hostCredentials = emptyMap()
    }
    private fun onDesktopConfigChanged() {
        val sid = chat.sessionId
        if (!foreground || chat.offline || !catalogReady) return
        refreshModelCatalogAsync(sid)
        if (hostSettingsNamespaces.isNotEmpty() || panel == "settings") {
            action { connection, epoch -> fetchHostSettings(connection, epoch) }
        }
    }
    private fun parseHostSettingNamespace(raw: JsonObject): HostSettingNamespace? {
        val ns = raw.string("ns")
        if (ns.isBlank()) return null
        return HostSettingNamespace(
            ns = ns,
            revision = raw["revision"].number()?.toLong() ?: 0L,
            value = raw["value"].objectValue(),
            base = raw["base"].objectValue(),
            user = raw["user"].objectValue(),
            schema = raw["schema"].objectValue(),
            secrets = raw.objects("secrets"),
        )
    }
    private fun hostLlmProvidersKey(ns: HostSettingNamespace?): String {
        if (ns == null) return "providers"
        val hasProviders = "providers" in ns.value || "providers" in ns.user || "providers" in ns.base
        val hasProfiles = "profiles" in ns.value || "profiles" in ns.user || "profiles" in ns.base
        return if (!hasProviders && hasProfiles) "profiles" else "providers"
    }
    private fun collectHostCredentialRefs(namespaces: List<HostSettingNamespace>): List<String> {
        val refs = linkedSetOf<String>()
        namespaces.forEach { ns ->
            ns.secrets.forEach { secret ->
                val ref = secret.string("ref").trim()
                if (CREDENTIAL_REF_REGEX.matches(ref)) refs += ref
            }
            if (ns.ns == "llm-pi-ai") {
                val dictKey = hostLlmProvidersKey(ns)
                listOf(ns.value[dictKey].objectValue(), ns.user[dictKey].objectValue(), ns.base[dictKey].objectValue()).forEach { map ->
                    map.entries.forEach { (route, entry) ->
                        val ref = entry.objectValue().string("apiKeyEnv").trim()
                        if (CREDENTIAL_REF_REGEX.matches(ref)) refs += ref
                        val derived = "${route.uppercase().replace(Regex("[^A-Z0-9]+"), "_")}_API_KEY"
                        if (route.isNotBlank() && CREDENTIAL_REF_REGEX.matches(derived)) refs += derived
                    }
                }
            }
        }
        chat.modelCatalogFailures.forEach { failure ->
            if (failure.id.isNotBlank()) {
                val derived = "${failure.id.uppercase().replace(Regex("[^A-Z0-9]+"), "_")}_API_KEY"
                if (CREDENTIAL_REF_REGEX.matches(derived)) refs += derived
            }
        }
        return refs.take(64)
    }
    private suspend fun fetchHostSettings(connection: MobileSessionTransport, epoch: Long) {
        val described = connection.host("settings.describe", obj("args" to obj())).objectValue()
        if (epoch != generation) return
        val writable = (described["writable"] as? JsonPrimitive)?.booleanOrNull ?: true
        val namespaces = described.objects("namespaces").mapNotNull(::parseHostSettingNamespace)
        val refs = collectHostCredentialRefs(namespaces)
        val credMap = if (refs.isEmpty()) {
            emptyMap()
        } else {
            runCatching {
                connection.host("credentials.describe", obj("args" to obj("refs" to refs))).objectValue()
            }.onFailure { failure ->
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
            }.getOrNull()?.entries?.associate { (ref, rawState) ->
                val entry = rawState.objectValue()
                val credWritable = (entry["writable"] as? JsonPrimitive)?.booleanOrNull ?: true
                ref to HostCredentialState(
                    ref = ref,
                    configured = entry["configured"].flag(),
                    source = entry.string("source"),
                    writable = credWritable,
                )
            } ?: emptyMap()
        }
        if (epoch != generation) return
        hostSettingsWritable = writable
        hostSettingsNamespaces = namespaces
        hostCredentials = credMap
        hostSettingsError = ""
    }
    internal fun loadHostSettings(force: Boolean = false) {
        if (chat.offline || !catalogReady || client == null) return
        if (!force && hostSettingsNamespaces.isNotEmpty()) return
        if (hostSettingsLoading) return
        hostSettingsLoading = true
        hostSettingsError = ""
        action { connection, epoch ->
            try {
                fetchHostSettings(connection, epoch)
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (epoch == generation) hostSettingsError = formatRpcError(failure, "无法读取电脑端设置")
            } finally {
                if (epoch == generation) hostSettingsLoading = false
            }
        }
    }
    internal fun clearHostSettingsFeedback() {
        hostSettingsError = ""
        hostSettingsNotice = ""
    }
    private fun mutateHostSetting(
        ns: String,
        ops: List<JsonObject>,
        notice: String,
        refreshModels: Boolean = false,
    ) {
        if (hostSettingsBusy || chat.offline || !catalogReady || client == null) return
        val target = hostSettingsNamespaces.find { it.ns == ns }
        if (target == null) {
            hostSettingsError = "设置项尚未加载，请先刷新"
            return
        }
        hostSettingsBusy = true
        hostSettingsError = ""
        hostSettingsNotice = ""
        action { connection, epoch ->
            try {
                val updated = connection.host(
                    "settings.mutate",
                    obj(
                        "args" to obj(
                            "ns" to ns,
                            "expectedRevision" to target.revision,
                            "ops" to ops,
                        ),
                    ),
                ).objectValue()
                if (epoch != generation) return@action
                val parsed = parseHostSettingNamespace(updated)
                if (parsed != null) {
                    hostSettingsNamespaces = hostSettingsNamespaces.map { if (it.ns == parsed.ns) parsed else it }
                } else {
                    fetchHostSettings(connection, epoch)
                }
                if (epoch != generation) return@action
                hostSettingsNotice = notice
                if (refreshModels) {
                    val sid = chat.sessionId
                    if (sid.isNotBlank() && currentSession()?.origin != "subagent") fetchModelCatalog(connection, epoch, sid)
                }
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (epoch == generation) hostSettingsError = formatRpcError(failure, "保存电脑端设置失败")
            } finally {
                if (epoch == generation) hostSettingsBusy = false
            }
        }
    }
    internal fun saveHostDefaultPermission(preset: String) {
        require(PERMISSIONS.any { it.id == preset })
        mutateHostSetting(
            ns = "permission",
            ops = listOf(obj("op" to "set", "path" to listOf("defaultPreset"), "value" to preset)),
            notice = "已更新电脑端默认权限",
        )
    }
    internal fun saveHostCustomInstructions(text: String) {
        val trimmed = text.trim().take(1500)
        val op = if (trimmed.isEmpty()) {
            obj("op" to "unset", "path" to listOf("customInstructions"))
        } else {
            obj("op" to "set", "path" to listOf("customInstructions"), "value" to trimmed)
        }
        mutateHostSetting(
            ns = "ui-conversation",
            ops = listOf(op),
            notice = if (trimmed.isEmpty()) "已清空自定义指令" else "已保存自定义指令",
        )
    }
    internal fun saveHostNextPrompt(enabled: Boolean) {
        mutateHostSetting(
            ns = "ui-conversation",
            ops = listOf(obj("op" to "set", "path" to listOf("nextPrompt"), "value" to enabled)),
            notice = "已更新智能后续提示设置",
        )
    }
    internal fun saveHostVisualReplies(enabled: Boolean) {
        mutateHostSetting(
            ns = "visual-replies",
            ops = listOf(obj("op" to "set", "path" to listOf("enabled"), "value" to enabled)),
            notice = "已更新图文卡片设置",
        )
    }
    internal fun saveHostDefaultModel(provider: String, model: String, reasoningEffort: String = "") {
        val p = provider.trim()
        val m = model.trim()
        val e = reasoningEffort.trim()
        val ops = if (p.isBlank() || m.isBlank()) {
            listOf(
                obj("op" to "unset", "path" to listOf("provider")),
                obj("op" to "unset", "path" to listOf("model")),
                obj("op" to "unset", "path" to listOf("reasoningEffort")),
            )
        } else {
            buildList {
                add(obj("op" to "set", "path" to listOf("provider"), "value" to p))
                add(obj("op" to "set", "path" to listOf("model"), "value" to m))
                if (e.isNotBlank()) add(obj("op" to "set", "path" to listOf("reasoningEffort"), "value" to e))
                else add(obj("op" to "unset", "path" to listOf("reasoningEffort")))
            }
        }
        mutateHostSetting(
            ns = "agent-default-model",
            ops = ops,
            notice = if (p.isBlank() || m.isBlank()) "已恢复默认模型设置" else "已更新电脑端默认模型",
            refreshModels = true,
        )
    }
    internal fun saveHostDefaultAgentPreset(presetId: String) {
        val clean = presetId.trim()
        val op = if (clean.isEmpty()) {
            obj("op" to "unset", "path" to listOf("selectedDefault"))
        } else {
            obj("op" to "set", "path" to listOf("selectedDefault"), "value" to clean)
        }
        mutateHostSetting(
            ns = "agent-preset-registry",
            ops = listOf(op),
            notice = if (clean.isEmpty()) "已取消默认智能体预设" else "已设为电脑端默认预设",
        )
    }
    internal fun saveHostProviderProfile(
        routeId: String,
        api: String,
        baseUrl: String,
        displayName: String,
        apiKey: String,
        models: List<JsonObject>,
        clearApiKey: Boolean = false,
        onSaved: () -> Unit = {},
    ) {
        if (hostSettingsBusy || chat.offline || !catalogReady || client == null) return
        val cleanRoute = routeId.trim()
        val nsObj = hostSettingsNamespaces.find { it.ns == "llm-pi-ai" }
        if (nsObj == null) {
            hostSettingsError = "尚未加载模型供应商设置，请先刷新"
            return
        }
        val dictKey = hostLlmProvidersKey(nsObj)
        val existingValue = nsObj.value[dictKey].objectValue()[cleanRoute].objectValue()
        val existingUser = nsObj.user[dictKey].objectValue()[cleanRoute].objectValue()
        val isNewRoute = existingValue.isEmpty() && existingUser.isEmpty()
        if (cleanRoute.isBlank()) {
            hostSettingsError = "请输入供应商路由名称"
            return
        }
        if (isNewRoute && !PROVIDER_ROUTE_REGEX.matches(cleanRoute)) {
            hostSettingsError = "路由标识须以小写字母开头，仅含小写字母、数字和连字符 -"
            return
        }
        val cleanApi = api.trim()
        val cleanBaseUrl = baseUrl.trim()
        if (isNewRoute && cleanBaseUrl.isBlank()) {
            hostSettingsError = "请输入接口地址 baseURL"
            return
        }
        if (cleanBaseUrl.isNotBlank() && !cleanBaseUrl.startsWith("http://") && !cleanBaseUrl.startsWith("https://")) {
            hostSettingsError = "接口地址必须以 http:// 或 https:// 开头"
            return
        }
        val keyRef = existingUser.string("apiKeyEnv")
            .ifBlank { existingValue.string("apiKeyEnv") }
            .ifBlank { "${cleanRoute.uppercase().replace(Regex("[^A-Z0-9]+"), "_")}_API_KEY" }
        val cleanKey = apiKey.trim()
        val merged = existingUser.toMutableMap()
        val cleanDisplayName = displayName.trim()
        if (cleanDisplayName.isNotBlank()) merged["displayName"] = JsonPrimitive(cleanDisplayName)
        else merged.remove("displayName")
        if (cleanApi.isNotBlank()) merged["api"] = JsonPrimitive(cleanApi)
        if (cleanBaseUrl.isNotBlank()) merged["baseURL"] = JsonPrimitive(cleanBaseUrl)
        if (models.isNotEmpty()) merged["models"] = JsonArray(models)
        val existingCredConfigured = hostCredentials[keyRef]?.configured == true
        if (clearApiKey) {
            if (existingValue.string("apiKeyEnv").isBlank()) merged.remove("apiKeyEnv")
        } else if (cleanKey.isNotBlank() || existingUser.string("apiKeyEnv").isNotBlank() || existingValue.string("apiKeyEnv").isNotBlank() || existingCredConfigured) {
            merged["apiKeyEnv"] = JsonPrimitive(keyRef)
        }
        if (merged.isEmpty()) {
            hostSettingsError = "请至少填写接口协议、模型或 API Key"
            return
        }
        hostSettingsBusy = true
        hostSettingsError = ""
        hostSettingsNotice = ""
        action { connection, epoch ->
            try {
                connection.host(
                    "settings.mutate",
                    obj(
                        "args" to obj(
                            "ns" to "llm-pi-ai",
                            "expectedRevision" to nsObj.revision,
                            "ops" to listOf(
                                obj(
                                    "op" to "set",
                                    "path" to listOf(dictKey, cleanRoute),
                                    "value" to JsonObject(merged),
                                ),
                            ),
                        ),
                    ),
                )
                if (clearApiKey) {
                    connection.host("credentials.unset", obj("args" to obj("ref" to keyRef)))
                } else if (cleanKey.isNotBlank()) {
                    connection.host("credentials.set", obj("args" to obj("ref" to keyRef, "value" to cleanKey)))
                }
                fetchHostSettings(connection, epoch)
                if (epoch != generation) return@action
                hostSettingsNotice = "已保存模型供应商 $cleanRoute"
                val sid = chat.sessionId
                if (sid.isNotBlank() && currentSession()?.origin != "subagent") fetchModelCatalog(connection, epoch, sid)
                onSaved()
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (epoch == generation) hostSettingsError = formatRpcError(failure, "保存模型供应商失败")
            } finally {
                if (epoch == generation) hostSettingsBusy = false
            }
        }
    }
    internal fun deleteHostProviderProfile(routeId: String, onDeleted: () -> Unit = {}) {
        if (hostSettingsBusy || chat.offline || !catalogReady || client == null) return
        val cleanRoute = routeId.trim()
        val nsObj = hostSettingsNamespaces.find { it.ns == "llm-pi-ai" } ?: return
        val dictKey = hostLlmProvidersKey(nsObj)
        hostSettingsBusy = true
        hostSettingsError = ""
        hostSettingsNotice = ""
        action { connection, epoch ->
            try {
                connection.host(
                    "settings.mutate",
                    obj(
                        "args" to obj(
                            "ns" to "llm-pi-ai",
                            "expectedRevision" to nsObj.revision,
                            "ops" to listOf(obj("op" to "unset", "path" to listOf(dictKey, cleanRoute))),
                        ),
                    ),
                )
                fetchHostSettings(connection, epoch)
                if (epoch != generation) return@action
                hostSettingsNotice = "已移除自定义供应商配置 $cleanRoute"
                val sid = chat.sessionId
                if (sid.isNotBlank() && currentSession()?.origin != "subagent") fetchModelCatalog(connection, epoch, sid)
                onDeleted()
            } catch (failure: Throwable) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                if (epoch == generation) hostSettingsError = formatRpcError(failure, "删除供应商配置失败")
            } finally {
                if (epoch == generation) hostSettingsBusy = false
            }
        }
    }
    internal fun ensureAgentPresetsLoaded(force: Boolean = false) {
        val targetServer = selectedServer
        val connection = client ?: return
        if (!foreground || targetServer.isBlank() || (!force && presetsLoadedServer == targetServer) || chat.offline || !catalogReady) return
        val epoch = generation
        viewModelScope.launch {
            val listed = runCatching {
                connection.host("agentPreset.list", obj()).objectValue()
            }.onFailure { failure ->
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
            }.getOrNull() ?: return@launch
            if (epoch != generation || selectedServer != targetServer) return@launch
            val parsed = listed.objects("presets").mapNotNull { item ->
                if (item["broken"].flag()) return@mapNotNull null
                val id = item.string("id").ifBlank { item.string("agentPreset") }
                if (id.isBlank()) return@mapNotNull null
                val name = item.string("name").ifBlank { item.string("title") }.ifBlank { id }
                NativeAgentPreset(id = id, name = name, description = item.string("description"))
            }
            agentPresets = parsed
            presetsLoadedServer = targetServer
        }
    }
    internal fun openNewSessionPanel() {
        panel = "new"
        ensureAgentPresetsLoaded()
    }
    internal fun createSession(workspaceId: String? = null, agentPreset: String = selectedAgentPresetId) = panelAction { connection, epoch ->
        if (agentPreset.isBlank()) {
            val targetWsId = workspaceId ?: currentSession()?.workspaceId.orEmpty()
            val reusableCandidate = catalogBlankSessions.firstOrNull {
                !it.archived && it.origin != "subagent" && (workspaceId == null || it.workspaceId == workspaceId) &&
                    (workspaceId != null || targetWsId.isBlank() || it.workspaceId == targetWsId)
            } ?: catalogBlankSessions.firstOrNull {
                !it.archived && it.origin != "subagent" && workspaceId == null
            }
            if (reusableCandidate != null) {
                val reuse = runCatching {
                    connection.host("session.blankReuse", obj("sessionId" to reusableCandidate.id)).objectValue()
                }.getOrNull()
                if (reuse?.get("reusable")?.flag() == true) {
                    if (epoch != generation) return@panelAction
                    refreshCatalog(connection, epoch, keepSessionId = reusableCandidate.id)
                    if (epoch != generation) return@panelAction
                    panel = ""
                    openSession(reusableCandidate.id)
                    return@panelAction
                }
            }
        }
        val payload = mutableMapOf<String, JsonElement>()
        if (workspaceId != null) payload["workspaceId"] = JsonPrimitive(workspaceId)
        if (agentPreset.isNotBlank()) payload["agentPreset"] = JsonPrimitive(agentPreset)
        val result = connection.host("session.create", JsonObject(payload)).objectValue()
        if (epoch != generation) return@panelAction
        val id = result.string("sessionId"); require(id.isNotBlank()) { "新会话未返回 id" }
        refreshCatalog(connection, epoch, keepSessionId = id)
        if (epoch != generation) return@panelAction
        panel = ""; openSession(id)
    }
    internal fun pinSession(row: NativeSession, pin: Boolean) = panelAction { connection, epoch ->
        require(!row.archived) { "已归档会话不能置顶" }
        connection.host(
            if (pin) "workspace.pinSession" else "workspace.unpinSession",
            obj("sessionId" to row.id),
        )
        if (epoch == generation) {
            refreshCatalog(connection, epoch)
            report(if (pin) "已置顶会话" else "已取消置顶")
        }
    }
    internal fun openSubagentsPanel(parentId: String = chat.sessionId) {
        val resolvedParent = parentId.ifBlank { chat.sessionId }
        if (resolvedParent.isBlank()) return
        panel = "subagents"
        subagentList = allSessions.filter { it.origin == "subagent" && it.parentSessionId == resolvedParent }
        if (chat.offline || !catalogReady) return
        val connection = client ?: return
        val epoch = generation
        val revision = panelRevision
        viewModelScope.launch {
            runCatching {
                refreshCatalog(connection, epoch)
            }.onFailure { failure ->
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
            }
            if (epoch != generation || panel != "subagents" || panelRevision != revision) return@launch
            subagentList = allSessions.filter { it.origin == "subagent" && it.parentSessionId == resolvedParent }
        }
    }
    internal fun returnToParentSession() {
        val parentId = chat.parentSessionId.ifBlank { currentSession()?.parentSessionId.orEmpty() }
        if (parentId.isNotBlank()) openSession(parentId)
    }
    internal fun insertTextIntoDraft(snippet: String) {
        val clean = snippet.trim()
        if (clean.isBlank() || chat.sessionId.isBlank() || chat.readOnly.isNotBlank()) return
        val current = chat.draft
        val next = when {
            current.isBlank() -> clean
            current.endsWith(" ") || current.endsWith("\n") -> "$current$clean"
            else -> "$current $clean"
        }
        saveDraft(chat.sessionId, next, immediate = true)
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
        if (epoch == generation) {
            panelData = data
            newDirectoryName = ""
        }
    }
    internal fun registerDirectory(agentPreset: String = selectedAgentPresetId) = panelAction { connection, epoch ->
        val existing = workspaces.find { it.path == panelData.string("path") }
        val created = if (existing == null) connection.host("workspace.create", obj("path" to panelData.string("path"))).objectValue() else obj()
        val id = existing?.id ?: created["workspace"].objectValue().string("workspaceId")
        require(id.isNotBlank()) { "工作区创建失败" }
        val createPayload = mutableMapOf<String, JsonElement>("workspaceId" to JsonPrimitive(id))
        if (agentPreset.isNotBlank()) createPayload["agentPreset"] = JsonPrimitive(agentPreset)
        val session = connection.host("session.create", JsonObject(createPayload)).objectValue().string("sessionId")
        require(session.isNotBlank()) { "新会话未返回 id" }
        if (epoch != generation) return@panelAction
        refreshCatalog(connection, epoch, keepSessionId = session)
        if (epoch == generation) {
            newDirectoryName = ""
            panel = ""
            openSession(session)
        }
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
        val siblings = allSessions.filter { it.workspaceId == row.workspaceId && !it.archived && it.origin != "subagent" }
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
    internal fun moveWorkspace(workspace: NativeWorkspace, direction: Int) = panelAction { connection, epoch ->
        val siblings = workspaces.filter { it.sidebarVisible }
        val index = siblings.indexOfFirst { it.id == workspace.id }
        if (index < 0 || index + direction !in siblings.indices) return@panelAction
        val beforeId = when {
            direction < 0 -> siblings[index - 1].id
            index + 2 < siblings.size -> siblings[index + 2].id
            else -> null
        }
        val payload = if (beforeId != null) {
            obj("workspaceId" to workspace.id, "beforeWorkspaceId" to beforeId)
        } else {
            obj("workspaceId" to workspace.id)
        }
        connection.host("workspace.insertBefore", payload)
        if (epoch == generation) {
            refreshCatalog(connection, epoch)
            report("已更新工作区顺序")
        }
    }
    internal fun archiveSessions(sessionIds: List<String>) = panelAction { connection, epoch ->
        val ids = sessionIds.distinct().filter { it.isNotBlank() }
        if (ids.isEmpty()) return@panelAction
        var count = 0
        for (id in ids) {
            connection.host("workspace.archiveSession", obj("sessionId" to id))
            count++
        }
        if (epoch == generation) {
            refreshCatalog(connection, epoch)
            if (chat.sessionId in ids) {
                val next = allSessions.firstOrNull { !it.archived && it.origin != "subagent" && it.id !in ids }
                if (next != null) openSession(next.id)
            }
            report("已归档 $count 条会话")
        }
    }
    internal fun loadMentionFiles(query: String = "", force: Boolean = false) {
        val sid = chat.sessionId
        if (sid.isBlank() || chat.offline || chat.loading) return
        if (!force && query.isBlank() && mentionFilesSessionId == sid && mentionFiles.isNotEmpty() && mentionSessionsSessionId == sid) return
        val connection = client ?: return
        val epoch = generation
        viewModelScope.launch {
            val fileEntries = runCatching {
                val res = connection.host(
                    "fileReferences.list",
                    obj("args" to obj("agentId" to sid, "query" to query)),
                )
                val items = when (res) {
                    is JsonArray -> res.mapNotNull { it as? JsonObject }
                    is JsonObject -> res.objects("items").ifEmpty { res.objects("candidates") }
                    else -> emptyList()
                }
                items.mapNotNull { entry ->
                    val path = entry.string("path").ifBlank { entry.string("name") }
                    if (path.isBlank()) null
                    else if (entry.string("kind") == "directory" || entry.string("type") == "directory") {
                        if (path.endsWith("/")) path else "$path/"
                    } else path
                }
            }.recoverCatching {
                val res = connection.host(
                    "workspaceFiles.list",
                    obj("args" to obj("workspaceFileScopeId" to sid, "path" to ".")),
                ).objectValue()
                res.objects("entries").mapNotNull { entry ->
                    val name = entry.string("name")
                    if (name.isBlank()) null
                    else if (entry.string("type") == "directory") "$name/" else name
                }
            }.getOrDefault(emptyList())
            val sessionCandidates = runCatching {
                val res = connection.host(
                    "sessionReferenceResolver.candidates",
                    obj("args" to obj("agentId" to sid, "query" to query)),
                )
                val items = when (res) {
                    is JsonArray -> res.mapNotNull { it as? JsonObject }
                    is JsonObject -> res.objects("items").ifEmpty { res.objects("candidates") }
                    else -> emptyList()
                }
                items.mapNotNull { entry ->
                    val targetId = entry.string("sessionId")
                    if (targetId.isBlank()) null else NativeMentionSession(
                        sessionId = targetId,
                        label = entry.string("label").ifBlank { targetId },
                        displayTitle = entry.string("displayTitle"),
                        cwd = entry.string("cwd"),
                        sameWorkspace = entry["sameWorkspace"].flag(),
                        mention = entry.string("mention"),
                    )
                }
            }.getOrNull()
            if (epoch == generation && chat.sessionId == sid) {
                mentionFilesSessionId = sid
                mentionFiles = fileEntries
                if (sessionCandidates != null) {
                    mentionSessionsSessionId = sid
                    mentionSessions = sessionCandidates
                }
            }
        }
    }
    internal fun findSessions(query: String) = panelAction { connection, epoch ->
        val revision = panelRevision
        val opened = sessionRevision
        val owner = chat.sessionId
        val data = connection.host("session.search", obj("query" to query)).objectValue()
        if (epoch == generation && chat.sessionId == owner && sessionRevision == opened && panelRevision == revision) panelData = data
    }
    private suspend fun fetchAndPublishGitPanel(
        connection: MobileSessionTransport,
        epoch: Long,
        owner: String,
        cwd: String,
        openedSessionRev: Long,
        expectedPanelRev: Long?,
    ): Boolean {
        fun ownsRequest() =
            epoch == generation &&
                chat.sessionId == owner &&
                sessionRevision == openedSessionRev &&
                currentSession()?.cwd == cwd &&
                (expectedPanelRev == null || panelRevision == expectedPanelRev)
        val status = connection.git("git-status", cwd).objectValue()
        if (!ownsRequest()) return false
        require(status["isRepo"]?.let { it is JsonPrimitive && it.booleanOrNull != null } == true) { "Git 状态不可用，请确认电脑端的工作区权限" }
        val branches = if (status["isRepo"].flag()) connection.git("git-branch-list", cwd) else obj()
        if (!ownsRequest()) return false
        val entries = if (status["isRepo"].flag()) connection.git("git-status-entries", cwd) else obj()
        if (!ownsRequest()) return false
        val branch = status.string("refName").ifBlank { status.string("branch") }
        val wtFilesCount = status["workingTree"].objectValue().objects("files").size
        val entryCount = (entries as? JsonArray)?.size ?: entries.objectValue().let { entryObj ->
            entryObj.objects("items").size.takeIf { it > 0 } ?: entryObj.objects("entries").size
        }
        val legacyStatusCount = (status["stagedCount"].number()?.toInt() ?: 0) +
            (status["unstagedCount"].number()?.toInt() ?: 0) +
            (status["untrackedCount"].number()?.toInt() ?: 0)
        val changeCount = when {
            entryCount > 0 -> entryCount
            wtFilesCount > 0 -> wtFilesCount
            else -> legacyStatusCount
        }
        sessionGitCache[owner] = branch to changeCount
        update { copy(gitBranchSummary = branch, gitChangeCount = changeCount) }
        panelData = obj("status" to status, "branches" to branches, "entries" to entries)
        return true
    }
    internal fun openGit() = panelAction { connection, epoch ->
        val owner = chat.sessionId
        val revision = panelRevision
        val opened = sessionRevision
        val cwd = currentSession()?.cwd?.takeIf { it.isNotBlank() } ?: error("当前会话没有工作目录")
        if (fetchAndPublishGitPanel(connection, epoch, owner, cwd, opened, revision)) {
            cancelGitReview(); gitRemaining = emptyList(); gitCompleted = emptyList()
            panel = "git"
        }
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
        val opened = sessionRevision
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
        if (epoch == generation && chat.sessionId == owner && currentSession()?.cwd == cwd) {
            sessionGitCache.remove(owner)
            panel = "git"
            val refreshed = runCatching {
                fetchAndPublishGitPanel(connection, epoch, owner, cwd, opened, null)
            }.onFailure { failure ->
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
            }.getOrDefault(false)
            if (!refreshed && epoch == generation && chat.sessionId == owner && currentSession()?.cwd == cwd) {
                update { copy(gitBranchSummary = "", gitChangeCount = 0) }
            }
            report("Git 操作完成")
        }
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
        try {
            val result = connection.git("git-generate-change-request-draft", cwd, obj()).objectValue()
            if (epoch == generation && ownsGitReview() && revision == gitReviewRevision) gitDraftCandidate = result
        } catch (failure: Throwable) {
            if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
            val raw = failure.message.orEmpty()
            val unsupported = raw.contains("Unsupported", ignoreCase = true) ||
                raw.contains("unknown", ignoreCase = true) ||
                raw.contains("not allowed", ignoreCase = true) ||
                raw.contains("git-generate-change-request-draft", ignoreCase = true)
            val msg = if (unsupported) {
                "当前电脑端版本不支持仅生成 PR 草稿（请升级电脑端），已取消以免误建真实 PR"
            } else {
                formatRpcError(failure, "生成 PR 草稿失败")
            }
            if (epoch == generation && ownsGitReview() && revision == gitReviewRevision) {
                panelError = msg
                report(msg)
            }
        }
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
                    val message = formatRpcError(failure, "电脑没有响应")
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
        val data = runCatching { storageJson.parseToJsonElement(raw).objectValue() }.getOrElse { obj() }
        val legacy = runCatching { storageJson.parseToJsonElement(data.string("computers").ifBlank { "{}" }).objectValue() }.getOrElse { obj() }
        val imported = legacy.mapNotNull { (id, entry) ->
            runCatching {
                val record = entry.objectValue()
                SavedComputer(
                    id,
                    record.string("deviceId"),
                    record.string("deviceSecret"),
                    record.string("daemonPublicKeyB64"),
                    record.string("relayEndpoint"),
                    record["useTls"].flag(),
                    record.string("computerName").ifBlank { "我的电脑" },
                    record["savedAt"].number() ?: 0,
                ).migrateRetiredRelay()
            }.getOrNull()
        }.filter { it.deviceId.isNotBlank() && it.deviceSecret.isNotBlank() && it.relayEndpoint.isNotBlank() && it.daemonPublicKeyB64.isNotBlank() }
        for (record in imported) {
            if (readComputers().none { it.serverId == record.serverId }) persist(record)
        }
        val migrated = mutableMapOf<String, JsonElement>()
        for ((server, value) in data["drafts"].objectValue()) {
            runCatching {
                val drafts = storageJson.parseToJsonElement(value.text()).objectValue()
                for ((session, text) in drafts) migrated["$server/$session"] = text
            }
        }
        synchronized(store) {
            draftData = JsonObject(migrated + draftData)
            store.draftsJson = draftData.toString()
            store.nativeMigrationDone = true
        }
        legacyMigrationRequired = false
        computers = readComputers()
        if (route == Route.Connect && computers.isNotEmpty()) reopenComputer(automatic = true)
    }
    override fun onCleared() {
        if (draftSaveJob?.isActive == true) flushDrafts()
        networkProbeJob?.cancel()
        retireDesktopLogin()
        desktop.reset()
        client?.close()
        super.onCleared()
    }
    companion object {
        private const val KEY_ROUTE = "dsh_route"
        private const val KEY_PANEL = "dsh_panel"
        private const val KEY_SETTINGS_SECTION = "dsh_settings_section"
        private const val KEY_SESSION_ID = "dsh_session_id"
        private const val KEY_FOCUSED_INPUT = "dsh_focused_input"
        private const val KEY_SELECTED_SERVER = "dsh_selected_server"
        private const val KEY_PASTE_EXPANDED = "dsh_paste_expanded"
        private const val MAX_HISTORY_ENTRIES = 600
        private const val TRIMMED_HISTORY_ENTRIES = 150
        private const val MAX_HISTORY_IMAGES = 32
        private const val MAX_IMAGE_DRAFTS = 16
        private const val MAX_UNCONFIRMED_PROMPTS = 16
        private const val NETWORK_PROBE_TIMEOUT_MS = 2_500L
        private const val AUTO_CONNECT_COMPUTER_TIMEOUT_MS = 12_000L
        private val RETAINED_TASK_PANELS = setOf("work", "new", "settings", "sessions", "browse", "desktop")
        private val TERMINAL_OR_INTERACTIVE_SESSION_EVENTS = setOf(
            "turn/end", "turn/completed", "turn/error", "turn/interrupt",
            "approval/asked", "approval/decided", "approval/requested", "approval/resolved",
            "question/asked", "question/decided", "question/requested", "question/resolved",
        )
        private val PROVIDER_ROUTE_REGEX = Regex("^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
        private val CREDENTIAL_REF_REGEX = Regex("^[A-Za-z_][A-Za-z0-9_]*$")
        internal val PERMISSIONS = listOf(
            NativePermissionOption("read-only", "仅可查看", "仅读取文件与信息，不修改工作区或执行写入命令"),
            NativePermissionOption("workspace-write", "工作区内修改", "允许在当前工作区读写文件，系统外操作需审批"),
            NativePermissionOption("danger-full-access", "完全权限", "跳过审批直接执行文件修改与命令，请谨慎使用"),
        )
        private val PERMISSIONS_BY_ID = (PERMISSIONS + NativePermissionOption(
            "auto",
            "自动审核",
            "自动识别低风险命令与目录操作并放行",
        )).associateBy { it.id }
    }
}
