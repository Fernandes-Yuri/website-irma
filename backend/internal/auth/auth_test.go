package auth

import (
	"context"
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

func TestRateLimiterMaxKeysAndPruning(t *testing.T) {
	rl := NewRateLimiterWithMaxKeys(1, 50*time.Millisecond, 2)
	if !rl.Allow("10.0.0.1") || !rl.Allow("10.0.0.2") {
		t.Fatal("expected first two distinct keys to pass")
	}
	if rl.Allow("10.0.0.3") {
		t.Fatal("expected third distinct key to fail closed while bucket map is full")
	}
	if rl.Len() != 2 {
		t.Fatalf("expected 2 tracked keys, got %d", rl.Len())
	}

	time.Sleep(70 * time.Millisecond)
	if !rl.Allow("10.0.0.3") {
		t.Fatal("expected expired keys to be pruned and new key allowed")
	}
	if rl.Len() != 1 {
		t.Fatalf("expected 1 tracked key after pruning, got %d", rl.Len())
	}
}

func TestAcquireHashSlot(t *testing.T) {
	releases := make([]func(), 0, defaultMaxHashSlots)
	for i := 0; i < defaultMaxHashSlots; i++ {
		rel, ok := AcquireHashSlot(context.Background())
		if !ok {
			t.Fatalf("expected slot %d to be acquired", i)
		}
		releases = append(releases, rel)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, ok := AcquireHashSlot(ctx); ok {
		t.Fatal("expected acquire to fail when all hash slots are busy")
	}

	for _, rel := range releases {
		rel()
	}
	rel, ok := AcquireHashSlot(context.Background())
	if !ok {
		t.Fatal("expected slot to be available after release")
	}
	rel()
}
