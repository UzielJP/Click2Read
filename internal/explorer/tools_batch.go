package explorer

// Package explorer organiza las herramientas de lote en:
// - tools_rename.go (renombrado por lote con deshacer en dos fases)
// - tools_duplicates.go (detección de duplicados por hash SHA-256)
// - tools_tags.go (etiquetas y favoritos persistidos con escritura atómica 0600)

const (
	DefaultMaxBatchRenameItems = 5000
	DefaultMaxDuplicateFiles   = 50000
	HardMaxDuplicateFiles      = 200000
	maxTagLength               = 48
	maxTagsPerItem             = 32
)
