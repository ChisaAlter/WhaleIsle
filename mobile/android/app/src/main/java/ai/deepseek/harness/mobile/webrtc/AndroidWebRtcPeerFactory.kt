package ai.deepseek.harness.mobile.webrtc

import ai.deepseek.harness.mobile.pair.IceServerConfig
import ai.deepseek.harness.mobile.remote.IceCandidateData
import ai.deepseek.harness.mobile.remote.SessionDescriptionData
import ai.deepseek.harness.mobile.remote.WebRtcConnectionState
import ai.deepseek.harness.mobile.remote.WebRtcDataChannel
import ai.deepseek.harness.mobile.remote.WebRtcDataChannelObserver
import ai.deepseek.harness.mobile.remote.WebRtcPeerConnection
import ai.deepseek.harness.mobile.remote.WebRtcPeerFactory
import ai.deepseek.harness.mobile.remote.WebRtcPeerObserver
import android.content.Context
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.nio.ByteBuffer
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Tracks in-flight suspendable peer operations and serializes native WebRTC operations
 * on a dedicated single-thread executor so close()/dispose() cancels waiters cleanly and
 * never races native JNI calls.
 */
internal class SerializedPeerLifecycle(
    private val executor: ExecutorService,
) {
    val closed = AtomicBoolean(false)
    private val pendingOps = ConcurrentHashMap.newKeySet<CompletableDeferred<*>>()

    fun <T> newPending(): CompletableDeferred<T> {
        val deferred = CompletableDeferred<T>()
        if (closed.get()) {
            deferred.cancel(CancellationException("PeerConnection 已关闭"))
            return deferred
        }
        pendingOps.add(deferred)
        deferred.invokeOnCompletion { pendingOps.remove(deferred) }
        if (closed.get()) {
            deferred.cancel(CancellationException("PeerConnection 已关闭"))
        }
        return deferred
    }

    fun executeAsync(block: () -> Unit): Boolean {
        if (closed.get()) return false
        return try {
            executor.execute {
                if (!closed.get()) block()
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun <T> submitSync(defaultOnClosed: () -> T, block: () -> T): T {
        if (closed.get()) return defaultOnClosed()
        return try {
            val future = executor.submit(Callable {
                if (closed.get()) defaultOnClosed() else block()
            })
            future.get()
        } catch (_: Throwable) {
            defaultOnClosed()
        }
    }

    fun <T> submitSyncOrThrow(block: () -> T): T {
        check(!closed.get()) { "PeerConnection 已关闭" }
        return executor.submit(Callable {
            check(!closed.get()) { "PeerConnection 已关闭" }
            block()
        }).get()
    }

    fun close(disposeAction: () -> Unit) {
        if (!closed.compareAndSet(false, true)) return
        val error = CancellationException("PeerConnection 已关闭")
        pendingOps.forEach { it.cancel(error) }
        pendingOps.clear()
        runCatching {
            executor.execute {
                try {
                    disposeAction()
                } finally {
                    executor.shutdown()
                }
            }
        }.onFailure {
            executor.shutdownNow()
        }
    }
}

/**
 * Android native libwebrtc (io.getstream:stream-webrtc-android) implementation of WebRtcPeerFactory.
 * All native PeerConnection & DataChannel calls are serialized on a per-peer single-thread executor
 * to prevent JNI race conditions and deadlocks when closing from signaling/network callbacks.
 */
class AndroidWebRtcPeerFactory(context: Context) : WebRtcPeerFactory {
    private val appContext = context.applicationContext

    private fun getOrCreateFactory(): PeerConnectionFactory {
        synchronized(FACTORY_LOCK) {
            sharedFactory?.let { return it }
            if (!initialized) {
                PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions
                        .builder(appContext)
                        .setEnableInternalTracer(false)
                        .createInitializationOptions(),
                )
                initialized = true
            }
            return PeerConnectionFactory.builder()
                .createPeerConnectionFactory()
                .also { sharedFactory = it }
        }
    }

    override fun createPeerConnection(
        iceServers: List<IceServerConfig>,
        observer: WebRtcPeerObserver,
    ): WebRtcPeerConnection {
        val factory = getOrCreateFactory()
        val rtcServers = iceServers.mapNotNull { config ->
            if (config.urls.isEmpty()) return@mapNotNull null
            val builder = PeerConnection.IceServer.builder(config.urls)
            if (!config.username.isNullOrEmpty()) builder.setUsername(config.username)
            if (!config.credential.isNullOrEmpty()) builder.setPassword(config.credential)
            builder.createIceServer()
        }
        val rtcConfig = PeerConnection.RTCConfiguration(rtcServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_ONCE
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
            rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
        }

        val executor = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "dsh-android-rtc").apply { isDaemon = true }
        }
        val lifecycle = SerializedPeerLifecycle(executor)

        val pcObserver = object : PeerConnection.Observer {
            override fun onIceCandidate(candidate: IceCandidate?) {
                if (lifecycle.closed.get()) return
                val mapped = candidate?.let {
                    IceCandidateData(
                        candidate = it.sdp,
                        sdpMid = it.sdpMid,
                        sdpMLineIndex = it.sdpMLineIndex,
                    )
                }
                observer.onIceCandidate(mapped)
            }

            override fun onConnectionChange(newState: PeerConnection.PeerConnectionState?) {
                if (lifecycle.closed.get()) return
                val mapped = when (newState) {
                    PeerConnection.PeerConnectionState.NEW -> WebRtcConnectionState.NEW
                    PeerConnection.PeerConnectionState.CONNECTING -> WebRtcConnectionState.CONNECTING
                    PeerConnection.PeerConnectionState.CONNECTED -> WebRtcConnectionState.CONNECTED
                    PeerConnection.PeerConnectionState.DISCONNECTED -> WebRtcConnectionState.DISCONNECTED
                    PeerConnection.PeerConnectionState.FAILED -> WebRtcConnectionState.FAILED
                    PeerConnection.PeerConnectionState.CLOSED -> WebRtcConnectionState.CLOSED
                    null -> return
                }
                observer.onConnectionStateChange(mapped)
            }

            override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState?) {
                if (lifecycle.closed.get()) return
                when (newState) {
                    PeerConnection.IceConnectionState.DISCONNECTED ->
                        observer.onConnectionStateChange(WebRtcConnectionState.DISCONNECTED)
                    PeerConnection.IceConnectionState.FAILED ->
                        observer.onConnectionStateChange(WebRtcConnectionState.FAILED)
                    PeerConnection.IceConnectionState.CLOSED ->
                        observer.onConnectionStateChange(WebRtcConnectionState.CLOSED)
                    else -> Unit
                }
            }

            override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) {
                if (lifecycle.closed.get()) return
                if (newState == PeerConnection.IceGatheringState.COMPLETE) {
                    observer.onIceCandidate(null)
                }
            }

            override fun onSignalingChange(newState: PeerConnection.SignalingState?) {}
            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(dataChannel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, mediaStreams: Array<out MediaStream>?) {}
        }

        val pc = try {
            lifecycle.submitSyncOrThrow {
                factory.createPeerConnection(rtcConfig, pcObserver)
                    ?: error("无法创建 Android WebRTC PeerConnection")
            }
        } catch (error: Throwable) {
            executor.shutdownNow()
            throw error
        }

        return AndroidWebRtcPeerConnection(pc, lifecycle, executor)
    }

    private class AndroidWebRtcPeerConnection(
        private val pc: PeerConnection,
        private val lifecycle: SerializedPeerLifecycle,
        private val executor: ExecutorService,
    ) : WebRtcPeerConnection {
        private val channels = CopyOnWriteArrayList<AndroidWebRtcDataChannel>()

        override fun createDataChannel(label: String, ordered: Boolean): WebRtcDataChannel {
            return lifecycle.submitSyncOrThrow {
                val init = DataChannel.Init().apply {
                    this.ordered = ordered
                }
                val nativeChannel = pc.createDataChannel(label, init)
                    ?: error("无法创建 WebRTC DataChannel: $label")
                AndroidWebRtcDataChannel(label, nativeChannel, lifecycle, executor).also {
                    channels.add(it)
                }
            }
        }

        override suspend fun createOffer(): SessionDescriptionData {
            val result = lifecycle.newPending<SessionDescriptionData>()
            if (result.isCancelled) return result.await()
            val submitted = lifecycle.executeAsync {
                pc.createOffer(
                    object : SdpObserver {
                        override fun onCreateSuccess(sdp: SessionDescription?) {
                            if (sdp == null) {
                                result.completeExceptionally(IllegalStateException("createOffer 返回空 SDP"))
                            } else {
                                result.complete(
                                    SessionDescriptionData(
                                        type = sdp.type.canonicalForm(),
                                        sdp = sdp.description,
                                    ),
                                )
                            }
                        }

                        override fun onCreateFailure(error: String?) {
                            result.completeExceptionally(IllegalStateException(error ?: "createOffer 失败"))
                        }

                        override fun onSetSuccess() {}
                        override fun onSetFailure(error: String?) {}
                    },
                    MediaConstraints(),
                )
            }
            if (!submitted) {
                result.cancel(CancellationException("PeerConnection 已关闭"))
            }
            return result.await()
        }

        override suspend fun setLocalDescription(sdp: SessionDescriptionData) {
            val result = lifecycle.newPending<Unit>()
            if (result.isCancelled) return result.await()
            val submitted = lifecycle.executeAsync {
                val nativeSdp = SessionDescription(SessionDescription.Type.fromCanonicalForm(sdp.type), sdp.sdp)
                pc.setLocalDescription(
                    object : SdpObserver {
                        override fun onSetSuccess() {
                            result.complete(Unit)
                        }

                        override fun onSetFailure(error: String?) {
                            result.completeExceptionally(IllegalStateException(error ?: "setLocalDescription 失败"))
                        }

                        override fun onCreateSuccess(p0: SessionDescription?) {}
                        override fun onCreateFailure(p0: String?) {}
                    },
                    nativeSdp,
                )
            }
            if (!submitted) {
                result.cancel(CancellationException("PeerConnection 已关闭"))
            }
            result.await()
        }

        override suspend fun setRemoteDescription(sdp: SessionDescriptionData) {
            val result = lifecycle.newPending<Unit>()
            if (result.isCancelled) return result.await()
            val submitted = lifecycle.executeAsync {
                val nativeSdp = SessionDescription(SessionDescription.Type.fromCanonicalForm(sdp.type), sdp.sdp)
                pc.setRemoteDescription(
                    object : SdpObserver {
                        override fun onSetSuccess() {
                            result.complete(Unit)
                        }

                        override fun onSetFailure(error: String?) {
                            result.completeExceptionally(IllegalStateException(error ?: "setRemoteDescription 失败"))
                        }

                        override fun onCreateSuccess(p0: SessionDescription?) {}
                        override fun onCreateFailure(p0: String?) {}
                    },
                    nativeSdp,
                )
            }
            if (!submitted) {
                result.cancel(CancellationException("PeerConnection 已关闭"))
            }
            result.await()
        }

        override fun addIceCandidate(candidate: IceCandidateData) {
            lifecycle.executeAsync {
                val ice = IceCandidate(
                    candidate.sdpMid ?: "",
                    candidate.sdpMLineIndex ?: 0,
                    candidate.candidate,
                )
                runCatching { pc.addIceCandidate(ice) }
            }
        }

        override fun close() {
            val snapshot = ArrayList(channels)
            channels.clear()
            lifecycle.close {
                for (channel in snapshot) {
                    channel.disposeOnExecutor()
                }
                runCatching { pc.close() }
                runCatching { pc.dispose() }
            }
        }
    }

    private class AndroidWebRtcDataChannel(
        override val label: String,
        private val dc: DataChannel,
        private val lifecycle: SerializedPeerLifecycle,
        private val executor: ExecutorService,
    ) : WebRtcDataChannel {
        private val disposed = AtomicBoolean(false)
        @Volatile
        private var activeObserver: WebRtcDataChannelObserver? = null

        private val nativeObserver = object : DataChannel.Observer {
            override fun onBufferedAmountChange(previousAmount: Long) {}

            override fun onStateChange() {
                if (disposed.get() || lifecycle.closed.get()) return
                when (dc.state()) {
                    DataChannel.State.OPEN -> activeObserver?.onOpen()
                    DataChannel.State.CLOSED -> activeObserver?.onClose()
                    else -> Unit
                }
            }

            override fun onMessage(buffer: DataChannel.Buffer) {
                if (disposed.get() || lifecycle.closed.get()) return
                val data = buffer.data
                val bytes = ByteArray(data.remaining())
                data.get(bytes)
                activeObserver?.onMessage(bytes)
            }
        }

        init {
            // Already called inside executor by createDataChannel().
            dc.registerObserver(nativeObserver)
        }

        override fun setObserver(observer: WebRtcDataChannelObserver?) {
            this.activeObserver = observer
            if (observer == null || disposed.get() || lifecycle.closed.get()) return
            lifecycle.executeAsync {
                if (!disposed.get() && !lifecycle.closed.get() && activeObserver === observer && dc.state() == DataChannel.State.OPEN) {
                    observer.onOpen()
                }
            }
        }

        override fun send(bytes: ByteArray): Boolean {
            if (disposed.get() || lifecycle.closed.get()) return false
            return lifecycle.submitSync(defaultOnClosed = { false }) {
                if (disposed.get()) false
                else dc.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), true))
            }
        }

        override fun bufferedAmount(): Long {
            if (disposed.get() || lifecycle.closed.get()) return 0L
            return lifecycle.submitSync(defaultOnClosed = { 0L }) {
                if (disposed.get()) 0L
                else runCatching { dc.bufferedAmount() }.getOrDefault(0L)
            }
        }

        override fun close() {
            activeObserver = null
            if (!disposed.compareAndSet(false, true)) return
            runCatching {
                if (!executor.isShutdown) {
                    executor.execute {
                        disposeNativeChannel()
                    }
                }
            }
        }

        fun disposeOnExecutor() {
            activeObserver = null
            if (!disposed.compareAndSet(false, true)) return
            disposeNativeChannel()
        }

        private fun disposeNativeChannel() {
            runCatching { dc.unregisterObserver() }
            runCatching { dc.close() }
            runCatching { dc.dispose() }
        }
    }

    companion object {
        private val FACTORY_LOCK = Any()
        private var initialized = false
        private var sharedFactory: PeerConnectionFactory? = null
    }
}
