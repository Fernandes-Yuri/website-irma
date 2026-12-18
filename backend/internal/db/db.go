package db

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Fernandes-Yuri/website-irma/backend/migrations"
)

func Connect(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.MaxConns = 8
	cfg.MinConns = 1
	cfg.MaxConnLifetime = 30 * time.Minute
	cfg.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("create pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping db: %w", err)
	}
	return pool, nil
}

func RunMigrations(ctx context.Context, pool *pgxpool.Pool) error {
	if _, err := pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version    TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
		)
	`); err != nil {
		return fmt.Errorf("ensure schema_migrations: %w", err)
	}

	entries, err := fs.ReadDir(migrations.FS, ".")
	if err != nil {
		return fmt.Errorf("read embedded migrations: %w", err)
	}
	var files []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".sql") {
			files = append(files, e.Name())
		}
	}
	sort.Strings(files)

	for _, name := range files {
		var already bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version = $1)`, name).Scan(&already); err != nil {
			return fmt.Errorf("check migration %s: %w", name, err)
		}
		if already {
			continue
		}
		sqlBytes, err := fs.ReadFile(migrations.FS, name)
		if err != nil {
			return fmt.Errorf("read migration %s: %w", name, err)
		}
		tx, err := pool.Begin(ctx)
		if err != nil {
			return fmt.Errorf("begin migration %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, string(sqlBytes)); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("exec migration %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations (version) VALUES ($1)`, name); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("record migration %s: %w", name, err)
		}
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit migration %s: %w", name, err)
		}
	}
	return nil
}

type seedTopic struct {
	ID          string          `json:"id"`
	Discipline  string          `json:"discipline"`
	OrderIndex  int             `json:"order_index"`
	Title       string          `json:"title"`
	Priority    int             `json:"priority"`
	SummaryMD   string          `json:"summary_md"`
	KeyPoints   json.RawMessage `json:"key_points"`
	LegalRefs   json.RawMessage `json:"legal_refs"`
	VunespTraps json.RawMessage `json:"vunesp_traps"`
	QuickTables json.RawMessage `json:"quick_tables"`
}

type seedQuestion struct {
	ID           string   `json:"id"`
	Discipline   string   `json:"discipline"`
	TopicID      string   `json:"topic_id"`
	Difficulty   int      `json:"difficulty"`
	Source       string   `json:"source"`
	ContextText  string   `json:"context_text"`
	Stem         string   `json:"stem"`
	Options      []string `json:"options"`
	CorrectIndex int      `json:"correct_index"`
	Explanation  string   `json:"explanation"`
	LegalRef     string   `json:"legal_ref"`
	Active       *bool    `json:"active"`
}

type seedFlashcard struct {
	ID         string `json:"id"`
	TopicID    string `json:"topic_id"`
	Front      string `json:"front"`
	Back       string `json:"back"`
	Hint       string `json:"hint"`
	OrderIndex int    `json:"order_index"`
	Active     *bool  `json:"active"`
}

func jsonOrEmptyArray(raw json.RawMessage) string {
	if len(raw) == 0 {
		return "[]"
	}
	return string(raw)
}

func SeedContent(ctx context.Context, pool *pgxpool.Pool, contentDir string) (topicsN, questionsN, flashcardsN int, err error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, 0, 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// 1. Topics
	topicPath := filepath.Join(contentDir, "topics", "topics.json")
	if b, readErr := os.ReadFile(topicPath); readErr == nil {
		var list []seedTopic
		if err := json.Unmarshal(b, &list); err != nil {
			return 0, 0, 0, fmt.Errorf("parse %s: %w", topicPath, err)
		}
		for _, t := range list {
			prio := t.Priority
			if prio < 1 || prio > 3 {
				prio = 2
			}
			_, err := tx.Exec(ctx, `
				INSERT INTO topics (
					id, discipline, order_index, title, priority,
					summary_md, key_points_json, legal_refs_json, vunesp_traps_json, quick_tables_json, updated_at
				) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,now())
				ON CONFLICT (id) DO UPDATE SET
					discipline        = EXCLUDED.discipline,
					order_index       = EXCLUDED.order_index,
					title             = EXCLUDED.title,
					priority          = EXCLUDED.priority,
					summary_md        = EXCLUDED.summary_md,
					key_points_json   = EXCLUDED.key_points_json,
					legal_refs_json   = EXCLUDED.legal_refs_json,
					vunesp_traps_json = EXCLUDED.vunesp_traps_json,
					quick_tables_json = EXCLUDED.quick_tables_json,
					content_version   = topics.content_version + 1,
					updated_at        = now()
			`, t.ID, t.Discipline, t.OrderIndex, t.Title, prio, t.SummaryMD,
				jsonOrEmptyArray(t.KeyPoints), jsonOrEmptyArray(t.LegalRefs),
				jsonOrEmptyArray(t.VunespTraps), jsonOrEmptyArray(t.QuickTables))
			if err != nil {
				return 0, 0, 0, fmt.Errorf("upsert topic %s: %w", t.ID, err)
			}
			topicsN++
		}
	}

	// 2. Questions
	qPath := filepath.Join(contentDir, "questions", "questions.json")
	if b, readErr := os.ReadFile(qPath); readErr == nil {
		var list []seedQuestion
		if err := json.Unmarshal(b, &list); err != nil {
			return 0, 0, 0, fmt.Errorf("parse %s: %w", qPath, err)
		}
		for _, q := range list {
			diff := q.Difficulty
			if diff < 1 || diff > 3 {
				diff = 2
			}
			src := q.Source
			if src == "" {
				src = "autoral"
			}
			active := true
			if q.Active != nil {
				active = *q.Active
			}
			optsBytes, err := json.Marshal(q.Options)
			if err != nil {
				return 0, 0, 0, err
			}
			_, err = tx.Exec(ctx, `
				INSERT INTO questions (
					id, discipline, topic_id, difficulty, source,
					context_text, stem, options_json, correct_index,
					explanation, legal_ref, active, updated_at
				) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,now())
				ON CONFLICT (id) DO UPDATE SET
					discipline    = EXCLUDED.discipline,
					topic_id      = EXCLUDED.topic_id,
					difficulty    = EXCLUDED.difficulty,
					source        = EXCLUDED.source,
					context_text  = EXCLUDED.context_text,
					stem          = EXCLUDED.stem,
					options_json  = EXCLUDED.options_json,
					correct_index = EXCLUDED.correct_index,
					explanation   = EXCLUDED.explanation,
					legal_ref     = EXCLUDED.legal_ref,
					active        = EXCLUDED.active,
					updated_at    = now()
			`, q.ID, q.Discipline, q.TopicID, diff, src, q.ContextText, q.Stem,
				string(optsBytes), q.CorrectIndex, q.Explanation, q.LegalRef, active)
			if err != nil {
				return 0, 0, 0, fmt.Errorf("upsert question %s: %w", q.ID, err)
			}
			questionsN++
		}
	}

	// 3. Flashcards
	fcPath := filepath.Join(contentDir, "flashcards", "flashcards.json")
	if b, readErr := os.ReadFile(fcPath); readErr == nil {
		var list []seedFlashcard
		if err := json.Unmarshal(b, &list); err != nil {
			return 0, 0, 0, fmt.Errorf("parse %s: %w", fcPath, err)
		}
		for _, fc := range list {
			active := true
			if fc.Active != nil {
				active = *fc.Active
			}
			ord := fc.OrderIndex
			if ord <= 0 {
				ord = 1
			}
			_, err := tx.Exec(ctx, `
				INSERT INTO flashcards (id, topic_id, front, back, hint, order_index, active, updated_at)
				VALUES ($1,$2,$3,$4,$5,$6,$7,now())
				ON CONFLICT (id) DO UPDATE SET
					topic_id    = EXCLUDED.topic_id,
					front       = EXCLUDED.front,
					back        = EXCLUDED.back,
					hint        = EXCLUDED.hint,
					order_index = EXCLUDED.order_index,
					active      = EXCLUDED.active,
					updated_at  = now()
			`, fc.ID, fc.TopicID, fc.Front, fc.Back, fc.Hint, ord, active)
			if err != nil {
				return 0, 0, 0, fmt.Errorf("upsert flashcard %s: %w", fc.ID, err)
			}
			flashcardsN++
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, 0, 0, err
	}
	return topicsN, questionsN, flashcardsN, nil
}
