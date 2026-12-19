package sm2

import (
	"testing"
	"time"
)

func TestNextRatings(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)

	r1 := Next(2.50, 6, 3, 1, now)
	if r1.Repetitions != 0 || r1.IntervalDays != 1 || r1.EaseFactor != 2.30 {
		t.Fatalf("unexpected rating=1 result: %+v", r1)
	}

	r3First := Next(2.50, 0, 0, 3, now)
	if r3First.Repetitions != 1 || r3First.IntervalDays != 1 {
		t.Fatalf("unexpected first rating=3 result: %+v", r3First)
	}

	r3Second := Next(r3First.EaseFactor, r3First.IntervalDays, r3First.Repetitions, 3, now)
	if r3Second.Repetitions != 2 || r3Second.IntervalDays != 3 {
		t.Fatalf("unexpected second rating=3 result: %+v", r3Second)
	}

	r4 := Next(2.50, 0, 0, 4, now)
	if r4.IntervalDays != 3 || r4.EaseFactor != 2.60 {
		t.Fatalf("unexpected rating=4 result: %+v", r4)
	}
}
