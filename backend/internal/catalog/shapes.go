package catalog

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// FrameShapes is the fixed shape list in display order; migration 030 checks the same keys.
var FrameShapes = []struct{ Key, Name string }{
	{"round", "Round"}, {"oval", "Oval"}, {"rectangle", "Rectangle"}, {"square", "Square"},
	{"cat_eye", "Cat-eye"}, {"aviator", "Aviator"}, {"geometric", "Geometric"}, {"wayfarer", "Wayfarer"},
}

var (
	// ErrInvalidShape means a product or picture names a shape outside FrameShapes.
	ErrInvalidShape = errors.New("unknown frame shape")
	// ErrInvalidShapeImage means a shape picture is not one of our own product uploads.
	ErrInvalidShapeImage = errors.New("invalid shape picture")
)

// cleanShapes keeps known shapes once each, in display order, so the stored list never depends on click order.
func cleanShapes(shapes []string) ([]string, error) {
	chosen := map[string]bool{}
	for _, shape := range shapes {
		chosen[strings.TrimSpace(shape)] = true
	}
	clean := make([]string, 0, len(chosen))
	for _, shape := range FrameShapes {
		if chosen[shape.Key] {
			clean = append(clean, shape.Key)
			delete(chosen, shape.Key)
		}
	}
	if len(chosen) > 0 {
		return nil, ErrInvalidShape
	}
	return clean, nil
}

// Shape is one shape tile. ImageURL is the eyeglasses picture and SunglassImageURL the Sunglasses-tab picture;
// they are set independently and "" means the site's own drawing.
type Shape struct {
	Key              string `json:"key"`
	Name             string `json:"name"`
	ImageURL         string `json:"image_url"`
	SunglassImageURL string `json:"sunglass_image_url"`
}

// ShapePicture names which of a shape's two pictures to change.
type ShapePicture string

// The two pictures a shape tile has, one per home page tab.
const (
	EyeglassesPicture ShapePicture = "eyeglasses"
	SunglassesPicture ShapePicture = "sunglasses"
)

// ShapeStore reads and changes the shape pictures.
type ShapeStore interface {
	ShapeImages(ctx context.Context) (map[string]Shape, error)
	SetShapeImage(ctx context.Context, key string, picture ShapePicture, imageURL string) error
}

// ShapeService lists the shape tiles and lets the owner change their pictures.
type ShapeService struct{ Store ShapeStore }

// List returns every shape in display order with its picture.
func (s ShapeService) List(ctx context.Context) ([]Shape, error) {
	images, err := s.Store.ShapeImages(ctx)
	if err != nil {
		return nil, err
	}
	shapes := make([]Shape, 0, len(FrameShapes))
	for _, shape := range FrameShapes {
		saved := images[shape.Key]
		shapes = append(shapes, Shape{Key: shape.Key, Name: shape.Name, ImageURL: saved.ImageURL, SunglassImageURL: saved.SunglassImageURL})
	}
	return shapes, nil
}

// SetImage saves one of a shape's two pictures; "" goes back to the drawing. Like gallery photos, only our own
// product uploads are accepted.
func (s ShapeService) SetImage(ctx context.Context, key string, picture ShapePicture, imageURL string) error {
	if clean, err := cleanShapes([]string{key}); err != nil || len(clean) != 1 || (picture != EyeglassesPicture && picture != SunglassesPicture) {
		return ErrInvalidShape
	}
	imageURL = strings.TrimSpace(imageURL)
	if imageURL != "" {
		if gallery, err := cleanGallery([]string{imageURL}); err != nil || len(gallery) != 1 {
			return ErrInvalidShapeImage
		}
	}
	return s.Store.SetShapeImage(ctx, key, picture, imageURL)
}

// PostgresShapeStore keeps shape pictures in frame_shapes.
type PostgresShapeStore struct{ DB *sql.DB }

// ShapeImages reads both saved pictures of every shape by key.
func (r PostgresShapeStore) ShapeImages(ctx context.Context) (map[string]Shape, error) {
	rows, err := r.DB.QueryContext(ctx, `SELECT shape, image_url, sunglass_image_url FROM frame_shapes`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	images := map[string]Shape{}
	for rows.Next() {
		var s Shape
		if err := rows.Scan(&s.Key, &s.ImageURL, &s.SunglassImageURL); err != nil {
			return nil, err
		}
		images[s.Key] = s
	}
	return images, rows.Err()
}

// SetShapeImage saves one picture; the shape row always exists because migration 030 seeds all of them. The column
// comes from a fixed pair, never from request text.
func (r PostgresShapeStore) SetShapeImage(ctx context.Context, key string, picture ShapePicture, imageURL string) error {
	column := "image_url"
	if picture == SunglassesPicture {
		column = "sunglass_image_url"
	}
	_, err := r.DB.ExecContext(ctx, `UPDATE frame_shapes SET `+column+` = $2, updated_at = NOW() WHERE shape = $1`, key, imageURL)
	return err
}
