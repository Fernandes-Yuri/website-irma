package httpapi

import (
	"encoding/json"
	"math"
	"net/http"
	"time"
)

// handleSyncBootstrap returns the complete initial offline-first snapshot in a single round-trip:
// user summary, all 49 topics (including study sheets + user progress), active questions,
// due flashcards, recent attempts, and weak topics.
func (s *Server) handleSyncBootstrap(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	ctx := r.Context()

	// 1. User + summary
	var (
		userSlug    string
		displayName string
		role        string
		examDate    time.Time
		dailyGoal   int
	)
	if err := s.pool.QueryRow(ctx, `
		SELECT slug, display_name, role, exam_date, daily_goal_minutes
		FROM users WHERE id = $1::uuid
	`, uid).Scan(&userSlug, &displayName, &role, &examDate, &dailyGoal); err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao carregar perfil.")
		return
	}

	daysUntil := int(math.Ceil(time.Until(examDate).Hours() / 24.0))
	if daysUntil < 0 {
		daysUntil = 0
	}

	// Study rhythm (guilt-free cumulative days + days studied in last 7 days) + streak
	streak := 0
	var studyDaysTotal, studyDaysWeek int
	_ = s.pool.QueryRow(ctx, `
		SELECT
			COUNT(*),
			COUNT(*) FILTER (WHERE study_date >= (current_date - 6))
		FROM study_daily_logs
		WHERE user_id = $1::uuid AND (minutes_studied > 0 OR questions_answered > 0 OR flashcards_reviewed > 0)
	`, uid).Scan(&studyDaysTotal, &studyDaysWeek)
	if rows, err := s.pool.Query(ctx, `
		SELECT study_date FROM study_daily_logs
		WHERE user_id = $1::uuid AND (minutes_studied > 0 OR questions_answered > 0 OR flashcards_reviewed > 0)
		ORDER BY study_date DESC LIMIT 60
	`, uid); err == nil {
		today := time.Now().UTC().Truncate(24 * time.Hour)
		expected := today
		first := true
		for rows.Next() {
			var d time.Time
			if rows.Scan(&d) != nil {
				break
			}
			d = d.UTC().Truncate(24 * time.Hour)
			if first && d.Equal(today.Add(-24*time.Hour)) {
				expected = d
			}
			first = false
			if d.Equal(expected) {
				streak++
				expected = expected.Add(-24 * time.Hour)
			} else {
				break
			}
		}
		rows.Close()
	}

	// 2. All topics (with full sheet + user progress + accuracy)
	topics := make([]map[string]any, 0, 50)
	topicsDone := 0
	topicsInProgress := 0
	tRows, err := s.pool.Query(ctx, `
		SELECT
			t.id, t.discipline, t.order_index, t.title, t.priority,
			t.summary_md, t.key_points_json, t.legal_refs_json, t.vunesp_traps_json, t.quick_tables_json,
			COALESCE(tp.status, 'nao_iniciado') AS status,
			tp.confidence,
			COALESCE(tp.notes, '') AS notes,
			COALESCE(tp.study_minutes, 0) AS study_minutes,
			tp.last_studied_at,
			tp.next_review_at,
			(SELECT COUNT(*) FROM questions q WHERE q.topic_id = t.id AND q.active = true AND q.source NOT LIKE 'simulado_fechado_%'),
			(SELECT COUNT(*) FROM flashcards f WHERE f.topic_id = t.id AND f.active = true),
			COALESCE(qa.answered, 0),
			COALESCE(qa.correct, 0)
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
		ORDER BY CASE t.discipline WHEN 'LP' THEN 1 WHEN 'PS' THEN 2 ELSE 3 END, t.order_index
	`, uid)
	if err != nil {
		s.logger.Error("bootstrap_topics_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao sincronizar topicos.")
		return
	}
	withSheet := 0
	for tRows.Next() {
		var (
			id, d, title, summaryMD, status, notes   string
			orderIdx, prio, studyMin, qCnt, fcCnt    int
			answeredCnt, correctCnt                  int
			keyPts, legalRefs, traps, quickTables    json.RawMessage
			confidence                               *int
			lastStudied, nextReview                  *time.Time
		)
		if err := tRows.Scan(
			&id, &d, &orderIdx, &title, &prio,
			&summaryMD, &keyPts, &legalRefs, &traps, &quickTables,
			&status, &confidence, &notes, &studyMin, &lastStudied, &nextReview,
			&qCnt, &fcCnt, &answeredCnt, &correctCnt,
		); err == nil {
			if summaryMD != "" {
				withSheet++
			}
			if status == "revisado" || status == "dominado" {
				topicsDone++
			} else if status == "estudando" {
				topicsInProgress++
			}
			var accPct *float64
			if answeredCnt > 0 {
				v := math.Round((float64(correctCnt)/float64(answeredCnt))*1000) / 10
				accPct = &v
			}
			topics = append(topics, map[string]any{
				"id":               id,
				"discipline":       d,
				"order_index":      orderIdx,
				"title":            title,
				"priority":         prio,
				"has_sheet":        summaryMD != "",
				"summary_md":       summaryMD,
				"key_points":       keyPts,
				"legal_refs":       legalRefs,
				"vunesp_traps":     traps,
				"quick_tables":     quickTables,
				"questions_count":  qCnt,
				"flashcards_count": fcCnt,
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
	}
	tRows.Close()

	// 3. Active question bank + user's latest result per question (enables 100% offline quizzes & "erros" mode!)
	questions := make([]map[string]any, 0, 100)
	qRows, err := s.pool.Query(ctx, `
		WITH latest AS (
			SELECT DISTINCT ON (question_id) question_id, is_correct
			FROM quiz_answers
			WHERE user_id = $1::uuid AND selected_index IS NOT NULL
			ORDER BY question_id, answered_at DESC
		)
		SELECT q.id, q.discipline, q.topic_id, q.difficulty, q.source, q.context_text,
		       q.stem, q.options_json, q.correct_index, q.explanation, q.legal_ref,
		       l.is_correct
		FROM questions q
		LEFT JOIN latest l ON l.question_id = q.id
		WHERE q.active = true AND q.source NOT LIKE 'simulado_fechado_%'
		ORDER BY q.discipline, q.id
	`, uid)
	if err == nil {
		for qRows.Next() {
			var (
				id, d, tid, src, ctxText, stem, expl, legalRef string
				diff, correctIdx                               int
				optsRaw                                        json.RawMessage
				lastCorrect                                    *bool
			)
			if qRows.Scan(&id, &d, &tid, &diff, &src, &ctxText, &stem, &optsRaw, &correctIdx, &expl, &legalRef, &lastCorrect) == nil {
				questions = append(questions, map[string]any{
					"id":            id,
					"discipline":    d,
					"topic_id":      tid,
					"difficulty":    diff,
					"source":        src,
					"context_text":  ctxText,
					"stem":          stem,
					"options":       optsRaw,
					"correct_index": correctIdx,
					"explanation":   expl,
					"legal_ref":     legalRef,
					"last_correct":  lastCorrect,
				})
			}
		}
		qRows.Close()
	}

	// 4. All active flashcards + user SM-2 state
	flashcards := make([]map[string]any, 0, 50)
	dueToday := 0
	now := time.Now().UTC()
	fRows, err := s.pool.Query(ctx, `
		SELECT f.id, f.topic_id, t.discipline, t.title, f.front, f.back, f.hint,
		       COALESCE(fr.ease_factor::float8, 2.50),
		       COALESCE(fr.interval_days, 0),
		       COALESCE(fr.repetitions, 0),
		       fr.due_at
		FROM flashcards f
		JOIN topics t ON t.id = f.topic_id
		LEFT JOIN flashcard_reviews fr ON fr.flashcard_id = f.id AND fr.user_id = $1::uuid
		WHERE f.active = true
		ORDER BY (fr.due_at IS NULL) DESC, fr.due_at ASC NULLS FIRST, t.priority ASC, f.order_index ASC
	`, uid)
	if err == nil {
		for fRows.Next() {
			var (
				id, tid, d, tTitle, front, back, hint string
				ease                                  float64
				intervalDays, reps                    int
				dueAt                                 *time.Time
			)
			if fRows.Scan(&id, &tid, &d, &tTitle, &front, &back, &hint, &ease, &intervalDays, &reps, &dueAt) == nil {
				isDue := dueAt == nil || !dueAt.After(now)
				if isDue {
					dueToday++
				}
				flashcards = append(flashcards, map[string]any{
					"id":            id,
					"topic_id":      tid,
					"discipline":    d,
					"topic_title":   tTitle,
					"front":         front,
					"back":          back,
					"hint":          hint,
					"ease_factor":   ease,
					"interval_days": intervalDays,
					"repetitions":   reps,
					"due_at":        dueAt,
					"is_due":        isDue,
				})
			}
		}
		fRows.Close()
	}

	// 5. Recent attempts + accuracy by discipline
	attempts := make([]map[string]any, 0, 20)
	var attemptsCount int
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM quiz_attempts WHERE user_id = $1::uuid`, uid).Scan(&attemptsCount)
	if aRows, err := s.pool.Query(ctx, `
		SELECT id::text, mode, discipline_filter, topic_id_filter,
		       total_questions, correct_count, wrong_count, blank_count,
		       score_pct::float8, duration_seconds, started_at, finished_at
		FROM quiz_attempts
		WHERE user_id = $1::uuid
		ORDER BY finished_at DESC LIMIT 15
	`, uid); err == nil {
		for aRows.Next() {
			var (
				id, mode, discFilter                string
				topicFilter                         *string
				total, correct, wrong, blank, dur   int
				scorePct                            float64
				startedAt, finishedAt               time.Time
			)
			if aRows.Scan(&id, &mode, &discFilter, &topicFilter, &total, &correct, &wrong, &blank, &scorePct, &dur, &startedAt, &finishedAt) == nil {
				attempts = append(attempts, map[string]any{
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
		aRows.Close()
	}

	acc := map[string]map[string]any{
		"LP": {"answered": 0, "correct": 0, "pct": 0.0},
		"PS": {"answered": 0, "correct": 0, "pct": 0.0},
		"CE": {"answered": 0, "correct": 0, "pct": 0.0},
	}
	if accRows, err := s.pool.Query(ctx, `
		SELECT q.discipline, COUNT(*) AS answered, COUNT(*) FILTER (WHERE a.is_correct) AS correct
		FROM quiz_answers a
		JOIN questions q ON q.id = a.question_id
		WHERE a.user_id = $1::uuid AND a.selected_index IS NOT NULL
		GROUP BY q.discipline
	`, uid); err == nil {
		for accRows.Next() {
			var d string
			var answered, correct int
			if accRows.Scan(&d, &answered, &correct) == nil {
				pct := 0.0
				if answered > 0 {
					pct = math.Round((float64(correct)/float64(answered))*1000) / 10
				}
				acc[d] = map[string]any{"answered": answered, "correct": correct, "pct": pct}
			}
		}
		accRows.Close()
	}

	// 6. Weak topics
	weakTopics := make([]map[string]any, 0, 10)
	if wRows, err := s.pool.Query(ctx, `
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
	`, uid); err == nil {
		for wRows.Next() {
			var id, d, title string
			var prio, answered, correct int
			if wRows.Scan(&id, &d, &title, &prio, &answered, &correct) == nil {
				pct := 0.0
				if answered > 0 {
					pct = math.Round((float64(correct)/float64(answered))*1000) / 10
				}
				weakTopics = append(weakTopics, map[string]any{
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
		wRows.Close()
	}

	// 7. Audio episodes (playlist + signed stream paths)
	audios, _ := s.listAudioEpisodes(ctx, "", "")
	if audios == nil {
		audios = []map[string]any{}
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
		"synced_at": now.Format(time.RFC3339),
		"user": map[string]any{
			"id":                 uid,
			"slug":               userSlug,
			"display_name":       displayName,
			"role":               role,
			"exam_date":          examDate.Format("2006-01-02"),
			"days_until_exam":    daysUntil,
			"daily_goal_minutes": dailyGoal,
		},
		"summary": map[string]any{
			"topics_total":           len(topics),
			"topics_with_sheet":      withSheet,
			"topics_completed":       topicsDone,
			"topics_in_progress":     topicsInProgress,
			"flashcards_due_today":   dueToday,
			"streak_days":            streak,
			"study_days_total":       studyDaysTotal,
			"study_days_week":        studyDaysWeek,
			"attempts_count":         attemptsCount,
			"accuracy_by_discipline": acc,
		},
		"topics":      topics,
		"questions":   questions,
		"flashcards":  flashcards,
		"attempts":    attempts,
		"weak_topics": weakTopics,
		"audios":      audios,
	})
}
