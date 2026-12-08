ALTER TABLE exercises
ADD COLUMN allow_weight_increment boolean NOT NULL DEFAULT false;

ALTER TABLE workouts
DROP COLUMN allow_weight_increment;
