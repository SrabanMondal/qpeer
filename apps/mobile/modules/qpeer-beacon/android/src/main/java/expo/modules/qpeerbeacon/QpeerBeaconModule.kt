package expo.modules.qpeerbeacon

import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.UUID

class BeaconWindow : Record {
  @Field val windowIndex: Double = -1.0

  @Field val idHex: String = ""
}

class StartOptions : Record {
  @Field val serviceUuid: String = ""

  @Field val ids: List<BeaconWindow> = emptyList()

  @Field val placeName: String = ""

  @Field val tokenId: String = ""

  @Field val windowSec: Double = 300.0

  @Field val epochSec: Double = 0.0
}

class InvalidOptionsException(
  message: String,
) : CodedException("ERR_BEACON_OPTIONS", message, null)

private const val REQUEST_ENABLE_BT = 0x5150
private const val MAX_WINDOWS = 64

class QpeerBeaconModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private var pendingEnable: Promise? = null
  private var receiverRegistered = false

  private val stateListener: () -> Unit = {
    val ctx = appContext.reactContext?.applicationContext
    if (ctx != null) sendEvent("onStateChange", BeaconState.snapshot(ctx))
  }

  /** Bluetooth on/off changes reach JS even when the service is not running. */
  private val bluetoothReceiver =
    object : BroadcastReceiver() {
      override fun onReceive(
        context: Context,
        intent: Intent,
      ) {
        if (intent.action == BluetoothAdapter.ACTION_STATE_CHANGED) {
          val s = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
          if (s == BluetoothAdapter.STATE_ON || s == BluetoothAdapter.STATE_OFF) {
            BeaconState.notifyListeners()
          }
        }
      }
    }

  override fun definition() =
    ModuleDefinition {
      Name("QpeerBeacon")

      Events("onStateChange")

      OnCreate {
        BeaconState.addListener(stateListener)
        val ctx = appContext.reactContext?.applicationContext
        if (ctx != null && !receiverRegistered) {
          ContextCompat.registerReceiver(
            ctx,
            bluetoothReceiver,
            IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED,
          )
          receiverRegistered = true
        }
      }

      OnDestroy {
        BeaconState.removeListener(stateListener)
        val ctx = appContext.reactContext?.applicationContext
        if (ctx != null && receiverRegistered) {
          try {
            ctx.unregisterReceiver(bluetoothReceiver)
          } catch (_: IllegalArgumentException) {
          }
        }
        receiverRegistered = false
        pendingEnable?.resolve(false)
        pendingEnable = null
      }

      /**
       * Starts (or updates) the foreground service. Returns at once; the
       * outcome arrives as `onStateChange` and in `status()`. Throws only
       * for malformed options.
       */
      AsyncFunction("start") { options: StartOptions ->
        val ctx = context
        val intent = buildStartIntent(ctx, options)
        if (!BeaconState.hasAdvertisePermission(ctx)) {
          BeaconState.update(lastError = "no_permission")
          return@AsyncFunction BeaconState.snapshot(ctx)
        }
        try {
          ContextCompat.startForegroundService(ctx, intent)
        } catch (_: Exception) {
          // Android 8–11: IllegalStateException from the background.
          // Android 12+: ForegroundServiceStartNotAllowedException.
          BeaconState.update(lastError = "fgs_not_allowed")
        }
        BeaconState.snapshot(ctx)
      }

      AsyncFunction("stop") {
        val ctx = context
        if (BeaconState.running) {
          // Delivered to the running service; it stops itself.
          try {
            ctx.startService(Intent(ctx, BeaconService::class.java).setAction(BeaconService.ACTION_STOP))
          } catch (_: Exception) {
            ctx.stopService(Intent(ctx, BeaconService::class.java))
          }
        } else {
          ctx.stopService(Intent(ctx, BeaconService::class.java))
        }
        Unit
      }

      Function("clearUserStop") {
        BeaconState.setUserStopped(context, null)
      }

      Function("isAdvertising") {
        BeaconState.advertising
      }

      Function("status") {
        BeaconState.snapshot(appContext.reactContext?.applicationContext)
      }

      Function("isBluetoothOn") {
        BeaconState.isBluetoothOn(context)
      }

      Function("hasAdvertisePermission") {
        BeaconState.hasAdvertisePermission(context)
      }

      Function("isIgnoringBatteryOptimizations") {
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        pm.isIgnoringBatteryOptimizations(context.packageName)
      }

      /** Opens Android's battery optimisation list, else the app's settings. */
      AsyncFunction("openBatteryOptimizationSettings") {
        val ctx = context
        val list = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
          ctx.startActivity(list)
        } catch (_: Exception) {
          ctx.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
          )
        }
        Unit
      }

      /**
       * Shows the system "turn on Bluetooth" dialog. Resolves true when
       * Bluetooth is on afterwards. Android 12+ needs BLUETOOTH_CONNECT.
       */
      AsyncFunction("requestEnableBluetooth") { promise: Promise ->
        val ctx = context
        if (BeaconState.isBluetoothOn(ctx)) {
          promise.resolve(true)
          return@AsyncFunction
        }
        if (!BeaconState.hasConnectPermission(ctx)) {
          promise.reject("ERR_BEACON_PERMISSION", "BLUETOOTH_CONNECT is not granted", null)
          return@AsyncFunction
        }
        val activity = appContext.currentActivity
        if (activity == null) {
          promise.reject("ERR_BEACON_NO_ACTIVITY", "No activity to show the dialog from", null)
          return@AsyncFunction
        }
        pendingEnable?.resolve(false)
        pendingEnable = promise
        try {
          activity.startActivityForResult(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), REQUEST_ENABLE_BT)
        } catch (e: Exception) {
          pendingEnable = null
          promise.reject("ERR_BEACON_ENABLE", e.message ?: "Could not show the Bluetooth dialog", e)
        }
      }.runOnQueue(Queues.MAIN)

      OnActivityResult { _, payload ->
        if (payload.requestCode == REQUEST_ENABLE_BT) {
          val p = pendingEnable
          pendingEnable = null
          p?.resolve(payload.resultCode == Activity.RESULT_OK)
        }
      }
    }

  private fun buildStartIntent(
    ctx: Context,
    o: StartOptions,
  ): Intent {
    try {
      UUID.fromString(o.serviceUuid)
    } catch (_: IllegalArgumentException) {
      throw InvalidOptionsException("serviceUuid is not a UUID")
    }
    if (o.ids.isEmpty()) throw InvalidOptionsException("ids is empty")
    if (o.ids.size > MAX_WINDOWS) throw InvalidOptionsException("at most $MAX_WINDOWS ids")
    if (o.windowSec < 1.0 || o.windowSec != Math.floor(o.windowSec)) {
      throw InvalidOptionsException("windowSec must be a whole number of seconds, at least 1")
    }
    if (o.epochSec != Math.floor(o.epochSec)) throw InvalidOptionsException("epochSec must be whole")
    val indices = LongArray(o.ids.size)
    val hexes = Array(o.ids.size) { "" }
    for ((i, w) in o.ids.withIndex()) {
      if (w.windowIndex < 0 || w.windowIndex != Math.floor(w.windowIndex)) {
        throw InvalidOptionsException("windowIndex must be a whole number >= 0")
      }
      val bytes = BeaconService.hexToBytes(w.idHex)
      if (bytes == null || bytes.size != 8) throw InvalidOptionsException("idHex must be 16 hex characters (8 bytes)")
      indices[i] = w.windowIndex.toLong()
      hexes[i] = w.idHex.lowercase()
    }
    return Intent(ctx, BeaconService::class.java)
      .setAction(BeaconService.ACTION_START)
      .putExtra(BeaconService.EXTRA_SERVICE_UUID, o.serviceUuid)
      .putExtra(BeaconService.EXTRA_PLACE_NAME, o.placeName)
      .putExtra(BeaconService.EXTRA_TOKEN_ID, o.tokenId)
      .putExtra(BeaconService.EXTRA_WINDOW_SEC, o.windowSec.toLong())
      .putExtra(BeaconService.EXTRA_EPOCH_SEC, o.epochSec.toLong())
      .putExtra(BeaconService.EXTRA_WINDOWS, indices)
      .putExtra(BeaconService.EXTRA_IDS, hexes)
  }
}
