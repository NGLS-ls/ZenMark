package main

import (
	"bytes"
	"compress/gzip"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

var (
	errConflict     = errors.New("revision conflict")
	errNotFound     = errors.New("not found")
	errQuotaExceed  = errors.New("storage quota exceeded")
	errInvalidID    = errors.New("invalid id")
	docIDRegex      = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,80}$`)
	blobIDRegex     = regexp.MustCompile(`^[a-f0-9]{64}$`)
)

type VaultMeta struct {
	KdfSalt      string `json:"kdf_salt"`
	E2EEVerifier string `json:"e2ee_verifier"`
	GlobalRev    int64  `json:"global_rev"`
}

type CipherDocument struct {
	ID         string          `json:"id"`
	Rev        int64           `json:"rev"`
	UpdatedAt  int64           `json:"updated_at"`
	DeletedAt  *int64          `json:"deleted_at"`
	SizeBytes  int64           `json:"size_bytes"`
	Ciphertext json.RawMessage `json:"ciphertext,omitempty"`
	BlobRefs   []string        `json:"blob_refs,omitempty"`
}

type CipherPreferences struct {
	Rev        int64           `json:"rev"`
	UpdatedAt  int64           `json:"updated_at"`
	Ciphertext json.RawMessage `json:"ciphertext,omitempty"`
}

type StorageStats struct {
	UsedBytes    int64 `json:"used_bytes"`
	DBBytes      int64 `json:"db_bytes"`
	BlobBytes    int64 `json:"blob_bytes"`
	QuotaBytes   int64 `json:"quota_bytes"`
	DocCount     int64 `json:"doc_count"`
	TombstoneCnt int64 `json:"tombstone_count"`
	BlobCount    int64 `json:"blob_count"`
	GlobalRev    int64 `json:"global_rev"`
}

type SyncStore struct {
	db         *sql.DB
	dataDir    string
	blobsDir   string
	dbPath     string
	quotaBytes int64
	mu         sync.Mutex
}

func openSyncStore(dataDir string, quotaBytes int64) (*SyncStore, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, err
	}
	blobsDir := filepath.Join(dataDir, "blobs")
	if err := os.MkdirAll(blobsDir, 0o700); err != nil {
		return nil, err
	}
	dbPath := filepath.Join(dataDir, "zenmark.db")
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(5000)&_pragma=auto_vacuum(INCREMENTAL)", dbPath)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)

	store := &SyncStore{
		db:         db,
		dataDir:    dataDir,
		blobsDir:   blobsDir,
		dbPath:     dbPath,
		quotaBytes: quotaBytes,
	}
	if err := store.initSchema(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return store, nil
}

func (s *SyncStore) Close() error {
	return s.db.Close()
}

func (s *SyncStore) initSchema() error {
	ddl := `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  rev INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  size_bytes INTEGER NOT NULL,
  payload_gz BLOB,
  blob_refs_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_documents_rev ON documents(rev);
CREATE TABLE IF NOT EXISTS preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  payload_gz BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS blobs (
  id TEXT PRIMARY KEY,
  size_bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_ref_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO meta(key, value) VALUES ('global_rev', '0');
`
	_, err := s.db.Exec(ddl)
	return err
}

func gzipBytes(raw []byte) ([]byte, error) {
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
	if err != nil {
		return nil, err
	}
	if _, err := zw.Write(raw); err != nil {
		_ = zw.Close()
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func gunzipBytes(compressed []byte) ([]byte, error) {
	if len(compressed) == 0 {
		return nil, nil
	}
	zr, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return nil, err
	}
	defer zr.Close()
	return io.ReadAll(zr)
}

func sanitizeBlobRefs(refs []string) []string {
	seen := make(map[string]struct{}, len(refs))
	out := make([]string, 0, len(refs))
	for _, r := range refs {
		clean := strings.ToLower(strings.TrimSpace(r))
		if blobIDRegex.MatchString(clean) {
			if _, ok := seen[clean]; !ok {
				seen[clean] = struct{}{}
				out = append(out, clean)
			}
		}
	}
	return out
}

func (s *SyncStore) nextRevTx(tx *sql.Tx) (int64, error) {
	var current int64
	err := tx.QueryRow(`SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'global_rev'`).Scan(&current)
	if err != nil {
		return 0, err
	}
	next := current + 1
	if _, err := tx.Exec(`UPDATE meta SET value = ? WHERE key = 'global_rev'`, fmt.Sprintf("%d", next)); err != nil {
		return 0, err
	}
	return next, nil
}

func (s *SyncStore) GetVaultMeta() (VaultMeta, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var m VaultMeta
	_ = s.db.QueryRow(`SELECT value FROM meta WHERE key = 'kdf_salt'`).Scan(&m.KdfSalt)
	_ = s.db.QueryRow(`SELECT value FROM meta WHERE key = 'e2ee_verifier'`).Scan(&m.E2EEVerifier)
	_ = s.db.QueryRow(`SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'global_rev'`).Scan(&m.GlobalRev)
	return m, nil
}

func (s *SyncStore) InitVaultMeta(kdfSalt, verifier string) (VaultMeta, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var existingSalt string
	_ = s.db.QueryRow(`SELECT value FROM meta WHERE key = 'kdf_salt'`).Scan(&existingSalt)
	if existingSalt != "" {
		var m VaultMeta
		_ = s.db.QueryRow(`SELECT value FROM meta WHERE key = 'kdf_salt'`).Scan(&m.KdfSalt)
		_ = s.db.QueryRow(`SELECT value FROM meta WHERE key = 'e2ee_verifier'`).Scan(&m.E2EEVerifier)
		_ = s.db.QueryRow(`SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'global_rev'`).Scan(&m.GlobalRev)
		return m, errConflict
	}
	tx, err := s.db.Begin()
	if err != nil {
		return VaultMeta{}, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`INSERT OR REPLACE INTO meta(key, value) VALUES ('kdf_salt', ?)`, kdfSalt); err != nil {
		return VaultMeta{}, err
	}
	if _, err := tx.Exec(`INSERT OR REPLACE INTO meta(key, value) VALUES ('e2ee_verifier', ?)`, verifier); err != nil {
		return VaultMeta{}, err
	}
	if err := tx.Commit(); err != nil {
		return VaultMeta{}, err
	}
	var rev int64
	_ = s.db.QueryRow(`SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'global_rev'`).Scan(&rev)
	return VaultMeta{KdfSalt: kdfSalt, E2EEVerifier: verifier, GlobalRev: rev}, nil
}

func (s *SyncStore) SaveRefreshToken(tokenHash, username string, expiresAt int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(
		`INSERT OR REPLACE INTO refresh_tokens(token_hash, username, expires_at) VALUES (?, ?, ?)`,
		tokenHash, username, expiresAt,
	)
	return err
}

func (s *SyncStore) RotateRefreshToken(oldHash, newHash string, newExpiresAt int64) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().Unix()
	tx, err := s.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var username string
	var exp int64
	err = tx.QueryRow(`SELECT username, expires_at FROM refresh_tokens WHERE token_hash = ?`, oldHash).Scan(&username, &exp)
	if err != nil {
		return "", errNotFound
	}
	_, _ = tx.Exec(`DELETE FROM refresh_tokens WHERE token_hash = ?`, oldHash)
	if exp <= now {
		_ = tx.Commit()
		return "", errNotFound
	}
	if _, err := tx.Exec(
		`INSERT INTO refresh_tokens(token_hash, username, expires_at) VALUES (?, ?, ?)`,
		newHash, username, newExpiresAt,
	); err != nil {
		return "", err
	}
	if err := tx.Commit(); err != nil {
		return "", err
	}
	return username, nil
}

func (s *SyncStore) DeleteRefreshToken(tokenHash string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec(`DELETE FROM refresh_tokens WHERE token_hash = ?`, tokenHash)
}

func (s *SyncStore) currentUsedBytesLocked() (dbBytes, blobBytes int64) {
	if fi, err := os.Stat(s.dbPath); err == nil {
		dbBytes += fi.Size()
	}
	if fi, err := os.Stat(s.dbPath + "-wal"); err == nil {
		dbBytes += fi.Size()
	}
	_ = s.db.QueryRow(`SELECT COALESCE(SUM(size_bytes), 0) FROM blobs`).Scan(&blobBytes)
	return dbBytes, blobBytes
}

func (s *SyncStore) checkQuotaLocked(incomingBytes int64) error {
	if s.quotaBytes <= 0 {
		return nil
	}
	dbBytes, blobBytes := s.currentUsedBytesLocked()
	if dbBytes+blobBytes+incomingBytes > s.quotaBytes {
		return errQuotaExceed
	}
	return nil
}

func (s *SyncStore) PullDelta(sinceRev int64) (docs []CipherDocument, prefs *CipherPreferences, globalRev int64, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	_ = s.db.QueryRow(`SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'global_rev'`).Scan(&globalRev)

	rows, err := s.db.Query(
		`SELECT id, rev, updated_at, deleted_at, size_bytes, payload_gz, blob_refs_json FROM documents WHERE rev > ? ORDER BY rev ASC`,
		sinceRev,
	)
	if err != nil {
		return nil, nil, globalRev, err
	}
	defer rows.Close()

	docs = make([]CipherDocument, 0)
	for rows.Next() {
		var item CipherDocument
		var del sql.NullInt64
		var payloadGz []byte
		var refsJSON string
		if err := rows.Scan(&item.ID, &item.Rev, &item.UpdatedAt, &del, &item.SizeBytes, &payloadGz, &refsJSON); err != nil {
			return nil, nil, globalRev, err
		}
		if del.Valid {
			v := del.Int64
			item.DeletedAt = &v
		} else if len(payloadGz) > 0 {
			raw, err := gunzipBytes(payloadGz)
			if err != nil {
				return nil, nil, globalRev, err
			}
			item.Ciphertext = json.RawMessage(raw)
		}
		var refs []string
		_ = json.Unmarshal([]byte(refsJSON), &refs)
		item.BlobRefs = refs
		docs = append(docs, item)
	}

	var pRev, pUpdated int64
	var pGz []byte
	err = s.db.QueryRow(`SELECT rev, updated_at, payload_gz FROM preferences WHERE id = 1 AND rev > ?`, sinceRev).Scan(&pRev, &pUpdated, &pGz)
	if err == nil {
		raw, gErr := gunzipBytes(pGz)
		if gErr == nil {
			prefs = &CipherPreferences{
				Rev:        pRev,
				UpdatedAt:  pUpdated,
				Ciphertext: json.RawMessage(raw),
			}
		}
	}

	return docs, prefs, globalRev, nil
}

func (s *SyncStore) PutDocument(id string, baseRev *int64, ciphertext json.RawMessage, blobRefs []string) (CipherDocument, *CipherDocument, error) {
	if !docIDRegex.MatchString(id) {
		return CipherDocument{}, nil, errInvalidID
	}
	gz, err := gzipBytes(ciphertext)
	if err != nil {
		return CipherDocument{}, nil, err
	}
	cleanRefs := sanitizeBlobRefs(blobRefs)
	refsJSON, _ := json.Marshal(cleanRefs)

	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.checkQuotaLocked(int64(len(gz))); err != nil {
		return CipherDocument{}, nil, err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return CipherDocument{}, nil, err
	}
	defer tx.Rollback()

	var existingRev int64
	var existingUpdated int64
	var existingDel sql.NullInt64
	var existingSize int64
	var existingGz []byte
	var existingRefsJSON string
	err = tx.QueryRow(
		`SELECT rev, updated_at, deleted_at, size_bytes, payload_gz, blob_refs_json FROM documents WHERE id = ?`,
		id,
	).Scan(&existingRev, &existingUpdated, &existingDel, &existingSize, &existingGz, &existingRefsJSON)
	exists := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return CipherDocument{}, nil, err
	}

	if exists && baseRev != nil && existingRev > *baseRev {
		conflict := &CipherDocument{
			ID:        id,
			Rev:       existingRev,
			UpdatedAt: existingUpdated,
			SizeBytes: existingSize,
		}
		if existingDel.Valid {
			v := existingDel.Int64
			conflict.DeletedAt = &v
		} else if len(existingGz) > 0 {
			if raw, gErr := gunzipBytes(existingGz); gErr == nil {
				conflict.Ciphertext = json.RawMessage(raw)
			}
		}
		_ = json.Unmarshal([]byte(existingRefsJSON), &conflict.BlobRefs)
		return CipherDocument{}, conflict, errConflict
	}

	newRev, err := s.nextRevTx(tx)
	if err != nil {
		return CipherDocument{}, nil, err
	}
	nowMs := time.Now().UnixMilli()
	_, err = tx.Exec(
		`INSERT INTO documents(id, rev, updated_at, deleted_at, size_bytes, payload_gz, blob_refs_json)
		 VALUES (?, ?, ?, NULL, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   rev = excluded.rev,
		   updated_at = excluded.updated_at,
		   deleted_at = NULL,
		   size_bytes = excluded.size_bytes,
		   payload_gz = excluded.payload_gz,
		   blob_refs_json = excluded.blob_refs_json`,
		id, newRev, nowMs, int64(len(gz)), gz, string(refsJSON),
	)
	if err != nil {
		return CipherDocument{}, nil, err
	}

	// Touch referenced blobs so GC knows they are actively referenced
	for _, ref := range cleanRefs {
		_, _ = tx.Exec(`UPDATE blobs SET last_ref_at = ? WHERE id = ?`, nowMs, ref)
	}

	if err := tx.Commit(); err != nil {
		return CipherDocument{}, nil, err
	}

	return CipherDocument{
		ID:        id,
		Rev:       newRev,
		UpdatedAt: nowMs,
		SizeBytes: int64(len(gz)),
		BlobRefs:  cleanRefs,
	}, nil, nil
}

func (s *SyncStore) DeleteDocument(id string) (int64, error) {
	if !docIDRegex.MatchString(id) {
		return 0, errInvalidID
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	newRev, err := s.nextRevTx(tx)
	if err != nil {
		return 0, err
	}
	nowMs := time.Now().UnixMilli()
	_, err = tx.Exec(
		`INSERT INTO documents(id, rev, updated_at, deleted_at, size_bytes, payload_gz, blob_refs_json)
		 VALUES (?, ?, ?, ?, 0, NULL, '[]')
		 ON CONFLICT(id) DO UPDATE SET
		   rev = excluded.rev,
		   updated_at = excluded.updated_at,
		   deleted_at = excluded.deleted_at,
		   size_bytes = 0,
		   payload_gz = NULL,
		   blob_refs_json = '[]'`,
		id, newRev, nowMs, nowMs,
	)
	if err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return newRev, nil
}

func (s *SyncStore) PutPreferences(ciphertext json.RawMessage) (CipherPreferences, error) {
	gz, err := gzipBytes(ciphertext)
	if err != nil {
		return CipherPreferences{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.checkQuotaLocked(int64(len(gz))); err != nil {
		return CipherPreferences{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return CipherPreferences{}, err
	}
	defer tx.Rollback()

	newRev, err := s.nextRevTx(tx)
	if err != nil {
		return CipherPreferences{}, err
	}
	nowMs := time.Now().UnixMilli()
	_, err = tx.Exec(
		`INSERT INTO preferences(id, rev, updated_at, payload_gz)
		 VALUES (1, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, updated_at = excluded.updated_at, payload_gz = excluded.payload_gz`,
		newRev, nowMs, gz,
	)
	if err != nil {
		return CipherPreferences{}, err
	}
	if err := tx.Commit(); err != nil {
		return CipherPreferences{}, err
	}
	return CipherPreferences{Rev: newRev, UpdatedAt: nowMs}, nil
}

func (s *SyncStore) blobPath(id string) string {
	return filepath.Join(s.blobsDir, id[:2], id+".bin")
}

func (s *SyncStore) HasBlob(id string) (int64, bool) {
	if !blobIDRegex.MatchString(id) {
		return 0, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var size int64
	err := s.db.QueryRow(`SELECT size_bytes FROM blobs WHERE id = ?`, id).Scan(&size)
	if err != nil {
		return 0, false
	}
	if _, statErr := os.Stat(s.blobPath(id)); statErr != nil {
		return 0, false
	}
	return size, true
}

func (s *SyncStore) PutBlob(id string, data []byte) error {
	if !blobIDRegex.MatchString(id) {
		return errInvalidID
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	nowMs := time.Now().UnixMilli()
	var existing int64
	if err := s.db.QueryRow(`SELECT size_bytes FROM blobs WHERE id = ?`, id).Scan(&existing); err == nil {
		if _, statErr := os.Stat(s.blobPath(id)); statErr == nil {
			_, _ = s.db.Exec(`UPDATE blobs SET last_ref_at = ? WHERE id = ?`, nowMs, id)
			return nil
		}
	}

	if err := s.checkQuotaLocked(int64(len(data))); err != nil {
		return err
	}

	target := s.blobPath(id)
	if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return err
	}
	tmpPath := target + ".tmp"
	if err := os.WriteFile(tmpPath, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, target); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	_, err := s.db.Exec(
		`INSERT OR REPLACE INTO blobs(id, size_bytes, created_at, last_ref_at) VALUES (?, ?, ?, ?)`,
		id, int64(len(data)), nowMs, nowMs,
	)
	return err
}

func (s *SyncStore) GetBlob(id string) ([]byte, error) {
	if !blobIDRegex.MatchString(id) {
		return nil, errInvalidID
	}
	s.mu.Lock()
	p := s.blobPath(id)
	s.mu.Unlock()
	data, err := os.ReadFile(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, errNotFound
		}
		return nil, err
	}
	return data, nil
}

func (s *SyncStore) GetStorageStats() StorageStats {
	s.mu.Lock()
	defer s.mu.Unlock()
	dbBytes, blobBytes := s.currentUsedBytesLocked()
	var stats StorageStats
	stats.DBBytes = dbBytes
	stats.BlobBytes = blobBytes
	stats.UsedBytes = dbBytes + blobBytes
	stats.QuotaBytes = s.quotaBytes
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL`).Scan(&stats.DocCount)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM documents WHERE deleted_at IS NOT NULL`).Scan(&stats.TombstoneCnt)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM blobs`).Scan(&stats.BlobCount)
	_ = s.db.QueryRow(`SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'global_rev'`).Scan(&stats.GlobalRev)
	return stats
}

// RunGC purges expired refresh tokens, soft-delete tombstones older than tombstoneMaxAge,
// and unreferenced orphan blobs older than orphanBlobMaxAge, then reclaims SQLite WAL/pages.
func (s *SyncStore) RunGC(tombstoneMaxAge, orphanBlobMaxAge time.Duration) (purgedTombstones, purgedBlobs int) {
	s.mu.Lock()
	defer s.mu.Unlock()

	nowSec := time.Now().Unix()
	nowMs := time.Now().UnixMilli()
	_, _ = s.db.Exec(`DELETE FROM refresh_tokens WHERE expires_at <= ?`, nowSec)

	tombCutoff := nowMs - tombstoneMaxAge.Milliseconds()
	if res, err := s.db.Exec(`DELETE FROM documents WHERE deleted_at IS NOT NULL AND deleted_at < ?`, tombCutoff); err == nil {
		if n, _ := res.RowsAffected(); n > 0 {
			purgedTombstones = int(n)
		}
	}

	// Build active blob reference set from all live documents
	activeRefs := make(map[string]struct{})
	if rows, err := s.db.Query(`SELECT blob_refs_json FROM documents WHERE deleted_at IS NULL`); err == nil {
		for rows.Next() {
			var raw string
			if err := rows.Scan(&raw); err == nil {
				var list []string
				if json.Unmarshal([]byte(raw), &list) == nil {
					for _, id := range list {
						activeRefs[id] = struct{}{}
					}
				}
			}
		}
		rows.Close()
	}

	blobCutoff := nowMs - orphanBlobMaxAge.Milliseconds()
	orphanIDs := make([]string, 0)
	if rows, err := s.db.Query(`SELECT id FROM blobs WHERE last_ref_at < ?`, blobCutoff); err == nil {
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err == nil {
				if _, used := activeRefs[id]; !used {
					orphanIDs = append(orphanIDs, id)
				}
			}
		}
		rows.Close()
	}

	for _, id := range orphanIDs {
		_ = os.Remove(s.blobPath(id))
		_, _ = s.db.Exec(`DELETE FROM blobs WHERE id = ?`, id)
		purgedBlobs++
	}

	_, _ = s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
	_, _ = s.db.Exec(`PRAGMA incremental_vacuum(200)`)
	return purgedTombstones, purgedBlobs
}
