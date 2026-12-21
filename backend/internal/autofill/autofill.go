// Package autofill suggests the product form's boxes from photos of a frame and what staff say about it, and learns from
// how the shop changes those suggestions. It only suggests: nothing reaches the catalog until a person saves the form.
package autofill

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"

	"bongkey/backend/internal/catalog"
	"bongkey/backend/internal/models"
)

var (
	// ErrOff means autofill is not switched on; the form still works by hand.
	ErrOff = errors.New("product autofill is off")
	// ErrPhotos means the photos are missing, too many, too large, or not our own uploads.
	ErrPhotos = errors.New("invalid product photos")
	// ErrNote means the staff note is too long.
	ErrNote = errors.New("invalid product note")
	// ErrVoice means the recording is empty, too long, or not a WAV file.
	ErrVoice = errors.New("invalid voice recording")
	// ErrDailyLimit means the shop reached today's number of requests.
	ErrDailyLimit = errors.New("product autofill daily limit reached")
	// ErrBusy means Gemini is overloaded or its free quota is used up for now.
	ErrBusy = errors.New("product autofill provider is busy")
	// ErrProvider means Gemini failed; the cause is wrapped for logs, never shown to staff.
	ErrProvider = errors.New("product autofill provider failed")
)

const (
	// maxPhotos is how many photos of one frame are read.
	maxPhotos = 4
	// maxPhotoBytes bounds all photos of one request together.
	maxPhotoBytes = 12 << 20
	// maxNote bounds the staff note in characters; about three minutes of talking.
	maxNote = 2000
	// MaxVoiceBytes is two minutes of the 16 kHz mono WAV the admin page records, with a little room.
	MaxVoiceBytes = 4 << 20
	// maxTaka stops a misheard price or count from being absurd; a person still checks every number.
	maxTaka = 1_000_000
	// maxLessons is how many past corrections are sent, newest first.
	maxLessons = 15
	// lessonRows is how many changed products are searched for lessons; many only have an empty box filled in.
	lessonRows = 60
	// maxKnownNames is how many product names are sent so a new name does not repeat one.
	maxKnownNames = 200
)

// frameTypes, genders and brandTiers are the values the product form offers.
var (
	brandTiers = []string{"budget", "mid_range", "premium"}
	frameTypes = []string{"blue_cut", "sunglass", "prescription_ready", "premium_frame"}
	genders    = []string{"men", "women", "unisex"}
)

// boxNames are all boxes the AI may answer, by the form's own names.
var boxNames = append(jsonNames(Fields{}), jsonNames(Said{})...)

// jsonNames lists a struct's JSON names, so the names are written down only once.
func jsonNames(value any) []string {
	names := []string{}
	for _, field := range reflect.VisibleFields(reflect.TypeOf(value)) {
		names = append(names, field.Tag.Get("json"))
	}
	return names
}

// Fields are the product boxes the AI may fill from photos, and the ones it learns the shop's taste for.
type Fields struct {
	Name         string   `json:"name"`
	Description  string   `json:"description"`
	CategoryID   int      `json:"category_id"`
	FrameType    string   `json:"frame_type"`
	Gender       string   `json:"gender"`
	Color        string   `json:"color"`
	Shapes       []string `json:"shapes"`
	Material     string   `json:"material"`
	LensWidth    string   `json:"lens_width"`
	BridgeWidth  string   `json:"bridge_width"`
	TempleLength string   `json:"temple_length"`
}

// Said are the boxes a photo cannot prove, so they are filled only from the staff note. They are never learned from:
// one frame's price says nothing about the next.
type Said struct {
	Price         int    `json:"price"`
	OldPrice      int    `json:"old_price"`
	StockQuantity int    `json:"stock_quantity"`
	Size          string `json:"size"`
	BrandTier     string `json:"brand_tier"`
}

// Answer is what the AI returns. Told names the boxes the note itself decided; those may replace what a person or a
// preset put in the form, everything else may not.
type Answer struct {
	Fields
	Said
	Told    []string `json:"told"`
	Warning string   `json:"warning"`
}

// Suggestion is one checked answer. ID comes back when the product is saved, so the shop's changes can be learned.
type Suggestion struct {
	ID      int64    `json:"id"`
	Fields  Fields   `json:"fields"`
	Said    Said     `json:"said"`
	Told    []string `json:"told"`
	Warning string   `json:"warning"`
}

// Request is what staff send: photos, a note, or both. Form holds the boxes as they are now when the note asks for a
// change to a form that is already filled.
type Request struct {
	Photos []string          `json:"photos"`
	Note   string            `json:"note"`
	Form   map[string]string `json:"form"`
}

// Correction is one earlier suggestion and what the shop saved instead.
type Correction struct{ Suggested, Final Fields }

