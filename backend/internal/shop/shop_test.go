package shop

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"bongkey/backend/internal/config"
)

// memoryStore keeps saved parts in a map.
type memoryStore map[string][]byte

// Load returns every saved part.
func (m memoryStore) Load(context.Context) (map[string][]byte, error) { return m, nil }

// Save replaces one part.
func (m memoryStore) Save(_ context.Context, part string, value []byte) error {
	m[part] = value
	return nil
}

// testService starts like a new shop.
func testService() (Service, memoryStore) {
	store := memoryStore{}
	cfg := config.Config{StorePhone: "01712345678", OwnerNotifyEmail: "owner@example.test", AssistantDailyLimit: 200}
	return Service{Store: store, Start: Start(cfg), SiteURL: "https://shop.example"}, store
}

// TestStartingSettingsCanBeSaved proves the owner can press Save on every untouched form, and that customers never get
// the owner's email.
func TestStartingSettingsCanBeSaved(t *testing.T) {
	ctx := context.Background()
	service, _ := testService()
	for part, value := range map[string]any{"contact": service.Start.Contact, "home": service.Start.Home, "policy": service.Start.Policy, "assistant": service.Start.Assistant, "autofill": service.Start.Autofill, "alerts": service.Start.Alerts} {
		body, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		if err := service.Save(ctx, part, body); err != nil {
			t.Fatalf("%s: %v", part, err)
		}
	}
	public, err := service.Public(ctx)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(public)
	if strings.Contains(string(body), "owner@example.test") || !strings.Contains(string(body), "Cash on delivery") {
		t.Fatalf("public settings: %s", body)
	}
}

// TestSaveRefusesBadInput keeps bad numbers, links, photos and lost sections out.
func TestSaveRefusesBadInput(t *testing.T) {
	service, store := testService()
	for name, tc := range map[string][2]string{
		"letters as phone":       {"contact", `{"phone":"call me"}`},
		"script link":            {"contact", `{"facebook":"javascript:alert(1)"}`},
		"look-alike link":        {"contact", `{"facebook":"https://facebook.com.evil.test/x"}`},
		"unknown field":          {"contact", `{"fone":"01712345678"}`},
		"zero days":              {"policy", `{"exchange_days":0,"problem_days":7,"sections":[{"title":"A","points":["b"]}]}`},
		"heading without a line": {"policy", `{"exchange_days":15,"problem_days":7,"sections":[{"title":"A","points":[" "]}]}`},
		"lost sections":          {"home", `[{"key":"spin","show":true}]`},
		"unlimited assistant":    {"assistant", `{"on":true,"daily_limit":0}`},
		"unlimited autofill":     {"autofill", `{"on":true,"daily_limit":1001}`},
		"bad email":              {"alerts", `{"email":"owner","new_orders":true}`},
	} {
		var invalid Invalid
		if err := service.Save(context.Background(), tc[0], []byte(tc[1])); !errors.As(err, &invalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
	home, _ := json.Marshal(service.Start.Home)
	outside := strings.Replace(string(home), "/images/home/for-her.jpg", "https://evil.test/x.jpg", 1)
	if err := service.Save(context.Background(), "home", []byte(outside)); err == nil {
		t.Error("an outside photo was accepted")
	}
	if err := service.Save(context.Background(), "prices", []byte(`{}`)); !errors.Is(err, ErrUnknownPart) {
		t.Errorf("unknown part: %v", err)
	}
	if len(store) != 0 {
		t.Fatalf("saved %v", store)
	}
}

// TestSavedPartsReachTheRules proves the saved days and phone are what the shop then reads, that a cleared field
// stays cleared, and that a section added by a newer version shows up in an older saved home page.
func TestSavedPartsReachTheRules(t *testing.T) {
	ctx := context.Background()
	service, store := testService()
	if err := service.Save(ctx, "policy", []byte(`{"exchange_days":10,"problem_days":3,"sections":[{"title":"A","points":["b"]}]}`)); err != nil {
		t.Fatal(err)
	}
	if saved, err := service.Get(ctx); err != nil || saved.Policy.ExchangeDays != 10 || saved.Policy.ProblemDays != 3 {
		t.Fatalf("policy = %+v %v", saved.Policy, err)
	}
	if err := service.Save(ctx, "contact", []byte(`{"phone":"","whatsapp":"01812345678"}`)); err != nil {
		t.Fatal(err)
	}
	if printed, err := service.Printed(ctx); err != nil || printed.Phone != "" {
		t.Fatalf("printed = %+v %v", printed, err)
	}
	store["home"] = []byte(`[{"key":"spin","show":false}]`)
	current, err := service.Get(ctx)
	if err != nil || len(current.Home) != len(service.Start.Home) || current.Home[0].Key != "spin" || current.Home[0].Show {
		t.Fatalf("home = %+v %v", current.Home, err)
	}
}
