package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Fernandes-Yuri/website-irma/backend/internal/auth"
	"github.com/Fernandes-Yuri/website-irma/backend/internal/config"
)

type ctxKey string

const (
	ctxUserRole  ctxKey = "role"
	ctxUserID    ctxKey = "user_id"
	ctxSessionID ctxKey = "session_id"
)

type Server struct {
	pool      *pgxpool.Pool
	cfg       config.Config
	logger    *slog.Logger
	loginLim  *auth.RateLimiter
	regLim    *auth.RateLimiter
	originSet map[string]struct{}
	mux       *http.ServeMux
}

func NewServer(pool *pgxpool.Pool, cfg config.Config, logger *slog.Logger) *Server {
	origins := make(map[string]struct{}, len(cfg.CORSOrigins))
	for _, o := range cfg.CORSOrigins {
		origins[o] = struct{}{}
	}
	s := &Server{
		pool:      pool,
		cfg:       cfg,
		logger:    logger,
		loginLim:  auth.NewRateLimiter(15, 15*time.Minute),
		regLim:    auth.NewRateLimiter(8, time.Hour),
		originSet: origins,
		mux:       http.NewServeMux(),
	}
	s.routes()
	return s
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /healthz", s.handleHealthz)
	s.mux.HandleFunc("POST /v1/auth/session", s.handleLogin)
	s.mux.HandleFunc("POST /v1/auth/register", s.handleRegister)

	// Authenticated routes
	s.mux.Handle("PUT /v1/auth/password", s.requireAuth(http.HandlerFunc(s.handleChangePassword)))
	s.mux.Handle("GET /v1/admin/overview", s.requireAuth(s.requireAdmin(http.HandlerFunc(s.handleAdminOverview))))
	s.mux.Handle("PUT /v1/admin/students/{slug}/goal", s.requireAuth(s.requireAdmin(http.HandlerFunc(s.handleStudentGoal))))
	s.mux.Handle("POST /v1/admin/students/{slug}/reset-password", s.requireAuth(s.requireAdmin(http.HandlerFunc(s.handleAdminResetStudentPassword))))
	s.mux.Handle("POST /v1/admin/sessions/cleanup", s.requireAuth(s.requireAdmin(http.HandlerFunc(s.handleAdminCleanupSessions))))
	s.mux.Handle("GET /v1/admin/audio-factory", s.requireAuth(s.requireAdmin(http.HandlerFunc(s.handleAdminAudioFactory))))
	s.mux.Handle("POST /v1/admin/audios/{id}/toggle", s.requireAuth(s.requireAdmin(http.HandlerFunc(s.handleAdminToggleAudio))))
	s.mux.Handle("DELETE /v1/auth/session", s.requireAuth(http.HandlerFunc(s.handleLogout)))
	s.mux.Handle("GET /v1/me", s.requireAuth(http.HandlerFunc(s.handleMe)))
	s.mux.Handle("GET /v1/sync/bootstrap", s.requireAuth(http.HandlerFunc(s.handleSyncBootstrap)))

	s.mux.Handle("GET /v1/topics", s.requireAuth(http.HandlerFunc(s.handleListTopics)))
	s.mux.Handle("GET /v1/topics/{topicId}", s.requireAuth(http.HandlerFunc(s.handleGetTopic)))
	s.mux.Handle("PUT /v1/topics/{topicId}/progress", s.requireAuth(http.HandlerFunc(s.handleUpsertTopicProgress)))

	s.mux.Handle("POST /v1/quizzes/generate", s.requireAuth(http.HandlerFunc(s.handleGenerateQuiz)))
	s.mux.Handle("POST /v1/quizzes/attempts", s.requireAuth(http.HandlerFunc(s.handleSaveQuizAttempt)))
	s.mux.Handle("GET /v1/quizzes/attempts", s.requireAuth(http.HandlerFunc(s.handleListQuizAttempts)))
	s.mux.Handle("GET /v1/quizzes/attempts/{id}", s.requireAuth(http.HandlerFunc(s.handleGetQuizAttempt)))
	s.mux.Handle("GET /v1/analytics/weak-topics", s.requireAuth(http.HandlerFunc(s.handleWeakTopics)))

	s.mux.Handle("GET /v1/flashcards/due", s.requireAuth(http.HandlerFunc(s.handleDueFlashcards)))
	s.mux.Handle("POST /v1/flashcards/{id}/review", s.requireAuth(http.HandlerFunc(s.handleReviewFlashcard)))

	s.mux.Handle("GET /v1/audios", s.requireAuth(http.HandlerFunc(s.handleListAudios)))
	s.mux.HandleFunc("GET /v1/audios/{id}/stream", s.handleStreamAudio)
}

