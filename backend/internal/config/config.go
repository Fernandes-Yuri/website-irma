package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	DatabaseURL     string
	ListenAddr      string
	CORSOrigins     []string
	SessionTTLDays  int
	AudioDir        string
	MediaSignSecret string
}

func Load() (Config, error) {
	dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if dbURL == "" {
		return Config{}, fmt.Errorf("DATABASE_URL is required")
	}

	addr := strings.TrimSpace(os.Getenv("LISTEN_ADDR"))
	if addr == "" {
		port := strings.TrimSpace(os.Getenv("PORT"))
		if port == "" {
			port = "8080"
		}
		addr = "127.0.0.1:" + port
	}

	originsEnv := strings.TrimSpace(os.Getenv("CORS_ORIGINS"))
	if originsEnv == "" {
		originsEnv = "https://enfermeira.web.app,https://enfermeira.firebaseapp.com,https://enfermeira-sms-jandira.web.app,https://website-irma-indol.vercel.app,http://localhost:3000,http://localhost:8000,http://127.0.0.1:8000"
	}
	var origins []string
	for _, o := range strings.Split(originsEnv, ",") {
		o = strings.TrimSpace(strings.TrimRight(o, "/"))
		if o != "" {
			origins = append(origins, o)
		}
	}

	ttlDays := 30
	if raw := strings.TrimSpace(os.Getenv("SESSION_TTL_DAYS")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 1 && n <= 365 {
			ttlDays = n
		}
	}

	audioDir := strings.TrimSpace(os.Getenv("AUDIO_DIR"))
	if audioDir == "" {
		audioDir = "/var/lib/estudos-irma/audios"
	}

	mediaSecret := strings.TrimSpace(os.Getenv("MEDIA_SIGN_SECRET"))
	if mediaSecret == "" {
		// Deterministic fallback derived from DATABASE_URL if env not explicitly set
		mediaSecret = dbURL
	}

	return Config{
		DatabaseURL:     dbURL,
		ListenAddr:      addr,
		CORSOrigins:     origins,
		SessionTTLDays:  ttlDays,
		AudioDir:        audioDir,
		MediaSignSecret: mediaSecret,
	}, nil
}
