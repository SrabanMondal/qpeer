package expo.modules.qpeerbeacon

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Receives the beacon's AlarmManager alarm (window switch or the one-minute
 * re-check, `BeaconService.scheduleAlarm`) and runs the service's tick, which
 * switches the id and schedules the next alarm.
 *
 * Why an alarm: some phones (Oppo ColorOS, seen 2026-12-18) take the
 * service's partial wake lock away with the screen off, so the Handler timer
 * stops and the id stops changing. An `*_WAKEUP` alarm wakes the CPU itself,
 * and Android holds a wake lock for us while `onReceive` runs, so the switch
 * does not depend on our own wake lock.
 *
 * Declared in the manifest (exported="false") by the config plugin, not
 * registered at run time: a manifest receiver also reaches a process the
 * system has frozen or cached. `onReceive` runs on the main thread, like the
 * service's Handler, so `tick` needs no locking.
 */
class BeaconAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(
    context: Context,
    intent: Intent,
  ) {
    if (intent.action != BeaconService.ACTION_ALARM) return
    // The service is gone (stopped, or killed and not yet restarted): nothing
    // to switch. A restart by START_REDELIVER_INTENT schedules its own alarm.
    BeaconService.onAlarm()
  }
}
