CREATE TABLE workout_template_shares (
  template_id uuid NOT NULL REFERENCES workout_templates(id) ON DELETE CASCADE,
  friendship_id uuid NOT NULL REFERENCES friendships(id) ON DELETE CASCADE,
  PRIMARY KEY (template_id, friendship_id)
);

CREATE INDEX workout_template_shares_friendship_idx ON workout_template_shares(friendship_id);
