package internal

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStore_LoadPresets_EmptyReturnsEmptyMap(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	presets, err := s.LoadPresets()
	if err != nil {
		t.Fatalf("LoadPresets on empty dir should not error: %v", err)
	}
	if len(presets.Presets) != 0 {
		t.Errorf("expected empty presets map, got %d items", len(presets.Presets))
	}
}

func TestStore_LoadPresets_Existing(t *testing.T) {
	dir := t.TempDir()
	data := `{"last_selected_preset":"test","presets":{"test":{"total_sessions":10,"session_duration":30,"rest_duration":10,"slider_mode":1}}}`
	os.WriteFile(filepath.Join(dir, "settings.json"), []byte(data), 0644)

	s := NewStore(dir)
	presets, _ := s.LoadPresets()
	p := presets.Presets["test"]
	if p.TotalSessions != 10 || p.SessionDuration != 30 || p.RestDuration != 10 || p.SliderMode != 1 {
		t.Errorf("unexpected preset values: %+v", p)
	}
}

func TestStore_Preset_AlgorithmParamsRoundTrip(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	presets := &PresetsData{
		LastSelectedPreset: "mine",
		Presets: map[string]Preset{
			"mine": {TotalSessions: 5, SessionDuration: 60, RestDuration: 20, SliderMode: 0, Sensitivity: 0.5, TargetRate: 0.9},
		},
	}
	if err := s.SavePresets(presets); err != nil {
		t.Fatalf("SavePresets: %v", err)
	}

	raw, err := os.ReadFile(filepath.Join(dir, "settings.json"))
	if err != nil {
		t.Fatalf("read settings.json: %v", err)
	}
	if !strings.Contains(string(raw), `"sensitivity": 0.5`) || !strings.Contains(string(raw), `"target_rate": 0.9`) {
		t.Errorf("settings.json should contain sensitivity and target_rate fields:\n%s", raw)
	}

	loaded, _ := s.LoadPresets()
	p := loaded.Presets["mine"]
	if p.Sensitivity != 0.5 || p.TargetRate != 0.9 {
		t.Errorf("algorithm params lost in round trip: %+v", p)
	}
}

func TestStore_SavePresets(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	presets := &PresetsData{
		LastSelectedPreset: "mine",
		Presets: map[string]Preset{
			"mine": {TotalSessions: 5, SessionDuration: 60, RestDuration: 20, SliderMode: 0},
		},
	}
	if err := s.SavePresets(presets); err != nil {
		t.Fatalf("SavePresets: %v", err)
	}

	loaded, _ := s.LoadPresets()
	if loaded.LastSelectedPreset != "mine" {
		t.Errorf("LastSelectedPreset: got %q, want %q", loaded.LastSelectedPreset, "mine")
	}
}

func TestStore_LoadHistory_Empty(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	records, err := s.LoadHistory("nonexistent")
	if err != nil {
		t.Fatalf("LoadHistory on missing file should not error: %v", err)
	}
	if len(records) != 0 {
		t.Errorf("expected empty records, got %d", len(records))
	}
}

func TestStore_SaveRecord(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	rec := TrainingRecord{
		Date:    "2026-07-28 14:00:00",
		Rate:    0.85,
		OldVal:  1.0,
		NextVal: 1.12,
	}
	if err := s.SaveRecord("mypreset", rec); err != nil {
		t.Fatalf("SaveRecord: %v", err)
	}

	records, _ := s.LoadHistory("mypreset")
	if len(records) != 1 {
		t.Fatalf("expected 1 record, got %d", len(records))
	}
	if records[0].Rate != 0.85 {
		t.Errorf("Rate: got %v, want 0.85", records[0].Rate)
	}
}

func TestStore_DeleteLastRecord_EmptyReturnsNil(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	rec, err := s.DeleteLastRecord("nonexistent")
	if err != nil {
		t.Fatalf("DeleteLastRecord on empty should not error: %v", err)
	}
	if rec != nil {
		t.Errorf("expected nil, got %+v", rec)
	}
}

func TestStore_DeleteLastRecord_ReturnsAndRemovesLast(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	s.SaveRecord("test", TrainingRecord{Rate: 0.80, OldVal: 1.0, NextVal: 1.2})
	s.SaveRecord("test", TrainingRecord{Rate: 0.90, OldVal: 1.2, NextVal: 1.4})

	rec, err := s.DeleteLastRecord("test")
	if err != nil {
		t.Fatalf("DeleteLastRecord: %v", err)
	}
	if rec.Rate != 0.90 || rec.OldVal != 1.2 {
		t.Errorf("expected last record {Rate:0.90, OldVal:1.2}, got %+v", rec)
	}

	records, _ := s.LoadHistory("test")
	if len(records) != 1 {
		t.Fatalf("expected 1 record after delete, got %d", len(records))
	}
	if records[0].Rate != 0.80 {
		t.Errorf("remaining record should be first: got %v", records[0].Rate)
	}
}

func TestStore_DeleteLastRecord_SingleRecord(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	s.SaveRecord("test", TrainingRecord{Rate: 0.75})
	rec, err := s.DeleteLastRecord("test")
	if err != nil {
		t.Fatalf("DeleteLastRecord: %v", err)
	}
	if rec.Rate != 0.75 {
		t.Errorf("expected rate 0.75, got %v", rec.Rate)
	}

	records, _ := s.LoadHistory("test")
	if len(records) != 0 {
		t.Errorf("expected 0 records, got %d", len(records))
	}
}

func TestStore_SaveRecord_Appends(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	s.SaveRecord("test", TrainingRecord{Rate: 0.80})
	s.SaveRecord("test", TrainingRecord{Rate: 0.90})

	records, _ := s.LoadHistory("test")
	if len(records) != 2 {
		t.Fatalf("expected 2 records, got %d", len(records))
	}
}
