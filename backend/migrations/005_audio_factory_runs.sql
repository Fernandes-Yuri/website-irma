-- 005_audio_factory_runs.sql
-- Trilha de auditoria e fila da Fabrica Autonoma de Audios (4 camadas anti-alucinacao)

CREATE TABLE IF NOT EXISTS audio_factory_runs (
    id                 BIGSERIAL PRIMARY KEY,
    episode_id         TEXT NOT NULL,
    topic_id           TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    status             TEXT NOT NULL CHECK (status IN ('running', 'published', 'quarantined', 'failed')),
    builder_model      TEXT NOT NULL DEFAULT '',
    auditor_model      TEXT NOT NULL DEFAULT '',
    builder_attempts   INT NOT NULL DEFAULT 0,
    auditor_rounds     INT NOT NULL DEFAULT 0,
    factual_score      INT NOT NULL DEFAULT 0,
    hallucination_risk TEXT NOT NULL DEFAULT 'UNKNOWN',
    sound_profile      TEXT NOT NULL DEFAULT '',
    polly_chars        INT NOT NULL DEFAULT 0,
    estimated_cost_usd NUMERIC(8,4) NOT NULL DEFAULT 0,
    audit_summary      TEXT NOT NULL DEFAULT '',
    audit_report_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
    error_message      TEXT NOT NULL DEFAULT '',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at        TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_audio_factory_runs_topic ON audio_factory_runs(topic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audio_factory_runs_status ON audio_factory_runs(status, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON audio_factory_runs TO estudos_app;
GRANT USAGE, SELECT ON SEQUENCE audio_factory_runs_id_seq TO estudos_app;
