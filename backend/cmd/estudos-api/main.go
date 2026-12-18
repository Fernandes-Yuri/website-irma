package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/Fernandes-Yuri/website-irma/backend/internal/auth"
	"github.com/Fernandes-Yuri/website-irma/backend/internal/config"
	"github.com/Fernandes-Yuri/website-irma/backend/internal/db"
	"github.com/Fernandes-Yuri/website-irma/backend/internal/httpapi"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}

	cmd := os.Args[1]
	args := os.Args[2:]

	cfg, err := config.Load()
	if err != nil {
		logger.Error("config_error", "err", err)
		os.Exit(1)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	cancel()
	if err != nil {
		logger.Error("db_connect_error", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	switch cmd {
	case "migrate":
		mCtx, mCancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer mCancel()
		if err := db.RunMigrations(mCtx, pool); err != nil {
			logger.Error("migrate_error", "err", err)
			os.Exit(1)
		}
		logger.Info("migrations_applied")

	case "seed":
		fs := flag.NewFlagSet("seed", flag.ExitOnError)
		contentDir := fs.String("content-dir", "/opt/estudos-irma/content", "Directory containing topics/, questions/, flashcards/")
		_ = fs.Parse(args)

		sCtx, sCancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer sCancel()
		if err := db.RunMigrations(sCtx, pool); err != nil {
			logger.Error("migrate_error", "err", err)
			os.Exit(1)
		}
		tN, qN, fN, err := db.SeedContent(sCtx, pool, *contentDir)
		if err != nil {
			logger.Error("seed_error", "err", err)
			os.Exit(1)
		}
		logger.Info("seed_complete", "topics", tN, "questions", qN, "flashcards", fN)

	case "create-user":
		fs := flag.NewFlagSet("create-user", flag.ExitOnError)
		slugFlag := fs.String("slug", "", "Short identifier (ex: ingrid, admin)")
		nameFlag := fs.String("name", "", "Display name")
		roleFlag := fs.String("role", "student", "Role: student | admin")
		codeFlag := fs.String("code", "", "Access code/password (or set ACCESS_CODE env)")
		hashFlag := fs.String("bcrypt-hash", "", "Optional precomputed bcrypt hash (or set BCRYPT_HASH env)")
		goalFlag := fs.Int("goal", 60, "Daily study goal in minutes")
		_ = fs.Parse(args)

		name := strings.TrimSpace(*nameFlag)
		slug := auth.NormalizeSlug(*slugFlag)
		if slug == "" && name != "" {
			slug = auth.NormalizeSlug(name)
		}
		if name == "" {
			name = slug
		}
		role := strings.TrimSpace(*roleFlag)
		if role != "student" && role != "admin" {
			fmt.Fprintln(os.Stderr, "Role invalida: use student ou admin")
			os.Exit(2)
		}

		hash := strings.TrimSpace(*hashFlag)
		if hash == "" {
			hash = strings.TrimSpace(os.Getenv("BCRYPT_HASH"))
		}
		if hash == "" {
			code := strings.TrimSpace(*codeFlag)
			if code == "" {
				code = strings.TrimSpace(os.Getenv("ACCESS_CODE"))
			}
			if slug == "" || code == "" {
				fmt.Fprintln(os.Stderr, "Uso: estudos-api create-user --slug <id> --name <nome> --role <student|admin> --code <senha>")
				os.Exit(2)
			}
			var err error
			hash, err = auth.HashAccessCode(code)
			if err != nil {
				logger.Error("hash_error", "err", err)
				os.Exit(1)
			}
		} else if slug == "" {
			fmt.Fprintln(os.Stderr, "Slug obrigatorio")
			os.Exit(2)
		}

		uCtx, uCancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer uCancel()
		if err := db.RunMigrations(uCtx, pool); err != nil {
			logger.Error("migrate_error", "err", err)
			os.Exit(1)
		}
		var uid string
		err = pool.QueryRow(uCtx, `
			INSERT INTO users (slug, display_name, role, access_code_hash, daily_goal_minutes)
			VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (slug) DO UPDATE SET
				display_name       = EXCLUDED.display_name,
				role               = EXCLUDED.role,
				access_code_hash   = EXCLUDED.access_code_hash,
				daily_goal_minutes = EXCLUDED.daily_goal_minutes,
				updated_at         = now()
			RETURNING id::text
		`, slug, name, role, hash, *goalFlag).Scan(&uid)
		if err != nil {
			logger.Error("create_user_error", "err", err)
			os.Exit(1)
		}
		logger.Info("user_ready", "id", uid, "slug", slug, "display_name", name, "role", role)

	case "serve":
		mCtx, mCancel := context.WithTimeout(context.Background(), 30*time.Second)
		if err := db.RunMigrations(mCtx, pool); err != nil {
			mCancel()
			logger.Error("migrate_error", "err", err)
			os.Exit(1)
		}
		mCancel()

		api := httpapi.NewServer(pool, cfg, logger)
		srv := &http.Server{
			Addr:              cfg.ListenAddr,
			Handler:           api.Handler(),
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       15 * time.Second,
			WriteTimeout:      20 * time.Second,
			IdleTimeout:       60 * time.Second,
		}

		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

		go func() {
			logger.Info("server_starting", "addr", cfg.ListenAddr)
			if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				logger.Error("server_error", "err", err)
				os.Exit(1)
			}
		}()

		<-sigCh
		logger.Info("server_shutting_down")
		shCtx, shCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer shCancel()
		_ = srv.Shutdown(shCtx)

	default:
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "Subcomandos: serve | migrate | seed | create-user")
}
