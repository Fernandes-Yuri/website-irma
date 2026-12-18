package httpapi

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func (s *Server) handleListTopics(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	disc := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("discipline")))
	statusFilter := strings.TrimSpace(r.URL.Query().Get("status"))

	rows, err := s.pool.Query(r.Context(), `
		SELECT
			t.id, t.discipline, t.order_index, t.title, t.priority,
			(t.summary_md <> '') AS has_sheet,
			COALESCE(tp.status, 'nao_iniciado') AS status,
			tp.confidence,
			COALESCE(tp.notes, '') AS notes,
			COALESCE(tp.study_minutes, 0) AS study_minutes,
			tp.last_studied_at,
			tp.next_review_at,
			(SELECT COUNT(*) FROM questions q WHERE q.topic_id = t.id AND q.active = true AND q.source NOT IN ('simulado_fechado_1','simulado_fechado_2')) AS questions_count,
			(SELECT COUNT(*) FROM flashcards f WHERE f.topic_id = t.id AND f.active = true) AS flashcards_count,
			COALESCE(qa.answered, 0) AS answered_count,
			COALESCE(qa.correct, 0) AS correct_count
		FROM topics t
		LEFT JOIN topic_progress tp ON tp.topic_id = t.id AND tp.user_id = $1::uuid
		LEFT JOIN (
			SELECT q.topic_id,
				COUNT(*) FILTER (WHERE a.selected_index IS NOT NULL) AS answered,
				COUNT(*) FILTER (WHERE a.is_correct) AS correct
			FROM quiz_answers a
			JOIN questions q ON q.id = a.question_id
			WHERE a.user_id = $1::uuid
			GROUP BY q.topic_id
		) qa ON qa.topic_id = t.id
		WHERE ($2 = '' OR t.discipline = $2)
		  AND ($3 = '' OR COALESCE(tp.status, 'nao_iniciado') = $3)
		ORDER BY
			CASE t.discipline WHEN 'LP' THEN 1 WHEN 'PS' THEN 2 ELSE 3 END,
			t.order_index
	`, uid, disc, statusFilter)
	if err != nil {
		s.logger.Error("list_topics_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao listar topicos.")
		return
	}
	defer rows.Close()

	topics := make([]map[string]any, 0, 50)
	for rows.Next() {
		var (
			id, d, title, status, notes                string
			orderIdx, prio, studyMin, qCnt, fcCnt      int
			answeredCnt, correctCnt                    int
			hasSheet                                   bool
			confidence                                 *int
			lastStudied, nextReview                    *time.Time
		)
		if err := rows.Scan(
			&id, &d, &orderIdx, &title, &prio, &hasSheet,
			&status, &confidence, &notes, &studyMin, &lastStudied, &nextReview,
			&qCnt, &fcCnt, &answeredCnt, &correctCnt,
		); err != nil {
			s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao ler topicos.")
			return
		}
		var accPct *float64
		if answeredCnt > 0 {
			v := math.Round((float64(correctCnt)/float64(answeredCnt))*1000) / 10
			accPct = &v
		}
		topics = append(topics, map[string]any{
			"id":                id,
			"discipline":        d,
			"order_index":       orderIdx,
			"title":             title,
			"priority":          prio,
			"has_sheet":         hasSheet,
			"questions_count":   qCnt,
			"flashcards_count":  fcCnt,
			"progress": map[string]any{
				"status":          status,
				"confidence":      confidence,
				"notes":           notes,
				"study_minutes":   studyMin,
				"last_studied_at": lastStudied,
				"next_review_at":  nextReview,
				"answered_count":  answeredCnt,
				"correct_count":   correctCnt,
				"accuracy_pct":    accPct,
			},
		})
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"count":  len(topics),
		"topics": topics,
	})
}

func (s *Server) handleGetTopic(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	topicID := strings.ToUpper(strings.TrimSpace(r.PathValue("topicId")))

	var (
		id, disc, title, summaryMD                                 string
		orderIdx, prio, contentVer, studyMin, qCnt, fcCnt          int
		keyPts, legalRefs, vunespTraps, quickTables                json.RawMessage
		status, notes                                              string
		confidence                                                 *int
		lastStudied, nextReview                                    *time.Time
	)
	err := s.pool.QueryRow(r.Context(), `
		SELECT
			t.id, t.discipline, t.order_index, t.title, t.priority,
			t.summary_md, t.key_points_json, t.legal_refs_json, t.vunesp_traps_json, t.quick_tables_json,
			t.content_version,
			COALESCE(tp.status, 'nao_iniciado'),
			tp.confidence,
			COALESCE(tp.notes, ''),
			COALESCE(tp.study_minutes, 0),
			tp.last_studied_at,
			tp.next_review_at,
			(SELECT COUNT(*) FROM questions q WHERE q.topic_id = t.id AND q.active = true AND q.source NOT IN ('simulado_fechado_1','simulado_fechado_2')),
			(SELECT COUNT(*) FROM flashcards f WHERE f.topic_id = t.id AND f.active = true)
		FROM topics t
		LEFT JOIN topic_progress tp ON tp.topic_id = t.id AND tp.user_id = $1::uuid
		WHERE t.id = $2
	`, uid, topicID).Scan(
		&id, &disc, &orderIdx, &title, &prio,
		&summaryMD, &keyPts, &legalRefs, &vunespTraps, &quickTables,
		&contentVer, &status, &confidence, &notes, &studyMin, &lastStudied, &nextReview,
		&qCnt, &fcCnt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		s.writeError(w, http.StatusNotFound, "TOPIC_NOT_FOUND", "Topico nao encontrado.")
		return
	}
	if err != nil {
		s.logger.Error("get_topic_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao carregar topico.")
		return
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"id":               id,
		"discipline":       disc,
		"order_index":      orderIdx,
		"title":            title,
		"priority":         prio,
		"summary_md":       summaryMD,
		"key_points":       keyPts,
		"legal_refs":       legalRefs,
		"vunesp_traps":     vunespTraps,
		"quick_tables":     quickTables,
		"content_version":  contentVer,
		"questions_count":  qCnt,
		"flashcards_count": fcCnt,
		"progress": map[string]any{
			"status":          status,
			"confidence":      confidence,
			"notes":           notes,
			"study_minutes":   studyMin,
			"last_studied_at": lastStudied,
			"next_review_at":  nextReview,
		},
	})
}

