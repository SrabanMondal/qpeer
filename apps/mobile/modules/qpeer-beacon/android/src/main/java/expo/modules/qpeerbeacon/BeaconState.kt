package expo.modules.qpeerbeacon

import android.Manifest
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Process-wide beacon state, shared by the module (JS side) and the
 * foreground service. Both run in the app's one process. Listeners get a
 * snapshot after every change.
 */
object BeaconState {
  @Volatile var advertising = false
    private set
  /** The service is running (it may be waiting for Bluetooth or a window). */
  @Volatile var running = false
    private set
  @Volatile var lastError: String? = null
    private set
  @Volatile var windowIndex: Long? = null
    private set
  @Volatile var idHex: String? = null
    private set
  @Volatile var tokenId: String? = null
    private set
  /** Epoch ms when the last precomputed window ends. */
  @Volatile var untilMs: Long? = null
    private set
  /** Why the service last stopped: stop, notification, schedule_ended, error. */
  @Volatile var stoppedBy: String? = null
    private set

  private val listeners = CopyOnWriteArraySet<() -> Unit>()

  fun addListener(l: () -> Unit) {
    listeners.add(l)
  }

  fun removeListener(l: () -> Unit) {
    listeners.remove(l)
  }

  @Synchronized
  fun update(
    advertising: Boolean = this.advertising,
    running: Boolean = this.running,
    lastError: String? = this.lastError,
    windowIndex: Long? = this.windowIndex,
    idHex: String? = this.idHex,
    tokenId: String? = this.tokenId,
    untilMs: Long? = this.untilMs,
    stoppedBy: String? = this.stoppedBy,
  ) {
    this.advertising = advertising
    this.running = running
    this.lastError = lastError
    this.windowIndex = windowIndex
    this.idHex = idHex
    this.tokenId = tokenId
    this.untilMs = untilMs
    this.stoppedBy = stoppedBy
    notifyListeners()
  }

  fun notifyListeners() {
    for (l in listeners) {
      try {
        l()
      } catch (_: Throwable) {
        // A listener of a destroyed React context; it removes itself later.
      }
    }
  }

  private const val PREFS = "qpeer_beacon"
  private const val KEY_USER_STOPPED = "userStoppedTokenId"

  /**
   * The ticket whose notification Stop was tapped, kept on disk: JS may be
   * dead then, and Android may end the process before the app opens again.
   * JS copies it and clears it (`clearUserStop`).
   */
  fun userStoppedTokenId(context: Context): String? =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_USER_STOPPED, null)

  fun setUserStopped(
    context: Context,
    tokenId: String?,
  ) {
    val edit = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
    if (tokenId.isNullOrEmpty()) edit.remove(KEY_USER_STOPPED) else edit.putString(KEY_USER_STOPPED, tokenId)
    edit.apply()
  }

  /** The snapshot JS sees from `status()` and `onStateChange`. */
  fun snapshot(context: Context?): Map<String, Any?> =
    mapOf(
      "advertising" to advertising,
      "running" to running,
      "bluetoothOn" to (context?.let { isBluetoothOn(it) } ?: false),
      "permissionGranted" to (context?.let { hasAdvertisePermission(it) } ?: false),
      "lastError" to lastError,
      "windowIndex" to windowIndex?.toDouble(),
      "idHex" to idHex,
      "tokenId" to tokenId,
      "untilMs" to untilMs?.toDouble(),
      "stoppedBy" to stoppedBy,
      "userStoppedTokenId" to context?.let { userStoppedTokenId(it) },
    )

  fun isBluetoothOn(context: Context): Boolean {
    val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    return try {
      manager?.adapter?.isEnabled == true
    } catch (_: SecurityException) {
      false
    }
  }

  /**
   * Android 12+ (API 31): the runtime "Nearby devices" permission
   * BLUETOOTH_ADVERTISE. Older: BLUETOOTH + BLUETOOTH_ADMIN are granted at
   * install time.
   */
  fun hasAdvertisePermission(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_ADVERTISE) ==
        PackageManager.PERMISSION_GRANTED
    } else {
      true
    }

  /** Android 12+: needed for the "turn on Bluetooth" system dialog. */
  fun hasConnectPermission(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) ==
        PackageManager.PERMISSION_GRANTED
    } else {
      true
    }
}
