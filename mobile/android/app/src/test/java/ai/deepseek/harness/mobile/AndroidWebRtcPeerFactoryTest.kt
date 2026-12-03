package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.webrtc.SerializedPeerLifecycle
import kotlinx.coroutines.CancellationException
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class AndroidWebRtcPeerFactoryTest {
    @Test
    fun serializedLifecycleCancelsPendingAndDisposesOnceOnClose() {
        val executor = Executors.newSingleThreadExecutor()
        val lifecycle = SerializedPeerLifecycle(executor)
        val pending = lifecycle.newPending<String>()
        assertFalse(pending.isCancelled)

        val disposed = AtomicBoolean(false)
        val latch = CountDownLatch(1)
        val asyncRan = lifecycle.executeAsync {
            latch.countDown()
        }
        assertTrue(asyncRan)
        assertTrue(latch.await(2, TimeUnit.SECONDS))

        val syncValue = lifecycle.submitSync({ "closed" }) { "alive" }
        assertEquals("alive", syncValue)

        lifecycle.close { disposed.set(true) }
        lifecycle.close { error("must dispose at most once") }

        assertTrue(lifecycle.closed.get())
        assertTrue(pending.isCancelled)
        assertFalse(lifecycle.executeAsync {})
        assertEquals("closed", lifecycle.submitSync({ "closed" }) { "never" })
        assertTrue(executor.awaitTermination(2, TimeUnit.SECONDS))
        assertTrue(disposed.get())

        val latePending = lifecycle.newPending<String>()
        assertTrue(latePending.isCancelled)
        assertThrows(IllegalStateException::class.java) {
            lifecycle.submitSyncOrThrow { "fail" }
        }
    }
}
