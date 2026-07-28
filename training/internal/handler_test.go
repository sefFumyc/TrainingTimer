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