func (s *Server) Handler() http.Handler {
	return s.corsMiddleware(s.logMiddleware(s.mux))
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := strings.TrimRight(r.Header.Get("Origin"), "/")
		if origin != "" {
			if _, ok := s.originSet[origin]; ok {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				w.Header().Set("Access-Control-Max-Age", "600")
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (s *Server) logMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		s.logger.Info("http_request",
			"method", r.Method,
			"path", r.URL.Path,
			"status", rec.status,
			"ms", time.Since(start).Milliseconds(),
		)
	})
}

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hdr := strings.TrimSpace(r.Header.Get("Authorization"))
		if !strings.HasPrefix(strings.ToLower(hdr), "bearer ") {
			s.writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Token de sessao ausente.")
			return
		}
		token := strings.TrimSpace(hdr[7:])
		if token == "" {
			s.writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Token de sessao vazio.")
			return
		}
		tokenHash := auth.HashToken(token)

		var sessionID, userID, role string
		err := s.pool.QueryRow(r.Context(), `
			SELECT s.id::text, s.user_id::text, u.role
			FROM sessions s JOIN users u ON u.id = s.user_id
			WHERE token_hash = $1 AND expires_at > now()
		`, tokenHash).Scan(&sessionID, &userID, &role)
		if errors.Is(err, pgx.ErrNoRows) {
			s.writeError(w, http.StatusUnauthorized, "SESSION_EXPIRED", "Sessao invalida ou expirada. Entre novamente.")
			return
		}
		if err != nil {
			s.logger.Error("auth_lookup_failed", "err", err)
			s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao validar sessao.")
			return
		}

		// Best-effort last_seen update
		_, _ = s.pool.Exec(r.Context(), `UPDATE sessions SET last_seen_at = now() WHERE id = $1::uuid`, sessionID)

		ctx := context.WithValue(r.Context(), ctxUserID, userID)
		ctx = context.WithValue(ctx, ctxUserRole, role)
		ctx = context.WithValue(ctx, ctxSessionID, sessionID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func currentUserID(r *http.Request) string {
	v, _ := r.Context().Value(ctxUserID).(string)
	return v
}

func currentSessionID(r *http.Request) string {
	v, _ := r.Context().Value(ctxSessionID).(string)
	return v
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		parts := strings.Split(xff, ",")
		if ip := strings.TrimSpace(parts[0]); ip != "" {
			return ip
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	dbStatus := "ok"
	code := http.StatusOK
	if err := s.pool.Ping(ctx); err != nil {
		dbStatus = "error"
		code = http.StatusServiceUnavailable
	}
	s.writeJSON(w, code, map[string]any{
		"status": "ok",
		"db":     dbStatus,
		"time":   time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) readJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	lim := io.LimitReader(r.Body, 1<<20) // 1 MiB max
	dec := json.NewDecoder(lim)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	return nil
}

func (s *Server) writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *Server) writeError(w http.ResponseWriter, status int, code, msg string) {
	s.writeJSON(w, status, map[string]any{
		"error": map[string]any{
			"code":    code,
			"message": msg,
		},
	})
}
