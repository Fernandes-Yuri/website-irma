package httpapi

import (
	"strings"
	"testing"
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
