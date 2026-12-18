package httpapi

import (
	"strconv"
	"testing"
	"time"
)

func TestMediaStreamHMAC(t *testing.T) {
	now := time.Date(2026, 12, 18, 22, 0, 0, 0, time.UTC)
	exp := now.Add(time.Hour).Unix()
	sig := signMediaStream("super-secret", "ep-01-edital", exp)

	if !verifyMediaStream("super-secret", "ep-01-edital", strconv.FormatInt(exp, 10), sig, now) {
		t.Fatal("expected valid HMAC media token to verify")
	}
	if verifyMediaStream("super-secret", "ep-02-other", strconv.FormatInt(exp, 10), sig, now) {
		t.Fatal("expected mismatched episode id to fail")
	}
	if verifyMediaStream("super-secret", "ep-01-edital", strconv.FormatInt(exp, 10), sig, now.Add(2*time.Hour)) {
		t.Fatal("expected expired token to fail")
	}
}