// Photo is one image as Gemini needs it.
type Photo struct {
	MimeType string
	Data     []byte
}

// Question is everything sent to the AI for one frame.
type Question struct {
	Photos     []Photo
	Note       string
	Form       map[string]string
	Categories []models.Category
	KnownNames []string
	Lessons    []string
}

// Store keeps suggestions and what the shop changed.
type Store interface {
	// Start records one request and returns its ID with today's total, this one included.
	Start(ctx context.Context) (id int64, today int, err error)
	SaveSuggested(ctx context.Context, id int64, fields Fields) error
	Learn(ctx context.Context, id int64, productID int, final Fields) error
	Corrections(ctx context.Context, limit int) ([]Correction, error)
	ProductNames(ctx context.Context, limit int) ([]string, error)
}

// Categories lists the shop's categories.
type Categories interface {
	List(ctx context.Context) ([]models.Category, error)
}

// Model is the AI.
type Model interface {
	Ask(ctx context.Context, question Question) (Answer, error)
	// Listen writes down a WAV recording; english turns any language into clear English. "" means nobody spoke.
	Listen(ctx context.Context, wav []byte, english bool) (string, error)
}

// Service turns photos and notes into a suggestion and remembers corrections.
type Service struct {
	// HasKey is false when the server has no Gemini key; autofill then stays off whatever the owner chose.
	HasKey bool
	// Settings reads the owner's switch and how many requests all staff may make today.
	Settings func(context.Context) (on bool, dailyLimit int, err error)
	// UploadDir is the folder of the admin product-image upload; photos are read only from here.
	UploadDir  string
	Store      Store
	Categories Categories
	Model      Model
}

// limit returns today's request limit, or ErrOff while autofill is switched off.
func (s Service) limit(ctx context.Context) (int, error) {
	if !s.HasKey || s.Settings == nil {
		return 0, ErrOff
	}
	on, daily, err := s.Settings(ctx)
	if err == nil && !on {
		err = ErrOff
	}
	return daily, err
}

// On tells the product form whether to offer autofill; settings that cannot be read count as off.
func (s Service) On(ctx context.Context) bool {
	_, err := s.limit(ctx)
	return err == nil
}

// start counts one request against the day's limit and returns its ID. It runs before Gemini is asked, so a failing
// provider cannot be retried without end.
func (s Service) start(ctx context.Context, dailyLimit int) (int64, error) {
	id, today, err := s.Store.Start(ctx)
	if err == nil && today > dailyLimit {
		err = ErrDailyLimit
	}
	return id, err
}

// Listen writes down what staff said, for them to check before it is used. The recording is not kept.
func (s Service) Listen(ctx context.Context, wav []byte, english bool) (string, error) {
	dailyLimit, err := s.limit(ctx)
	if err != nil {
		return "", err
	}
	if len(wav) > MaxVoiceBytes || http.DetectContentType(wav) != "audio/wave" {
		return "", ErrVoice
	}
	if _, err := s.start(ctx, dailyLimit); err != nil {
		return "", err
	}
	text, err := s.Model.Listen(ctx, wav, english)
	return cut(text, maxNote), err
}

// Suggest reads the uploaded photos and the note, and returns boxes for a person to check.
func (s Service) Suggest(ctx context.Context, req Request) (Suggestion, error) {
	dailyLimit, err := s.limit(ctx)
	if err != nil {
		return Suggestion{}, err
	}
	note := strings.TrimSpace(req.Note)
	if len([]rune(note)) > maxNote {
		return Suggestion{}, ErrNote
	}
	photos, err := s.readPhotos(req.Photos)
	if err != nil {
		return Suggestion{}, err
	}
	if len(photos) == 0 && note == "" {
		return Suggestion{}, ErrPhotos
	}
	id, err := s.start(ctx, dailyLimit)
	if err != nil {
		return Suggestion{}, err
	}
	question := Question{Photos: photos, Note: note, Form: req.Form}
	if question.Categories, err = s.Categories.List(ctx); err != nil {
		return Suggestion{}, err
	}
	if question.KnownNames, err = s.Store.ProductNames(ctx, maxKnownNames); err != nil {
		return Suggestion{}, err
	}
	corrections, err := s.Store.Corrections(ctx, lessonRows)
	if err != nil {
		return Suggestion{}, err
	}
	question.Lessons = lessons(corrections)
	answer, err := s.Model.Ask(ctx, question)
	if err != nil {
		return Suggestion{}, err
	}
	fields := clean(answer.Fields, question.Categories)
	if err := s.Store.SaveSuggested(ctx, id, fields); err != nil {
		return Suggestion{}, err
	}
	said, told := cleanSaid(answer, note)
	return Suggestion{ID: id, Fields: fields, Said: said, Told: told, Warning: cut(answer.Warning, 300)}, nil
}

