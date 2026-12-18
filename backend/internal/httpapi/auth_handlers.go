package httpapi

import (
	"errors"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Fernandes-Yuri/website-irma/backend/internal/auth"
)

type loginRequest struct {
	Slug        string `json:"slug"`
	Name        string `json:"name"`
	AccessCode  string `json:"access_code"`
	Password    string `json:"password"`
	DeviceLabel string `json:"device_label"`
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	if !s.loginLim.Allow(ip) {
		s.writeError(w, http.StatusTooManyRequests, "RATE_LIMITED", "Muitas tentativas. Aguarde alguns minutos.")
		return
	}

	var req loginRequest
	if err := s.readJSON(r, &req); err != nil {
		s.writeError(w, http.StatusBadRequest, "INVALID_JSON", "Corpo JSON invalido.")
		return
	}

	identifier := strings.TrimSpace(req.Slug)
	if identifier == "" {
		identifier = strings.TrimSpace(req.Name)
	}
	slug := auth.NormalizeSlug(identifier)
	code := strings.TrimSpace(req.AccessCode)
	if code == "" {
		code = strings.TrimSpace(req.Password)
	}
	if slug == "" || code == "" {
		s.writeError(w, http.StatusBadRequest, "MISSING_FIELDS", "Informe o nome/ID e a senha.")
		return
	}

	var (
		userID      string
		userSlug    string
		displayName string
		role        string
		codeHash    string
		examDate    time.Time
		dailyGoal   int
	)
	err := s.pool.QueryRow(r.Context(), `
		SELECT id::text, slug, display_name, role, access_code_hash, exam_date, daily_goal_minutes
		FROM users
		WHERE slug = $1 OR lower(display_name) = lower($2)
		LIMIT 1
	`, slug, identifier).Scan(&userID, &userSlug, &displayName, &role, &codeHash, &examDate, &dailyGoal)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !auth.VerifyAccessCode(code, codeHash)) {
		s.writeError(w, http.StatusUnauthorized, "INVALID_CREDENTIALS", "Nome ou codigo de acesso incorreto.")
		return
	}
	if err != nil {
		s.logger.Error("login_db_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro interno ao autenticar.")
		return
	}

	plainToken, tokenHash, err := auth.GenerateSessionToken()
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao gerar sessao.")
		return
	}
	expiresAt := time.Now().UTC().Add(time.Duration(s.cfg.SessionTTLDays) * 24 * time.Hour)
	device := strings.TrimSpace(req.DeviceLabel)
	if len(device) > 80 {
		device = device[:80]
	}

	if _, err := s.pool.Exec(r.Context(), `
		INSERT INTO sessions (user_id, token_hash, device_label, expires_at)
		VALUES ($1::uuid, $2, $3, $4)
	`, userID, tokenHash, device, expiresAt); err != nil {
		s.logger.Error("session_insert_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao salvar sessao.")
		return
	}

	s.writeJSON(w, http.StatusCreated, map[string]any{
		"token":      plainToken,
		"expires_at": expiresAt.Format(time.RFC3339),
		"user": map[string]any{
			"id":                 userID,
			"slug":               userSlug,
			"display_name":       displayName,
			"role":               role,
			"exam_date":          examDate.Format("2006-01-02"),
			"daily_goal_minutes": dailyGoal,
		},
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	sid := currentSessionID(r)
	_, _ = s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE id = $1::uuid`, sid)
	s.writeJSON(w, http.StatusOK, map[string]any{"status": "logged_out"})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	ctx := r.Context()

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

	var topicsTotal, topicsDone, topicsInProgress int
	_ = s.pool.QueryRow(ctx, `
		SELECT
			COUNT(*) AS total,
			COUNT(*) FILTER (WHERE COALESCE(tp.status, 'nao_iniciado') IN ('revisado', 'dominado')) AS done,
			COUNT(*) FILTER (WHERE tp.status = 'estudando') AS in_progress
		FROM topics t
		LEFT JOIN topic_progress tp ON tp.topic_id = t.id AND tp.user_id = $1::uuid
	`, uid).Scan(&topicsTotal, &topicsDone, &topicsInProgress)

	var flashcardsDue int
	_ = s.pool.QueryRow(ctx, `
		SELECT COUNT(*)
		FROM flashcards f
		LEFT JOIN flashcard_reviews fr ON fr.flashcard_id = f.id AND fr.user_id = $1::uuid
		WHERE f.active = true AND (fr.due_at IS NULL OR fr.due_at <= now())
	`, uid).Scan(&flashcardsDue)

	var attemptsCount int
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM quiz_attempts WHERE user_id = $1::uuid`, uid).Scan(&attemptsCount)

	// Consecutive study days streak
	streak := 0
	rows, err := s.pool.Query(ctx, `
		SELECT study_date FROM study_daily_logs
		WHERE user_id = $1::uuid AND (minutes_studied > 0 OR questions_answered > 0 OR flashcards_reviewed > 0)
		ORDER BY study_date DESC
		LIMIT 60
	`, uid)
	if err == nil {
		defer rows.Close()
		today := time.Now().UTC().Truncate(24 * time.Hour)
		expected := today
		first := true
		for rows.Next() {
			var d time.Time
			if scanErr := rows.Scan(&d); scanErr != nil {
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
	}

	// Accuracy by discipline
	acc := map[string]map[string]any{
		"LP": {"answered": 0, "correct": 0, "pct": 0.0},
		"PS": {"answered": 0, "correct": 0, "pct": 0.0},
		"CE": {"answered": 0, "correct": 0, "pct": 0.0},
	}
	accRows, err := s.pool.Query(ctx, `
		SELECT q.discipline, COUNT(*) AS answered, COUNT(*) FILTER (WHERE a.is_correct) AS correct
		FROM quiz_answers a
		JOIN questions q ON q.id = a.question_id
		WHERE a.user_id = $1::uuid AND a.selected_index IS NOT NULL
		GROUP BY q.discipline
	`, uid)
	if err == nil {
		defer accRows.Close()
		for accRows.Next() {
			var disc string
			var answered, correct int
			if scanErr := accRows.Scan(&disc, &answered, &correct); scanErr == nil {
				pct := 0.0
				if answered > 0 {
					pct = math.Round((float64(correct)/float64(answered))*1000) / 10
				}
				acc[disc] = map[string]any{"answered": answered, "correct": correct, "pct": pct}
			}
		}
	}

	s.writeJSON(w, http.StatusOK, map[string]any{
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
			"topics_total":           topicsTotal,
			"topics_completed":       topicsDone,
			"topics_in_progress":     topicsInProgress,
			"flashcards_due_today":   flashcardsDue,
			"streak_days":            streak,
			"attempts_count":         attemptsCount,
			"accuracy_by_discipline": acc,
		},
	})
}
