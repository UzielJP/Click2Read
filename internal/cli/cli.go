// Package cli implementa la interfaz de línea de comandos de Click2Read:
// explorador local de archivos, herramientas offline, doctor del entorno y demonio local.
package cli

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
)

// Version del binario CLI (inyectada vía ldflags en release).
var Version = "dev"

// Códigos de salida compartidos por todos los subcomandos.
const (
	ExitOK          = 0
	ExitError       = 1
	ExitNeedConfirm = 2
)

type ctx struct {
	runCtx context.Context
	json   bool
	in     io.Reader
	out    io.Writer
	errOut io.Writer
}

func Run(args []string, stdout, stderr io.Writer) int {
	return RunWithContext(context.Background(), args, os.Stdin, stdout, stderr)
}

func RunWithInput(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	return RunWithContext(context.Background(), args, stdin, stdout, stderr)
}

func RunWithContext(runCtx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if runCtx == nil {
		runCtx = context.Background()
	}
	if stdin == nil {
		stdin = os.Stdin
	}
	c := &ctx{runCtx: runCtx, in: stdin, out: stdout, errOut: stderr}
	rest := args

	if len(rest) > 0 && rest[0] == "--json" {
		c.json = true
		rest = rest[1:]
	}

	if len(rest) == 0 {
		if c.json {
			return c.fail("invalid_args", "click2read: falta el subcomando")
		}
		usage(stderr)
		return ExitError
	}

	cmd, cmdArgs := rest[0], rest[1:]
	for _, a := range cmdArgs {
		if a == "--" {
			break
		}
		if a == "--json" || a == "-json" || a == "--json=true" {
			c.json = true
			break
		}
	}

	switch cmd {
	case "explore":
		return c.cmdExplore(cmdArgs)
	case "doctor":
		return c.cmdDoctor(cmdArgs)
	case "status":
		return c.cmdStatus(cmdArgs)
	case "daemon":
		return c.cmdDaemon(cmdArgs)
	case "version", "--version", "-v":
		if c.json {
			_ = c.outputJSON(map[string]any{"product": "click2read", "version": Version})
			return ExitOK
		}
		fmt.Fprintf(stdout, "click2read %s\n", Version)
		return ExitOK
	case "help", "-h", "--help":
		usage(stdout)
		return ExitOK
	default:
		if c.json {
			return c.fail("unknown_command", "click2read: comando desconocido %q", cmd)
		}
		fmt.Fprintf(stderr, "click2read: comando desconocido %q\n", cmd)
		usage(stderr)
		return ExitError
	}
}

func (c *ctx) newFlagSet(name string) *flag.FlagSet {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	if c.json {
		fs.SetOutput(io.Discard)
	} else {
		fs.SetOutput(c.errOut)
	}
	fs.BoolVar(&c.json, "json", c.json, "salida JSON estable")
	return fs
}

func (c *ctx) parseFlags(fs *flag.FlagSet, args []string) (bool, int) {
	if err := fs.Parse(reorderArgs(fs, args)); err != nil {
		if err == flag.ErrHelp {
			if c.json {
				fs.SetOutput(c.out)
				fs.Usage()
			}
			return false, ExitOK
		}
		if c.json {
			return false, c.fail("invalid_args", "click2read %s: %v", fs.Name(), err)
		}
		return false, ExitError
	}
	return true, ExitOK
}

func reorderArgs(fs *flag.FlagSet, args []string) []string {
	var flags, pos []string
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "--" {
			pos = append(pos, args[i+1:]...)
			break
		}
		if !strings.HasPrefix(a, "-") || a == "-" {
			pos = append(pos, a)
			continue
		}
		name := strings.TrimLeft(a, "-")
		if eq := strings.IndexByte(name, '='); eq >= 0 {
			flags = append(flags, a)
			continue
		}
		if f := fs.Lookup(name); f != nil {
			flags = append(flags, a)
			if _, isBool := f.Value.(interface{ IsBoolFlag() bool }); isBool {
				continue
			}
			if i+1 < len(args) {
				flags = append(flags, args[i+1])
				i++
			}
			continue
		}
		flags = append(flags, a)
	}
	return append(flags, pos...)
}

func usage(w io.Writer) {
	fmt.Fprint(w, `Click2Read — explorador universal offline-first y lector de archivos locales.

Uso:
  click2read explore <subcmd> [--json]   explorador y utilidades locales (list, search, hash, split, join, zip, unzip, strip-meta, pdf-rotate, pdf-split, pdf-merge, qr)
  click2read doctor [--json]             revisa el entorno local y los permisos
  click2read status [--json]            inicia el motor local si hace falta y comprueba que responde
  click2read version                     muestra la versión
  click2read daemon                      uso interno: proceso local de larga vida

Flags comunes:
  --json          salida JSON estable con schemaVersion
  --json-stream   eventos de progreso en tiempo real (doctor)
  --help          esta ayuda

Códigos de salida: 0 éxito, 1 error, 2 requiere confirmación.
`)
}
