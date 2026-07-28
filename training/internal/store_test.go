package internal

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStore_LoadPresets_Default(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	presets, err := s.LoadPresets()
	if err != nil {
		t.Fatalf("LoadPresets on empty dir should not error: %v", err)
	}
	if len(presets.Presets) == 0 {
		t.Error("expected at least default preset")
	}
	if _, ok := presets.Presets["默认项目"]; !ok {
		t.Error("expected default preset '默认项目'")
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
		Session: 1,
		Rate:    "85.0%",
		OldVal:  1.0,
		NextVal: 1.5,
	}
	if err := s.SaveRecord("mypreset", rec); err != nil {
		t.Fatalf("SaveRecord: %v", err)
	}

	records, _ := s.LoadHistory("mypreset")
	if len(records) != 1 {
		t.Fatalf("expected 1 record, got %d", len(records))
	}
	if records[0].Session != 1 {
		t.Errorf("Session: got %d, want 1", records[0].Session)
	}
}

func TestStore_SaveRecord_Appends(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(dir)

	s.SaveRecord("test", TrainingRecord{Session: 1, Rate: "80.0%"})
	s.SaveRecord("test", TrainingRecord{Session: 2, Rate: "90.0%"})

	records, _ := s.LoadHistory("test")
	if len(records) != 2 {
		t.Fatalf("expected 2 records, got %d", len(records))
	}
}
