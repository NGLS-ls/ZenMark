package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/gorilla/websocket"
)

type ServerConfig struct {
	ListenAddr   string
	DataDir      string
	Username     string
	PasswordHash string
	JWTSecret    []byte
	QuotaBytes   int64
	MaxDocBytes  int64
	MaxBlobBytes int64
	AllowOrigin  string
}

type SyncServer struct {
	cfg     ServerConfig
	store   *SyncStore
	hub     *wsHub
	limiter *loginRateLimiter
	mux     *http.ServeMux
}

func newSyncServer(cfg ServerConfig, store *SyncStore) *SyncServer {
	s := &SyncServer{
		cfg:     cfg,
		store:   store,
		hub:     newWsHub(),
		limiter: newLoginRateLimiter(12, 5*time.Minute),
		mux:     http.NewServeMux(),
	}
	s.registerRoutes()
	return s
}

func (s *SyncServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// CORS headers for Electron (file:// -> Origin: null), Capacitor (https://localhost), and Web
	origin := r.Header.Get("Origin")
	if origin != "" {
		if s.cfg.AllowOrigin == "" || s.cfg.AllowOrigin == "*" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
		} else {
			w.Header().Set("Access-Control-Allow-Origin", s.cfg.AllowOrigin)
		}
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, PUT, POST, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Max-Age", "86400")
	}
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	s.mux.ServeHTTP(w, r)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *SyncServer) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		authHdr := r.Header.Get("Authorization")
		token := ""
		if strings.HasPrefix(authHdr, "Bearer ") {
			token = strings.TrimSpace(strings.TrimPrefix(authHdr, "Bearer "))
		}
		if token == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "missing bearer token"})
			return
		}
		claims, err := verifyJWT(s.cfg.JWTSecret, token)
		if err != nil || claims.Sub != s.cfg.Username {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid or expired token"})
			return
		}
		next(w, r)
	}
}

func (s *SyncServer) registerRoutes() {
	s.mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"service": "zenmark-sync",
			"e2ee":    "required",
		})
	})

	s.mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	s.mux.HandleFunc("POST /api/auth/refresh", s.handleRefresh)
	s.mux.HandleFunc("POST /api/auth/logout", s.handleLogout)

	s.mux.HandleFunc("GET /api/vault/meta", s.requireAuth(s.handleGetVaultMeta))
	s.mux.HandleFunc("PUT /api/vault/meta", s.requireAuth(s.handleInitVaultMeta))

	s.mux.HandleFunc("GET /api/sync/pull", s.requireAuth(s.handlePull))
	s.mux.HandleFunc("PUT /api/docs/{id}", s.requireAuth(s.handlePutDoc))
	s.mux.HandleFunc("DELETE /api/docs/{id}", s.requireAuth(s.handleDeleteDoc))
	s.mux.HandleFunc("PUT /api/preferences", s.requireAuth(s.handlePutPreferences))

	s.mux.HandleFunc("HEAD /api/blobs/{id}", s.requireAuth(s.handleHeadBlob))
	s.mux.HandleFunc("PUT /api/blobs/{id}", s.requireAuth(s.handlePutBlob))
	s.mux.HandleFunc("GET /api/blobs/{id}", s.requireAuth(s.handleGetBlob))

	s.mux.HandleFunc("GET /api/storage/stats", s.requireAuth(s.handleStats))
	s.mux.HandleFunc("GET /api/sync/ws", s.handleWebSocket)
}

