package httpapi

import (
	_ "embed"
	"encoding/json"
	"net/http"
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