// Learn remembers what the shop saved. suggestionID links a new product to its suggestion; later edits of the same
// product pass 0 and replace what was learned, so the last word counts.
func (s Service) Learn(ctx context.Context, suggestionID int64, productID int, final Fields) error {
	if final.Shapes == nil {
		final.Shapes = []string{}
	}
	return s.Store.Learn(ctx, suggestionID, productID, final)
}

// readPhotos loads up to maxPhotos of our own uploads. The rest of the address must be a plain file name, so it cannot
// point outside the upload folder.
func (s Service) readPhotos(urls []string) ([]Photo, error) {
	if len(urls) > maxPhotos {
		return nil, ErrPhotos
	}
	photos := make([]Photo, 0, len(urls))
	room := int64(maxPhotoBytes)
	for _, url := range urls {
		name, ok := strings.CutPrefix(url, "/uploads/products/")
		if !ok || name == "" || strings.HasPrefix(name, ".") || strings.ContainsAny(name, `/\:`) {
			return nil, ErrPhotos
		}
		data, err := readUpTo(filepath.Join(s.UploadDir, name), room)
		if err != nil {
			return nil, err
		}
		room -= int64(len(data))
		mime := http.DetectContentType(data)
		if mime != "image/jpeg" && mime != "image/png" && mime != "image/webp" {
			return nil, ErrPhotos
		}
		photos = append(photos, Photo{MimeType: mime, Data: data})
	}
	return photos, nil
}

// readUpTo reads one upload and refuses a missing file or one larger than the room left.
func readUpTo(path string, room int64) ([]byte, error) {
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrPhotos
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, room+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > room {
		return nil, ErrPhotos
	}
	return data, nil
}

// clean keeps only values the form accepts, because an AI answer is outside input like any other.
func clean(f Fields, categories []models.Category) Fields {
	if !slices.ContainsFunc(categories, func(c models.Category) bool { return c.ID == f.CategoryID }) {
		f.CategoryID = 0
	}
	if !slices.Contains(frameTypes, f.FrameType) {
		f.FrameType = ""
	}
	if !slices.Contains(genders, f.Gender) {
		f.Gender = ""
	}
	shapes := []string{}
	for _, shape := range catalog.FrameShapes {
		if slices.Contains(f.Shapes, shape.Key) {
			shapes = append(shapes, shape.Key)
		}
	}
	f.Shapes = shapes
	f.Name, f.Description, f.Color = cut(f.Name, 120), cut(f.Description, 1500), cut(f.Color, 60)
	f.Material, f.LensWidth = cut(f.Material, 60), cut(f.LensWidth, 20)
	f.BridgeWidth, f.TempleLength = cut(f.BridgeWidth, 20), cut(f.TempleLength, 20)
	return f
}

// cleanSaid keeps the told boxes that exist and the numbers that make sense. Without a note nothing was said, so an AI
// that made up a price or stock count from a photo is ignored.
func cleanSaid(answer Answer, note string) (Said, []string) {
	told := []string{}
	if note == "" {
		return Said{}, told
	}
	said := answer.Said
	for _, number := range []*int{&said.Price, &said.OldPrice, &said.StockQuantity} {
		if *number < 0 || *number > maxTaka {
			*number = 0
		}
	}
	said.Size = cut(said.Size, 30)
	if !slices.Contains(brandTiers, said.BrandTier) {
		said.BrandTier = ""
	}
	for _, name := range boxNames {
		if slices.Contains(answer.Told, name) {
			told = append(told, name)
		}
	}
	return said, told
}

// cut trims text and keeps at most limit characters.
func cut(text string, limit int) string {
	text = strings.TrimSpace(text)
	if runes := []rune(text); len(runes) > limit {
		return string(runes[:limit])
	}
	return text
}

// lessons words the newest corrections, one per frame. A box the AI left empty is not a mistake, so filling it by
// hand teaches nothing; saying otherwise would push the AI to guess sizes and materials.
func lessons(corrections []Correction) []string {
	list := []string{}
	for _, c := range corrections {
		changed := []string{}
		before, after := reflect.ValueOf(c.Suggested), reflect.ValueOf(c.Final)
		for i := range before.NumField() {
			was := fmt.Sprint(before.Field(i).Interface())
			now := fmt.Sprint(after.Field(i).Interface())
			if was == now || was == "" || was == "0" || was == "[]" {
				continue
			}
			box := before.Type().Field(i).Tag.Get("json")
			changed = append(changed, fmt.Sprintf("%s: %q was changed to %q", box, cut(was, 700), cut(now, 700)))
		}
		if len(changed) > 0 {
			list = append(list, strings.Join(changed, "\n"))
		}
		if len(list) == maxLessons {
			break
		}
	}
	return list
}