func (s *SyncServer) handleLogin(w http.ResponseWriter, r *http.Request) {
	ip := extractClientIP(r)
	if !s.limiter.Allow("ip:" + ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "登录尝试过于频繁，请 5 分钟后再试"})
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请求格式无效"})
		return
	}
	userMatch := subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.Username)), []byte(s.cfg.Username)) == 1
	passMatch := verifyPasswordScrypt(req.Password, s.cfg.PasswordHash)
	if !userMatch || !passMatch {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "用户名或密码错误"})
		return
	}

	accessTok, exp, err := signJWT(s.cfg.JWTSecret, s.cfg.Username, accessTokenTTL)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to issue token"})
		return
	}
	refreshRaw, refreshHash, err := generateOpaqueToken()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to issue refresh token"})
		return
	}
	refreshExp := time.Now().Add(refreshTokenTTL).Unix()
	if err := s.store.SaveRefreshToken(refreshHash, s.cfg.Username, refreshExp); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save session"})
		return
	}
	meta, _ := s.store.GetVaultMeta()
	writeJSON(w, http.StatusOK, map[string]any{
		"access_token":  accessTok,
		"expires_at":    exp,
		"refresh_token": refreshRaw,
		"username":      s.cfg.Username,
		"vault":         meta,
	})
}

func (s *SyncServer) handleRefresh(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refresh_token"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req); err != nil || strings.TrimSpace(req.RefreshToken) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing refresh_token"})
		return
	}
	oldHash := hashTokenHex(strings.TrimSpace(req.RefreshToken))
	newRaw, newHash, err := generateOpaqueToken()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to rotate token"})
		return
	}
	newExp := time.Now().Add(refreshTokenTTL).Unix()
	username, err := s.store.RotateRefreshToken(oldHash, newHash, newExp)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "会话已过期，请重新登录"})
		return
	}
	accessTok, exp, err := signJWT(s.cfg.JWTSecret, username, accessTokenTTL)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to sign jwt"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"access_token":  accessTok,
		"expires_at":    exp,
		"refresh_token": newRaw,
		"username":      username,
	})
}

func (s *SyncServer) handleLogout(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refresh_token"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req)
	if strings.TrimSpace(req.RefreshToken) != "" {
		s.store.DeleteRefreshToken(hashTokenHex(strings.TrimSpace(req.RefreshToken)))
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *SyncServer) handleGetVaultMeta(w http.ResponseWriter, _ *http.Request) {
	meta, err := s.store.GetVaultMeta()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load vault metadata"})
		return
	}
	writeJSON(w, http.StatusOK, meta)
}