type upsertProgressRequest struct {
	Status     *string `json:"status"`
	Confidence *int    `json:"confidence"`
	Notes      *string `json:"notes"`
	AddMinutes int     `json:"add_minutes"`
}

func (s *Server) handleUpsertTopicProgress(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	topicID := strings.ToUpper(strings.TrimSpace(r.PathValue("topicId")))

	var req upsertProgressRequest
	if err := s.readJSON(r, &req); err != nil {
		s.writeError(w, http.StatusBadRequest, "INVALID_JSON", "JSON invalido.")
		return
	}
	if req.Status != nil {
		switch *req.Status {
		case "nao_iniciado", "estudando", "revisado", "dominado":
		default:
			s.writeError(w, http.StatusBadRequest, "INVALID_STATUS", "Status invalido.")
			return
		}
	}
	if req.Confidence != nil && (*req.Confidence < 1 || *req.Confidence > 5) {
		s.writeError(w, http.StatusBadRequest, "INVALID_CONFIDENCE", "Confianca deve ser entre 1 e 5.")
		return
	}
	if req.AddMinutes < 0 || req.AddMinutes > 600 {
		s.writeError(w, http.StatusBadRequest, "INVALID_MINUTES", "Minutos devem ser entre 0 e 600.")
		return
	}

	ctx := r.Context()
	var exists bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM topics WHERE id = $1)`, topicID).Scan(&exists); err != nil || !exists {
		s.writeError(w, http.StatusNotFound, "TOPIC_NOT_FOUND", "Topico nao encontrado.")
		return
	}

	// Next review heuristic based on status
	var nextReview *time.Time
	now := time.Now().UTC()
	if req.Status != nil {
		switch *req.Status {
		case "estudando":
			t := now.Add(24 * time.Hour)
			nextReview = &t
		case "revisado":
			t := now.Add(3 * 24 * time.Hour)
			nextReview = &t
		case "dominado":
			t := now.Add(7 * 24 * time.Hour)
			nextReview = &t
		}
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao iniciar transacao.")
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var (
		outStatus, outNotes        string
		outConf                    *int
		outMinutes                 int
		outLastStudied, outNextRev *time.Time
	)
	err = tx.QueryRow(ctx, `
		INSERT INTO topic_progress (
			user_id, topic_id, status, confidence, notes, study_minutes, last_studied_at, next_review_at, updated_at
		) VALUES (
			$1::uuid, $2, COALESCE($3, 'estudando'), $4, COALESCE($5, ''), $6, now(), $7, now()
		)
		ON CONFLICT (user_id, topic_id) DO UPDATE SET
			status          = COALESCE($3, topic_progress.status),
			confidence      = COALESCE($4, topic_progress.confidence),
			notes           = COALESCE($5, topic_progress.notes),
			study_minutes   = topic_progress.study_minutes + $6,
			last_studied_at = now(),
			next_review_at  = COALESCE($7, topic_progress.next_review_at),
			updated_at      = now()
		RETURNING status, confidence, notes, study_minutes, last_studied_at, next_review_at
	`, uid, topicID, req.Status, req.Confidence, req.Notes, req.AddMinutes, nextReview).Scan(
		&outStatus, &outConf, &outNotes, &outMinutes, &outLastStudied, &outNextRev,
	)
	if err != nil {
		s.logger.Error("upsert_progress_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao salvar progresso.")
		return
	}

	if req.AddMinutes > 0 {
		_, _ = tx.Exec(ctx, `
			INSERT INTO study_daily_logs (user_id, study_date, minutes_studied, updated_at)
			VALUES ($1::uuid, CURRENT_DATE, $2, now())
			ON CONFLICT (user_id, study_date) DO UPDATE SET
				minutes_studied = study_daily_logs.minutes_studied + $2,
				updated_at      = now()
		`, uid, req.AddMinutes)
	}

	if err := tx.Commit(ctx); err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao confirmar progresso.")
		return
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"topic_id":        topicID,
		"status":          outStatus,
		"confidence":      outConf,
		"notes":           outNotes,
		"study_minutes":   outMinutes,
		"last_studied_at": outLastStudied,
		"next_review_at":  outNextRev,
	})
}
