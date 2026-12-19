package httpapi

import (
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"math/big"
	"net/http"

	"github.com/Fernandes-Yuri/website-irma/backend/internal/auth"
)

//go:embed admin_overview.sql
var overviewSQL string

func (s *Server) requireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		if r.Context().Value(ctxUserRole) != "admin" {
			s.writeError(w, http.StatusForbidden, "FORBIDDEN", "Acesso exclusivo de administrador.")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleAdminOverview(w http.ResponseWriter, r *http.Request) {
	var result json.RawMessage
	if err := s.pool.QueryRow(r.Context(), overviewSQL).Scan(&result); err != nil {
		s.logger.Error("admin_overview", "err", err)
		s.writeError(w, 500, "INTERNAL_ERROR", "Não foi possível consultar os indicadores.")
		return
	}
	s.writeJSON(w, 200, result)
}

func (s *Server) handleStudentGoal(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Minutes int `json:"daily_goal_minutes"`
	}
	if s.readJSON(r, &req) != nil || req.Minutes < 10 || req.Minutes > 600 {
		s.writeError(w, 400, "INVALID_GOAL", "Informe de 10 a 600 minutos.")
		return
	}
	tag, err := s.pool.Exec(r.Context(), `
		UPDATE users SET daily_goal_minutes=$1, updated_at=now()
		WHERE slug=$2 AND role='student'`, req.Minutes, r.PathValue("slug"))
	if err != nil {
		s.writeError(w, 500, "INTERNAL_ERROR", "Erro ao atualizar a meta.")
		return
	}
	if tag.RowsAffected() == 0 {
		s.writeError(w, 404, "NOT_FOUND", "Estudante não encontrado.")
		return
	}
	s.writeJSON(w, 200, req)
}

func (s *Server) handleAdminAudioFactory(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	var (
		topicsTotal     int
		episodesActive  int
		quarantinedCnt  int
		totalCostUSD    float64
		todayCostUSD    float64
	)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM topics WHERE summary_md <> ''`).Scan(&topicsTotal)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM audio_episodes WHERE active = true`).Scan(&episodesActive)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM audio_factory_runs WHERE status = 'quarantined'`).Scan(&quarantinedCnt)
	_ = s.pool.QueryRow(ctx, `SELECT COALESCE(SUM(estimated_cost_usd), 0)::float8 FROM audio_factory_runs`).Scan(&totalCostUSD)
	_ = s.pool.QueryRow(ctx, `SELECT COALESCE(SUM(estimated_cost_usd), 0)::float8 FROM audio_factory_runs WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC')`).Scan(&todayCostUSD)

	runs := make([]map[string]any, 0, 20)
	if rows, err := s.pool.Query(ctx, `
		SELECT id, episode_id, topic_id, status, builder_model, auditor_model,
		       builder_attempts, auditor_rounds, factual_score, hallucination_risk,
		       sound_profile, polly_chars, estimated_cost_usd::float8, audit_summary,
		       error_message, created_at
		FROM audio_factory_runs
		ORDER BY created_at DESC LIMIT 20
	`); err == nil {
		for rows.Next() {
			var (
				id                                                                      int64
				epID, tid, status, bModel, aModel, risk, profile, summary, errMsg       string
				bAtt, aRnd, score, pChars                                               int
				cost                                                                    float64
				createdAt                                                               any
			)
			if rows.Scan(&id, &epID, &tid, &status, &bModel, &aModel, &bAtt, &aRnd, &score, &risk, &profile, &pChars, &cost, &summary, &errMsg, &createdAt) == nil {
				runs = append(runs, map[string]any{
					"id":                 id,
					"episode_id":         epID,
					"topic_id":           tid,
					"status":             status,
					"builder_model":      bModel,
					"auditor_model":      aModel,
					"builder_attempts":   bAtt,
					"auditor_rounds":     aRnd,
					"factual_score":      score,
					"hallucination_risk": risk,
					"sound_profile":      profile,
					"polly_chars":        pChars,
					"estimated_cost_usd": cost,
					"audit_summary":      summary,
					"error_message":      errMsg,
					"created_at":         createdAt,
				})
			}
		}
		rows.Close()
	}

	episodes := make([]map[string]any, 0, 60)
	if rows, err := s.pool.Query(ctx, `
		SELECT id, COALESCE(topic_id, ''), COALESCE(discipline, ''), title, voice,
		       duration_seconds, active, reviewed_by, reviewed_at
		FROM audio_episodes
		ORDER BY order_index ASC, id ASC
	`); err == nil {
		for rows.Next() {
			var (
				id, tid, disc, title, voice, revBy, revAt string
				dur                                       int
				active                                    bool
			)
			if rows.Scan(&id, &tid, &disc, &title, &voice, &dur, &active, &revBy, &revAt) == nil {
				episodes = append(episodes, map[string]any{
					"id":               id,
					"topic_id":         tid,
					"discipline":       disc,
					"title":            title,
					"voice":            voice,
					"duration_seconds": dur,
					"active":           active,
					"reviewed_by":      revBy,
					"reviewed_at":      revAt,
				})
			}
		}
		rows.Close()
	}

	s.writeJSON(w, 200, map[string]any{
		"summary": map[string]any{
			"topics_eligible": topicsTotal,
			"episodes_active": episodesActive,
			"quarantined":     quarantinedCnt,
			"total_cost_usd":  totalCostUSD,
			"today_cost_usd":  todayCostUSD,
		},
		"runs":     runs,
		"episodes": episodes,
	})
}

