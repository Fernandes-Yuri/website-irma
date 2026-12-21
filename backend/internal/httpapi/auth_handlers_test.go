package httpapi

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Fernandes-Yuri/website-irma/backend/internal/auth"
)

func TestValidateDisplayNameAndSlug(t *testing.T) {
	name, slug, errMsg := validateDisplayNameAndSlug("  Ana Paula  ")
	if errMsg != "" || name != "Ana Paula" || slug != "ana-paula" {
		t.Fatalf("expected Ana Paula / ana-paula, got %q / %q (err=%q)", name, slug, errMsg)
	}

	for _, bad := range []string{"", "A", "admin", "Administrador", "ROOT", "suporte", "   "} {
		if _, _, msg := validateDisplayNameAndSlug(bad); msg == "" {
			t.Fatalf("expected error for name %q, got empty", bad)
		}
	}
}

func TestValidatePassword(t *testing.T) {
	if msg := validatePassword("12345"); msg == "" {
		t.Fatalf("expected short password error")
	}
	if msg := validatePassword(strings.Repeat("a", 73)); msg == "" {
		t.Fatalf("expected >72 bytes password error")
	}
	if msg := validatePassword("minhaSenha123"); msg != "" {
		t.Fatalf("expected valid password, got %q", msg)
	}
}

func TestExtractClientIP(t *testing.T) {
	cases := []struct {
		name       string
		remoteAddr string
		xff        string
		want       string
	}{
		{
			name:       "untrusted peer ignores spoofed XFF",
			remoteAddr: "203.0.113.10:54321",
			xff:        "1.2.3.4",
			want:       "203.0.113.10",
		},
		{
			name:       "loopback IPv4 uses right-most valid XFF",
			remoteAddr: "127.0.0.1:40000",
			xff:        "1.1.1.1, 198.51.100.22",
			want:       "198.51.100.22",
		},
		{
			name:       "loopback IPv6 skips invalid trailing XFF entry",
			remoteAddr: "[::1]:40000",
			xff:        "198.51.100.5, not-an-ip",
			want:       "198.51.100.5",
		},
		{
			name:       "loopback without XFF returns loopback",
			remoteAddr: "127.0.0.1:40000",
			xff:        "",
			want:       "127.0.0.1",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := extractClientIP(tc.remoteAddr, tc.xff); got != tc.want {
				t.Fatalf("extractClientIP(%q, %q) = %q, want %q", tc.remoteAddr, tc.xff, got, tc.want)
			}
		})
	}
}

func TestRateLimitAndInFlightMiddlewares(t *testing.T) {
	s := &Server{
		logger:    slog.New(slog.NewJSONHandler(io.Discard, nil)),
		globalLim: auth.NewRateLimiter(1, time.Minute),
		inFlight:  make(chan struct{}, 1),
	}
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	wrapped := s.rateLimitMiddleware(okHandler)
	req1 := httptest.NewRequest(http.MethodGet, "/v1/me", nil)
	req1.RemoteAddr = "203.0.113.9:1234"
	rec1 := httptest.NewRecorder()
	wrapped.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusOK {
		t.Fatalf("expected 200 on first request, got %d", rec1.Code)
	}

	req2 := httptest.NewRequest(http.MethodGet, "/v1/me", nil)
	req2.RemoteAddr = "203.0.113.9:1234"
	rec2 := httptest.NewRecorder()
	wrapped.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on second request, got %d", rec2.Code)
	}
	if rec2.Header().Get("Retry-After") == "" {
		t.Fatal("expected Retry-After header on 429")
	}

	// Fill in-flight slot and verify 503 load shedding
	s.inFlight <- struct{}{}
	busyWrapped := s.maxInFlightMiddleware(okHandler)
	recBusy := httptest.NewRecorder()
	busyWrapped.ServeHTTP(recBusy, httptest.NewRequest(http.MethodGet, "/v1/me", nil))
	if recBusy.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when inFlight is full, got %d", recBusy.Code)
	}
	if recBusy.Header().Get("Retry-After") == "" {
		t.Fatal("expected Retry-After header on 503")
	}
	<-s.inFlight

	// OPTIONS bypasses load shedding
	recOpt := httptest.NewRecorder()
	busyWrapped.ServeHTTP(recOpt, httptest.NewRequest(http.MethodOptions, "/v1/me", nil))
	if recOpt.Code != http.StatusOK {
		t.Fatalf("expected 200 on OPTIONS, got %d", recOpt.Code)
	}
}

func TestReadJSONWithLimit(t *testing.T) {
	s := &Server{}
	oversized := `{"name":"` + strings.Repeat("a", authJSONLimit) + `"}`
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/session", strings.NewReader(oversized))
	rec := httptest.NewRecorder()
	var dst loginRequest
	if err := s.readJSONWithLimit(rec, req, &dst, authJSONLimit); err == nil {
		t.Fatal("expected error for oversized auth JSON payload")
	}
}
