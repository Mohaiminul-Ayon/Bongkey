package catalog

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
)

// TestSearchFramesRejectsUnknownFilters stops bad assistant input before the database is asked.
func TestSearchFramesRejectsUnknownFilters(t *testing.T) {
	service := ProductService{Repository: PostgresProductRepository{}}
	for _, test := range []struct {
		name   string
		search FrameSearch
		want   error
	}{
		{"unknown type", FrameSearch{Type: "goggles"}, ErrInvalidFilter},
		{"unknown gender", FrameSearch{Gender: "kids"}, ErrInvalidFilter},
		{"unknown shape", FrameSearch{Shape: "heart"}, ErrInvalidFilter},
		{"shape name instead of key", FrameSearch{Shape: "Cat-eye"}, ErrInvalidFilter},
		{"long colour text", FrameSearch{Colour: strings.Repeat("a", maxColourQuery+1)}, ErrInvalidFilter},
		{"negative price", FrameSearch{MinPrice: -1}, ErrInvalidFilter},
		{"min above max", FrameSearch{MinPrice: 3000, MaxPrice: 1000}, ErrInvalidFilter},
		{"mixed case values reach storage", FrameSearch{Type: " Sunglasses ", Gender: "WOMEN", Shape: "Cat_Eye", Colour: "  Matte   Black "}, ErrUnavailable},
		{"empty search reaches storage", FrameSearch{}, ErrUnavailable},
	} {
		t.Run(test.name, func(t *testing.T) {
			if _, err := service.SearchFrames(context.Background(), test.search); !errors.Is(err, test.want) {
				t.Fatalf("SearchFrames error = %v, want %v", err, test.want)
			}
		})
	}
}

// row builds one option row for grouping tests.
func row(rootID int, colour string, price int) frameOptionRow {
	return frameOptionRow{RootID: rootID, Frame: FrameMatch{Slug: fmt.Sprintf("frame-%d", rootID)}, Option: FrameOption{Slug: fmt.Sprintf("frame-%d-%s", rootID, colour), Colour: colour, Price: price}}
}

// TestGroupFramesKeepsOrderAndMatchingOptions checks grouping, colour words and the 10-frame cap.
func TestGroupFramesKeepsOrderAndMatchingOptions(t *testing.T) {
	rows := []frameOptionRow{row(9, "Matte Black", 1200), row(9, "Brown", 1200), row(4, "Charcoal Black", 1500), row(9, "Black Gold", 1300)}

	result := groupFrames(rows, "black")
	if len(result.Frames) != 2 || result.Frames[0].Slug != "frame-9" || result.Frames[1].Slug != "frame-4" {
		t.Fatalf("frames = %+v, want frame-9 then frame-4", result.Frames)
	}
	if got := len(result.Frames[0].Options); got != 2 {
		t.Fatalf("frame-9 options = %d, want the two black ones", got)
	}
	if len(result.OtherColours) != 0 {
		t.Fatalf("other colours = %v, want none when something matched", result.OtherColours)
	}

	if result := groupFrames(rows, "black gold"); len(result.Frames) != 1 || len(result.Frames[0].Options) != 1 {
		t.Fatalf("every word must match: %+v", result.Frames)
	}
	if result := groupFrames(rows, ""); len(result.Frames[0].Options) != 3 {
		t.Fatalf("no colour keeps every option: %+v", result.Frames[0].Options)
	}

	many := []frameOptionRow{}
	for id := 20; id > 0; id-- {
		many = append(many, row(id, "Black", 1000))
	}
	if result := groupFrames(many, ""); len(result.Frames) != maxFrameMatches || result.Frames[0].Slug != "frame-20" {
		t.Fatalf("cap: got %d frames starting %q", len(result.Frames), result.Frames[0].Slug)
	}
}

// TestGroupFramesOffersOtherColours lists what is in stock when the asked colour finds nothing.
func TestGroupFramesOffersOtherColours(t *testing.T) {
	rows := []frameOptionRow{row(1, "Crystal Clear", 1000), row(2, "black", 1000), row(3, "Black", 1000), row(4, "", 1000)}
	result := groupFrames(rows, "white")
	if len(result.Frames) != 0 {
		t.Fatalf("frames = %+v, want none", result.Frames)
	}
	if want := []string{"black", "Crystal Clear"}; !slices.Equal(result.OtherColours, want) {
		t.Fatalf("other colours = %v, want %v (sorted, no duplicates, no blanks)", result.OtherColours, want)
	}
	if result := groupFrames(nil, ""); result.Frames == nil || result.OtherColours == nil {
		t.Fatal("empty result must still be JSON lists, not null")
	}
}
