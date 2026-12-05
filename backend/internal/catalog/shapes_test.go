package catalog

import (
	"context"
	"errors"
	"testing"
)

// TestCleanShapesKeepsListOrder stores each known shape once in display order and refuses unknown ones.
func TestCleanShapesKeepsListOrder(t *testing.T) {
	got, err := cleanShapes([]string{"oval", " round ", "oval"})
	if err != nil || len(got) != 2 || got[0] != "round" || got[1] != "oval" {
		t.Fatalf("got %v %v, want [round oval]", got, err)
	}
	if got, err := cleanShapes(nil); err != nil || len(got) != 0 {
		t.Fatalf("no shapes: %v %v", got, err)
	}
	if _, err := cleanShapes([]string{"round", "heart"}); !errors.Is(err, ErrInvalidShape) {
		t.Fatalf("unknown shape: %v", err)
	}
}

type shapeStoreStub struct{ saved map[string]Shape }

func (s *shapeStoreStub) ShapeImages(context.Context) (map[string]Shape, error) { return s.saved, nil }
func (s *shapeStoreStub) SetShapeImage(_ context.Context, key string, picture ShapePicture, url string) error {
	shape := s.saved[key]
	if picture == SunglassesPicture {
		shape.SunglassImageURL = url
	} else {
		shape.ImageURL = url
	}
	s.saved[key] = shape
	return nil
}

// TestShapePictures lists all eight shapes in order with both pictures, keeps the eyeglasses and sunglasses pictures
// apart, and only accepts our own uploads, a known picture kind, or a reset.
func TestShapePictures(t *testing.T) {
	store := &shapeStoreStub{saved: map[string]Shape{}}
	service := ShapeService{Store: store}
	if err := service.SetImage(context.Background(), "cat_eye", EyeglassesPicture, "/uploads/products/cat.jpg"); err != nil {
		t.Fatal(err)
	}
	if err := service.SetImage(context.Background(), "cat_eye", SunglassesPicture, "/uploads/products/cat-sun.jpg"); err != nil {
		t.Fatal(err)
	}
	shapes, err := service.List(context.Background())
	if err != nil || len(shapes) != len(FrameShapes) || shapes[0].Key != "round" || shapes[4].Name != "Cat-eye" || shapes[4].ImageURL != "/uploads/products/cat.jpg" || shapes[4].SunglassImageURL != "/uploads/products/cat-sun.jpg" {
		t.Fatalf("shapes %+v %v", shapes, err)
	}
	for name, tc := range map[string]struct {
		key     string
		picture ShapePicture
		url     string
		want    error
	}{
		"unknown shape":   {"heart", EyeglassesPicture, "", ErrInvalidShape},
		"unknown kind":    {"round", "kids", "", ErrInvalidShape},
		"outside address": {"round", SunglassesPicture, "https://example.com/a.jpg", ErrInvalidShapeImage},
		"path escape":     {"round", EyeglassesPicture, "/uploads/products/../../secret", ErrInvalidShapeImage},
	} {
		if err := service.SetImage(context.Background(), tc.key, tc.picture, tc.url); !errors.Is(err, tc.want) {
			t.Fatalf("%s: %v", name, err)
		}
	}
	if err := service.SetImage(context.Background(), "cat_eye", SunglassesPicture, ""); err != nil || store.saved["cat_eye"].SunglassImageURL != "" || store.saved["cat_eye"].ImageURL == "" {
		t.Fatalf("reset of the sunglasses picture only: %v %+v", err, store.saved["cat_eye"])
	}
}
