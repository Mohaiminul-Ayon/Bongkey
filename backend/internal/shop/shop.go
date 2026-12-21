// Package shop owns the texts and switches the owner edits in the admin panel: contact details, the home page's
// sections, the return policy, the voice assistant and the owner's own email alerts.
package shop

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"bongkey/backend/internal/config"
	"bongkey/backend/internal/invoice"
	"bongkey/backend/internal/mail"
)

// ErrUnknownPart means the settings page named a part that does not exist.
var ErrUnknownPart = errors.New("unknown settings part")

// Invalid is a rule the owner's input broke, in words the admin page can show.
type Invalid string

// Error returns the message for the admin page.
func (e Invalid) Error() string { return string(e) }

// Contact is how customers reach the shop; an empty field is not shown anywhere.
type Contact struct {
	Phone     string `json:"phone"`
	WhatsApp  string `json:"whatsapp"`
	Email     string `json:"email"`
	Address   string `json:"address"`
	About     string `json:"about"`
	Facebook  string `json:"facebook"`
	Instagram string `json:"instagram"`
	YouTube   string `json:"youtube"`
	TikTok    string `json:"tiktok"`
}

// Item is one repeated piece of a home section: a frame tab, a photo tile, a moving line or a promise. Type, Gender,
// Shape, Materials and MaxPrice choose the frames of a tab; empty means any.
type Item struct {
	Title     string `json:"title"`
	Text      string `json:"text,omitempty"`
	ImageURL  string `json:"image_url,omitempty"`
	Type      string `json:"type,omitempty"`
	Gender    string `json:"gender,omitempty"`
	Shape     string `json:"shape,omitempty"`
	Materials string `json:"materials,omitempty"`
	MaxPrice  int    `json:"max_price,omitempty"`
}

// Section is one part of the home page, in display order. Accent is the highlighted end of the title.
type Section struct {
	Key      string `json:"key"`
	Show     bool   `json:"show"`
	Title    string `json:"title,omitempty"`
	Accent   string `json:"accent,omitempty"`
	Text     string `json:"text,omitempty"`
	Button   string `json:"button,omitempty"`
	ImageURL string `json:"image_url,omitempty"`
	Items    []Item `json:"items,omitempty"`
}

// PolicySection is one heading of the return policy page.
type PolicySection struct {
	Title  string   `json:"title"`
	Points []string `json:"points"`
}

// Policy holds the two time limits the server enforces and the policy page's words. {exchange_days} and
// {problem_days} in a point are replaced by the limits, so the page cannot promise other numbers by accident.
type Policy struct {
	ExchangeDays int             `json:"exchange_days"`
	ProblemDays  int             `json:"problem_days"`
	Sections     []PolicySection `json:"sections"`
}

// Assistant switches the voice helper and bounds how many conversations it may start in a day.
type Assistant struct {
	On         bool `json:"on"`
	DailyLimit int  `json:"daily_limit"`
}

// Autofill switches the AI that fills the product form from photos and bounds how often staff may ask it in a day.
type Autofill struct {
	On         bool `json:"on"`
	DailyLimit int  `json:"daily_limit"`
}

// Alerts is where the owner gets emails; NewOrders adds one for every website order.
type Alerts struct {
	Email     string `json:"email"`
	NewOrders bool   `json:"new_orders"`
}

// Settings is every part together.
type Settings struct {
	Contact   Contact   `json:"contact"`
	Home      []Section `json:"home"`
	Policy    Policy    `json:"policy"`
	Assistant Assistant `json:"assistant"`
	Autofill  Autofill  `json:"autofill"`
	Alerts    Alerts    `json:"alerts"`
}

// Public is what the shop's pages may read: no owner email and no assistant limit.
type Public struct {
	Contact Contact   `json:"contact"`
	Home    []Section `json:"home"`
	Policy  Policy    `json:"policy"`
}

