package httpapi

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type generateQuizRequest struct {
	Source     string `json:"source"`
	Count      int    `json:"count"`
	Discipline string `json:"discipline"`
	TopicID    string `json:"topic_id"`
	Mode       string `json:"mode"`
}

func (s *Server) handleGenerateQuiz(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	var req generateQuizRequest
	if err := s.readJSON(r, &req); err != nil {
		s.writeError(w, http.StatusBadRequest, "INVALID_JSON", "JSON invalido.")
		return
	}
	if req.Count <= 0 {
		req.Count = 20
	}
	if req.Count > 100 {
		req.Count = 100
	}
	disc := strings.ToUpper(strings.TrimSpace(req.Discipline))
	if disc == "" || disc == "TODAS" {
		disc = ""
	}
	topicID := strings.ToUpper(strings.TrimSpace(req.TopicID))
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" {
		mode = "estudo"
	}

	var (
		rows pgx.Rows
		err  error
	)
	closed := req.Source == "simulado_fechado_1" || req.Source == "simulado_fechado_2"
	if closed {
		mode, req.Count = "prova", 50
	}
	switch {
	case closed:
		rows, err = s.pool.Query(r.Context(), `
			SELECT id, discipline, topic_id, difficulty, source, context_text, stem,
			       options_json, correct_index, explanation, legal_ref
			FROM questions WHERE active AND source = $1 ORDER BY id
		`, req.Source)
	case mode == "erros":
		// Questions whose MOST RECENT answer by this user was wrong
		rows, err = s.pool.Query(r.Context(), `
			WITH latest AS (
				SELECT DISTINCT ON (question_id) question_id, is_correct
				FROM quiz_answers
				WHERE user_id = $1::uuid AND selected_index IS NOT NULL
				ORDER BY question_id, answered_at DESC
			)
			SELECT q.id, q.discipline, q.topic_id, q.difficulty, q.source, q.context_text,
			       q.stem, q.options_json, q.correct_index, q.explanation, q.legal_ref
			FROM questions q
			JOIN latest l ON l.question_id = q.id
			WHERE q.active = true AND q.source NOT IN ('simulado_fechado_1','simulado_fechado_2')
			  AND ($5 = '' OR q.source = $5)
			  AND l.is_correct = false
			  AND ($2 = '' OR q.discipline = $2)
			  AND ($3 = '' OR q.topic_id = $3)
			ORDER BY random()
			LIMIT $4
		`, uid, disc, topicID, req.Count, req.Source)
	case mode == "ineditas":
		rows, err = s.pool.Query(r.Context(), `
			SELECT q.id, q.discipline, q.topic_id, q.difficulty, q.source, q.context_text,
			       q.stem, q.options_json, q.correct_index, q.explanation, q.legal_ref
			FROM questions q
			WHERE q.active = true AND q.source NOT IN ('simulado_fechado_1','simulado_fechado_2')
			  AND ($5 = '' OR q.source = $5)
			  AND ($2 = '' OR q.discipline = $2)
			  AND ($3 = '' OR q.topic_id = $3)
			  AND NOT EXISTS (
				SELECT 1 FROM quiz_answers a
				WHERE a.user_id = $1::uuid AND a.question_id = q.id AND a.selected_index IS NOT NULL
			  )
			ORDER BY random()
			LIMIT $4
		`, uid, disc, topicID, req.Count, req.Source)
	default:
		// Prioritize unseen or previously missed questions first, then random
		rows, err = s.pool.Query(r.Context(), `
			WITH stats AS (
				SELECT question_id,
				       COUNT(*) AS seen,
				       BOOL_OR(NOT is_correct) AS had_wrong
				FROM quiz_answers
				WHERE user_id = $1::uuid AND selected_index IS NOT NULL
				GROUP BY question_id
			)
			SELECT q.id, q.discipline, q.topic_id, q.difficulty, q.source, q.context_text,
			       q.stem, q.options_json, q.correct_index, q.explanation, q.legal_ref
			FROM questions q
			LEFT JOIN stats st ON st.question_id = q.id
			WHERE q.active = true AND q.source NOT IN ('simulado_fechado_1','simulado_fechado_2')
			  AND ($5 = '' OR q.source = $5)
			  AND ($2 = '' OR q.discipline = $2)
			  AND ($3 = '' OR q.topic_id = $3)
			ORDER BY
				CASE
					WHEN st.seen IS NULL THEN 0
					WHEN st.had_wrong THEN 1
					ELSE 2
				END,
				random()
			LIMIT $4
		`, uid, disc, topicID, req.Count, req.Source)
	}
	if err != nil {
		s.logger.Error("generate_quiz_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao sortear questoes.")
		return
	}
	defer rows.Close()

	questions := make([]map[string]any, 0, req.Count)
	for rows.Next() {
		var (
			id, d, tid, source, ctxText, stem, expl, legalRef string
			diff, correctIdx                                  int
			optsRaw                                           json.RawMessage
		)
		if err := rows.Scan(&id, &d, &tid, &diff, &source, &ctxText, &stem, &optsRaw, &correctIdx, &expl, &legalRef); err != nil {
			s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao ler questoes.")
			return
		}
		questions = append(questions, map[string]any{
			"id":            id,
			"discipline":    d,
			"topic_id":      tid,
			"difficulty":    diff,
			"source":        source,
			"context_text":  ctxText,
			"stem":          stem,
			"options":       optsRaw,
			"correct_index": correctIdx,
			"explanation":   expl,
			"legal_ref":     legalRef,
		})
	}

	if rows.Err() != nil {
		s.writeError(w, 500, "INTERNAL_ERROR", "Falha ao carregar as questões.")
		return
	}
	if closed && len(questions) != 50 {
		s.writeError(w, 503, "EXAM_INCOMPLETE", "Caderno fechado indisponível.")
		return
	}
	s.writeJSON(w, http.StatusOK, map[string]any{
		"requested": req.Count,
		"returned":  len(questions),
		"mode":      mode,
		"questions": questions,
	})
}