func (s *SyncServer) handleInitVaultMeta(w http.ResponseWriter, r *http.Request) {
	var req struct {
		KdfSalt      string `json:"kdf_salt"`
		E2EEVerifier string `json:"e2ee_verifier"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid vault payload"})
		return
	}
	if len(strings.TrimSpace(req.KdfSalt)) < 16 || len(strings.TrimSpace(req.E2EEVerifier)) < 16 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "kdf_salt and e2ee_verifier are required"})
		return
	}
	meta, err := s.store.InitVaultMeta(strings.TrimSpace(req.KdfSalt), strings.TrimSpace(req.E2EEVerifier))
	if errors.Is(err, errConflict) {
		writeJSON(w, http.StatusConflict, meta)
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to initialize vault"})
		return
	}
	writeJSON(w, http.StatusOK, meta)
}

func (s *SyncServer) handlePull(w http.ResponseWriter, r *http.Request) {
	sinceRev := int64(0)
	if raw := r.URL.Query().Get("since_rev"); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil && parsed >= 0 {
			sinceRev = parsed
		}
	}
	docs, prefs, globalRev, err := s.store.PullDelta(sinceRev)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to pull delta"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"global_rev":  globalRev,
		"documents":   docs,
		"preferences": prefs,
	})
}

func (s *SyncServer) handlePutDoc(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req struct {
		BaseRev    *int64          `json:"base_rev"`
		Ciphertext json.RawMessage `json:"ciphertext"`
		BlobRefs   []string        `json:"blob_refs"`
	}
	limited := io.LimitReader(r.Body, s.cfg.MaxDocBytes+1)
	body, err := io.ReadAll(limited)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to read body"})
		return
	}
	if int64(len(body)) > s.cfg.MaxDocBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "加密文档体积超过单文档上限"})
		return
	}
	if err := json.Unmarshal(body, &req); err != nil || len(req.Ciphertext) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ciphertext is required (zero-plaintext mode)"})
		return
	}

	// Enforce E2EE envelope shape (`v`, `iv`, `ct`) so accidental plaintext uploads are rejected
	var envCheck struct {
		V  int    `json:"v"`
		IV string `json:"iv"`
		CT string `json:"ct"`
	}
	if err := json.Unmarshal(req.Ciphertext, &envCheck); err != nil || envCheck.V < 1 || len(envCheck.IV) < 12 || len(envCheck.CT) < 16 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "服务端强制零明文模式，拒绝非 E2EE 密文信封"})
		return
	}

	saved, conflict, err := s.store.PutDocument(id, req.BaseRev, req.Ciphertext, req.BlobRefs)
	if errors.Is(err, errInvalidID) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid document id"})
		return
	}
	if errors.Is(err, errQuotaExceed) {
		writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "服务器同步空间配额已满"})
		return
	}
	if errors.Is(err, errConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{
			"error":  "revision conflict",
			"server": conflict,
		})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save document"})
		return
	}
	s.hub.BroadcastRev(saved.Rev)
	writeJSON(w, http.StatusOK, saved)
}

func (s *SyncServer) handleDeleteDoc(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	rev, err := s.store.DeleteDocument(id)
	if errors.Is(err, errInvalidID) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid document id"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to delete document"})
		return
	}
	s.hub.BroadcastRev(rev)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "rev": rev})
}

func (s *SyncServer) handlePutPreferences(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Ciphertext json.RawMessage `json:"ciphertext"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 256*1024)).Decode(&req); err != nil || len(req.Ciphertext) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ciphertext is required"})
		return
	}
	var envCheck struct {
		V  int    `json:"v"`
		IV string `json:"iv"`
		CT string `json:"ct"`
	}
	if err := json.Unmarshal(req.Ciphertext, &envCheck); err != nil || envCheck.V < 1 || len(envCheck.IV) < 12 || len(envCheck.CT) < 16 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "服务端强制零明文模式，拒绝非 E2EE 偏好密文"})
		return
	}
	saved, err := s.store.PutPreferences(req.Ciphertext)
	if errors.Is(err, errQuotaExceed) {
		writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "服务器同步空间配额已满"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save preferences"})
		return
	}
	s.hub.BroadcastRev(saved.Rev)
	writeJSON(w, http.StatusOK, saved)
}

func (s *SyncServer) handleHeadBlob(w http.ResponseWriter, r *http.Request) {
	id := strings.ToLower(r.PathValue("id"))
	size, ok := s.store.HasBlob(id)
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.WriteHeader(http.StatusOK)
}

func (s *SyncServer) handlePutBlob(w http.ResponseWriter, r *http.Request) {
	id := strings.ToLower(r.PathValue("id"))
	if !blobIDRegex.MatchString(id) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid blob id"})
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, s.cfg.MaxBlobBytes+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to read blob"})
		return
	}
	if len(data) < 28 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "blob too small for AES-GCM ciphertext"})
		return
	}
	if int64(len(data)) > s.cfg.MaxBlobBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "图片密文超出单文件上限"})
		return
	}
	if err := s.store.PutBlob(id, data); err != nil {
		if errors.Is(err, errQuotaExceed) {
			writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "服务器同步空间配额已满"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to persist blob"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id, "size_bytes": len(data)})
}

func (s *SyncServer) handleGetBlob(w http.ResponseWriter, r *http.Request) {
	id := strings.ToLower(r.PathValue("id"))
	data, err := s.store.GetBlob(id)
	if errors.Is(err, errInvalidID) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid blob id"})
		return
	}
	if errors.Is(err, errNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "blob not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to read blob"})
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *SyncServer) handleStats(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.store.GetStorageStats())
}

func (s *SyncServer) handleWebSocket(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	if token == "" {
		authHdr := r.Header.Get("Authorization")
		if strings.HasPrefix(authHdr, "Bearer ") {
			token = strings.TrimSpace(strings.TrimPrefix(authHdr, "Bearer "))
		}
	}
	claims, err := verifyJWT(s.cfg.JWTSecret, token)
	if err != nil || claims.Sub != s.cfg.Username {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized websocket"})
		return
	}

	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	s.hub.Add(conn)
	defer s.hub.Remove(conn)

	_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	conn.SetPongHandler(func(string) error {
		_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
		return nil
	})

	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
					_ = conn.Close()
					return
				}
			case <-done:
				return
			}
		}
	}()

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			close(done)
			return
		}
		_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	}
}

