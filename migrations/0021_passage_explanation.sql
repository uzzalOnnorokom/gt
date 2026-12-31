-- A passage's explanation: why its answers are right (the rule a narration or transformation follows, say), shown
-- with the answers once a sitting ends and in the bank. A gap passage may also explain each blank on its own, kept
-- with the blank's answer in blanks_json as "why": [{"label": "a", "answer": "an", "why": "starts with a vowel sound"}].
ALTER TABLE passage ADD COLUMN explanation TEXT CHECK (explanation IS NULL OR length(trim(explanation)) > 0);