type saveAnswerItem struct {
	QuestionID       string `json:"question_id"`
	SelectedIndex    *int   `json:"selected_index"`
	TimeSpentSeconds *int   `json:"time_spent_seconds"`
}

type saveAttemptRequest struct {
	Mode             string           `json:"mode"`
	DisciplineFilter string           `json:"discipline_filter"`
	TopicIDFilter    *string          `json:"topic_id_filter"`
	DurationSeconds  int              `json:"duration_seconds"`
	StartedAt        *time.Time       `json:"started_at"`
	Answers          []saveAnswerItem `json:"answers"`
}

func (s *Server) handleSaveQuizAttempt(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	var req saveAttemptRequest
	if err := s.readJSON(r, &req); err != nil {
		s.writeError(w, http.StatusBadRequest, "INVALID_JSON", "JSON invalido.")
		return
	}
	if len(req.Answers) == 0 || len(req.Answers) > 200 {
		s.writeError(w, http.StatusBadRequest, "INVALID_ANSWERS", "Envie entre 1 e 200 respostas.")
		return
	}

	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	switch mode {
	case "estudo", "prova", "erros", "topico", "ineditas":
	default:
		mode = "estudo"
	}

	discFilter := strings.TrimSpace(req.DisciplineFilter)
	switch strings.ToUpper(discFilter) {
	case "LP", "PS", "CE":
		discFilter = strings.ToUpper(discFilter)
	default:
		discFilter = "todas"
	}

	if req.DurationSeconds < 0 {
		req.DurationSeconds = 0
	}
	startedAt := time.Now().UTC().Add(-time.Duration(req.DurationSeconds) * time.Second)
	if req.StartedAt != nil {
		startedAt = req.StartedAt.UTC()
	}

	// Collect unique question IDs and look up official answer key from DB
	qIDs := make([]string, 0, len(req.Answers))
	seen := make(map[string]struct{}, len(req.Answers))
	for _, a := range req.Answers {
		qid := strings.TrimSpace(a.QuestionID)
		if qid == "" {
			continue
		}
		if _, dup := seen[qid]; !dup {
			seen[qid] = struct{}{}
			qIDs = append(qIDs, qid)
		}
	}
	if len(qIDs) == 0 {
		s.writeError(w, http.StatusBadRequest, "INVALID_ANSWERS", "Nenhuma questao valida informada.")
		return
	}

	type qMeta struct {
		discipline   string
		topicID      string
		topicTitle   string
		correctIndex int
	}
	metaMap := make(map[string]qMeta, len(qIDs))
	rows, err := s.pool.Query(r.Context(), `
		SELECT q.id, q.discipline, q.topic_id, t.title, q.correct_index
		FROM questions q
		JOIN topics t ON t.id = q.topic_id
		WHERE q.id = ANY($1)
	`, qIDs)
	if err != nil {
		s.logger.Error("lookup_questions_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao conferir gabarito.")
		return
	}
	for rows.Next() {
		var id string
		var m qMeta
		if err := rows.Scan(&id, &m.discipline, &m.topicID, &m.topicTitle, &m.correctIndex); err == nil {
			metaMap[id] = m
		}
	}
	rows.Close()

	if len(metaMap) == 0 {
		s.writeError(w, http.StatusBadRequest, "UNKNOWN_QUESTIONS", "Questoes nao encontradas no banco.")
		return
	}

	type statBucket struct {
		title   string
		total   int
		correct int
	}
	discStats := map[string]*statBucket{}
	topicStats := map[string]*statBucket{}

	var totalQ, correctCnt, wrongCnt, blankCnt int
	type resolvedAns struct {
		qid      string
		selected *int
		correct  bool
		spent    *int
	}
	resolved := make([]resolvedAns, 0, len(req.Answers))
	usedQ := make(map[string]struct{}, len(req.Answers))

	for _, a := range req.Answers {
		qid := strings.TrimSpace(a.QuestionID)
		meta, ok := metaMap[qid]
		if !ok {
			continue
		}
		if _, dup := usedQ[qid]; dup {
			continue
		}
		usedQ[qid] = struct{}{}
		totalQ++

		if discStats[meta.discipline] == nil {
			discStats[meta.discipline] = &statBucket{}
		}
		discStats[meta.discipline].total++

		if topicStats[meta.topicID] == nil {
			topicStats[meta.topicID] = &statBucket{title: meta.topicTitle}
		}
		topicStats[meta.topicID].total++

		var isCorrect bool
		if a.SelectedIndex == nil {
			blankCnt++
		} else if *a.SelectedIndex == meta.correctIndex {
			isCorrect = true
			correctCnt++
			discStats[meta.discipline].correct++
			topicStats[meta.topicID].correct++
		} else {
			wrongCnt++
		}
		resolved = append(resolved, resolvedAns{
			qid:      qid,
			selected: a.SelectedIndex,
			correct:  isCorrect,
			spent:    a.TimeSpentSeconds,
		})
	}

	scorePct := 0.0
	if totalQ > 0 {
		scorePct = math.Round((float64(correctCnt)/float64(totalQ))*10000) / 100
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao salvar simulado.")
		return
	}
	defer func() { _ = tx.Rollback(r.Context()) }()

	var attemptID string
	err = tx.QueryRow(r.Context(), `
		INSERT INTO quiz_attempts (
			user_id, mode, discipline_filter, topic_id_filter,
			total_questions, correct_count, wrong_count, blank_count,
			score_pct, duration_seconds, started_at, finished_at
		) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
		RETURNING id::text
	`, uid, mode, discFilter, req.TopicIDFilter,
		totalQ, correctCnt, wrongCnt, blankCnt, scorePct, req.DurationSeconds, startedAt,
	).Scan(&attemptID)
	if err != nil {
		s.logger.Error("insert_attempt_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao registrar tentativa.")
		return
	}

	for _, ans := range resolved {
		if _, err := tx.Exec(r.Context(), `
			INSERT INTO quiz_answers (attempt_id, user_id, question_id, selected_index, is_correct, time_spent_seconds)
			VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)
		`, attemptID, uid, ans.qid, ans.selected, ans.correct, ans.spent); err != nil {
			s.logger.Error("insert_answer_error", "err", err)
			s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao registrar respostas.")
			return
		}
	}

	answeredCount := correctCnt + wrongCnt
	addedMinutes := int(math.Round(float64(req.DurationSeconds) / 60.0))
	if answeredCount > 0 || addedMinutes > 0 {
		_, _ = tx.Exec(r.Context(), `
			INSERT INTO study_daily_logs (user_id, study_date, minutes_studied, questions_answered, updated_at)
			VALUES ($1::uuid, CURRENT_DATE, $2, $3, now())
			ON CONFLICT (user_id, study_date) DO UPDATE SET
				minutes_studied    = study_daily_logs.minutes_studied + $2,
				questions_answered = study_daily_logs.questions_answered + $3,
				updated_at         = now()
		`, uid, addedMinutes, answeredCount)
	}

	if err := tx.Commit(r.Context()); err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao concluir gravacao do simulado.")
		return
	}

	byDisc := make(map[string]any, len(discStats))
	for d, b := range discStats {
		pct := 0.0
		if b.total > 0 {
			pct = math.Round((float64(b.correct)/float64(b.total))*1000) / 10
		}
		byDisc[d] = map[string]any{"total": b.total, "correct": b.correct, "pct": pct}
	}

	byTopic := make([]map[string]any, 0, len(topicStats))
	for tid, b := range topicStats {
		pct := 0.0
		if b.total > 0 {
			pct = math.Round((float64(b.correct)/float64(b.total))*1000) / 10
		}
		byTopic = append(byTopic, map[string]any{
			"topic_id": tid,
			"title":    b.title,
			"total":    b.total,
			"correct":  b.correct,
			"pct":      pct,
		})
	}

	s.writeJSON(w, http.StatusCreated, map[string]any{
		"attempt_id":      attemptID,
		"total_questions": totalQ,
		"correct_count":   correctCnt,
		"wrong_count":     wrongCnt,
		"blank_count":     blankCnt,
		"score_pct":       scorePct,
		"by_discipline":   byDisc,
		"by_topic":        byTopic,
	})
}

