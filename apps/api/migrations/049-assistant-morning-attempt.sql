-- Reserve one personal-model attempt before making the external request.
ALTER TABLE assistant_greetings ADD COLUMN last_morning_attempt_at TEXT;