// Store keeps one JSON value per part; PostgresStore is the production one.
type Store interface {
	Load(context.Context) (map[string][]byte, error)
	Save(ctx context.Context, part string, value []byte) error
}

// Service reads the saved parts over the starting ones and checks changes before a save.
type Service struct {
	Store Store
	// Start is used for every part the owner has not saved yet.
	Start Settings
	// SiteURL is the storefront address printed on invoices.
	SiteURL string
}

// New wires the settings to the database with the server's own values as the start.
func New(db *sql.DB, cfg config.Config) Service {
	return Service{Store: PostgresStore{DB: db}, Start: Start(cfg), SiteURL: cfg.SiteURL}
}

// Get returns the current settings.
func (s Service) Get(ctx context.Context) (Settings, error) {
	saved, err := s.Store.Load(ctx)
	if err != nil {
		return Settings{}, err
	}
	current := s.Start
	for part, target := range map[string]any{"contact": &current.Contact, "home": &current.Home, "policy": &current.Policy, "assistant": &current.Assistant, "autofill": &current.Autofill, "alerts": &current.Alerts} {
		value, ok := saved[part]
		if !ok {
			continue
		}
		if part == "home" {
			// Decoding into the starting slice would write through to s.Start.
			current.Home = nil
		}
		if part == "policy" {
			current.Policy = Policy{}
		}
		if err := json.Unmarshal(value, target); err != nil {
			return Settings{}, fmt.Errorf("read shop settings %s: %w", part, err)
		}
	}
	current.Home = complete(current.Home, s.Start.Home)
	return current, nil
}

// Public returns only what customers may see.
func (s Service) Public(ctx context.Context) (Public, error) {
	current, err := s.Get(ctx)
	return Public{Contact: current.Contact, Home: current.Home, Policy: current.Policy}, err
}

// complete adds sections that a newer version of the site brought, so an older saved home page keeps working.
func complete(saved, start []Section) []Section {
	for _, section := range start {
		if !slices.ContainsFunc(saved, func(s Section) bool { return s.Key == section.Key }) {
			saved = append(saved, section)
		}
	}
	return saved
}

// Save checks one part and stores it. An unknown field is refused, so a typing mistake in a client is noticed.
func (s Service) Save(ctx context.Context, part string, body []byte) error {
	var value any
	var err error
	switch part {
	case "contact":
		value, err = checked(body, cleanContact)
	case "home":
		value, err = checked(body, s.cleanHome)
	case "policy":
		value, err = checked(body, cleanPolicy)
	case "assistant":
		value, err = checked(body, cleanAssistant)
	case "autofill":
		value, err = checked(body, cleanAutofill)
	case "alerts":
		value, err = checked(body, cleanAlerts)
	default:
		return ErrUnknownPart
	}
	if err != nil {
		return err
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return s.Store.Save(ctx, part, encoded)
}

// checked decodes a part strictly and applies its rules.
func checked[T any](body []byte, clean func(T) (T, error)) (T, error) {
	var value T
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return value, Invalid("the settings could not be read")
	}
	if _, err := decoder.Token(); err != io.EOF {
		return value, Invalid("the settings could not be read")
	}
	return clean(value)
}

var (
	phonePattern = regexp.MustCompile(`^\+?[0-9][0-9 -]{5,18}$`)
	// Photos are our own uploads or files that ship with the site, never an outside address.
	imagePattern = regexp.MustCompile(`^/(uploads|images)/[a-z0-9-]+/[a-z0-9-]+\.(jpg|jpeg|png|webp)$`)
	shapeKey     = regexp.MustCompile(`^[a-z_]{0,30}$`)
)

// text trims a value and refuses one longer than max letters.
func text(value *string, max int, name string) error {
	*value = strings.TrimSpace(*value)
	if utf8.RuneCountInString(*value) > max {
		return Invalid(fmt.Sprintf("%s is too long (%d letters at most)", name, max))
	}
	return nil
}

