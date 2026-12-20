package catalog

import (
	"context"
	"slices"
	"strings"
	"unicode/utf8"
)

const (
	// maxFrameMatches keeps the assistant's answer short enough to read and cheap to send to the AI.
	maxFrameMatches = 10
	// maxOtherColours caps the colour list offered when the asked colour is not in stock.
	maxOtherColours = 20
	// maxColourQuery bounds the colour words a shopper can send.
	maxColourQuery = 40
)

// FrameSearch is what a shopper asks the assistant for. An empty field means "any".
type FrameSearch struct {
	// Type is "eyeglasses" or "sunglasses".
	Type string
	// Gender is "men" or "women" (both also get unisex frames), or "unisex" for unisex frames only.
	Gender string
	// Shape is one FrameShapes key, such as "round".
	Shape string
	// Colour holds words that must all appear in an option's colour, so "black" finds "Matte Black".
	Colour             string
	MinPrice, MaxPrice int
}

// FrameOption is one in-stock colour and size of a frame that fits the search.
type FrameOption struct {
	Slug     string `json:"slug"`
	Colour   string `json:"colour"`
	Size     string `json:"size"`
	Price    int    `json:"price"`
	OldPrice int    `json:"old_price"`
}

// FrameMatch is one frame the assistant may recommend, with only the options that fit.
type FrameMatch struct {
	Slug         string        `json:"slug"`
	Name         string        `json:"name"`
	Category     string        `json:"category"`
	Description  string        `json:"description"`
	Type         string        `json:"type"`
	Gender       string        `json:"gender"`
	PriceTier    string        `json:"price_tier"`
	Material     string        `json:"material"`
	Shapes       []string      `json:"shapes"`
	LensWidth    string        `json:"lens_width"`
	BridgeWidth  string        `json:"bridge_width"`
	TempleLength string        `json:"temple_length"`
	Featured     bool          `json:"featured"`
	Options      []FrameOption `json:"options"`
}

// FrameSearchResult is the assistant's answer. OtherColours is filled only when the asked colour found
// nothing, so the assistant can offer what is in stock instead (for example "Crystal Clear" for "white").
type FrameSearchResult struct {
	Frames       []FrameMatch `json:"frames"`
	OtherColours []string     `json:"other_colours"`
}

// frameOptionRow is one sellable, in-stock option joined with its main frame's shared details.
type frameOptionRow struct {
	RootID int
	Frame  FrameMatch
	Option FrameOption
}

// normalize trims and lower-cases the search, then rejects anything outside the known lists.
func (f FrameSearch) normalize() (FrameSearch, error) {
	f.Type = strings.ToLower(strings.TrimSpace(f.Type))
	f.Gender = strings.ToLower(strings.TrimSpace(f.Gender))
	f.Shape = strings.ToLower(strings.TrimSpace(f.Shape))
	f.Colour = strings.ToLower(strings.Join(strings.Fields(f.Colour), " "))
	if f.Type != "" && f.Type != "eyeglasses" && f.Type != "sunglasses" {
		return f, ErrInvalidFilter
	}
	if f.Gender != "" && f.Gender != "men" && f.Gender != "women" && f.Gender != "unisex" {
		return f, ErrInvalidFilter
	}
	if f.Shape != "" && !slices.ContainsFunc(FrameShapes, func(s struct{ Key, Name string }) bool { return s.Key == f.Shape }) {
		return f, ErrInvalidFilter
	}
	if utf8.RuneCountInString(f.Colour) > maxColourQuery {
		return f, ErrInvalidFilter
	}
	if f.MinPrice < 0 || f.MaxPrice < 0 || (f.MaxPrice > 0 && f.MinPrice > f.MaxPrice) {
		return f, ErrInvalidFilter
	}
	return f, nil
}

// SearchFrames finds in-stock frames for the shop assistant. The database applies type, gender, shape,
// price and stock; colour words are matched here so a miss can still report the colours in stock.
func (s ProductService) SearchFrames(ctx context.Context, search FrameSearch) (FrameSearchResult, error) {
	search, err := search.normalize()
	if err != nil {
		return FrameSearchResult{}, err
	}
	rows, err := s.Repository.ListFrameOptions(ctx, search)
	if err != nil {
		return FrameSearchResult{}, err
	}
	return groupFrames(rows, search.Colour), nil
}

// groupFrames keeps the rows' order (featured first, then newest), puts each frame's matching options
// together and stops at maxFrameMatches frames.
func groupFrames(rows []frameOptionRow, colour string) FrameSearchResult {
	result := FrameSearchResult{Frames: []FrameMatch{}, OtherColours: []string{}}
	position := map[int]int{}
	for _, row := range rows {
		if !colourMatches(row.Option.Colour, colour) {
			continue
		}
		if i, seen := position[row.RootID]; seen {
			result.Frames[i].Options = append(result.Frames[i].Options, row.Option)
			continue
		}
		if len(result.Frames) == maxFrameMatches {
			continue
		}
		frame := row.Frame
		frame.Options = []FrameOption{row.Option}
		position[row.RootID] = len(result.Frames)
		result.Frames = append(result.Frames, frame)
	}
	if len(result.Frames) == 0 && colour != "" {
		result.OtherColours = otherColours(rows)
	}
	return result
}

// colourMatches is true when every asked word is part of the option's colour, ignoring case.
func colourMatches(optionColour, colour string) bool {
	optionColour = strings.ToLower(optionColour)
	for _, word := range strings.Fields(colour) {
		if !strings.Contains(optionColour, word) {
			return false
		}
	}
	return true
}

// otherColours lists the distinct in-stock colours that fit every other filter, sorted and capped.
func otherColours(rows []frameOptionRow) []string {
	colours := []string{}
	for _, row := range rows {
		if row.Option.Colour != "" && !slices.ContainsFunc(colours, func(c string) bool { return strings.EqualFold(c, row.Option.Colour) }) {
			colours = append(colours, row.Option.Colour)
		}
	}
	slices.SortFunc(colours, func(a, b string) int { return strings.Compare(strings.ToLower(a), strings.ToLower(b)) })
	if len(colours) > maxOtherColours {
		colours = colours[:maxOtherColours]
	}
	return colours
}
