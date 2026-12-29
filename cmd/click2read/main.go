// Command click2read es el binario canónico de Click2Read: explorador universal
// offline-first, 29 visores integrados, herramientas de archivo y salas locales QR.
// Mantiene `click2read` y `click2read` como alias compatibles.
package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"click2read/internal/cli"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	os.Exit(cli.RunWithContext(ctx, os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}
