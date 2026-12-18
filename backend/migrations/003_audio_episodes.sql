-- 003_audio_episodes.sql
-- Catalogo de pilulas de audio armazenadas na EC2 (/var/lib/estudos-irma/audios) e espelhadas no R2

CREATE TABLE IF NOT EXISTS audio_episodes (
    id               TEXT PRIMARY KEY,
    topic_id         TEXT REFERENCES topics(id) ON DELETE SET NULL,
    discipline       TEXT CHECK (discipline IS NULL OR discipline IN ('LP', 'PS', 'CE')),
    title            TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    voice            TEXT NOT NULL DEFAULT 'Carolina',
    duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
    file_name        TEXT NOT NULL UNIQUE,
    file_size_bytes  BIGINT NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
    order_index      SMALLINT NOT NULL DEFAULT 1,
    active           BOOLEAN NOT NULL DEFAULT true,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audio_episodes_active_order ON audio_episodes(active, order_index);
CREATE INDEX IF NOT EXISTS idx_audio_episodes_topic ON audio_episodes(topic_id) WHERE active = true;
