ALTER TABLE users
ADD COLUMN wilks_category varchar(6)
CHECK (wilks_category IN ('MALE', 'FEMALE'));
