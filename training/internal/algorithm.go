package internal

import "math"

const (
	DefaultTargetRate = 0.6827
	DefaultSensitivity = 0.3
)

func Adjust(oldVal float64, successRate float64, mode int, sensitivity float64) float64 {
	var error float64
	if mode == 0 {
		error = successRate - DefaultTargetRate
	} else {
		error = DefaultTargetRate - successRate
	}

	multiplier := math.Pow(10, sensitivity*error)
	next := oldVal * multiplier

	if oldVal >= 20 {
		next = math.Round(next)
	} else {
		next = math.Round(next*100) / 100
	}

	if next < 0.01 {
		next = 0.01
	}

	return next
}
