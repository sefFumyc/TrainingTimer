package internal

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

type Preset struct {
	TotalSessions    int `json:"total_sessions"`
	SessionDuration  int `json:"session_duration"`
	RestDuration     int `json:"rest_duration"`
	SliderMode       int `json:"slider_mode"`
}

type PresetsData struct {
	LastSelectedPreset string             `json:"last_selected_preset"`
	Presets            map[string]Preset  `json:"presets"`
}

type TrainingRecord struct {
	Date    string  `json:"date"`
	Session int     `json:"session"`
	Rate    string  `json:"rate"`
	OldVal  float64 `json:"old_val"`
	NextVal float64 `json:"next_val"`
}

type Store struct {
	dir string
	mu  sync.Mutex
}

func NewStore(dir string) *Store {
	if dir == "" {
		dir = "."
	}
	return &Store{dir: dir}
}

func (s *Store) settingsPath() string {
	return filepath.Join(s.dir, "settings.json")
}

func (s *Store) historyPath(preset string) string {
	return filepath.Join(s.dir, preset+".json")
}

func (s *Store) LoadPresets() (*PresetsData, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	data := &PresetsData{
		LastSelectedPreset: "默认项目",
		Presets: map[string]Preset{
			"默认项目": {TotalSessions: 12, SessionDuration: 60, RestDuration: 15, SliderMode: 0},
		},
	}

	raw, err := os.ReadFile(s.settingsPath())
	if err != nil {
		return data, nil
	}

	var loaded PresetsData
	if err := json.Unmarshal(raw, &loaded); err != nil {
		return data, nil
	}

	if loaded.Presets != nil {
		data = &loaded
	}
	return data, nil
}

func (s *Store) SavePresets(p *PresetsData) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	raw, err := json.MarshalIndent(p, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.settingsPath(), raw, 0644)
}

func (s *Store) LoadHistory(preset string) ([]TrainingRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	raw, err := os.ReadFile(s.historyPath(preset))
	if err != nil {
		return nil, nil
	}

	var records []TrainingRecord
	if err := json.Unmarshal(raw, &records); err != nil {
		return nil, err
	}
	if records == nil {
		return []TrainingRecord{}, nil
	}
	return records, nil
}

func (s *Store) SaveRecord(preset string, rec TrainingRecord) error {
	records, err := s.LoadHistory(preset)
	if err != nil {
		return err
	}

	records = append(records, rec)

	s.mu.Lock()
	defer s.mu.Unlock()

	raw, err := json.MarshalIndent(records, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.historyPath(preset), raw, 0644)
}
