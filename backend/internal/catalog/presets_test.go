package catalog

import (
	"context"
	"errors"
	"strings"
	"testing"

	"bongkey/backend/internal/models"
)

// fakePresets remembers the last saved name.
type fakePresets struct {
	PresetStore
	name string
}

func (f *fakePresets) SavePreset(_ context.Context, name string, _ PresetBoxes) error {
	f.name = name
	return nil
}

// TestPresetSaveChecksInput refuses presets that could not be shown or used.
func TestPresetSaveChecksInput(t *testing.T) {
	for _, test := range []struct {
		name, preset string
		boxes        PresetBoxes
		ok           bool
	}{
		{"good", "  Men, budget ", PresetBoxes{CategoryID: 3, Gender: "men"}, true},
		{"no name", "  ", PresetBoxes{}, false},
		{"long name", strings.Repeat("n", 61), PresetBoxes{}, false},
		{"long box", "x", PresetBoxes{Material: strings.Repeat("m", 101)}, false},
		{"negative alert", "x", PresetBoxes{LowStockThreshold: -1}, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			store := &fakePresets{}
			err := PresetService{Store: store}.Save(context.Background(), test.preset, test.boxes)
			if test.ok && (err != nil || store.name != "Men, budget") {
				t.Fatalf("saved %q, error %v", store.name, err)
			}
			if !test.ok && (!errors.Is(err, ErrInvalidPreset) || store.name != "") {
				t.Fatalf("saved %q, error %v, want ErrInvalidPreset", store.name, err)
			}
		})
	}
}

// savedInput captures what the service passes to the database.
type savedInput struct {
	ProductRepository
	input ProductInput
}

func (s *savedInput) Save(_ context.Context, _ int, input ProductInput) (models.Product, error) {
	s.input = input
	return models.Product{}, nil
}

// TestModeratorProductStaysHidden proves a product that needs the owner's check cannot be published or featured.
func TestModeratorProductStaysHidden(t *testing.T) {
	for _, needsCheck := range []bool{true, false} {
		repository := &savedInput{}
		_, err := ProductService{Repository: repository}.Save(context.Background(), 0, ProductInput{CategoryID: 1, Name: "Frame", Price: 100, IsActive: true, IsFeatured: true, NeedsOwnerCheck: needsCheck})
		if err != nil {
			t.Fatal(err)
		}
		if repository.input.IsActive == needsCheck || repository.input.IsFeatured == needsCheck {
			t.Fatalf("needs check %v: saved active %v, featured %v", needsCheck, repository.input.IsActive, repository.input.IsFeatured)
		}
	}
}
