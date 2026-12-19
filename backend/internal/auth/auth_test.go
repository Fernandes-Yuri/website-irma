package auth

import (
	"strings"
	"testing"
	"time"
)

func TestHashAndVerifyAccessCode(t *testing.T) {
	hash, err := HashAccessCode("enfermeira2027")
	if err != nil {
		t.Fatalf("hash failed: %v", err)
	}
	if !strings.HasPrefix(hash, "$2a$") {
		t.Fatalf("expected bcrypt hash prefix, got %q", hash[:8])
	}
	if !VerifyAccessCode("enfermeira2027", hash) {
		t.Fatal("expected valid access code to verify")
	}
	if VerifyAccessCode("errada", hash) {
		t.Fatal("expected invalid access code to fail")
	}
}

func TestNormalizeSlug(t *testing.T) {
	cases := map[string]string{
		"Irmã":        "irma",
		"  Ana Clara": "ana-clara",
		"enf_01":      "enf-01",
	}
	for in, want := range cases {
		if got := NormalizeSlug(in); got != want {
			t.Fatalf("NormalizeSlug(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestRateLimiter(t *testing.T) {
	rl := NewRateLimiter(2, time.Minute)
	if !rl.Allow("1.2.3.4") || !rl.Allow("1.2.3.4") {
		t.Fatal("expected first two requests to pass")
	}
	if rl.Allow("1.2.3.4") {
		t.Fatal("expected third request to be rate-limited")
	}
}
