package sm2

import (
	"math"
	"time"
)

type Result struct {
	EaseFactor   float64
	IntervalDays int
	Repetitions  int
	DueAt        time.Time
}

// Next calculates the next review schedule using a simplified SM-2 algorithm.
// Rating: 1=errei, 2=dificil, 3=bom, 4=facil.
func Next(ease float64, intervalDays, repetitions, rating int, now time.Time) Result {
	if ease < 1.30 {
		ease = 2.50
	}
	if intervalDays < 0 {
		intervalDays = 0
	}
	if repetitions < 0 {
		repetitions = 0
	}

	var nextInterval int
	var nextReps int
	nextEase := ease

	switch rating {
	case 1: // Errei
		nextReps = 0
		nextInterval = 1
		nextEase = math.Max(1.30, ease-0.20)
	case 2: // Dificil
		nextReps = repetitions + 1
		if intervalDays <= 1 {
			nextInterval = 1
		} else {
			nextInterval = int(math.Max(1, math.Round(float64(intervalDays)*1.2)))
		}
		nextEase = math.Max(1.30, ease-0.15)
	case 3: // Bom
		nextReps = repetitions + 1
		switch repetitions {
		case 0:
			nextInterval = 1
		case 1:
			nextInterval = 3
		default:
			nextInterval = int(math.Max(1, math.Round(float64(intervalDays)*ease)))
		}
	case 4: // Facil
		nextReps = repetitions + 1
		if repetitions == 0 {
			nextInterval = 3
		} else {
			nextInterval = int(math.Max(3, math.Round(float64(intervalDays)*ease*1.3)))
		}
		nextEase = math.Min(3.00, ease+0.10)
	default:
		nextReps = repetitions
		nextInterval = 1
	}

	nextEase = math.Round(nextEase*100) / 100
	return Result{
		EaseFactor:   nextEase,
		IntervalDays: nextInterval,
		Repetitions:  nextReps,
		DueAt:        now.UTC().Add(time.Duration(nextInterval) * 24 * time.Hour),
	}
}