func (s *Server) handleListQuizAttempts(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	limit := 20
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 1 && n <= 100 {
			limit = n
		}
	}

	offset, err := strconv.Atoi(r.URL.Query().Get("offset"))
	if err != nil || offset < 0 {
		offset = 0
	}
	rows, err := s.pool.Query(r.Context(), `
		SELECT id::text, mode, discipline_filter, topic_id_filter,
		       total_questions, correct_count, wrong_count, blank_count,
		       score_pct::float8, duration_seconds, started_at, finished_at
		FROM quiz_attempts
		WHERE user_id = $1::uuid
		ORDER BY finished_at DESC, id DESC
		LIMIT $2 OFFSET $3
	`, uid, limit, offset)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao listar historico.")
		return
	}
	defer rows.Close()

	list := make([]map[string]any, 0, limit)
	for rows.Next() {
		var (
			id, mode, discFilter                string
			topicFilter                         *string
			total, correct, wrong, blank, dur   int
			scorePct                            float64
			startedAt, finishedAt               time.Time
		)
		if err := rows.Scan(&id, &mode, &discFilter, &topicFilter, &total, &correct, &wrong, &blank, &scorePct, &dur, &startedAt, &finishedAt); err == nil {
			list = append(list, map[string]any{
				"id":                id,
				"mode":              mode,
				"discipline_filter": discFilter,
				"topic_id_filter":   topicFilter,
				"total_questions":   total,
				"correct_count":     correct,
				"wrong_count":       wrong,
				"blank_count":       blank,
				"score_pct":         scorePct,
				"duration_seconds":  dur,
				"started_at":        startedAt,
				"finished_at":       finishedAt,
			})
		}
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"count":    len(list),
		"attempts": list,
	})
}

