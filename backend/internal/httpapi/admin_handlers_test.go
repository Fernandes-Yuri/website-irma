package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRequireAdmin(t *testing.T) {
	s := &Server{}
	handler := s.requireAdmin(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	for role, want := range map[string]int{"admin": 200, "student": 403, "": 403} {
		req := httptest.NewRequest("GET", "/v1/admin/overview?role=admin", nil)
		req.Header.Set("X-Role", "admin")
		req = req.WithContext(context.WithValue(req.Context(), ctxUserRole, role))
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != want || rec.Header().Get("Cache-Control") != "private, no-store" {
			t.Errorf("role %q: %d, want %d with no-store", role, rec.Code, want)
		}
	}
}
