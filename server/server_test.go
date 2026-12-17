package main

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func setupTestServer(t *testing.T, quotaBytes int64) (*httptest.Server, *SyncStore, *SyncServer) {
	t.Helper()
	dir := t.TempDir()
	store, err := openSyncStore(dir, quotaBytes)
	if err != nil {
		t.Fatalf("openSyncStore failed: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	hash, err := hashPasswordScrypt("TestPass!2026")
	if err != nil {
		t.Fatalf("hashPasswordScrypt failed: %v", err)
	}

	srv := newSyncServer(ServerConfig{
		ListenAddr:   "127.0.0.1:0",
		DataDir:      dir,
		Username:     "admin",
		PasswordHash: hash,
		JWTSecret:    []byte("0123456789abcdef0123456789abcdef0123456789abcdef"),
		QuotaBytes:   quotaBytes,
		MaxDocBytes:  1024 * 1024,
		MaxBlobBytes: 1024 * 1024,
		AllowOrigin:  "*",
	}, store)

	ts := httptest.NewServer(srv)
	t.Cleanup(ts.Close)
	return ts, store, srv
}

func doJSON(t *testing.T, method, url, token string, body any) (*http.Response, []byte) {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, url, r)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("http do %s %s: %v", method, url, err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	return resp, data
}

func loginTestUser(t *testing.T, baseURL string) (accessTok, refreshTok string) {
	t.Helper()
	resp, raw := doJSON(t, http.MethodPost, baseURL+"/api/auth/login", "", map[string]string{
		"username": "admin",
		"password": "TestPass!2026",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 login, got %d: %s", resp.StatusCode, string(raw))
	}
	var out struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode login: %v", err)
	}
	if out.AccessToken == "" || out.RefreshToken == "" {
		t.Fatalf("missing tokens in login response")
	}
	return out.AccessToken, out.RefreshToken
}

func makeFakeEnvelope(tag string) json.RawMessage {
	iv := base64.StdEncoding.EncodeToString([]byte("123456789012"))
	ct := base64.StdEncoding.EncodeToString([]byte("OPAQUE_AES_GCM_CIPHERTEXT_" + tag))
	b, _ := json.Marshal(map[string]any{"v": 1, "iv": iv, "ct": ct})
	return b
}

func TestAuthLoginRefreshLogoutAndRateLimit(t *testing.T) {
	ts, _, srv := setupTestServer(t, 10*1024*1024)

	// Health check
	resp, raw := doJSON(t, http.MethodGet, ts.URL+"/api/health", "", nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"e2ee":"required"`) {
		t.Fatalf("unexpected health response: %d %s", resp.StatusCode, string(raw))
	}

	// Wrong password -> 401
	resp, _ = doJSON(t, http.MethodPost, ts.URL+"/api/auth/login", "", map[string]string{
		"username": "admin",
		"password": "WrongPassword",
	})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password, got %d", resp.StatusCode)
	}

	// Valid login
	accessTok, refreshTok := loginTestUser(t, ts.URL)

	// Protected endpoint without token -> 401
	resp, _ = doJSON(t, http.MethodGet, ts.URL+"/api/storage/stats", "", nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", resp.StatusCode)
	}

	// Protected endpoint with token -> 200
	resp, _ = doJSON(t, http.MethodGet, ts.URL+"/api/storage/stats", accessTok, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with token, got %d", resp.StatusCode)
	}

	// Refresh rotation works and old refresh token is invalidated
	resp, raw = doJSON(t, http.MethodPost, ts.URL+"/api/auth/refresh", "", map[string]string{
		"refresh_token": refreshTok,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 refresh, got %d %s", resp.StatusCode, string(raw))
	}
	var refreshed struct {
		RefreshToken string `json:"refresh_token"`
	}
	_ = json.Unmarshal(raw, &refreshed)

	// Reusing rotated refresh token -> 401
	resp, _ = doJSON(t, http.MethodPost, ts.URL+"/api/auth/refresh", "", map[string]string{
		"refresh_token": refreshTok,
	})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 reusing rotated refresh token, got %d", resp.StatusCode)
	}

	// Logout invalidates the active refresh token
	resp, _ = doJSON(t, http.MethodPost, ts.URL+"/api/auth/logout", "", map[string]string{
		"refresh_token": refreshed.RefreshToken,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 logout, got %d", resp.StatusCode)
	}
	resp, _ = doJSON(t, http.MethodPost, ts.URL+"/api/auth/refresh", "", map[string]string{
		"refresh_token": refreshed.RefreshToken,
	})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout, got %d", resp.StatusCode)
	}

	// Login rate limit -> 429
	srv.limiter = newLoginRateLimiter(2, time.Minute)
	for i := 0; i < 2; i++ {
		_, _ = doJSON(t, http.MethodPost, ts.URL+"/api/auth/login", "", map[string]string{
			"username": "admin",
			"password": "bad",
		})
	}
	resp, _ = doJSON(t, http.MethodPost, ts.URL+"/api/auth/login", "", map[string]string{
		"username": "admin",
		"password": "bad",
	})
	if resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("expected 429 rate limited, got %d", resp.StatusCode)
	}
}

func TestVaultZeroPlaintextConflictAndDeltaPull(t *testing.T) {
	ts, store, _ := setupTestServer(t, 10*1024*1024)
	accessTok, _ := loginTestUser(t, ts.URL)

	// Init vault meta
	resp, _ := doJSON(t, http.MethodPut, ts.URL+"/api/vault/meta", accessTok, map[string]string{
		"kdf_salt":      "MTIzNDU2Nzg5MDEyMzQ1Ng==",
		"e2ee_verifier": string(makeFakeEnvelope("VERIFIER")),
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 init vault, got %d", resp.StatusCode)
	}
	// Re-init vault meta -> 409 Conflict
	resp, _ = doJSON(t, http.MethodPut, ts.URL+"/api/vault/meta", accessTok, map[string]string{
		"kdf_salt":      "OTg3NjU0MzIxMDk4NzY1NA==",
		"e2ee_verifier": string(makeFakeEnvelope("OTHER")),
	})
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 re-init vault, got %d", resp.StatusCode)
	}

	// Plaintext doc upload must be rejected (zero-plaintext guard)
	resp, _ = doJSON(t, http.MethodPut, ts.URL+"/api/docs/doc_plain", accessTok, map[string]any{
		"ciphertext": map[string]any{"title": "TOP_SECRET_PLAINTEXT", "content": "leak"},
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 rejecting plaintext doc, got %d", resp.StatusCode)
	}

	// Plaintext preferences upload must be rejected
	resp, _ = doJSON(t, http.MethodPut, ts.URL+"/api/preferences", accessTok, map[string]any{
		"ciphertext": map[string]any{"theme": "dark"},
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 rejecting plaintext prefs, got %d", resp.StatusCode)
	}

	// Valid encrypted doc PUT
	resp, raw := doJSON(t, http.MethodPut, ts.URL+"/api/docs/doc_1", accessTok, map[string]any{
		"ciphertext": makeFakeEnvelope("DOC_1_V1"),
		"blob_refs":  []string{},
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 put encrypted doc, got %d: %s", resp.StatusCode, string(raw))
	}
	var docV1 CipherDocument
	_ = json.Unmarshal(raw, &docV1)
	if docV1.Rev != 1 {
		t.Fatalf("expected rev 1, got %d", docV1.Rev)
	}

	// Update with valid base_rev=1 -> rev 2
	base1 := int64(1)
	resp, raw = doJSON(t, http.MethodPut, ts.URL+"/api/docs/doc_1", accessTok, map[string]any{
		"base_rev":   &base1,
		"ciphertext": makeFakeEnvelope("DOC_1_V2"),
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 update doc, got %d: %s", resp.StatusCode, string(raw))
	}

	// Stale base_rev=1 -> 409 Conflict returning server doc at rev 2
	resp, raw = doJSON(t, http.MethodPut, ts.URL+"/api/docs/doc_1", accessTok, map[string]any{
		"base_rev":   &base1,
		"ciphertext": makeFakeEnvelope("DOC_1_STALE"),
	})
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 on stale base_rev, got %d: %s", resp.StatusCode, string(raw))
	}
	if !strings.Contains(string(raw), `"rev":2`) {
		t.Fatalf("expected server rev 2 in conflict body, got %s", string(raw))
	}

	// Encrypted preferences PUT -> rev 3
	resp, _ = doJSON(t, http.MethodPut, ts.URL+"/api/preferences", accessTok, map[string]any{
		"ciphertext": makeFakeEnvelope("PREFS_V1"),
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 put prefs, got %d", resp.StatusCode)
	}

	// Soft-delete doc_1 -> rev 4
	resp, _ = doJSON(t, http.MethodDelete, ts.URL+"/api/docs/doc_1", accessTok, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 delete doc, got %d", resp.StatusCode)
	}

	// Incremental pull since_rev=2 should return prefs (rev 3) & tombstone doc_1 (rev 4)
	resp, raw = doJSON(t, http.MethodGet, ts.URL+"/api/sync/pull?since_rev=2", accessTok, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 pull, got %d", resp.StatusCode)
	}
	var pulled struct {
		GlobalRev   int64              `json:"global_rev"`
		Documents   []CipherDocument   `json:"documents"`
		Preferences *CipherPreferences `json:"preferences"`
	}
	_ = json.Unmarshal(raw, &pulled)
	if pulled.GlobalRev != 4 || len(pulled.Documents) != 1 || pulled.Documents[0].DeletedAt == nil || pulled.Preferences == nil {
		t.Fatalf("unexpected delta pull result: %+v", pulled)
	}

	// Confirm raw DB file contains zero plaintext leak
	dbBytes, _ := os.ReadFile(store.dbPath)
	if bytes.Contains(dbBytes, []byte("TOP_SECRET_PLAINTEXT")) {
		t.Fatalf("plaintext leaked into SQLite database!")
	}
}

func TestBlobDedupQuotaAndGC(t *testing.T) {
	// Tight quota to test 507 Insufficient Storage
	ts, store, _ := setupTestServer(t, 200*1024)
	accessTok, _ := loginTestUser(t, ts.URL)

	rawA := make([]byte, 1024)
	_, _ = rand.Read(rawA)
	blobA := strings.Repeat("a", 64)
	blobB := strings.Repeat("b", 64)

	// HEAD missing blob -> 404
	resp, _ := doJSON(t, http.MethodHead, ts.URL+"/api/blobs/"+blobA, accessTok, nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 HEAD missing blob, got %d", resp.StatusCode)
	}

	// PUT encrypted blobA
	putBlob := func(id string, payload []byte) *http.Response {
		req, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/blobs/"+id, bytes.NewReader(payload))
		req.Header.Set("Authorization", "Bearer "+accessTok)
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("put blob: %v", err)
		}
		_, _ = io.ReadAll(r.Body)
		_ = r.Body.Close()
		return r
	}

	if r := putBlob(blobA, rawA); r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 put blobA, got %d", r.StatusCode)
	}
	// Duplicate PUT succeeds idempotently without double counting
	if r := putBlob(blobA, rawA); r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 idempotent put blobA, got %d", r.StatusCode)
	}
	if r := putBlob(blobB, rawA); r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 put blobB, got %d", r.StatusCode)
	}

	// HEAD existing blob -> 200
	resp, _ = doJSON(t, http.MethodHead, ts.URL+"/api/blobs/"+blobA, accessTok, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 HEAD blobA, got %d", resp.StatusCode)
	}

	// GET blobA returns exact encrypted bytes
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/blobs/"+blobA, nil)
	req.Header.Set("Authorization", "Bearer "+accessTok)
	getResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("get blobA: %v", err)
	}
	gotBytes, _ := io.ReadAll(getResp.Body)
	_ = getResp.Body.Close()
	if !bytes.Equal(gotBytes, rawA) {
		t.Fatalf("blobA content mismatch")
	}

	// Quota exceeded -> 507 Insufficient Storage
	huge := make([]byte, 250*1024)
	blobHuge := hex.EncodeToString(make([]byte, 32))
	if r := putBlob(blobHuge, huge); r.StatusCode != http.StatusInsufficientStorage {
		t.Fatalf("expected 507 quota exceeded, got %d", r.StatusCode)
	}

	// Reference blobA from doc_keep, leave blobB unreferenced; also create a deleted doc_del
	resp, _ = doJSON(t, http.MethodPut, ts.URL+"/api/docs/doc_keep", accessTok, map[string]any{
		"ciphertext": makeFakeEnvelope("KEEP"),
		"blob_refs":  []string{blobA},
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("put doc_keep failed: %d", resp.StatusCode)
	}
	resp, _ = doJSON(t, http.MethodDelete, ts.URL+"/api/docs/doc_del", accessTok, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete doc_del failed: %d", resp.StatusCode)
	}

	// Age timestamps artificially to verify GC
	oldMs := time.Now().Add(-40 * 24 * time.Hour).UnixMilli()
	_, _ = store.db.Exec(`UPDATE documents SET deleted_at = ? WHERE id = 'doc_del'`, oldMs)
	_, _ = store.db.Exec(`UPDATE blobs SET last_ref_at = ?`, oldMs)

	tombs, purgedBlobs := store.RunGC(30*24*time.Hour, 7*24*time.Hour)
	if tombs != 1 || purgedBlobs != 1 {
		t.Fatalf("expected 1 purged tombstone and 1 purged orphan blob, got tombs=%d blobs=%d", tombs, purgedBlobs)
	}

	// Referenced blobA must survive, unreferenced blobB must be deleted from disk
	if _, err := os.Stat(filepath.Join(store.blobsDir, blobA[:2], blobA+".bin")); err != nil {
		t.Fatalf("referenced blobA was wrongly removed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(store.blobsDir, blobB[:2], blobB+".bin")); !os.IsNotExist(err) {
		t.Fatalf("orphan blobB should have been removed")
	}
}

func TestWebSocketLiveBroadcast(t *testing.T) {
	ts, _, _ := setupTestServer(t, 10*1024*1024)
	accessTok, _ := loginTestUser(t, ts.URL)

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/api/sync/ws?token=" + accessTok
	conn, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("ws dial failed (status=%v): %v", resp, err)
	}
	defer conn.Close()

	// Mutate a document and expect WS broadcast `{ type: "changed", rev: 1 }`
	putResp, _ := doJSON(t, http.MethodPut, ts.URL+"/api/docs/doc_ws", accessTok, map[string]any{
		"ciphertext": makeFakeEnvelope("WS_TEST"),
	})
	if putResp.StatusCode != http.StatusOK {
		t.Fatalf("put doc_ws failed: %d", putResp.StatusCode)
	}

	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, msg, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("failed to read ws broadcast: %v", err)
	}
	if !strings.Contains(string(msg), `"type":"changed"`) || !strings.Contains(string(msg), `"rev":1`) {
		t.Fatalf("unexpected ws message: %s", string(msg))
	}
}
