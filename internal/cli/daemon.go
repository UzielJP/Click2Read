package cli

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"click2read/internal/daemon"
)

func (c *ctx) cmdStatus(args []string) int {
	fs := c.newFlagSet("status")
	if ok, code := c.parseFlags(fs, args); !ok {
		return code
	}
	if fs.NArg() != 0 {
		return c.fail("invalid_args", "click2read status: no admite argumentos posicionales")
	}
	if _, err := c.ensureDaemon(); err != nil {
		return c.fail("daemon_unavailable", "click2read: %v", err)
	}
	if c.json {
		_ = c.outputJSON(map[string]any{"running": true})
	} else {
		fmt.Fprintln(c.out, "El motor de Click2Read está activo.")
	}
	return ExitOK
}

// cmdDaemon implementa `click2read daemon` (uso interno: proceso de larga
// vida; la CLI lo lanza sola cuando hace falta).
func (c *ctx) cmdDaemon(args []string) int {
	fs := c.newFlagSet("daemon")
	if err := fs.Parse(reorderArgs(fs, args)); err != nil {
		if err == flag.ErrHelp {
			return ExitOK
		}
		return ExitError
	}
	d, err := daemon.New(daemon.Options{})
	if err != nil {
		fmt.Fprintf(c.errOut, "click2read daemon: %v\n", err)
		return ExitError
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	fmt.Fprintf(c.out, "click2read daemon iniciado (pid %d)\n", os.Getpid())
	if err := d.Run(ctx); err != nil {
		fmt.Fprintf(c.errOut, "click2read daemon: %v\n", err)
		return ExitError
	}
	return ExitOK
}
