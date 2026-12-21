package banners

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

// good is a banner the owner may save.
func good() Banner {
	return Banner{Place: "home", ImageURL: "/uploads/banners/eid-1a2b.jpg", FocusX: 50, FocusY: 50, Title: " ঈদ অফার ", Button: "Shop", Link: "/products?type=sunglasses", Active: true}
}

// TestValidate accepts a normal banner and refuses outside files, outside links and values past the limits.
func TestValidate(t *testing.T) {
	if b, err := Validate(good()); err != nil || b.Title != "ঈদ অফার" {
		t.Fatalf("good banner: %+v %v", b, err)
	}
	for name, change := range map[string]func(*Banner){
		"unknown place":       func(b *Banner) { b.Place = "kids" },
		"no photo":            func(b *Banner) { b.ImageURL = "" },
		"outside photo":       func(b *Banner) { b.ImageURL = "https://example.com/a.jpg" },
		"path escape":         func(b *Banner) { b.ImageURL = "/uploads/banners/../../x.jpg" },
		"video as photo":      func(b *Banner) { b.ImageURL = "/uploads/banners/a.mp4" },
		"photo as video":      func(b *Banner) { b.VideoURL = "/uploads/banners/a.jpg" },
		"tall video no still": func(b *Banner) { b.TallVideoURL = "/uploads/banners/a.mp4" },
		"focus off the photo": func(b *Banner) { b.FocusX = 101 },
		"long title":          func(b *Banner) { b.Title = strings.Repeat("a", MaxTitle+1) },
		"button no link":      func(b *Banner) { b.Link = "" },
		"outside link":        func(b *Banner) { b.Link = "https://example.com" },
		"link to other host":  func(b *Banner) { b.Link = "//example.com" },
		"script link":         func(b *Banner) { b.Link = "javascript:alert(1)" },
		"not a date":          func(b *Banner) { b.StartsOn = "2026-02-31" },
		"ends before it starts": func(b *Banner) {
			b.StartsOn, b.EndsOn = "2026-12-20", "2026-12-19"
		},
	} {
		b := good()
		change(&b)
		if _, err := Validate(b); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// storeStub returns fixed banners; the embedded nil Store fails the test if anything else is called.
type storeStub struct {
	Store
	list []Banner
}

func (s storeStub) List(context.Context) ([]Banner, error) { return s.list, nil }
func (s storeStub) Notice(context.Context) (string, error) { return "Hello", nil }

// TestShowing keeps hidden, ended and future banners from customers, using the Bangladesh date and inclusive days.
func TestShowing(t *testing.T) {
	list := []Banner{
		{ID: 1, Active: true},
		{ID: 2},
		{ID: 3, Active: true, StartsOn: "2026-12-21", EndsOn: "2026-12-21"},
		{ID: 4, Active: true, StartsOn: "2026-12-22"},
		{ID: 5, Active: true, EndsOn: "2026-12-20"},
	}
	// 19:00 UTC on the 20th is already the 21st in Bangladesh.
	shop, err := Service{Store: storeStub{list: list}}.Showing(context.Background(), time.Date(2026, 12, 20, 19, 0, 0, 0, time.UTC))
	if err != nil || shop.Notice != "Hello" || len(shop.Banners) != 2 || shop.Banners[0].ID != 1 || shop.Banners[1].ID != 3 {
		t.Fatalf("showing %+v %v", shop, err)
	}
}

// TestSetNoticeLimit refuses a line too long for the bar and an empty order list.
func TestSetNoticeLimit(t *testing.T) {
	s := Service{Store: storeStub{}}
	if err := s.SetNotice(context.Background(), strings.Repeat("ঈ", MaxNotice+1)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("long notice: %v", err)
	}
	if err := s.Reorder(context.Background(), nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("empty order: %v", err)
	}
}
