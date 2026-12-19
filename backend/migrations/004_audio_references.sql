-- 004_audio_references.sql
-- Rastreabilidade obrigatoria: referencias oficiais, transcricao e metadados de revisao humana

ALTER TABLE audio_episodes
    ADD COLUMN IF NOT EXISTS references_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS transcript      TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS reviewed_by     TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS reviewed_at     TEXT NOT NULL DEFAULT '';