// cleanContact checks numbers, the email and that each social link opens its own site.
func cleanContact(c Contact) (Contact, error) {
	for _, field := range []struct {
		value *string
		max   int
		name  string
	}{{&c.Phone, 20, "Phone"}, {&c.WhatsApp, 20, "WhatsApp"}, {&c.Email, 200, "Email"}, {&c.Address, 200, "Address"}, {&c.About, 200, "The footer line"},
		{&c.Facebook, 200, "Facebook"}, {&c.Instagram, 200, "Instagram"}, {&c.YouTube, 200, "YouTube"}, {&c.TikTok, 200, "TikTok"}} {
		if err := text(field.value, field.max, field.name); err != nil {
			return c, err
		}
	}
	if (c.Phone != "" && !phonePattern.MatchString(c.Phone)) || (c.WhatsApp != "" && !phonePattern.MatchString(c.WhatsApp)) {
		return c, Invalid("write phone numbers like 01712345678")
	}
	if c.Email != "" && !mail.ValidAddress(c.Email) {
		return c, Invalid("the email address is not valid")
	}
	for name, link := range map[string]struct {
		url   string
		hosts []string
	}{"Facebook": {c.Facebook, []string{"facebook.com", "fb.com"}}, "Instagram": {c.Instagram, []string{"instagram.com"}}, "YouTube": {c.YouTube, []string{"youtube.com", "youtu.be"}}, "TikTok": {c.TikTok, []string{"tiktok.com"}}} {
		if link.url != "" && !opens(link.url, link.hosts) {
			return c, Invalid("the " + name + " link must start with https:// and open " + link.hosts[0])
		}
	}
	return c, nil
}

