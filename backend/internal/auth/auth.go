package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode"

	"golang.org/x/crypto/argon2"
	"golang.org/x/crypto/bcrypt"
	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

const (
	bcryptCost          = 12
	defaultMaxKeys      = 10000
	defaultMaxHashSlots = 3
	defaultHashWait     = 250 * time.Millisecond
)

var hashSem = make(chan struct{}, defaultMaxHashSlots)

// AcquireHashSlot limits concurrent bcrypt operations so auth floods cannot
// saturate all CPU cores on small instances (e.g. t4g.micro).
func AcquireHashSlot(ctx context.Context) (func(), bool) {
	select {
	case hashSem <- struct{}{}:
		return func() { <-hashSem }, true
	default:
	}

	timer := time.NewTimer(defaultHashWait)
	defer timer.Stop()

	select {
	case hashSem <- struct{}{}:
		return func() { <-hashSem }, true
	case <-timer.C:
		return nil, false
	case <-ctx.Done():
		return nil, false
	}
}

// HashAccessCode hashes a password/access code using bcrypt (cost 12).
func HashAccessCode(code string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(code), bcryptCost)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// VerifyAccessCode verifies bcrypt ($2a$/$2b$/$2y$) and legacy argon2id$ hashes.
func VerifyAccessCode(code, encoded string) bool {
	if strings.HasPrefix(encoded, "$2a$") || strings.HasPrefix(encoded, "$2b$") || strings.HasPrefix(encoded, "$2y$") {
		return bcrypt.CompareHashAndPassword([]byte(encoded), []byte(code)) == nil
	}
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[0] != "argon2id" {
		return false
	}
	var t, m uint32
	var p uint8
	if _, err := fmt.Sscanf(parts[1]+" "+parts[2]+" "+parts[3], "%d %d %d", &t, &m, &p); err != nil {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	expected, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil {
		return false
	}
	computed := argon2.IDKey([]byte(code), salt, t, m, p, uint32(len(expected)))
	return subtle.ConstantTimeCompare(computed, expected) == 1
}

func GenerateSessionToken() (plain string, hash string, err error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}
	plain = "est_" + hex.EncodeToString(buf)
	return plain, HashToken(plain), nil
}

func HashToken(plain string) string {
	sum := sha256.Sum256([]byte(plain))
	return hex.EncodeToString(sum[:])
}

// NormalizeSlug turns a display name or slug ("Ingrid", "Irmã") into a clean lowercase slug.
func NormalizeSlug(raw string) string {
	t := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	cleaned, _, err := transform.String(t, strings.TrimSpace(strings.ToLower(raw)))
	if err != nil {
		cleaned = strings.TrimSpace(strings.ToLower(raw))
	}
	var b strings.Builder
	lastDash := false
	for _, r := range cleaned {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			lastDash = false
		case r == ' ' || r == '-' || r == '_':
			if b.Len() > 0 && !lastDash {
				b.WriteByte('-')
				lastDash = true
			}
		}
	}
	return strings.TrimRight(b.String(), "-")
}

// RateLimiter limits requests per key within a rolling window with bounded memory.
type RateLimiter struct {
	mu        sync.Mutex
	max       int
	maxKeys   int
	window    time.Duration
	sweepEver time.Duration
	lastSweep time.Time
	buckets   map[string][]time.Time
}

func NewRateLimiter(max int, window time.Duration) *RateLimiter {
	return NewRateLimiterWithMaxKeys(max, window, defaultMaxKeys)
}

func NewRateLimiterWithMaxKeys(max int, window time.Duration, maxKeys int) *RateLimiter {
	if maxKeys < 1 {
		maxKeys = defaultMaxKeys
	}
	sweepEvery := window
	if sweepEvery > time.Minute {
		sweepEvery = time.Minute
	}
	if sweepEvery < time.Second {
		sweepEvery = time.Second
	}
	return &RateLimiter{
		max:       max,
		maxKeys:   maxKeys,
		window:    window,
		sweepEver: sweepEvery,
		lastSweep: time.Now(),
		buckets:   make(map[string][]time.Time),
	}
}

func (rl *RateLimiter) pruneLocked(now time.Time) {
	cutoff := now.Add(-rl.window)
	for k, hits := range rl.buckets {
		kept := hits[:0]
		for _, ts := range hits {
			if ts.After(cutoff) {
				kept = append(kept, ts)
			}
		}
		if len(kept) == 0 {
			delete(rl.buckets, k)
		} else {
			rl.buckets[k] = kept
		}
	}
	rl.lastSweep = now
}

func (rl *RateLimiter) Allow(key string) bool {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := time.Now()
	if now.Sub(rl.lastSweep) >= rl.sweepEver {
		rl.pruneLocked(now)
	}

	cutoff := now.Add(-rl.window)
	hits, exists := rl.buckets[key]
	if !exists && len(rl.buckets) >= rl.maxKeys {
		// Reclaim expired keys once before failing closed under spoofed-IP floods.
		rl.pruneLocked(now)
		if len(rl.buckets) >= rl.maxKeys {
			return false
		}
	}

	kept := hits[:0]
	for _, ts := range hits {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= rl.max {
		rl.buckets[key] = kept
		return false
	}
	rl.buckets[key] = append(kept, now)
	return true
}

func (rl *RateLimiter) Len() int {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	return len(rl.buckets)
}
