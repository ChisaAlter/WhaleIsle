package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.remote.CloudGatewayClient
import ai.deepseek.harness.mobile.remote.WebRtcPeerFactory
import ai.deepseek.harness.mobile.store.EncryptedDeviceStore
import ai.deepseek.harness.mobile.webrtc.AndroidWebRtcPeerFactory
import ai.deepseek.harness.mobile.ui.DshRoot
import ai.deepseek.harness.mobile.ui.NativeRemoteScreen
import ai.deepseek.harness.mobile.ui.NativeToastHost
import ai.deepseek.harness.mobile.ui.NativeToastTone
import ai.deepseek.harness.mobile.ui.LocalMobilePreferences
import ai.deepseek.harness.mobile.ui.MobilePreferences
import ai.deepseek.harness.mobile.ui.ScanScreen
import ai.deepseek.harness.mobile.ui.theme.DshTheme
import ai.deepseek.harness.mobile.ui.theme.dsh
import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.lifecycle.AbstractSavedStateViewModelFactory
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.lifecycleScope
import androidx.savedstate.SavedStateRegistryOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

class MainActivity : ComponentActivity() {
    private val store by lazy { EncryptedDeviceStore(applicationContext) }
    private val webRtcFactory by lazy { AndroidWebRtcPeerFactory(applicationContext) }
    private val vm: DshViewModel by viewModels {
        DshVmFactory(this, intent?.extras, store, webRtcFactory, deferInitialStoreLoad = true)
    }
    private val interfacePreferences by lazy { MobilePreferences(applicationContext) }
    private val bootPrefs by lazy { applicationContext.getSharedPreferences("dsh_ui_boot", Context.MODE_PRIVATE) }
    private lateinit var images: NativeImagePicker
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { runOnUiThread { vm.onNetworkAvailable() } }
        override fun onLost(network: Network) { runOnUiThread { vm.onNetworkLost() } }
        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            runOnUiThread { vm.onNetworkChanged() }
        }
    }
    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        vm.route = if (granted) Route.Scan else Route.Permission
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val initialScheme = bootPrefs.getString("scheme", "").orEmpty()
        images = NativeImagePicker(this, vm::attachmentOwner, vm::addImage, vm::report, vm::uploadFileAttachment)
        images.restoreState(savedInstanceState)
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(networkCallback)
        val initialAction = if (savedInstanceState == null) intent?.action else null
        val initialData = if (savedInstanceState == null) intent?.dataString else null
        if (intent?.action == Intent.ACTION_VIEW) intent.data = null
        lifecycleScope.launch {
            val versionName = withContext(Dispatchers.IO) {
                runCatching { packageManager.getPackageInfo(packageName, 0).versionName.orEmpty() }.getOrDefault("")
            }
            vm.desktop.setAppVersion(versionName)
            vm.loadDeferredInit(Dispatchers.IO)
            if (initialAction != null || initialData != null) {
                vm.openPairingLink(initialAction, initialData)
            }
            if (vm.needsLegacyMigration) {
                try { vm.importLegacy(withTimeout(10_000) { readLegacyStorage(this@MainActivity) }) }
                catch (error: Exception) { vm.error = "旧配对数据迁移失败，原数据仍保留：${error.message}" }
            } else vm.start()
        }
        setContent {
            val activeScheme = if (!vm.storeInitialized) initialScheme else vm.scheme
            LaunchedEffect(vm.scheme) {
                if (vm.scheme.isNotBlank() || bootPrefs.contains("scheme")) {
                    bootPrefs.edit().putString("scheme", vm.scheme).apply()
                }
            }
            LaunchedEffect(vm.selectedServer, vm.chat.sessionId) {
                if (vm.chat.sessionId.isNotBlank()) {
                    images.onOwnerAvailable()
                }
            }
            val dark = when (activeScheme) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
            SideEffect {
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    isAppearanceLightStatusBars = !dark
                    isAppearanceLightNavigationBars = !dark
                }
                @Suppress("DEPRECATION")
                window.statusBarColor = android.graphics.Color.TRANSPARENT
                @Suppress("DEPRECATION")
                window.navigationBarColor = android.graphics.Color.TRANSPARENT
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    window.isNavigationBarContrastEnforced = false
                }
            }
            LaunchedEffect(vm.externalUrl) {
                if (vm.externalUrl.isNotBlank()) {
                    try {
                        val safeUrl = CloudGatewayClient.validateSafeExternalHttpUrl(vm.externalUrl)
                        val targetUri = Uri.parse(safeUrl)
                        val customTabsIntent = Intent(Intent.ACTION_VIEW, targetUri).apply {
                            addCategory(Intent.CATEGORY_BROWSABLE)
                            putExtras(Bundle().apply {
                                putBinder("android.support.customtabs.extra.SESSION", null)
                            })
                        }
                        val launchedCustomTabs = runCatching { startActivity(customTabsIntent) }.isSuccess
                        if (!launchedCustomTabs) {
                            startActivity(Intent(Intent.ACTION_VIEW, targetUri))
                        }
                    } catch (_: android.content.ActivityNotFoundException) {
                        vm.report("未找到可打开网页的浏览器应用")
                    } catch (err: Exception) {
                        vm.report(err.message ?: "链接不是可打开的网页")
                    } finally {
                        vm.externalUrl = ""
                    }
                }
            }
            DshTheme(dark, interfacePreferences.paletteFamily) {
                CompositionLocalProvider(LocalMobilePreferences provides interfacePreferences) {
                    val desktopBanner = if (vm.route == Route.Chat && vm.panel == "desktop") {
                        vm.desktop.state.error.ifBlank { vm.desktop.state.notice }
                    } else ""
                    val rawToast = when {
                        desktopBanner.isNotBlank() -> desktopBanner
                        vm.route == Route.Chat -> vm.chat.banner
                        else -> ""
                    }
                    var dismissed by remember(rawToast) { mutableStateOf(false) }
                    val toastMessage = if (dismissed) "" else rawToast
                    val toastTone = when {
                        toastMessage.contains("失败") || toastMessage.contains("无效") || toastMessage.contains("错误") -> NativeToastTone.Error
                        toastMessage.contains("完成") || toastMessage.contains("已") -> NativeToastTone.Success
                        else -> NativeToastTone.Info
                    }
                    val toastActionLabel = when {
                        vm.route == Route.Chat && vm.panel != "desktop" && vm.chat.offline -> "重试"
                        vm.route == Route.Connect && vm.canRetryConnection -> "重试连接"
                        else -> null
                    }
                    Box(Modifier.fillMaxSize().background(dsh().bgBase)) {
                        when (vm.route) {
                            Route.Scan -> ScanScreen(vm::onScanned, { vm.route = Route.Connect }, vm::openPasteEntry)
                            Route.Chat -> NativeRemoteScreen(
                                vm = vm,
                                onTakePhoto = images::takePhoto,
                                onSelectGallery = images::selectGallery,
                                onSelectFile = images::selectFile,
                            )
                            else -> DshRoot(vm, ::requestScan, {
                                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
                            })
                        }
                        NativeToastHost(
                            message = toastMessage,
                            tone = toastTone,
                            actionLabel = toastActionLabel,
                            onAction = {
                                dismissed = true
                                if (vm.route == Route.Connect && vm.canRetryConnection) vm.retryConnection()
                                else vm.onForeground()
                            },
                            onDismiss = {
                                dismissed = true
                                if (desktopBanner.isNotBlank()) vm.desktop.clearFeedback()
                            },
                            modifier = Modifier.align(Alignment.BottomCenter),
                        )
                    }
                }
            }
        }
    }
    override fun onStart() { super.onStart(); vm.onForeground() }
    override fun onStop() {
        vm.flushDraftsSync()
        vm.onBackground()
        super.onStop()
    }
    override fun onDestroy() {
        getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(networkCallback)
        super.onDestroy()
    }
    override fun onSaveInstanceState(outState: Bundle) {
        vm.flushDraftsSync()
        images.saveState(outState)
        super.onSaveInstanceState(outState)
    }
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        vm.onTrimMemory(level)
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent); setIntent(intent)
        vm.openPairingLink(intent.action, intent.dataString)
        if (intent.action == Intent.ACTION_VIEW) intent.data = null
    }
    private fun requestScan() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) vm.route = Route.Scan
        else cameraPermission.launch(Manifest.permission.CAMERA)
    }
}
class DshVmFactory(
    owner: SavedStateRegistryOwner,
    defaultArgs: Bundle?,
    private val store: EncryptedDeviceStore,
    private val webRtcPeerFactory: WebRtcPeerFactory? = null,
    private val deferInitialStoreLoad: Boolean = false,
) : AbstractSavedStateViewModelFactory(owner, defaultArgs) {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(key: String, modelClass: Class<T>, handle: SavedStateHandle): T =
        DshViewModel(
            deviceStore = store,
            webRtcPeerFactory = webRtcPeerFactory,
            savedStateHandle = handle,
            deferInitialStoreLoad = deferInitialStoreLoad,
        ) as T
}
