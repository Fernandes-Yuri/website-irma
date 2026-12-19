package httpapi

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const mediaTokenTTL = 24 * time.Hour

func signMediaStream(secret, episodeID string, expUnix int64) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = fmt.Fprintf(mac, "%s:%d", episodeID, expUnix)
	return hex.EncodeToString(mac.Sum(nil))
}

func verifyMediaStream(secret, episodeID, expStr, sig string, now time.Time) bool {
	expUnix, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil || expUnix < now.Unix() {
		return false
	}
	expected := signMediaStream(secret, episodeID, expUnix)
	return hmac.Equal([]byte(expected), []byte(sig))
}

func (s *Server) listAudioEpisodes(ctx context.Context, disc, topicID string) ([]map[string]any, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, topic_id, discipline, title, description, voice,
		       duration_seconds, file_name, file_size_bytes, order_index,
		       references_json, transcript, reviewed_by, reviewed_at
		FROM audio_episodes
		WHERE active = true
		  AND ($1 = '' OR discipline = $1)
		  AND ($2 = '' OR topic_id = $2)
		ORDER BY order_index ASC, id ASC
	`, disc, topicID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	exp := time.Now().UTC().Add(mediaTokenTTL).Unix()
	list := make([]map[string]any, 0, 20)
	for rows.Next() {
		var (
			id, title, desc, voice, fileName, transcript, reviewedBy, reviewedAt string
			tid, d                                                               *string
			durSec, orderIdx                                                     int
			fileSize                                                             int64
			refsRaw                                                              json.RawMessage
		)
		if err := rows.Scan(
			&id, &tid, &d, &title, &desc, &voice,
			&durSec, &fileName, &fileSize, &orderIdx,
			&refsRaw, &transcript, &reviewedBy, &reviewedAt,
		); err != nil {
			continue
		}
		sig := signMediaStream(s.cfg.MediaSignSecret, id, exp)
		list = append(list, map[string]any{
			"id":               id,
			"topic_id":         tid,
			"discipline":       d,
			"title":            title,
			"description":      desc,
			"voice":            voice,
			"duration_seconds": durSec,
			"file_size_bytes":  fileSize,
			"order_index":      orderIdx,
			"references":       refsRaw,
			"transcript":       transcript,
			"reviewed_by":      reviewedBy,
			"reviewed_at":      reviewedAt,
			"stream_path":      fmt.Sprintf("/v1/audios/%s/stream?exp=%d&sig=%s", id, exp, sig),
		})
	}
	return list, nil
}

func (s *Server) handleListAudios(w http.ResponseWriter, r *http.Request) {
	disc := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("discipline")))
	topicID := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("topic_id")))

	list, err := s.listAudioEpisodes(r.Context(), disc, topicID)
	if err != nil {
		s.logger.Error("list_audios_error", "err", err)
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao listar episodios de audio.")
		return
	}
	s.writeJSON(w, http.StatusOK, map[string]any{
		"count":  len(list),
		"audios": list,
	})
}

func (s *Server) handleStreamAudio(w http.ResponseWriter, r *http.Request) {
	epID := strings.TrimSpace(r.PathValue("id"))
	expStr := strings.TrimSpace(r.URL.Query().Get("exp"))
	sig := strings.TrimSpace(r.URL.Query().Get("sig"))

	if epID == "" || !verifyMediaStream(s.cfg.MediaSignSecret, epID, expStr, sig, time.Now().UTC()) {
		s.writeError(w, http.StatusUnauthorized, "INVALID_MEDIA_TOKEN", "Link de audio invalido ou expirado.")
		return
	}

	var fileName string
	err := s.pool.QueryRow(r.Context(), `
		SELECT file_name FROM audio_episodes WHERE id = $1 AND active = true
	`, epID).Scan(&fileName)
	if errors.Is(err, pgx.ErrNoRows) {
		s.writeError(w, http.StatusNotFound, "AUDIO_NOT_FOUND", "Episodio nao encontrado.")
		return
	}
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Erro ao buscar episodio.")
		return
	}

	// Prevent path traversal strictly
	cleanName := filepath.Base(fileName)
	if cleanName != fileName || cleanName == "." || cleanName == ".." {
		s.writeError(w, http.StatusBadRequest, "INVALID_FILE", "Arquivo de audio invalido.")
		return
	}
	fullPath := filepath.Join(s.cfg.AudioDir, cleanName)
	if _, err := os.Stat(fullPath); err != nil {
		s.writeError(w, http.StatusNotFound, "AUDIO_FILE_MISSING", "Arquivo de audio indisponivel no servidor.")
		return
	}

	w.Header().Set("Content-Type", "audio/mpeg")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("Accept-Ranges", "bytes")
	http.ServeFile(w, r, fullPath)
}
