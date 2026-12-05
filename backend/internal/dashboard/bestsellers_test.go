package dashboard

import "testing"

// TestTopFramesMergesColours merges colour options under their frame, keeps a deleted frame by its saved name,
// picks the best colour, breaks ties the same way every time and keeps only the top five.
func TestTopFramesMergesColours(t *testing.T) {
	rows := []frameRow{
		{FrameID: 8, FrameName: "Noor Gold Rim", Colour: "Gold", Pairs: 3, Sales: 6000},
		{FrameID: 8, FrameName: "Noor Gold Rim", Colour: "Rose", Pairs: 5, Sales: 10000},
		{FrameID: 0, FrameName: "Old Frame", Colour: "Old Frame", Pairs: 4, Sales: 4000},
		{FrameID: 9, FrameName: "Bravo", Colour: "Black", Pairs: 4, Sales: 4000},
		{FrameID: 10, FrameName: "Alpha", Colour: "Blue", Pairs: 4, Sales: 4000},
		{FrameID: 11, FrameName: "Small", Colour: "Red", Pairs: 1, Sales: 900},
		{FrameID: 12, FrameName: "Smallest", Colour: "Red", Pairs: 1, Sales: 800},
	}
	got := topFrames(rows)
	if len(got) != 5 {
		t.Fatalf("got %d frames, want the top 5", len(got))
	}
	want := []string{"Noor Gold Rim", "Alpha", "Bravo", "Old Frame", "Small"}
	for i, name := range want {
		if got[i].Name != name {
			t.Fatalf("position %d is %q, want %q (%+v)", i, got[i].Name, name, got)
		}
	}
	if f := got[0]; f.Pairs != 8 || f.Sales != 16000 || f.Colours != 2 || f.TopColour != "Rose" || f.TopColourPairs != 5 {
		t.Fatalf("merged frame %+v", f)
	}
}

// TestSummarizeLensesSetsCodesAndFrameOnlyApart keeps lens codes and frame-only pairs out of the package list.
func TestSummarizeLensesSetsCodesAndFrameOnlyApart(t *testing.T) {
	got := summarizeLenses([]lensRow{
		{Kind: "none", Pairs: 6},
		{Kind: "custom", Pairs: 2, Sales: 9000},
		{Kind: "custom", Pairs: 1, Sales: 4000},
		{Kind: "package", PackageID: 1, Name: "Blue cut", Pairs: 3, Sales: 4500},
		{Kind: "package", PackageID: 2, Name: "Thin 1.67", Pairs: 3, Sales: 9000},
	})
	if got.FrameOnly != 6 || got.CustomLenses.Pairs != 3 || got.CustomLenses.Sales != 13000 {
		t.Fatalf("frame only %d, custom %+v", got.FrameOnly, got.CustomLenses)
	}
	if len(got.Lenses) != 2 || got.Lenses[0].Name != "Thin 1.67" || got.Lenses[1].Name != "Blue cut" {
		t.Fatalf("packages %+v, want equal pairs ordered by money", got.Lenses)
	}
}
