package scanner

import (
	"path/filepath"
	"runtime"
	"sync"
)

const maxScanCacheEntries = 10000

type scanCacheKey struct {
	path    string
	size    int64
	modNano int64
}

type scanCacheEntry struct {
	findings   []Finding
	unreviewed bool
}

var (
	scanCacheMu sync.RWMutex
	scanCache   = make(map[scanCacheKey]scanCacheEntry)
)

func workerLimit() int {
	n := runtime.GOMAXPROCS(0)
	if n < 1 {
		return 1
	}
	if n > 8 {
		return 8
	}
	return n
}

func makeCacheKey(absPath string, size, modNano int64) scanCacheKey {
	return scanCacheKey{path: filepath.Clean(absPath), size: size, modNano: modNano}
}

func getCachedScan(k scanCacheKey) ([]Finding, bool, bool) {
	scanCacheMu.RLock()
	e, ok := scanCache[k]
	scanCacheMu.RUnlock()
	if !ok {
		return nil, false, false
	}
	cp := make([]Finding, len(e.findings))
	copy(cp, e.findings)
	return cp, e.unreviewed, true
}

func putCachedScan(k scanCacheKey, findings []Finding, unreviewed bool) {
	cp := make([]Finding, len(findings))
	copy(cp, findings)
	scanCacheMu.Lock()
	if len(scanCache) >= maxScanCacheEntries {
		scanCache = make(map[scanCacheKey]scanCacheEntry)
	}
	scanCache[k] = scanCacheEntry{findings: cp, unreviewed: unreviewed}
	scanCacheMu.Unlock()
}

// ClearCaches limpia el caché en memoria del escáner de secretos.
func ClearCaches() {
	scanCacheMu.Lock()
	scanCache = make(map[scanCacheKey]scanCacheEntry)
	scanCacheMu.Unlock()
}
