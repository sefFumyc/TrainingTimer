package internal

import (
	"math"
	"testing"
)

const (
	targetRate   = 0.6827
	sens         = 0.3
	customTarget = 0.9
)

func TestAdjust_DirectMode_ExactTarget(t *testing.T) {
	next := Adjust(100.0, targetRate, 0, sens, targetRate)
	if next != 100.0 {
		t.Errorf("exact target should keep val: got %v, want 100.0", next)
	}
}

func TestAdjust_DirectMode_AboveTarget(t *testing.T) {
	next := Adjust(100.0, 0.9, 0, sens, targetRate)
	if next <= 100.0 {
		t.Errorf("above target should increase val: got %v, want > 100.0", next)
	}
}

func TestAdjust_DirectMode_BelowTarget(t *testing.T) {
	next := Adjust(100.0, 0.5, 0, sens, targetRate)
	if next >= 100.0 {
		t.Errorf("below target should decrease val: got %v, want < 100.0", next)
	}
}

func TestAdjust_InverseMode_ExactTarget(t *testing.T) {
	next := Adjust(100.0, targetRate, 1, sens, targetRate)
	if next != 100.0 {
		t.Errorf("exact target in inverse mode should keep val: got %v, want 100.0", next)
	}
}

func TestAdjust_InverseMode_AboveTarget(t *testing.T) {
	next := Adjust(100.0, 0.9, 1, sens, targetRate)
	if next >= 100.0 {
		t.Errorf("above target in inverse mode should decrease val: got %v, want < 100.0", next)
	}
}

func TestAdjust_InverseMode_BelowTarget(t *testing.T) {
	next := Adjust(100.0, 0.5, 1, sens, targetRate)
	if next <= 100.0 {
		t.Errorf("below target in inverse mode should increase val: got %v, want > 100.0", next)
	}
}

func TestAdjust_RoundingLarge(t *testing.T) {
	next := Adjust(50.0, 0.9, 0, sens, targetRate)
	if next != math.Round(next) {
		t.Errorf("val >= 20 should round to integer: got %v", next)
	}
}

func TestAdjust_RoundingSmall(t *testing.T) {
	next := Adjust(5.0, 0.9, 0, sens, targetRate)
	rounded := math.Round(next*100) / 100
	if math.Abs(next-rounded) > 0.0001 {
		t.Errorf("val < 20 should round to 2 decimals: got %v", next)
	}
}

func TestAdjust_MinimumFloor(t *testing.T) {
	next := Adjust(0.01, 0.0, 0, sens, targetRate)
	if next < 0.01 {
		t.Errorf("val should not go below 0.01: got %v", next)
	}
}

func TestAdjust_ExactCustomTarget_KeepsVal(t *testing.T) {
	next := Adjust(100.0, customTarget, 0, sens, customTarget)
	if next != 100.0 {
		t.Errorf("exact custom target should keep val: got %v, want 100.0", next)
	}
}

func TestAdjust_CustomTarget_ShiftsDirection(t *testing.T) {
	withDefault := Adjust(100.0, 0.85, 0, sens, targetRate)
	withCustom := Adjust(100.0, 0.85, 0, sens, customTarget)

	if withDefault <= 100.0 {
		t.Errorf("0.85 above default target should increase val: got %v", withDefault)
	}
	if withCustom >= 100.0 {
		t.Errorf("0.85 below custom target 0.9 should decrease val: got %v", withCustom)
	}
}

func TestAdjust_CustomTarget_InverseMode(t *testing.T) {
	withDefault := Adjust(100.0, 0.85, 1, sens, targetRate)
	withCustom := Adjust(100.0, 0.85, 1, sens, customTarget)

	if withDefault >= 100.0 {
		t.Errorf("0.85 above default target in inverse mode should decrease val: got %v", withDefault)
	}
	if withCustom <= 100.0 {
		t.Errorf("0.85 below custom target 0.9 in inverse mode should increase val: got %v", withCustom)
	}
}
