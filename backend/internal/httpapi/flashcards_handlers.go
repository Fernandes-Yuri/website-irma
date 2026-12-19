package httpapi

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Fernandes-Yuri/website-irma/backend/internal/sm2"
)

func (s *Server) handleDueFlashcards(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	disc := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("discipline")))
	topicID := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("topic_id")))
	limit := 20
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 1 && n <= 100 {
			limit = n
		}
	}

	rows, err := s.pool.Query(r.Context(), `
		SELECT f.id, f.topic_id, t.discipline, t.title, f.front, f.back, f.hint,
		       COALESCE(fr.repetitions, 0),
		       COALESCE(fr.interval_days, 0),
		       fr.due_at
		FROM flashcards f
		JOIN topics t ON t.id = f.topic_id
		LEFT JOIN flashcard_reviews fr ON fr.flashcard_id = f.id AND fr.user_id = $1::uuid
		WHERE f.active = true
		  AND (fr.due_at IS NULL OR fr.due_at <= now())
		  AND ($2 = '' OR t.discipline = $2)
		  AND ($3 = '' OR f.topic_id = $3)
		ORDER BY (fr.due_at IS NULL) DESC, fr.due_at ASC NULLS FIRST, t.priority ASC, f.order_index ASC
		LIMIT $4
	`, uid, disc, topicID, limit)
	if err != nil {
		s.logger.Error("due_flashcards_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao carregar flashcards.")
		return
	}
	defer rows.Close()

	cards := make([]map[string]any, 0, limit)
	for rows.Next() {
		var (
			id, tid, d, tTitle, front, back, hint string
			reps, intervalDays                    int
			dueAt                                 *time.Time
		)
		if err := rows.Scan(&id, &tid, &d, &tTitle, &front, &back, &hint, &reps, &intervalDays, &dueAt); err == nil {
			cards = append(cards, map[string]any{
				"id":            id,
				"topic_id":      tid,
				"discipline":    d,
				"topic_title":   tTitle,
				"front":         front,
				"back":          back,
				"hint":          hint,
				"repetitions":   reps,
				"interval_days": intervalDays,
				"due_at":        dueAt,
			})
		}
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"count":      len(cards),
		"flashcards": cards,
	})
}

type reviewFlashcardRequest struct {
	Rating int `json:"rating"`
}

func (s *Server) handleReviewFlashcard(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	fcID := strings.TrimSpace(r.PathValue("id"))

	var req reviewFlashcardRequest
	if err := s.readJSON(r, &req); err != nil {
		s.writeError(w, http.StatusBadRequest, "INVALID_JSON", "JSON invalido.")
		return
	}
	if req.Rating < 1 || req.Rating > 4 {
		s.writeError(w, http.StatusBadRequest, "INVALID_RATING", "Rating deve ser 1 (errei), 2 (dificil), 3 (bom) ou 4 (facil).")
		return
	}

	ctx := r.Context()
	var exists bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM flashcards WHERE id = $1 AND active = true)`, fcID).Scan(&exists); err != nil || !exists {
		s.writeError(w, http.StatusNotFound, "FLASHCARD_NOT_FOUND", "Flashcard nao encontrado.")
		return
	}

	ease := 2.50
	intervalDays := 0
	reps := 0
	err := s.pool.QueryRow(ctx, `
		SELECT ease_factor::float8, interval_days, repetitions
		FROM flashcard_reviews
		WHERE user_id = $1::uuid AND flashcard_id = $2
	`, uid, fcID).Scan(&ease, &intervalDays, &reps)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao consultar revisao.")
		return
	}

	next := sm2.Next(ease, intervalDays, reps, req.Rating, time.Now().UTC())

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao iniciar transacao.")
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()

	_, err = tx.Exec(ctx, `
		INSERT INTO flashcard_reviews (user_id, flashcard_id, ease_factor, interval_days, repetitions, last_rating, due_at, last_reviewed_at)
		VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, now())
		ON CONFLICT (user_id, flashcard_id) DO UPDATE SET
			ease_factor      = EXCLUDED.ease_factor,
			interval_days    = EXCLUDED.interval_days,
			repetitions      = EXCLUDED.repetitions,
			last_rating      = EXCLUDED.last_rating,
			due_at           = EXCLUDED.due_at,
			last_reviewed_at = now()
	`, uid, fcID, next.EaseFactor, next.IntervalDays, next.Repetitions, req.Rating, next.DueAt)
	if err != nil {
		s.logger.Error("save_flashcard_review_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao salvar revisao.")
		return
	}

	_, _ = tx.Exec(ctx, `
		INSERT INTO study_daily_logs (user_id, study_date, flashcards_reviewed, updated_at)
		VALUES ($1::uuid, CURRENT_DATE, 1, now())
		ON CONFLICT (user_id, study_date) DO UPDATE SET
			flashcards_reviewed = study_daily_logs.flashcards_reviewed + 1,
			updated_at          = now()
	`, uid)

	if err := tx.Commit(ctx); err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao confirmar revisao.")
		return
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"flashcard_id":  fcID,
		"ease_factor":   next.EaseFactor,
		"interval_days": next.IntervalDays,
		"repetitions":   next.Repetitions,
		"due_at":        next.DueAt.Format(time.RFC3339),
	})
}
