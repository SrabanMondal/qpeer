package expo.modules.qpeerbeacon

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelUuid
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.UUID

/**
 * Foreground service (type connectedDevice) that advertises the ticket's
 * rotating beacon id. It holds the BluetoothLeAdvertiser and switches the id
 * at every window boundary by wall clock, so no JS runs while the app is in
 * the background or swiped away.
 *
 * The switch runs from `tick`, which three things call: a main-thread Handler
 * (on time while the CPU is awake), an AlarmManager alarm (`scheduleAlarm`,
 * `BeaconAlarmReceiver`; wakes the CPU even when the phone took our wake lock
 * away, as Oppo ColorOS does), and system events (screen on, clock set,
 * Bluetooth on). `tick` always advertises the id of the window the wall
 * clock is in, so a late tick switches at once.
 *
 * Advertisement (legacy, 31 bytes max): not connectable, so Android adds no
 * flags field; no device name, no TX power field. One service data field
 * under the 128-bit UUID: length 1 + type 0x21 1 + UUID 16 + id 8 = 26 bytes.
 * With a 3-byte flags field it would be 29, still under 31.
 */
class BeaconService : Service() {
  companion object {
    private const val TAG = "QpeerBeacon"

    const val ACTION_START = "expo.modules.qpeerbeacon.START"
    const val ACTION_STOP = "expo.modules.qpeerbeacon.STOP"
    const val ACTION_STOP_FROM_NOTIFICATION = "expo.modules.qpeerbeacon.STOP_FROM_NOTIFICATION"
    const val ACTION_ALARM = "expo.modules.qpeerbeacon.ALARM"

    const val EXTRA_SERVICE_UUID = "serviceUuid"
    const val EXTRA_PLACE_NAME = "placeName"
    const val EXTRA_TOKEN_ID = "tokenId"
    const val EXTRA_WINDOW_SEC = "windowSec"
    const val EXTRA_EPOCH_SEC = "epochSec"
    const val EXTRA_WINDOWS = "windows"
    const val EXTRA_IDS = "ids"

    const val CHANNEL_ID = "qpeer_beacon"
    const val NOTIFICATION_ID = 0x5150

    /** Re-check at least this often (wall-clock changes, retries). */
    private const val MAX_TICK_MS = 60_000L

    /** A switch later than this past the boundary is logged as late. */
    private const val LATE_LOG_MS = 5_000L

    /**
     * `AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED`
     * (API 31), as a string so older versions need no API check. Sent when
     * the user allows "Alarms & reminders".
     */
    private const val ACTION_EXACT_ALARM_PERMISSION_CHANGED =
      "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED"

    /** Request code of the alarm's PendingIntent (1 is the Stop action). */
    private const val ALARM_REQUEST_CODE = 2

    /** The running service, for `BeaconAlarmReceiver` (same process, main thread). */
    @Volatile
    private var instance: BeaconService? = null

    /** The alarm fired: tick now (no-op when the service is not running). */
    fun onAlarm() {
      instance?.onAlarmFired()
    }

    fun hexToBytes(hex: String): ByteArray? {
      if (hex.length % 2 != 0 || !hex.all { it in "0123456789abcdefABCDEF" }) return null
      return ByteArray(hex.length / 2) { i -> hex.substring(2 * i, 2 * i + 2).toInt(16).toByte() }
    }

    fun bytesToHex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    fun advertiseErrorName(code: Int): String =
      when (code) {
        AdvertiseCallback.ADVERTISE_FAILED_DATA_TOO_LARGE -> "data_too_large"
        AdvertiseCallback.ADVERTISE_FAILED_TOO_MANY_ADVERTISERS -> "too_many_advertisers"
        AdvertiseCallback.ADVERTISE_FAILED_ALREADY_STARTED -> "already_started"
        AdvertiseCallback.ADVERTISE_FAILED_INTERNAL_ERROR -> "internal_error"
        AdvertiseCallback.ADVERTISE_FAILED_FEATURE_UNSUPPORTED -> "feature_unsupported"
        else -> "code_$code"
      }
  }

  private class Schedule(
    val serviceUuid: UUID,
    val placeName: String,
    val tokenId: String,
    val windowMs: Long,
    val epochMs: Long,
    val windows: java.util.TreeMap<Long, ByteArray>,
  ) {
    val untilMs: Long get() = epochMs + (windows.lastKey() + 1) * windowMs
  }

  private val handler = Handler(Looper.getMainLooper())
  private val tickRunnable = Runnable { tick() }
  private var schedule: Schedule? = null
  private var callback: AdvertiseCallback? = null
  private var advertisedWindow: Long? = null
  private var advertisedId: ByteArray? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var receiverRegistered = false

