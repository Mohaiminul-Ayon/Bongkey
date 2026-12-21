// Package banners owns the shop's slide banners and the notice line above the menu: what the owner may save and which
// banners customers see today.
package banners

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// Places are the pages a banner can show on, in admin display order; migration 036 checks the same keys.
var Places = []string{"home", "mid", "all", "eyeglasses", "sunglasses", "men", "women"}

// Text limits keep the words inside the banner on a phone; the admin form uses the same numbers.
const (
	MaxTitle  = 34
	MaxText   = 90
	MaxButton = 22
	MaxNotice = 70
)

var (
	// ErrInvalid means the owner's banner or notice breaks a rule; nothing is saved.
	ErrInvalid = errors.New("invalid banner")
	// ErrNotFound means no banner has this id.
	ErrNotFound = errors.New("banner not found")
)

// Banner is one slide. The tall pair is an upright version for phones and may be empty; a video always has a still
// picture, which shows while it loads. FocusX and FocusY (0-100) are the spot that stays in view on every screen.
// StartsOn and EndsOn are inclusive Bangladesh dates (YYYY-MM-DD); "" means no limit on that side.
type Banner struct {
	ID           int    `json:"id"`
	Place        string `json:"place"`
	ImageURL     string `json:"image_url"`
	VideoURL     string `json:"video_url"`
	TallImageURL string `json:"tall_image_url"`
	TallVideoURL string `json:"tall_video_url"`
	FocusX       int    `json:"focus_x"`
	FocusY       int    `json:"focus_y"`
	Title        string `json:"title"`
	Text         string `json:"text"`
	Button       string `json:"button"`
	Link         string `json:"link"`
	StartsOn     string `json:"starts_on"`
	EndsOn       string `json:"ends_on"`
	Active       bool   `json:"active"`
}

// Files are our own uploads or the banner files that ship with the site, never an outside address.
var (
	imagePattern = regexp.MustCompile(`^/(uploads|images)/banners/[a-z0-9-]+\.(jpg|jpeg|png|webp)$`)
	videoPattern = regexp.MustCompile(`^/(uploads|images)/banners/[a-z0-9-]+\.(mp4|webm)$`)
	// A button opens a page of this shop; "//host" would leave it, so the second character is never a slash.
	linkPattern = regexp.MustCompile(`^/([A-Za-z0-9_-][A-Za-z0-9_/?=&-]*)?$`)
)

// optional accepts an empty value or one that matches the pattern.
func optional(pattern *regexp.Regexp, value string) bool {
	return value == "" || (len(value) <= 300 && pattern.MatchString(value))
}

// validDay accepts "" or a real calendar date.
func validDay(day string) bool {
	if day == "" {
		return true
	}
	_, err := time.Parse(time.DateOnly, day)
	return err == nil
}

// Validate trims the words and checks every field before a save.
func Validate(b Banner) (Banner, error) {
	b.Title, b.Text, b.Button, b.Link = strings.TrimSpace(b.Title), strings.TrimSpace(b.Text), strings.TrimSpace(b.Button), strings.TrimSpace(b.Link)
	switch {
	case !slices.Contains(Places, b.Place):
		return Banner{}, ErrInvalid
	case b.ImageURL == "" || !optional(imagePattern, b.ImageURL) || !optional(videoPattern, b.VideoURL):
		return Banner{}, ErrInvalid
	case !optional(imagePattern, b.TallImageURL) || !optional(videoPattern, b.TallVideoURL) || (b.TallVideoURL != "" && b.TallImageURL == ""):
		return Banner{}, ErrInvalid
	case b.FocusX < 0 || b.FocusX > 100 || b.FocusY < 0 || b.FocusY > 100:
		return Banner{}, ErrInvalid
	case utf8.RuneCountInString(b.Title) > MaxTitle || utf8.RuneCountInString(b.Text) > MaxText || utf8.RuneCountInString(b.Button) > MaxButton:
		return Banner{}, ErrInvalid
	case len(b.Link) > 200 || (b.Link != "" && !linkPattern.MatchString(b.Link)) || (b.Button != "" && b.Link == ""):
		return Banner{}, ErrInvalid
	// Plain YYYY-MM-DD text sorts like the dates themselves.
	case !validDay(b.StartsOn) || !validDay(b.EndsOn) || (b.StartsOn != "" && b.EndsOn != "" && b.EndsOn < b.StartsOn):
		return Banner{}, ErrInvalid
	}
	return b, nil
}

// showing says whether customers see a banner on the given Bangladesh date.
func showing(b Banner, today string) bool {
	return b.Active && (b.StartsOn == "" || b.StartsOn <= today) && (b.EndsOn == "" || b.EndsOn >= today)
}

// Store reads and saves banners in their display order, and the notice line; PostgresStore is the production one.
type Store interface {
	List(context.Context) ([]Banner, error)
	Create(context.Context, Banner) (Banner, error)
	Update(context.Context, Banner) error
	Delete(context.Context, int) error
	Reorder(context.Context, []int) error
	Notice(context.Context) (string, error)
	SetNotice(context.Context, string) error
}

// Service applies the banner rules around the store.
type Service struct{ Store Store }

// Shop is what the shop pages show: the notice line and the banners, in order.
type Shop struct {
	Notice  string   `json:"notice"`
	Banners []Banner `json:"banners"`
}

// dhaka is Bangladesh time; the country has no daylight saving.
var dhaka = time.FixedZone("Asia/Dhaka", 6*60*60)

// Showing returns the notice and only the banners customers may see now, so a hidden or future one never leaves the
// server.
func (s Service) Showing(ctx context.Context, now time.Time) (Shop, error) {
	shop, err := s.All(ctx)
	if err != nil {
		return Shop{}, err
	}
	today := now.In(dhaka).Format(time.DateOnly)
	shop.Banners = slices.DeleteFunc(shop.Banners, func(b Banner) bool { return !showing(b, today) })
	return shop, nil
}

// All returns the notice and every banner for the admin page.
func (s Service) All(ctx context.Context) (Shop, error) {
	list, err := s.Store.List(ctx)
	if err != nil {
		return Shop{}, err
	}
	notice, err := s.Store.Notice(ctx)
	return Shop{Notice: notice, Banners: list}, err
}

// Create validates a banner and adds it at the end of the order.
func (s Service) Create(ctx context.Context, b Banner) (Banner, error) {
	b, err := Validate(b)
	if err != nil {
		return Banner{}, err
	}
	return s.Store.Create(ctx, b)
}

// Update validates and saves an existing banner; its place in the order does not change.
func (s Service) Update(ctx context.Context, b Banner) (Banner, error) {
	b, err := Validate(b)
	if err != nil {
		return Banner{}, err
	}
	return b, s.Store.Update(ctx, b)
}

// Delete removes a banner.
func (s Service) Delete(ctx context.Context, id int) error { return s.Store.Delete(ctx, id) }

// Reorder saves the banners' order as the given ids, first to last. Ids that were deleted meanwhile are skipped.
func (s Service) Reorder(ctx context.Context, ids []int) error {
	if len(ids) == 0 || len(ids) > 500 {
		return ErrInvalid
	}
	return s.Store.Reorder(ctx, ids)
}

// SetNotice saves the line above the menu; "" hides it.
func (s Service) SetNotice(ctx context.Context, text string) error {
	text = strings.TrimSpace(text)
	if utf8.RuneCountInString(text) > MaxNotice {
		return ErrInvalid
	}
	return s.Store.SetNotice(ctx, text)
}
