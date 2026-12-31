package cli

import (
	"fmt"

	"click2read/internal/doctor"
)

// cmdDoctor implementa `click2read doctor [--json] [--json-stream]`.
func (c *ctx) cmdDoctor(args []string) int {
	var jsonStream bool
	fs := c.newFlagSet("doctor")
	fs.BoolVar(&jsonStream, "json-stream", false, "emitir eventos de progreso en formato NDJSON (un evento por línea)")
	if ok, code := c.parseFlags(fs, args); !ok {
		return code
	}

	if jsonStream {
		c.emitStream("check", "started", "Revisando requisitos del entorno", nil, nil)
	}
	checks := doctor.Run()
	if jsonStream {
		c.emitStream("check", "ok", "Revisión inicial completada", map[string]any{"checks": checks}, nil)
	}

	allOK := true
	for _, ch := range checks {
		if ch.Status == "error" {
			allOK = false
		}
	}

	if jsonStream {
		status := "ok"
		msg := "Todos los requisitos están en orden"
		var errBody *cliErrorBody
		if !allOK {
			status = "error"
			msg = "Faltan requisitos obligatorios"
			errBody = &cliErrorBody{Code: "doctor_failed", Message: msg}
		}
		c.emitStream("verify", status, msg, map[string]any{"checks": checks, "ok": allOK}, errBody)
		if !allOK {
			return ExitError
		}
		return ExitOK
	}

	if c.json {
		payload := map[string]any{"checks": checks, "ok": allOK}
		if !allOK {
			payload["error"] = cliErrorBody{
				Code:    "doctor_failed",
				Message: "faltan requisitos",
			}
		}
		_ = c.outputJSON(payload)
	} else {
		for _, ch := range checks {
			icon := "ok"
			switch ch.Status {
			case "warn":
				icon = "aviso"
			case "error":
				icon = "FALTA"
			}
			line := fmt.Sprintf("[%s] %s", icon, ch.Name)
			if ch.Detail != "" {
				line += ": " + ch.Detail
			}
			fmt.Fprintln(c.out, line)
		}
		if !allOK {
			fmt.Fprintln(c.errOut, "click2read doctor: faltan requisitos.")
		}
	}
	if !allOK {
		return ExitError
	}
	return ExitOK
}
