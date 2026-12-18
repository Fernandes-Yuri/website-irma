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

// readBatch keeps glob order. A populated sheet replaces its catalog placeholder,
// regardless of which file sorts first. Two populated definitions are a conflict.
func readBatch[T any](dir, kind string, identify func(T) (string, bool)) ([]T, error) {
	paths, err := filepath.Glob(filepath.Join(dir, kind, "*.json"))
	if err != nil {
		return nil, err
	}
	if len(paths) == 0 {
		return nil, fmt.Errorf("no JSON files for %s", kind)
	}
	var all []T
	seen := make(map[string]int)
	for _, path := range paths {
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		var batch []T
		if err := json.Unmarshal(data, &batch); err != nil {
			return nil, fmt.Errorf("parse %s: %w", path, err)
		}
		local := make(map[string]bool)
		for _, item := range batch {
			id, populated := identify(item)
			if id == "" || local[id] {
				return nil, fmt.Errorf("empty or duplicate ID %q in %s", id, path)
			}
			local[id] = true
			if idx, ok := seen[id]; ok {
				_, previous := identify(all[idx])
				if kind != "topics" || previous == populated {
					return nil, fmt.Errorf("conflicting ID %s in %s", id, path)
				}
				if populated {
					all[idx] = item
				}
				continue
			}
			seen[id] = len(all)
			all = append(all, item)
		}
	}
	return all, nil
}

func SeedContent(ctx context.Context, pool *pgxpool.Pool, contentDir string) (topicsN, questionsN, flashcardsN int, err error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, 0, 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// 1. Topics
	topics, err := readBatch(contentDir, "topics", func(x seedTopic) (string, bool) {
		return x.ID, strings.TrimSpace(x.SummaryMD) != ""
	})
	if err != nil {
		return 0, 0, 0, err
	}
	for _, t := range topics {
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
			WHERE EXCLUDED.summary_md <> '' OR topics.summary_md = ''
		`, t.ID, t.Discipline, t.OrderIndex, t.Title, prio, t.SummaryMD,
			jsonOrEmptyArray(t.KeyPoints), jsonOrEmptyArray(t.LegalRefs),
			jsonOrEmptyArray(t.VunespTraps), jsonOrEmptyArray(t.QuickTables))
		if err != nil {
			return 0, 0, 0, fmt.Errorf("upsert topic %s: %w", t.ID, err)
		}
		topicsN++
	}

	// 2. Questions
	questions, err := readBatch(contentDir, "questions", func(x seedQuestion) (string, bool) {
		return x.ID, true
	})
	if err != nil {
		return 0, 0, 0, err
	}
	for _, q := range questions {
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

	// 3. Flashcards
	flashcards, err := readBatch(contentDir, "flashcards", func(x seedFlashcard) (string, bool) {
		return x.ID, true
	})
	if err != nil {
		return 0, 0, 0, err
	}
	for _, fc := range flashcards {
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

	if err := tx.Commit(ctx); err != nil {
		return 0, 0, 0, err
	}
	return topicsN, questionsN, flashcardsN, nil
}
