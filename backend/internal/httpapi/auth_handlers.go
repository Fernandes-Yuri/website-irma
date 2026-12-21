package httpapi

import (
	"errors"
	"math"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/Fernandes-Yuri/website-irma/backend/internal/auth"
)

var reservedSlugs = map[string]struct{}{
	"admin":         {},
	"administrador": {},
	"root":          {},
	"sistema":       {},
	"system":        {},
	"suporte":       {},
	"support":       {},
	"moderador":     {},
	"staff":         {},
	"api":           {},
}

func validateDisplayNameAndSlug(raw string) (displayName, slug, errMsg string) {
	displayName = strings.TrimSpace(raw)
	n := utf8.RuneCountInString(displayName)
	if n < 2 || n > 40 {
		return "", "", "Informe um nome ou apelido entre 2 e 40 caracteres."
	}
	slug = auth.NormalizeSlug(displayName)
	if len(slug) < 2 || len(slug) > 36 {
		return "", "", "Use letras ou números válidos para o nome."
	}
	if _, bad := reservedSlugs[slug]; bad {
		return "", "", "Esse nome é reservado pelo sistema. Escolha outro."
	}
	return displayName, slug, ""
}

func validatePassword(pw string) string {
	n := utf8.RuneCountInString(pw)
	if n < 6 {
		return "A senha precisa ter pelo menos 6 caracteres."
	}
	if len(pw) > 72 {
		return "A senha deve ter no máximo 72 caracteres."
	}
	return ""
}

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
		w.Header().Set("Retry-After", "60")
		s.writeError(w, http.StatusTooManyRequests, "RATE_LIMITED", "Muitas tentativas. Aguarde alguns minutos.")
		return
	}

	var req loginRequest
	if err := s.readJSONWithLimit(w, r, &req, authJSONLimit); err != nil {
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
	if errors.Is(err, pgx.ErrNoRows) {
		s.writeError(w, http.StatusUnauthorized, "INVALID_CREDENTIALS", "Nome ou codigo de acesso incorreto.")
		return
	}
	if err != nil {
		s.logger.Error("login_db_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro interno ao autenticar.")
		return
	}
	releaseHash, ok := auth.AcquireHashSlot(r.Context())
	if !ok {
		w.Header().Set("Retry-After", "2")
		s.writeError(w, http.StatusServiceUnavailable, "SERVER_BUSY", "Servidor ocupado no momento. Tente novamente em instantes.")
		return
	}
	verified := auth.VerifyAccessCode(code, codeHash)
	releaseHash()
	if !verified {
		s.writeError(w, http.StatusUnauthorized, "INVALID_CREDENTIALS", "Nome ou codigo de acesso incorreto.")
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

type registerRequest struct {
	Name        string `json:"name"`
	Password    string `json:"password"`
	DeviceLabel string `json:"device_label"`
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	if !s.regLim.Allow(ip) {
		w.Header().Set("Retry-After", "300")
		s.writeError(w, http.StatusTooManyRequests, "RATE_LIMITED", "Muitos cadastros deste endereço. Tente novamente mais tarde.")
		return
	}

	var req registerRequest
	if err := s.readJSONWithLimit(w, r, &req, authJSONLimit); err != nil {
		s.writeError(w, http.StatusBadRequest, "INVALID_JSON", "Corpo JSON inválido.")
		return
	}

	displayName, slug, nameErr := validateDisplayNameAndSlug(req.Name)
	if nameErr != "" {
		s.writeError(w, http.StatusBadRequest, "INVALID_NAME", nameErr)
		return
	}
	pw := strings.TrimSpace(req.Password)
	if pwErr := validatePassword(pw); pwErr != "" {
		s.writeError(w, http.StatusBadRequest, "INVALID_PASSWORD", pwErr)
		return
	}

	ctx := r.Context()
	var exists int
	if err := s.pool.QueryRow(ctx, `
		SELECT 1 FROM users WHERE slug = $1 OR lower(display_name) = lower($2) LIMIT 1
	`, slug, displayName).Scan(&exists); err == nil {
		s.writeError(w, http.StatusConflict, "NAME_TAKEN", "Esse nome já está cadastrado. Escolha outro nome ou apelido (ex.: Maria S.).")
		return
	}

	releaseHash, ok := auth.AcquireHashSlot(ctx)
	if !ok {
		w.Header().Set("Retry-After", "2")
		s.writeError(w, http.StatusServiceUnavailable, "SERVER_BUSY", "Servidor ocupado no momento. Tente novamente em instantes.")
		return
	}
	hash, err := auth.HashAccessCode(pw)
	releaseHash()
	if err != nil {
		s.logger.Error("register_hash_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao proteger a senha.")
		return
	}

	var (
		userID    string
		examDate  time.Time
		dailyGoal int
	)
	err = s.pool.QueryRow(ctx, `
		INSERT INTO users (slug, display_name, role, access_code_hash, exam_date, daily_goal_minutes)
		VALUES ($1, $2, 'student', $3, '2027-02-21', 60)
		RETURNING id::text, exam_date, daily_goal_minutes
	`, slug, displayName, hash).Scan(&userID, &examDate, &dailyGoal)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			s.writeError(w, http.StatusConflict, "NAME_TAKEN", "Esse nome já está cadastrado. Escolha outro nome ou apelido.")
			return
		}
		s.logger.Error("register_insert_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Não foi possível concluir o cadastro.")
		return
	}

	plainToken, tokenHash, err := auth.GenerateSessionToken()
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao gerar sessão.")
		return
	}
	expiresAt := time.Now().UTC().Add(time.Duration(s.cfg.SessionTTLDays) * 24 * time.Hour)
	device := strings.TrimSpace(req.DeviceLabel)
	if len(device) > 80 {
		device = device[:80]
	}
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO sessions (user_id, token_hash, device_label, expires_at)
		VALUES ($1::uuid, $2, $3, $4)
	`, userID, tokenHash, device, expiresAt); err != nil {
		s.logger.Error("register_session_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Conta criada, mas erro ao iniciar sessão. Tente entrar.")
		return
	}

	s.writeJSON(w, http.StatusCreated, map[string]any{
		"token":      plainToken,
		"expires_at": expiresAt.Format(time.RFC3339),
		"user": map[string]any{
			"id":                 userID,
			"slug":               slug,
			"display_name":       displayName,
			"role":               "student",
			"exam_date":          examDate.Format("2006-01-02"),
			"daily_goal_minutes": dailyGoal,
		},
	})
}

type changePasswordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	if !s.pwLim.Allow(clientIP(r)) {
		w.Header().Set("Retry-After", "60")
		s.writeError(w, http.StatusTooManyRequests, "RATE_LIMITED", "Muitas tentativas de troca de senha. Aguarde alguns minutos.")
		return
	}

	uid := currentUserID(r)
	sid := currentSessionID(r)

	var req changePasswordRequest
	if err := s.readJSONWithLimit(w, r, &req, authJSONLimit); err != nil {
		s.writeError(w, http.StatusBadRequest, "INVALID_JSON", "Corpo JSON inválido.")
		return
	}

	cur := strings.TrimSpace(req.CurrentPassword)
	next := strings.TrimSpace(req.NewPassword)
	if cur == "" {
		s.writeError(w, http.StatusBadRequest, "MISSING_FIELDS", "Informe sua senha atual.")
		return
	}
	if pwErr := validatePassword(next); pwErr != "" {
		s.writeError(w, http.StatusBadRequest, "INVALID_PASSWORD", pwErr)
		return
	}

	ctx := r.Context()
	var currentHash string
	if err := s.pool.QueryRow(ctx, `SELECT access_code_hash FROM users WHERE id = $1::uuid`, uid).Scan(&currentHash); err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao consultar conta.")
		return
	}
	releaseVerify, ok := auth.AcquireHashSlot(ctx)
	if !ok {
		w.Header().Set("Retry-After", "2")
		s.writeError(w, http.StatusServiceUnavailable, "SERVER_BUSY", "Servidor ocupado no momento. Tente novamente em instantes.")
		return
	}
	curOK := auth.VerifyAccessCode(cur, currentHash)
	releaseVerify()
	if !curOK {
		s.writeError(w, http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Senha atual incorreta.")
		return
	}

	releaseHash, ok := auth.AcquireHashSlot(ctx)
	if !ok {
		w.Header().Set("Retry-After", "2")
		s.writeError(w, http.StatusServiceUnavailable, "SERVER_BUSY", "Servidor ocupado no momento. Tente novamente em instantes.")
		return
	}
	newHash, err := auth.HashAccessCode(next)
	releaseHash()
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao atualizar senha.")
		return
	}

	if _, err := s.pool.Exec(ctx, `
		UPDATE users SET access_code_hash = $1, updated_at = now() WHERE id = $2::uuid
	`, newHash, uid); err != nil {
		s.logger.Error("change_password_db_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao salvar nova senha.")
		return
	}

	// Revoga outras sessoes antigas, mantendo apenas o aparelho atual conectado
	_, _ = s.pool.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1::uuid AND id <> $2::uuid`, uid, sid)

	s.writeJSON(w, http.StatusOK, map[string]any{"status": "password_updated"})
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