func (s *Server) handleAdminToggleAudio(w http.ResponseWriter, r *http.Request) {
	epID := r.PathValue("id")
	var active bool
	err := s.pool.QueryRow(r.Context(), `
		UPDATE audio_episodes SET active = NOT active, updated_at = now()
		WHERE id = $1
		RETURNING active
	`, epID).Scan(&active)
	if err != nil {
		s.writeError(w, 404, "NOT_FOUND", "Episódio não encontrado.")
		return
	}
	s.writeJSON(w, 200, map[string]any{"id": epID, "active": active})
}

func generateReadableTempPassword(length int) (string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
	out := make([]byte, length)
	max := big.NewInt(int64(len(alphabet)))
	for i := range out {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		out[i] = alphabet[n.Int64()]
	}
	return string(out), nil
}

func (s *Server) handleAdminResetStudentPassword(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	tempPw, err := generateReadableTempPassword(8)
	if err != nil {
		s.writeError(w, 500, "INTERNAL_ERROR", "Erro ao gerar senha temporária.")
		return
	}
	hash, err := auth.HashAccessCode(tempPw)
	if err != nil {
		s.writeError(w, 500, "INTERNAL_ERROR", "Erro ao proteger senha temporária.")
		return
	}
	var uid, displayName string
	err = s.pool.QueryRow(r.Context(), `
		UPDATE users SET access_code_hash = $1, updated_at = now()
		WHERE slug = $2 AND role = 'student'
		RETURNING id::text, display_name
	`, hash, slug).Scan(&uid, &displayName)
	if err != nil {
		s.writeError(w, 404, "NOT_FOUND", "Estudante não encontrado.")
		return
	}
	_, _ = s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE user_id = $1::uuid`, uid)
	s.writeJSON(w, 200, map[string]any{
		"slug":               slug,
		"display_name":       displayName,
		"temporary_password": tempPw,
	})
}

func (s *Server) handleAdminCleanupSessions(w http.ResponseWriter, r *http.Request) {
	tag, err := s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE expires_at <= now()`)
	if err != nil {
		s.writeError(w, 500, "INTERNAL_ERROR", "Erro ao limpar sessões expiradas.")
		return
	}
	s.writeJSON(w, 200, map[string]any{"removed": tag.RowsAffected()})
}
