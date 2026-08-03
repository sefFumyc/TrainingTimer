package internal

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

type Preset struct {
	TotalSessions   int     `json:"total_sessions"`
	SessionDuration int     `json:"session_duration"`
	RestDuration    int     `json:"rest_duration"`
	SliderMode      int     `json:"slider_mode"`
	Sensitivity     float64 `json:"sensitivity"`
	TargetRate      float64 `json:"target_rate"`
}

type PresetsData struct {
	LastSelectedPreset string             `json:"last_selected_preset"`
	Presets            map[string]Preset  `json:"presets"`
}

type TrainingRecord struct {
	Date    string  `json:"date"`
	Rate    float64 `json:"rate"`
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

	raw, err := os.ReadFile(s.settingsPath())
	if err != nil {
		return &PresetsData{Presets: map[string]Preset{}}, nil
	}

	var loaded PresetsData
	if err := json.Unmarshal(raw, &loaded); err != nil {
		return &PresetsData{Presets: map[string]Preset{}}, nil
	}

	if loaded.Presets == nil {
		loaded.Presets = map[string]Preset{}
	}
	return &loaded, nil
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

func (s *Store) DeleteLastRecord(preset string) (*TrainingRecord, error) {
	records, err := s.LoadHistory(preset)
	if err != nil {
		return nil, err
	}
	if len(records) == 0 {
		return nil, nil
	}

	last := records[len(records)-1]
	records = records[:len(records)-1]

	s.mu.Lock()
	defer s.mu.Unlock()

	if len(records) == 0 {
		if err := os.Remove(s.historyPath(preset)); err != nil && !os.IsNotExist(err) {
			return nil, err
		}
	} else {
		raw, err := json.MarshalIndent(records, "", "  ")
		if err != nil {
			return nil, err
		}
		if err := os.WriteFile(s.historyPath(preset), raw, 0644); err != nil {
			return nil, err
		}
	}

	return &last, nil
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
