-- 001_initial_schema.sql
-- Banco: estudos_irma (PostgreSQL 16)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Perfis de estudo (apenas nome/apelido + codigo/ID de acesso, sem dados pessoais)
CREATE TABLE IF NOT EXISTS users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug                TEXT NOT NULL UNIQUE,
    display_name        TEXT NOT NULL,
    access_code_hash    TEXT NOT NULL,
    exam_date           DATE NOT NULL DEFAULT DATE '2027-02-21',
    daily_goal_minutes  SMALLINT NOT NULL DEFAULT 60 CHECK (daily_goal_minutes BETWEEN 10 AND 600),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Sessoes ativas (token opaco armazenado apenas como SHA-256)
CREATE TABLE IF NOT EXISTS sessions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash          TEXT NOT NULL UNIQUE,
    device_label        TEXT NOT NULL DEFAULT '',
    expires_at          TIMESTAMPTZ NOT NULL,
    last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_expires ON sessions(user_id, expires_at);

-- 3. Catalogo dos 49 topicos do Anexo II + ficha de estudo estruturada
CREATE TABLE IF NOT EXISTS topics (
    id                  TEXT PRIMARY KEY,
    discipline          TEXT NOT NULL CHECK (discipline IN ('LP', 'PS', 'CE')),
    order_index         SMALLINT NOT NULL,
    title               TEXT NOT NULL,
    priority            SMALLINT NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
    summary_md          TEXT NOT NULL DEFAULT '',
    key_points_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
    legal_refs_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
    vunesp_traps_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
    quick_tables_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
    content_version     INTEGER NOT NULL DEFAULT 1,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (discipline, order_index)
);

-- 4. Progresso individual por topico + anotacoes da estudante
CREATE TABLE IF NOT EXISTS topic_progress (
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    topic_id            TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    status              TEXT NOT NULL DEFAULT 'nao_iniciado'
                        CHECK (status IN ('nao_iniciado', 'estudando', 'revisado', 'dominado')),
    confidence          SMALLINT CHECK (confidence IS NULL OR confidence BETWEEN 1 AND 5),
    notes               TEXT NOT NULL DEFAULT '',
    study_minutes       INTEGER NOT NULL DEFAULT 0 CHECK (study_minutes >= 0),
    last_studied_at     TIMESTAMPTZ,
    next_review_at      TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, topic_id)
);
CREATE INDEX IF NOT EXISTS idx_topic_progress_review ON topic_progress(user_id, next_review_at);

-- 5. Banco de questoes (vinculadas ao topico do edital)
CREATE TABLE IF NOT EXISTS questions (
    id                  TEXT PRIMARY KEY,
    discipline          TEXT NOT NULL CHECK (discipline IN ('LP', 'PS', 'CE')),
    topic_id            TEXT NOT NULL REFERENCES topics(id) ON DELETE RESTRICT,
    difficulty          SMALLINT NOT NULL DEFAULT 2 CHECK (difficulty BETWEEN 1 AND 3),
    source              TEXT NOT NULL DEFAULT 'autoral',
    context_text        TEXT NOT NULL DEFAULT '',
    stem                TEXT NOT NULL,
    options_json        JSONB NOT NULL,
    correct_index       SMALLINT NOT NULL CHECK (correct_index BETWEEN 0 AND 4),
    explanation         TEXT NOT NULL,
    legal_ref           TEXT NOT NULL DEFAULT '',
    active              BOOLEAN NOT NULL DEFAULT true,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (jsonb_typeof(options_json) = 'array' AND jsonb_array_length(options_json) = 5)
);
CREATE INDEX IF NOT EXISTS idx_questions_disc_topic_active ON questions(discipline, topic_id) WHERE active = true;

-- 6. Tentativas de simulado / treino
CREATE TABLE IF NOT EXISTS quiz_attempts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode                TEXT NOT NULL CHECK (mode IN ('estudo', 'prova', 'erros', 'topico', 'ineditas')),
    discipline_filter   TEXT NOT NULL DEFAULT 'todas' CHECK (discipline_filter IN ('todas', 'LP', 'PS', 'CE')),
    topic_id_filter     TEXT REFERENCES topics(id) ON DELETE SET NULL,
    total_questions     SMALLINT NOT NULL CHECK (total_questions > 0),
    correct_count       SMALLINT NOT NULL DEFAULT 0,
    wrong_count         SMALLINT NOT NULL DEFAULT 0,
    blank_count         SMALLINT NOT NULL DEFAULT 0,
    score_pct           NUMERIC(5,2) NOT NULL DEFAULT 0,
    duration_seconds    INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
    started_at          TIMESTAMPTZ NOT NULL,
    finished_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_finished ON quiz_attempts(user_id, finished_at DESC);

-- 7. Respostas individuais (permite refazer erradas e diagnostico por topico)
CREATE TABLE IF NOT EXISTS quiz_answers (
    id                  BIGSERIAL PRIMARY KEY,
    attempt_id          UUID NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_id         TEXT NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
    selected_index      SMALLINT CHECK (selected_index IS NULL OR selected_index BETWEEN 0 AND 4),
    is_correct          BOOLEAN NOT NULL DEFAULT false,
    time_spent_seconds  SMALLINT CHECK (time_spent_seconds IS NULL OR time_spent_seconds >= 0),
    answered_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (attempt_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_quiz_answers_user_question ON quiz_answers(user_id, question_id, answered_at DESC);
CREATE INDEX IF NOT EXISTS idx_quiz_answers_user_wrong ON quiz_answers(user_id, is_correct) WHERE is_correct = false;

-- 8. Flashcards e revisao espacada (SM-2 simplificado)
CREATE TABLE IF NOT EXISTS flashcards (
    id                  TEXT PRIMARY KEY,
    topic_id            TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    front               TEXT NOT NULL,
    back                TEXT NOT NULL,
    hint                TEXT NOT NULL DEFAULT '',
    order_index         SMALLINT NOT NULL DEFAULT 1,
    active              BOOLEAN NOT NULL DEFAULT true,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_flashcards_topic_active ON flashcards(topic_id) WHERE active = true;

CREATE TABLE IF NOT EXISTS flashcard_reviews (
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    flashcard_id        TEXT NOT NULL REFERENCES flashcards(id) ON DELETE CASCADE,
    ease_factor         NUMERIC(4,2) NOT NULL DEFAULT 2.50,
    interval_days       SMALLINT NOT NULL DEFAULT 0,
    repetitions         SMALLINT NOT NULL DEFAULT 0,
    last_rating         SMALLINT CHECK (last_rating BETWEEN 1 AND 4),
    due_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_reviewed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, flashcard_id)
);
CREATE INDEX IF NOT EXISTS idx_flashcard_reviews_due ON flashcard_reviews(user_id, due_at);

-- 9. Registro diario leve de estudo
CREATE TABLE IF NOT EXISTS study_daily_logs (
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    study_date          DATE NOT NULL,
    minutes_studied     SMALLINT NOT NULL DEFAULT 0 CHECK (minutes_studied >= 0),
    questions_answered  SMALLINT NOT NULL DEFAULT 0 CHECK (questions_answered >= 0),
    flashcards_reviewed SMALLINT NOT NULL DEFAULT 0 CHECK (flashcards_reviewed >= 0),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, study_date)
);

-- Controle simples de versao de migrations
CREATE TABLE IF NOT EXISTS schema_migrations (
    version             TEXT PRIMARY KEY,
    applied_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
