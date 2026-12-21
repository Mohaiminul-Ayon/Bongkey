package catalog

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// ErrInvalidPreset means a preset has no usable name or a box that is too long.
var ErrInvalidPreset = errors.New("invalid product preset")

// PresetBoxes are the product boxes that stay the same for many frames. Price and stock are left out on purpose:
// they must be typed for each frame.
type PresetBoxes struct {
	CategoryID        int    `json:"category_id"`
	Gender            string `json:"gender"`
	BrandTier         string `json:"brand_tier"`
	FrameType         string `json:"frame_type"`
	Material          string `json:"material"`
	Size              string `json:"size"`
	LensWidth         string `json:"lens_width"`
	BridgeWidth       string `json:"bridge_width"`
	TempleLength      string `json:"temple_length"`
	LowStockThreshold int    `json:"low_stock_threshold"`
}

// Preset is one named set of boxes.
type Preset struct {
	ID    int         `json:"id"`
	Name  string      `json:"name"`
	Boxes PresetBoxes `json:"boxes"`
}

// PresetStore keeps the shop's presets.
type PresetStore interface {
	Presets(ctx context.Context) ([]Preset, error)
	SavePreset(ctx context.Context, name string, boxes PresetBoxes) error
	DeletePreset(ctx context.Context, id int) error
}

// PresetService lists the presets for all staff and lets the owner change them.
type PresetService struct{ Store PresetStore }

// List returns every preset by name.
func (s PresetService) List(ctx context.Context) ([]Preset, error) { return s.Store.Presets(ctx) }

// Save adds a preset, or replaces the one with the same name. The boxes only fill a form that is checked again when
// the product is saved, so just their size is limited here.
func (s PresetService) Save(ctx context.Context, name string, boxes PresetBoxes) error {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 60 || boxes.CategoryID < 0 || boxes.LowStockThreshold < 0 || boxes.LowStockThreshold > maxLowStockThreshold {
		return ErrInvalidPreset
	}
	for _, value := range []string{boxes.Gender, boxes.BrandTier, boxes.FrameType, boxes.Material, boxes.Size, boxes.LensWidth, boxes.BridgeWidth, boxes.TempleLength} {
		if len(value) > 100 {
			return ErrInvalidPreset
		}
	}
	return s.Store.SavePreset(ctx, name, boxes)
}

// Delete removes a preset; products made with it stay as they are.
func (s PresetService) Delete(ctx context.Context, id int) error {
	return s.Store.DeletePreset(ctx, id)
}

// PostgresPresetStore persists presets in PostgreSQL.
type PostgresPresetStore struct{ DB *sql.DB }

// Presets reads every preset by name.
func (p PostgresPresetStore) Presets(ctx context.Context) ([]Preset, error) {
	rows, err := p.DB.QueryContext(ctx, `SELECT id, name, boxes FROM product_presets ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	presets := []Preset{}
	for rows.Next() {
		var preset Preset
		var boxes []byte
		if err := rows.Scan(&preset.ID, &preset.Name, &boxes); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(boxes, &preset.Boxes); err != nil {
			return nil, err
		}
		presets = append(presets, preset)
	}
	return presets, rows.Err()
}

// SavePreset inserts a preset or replaces the boxes of the one with this name.
func (p PostgresPresetStore) SavePreset(ctx context.Context, name string, boxes PresetBoxes) error {
	value, err := json.Marshal(boxes)
	if err != nil {
		return err
	}
	_, err = p.DB.ExecContext(ctx, `INSERT INTO product_presets (name, boxes) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET boxes = EXCLUDED.boxes`, name, value)
	return err
}

// DeletePreset removes one preset; an unknown ID is already gone.
func (p PostgresPresetStore) DeletePreset(ctx context.Context, id int) error {
	_, err := p.DB.ExecContext(ctx, `DELETE FROM product_presets WHERE id = $1`, id)
	return err
}
