package internal

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHandleUndo_NoRecords(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	h := NewHandler(store, nil)

	body := `{"preset":"empty"}`
	req := httptest.NewRequest(http.MethodPost, "/api/undo", strings.NewReader(body))
	w := httptest.NewRecorder()
	h.HandleUndo(w, req)

	if w.Code != http.StatusBadRequest {
		t.Errorf("expected 400, got %d", w.Code)
	}
}

func TestHandleUndo_ReturnsDeletedRecord(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	h := NewHandler(store, nil)

	store.SaveRecord("test", TrainingRecord{Rate: 0.80, OldVal: 1.0, NextVal: 1.2})
	store.SaveRecord("test", TrainingRecord{Rate: 0.90, OldVal: 1.2, NextVal: 1.5})

	body := `{"preset":"test"}`
	req := httptest.NewRequest(http.MethodPost, "/api/undo", strings.NewReader(body))
	w := httptest.NewRecorder()
	h.HandleUndo(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}

	var resp undoResp
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal error: %v", err)
	}

	if resp.OldVal != 1.2 || resp.NextVal != 1.5 || resp.Rate != 0.90 {
		t.Errorf("unexpected response: %+v", resp)
	}

	records, _ := store.LoadHistory("test")
	if len(records) != 1 {
		t.Fatalf("expected 1 record left, got %d", len(records))
	}
	if records[0].Rate != 0.80 {
		t.Errorf("remaining should be first record, got %v", records[0].Rate)
	}
}

func TestHandleUndo_WrongMethod(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	h := NewHandler(store, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/undo", nil)
	w := httptest.NewRecorder()
	h.HandleUndo(w, req)

	if w.Code != http.StatusMethodNotAllowed {
		t.Errorf("expected 405, got %d", w.Code)
	}
}

func TestHandleSubmit_UsesPresetAlgorithmParams(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	store.SavePresets(&PresetsData{
		Presets: map[string]Preset{"test": {Sensitivity: 0.5, TargetRate: 0.9}},
	})
	h := NewHandler(store, nil)

	body := `{"preset":"test","rate":0.85,"old_val":100,"mode":0}`
	req := httptest.NewRequest(http.MethodPost, "/api/submit", strings.NewReader(body))
	w := httptest.NewRecorder()
	h.HandleSubmit(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}

	var resp submitResp
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal error: %v", err)
	}

	// 0.85 < target 0.9 in direct mode -> val must decrease.
	// With default target 0.6827, 0.85 would increase -> this proves preset params are used.
	if resp.NextVal >= 100 {
		t.Errorf("rate below custom target should decrease val, got %v", resp.NextVal)
	}
}

func TestHandleSubmit_UnknownPreset_UsesDefaults(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	h := NewHandler(store, nil)

	body := `{"preset":"nope","rate":0.85,"old_val":100,"mode":0}`
	req := httptest.NewRequest(http.MethodPost, "/api/submit", strings.NewReader(body))
	w := httptest.NewRecorder()
	h.HandleSubmit(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}

	var resp submitResp
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal error: %v", err)
	}

	// 0.85 > default target 0.6827 in direct mode -> val must increase.
	if resp.NextVal <= 100 {
		t.Errorf("rate above default target should increase val, got %v", resp.NextVal)
	}
}

func TestHandleSubmit_InvalidPresetParams_FallsBackToDefaults(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	store.SavePresets(&PresetsData{
		Presets: map[string]Preset{"test": {Sensitivity: 0, TargetRate: 0}},
	})
	h := NewHandler(store, nil)

	body := `{"preset":"test","rate":0.85,"old_val":100,"mode":0}`
	req := httptest.NewRequest(http.MethodPost, "/api/submit", strings.NewReader(body))
	w := httptest.NewRecorder()
	h.HandleSubmit(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}

	var resp submitResp
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal error: %v", err)
	}

	if resp.NextVal <= 100 {
		t.Errorf("zero params should fall back to defaults, val should increase, got %v", resp.NextVal)
	}
}
