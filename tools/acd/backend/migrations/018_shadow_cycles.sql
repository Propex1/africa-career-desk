-- Preserve the original daily batches as the legacy cycle. New cycles use a pinned capture digest.
ALTER TABLE acd.daily_shadow_runs ADD COLUMN cycle_id text NOT NULL DEFAULT 'legacy'
  CHECK (cycle_id = 'legacy' OR cycle_id ~ '^[a-f0-9]{64}$'), ADD COLUMN resume_input jsonb;
ALTER TABLE acd.daily_shadow_items ADD COLUMN cycle_id text NOT NULL DEFAULT 'legacy';
ALTER TABLE acd.daily_shadow_morning_checks ADD COLUMN cycle_id text NOT NULL DEFAULT 'legacy';

DO $scope$
BEGIN
  IF to_regclass('acd.preview_editorial_evaluation_scope') IS NOT NULL THEN
    ALTER TABLE acd.preview_editorial_evaluation_scope ADD COLUMN cycle_id text NOT NULL DEFAULT 'legacy';
    ALTER TABLE acd.preview_editorial_evaluation_scope
      DROP CONSTRAINT preview_editorial_evaluation_scope_observation_day_case_id_fkey;
  END IF;
END $scope$;

ALTER TABLE acd.daily_shadow_morning_checks DROP CONSTRAINT daily_shadow_morning_checks_day_case_id_fkey;
ALTER TABLE acd.daily_shadow_items DROP CONSTRAINT daily_shadow_items_day_fkey;
ALTER TABLE acd.daily_shadow_runs DROP CONSTRAINT daily_shadow_runs_pkey,
  ADD PRIMARY KEY (day, cycle_id), ADD UNIQUE (day, input_hash);
ALTER TABLE acd.daily_shadow_items DROP CONSTRAINT daily_shadow_items_pkey,
  ADD PRIMARY KEY (day, cycle_id, case_id),
  ADD FOREIGN KEY (day, cycle_id) REFERENCES acd.daily_shadow_runs(day, cycle_id);
ALTER TABLE acd.daily_shadow_morning_checks DROP CONSTRAINT daily_shadow_morning_checks_pkey,
  ADD PRIMARY KEY (day, cycle_id, case_id, check_key),
  ADD FOREIGN KEY (day, cycle_id, case_id) REFERENCES acd.daily_shadow_items(day, cycle_id, case_id);

DO $scope$
BEGIN
  IF to_regclass('acd.preview_editorial_evaluation_scope') IS NOT NULL THEN
    ALTER TABLE acd.preview_editorial_evaluation_scope
      ADD FOREIGN KEY (observation_day, cycle_id, case_id) REFERENCES acd.daily_shadow_items(day, cycle_id, case_id);
  END IF;
END $scope$;

CREATE INDEX daily_shadow_run_order ON acd.daily_shadow_runs (day DESC, created_at DESC, cycle_id);
CREATE INDEX daily_shadow_morning_cycle_order ON acd.daily_shadow_morning_checks
  (day, cycle_id, case_id, checked_at DESC, (outcome <> 'verified') DESC, check_key DESC);

DO $preview$
DECLARE
  body text;
  updated text;
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator' THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='acd_preview_shadow_worker') THEN
    GRANT UPDATE (resume_input) ON acd.daily_shadow_runs TO acd_preview_shadow_worker;
  END IF;

  -- These preview functions are installed separately from the base schema.
  IF to_regprocedure('acd.preview_editorial_operations(text)') IS NOT NULL THEN
    body := pg_get_functiondef('acd.preview_editorial_operations(text)'::regprocedure);
    updated := replace(body, 'SELECT day,state,source_checks FROM acd.daily_shadow_runs ORDER BY day DESC LIMIT 1',
      'SELECT day,cycle_id,state,source_checks FROM acd.daily_shadow_runs ORDER BY day DESC,created_at DESC,cycle_id DESC LIMIT 1');
    updated := replace(updated, 'WHERE i.day = (SELECT day FROM latest) OR i.day=''2026-12-13''',
      'WHERE (i.day,i.cycle_id) = (SELECT day,cycle_id FROM latest) OR (i.day=''2026-12-13'' AND i.cycle_id=''legacy'')');
    updated := replace(updated, 'SELECT s.id, i.day AS observation_day,',
      'SELECT s.id, i.day AS observation_day,i.cycle_id,');
    updated := replace(updated, 'WHERE day=i.day AND case_id=i.case_id ORDER BY checked_at',
      'WHERE day=i.day AND cycle_id=i.cycle_id AND case_id=i.case_id ORDER BY checked_at');
    updated := replace(updated, 'FROM cases WHERE observation_day=(SELECT day FROM latest) GROUP BY outcome',
      'FROM cases WHERE (observation_day,cycle_id)=(SELECT day,cycle_id FROM latest) GROUP BY outcome');
    IF strpos(updated, 'WHERE (i.day,i.cycle_id) = (SELECT day,cycle_id FROM latest)') = 0
      OR strpos(updated, 'SELECT s.id, i.day AS observation_day,i.cycle_id,') = 0 THEN
      RAISE EXCEPTION 'Review the preview dashboard function before migrating shadow cycles';
    END IF;
    EXECUTE updated;
  END IF;

  IF to_regprocedure('acd.preview_editorial_evaluation_request(text,text,text,text,uuid,jsonb)') IS NOT NULL THEN
    body := pg_get_functiondef('acd.preview_editorial_evaluation_request(text,text,text,text,uuid,jsonb)'::regprocedure);
    updated := replace(body, 'run.day=allowed.observation_day AND run.input_hash=allowed.input_hash',
      'run.day=allowed.observation_day AND run.cycle_id=allowed.cycle_id AND run.input_hash=allowed.input_hash');
    updated := replace(updated, 'item.day=run.day AND item.case_id=allowed.case_id',
      'item.day=run.day AND item.cycle_id=run.cycle_id AND item.case_id=allowed.case_id');
    IF strpos(updated, 'run.cycle_id=allowed.cycle_id') = 0 OR strpos(updated, 'item.cycle_id=run.cycle_id') = 0 THEN
      RAISE EXCEPTION 'Review the preview inference admission function before migrating shadow cycles';
    END IF;
    EXECUTE updated;
  END IF;
END $preview$;
