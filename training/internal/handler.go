package internal

import (
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"net/http"
	"time"
)

type Handler struct {
	store  *Store
	static fs.FS
}

func NewHandler(store *Store, static fs.FS) *Handler {
	return &Handler{store: store, static: static}
}

type submitReq struct {
	Preset string  `json:"preset"`
	Rate   float64 `json:"rate"`
	OldVal float64 `json:"old_val"`
	Mode   int     `json:"mode"`
}

type submitResp struct {
	NextVal float64 `json:"next_val"`
}

// algorithmParams returns the sensitivity and target rate for a preset,
// falling back to defaults when the preset is unknown or its values are invalid.
func (h *Handler) algorithmParams(preset string) (float64, float64) {
	sens := DefaultSensitivity
	target := DefaultTargetRate

	data, err := h.store.LoadPresets()
	if err != nil {
		return sens, target
	}
	if p, ok := data.Presets[preset]; ok {
		if p.Sensitivity > 0 {
			sens = p.Sensitivity
		}
		if p.TargetRate > 0 && p.TargetRate <= 1 {
			target = p.TargetRate
		}
	}
	return sens, target
}

func (h *Handler) HandleSubmit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", 405)
		return
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "bad request", 400)
		return
	}

	var req submitReq
	if err := json.Unmarshal(body, &req); err != nil {
		http.Error(w, "bad json", 400)
		return
	}

	sens, target := h.algorithmParams(req.Preset)
	next := Adjust(req.OldVal, req.Rate, req.Mode, sens, target)

	rec := TrainingRecord{
		Date:    time.Now().Format("2006-01-02 15:04:05"),
		Rate:    req.Rate,
		OldVal:  req.OldVal,
		NextVal: next,
	}

	if err := h.store.SaveRecord(req.Preset, rec); err != nil {
		log.Printf("SaveRecord error: %v", err)
		http.Error(w, "failed to save", 500)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(submitResp{NextVal: next})
}

type undoReq struct {
	Preset string `json:"preset"`
}

type undoResp struct {
	OldVal  float64 `json:"old_val"`
	NextVal float64 `json:"next_val"`
	Rate    float64 `json:"rate"`
}

func (h *Handler) HandleUndo(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", 405)
		return
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "bad request", 400)
		return
	}

	var req undoReq
	if err := json.Unmarshal(body, &req); err != nil {
		http.Error(w, "bad json", 400)
		return
	}

	rec, err := h.store.DeleteLastRecord(req.Preset)
	if err != nil {
		log.Printf("DeleteLastRecord error: %v", err)
		http.Error(w, "failed to undo", 500)
		return
	}
	if rec == nil {
		http.Error(w, "no records to undo", 400)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(undoResp{
		OldVal:  rec.OldVal,
		NextVal: rec.NextVal,
		Rate:    rec.Rate,
	})
}

func (h *Handler) HandleData(w http.ResponseWriter, r *http.Request) {
	preset := r.URL.Query().Get("preset")
	if preset == "" {
		http.Error(w, "missing preset", 400)
		return
	}

	records, err := h.store.LoadHistory(preset)
	if err != nil {
		http.Error(w, "failed to load", 500)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(records)
}

func (h *Handler) HandlePresets(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		presets, err := h.store.LoadPresets()
		if err != nil {
			http.Error(w, "failed to load", 500)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(presets)

	case http.MethodPost:
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, "bad request", 400)
			return
		}
		var data PresetsData
		if err := json.Unmarshal(body, &data); err != nil {
			http.Error(w, "bad json", 400)
			return
		}
		if err := h.store.SavePresets(&data); err != nil {
			http.Error(w, "failed to save", 500)
			return
		}
		w.WriteHeader(http.StatusOK)

	default:
		http.Error(w, "method not allowed", 405)
	}
}