func (s *Server) handleGetQuizAttempt(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	attemptID := strings.TrimSpace(r.PathValue("id"))

	var (
		mode, discFilter                  string
		topicFilter                       *string
		total, correct, wrong, blank, dur int
		scorePct                          float64
		startedAt, finishedAt             time.Time
	)
	err := s.pool.QueryRow(r.Context(), `
		SELECT mode, discipline_filter, topic_id_filter,
		       total_questions, correct_count, wrong_count, blank_count,
		       score_pct::float8, duration_seconds, started_at, finished_at
		FROM quiz_attempts
		WHERE id = $1::uuid AND user_id = $2::uuid
	`, attemptID, uid).Scan(&mode, &discFilter, &topicFilter, &total, &correct, &wrong, &blank, &scorePct, &dur, &startedAt, &finishedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		s.writeError(w, http.StatusNotFound, "ATTEMPT_NOT_FOUND", "Simulado nao encontrado.")
		return
	}
	if err != nil {
		s.writeError(w, http.StatusBadRequest, "INVALID_ID", "ID de simulado invalido.")
		return
	}

	rows, err := s.pool.Query(r.Context(), `
		SELECT a.question_id, q.discipline, q.topic_id, q.context_text, q.stem, q.options_json,
		       q.correct_index, q.explanation, q.legal_ref,
		       a.selected_index, a.is_correct, a.time_spent_seconds
		FROM quiz_answers a
		JOIN questions q ON q.id = a.question_id
		WHERE a.attempt_id = $1::uuid AND a.user_id = $2::uuid
		ORDER BY a.id
	`, attemptID, uid)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao carregar respostas.")
		return
	}
	defer rows.Close()

	answers := make([]map[string]any, 0, total)
	for rows.Next() {
		var (
			qid, d, tid, text, stem, expl, legalRef string
			optsRaw                           json.RawMessage
			correctIdx                        int
			selectedIdx, timeSpent            *int
			isCorrect                         bool
		)
		if err := rows.Scan(&qid, &d, &tid, &text, &optsRaw, &correctIdx, &expl, &legalRef, &selectedIdx, &isCorrect, &timeSpent); err == nil {
			answers = append(answers, map[string]any{
				"question_id":        qid,
				"context_text":       text,
				"discipline":         d,
				"topic_id":           tid,
				"stem":               stem,
				"options":            optsRaw,
				"correct_index":      correctIdx,
				"explanation":        expl,
				"legal_ref":          legalRef,
				"selected_index":     selectedIdx,
				"is_correct":         isCorrect,
				"time_spent_seconds": timeSpent,
			})
		}
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"id":                attemptID,
		"mode":              mode,
		"discipline_filter": discFilter,
		"topic_id_filter":   topicFilter,
		"total_questions":   total,
		"correct_count":     correct,
		"wrong_count":       wrong,
		"blank_count":       blank,
		"score_pct":         scorePct,
		"duration_seconds":  dur,
		"started_at":        startedAt,
		"finished_at":       finishedAt,
		"answers":           answers,
	})
}