func envOrDefault(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envInt64OrDefault(key string, def int64) int64 {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n > 0 {
			return n
		}
	}
	return def
}

func main() {
	// Helper subcommand: `zenmark-sync hash-password <password>`
	if len(os.Args) >= 3 && os.Args[1] == "hash-password" {
		hash, err := hashPasswordScrypt(os.Args[2])
		if err != nil {
			log.Fatalf("hash-password failed: %v", err)
		}
		os.Stdout.WriteString(hash + "\n")
		return
	}

	listenAddr := envOrDefault("SYNC_LISTEN", "127.0.0.1:8787")
	dataDir := envOrDefault("SYNC_DATA_DIR", "/var/lib/zenmark-sync")
	username := envOrDefault("SYNC_USERNAME", "admin")
	passwordHash := strings.TrimSpace(os.Getenv("SYNC_PASSWORD_HASH"))
	rawPassword := strings.TrimSpace(os.Getenv("SYNC_PASSWORD"))

	if passwordHash == "" {
		if len(rawPassword) < 8 {
			log.Fatal("SYNC_PASSWORD_HASH or SYNC_PASSWORD (>= 8 chars) is required")
		}
		var err error
		passwordHash, err = hashPasswordScrypt(rawPassword)
		if err != nil {
			log.Fatalf("failed to hash SYNC_PASSWORD: %v", err)
		}
	}

	jwtSecretStr := strings.TrimSpace(os.Getenv("SYNC_JWT_SECRET"))
	if len(jwtSecretStr) < 32 {
		buf := make([]byte, 32)
		if _, err := rand.Read(buf); err != nil {
			log.Fatalf("failed to generate jwt secret: %v", err)
		}
		jwtSecretStr = hex.EncodeToString(buf)
		log.Println("WARNING: SYNC_JWT_SECRET not set (<32 chars); generated ephemeral secret (sessions will reset on restart)")
	}

	quotaBytes := envInt64OrDefault("SYNC_MAX_DATA_BYTES", 8*1024*1024*1024) // 8 GB default for 20 GB VPS
	maxDocBytes := envInt64OrDefault("SYNC_MAX_DOC_BYTES", 10*1024*1024)    // 10 MB per encrypted doc
	maxBlobBytes := envInt64OrDefault("SYNC_MAX_BLOB_BYTES", 5*1024*1024)   // 5 MB per encrypted image blob

	store, err := openSyncStore(dataDir, quotaBytes)
	if err != nil {
		log.Fatalf("failed to open sync store: %v", err)
	}
	defer store.Close()

	srv := newSyncServer(ServerConfig{
		ListenAddr:   listenAddr,
		DataDir:      dataDir,
		Username:     username,
		PasswordHash: passwordHash,
		JWTSecret:    []byte(jwtSecretStr),
		QuotaBytes:   quotaBytes,
		MaxDocBytes:  maxDocBytes,
		MaxBlobBytes: maxBlobBytes,
		AllowOrigin:  envOrDefault("SYNC_ALLOW_ORIGIN", "*"),
	}, store)

	// Background daily GC for tombstones (>30d) & unreferenced orphan blobs (>7d) + SQLite vacuum
	gcStop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(12 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				tombs, blobs := store.RunGC(30*24*time.Hour, 7*24*time.Hour)
				if tombs > 0 || blobs > 0 {
					log.Printf("[GC] purged %d expired tombstones, %d orphan blobs", tombs, blobs)
				}
			case <-gcStop:
				return
			}
		}
	}()

	httpServer := &http.Server{
		Addr:              listenAddr,
		Handler:           srv,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		log.Printf("zenmark-sync listening on %s (data=%s, quota=%d MB, zero-plaintext=ON)", listenAddr, dataDir, quotaBytes/(1024*1024))
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http server error: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh
	close(gcStop)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
	log.Println("zenmark-sync stopped cleanly")
}
