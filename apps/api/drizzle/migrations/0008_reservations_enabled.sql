-- 2026-12-01: "Reserve from home" on/off (`reservationsEnabled` in the queue
-- settings JSON). Existing queues: on when the fee is at least ₹1 (100 paise;
-- a missing fee means the default ₹20), off otherwise: before the switch, a
-- fee below ₹1 meant nobody could reserve. settings_version is not bumped:
-- the QueueDO applies the same rule to its own copy (storage schema v4).
UPDATE `queues`
SET `settings_json` = json_set(
  `settings_json`,
  '$.reservationsEnabled',
  CASE
    WHEN COALESCE(json_extract(`settings_json`, '$.reservationFeePaise'), 2000) >= 100
      THEN json('true')
    ELSE json('false')
  END
)
WHERE json_extract(`settings_json`, '$.reservationsEnabled') IS NULL;