// opens reports whether a link is https and points at one of the hosts or its subdomains.
func opens(link string, hosts []string) bool {
	parsed, err := url.Parse(link)
	if err != nil || parsed.Scheme != "https" || parsed.User != nil {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return slices.ContainsFunc(hosts, func(allowed string) bool { return host == allowed || strings.HasSuffix(host, "."+allowed) })
}

// itemLimits is how many repeated pieces a section may hold: the fewest and the most. Others hold none.
var itemLimits = map[string][2]int{"frames": {1, 6}, "people": {2, 2}, "lines": {1, 3}, "promises": {1, 4}}

// cleanHome requires every known section exactly once, so none can be lost, and checks its words and photos.
func (s Service) cleanHome(home []Section) ([]Section, error) {
	seen := map[string]bool{}
	for i := range home {
		section := &home[i]
		if seen[section.Key] || !slices.ContainsFunc(s.Start.Home, func(known Section) bool { return known.Key == section.Key }) {
			return nil, Invalid("the home page sections do not match; reload the page")
		}
		seen[section.Key] = true
		if err := errors.Join(text(&section.Title, 40, "A title"), text(&section.Accent, 24, "A highlighted word"), text(&section.Text, 160, "A sentence"), text(&section.Button, 22, "A button")); err != nil {
			return nil, first(err)
		}
		if !validImage(section.ImageURL) {
			return nil, Invalid("choose the photo again")
		}
		limits := itemLimits[section.Key]
		if len(section.Items) < limits[0] || len(section.Items) > limits[1] {
			return nil, Invalid(fmt.Sprintf("this section needs %d to %d entries", limits[0], limits[1]))
		}
		for j := range section.Items {
			if err := cleanItem(&section.Items[j], section.Key); err != nil {
				return nil, err
			}
		}
	}
	if len(home) != len(s.Start.Home) {
		return nil, Invalid("the home page sections do not match; reload the page")
	}
	return home, nil
}

// cleanItem checks one tab, tile, line or promise.
func cleanItem(item *Item, section string) error {
	if err := errors.Join(text(&item.Title, 40, "A title"), text(&item.Text, 90, "A sentence"), text(&item.Materials, 80, "The materials")); err != nil {
		return first(err)
	}
	switch {
	case item.Title == "":
		return Invalid("every entry needs a title")
	case !validImage(item.ImageURL) || (section == "people" && item.ImageURL == ""):
		return Invalid("choose the photo again")
	case !slices.Contains([]string{"", "eyeglasses", "sunglasses"}, item.Type), !slices.Contains([]string{"", "men", "women"}, item.Gender), !shapeKey.MatchString(item.Shape):
		return Invalid("choose the frames of the tab again")
	case item.MaxPrice < 0 || item.MaxPrice > 1000000:
		return Invalid("the highest price must be 0 to 1000000")
	}
	return nil
}

// validImage accepts no photo or one of our own files.
func validImage(path string) bool {
	return path == "" || (len(path) <= 200 && imagePattern.MatchString(path))
}

// first returns the first rule broken out of several joined ones, so the owner reads one message.
func first(err error) error {
	var invalid Invalid
	if errors.As(err, &invalid) {
		return invalid
	}
	return err
}

// cleanPolicy checks the two limits and the page's words.
func cleanPolicy(p Policy) (Policy, error) {
	if p.ExchangeDays < 1 || p.ExchangeDays > 60 || p.ProblemDays < 1 || p.ProblemDays > 60 {
		return p, Invalid("the return days must be 1 to 60")
	}
	if len(p.Sections) == 0 || len(p.Sections) > 20 {
		return p, Invalid("the policy needs 1 to 20 headings")
	}
	for i := range p.Sections {
		section := &p.Sections[i]
		if err := text(&section.Title, 80, "A heading"); err != nil {
			return p, err
		}
		points := section.Points[:0]
		for _, point := range section.Points {
			if err := text(&point, 400, "A policy line"); err != nil {
				return p, err
			}
			if point != "" {
				points = append(points, point)
			}
		}
		section.Points = points
		if section.Title == "" || len(points) == 0 || len(points) > 15 {
			return p, Invalid("every heading needs a title and 1 to 15 lines")
		}
	}
	return p, nil
}

// cleanAssistant bounds the daily conversations, because each one costs money.
func cleanAssistant(a Assistant) (Assistant, error) {
	if a.DailyLimit < 1 || a.DailyLimit > 5000 {
		return a, Invalid("the daily limit must be 1 to 5000")
	}
	return a, nil
}

// cleanAutofill bounds the daily requests, because Google counts and may charge for each one.
func cleanAutofill(a Autofill) (Autofill, error) {
	if a.DailyLimit < 1 || a.DailyLimit > 1000 {
		return a, Invalid("the daily limit must be 1 to 1000")
	}
	return a, nil
}

// cleanAlerts accepts an empty email, which turns the owner's emails off.
func cleanAlerts(a Alerts) (Alerts, error) {
	a.Email = strings.TrimSpace(a.Email)
	if a.Email != "" && !mail.ValidAddress(a.Email) {
		return a, Invalid("the email address is not valid")
	}
	return a, nil
}

// OwnerAlerts gives the owner's email settings.
func (s Service) OwnerAlerts(ctx context.Context) (Alerts, error) {
	current, err := s.Get(ctx)
	return current.Alerts, err
}

// Printed gives what invoices and order slips show about the shop.
func (s Service) Printed(ctx context.Context) (invoice.Shop, error) {
	current, err := s.Get(ctx)
	return invoice.Shop{Website: s.SiteURL, Phone: current.Contact.Phone}, err
}

// AssistantNow gives the voice helper's switch and daily limit.
func (s Service) AssistantNow(ctx context.Context) (on bool, dailyLimit int, err error) {
	current, err := s.Get(ctx)
	return current.Assistant.On, current.Assistant.DailyLimit, err
}

// AutofillNow gives the product form's AI switch and daily limit.
func (s Service) AutofillNow(ctx context.Context) (on bool, dailyLimit int, err error) {
	current, err := s.Get(ctx)
	return current.Autofill.On, current.Autofill.DailyLimit, err
}
