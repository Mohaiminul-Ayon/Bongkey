package dashboard

import (
	"context"
	"fmt"
	"sort"
	"time"
)

// topCount is how many frames and lens packages each list shows.
const topCount = 5

// FrameSale is one frame design with its colour options merged. Sales is the frame part of the lines only
// (no lens, before order coupons). TopColour is the colour option sold most; Colours is how many sold at all.
type FrameSale struct {
	Name           string `json:"name"`
	Pairs          int    `json:"pairs"`
	Sales          int    `json:"sales"`
	Colours        int    `json:"colours"`
	TopColour      string `json:"top_colour"`
	TopColourPairs int    `json:"top_colour_pairs"`
}

// LensSale is one lens package (or all lens-code lenses together); Sales is the lens part of the lines only.
type LensSale struct {
	Name  string `json:"name"`
	Pairs int    `json:"pairs"`
	Sales int    `json:"sales"`
}

// BestSellers is the top frames and lens packages of one period, plus the lens-code and frame-only lines that do
// not belong in a package list.
type BestSellers struct {
	Frames       []FrameSale `json:"frames"`
	Lenses       []LensSale  `json:"lenses"`
	CustomLenses LensSale    `json:"custom_lenses"`
	FrameOnly    int         `json:"frame_only_pairs"`
}

// BestSellerPeriods holds the last 30 days (today included) and this calendar month, Bangladesh time.
type BestSellerPeriods struct {
	Last30Days BestSellers `json:"last_30_days"`
	ThisMonth  BestSellers `json:"this_month"`
}

// frameRow is one colour option's sold pairs; FrameID 0 means the product was deleted, so its saved name groups it.
type frameRow struct {
	FrameID   int
	FrameName string
	Colour    string
	Pairs     int
	Sales     int
}

// lensRow is one lens choice's sold pairs; PackageID 0 means no package (frame only, lens code, or deleted package).
type lensRow struct {
	Kind      string
	PackageID int
	Name      string
	Pairs     int
	Sales     int
}

// BestSellers reads both periods, counting the same orders as Totals: orders placed in the period that were not cancelled,
// returned to us or lost.
func (r Reader) BestSellers(ctx context.Context, now time.Time) (BestSellerPeriods, error) {
	today, _, month := periodStarts(now)
	var p BestSellerPeriods
	for _, period := range []struct {
		from time.Time
		into *BestSellers
	}{{today.AddDate(0, 0, -29), &p.Last30Days}, {month, &p.ThisMonth}} {
		frames, err := r.frameRows(ctx, period.from)
		if err != nil {
			return BestSellerPeriods{}, err
		}
		lenses, err := r.lensRows(ctx, period.from)
		if err != nil {
			return BestSellerPeriods{}, err
		}
		best := summarizeLenses(lenses)
		best.Frames = topFrames(frames)
		*period.into = best
	}
	return p, nil
}

// frameRows sums pairs and frame money per colour option; a colour option is grouped under its main frame.
func (r Reader) frameRows(ctx context.Context, from time.Time) ([]frameRow, error) {
	rows, err := r.DB.QueryContext(ctx, `
		SELECT COALESCE(p.parent_product_id, p.id, 0), COALESCE(parent.name, p.name, i.product_name),
			COALESCE(NULLIF(p.color, ''), p.name, i.product_name), sum(i.quantity), sum(i.unit_price * i.quantity)
		FROM order_items i
		JOIN orders o ON o.id = i.order_id
		LEFT JOIN products p ON p.id = i.product_id
		LEFT JOIN products parent ON parent.id = p.parent_product_id
		WHERE o.created_at >= $1 AND o.order_status NOT IN ('cancelled', 'returned', 'lost')
		GROUP BY 1, 2, 3`, from)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []frameRow
	for rows.Next() {
		var f frameRow
		if err := rows.Scan(&f.FrameID, &f.FrameName, &f.Colour, &f.Pairs, &f.Sales); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// lensRows sums pairs and lens money per lens choice, using the package's current name when it still exists.
func (r Reader) lensRows(ctx context.Context, from time.Time) ([]lensRow, error) {
	rows, err := r.DB.QueryContext(ctx, `
		SELECT i.lens_kind, COALESCE(i.lens_package_id, 0), COALESCE(lp.name, i.lens_name), sum(i.quantity), sum(i.lens_price * i.quantity)
		FROM order_items i
		JOIN orders o ON o.id = i.order_id
		LEFT JOIN lens_packages lp ON lp.id = i.lens_package_id
		WHERE o.created_at >= $1 AND o.order_status NOT IN ('cancelled', 'returned', 'lost')
		GROUP BY 1, 2, 3`, from)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []lensRow
	for rows.Next() {
		var l lensRow
		if err := rows.Scan(&l.Kind, &l.PackageID, &l.Name, &l.Pairs, &l.Sales); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// topFrames merges colour options into their frame, picks each frame's best colour and keeps the top five by
// pairs, then money, then name, so equal frames always come out in the same order.
func topFrames(rows []frameRow) []FrameSale {
	frames := map[string]*FrameSale{}
	for _, row := range rows {
		key := fmt.Sprint("id:", row.FrameID)
		if row.FrameID == 0 {
			key = "name:" + row.FrameName
		}
		f := frames[key]
		if f == nil {
			f = &FrameSale{Name: row.FrameName}
			frames[key] = f
		}
		f.Pairs += row.Pairs
		f.Sales += row.Sales
		f.Colours++
		if row.Pairs > f.TopColourPairs || (row.Pairs == f.TopColourPairs && row.Colour < f.TopColour) {
			f.TopColour, f.TopColourPairs = row.Colour, row.Pairs
		}
	}
	out := make([]FrameSale, 0, len(frames))
	for _, f := range frames {
		out = append(out, *f)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Pairs != b.Pairs {
			return a.Pairs > b.Pairs
		}
		if a.Sales != b.Sales {
			return a.Sales > b.Sales
		}
		return a.Name < b.Name
	})
	if len(out) > topCount {
		out = out[:topCount]
	}
	return out
}

// summarizeLenses keeps the top five packages and sets lens-code lenses and frame-only pairs apart.
func summarizeLenses(rows []lensRow) BestSellers {
	best := BestSellers{CustomLenses: LensSale{Name: "Customized lenses (lens codes)"}}
	packages := map[string]*LensSale{}
	for _, row := range rows {
		switch row.Kind {
		case "none":
			best.FrameOnly += row.Pairs
		case "custom":
			best.CustomLenses.Pairs += row.Pairs
			best.CustomLenses.Sales += row.Sales
		default:
			key := fmt.Sprint("id:", row.PackageID)
			if row.PackageID == 0 {
				key = "name:" + row.Name
			}
			l := packages[key]
			if l == nil {
				l = &LensSale{Name: row.Name}
				packages[key] = l
			}
			l.Pairs += row.Pairs
			l.Sales += row.Sales
		}
	}
	best.Lenses = make([]LensSale, 0, len(packages))
	for _, l := range packages {
		best.Lenses = append(best.Lenses, *l)
	}
	sort.Slice(best.Lenses, func(i, j int) bool {
		a, b := best.Lenses[i], best.Lenses[j]
		if a.Pairs != b.Pairs {
			return a.Pairs > b.Pairs
		}
		if a.Sales != b.Sales {
			return a.Sales > b.Sales
		}
		return a.Name < b.Name
	})
	if len(best.Lenses) > topCount {
		best.Lenses = best.Lenses[:topCount]
	}
	return best
}
