package flow

import (
	"testing"

	"cherry-oj/judge-engine/internal/contract"
)

func TestUnknownVerdictCannotWin(t *testing.T) {
	for _, pair := range [][2]contract.Verdict{{"FUTURE", "AC"}, {"AC", "FUTURE"}, {"", "RAN"}} {
		if got := worse(pair[0], pair[1]); got != contract.VerdictSE {
			t.Fatalf("worse%v = %q", pair, got)
		}
	}
	if worse("RAN", "AC") != "RAN" || worse("RAN", "PE") != "PE" {
		t.Fatal("RAN must be between AC and PE")
	}
}