  private val bluetoothReceiver =
    object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
          // The screen came on, the clock was set, or exact alarms were
          // allowed: re-check now. A switch that is late happens at once.
          Intent.ACTION_SCREEN_ON,
          Intent.ACTION_TIME_CHANGED,
          ACTION_EXACT_ALARM_PERMISSION_CHANGED -> {
            tick()
            return
          }
          BluetoothAdapter.ACTION_STATE_CHANGED -> {}
          else -> return
        }
        when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)) {
          BluetoothAdapter.STATE_TURNING_OFF, BluetoothAdapter.STATE_OFF -> {
            // The stack drops every advertiser with the adapter.
            callback = null
            advertisedWindow = null
            advertisedId = null
            BeaconState.update(advertising = false, lastError = "bluetooth_off")
            refreshNotification()
          }
          BluetoothAdapter.STATE_ON -> {
            refreshNotification()
            tick()
          }
        }
      }
    }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        shutdown("stop")
        return START_NOT_STICKY
      }
      ACTION_STOP_FROM_NOTIFICATION -> {
        // Before shutdown: its state event already carries the note.
        BeaconState.setUserStopped(this, schedule?.tokenId ?: BeaconState.tokenId)
        shutdown("notification")
        return START_NOT_STICKY
      }
    }
    // ACTION_START, or a redelivered start after the system restarted us.
    val parsed = intent?.let { parseSchedule(it) }
    // startForegroundService() must be followed by startForeground() even
    // when we are about to stop, or Android kills the app.
    if (!enterForeground(parsed?.placeName ?: "")) {
      return START_NOT_STICKY
    }
    if (parsed == null) {
      BeaconState.update(lastError = "bad_options")
      shutdown("error")
      return START_NOT_STICKY
    }
    schedule = parsed
    acquireWakeLock(parsed.untilMs)
    registerBluetoothReceiver()
    BeaconState.update(
      running = true,
      tokenId = parsed.tokenId,
      untilMs = parsed.untilMs,
      stoppedBy = null,
      lastError = null,
    )
    tick()
    return START_REDELIVER_INTENT
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Swiped away from recents: keep advertising (stopWithTask="false").
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    if (schedule != null || BeaconState.running) cleanUp("destroyed")
    // cleanUp may be skipped above: never leave an alarm for a dead service.
    cancelAlarm()
    if (instance === this) instance = null
    super.onDestroy()
  }

  /** From `BeaconAlarmReceiver`, on the main thread. */
  internal fun onAlarmFired() {
    tick()
  }

  // ---------- schedule ----------

  private fun parseSchedule(intent: Intent): Schedule? {
    val uuid =
      try {
        UUID.fromString(intent.getStringExtra(EXTRA_SERVICE_UUID) ?: return null)
      } catch (_: IllegalArgumentException) {
        return null
      }
    val windowSec = intent.getLongExtra(EXTRA_WINDOW_SEC, 0L)
    if (windowSec <= 0L) return null
    val epochSec = intent.getLongExtra(EXTRA_EPOCH_SEC, 0L)
    val indices = intent.getLongArrayExtra(EXTRA_WINDOWS) ?: return null
    val ids = intent.getStringArrayExtra(EXTRA_IDS) ?: return null
    if (indices.isEmpty() || indices.size != ids.size) return null
    val windows = java.util.TreeMap<Long, ByteArray>()
    for (i in indices.indices) {
      windows[indices[i]] = hexToBytes(ids[i]) ?: return null
    }
    return Schedule(
      serviceUuid = uuid,
      placeName = intent.getStringExtra(EXTRA_PLACE_NAME) ?: "",
      tokenId = intent.getStringExtra(EXTRA_TOKEN_ID) ?: "",
      windowMs = windowSec * 1000L,
      epochMs = epochSec * 1000L,
      windows = windows,
    )
  }

  /**
   * Runs at each window boundary (and at least every minute), from the
   * Handler, the alarm or a system event. Advertises the id of the window
   * the wall clock is in now: when the last switch was missed (late), it
   * switches at once.
   */
  private fun tick() {
    handler.removeCallbacks(tickRunnable)
    val s = schedule ?: return
    val now = System.currentTimeMillis()
    val window = Math.floorDiv(now - s.epochMs, s.windowMs)
    if (window > s.windows.lastKey()) {
      shutdown("schedule_ended")
      return
    }
    val prev = advertisedWindow
    if (prev != null && window > prev) {
      val lateMs = now - (s.epochMs + (prev + 1) * s.windowMs)
      if (lateMs > LATE_LOG_MS) {
        Log.w(TAG, "window switch late by ${lateMs / 1000} s ($prev -> $window)")
      }
    }
    val id = s.windows[window]
    when {
      !BeaconState.isBluetoothOn(this) -> {
        stopAdvertising()
        BeaconState.update(advertising = false, lastError = "bluetooth_off", windowIndex = window, idHex = null)
      }
      !BeaconState.hasAdvertisePermission(this) -> {
        stopAdvertising()
        BeaconState.update(advertising = false, lastError = "no_permission", windowIndex = window, idHex = null)
      }
      id == null -> {
        // Before the first window, or a gap in the list: stay quiet.
        stopAdvertising()
        val err = if (window < s.windows.firstKey()) null else "no_id_for_window"
        BeaconState.update(advertising = false, lastError = err, windowIndex = window, idHex = null)
      }
      callback == null || advertisedWindow != window || !(advertisedId contentEquals id) -> {
        startAdvertising(s, window, id)
      }
    }
    refreshNotification()
    val nextBoundary = s.epochMs + (window + 1) * s.windowMs
    // A few ms past the boundary, so floorDiv lands in the new window.
    val delay = minOf(nextBoundary - now + 20L, MAX_TICK_MS).coerceAtLeast(50L)
    handler.postDelayed(tickRunnable, delay)
    // The same moment as an alarm, which does not need our wake lock. One
    // alarm at a time (it replaces the last one): at most one per minute.
    scheduleAlarm(now + delay)
  }

  // ---------- alarm ----------

  private fun alarmIntent(): PendingIntent {
    val immutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    return PendingIntent.getBroadcast(
      this,
      ALARM_REQUEST_CODE,
      Intent(this, BeaconAlarmReceiver::class.java).setAction(ACTION_ALARM),
      PendingIntent.FLAG_UPDATE_CURRENT or immutable,
    )
  }

  /**
   * An RTC_WAKEUP alarm at `atMs` (wall clock, like the windows) that runs
   * `tick` through `BeaconAlarmReceiver`. Exact and allowed while idle when
   * the app may set exact alarms (always below Android 12; on 12+ only with
   * "Alarms & reminders" allowed, see the README), else inexact but allowed
   * while idle: Android may deliver it late, and the server still accepts
   * an id up to 3 windows old.
   */
  private fun scheduleAlarm(atMs: Long) {
    val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val pi = alarmIntent()
    val exact =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) am.canScheduleExactAlarms() else true
    try {
      if (exact) {
        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
      } else {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
      }
    } catch (_: SecurityException) {
      // Exact alarms were revoked between the check and the call.
      try {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
      } catch (e: Exception) {
        Log.w(TAG, "alarm failed: ${e.javaClass.simpleName}")
      }
    }
  }

  private fun cancelAlarm() {
    val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val pi = alarmIntent()
    am.cancel(pi)
    pi.cancel()
  }

  // ---------- advertising ----------

  private fun adapter(): BluetoothAdapter? =
    (getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

  private fun startAdvertising(
    s: Schedule,
    window: Long,
    id: ByteArray,
  ) {
    stopAdvertising()
    val advertiser =
      try {
        adapter()?.bluetoothLeAdvertiser
      } catch (_: SecurityException) {
        null
      }
    if (advertiser == null) {
      // Null when Bluetooth is off or the chip cannot advertise.
      val on = BeaconState.isBluetoothOn(this)
      BeaconState.update(
        advertising = false,
        lastError = if (on) "advertiser_unavailable" else "bluetooth_off",
        windowIndex = window,
        idHex = null,
      )
      return
    }
    val settings =
      AdvertiseSettings
        .Builder()
        .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
        .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
        .setConnectable(false)
        .setTimeout(0)
        .build()
    val data =
      AdvertiseData
        .Builder()
        .setIncludeDeviceName(false)
        .setIncludeTxPowerLevel(false)
        .addServiceData(ParcelUuid(s.serviceUuid), id)
        .build()
    val hex = bytesToHex(id)
    val cb =
      object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
          if (callback !== this) return
          Log.i(TAG, "advertising window $window")
          BeaconState.update(advertising = true, lastError = null, windowIndex = window, idHex = hex)
          refreshNotification()
        }

        override fun onStartFailure(errorCode: Int) {
          if (callback !== this) return
          callback = null
          advertisedWindow = null
          advertisedId = null
          Log.w(TAG, "advertise failed: $errorCode")
          BeaconState.update(
            advertising = false,
            lastError = "advertise_failed_" + advertiseErrorName(errorCode),
            windowIndex = window,
            idHex = null,
          )
          refreshNotification()
        }
      }
    callback = cb
    advertisedWindow = window
    advertisedId = id
    try {
      advertiser.startAdvertising(settings, data, cb)
    } catch (_: SecurityException) {
      callback = null
      advertisedWindow = null
      advertisedId = null
      BeaconState.update(advertising = false, lastError = "no_permission", windowIndex = window, idHex = null)
    } catch (_: IllegalArgumentException) {
      // Thrown for an advertisement over 31 bytes on some versions.
      callback = null
      advertisedWindow = null
      advertisedId = null
      BeaconState.update(advertising = false, lastError = "advertise_failed_data_too_large", windowIndex = window, idHex = null)
    }
  }

  private fun stopAdvertising() {
    val cb = callback ?: return
    callback = null
    advertisedWindow = null
    advertisedId = null
    try {
      adapter()?.bluetoothLeAdvertiser?.stopAdvertising(cb)
    } catch (_: Exception) {
      // Bluetooth off or permission gone: nothing is advertising anyway.
    }
    BeaconState.update(advertising = false)
  }

  // ---------- foreground, notification ----------

  private fun enterForeground(placeName: String): Boolean {
    ensureChannel()
    val notification = buildNotification(placeName)
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      true
    } catch (e: Exception) {
      // Android 12+: ForegroundServiceStartNotAllowedException (started from
      // the background without an exemption). Android 14+: SecurityException
      // when the connectedDevice prerequisites (BLUETOOTH_ADVERTISE) are missing.
      Log.w(TAG, "startForeground failed: ${e.javaClass.simpleName}")
      val code =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          e is android.app.ForegroundServiceStartNotAllowedException
        ) {
          "fgs_not_allowed"
        } else if (e is SecurityException) {
          "no_permission"
        } else {
          "fgs_failed"
        }
      BeaconState.update(lastError = code)
      cleanUp("error")
      stopSelf()
      false
    }
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    val channel =
      NotificationChannel(CHANNEL_ID, "Bluetooth check-in", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Shown while your phone tells the counter you are here."
        setShowBadge(false)
      }
    nm.createNotificationChannel(channel)
  }

  private fun buildNotification(placeName: String): android.app.Notification {
    val title = if (placeName.isBlank()) "Checking you in" else "Checking you in at $placeName"
    val text =
      if (BeaconState.isBluetoothOn(this)) {
        "Your phone tells the counter you are here."
      } else {
        "Bluetooth is off. Turn it on to check in."
      }
    val immutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    val stopIntent =
      PendingIntent.getService(
        this,
        1,
        Intent(this, BeaconService::class.java).setAction(ACTION_STOP_FROM_NOTIFICATION),
        PendingIntent.FLAG_UPDATE_CURRENT or immutable,
      )
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val contentIntent =
      launch?.let {
        PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or immutable)
      }
    var icon = resources.getIdentifier("notification_icon", "drawable", packageName)
    if (icon == 0) icon = applicationInfo.icon
    return NotificationCompat
      .Builder(this, CHANNEL_ID)
      .setSmallIcon(icon)
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(contentIntent)
      .addAction(0, "Stop", stopIntent)
      .build()
  }

  private fun refreshNotification() {
    val s = schedule ?: return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    try {
      nm.notify(NOTIFICATION_ID, buildNotification(s.placeName))
    } catch (_: SecurityException) {
      // POST_NOTIFICATIONS denied (Android 13+): the service still runs.
    }
  }

  // ---------- lifecycle helpers ----------

  private fun registerBluetoothReceiver() {
    if (receiverRegistered) return
    val filter =
      IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED).apply {
        addAction(Intent.ACTION_SCREEN_ON)
        addAction(Intent.ACTION_TIME_CHANGED)
        addAction(ACTION_EXACT_ALARM_PERMISSION_CHANGED)
      }
    // System broadcasts only: they reach a not-exported receiver.
    ContextCompat.registerReceiver(
      this,
      bluetoothReceiver,
      filter,
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
    receiverRegistered = true
  }

  /**
   * A partial wake lock until the last window ends, so the window switch
   * runs on time with the screen off. Foreground-service apps keep their
   * wake locks in Doze. Some makers still take it away (Oppo ColorOS
   * "FroceReleaseWakeLock"): the alarm (`scheduleAlarm`) covers that.
   */
  private fun acquireWakeLock(untilMs: Long) {
    releaseWakeLock()
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    val timeout = (untilMs - System.currentTimeMillis() + 60_000L).coerceAtLeast(60_000L)
    wakeLock =
      pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "qpeer:beacon").apply {
        setReferenceCounted(false)
        acquire(timeout)
      }
  }

  private fun releaseWakeLock() {
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
  }

  private fun cleanUp(by: String) {
    handler.removeCallbacks(tickRunnable)
    cancelAlarm()
    stopAdvertising()
    if (receiverRegistered) {
      try {
        unregisterReceiver(bluetoothReceiver)
      } catch (_: IllegalArgumentException) {
      }
      receiverRegistered = false
    }
    releaseWakeLock()
    schedule = null
    BeaconState.update(
      advertising = false,
      running = false,
      stoppedBy = by,
      windowIndex = null,
      idHex = null,
      untilMs = null,
      // Keep the error that stopped us; a clean stop clears it.
      lastError = if (by == "error") BeaconState.lastError else null,
    )
  }

  private fun shutdown(by: String) {
    cleanUp(by)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
  }
}