func (s *Server) handleWeakTopics(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	rows, err := s.pool.Query(r.Context(), `
		SELECT t.id, t.discipline, t.title, t.priority,
		       COUNT(*) AS answered,
		       COUNT(*) FILTER (WHERE a.is_correct) AS correct
		FROM quiz_answers a
		JOIN questions q ON q.id = a.question_id
		JOIN topics t ON t.id = q.topic_id
		WHERE a.user_id = $1::uuid AND a.selected_index IS NOT NULL
		GROUP BY t.id, t.discipline, t.title, t.priority
		ORDER BY (COUNT(*) FILTER (WHERE a.is_correct))::float / COUNT(*) ASC, t.priority ASC, COUNT(*) DESC
		LIMIT 10
	`, uid)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao calcular pontos fracos.")
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0, 10)
	for rows.Next() {
		var id, d, title string
		var prio, answered, correct int
		if err := rows.Scan(&id, &d, &title, &prio, &answered, &correct); err == nil {
			pct := 0.0
			if answered > 0 {
				pct = math.Round((float64(correct)/float64(answered))*1000) / 10
			}
			items = append(items, map[string]any{
				"topic_id":     id,
				"discipline":   d,
				"title":        title,
				"priority":     prio,
				"answered":     answered,
				"correct":      correct,
				"accuracy_pct": pct,
			})
		}
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"count":  len(items),
		"topics": items,
	})
}
