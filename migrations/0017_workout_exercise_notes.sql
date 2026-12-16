ALTER TABLE workout_block_exercises ADD COLUMN next_note varchar(500);

CREATE INDEX workout_pending_notes_idx
ON workout_block_exercises(user_id, exercise_id)
WHERE next_note IS NOT NULL;
