package demo

import (
	"testing"
	"time"

	"painel/internal/modulo"
)

// Os dados de demonstração precisam passar pelas mesmas validações de um registro digitado.
func TestDemoPassaNaValidacao(t *testing.T) {
	for id, regs := range Gerar(time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC)) {
		m := modulo.PorID(id)
		if m == nil || len(regs) == 0 {
			t.Fatalf("módulo %q sem definição ou sem dados", id)
		}
		for i, r := range regs {
			if _, err := m.ConverterRegistro(r); err != nil {
				t.Fatalf("%s[%d]: %v", id, i, err)
			}
		}
	}
}
